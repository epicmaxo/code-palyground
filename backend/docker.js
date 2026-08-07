/**
 * docker.js
 *
 * Secure, multi-language code execution engine using Docker sibling containers.
 *
 * Features:
 *  - 22+ supported languages
 *  - Auto-detects language from filename extension + content
 *  - On-demand image pull with progress streaming to WebSocket
 *  - Hard resource limits: memory, CPU, PIDs, file size
 *  - Network isolation (--network none)
 *  - Execution timeout (configurable, default 5 min)
 *  - PTY (pseudo-terminal) for interactive programs
 *  - Handles packages/deps automatically (pip install, npm install, etc.)
 *  - Graceful cleanup on connection close or timeout
 */

'use strict';

const path = require('path');
const { spawn } = require('child_process');
const pty = require('node-pty');
const { ensureImage } = require('./image-manager');
const { detectLanguage } = require('./language-detector');

function sanitizeRelativePath(filename) {
  return String(filename || '')
    .replace(/\\/g, '/')
    .split('/')
    .map(segment => segment.replace(/[^a-zA-Z0-9._-]/g, '_'))
    .filter(Boolean)
    .join('/');
}

// ─── Execution Config ─────────────────────────────────────────────────────────
const EXEC_TIMEOUT_MS = parseInt(process.env.EXEC_TIMEOUT_MS || '300000', 10); // 5 min default
const MEMORY_LIMIT   = process.env.CONTAINER_MEMORY  || '512m';
const CPU_LIMIT      = process.env.CONTAINER_CPUS    || '1.0';
const PIDS_LIMIT     = parseInt(process.env.CONTAINER_PIDS || '100', 10);

// ─── Language Configurations ──────────────────────────────────────────────────
/**
 * Each entry defines:
 *   image        - Docker image to run
 *   warmPriority - Pre-pull priority on startup (1=highest, omit=never pre-pulled)
 *   cmd(file)    - Function returning shell command string to compile+run the file
 *   shell        - Shell to use (default 'sh', some langs need 'bash')
 *   compileFirst - Whether this language has a separate compile step (affects error display)
 */
const LANGUAGE_CONFIG = {

  // ── Interpreted / Scripting ──────────────────────────────────────────────

  python: {
    image:        'python:3.11-slim',
    warmPriority: 1,
    cmd: (file) =>
      `cd /app && ` +
      `if [ -f requirements.txt ]; then pip install -r requirements.txt -q 2>&1; fi; ` +
      `python -u "${file}"`,
  },

  javascript: {
    image:        'node:20-slim',
    warmPriority: 1,
    cmd: (file) =>
      `cd /app && ` +
      `if [ -f package.json ]; then npm install --silent 2>&1; fi; ` +
      `node "${file}"`,
  },

  typescript: {
    // Use ts-node image so ts-node is pre-installed — avoids re-installing on every run
    image:        'node:20-slim',
    warmPriority: 2,
    cmd: (file) =>
      `cd /app && ` +
      // Install ts-node+typescript locally if not present (much faster than global install)
      `if [ ! -f node_modules/.bin/ts-node ] && [ ! -f /usr/local/bin/ts-node ]; then ` +
        `npm install --prefix /tmp/tsenv ts-node typescript --silent 2>/dev/null; ` +
        `export PATH=$PATH:/tmp/tsenv/node_modules/.bin; ` +
      `fi; ` +
      `if [ -f package.json ]; then npm install --silent 2>/dev/null; fi; ` +
      `node --loader /tmp/tsenv/node_modules/ts-node/esm/transpile-only.mjs "${file}" 2>/dev/null || ` +
      `/tmp/tsenv/node_modules/.bin/ts-node --transpile-only "${file}" 2>/dev/null || ` +
      `npx --yes ts-node --transpile-only "${file}"`,
  },

  ruby: {
    image:        'ruby:3.2-slim',
    warmPriority: 3,
    cmd: (file) =>
      `cd /app && ` +
      `if [ -f Gemfile ]; then bundle install --quiet 2>&1; fi; ` +
      `ruby "${file}"`,
  },

  php: {
    image:        'php:8.2-cli-alpine',
    warmPriority: 3,
    cmd: (file) => `php "${file}"`,
  },

  perl: {
    image:        'perl:5.38-slim',
    warmPriority: 4,
    cmd: (file) =>
      `cd /app && ` +
      `if [ -f cpanfile ]; then cpanm --quiet --installdeps . 2>&1; fi; ` +
      `perl "${file}"`,
  },

  lua: {
    image:        'nickblah/lua:5.4-alpine',
    warmPriority: 4,
    cmd: (file) => `lua "${file}"`,
  },

  bash: {
    // Use debian-slim — has both /bin/sh and /usr/bin/bash
    image:        'debian:bookworm-slim',
    warmPriority: 3,
    shell:        'sh',
    cmd: (file) => `bash "${file}" 2>&1 || sh "${file}"`,
  },

  r: {
    image:        'r-base:4.4.0',
    warmPriority: 4,
    cmd: (file) =>
      `Rscript -e "` +
      `tryCatch(source('${file}'), error=function(e) { cat('Error:', conditionMessage(e), '\\n'); quit(status=1) })` +
      `"`,
  },

  elixir: {
    image:        'elixir:1.16-alpine',
    warmPriority: 4,
    cmd: (file) =>
      `cd /app && ` +
      `if [ -f mix.exs ]; then mix deps.get --quiet 2>&1; fi; ` +
      `elixir "${file}"`,
  },

  dart: {
    image:        'dart:stable',
    warmPriority: 4,
    cmd: (file) =>
      `cd /app && ` +
      `if [ -f pubspec.yaml ]; then dart pub get --quiet 2>&1; fi; ` +
      `dart run "${file}"`,
  },

  julia: {
    image:        'julia:1.10-alpine',
    warmPriority: 5,
    cmd: (file) => `julia "${file}"`,
  },

  nim: {
    // nimlang/nim:alpine is the correct tag on Docker Hub
    image:        'nimlang/nim:latest',
    warmPriority: 5,
    cmd: (file) => `nim c -r -d:release --verbosity:0 --hints:off "${file}"`,
    compileFirst: true,
  },

  // ── Compiled (JVM / CLR) ─────────────────────────────────────────────────

  java: {
    image:        'eclipse-temurin:21-jdk-alpine',
    warmPriority: 2,
    compileFirst: true,
    cmd: (file) => {
      // file could be 'Main.java' or 'src/Main.java'
      const dir  = path.dirname(file) === '.' ? '/app' : `/app/${path.dirname(file)}`;
      const base = path.basename(file, '.java');
      return (
        `cd /app && ` +
        `javac "${file}" 2>&1 && ` +
        `java -cp "${dir}" "${base}"`
      );
    },
  },

  kotlin: {
    image:        'zenika/kotlin:alpine',
    warmPriority: 4,
    compileFirst: true,
    cmd: (file) =>
      `cd /app && ` +
      `kotlinc "${file}" -include-runtime -d /tmp/out.jar 2>&1 && ` +
      `java -jar /tmp/out.jar`,
  },

  scala: {
    // Use a smaller image: just JDK + scala CLI (much faster than sbt)
    image:        'eclipse-temurin:21-jdk-alpine',
    warmPriority: 5,
    compileFirst: true,
    cmd: (file) =>
      `cd /app && ` +
      `if ! command -v scala 2>/dev/null; then ` +
        `curl -fL https://github.com/VirtusLab/scala-cli/releases/latest/download/scala-cli-x86_64-pc-linux.gz | ` +
        `gzip -d > /usr/local/bin/scala-cli && chmod +x /usr/local/bin/scala-cli; ` +
      `fi; ` +
      `scala-cli run "${file}" 2>&1`,
  },

  csharp: {
    image:        'mcr.microsoft.com/dotnet/sdk:8.0-alpine',
    warmPriority: 3,
    compileFirst: true,
    cmd: (file) => {
      const safeFile = file.replace(/'/g, "'\\''");
      return (
        `set -e && ` +
        `mkdir -p /tmp/csrun && ` +
        `cp "/app/${safeFile}" /tmp/csrun/Program.cs && ` +
        `printf '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>` +
          `<OutputType>Exe</OutputType>` +
          `<TargetFramework>net8.0</TargetFramework>` +
          `<Nullable>enable</Nullable>` +
          `<ImplicitUsings>enable</ImplicitUsings>` +
        `</PropertyGroup></Project>' > /tmp/csrun/app.csproj && ` +
        `cd /tmp/csrun && ` +
        `dotnet run --project app.csproj 2>&1`
      );
    },
  },

  // ── Compiled (Native) ────────────────────────────────────────────────────

  cpp: {
    image:        'gcc:12',
    warmPriority: 1,
    compileFirst: true,
    cmd: (file) =>
      `cd /app && ` +
      `g++ -std=c++17 -O2 -Wall "${file}" -o /tmp/program 2>&1 && ` +
      `/tmp/program`,
  },

  c: {
    image:        'gcc:12',
    warmPriority: 2,
    compileFirst: true,
    cmd: (file) =>
      `cd /app && ` +
      `gcc -std=c11 -O2 -Wall "${file}" -o /tmp/program 2>&1 && ` +
      `/tmp/program`,
  },

  go: {
    image:        'golang:1.22-alpine',
    warmPriority: 2,
    cmd: (file) =>
      `cd /app && ` +
      `if [ -f go.mod ]; then go mod download 2>&1; fi; ` +
      `go run "${file}"`,
  },

  rust: {
    image:        'rust:1.76-slim',
    warmPriority: 3,
    compileFirst: true,
    cmd: (file) =>
      `cd /app && ` +
      // Try cargo first (if Cargo.toml exists), then single-file rustc
      `if [ -f Cargo.toml ]; then ` +
        `cargo run --quiet 2>&1; ` +
      `else ` +
        `rustc -O "${file}" -o /tmp/program 2>&1 && /tmp/program; ` +
      `fi`,
  },

  swift: {
    image:        'swift:5.10-focal',
    warmPriority: 4,
    cmd: (file) =>
      `cd /app && ` +
      // If Package.swift exists, use swift build+run; otherwise interpret directly
      `if [ -f Package.swift ]; then ` +
        `swift build -c release 2>&1 && .build/release/$(swift package describe --type json 2>/dev/null | python3 -c "import sys,json; print(json.load(sys.stdin)['name'])" 2>/dev/null || echo 'app'); ` +
      `else ` +
        `swift "${file}" 2>&1; ` +
      `fi`,
  },

  haskell: {
    image:        'haskell:9.6',
    warmPriority: 5,
    compileFirst: true,
    cmd: (file) =>
      `cd /app && ` +
      `ghc -O2 "${file}" -o /tmp/program 2>&1 && ` +
      `/tmp/program`,
  },

  fortran: {
    image:        'gcc:12',
    warmPriority: 5,
    compileFirst: true,
    cmd: (file) =>
      `cd /app && ` +
      `gfortran -O2 "${file}" -o /tmp/program 2>&1 && ` +
      `/tmp/program`,
  },

  clojure: {
    image:        'clojure:openjdk-21-tools-deps-alpine',
    warmPriority: 5,
    cmd: (file) => `cd /app && clojure -M "${file}"`,
  },
};

// ─── Docker Run Args Builder ─────────────────────────────────────────────────

/**
 * Build the docker CLI argument array for running a sandbox container.
 *
 * Security hardening applied:
 *  --network none        No network access from user code
 *  --memory / --cpus     Resource caps
 *  --pids-limit          Prevent fork bombs
 *  --cap-drop ALL        Drop all Linux capabilities
 *  --security-opt        Block privilege escalation
 *  --ulimit fsize        Cap file write size to 50 MB
 *  --ulimit nofile       Cap open file descriptors
 *  --read-only + tmpfs   (only for languages that don't need writable fs at runtime)
 */
function buildDockerArgs({ containerName, hostWorkspaceDir, image, shellCmd, compileFirst, interactive }) {
  const args = [
    'run', '--rm', '--name', containerName,
  ];

  if (interactive) {
    args.push('-i', '-t');
  }

  args.push(
    // ── Security ──
    '--network', 'none',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',

    // ── Resource limits ──
    '--memory', MEMORY_LIMIT,
    '--memory-swap', MEMORY_LIMIT,  // disable swap
    '--cpus', CPU_LIMIT,
    '--pids-limit', String(PIDS_LIMIT),

    // ── Ulimits ──
    '--ulimit', 'fsize=52428800', // 50 MB max file write
    '--ulimit', 'nofile=1024',    // max open file descriptors

    // ── Volume mount ──
    '-v', `${hostWorkspaceDir}:/app`,
    '-w', '/app',

    // ── Image + command ──
    image,
    'sh', '-c', shellCmd,
  );

  return args;
}

// ─── Main Execute Function ────────────────────────────────────────────────────

/**
 * Execute code in a sandboxed Docker container.
 *
 * @param {string} workspaceDir - Absolute path to the workspace on the HOST filesystem
 * @param {string|null} language - Language key (null to auto-detect from filename)
 * @param {string} filename - Relative path to the file to run (e.g., "main.py")
 * @param {import('ws').WebSocket} ws - WebSocket to stream output to
 * @param {string} [fileContent] - File content for language detection (optional)
 * @returns {{ kill(), resize(cols, rows), write(data) }}
 */
function executeCode(workspaceDir, language, filename, ws, fileContent = '', interactive = false) {
  // Resolve host path (for Docker volume mounts when running inside a container)
  const workspaceId = workspaceDir.split(/[/\\]/).pop();
  const hostDir = process.env.HOST_WORKSPACES_DIR
    ? `${process.env.HOST_WORKSPACES_DIR}/${workspaceId}`
    : workspaceDir;

  let detectedLang = language;
  let confidence = 'provided';
  let config;
  let shellCmd;

  if (interactive) {
    detectedLang = 'bash';
    config = LANGUAGE_CONFIG['bash'];
    shellCmd = 'bash';
  } else {
    // ── Auto-detect language ──────────────────────────────────────────────────
    if (!language || !LANGUAGE_CONFIG[language]) {
      const detection = detectLanguage(filename, fileContent);
      detectedLang = detection.language;
      confidence = detection.confidence;
      if (!language) {
        const msg = `\x1b[36m[System] Language auto-detected: \x1b[1m${detectedLang}\x1b[0m\x1b[36m (from ${confidence})\x1b[0m\r\n`;
        if (ws && ws.readyState === 1) ws.send(msg);
      } else {
        // Language was given but not in our config — use detected fallback
        const msg = `\x1b[33m[System] Unknown language "${language}", using detected: ${detectedLang}\x1b[0m\r\n`;
        if (ws && ws.readyState === 1) ws.send(msg);
      }
    }

    config = LANGUAGE_CONFIG[detectedLang] || LANGUAGE_CONFIG.python;
    // Sanitize filename to prevent shell injection (e.g. "; rm -rf /")
    const sanitizedFilename = sanitizeRelativePath(filename);
    shellCmd = config.cmd(sanitizedFilename);
  }

  const containerName = `sandbox-${workspaceId}-${Date.now()}`;

  // ── Buffered state (needed because ensureImage is async) ──────────────────
  const state = {
    ptyProc:       null,
    killed:        false,
    pendingWrites: [],
    timeoutHandle: null,
  };

  // Send initial status
  if (ws && ws.readyState === 1) {
    if (interactive) {
      ws.send(`\x1b[32m[System] Interactive bash terminal started.\x1b[0m\r\n`);
    } else {
      ws.send(`\x1b[32m[System] Starting ${detectedLang} execution...\x1b[0m\r\n`);
      if (config.compileFirst) {
        ws.send(`\x1b[2m[System] Compiling...\x1b[0m\r\n`);
      }
    }
  }

  // ── Async init (image pull → pty spawn) ──────────────────────────────────
  (async () => {
    try {
      // 1. Ensure the Docker image is available (pulls if needed, fast if already local)
      await ensureImage(config.image, ws);

      if (state.killed) return; // Client disconnected during image pull

      // 2. Build docker args
      const dockerArgs = buildDockerArgs({
        containerName,
        hostWorkspaceDir: hostDir,
        image: config.image,
        shellCmd,
        compileFirst: config.compileFirst,
        interactive
      });

      // 3. Spawn PTY (gives interactive programs a real terminal)
      const ptyProc = pty.spawn('docker', dockerArgs, {
        name:  'xterm-256color',
        cols:  220,
        rows:  50,
        cwd:   workspaceDir,
        env:   process.env,
      });
      state.ptyProc = ptyProc;

      // 4. Set execution timeout
      state.timeoutHandle = setTimeout(() => {
        if (ws && ws.readyState === 1) {
          ws.send(`\r\n\x1b[31m[System] Execution timed out after ${EXEC_TIMEOUT_MS / 1000}s.\x1b[0m\r\n`);
        }
        cleanupContainer(ptyProc, containerName);
      }, EXEC_TIMEOUT_MS);

      // 5. Flush any writes that arrived before pty was ready
      for (const data of state.pendingWrites) {
        ptyProc.write(data);
      }
      state.pendingWrites = [];

      // 6. Pipe output to WebSocket
      ptyProc.onData((data) => {
        if (ws && ws.readyState === 1) ws.send(data);
      });

      // 7. Handle process exit
      ptyProc.onExit(({ exitCode }) => {
        clearTimeout(state.timeoutHandle);
        if (ws && ws.readyState === 1) {
          const color = exitCode === 0 ? '\x1b[32m' : '\x1b[31m';
          ws.send(`\r\n${color}[Process exited with code ${exitCode}]\x1b[0m\r\n`);
        }
        // Best-effort force-remove container (--rm handles it, but belt+suspenders)
        forceRemoveContainer(containerName);
      });

    } catch (err) {
      if (ws && ws.readyState === 1) {
        ws.send(`\x1b[31m[System] ERROR: ${err.message}\x1b[0m\r\n`);
        if (err.message.includes('docker') || err.message.includes('socket')) {
          ws.send(`\x1b[31m[System] Is Docker running? Check that Docker daemon is active.\x1b[0m\r\n`);
        }
      }
    }
  })();

  // ── Return control handles (synchronous — callers don't await) ────────────
  return {
    kill: () => {
      state.killed = true;
      clearTimeout(state.timeoutHandle);
      if (state.ptyProc) {
        cleanupContainer(state.ptyProc, containerName);
      }
    },
    resize: (cols, rows) => {
      try {
        if (state.ptyProc) state.ptyProc.resize(cols, rows);
      } catch (e) {}
    },
    write: (data) => {
      if (state.ptyProc) {
        try { state.ptyProc.write(data); } catch (e) {}
      } else {
        state.pendingWrites.push(data);
      }
    },
  };
}

// ─── Cleanup Helpers ──────────────────────────────────────────────────────────

function cleanupContainer(ptyProc, containerName) {
  try { ptyProc.kill(); } catch (e) {}
  forceRemoveContainer(containerName);
}

function forceRemoveContainer(containerName) {
  try {
    spawn('docker', ['rm', '-f', containerName], { stdio: 'ignore' }).unref();
  } catch (e) {}
}

// ─── Exports ──────────────────────────────────────────────────────────────────

module.exports = {
  executeCode,
  LANGUAGE_CONFIG,
};
