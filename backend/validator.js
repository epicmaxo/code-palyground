/**
 * validator.js
 *
 * Syntax validation (lint) for source files using Docker containers.
 * Returns an array of { line, column, message } error objects.
 *
 * Uses the same Docker images as docker.js to avoid extra image pulls.
 * Uses image-manager to ensure images are available before running.
 */

'use strict';

const { spawn } = require('child_process');
const path = require('path');
const { ensureImage } = require('./image-manager');
const { detectLanguage } = require('./language-detector');
const { LANGUAGE_CONFIG } = require('./docker');

function sanitizeRelativePath(filename) {
  return String(filename || '')
    .replace(/\\/g, '/')
    .split('/')
    .map(segment => segment.replace(/[^a-zA-Z0-9._-]/g, '_'))
    .filter(Boolean)
    .join('/');
}

// ─── Validator Definitions ────────────────────────────────────────────────────
// For each language:
//   image     - Docker image (should match docker.js config)
//   cmd(file) - Returns array of command + args for syntax check
//   parse(output) - Parses combined stdout+stderr, returns error objects

const VALIDATOR_CONFIG = {

  python: {
    image: LANGUAGE_CONFIG.python.image,
    cmd: (file) => ['python', '-m', 'py_compile', file],
    parse: (output) => {
      const errors = [];
      // e.g.  File "main.py", line 5
      const lineMatch = output.match(/line\s+(\d+)/);
      const msgMatch  = output.match(/(SyntaxError|IndentationError|TabError)[:\s]+(.+)/);
      if (msgMatch) {
        errors.push({
          line:    lineMatch ? parseInt(lineMatch[1], 10) : 1,
          column:  1,
          message: msgMatch[0].trim(),
        });
      }
      return errors;
    },
  },

  javascript: {
    image: LANGUAGE_CONFIG.javascript.image,
    cmd: (file) => ['node', '--check', file],
    parse: (output) => {
      const errors = [];
      // e.g.  /app/main.js:5
      //       SyntaxError: Unexpected token '{'
      const lineMatch = output.match(/:(\d+)\r?\n/);
      const msgMatch  = output.match(/SyntaxError:.+/);
      if (msgMatch) {
        errors.push({
          line:    lineMatch ? parseInt(lineMatch[1], 10) : 1,
          column:  1,
          message: msgMatch[0].trim(),
        });
      }
      return errors;
    },
  },

  typescript: {
    image: LANGUAGE_CONFIG.typescript.image,
    cmd: (file) => [
      'sh', '-c',
      `npm list -g typescript > /dev/null 2>&1 || npm install -g typescript --silent && ` +
      `tsc --noEmit --allowJs --checkJs --target ES2020 "${file}" 2>&1`,
    ],
    parse: (output) => {
      const errors = [];
      // e.g.  main.ts(5,3): error TS2345: Argument ...
      const regex = /\((\d+),(\d+)\):\s*error\s+TS\d+:\s*(.+)/g;
      let m;
      while ((m = regex.exec(output)) !== null) {
        errors.push({
          line:    parseInt(m[1], 10),
          column:  parseInt(m[2], 10),
          message: m[3].trim(),
        });
      }
      return errors;
    },
  },

  cpp: {
    image: LANGUAGE_CONFIG.cpp.image,
    cmd: (file) => ['g++', '-std=c++17', '-fsyntax-only', '-Wall', file],
    parse: parseGccOutput,
  },

  c: {
    image: LANGUAGE_CONFIG.c.image,
    cmd: (file) => ['gcc', '-std=c11', '-fsyntax-only', '-Wall', file],
    parse: parseGccOutput,
  },

  go: {
    image: LANGUAGE_CONFIG.go.image,
    cmd: (file) => ['sh', '-c', `cd /app && go vet "${file}" 2>&1`],
    parse: (output) => {
      const errors = [];
      // e.g.  ./main.go:10:5: undefined: x
      const regex = /\.\/[^:]+:(\d+):(\d+):\s*(.+)/g;
      let m;
      while ((m = regex.exec(output)) !== null) {
        errors.push({
          line:    parseInt(m[1], 10),
          column:  parseInt(m[2], 10),
          message: m[3].trim(),
        });
      }
      return errors;
    },
  },

  rust: {
    image: LANGUAGE_CONFIG.rust.image,
    cmd: (file) => ['rustc', '--edition', '2021', '--crate-type', 'bin', '--emit', 'metadata', file],
    parse: (output) => {
      const errors = [];
      // e.g.  error[E0308]: mismatched types
      //         --> src/main.rs:5:13
      const blockRegex = /error(?:\[E\d+\])?:\s*(.+)\n\s*-->\s*[^:]+:(\d+):(\d+)/g;
      let m;
      while ((m = blockRegex.exec(output)) !== null) {
        errors.push({
          line:    parseInt(m[2], 10),
          column:  parseInt(m[3], 10),
          message: `error: ${m[1].trim()}`,
        });
      }
      return errors;
    },
  },

  ruby: {
    image: LANGUAGE_CONFIG.ruby.image,
    cmd: (file) => ['ruby', '-c', file],
    parse: (output) => {
      const errors = [];
      // e.g.  main.rb:5: syntax error, unexpected end-of-input
      const regex = /[^:]+:(\d+):\s*(.+)/g;
      let m;
      while ((m = regex.exec(output)) !== null) {
        if (!m[0].includes('Syntax OK')) {
          errors.push({ line: parseInt(m[1], 10), column: 1, message: m[2].trim() });
        }
      }
      return errors;
    },
  },

  java: {
    image: LANGUAGE_CONFIG.java.image,
    cmd: (file) => ['javac', '-Werror', file],
    parse: (output) => {
      const errors = [];
      // e.g.  Main.java:5: error: ';' expected
      const regex = /[^:]+:(\d+):\s*error:\s*(.+)/g;
      let m;
      while ((m = regex.exec(output)) !== null) {
        errors.push({ line: parseInt(m[1], 10), column: 1, message: m[2].trim() });
      }
      return errors;
    },
  },

  kotlin: {
    image: LANGUAGE_CONFIG.kotlin.image,
    cmd: (file) => ['sh', '-c', `kotlinc -nowarn "${file}" -include-runtime -d /tmp/kcheck.jar 2>&1 | grep -v '^w:'`],
    parse: parseColonErrorFormat,
  },

  php: {
    image: LANGUAGE_CONFIG.php.image,
    cmd: (file) => ['php', '-l', file],
    parse: (output) => {
      const errors = [];
      // e.g.  Parse error: syntax error, unexpected ')' in /app/main.php on line 5
      const regex = /(?:Parse|Fatal|syntax)\s+error[^:]*:\s*(.+?)\s+in\s+[^\s]+\s+on\s+line\s+(\d+)/gi;
      let m;
      while ((m = regex.exec(output)) !== null) {
        errors.push({ line: parseInt(m[2], 10), column: 1, message: m[1].trim() });
      }
      return errors;
    },
  },

  bash: {
    image: LANGUAGE_CONFIG.bash.image,
    cmd: (file) => ['bash', '-n', file],
    parse: (output) => {
      const errors = [];
      // e.g.  /app/main.sh: line 5: syntax error near unexpected token `fi'
      const regex = /line\s+(\d+):\s*(.+)/g;
      let m;
      while ((m = regex.exec(output)) !== null) {
        errors.push({ line: parseInt(m[1], 10), column: 1, message: m[2].trim() });
      }
      return errors;
    },
  },

  perl: {
    image: LANGUAGE_CONFIG.perl.image,
    cmd: (file) => ['perl', '-c', file],
    parse: (output) => {
      const errors = [];
      if (output.includes('syntax OK')) return errors;
      // e.g.  syntax error at main.pl line 5, near ...
      const regex = /syntax error at [^\s]+ line (\d+)/g;
      let m;
      while ((m = regex.exec(output)) !== null) {
        errors.push({ line: parseInt(m[1], 10), column: 1, message: 'Syntax error' });
      }
      if (errors.length === 0) {
        errors.push({ line: 1, column: 1, message: output.split('\n')[0] || 'Syntax error' });
      }
      return errors;
    },
  },

  csharp: {
    image: LANGUAGE_CONFIG.csharp.image,
    cmd: (file) => [
      'sh', '-c',
      `mkdir -p /tmp/cs-check && ` +
      `cp "/app/${file}" /tmp/cs-check/Program.cs && ` +
      `printf '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>` +
        `<OutputType>Exe</OutputType>` +
        `<TargetFramework>net8.0</TargetFramework>` +
        `<ImplicitUsings>enable</ImplicitUsings>` +
      `</PropertyGroup></Project>' > /tmp/cs-check/p.csproj && ` +
      `cd /tmp/cs-check && dotnet build --no-restore -v q 2>&1`,
    ],
    parse: (output) => {
      const errors = [];
      // e.g.  Program.cs(5,10): error CS1002: ; expected [/tmp/cs-check/p.csproj]
      const regex = /Program\.cs\((\d+),(\d+)\):\s*error\s+\w+:\s*(.+?)\s*\[/g;
      let m;
      while ((m = regex.exec(output)) !== null) {
        errors.push({
          line:    parseInt(m[1], 10),
          column:  parseInt(m[2], 10),
          message: m[3].trim(),
        });
      }
      return errors;
    },
  },

};

// ─── Shared Error Parsers ─────────────────────────────────────────────────────

function parseGccOutput(output) {
  const errors = [];
  // e.g.  main.cpp:5:10: error: expected ';' before '}'
  const regex = /[^:]+:(\d+):(\d+):\s*(error|warning):\s*(.+)/g;
  let m;
  while ((m = regex.exec(output)) !== null) {
    if (m[3] === 'error') {
      errors.push({
        line:    parseInt(m[1], 10),
        column:  parseInt(m[2], 10),
        message: m[4].trim(),
      });
    }
  }
  return errors;
}

function parseColonErrorFormat(output) {
  const errors = [];
  // Generic: file.ext:line:col: message
  const regex = /[^:]+:(\d+):(\d+):\s*(.+)/g;
  let m;
  while ((m = regex.exec(output)) !== null) {
    errors.push({
      line:    parseInt(m[1], 10),
      column:  parseInt(m[2], 10),
      message: m[3].trim(),
    });
  }
  return errors;
}

// ─── Main Validate Function ───────────────────────────────────────────────────

const VALIDATE_TIMEOUT_MS = 10000; // 10 seconds max for syntax checking

/**
 * Validate (syntax-check) a source file.
 *
 * @param {string} workspaceDir - Absolute path to workspace directory on HOST
 * @param {string} language     - Language key (null to auto-detect)
 * @param {string} filename     - Relative file path
 * @returns {Promise<Array<{line: number, column: number, message: string}>>}
 */
async function validateCode(workspaceDir, language, filename) {
  const safeFilename = sanitizeRelativePath(filename);

  // Auto-detect language if not provided
  let lang = language;
  if (!lang || !VALIDATOR_CONFIG[lang]) {
    const detection = detectLanguage(safeFilename);
    lang = detection.language;
  }

  const config = VALIDATOR_CONFIG[lang];
  if (!config) return []; // No validator for this language

  // Resolve host path for Docker volume mount
  const workspaceId = workspaceDir.split(/[/\\]/).pop();
  const hostDir = process.env.HOST_WORKSPACES_DIR
    ? `${process.env.HOST_WORKSPACES_DIR}/${workspaceId}`
    : workspaceDir;

  // Ensure Docker image is available (fast-path if already pulled for execution)
  try {
    await ensureImage(config.image, null);
  } catch (err) {
    console.warn(`[Validator] Could not ensure image ${config.image}: ${err.message}`);
    return [];
  }

  return new Promise((resolve) => {
    const containerName = `validator-${workspaceId}-${Date.now()}`;

    const dockerArgs = [
      'run', '--rm',
      '--name', containerName,
      '--network', 'none',
      '--memory', '256m',
      '--cpus', '0.5',
      '--pids-limit', '50',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      '-v', `${hostDir}:/app`,
      '-w', '/app',
      config.image,
      ...config.cmd(safeFilename),
    ];

    const proc = spawn('docker', dockerArgs);
    let output = '';

    proc.stdout.on('data', (data) => { output += data.toString(); });
    proc.stderr.on('data', (data) => { output += data.toString(); });

    const timer = setTimeout(() => {
      try { proc.kill(); } catch (e) {}
      spawn('docker', ['rm', '-f', containerName], { stdio: 'ignore' }).unref();
      resolve([]); // Timeout — return no errors
    }, VALIDATE_TIMEOUT_MS);

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve([]); // Clean — no errors
        return;
      }
      const errors = config.parse(output);
      if (errors.length === 0 && code !== 0) {
        // Parse failed, return a generic error
        resolve([{
          line:    1,
          column:  1,
          message: output.split('\n').find(l => l.trim()) || 'Syntax error (see terminal)',
        }]);
      } else {
        resolve(errors);
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve([]); // Docker not available
    });
  });
}

module.exports = { validateCode };
