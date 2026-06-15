const { spawn } = require('child_process');

const VALIDATOR_CONFIG = {
  python: {
    image: 'python:3.10-slim',
    cmd: (file) => ['python', '-m', 'py_compile', file],
    parseError: (output) => {
      const errors = [];
      const lines = output.split('\n');
      let currentError = null;
      for (let i = 0; i < lines.length; i++) {
        const fileMatch = lines[i].match(/line (\d+)/);
        if (fileMatch) {
          currentError = { line: parseInt(fileMatch[1], 10), column: 1, message: 'Syntax Error' };
        } else if (lines[i].includes('Error:') && currentError) {
          currentError.message = lines[i].trim();
          errors.push(currentError);
          currentError = null;
        }
      }
      return errors;
    }
  },
  javascript: {
    image: 'node:18-slim',
    cmd: (file) => ['node', '--check', file],
    parseError: (output) => {
      const errors = [];
      const lines = output.split('\n');
      const errorLine = lines.find(l => l.includes('SyntaxError:'));
      const lineNumMatch = output.match(/:\s*(\d+)/);
      if (errorLine) {
        errors.push({
          line: lineNumMatch ? parseInt(lineNumMatch[1], 10) : 1,
          column: 1,
          message: errorLine.trim()
        });
      }
      return errors;
    }
  },
  cpp: {
    image: 'gcc:latest',
    cmd: (file) => ['g++', '-fsyntax-only', file],
    parseError: (output) => {
      const errors = [];
      const regex = /[^:]+:(\d+):(\d+):\s*(error|warning):\s*(.+)/g;
      let match;
      while ((match = regex.exec(output)) !== null) {
        if (match[3] === 'error') {
          errors.push({
            line: parseInt(match[1], 10),
            column: parseInt(match[2], 10),
            message: match[4].trim()
          });
        }
      }
      return errors;
    }
  }
};

function validateCode(workspaceDir, language, filename) {
  return new Promise((resolve) => {
    const config = VALIDATOR_CONFIG[language];
    if (!config) return resolve([]);

    const containerName = `validator-${Date.now()}`;
    const dockerArgs = [
      'run', '--rm',
      '--name', containerName,
      '--network', 'none',
      '-v', `${workspaceDir}:/app`,
      '-w', '/app',
      config.image,
      ...config.cmd(filename)
    ];

    const process = spawn('docker', dockerArgs);
    let output = '';

    process.stdout.on('data', (data) => { output += data.toString(); });
    process.stderr.on('data', (data) => { output += data.toString(); });

    process.on('close', (code) => {
      if (code === 0) {
        resolve([]); // No syntax errors
      } else {
        const errors = config.parseError(output);
        if (errors.length === 0) {
          resolve([{ line: 1, column: 1, message: 'Syntax Error (Check terminal output for details)' }]);
        } else {
          resolve(errors);
        }
      }
    });
    
    setTimeout(() => {
      spawn('docker', ['kill', containerName]);
      resolve([]);
    }, 4000);
  });
}

module.exports = { validateCode };
