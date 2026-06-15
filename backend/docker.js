const pty = require('node-pty');
const { spawn } = require('child_process');
const os = require('os');

const LANGUAGE_CONFIG = {
  python:     { image: 'python:3.10-slim',     cmd: (file) => `if [ -f requirements.txt ]; then pip install -r requirements.txt -q; fi; python -u ${file}` },
  javascript: { image: 'node:18-slim',          cmd: (file) => `if [ -f package.json ]; then npm install --silent 2>&1; fi; node ${file}` },
  cpp:        { image: 'gcc:latest',            cmd: (file) => `g++ ${file} -o /tmp/a.out && /tmp/a.out` },
  go:         { image: 'golang:1.20-alpine',    cmd: (file) => `if [ -f go.mod ]; then go mod download; fi; go run ${file}` },
  rust:       { image: 'rust:slim',             cmd: (file) => `rustc ${file} -o /tmp/a.out && /tmp/a.out` },
  ruby:       { image: 'ruby:3.2-slim',         cmd: (file) => `if [ -f Gemfile ]; then bundle install; fi; ruby ${file}` },
  java:       { image: 'openjdk:17-slim',       cmd: (file) => `javac ${file} && java ${file.replace('.java', '')}` },
  php:        { image: 'php:8.2-cli',           cmd: (file) => `php ${file}` },
  swift:      { image: 'swift:5.8',             cmd: (file) => `swift ${file}` },
};

function executeCode(workspaceDir, language, filename, ws) {
  const containerName = `sandbox-${Date.now()}`;
  const config = LANGUAGE_CONFIG[language] || LANGUAGE_CONFIG.python;

  // Resolve correct host path for volume mounting
  const workspaceId = workspaceDir.split(/[\/\\]/).pop();
  const hostDir = process.env.HOST_WORKSPACES_DIR
    ? `${process.env.HOST_WORKSPACES_DIR}/${workspaceId}`
    : workspaceDir;

  // Build full shell command to run inside docker
  const shellCmd = config.cmd(filename);

  const dockerArgs = [
    'run', '--rm', '--name', containerName,
    '--network', 'none',
    '-v', `${hostDir}:/app`,
    '-w', '/app',
    config.image,
    'sh', '-c', shellCmd
  ];

  // Use node-pty to spawn a real pseudo-terminal so interactive input works
  const ptyProc = pty.spawn('docker', dockerArgs, {
    name: 'xterm-256color',
    cols: 220,
    rows: 50,
    cwd: workspaceDir,
    env: process.env,
  });

  ptyProc.onData((data) => {
    if (ws && ws.readyState === 1) ws.send(data);
  });

  ptyProc.onExit(({ exitCode }) => {
    if (ws && ws.readyState === 1) {
      ws.send(`\r\n\x1b[2m[Process exited with code ${exitCode}]\x1b[0m\r\n`);
    }
  });

  return {
    kill: () => {
      try {
        ptyProc.kill();
        spawn('docker', ['kill', containerName]).unref();
      } catch (e) {}
    },
    resize: (cols, rows) => {
      try {
        ptyProc.resize(cols, rows);
      } catch (e) {}
    },
    write: (data) => {
      try {
        ptyProc.write(data);
      } catch (e) {}
    },
  };
}

module.exports = { executeCode };
