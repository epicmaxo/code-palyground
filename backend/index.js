const express = require('express');
const cors = require('cors');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const { createWorkspace, saveFile, readFileContent, createFolder, deleteItem, renameItem, getTree, searchFiles, saveAssessment, getAssessment, saveSubmission, getSubmissions, getAllFilesContent, WORKSPACE_DIR } = require('./workspace');
const { executeCode, LANGUAGE_CONFIG } = require('./docker');
const { detectLanguage } = require('./language-detector');
const { warmImages, isDockerAvailable } = require('./image-manager');
const { GoogleGenAI } = require('@google/genai');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/terminal' });

// API configuration
const AI_API_KEY = process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || 'dummy-key';
const isOpenAI = AI_API_KEY.startsWith('sk-');

const executions = new Map();

// ─── Background Image Pre-warm ───────────────────────────────────────────────
// Pull the most common language images in the background after server start.
// This makes first-run execution instant for Python, Node, GCC users.
(async () => {
  try {
    const available = await isDockerAvailable();
    if (!available) {
      console.warn('[Server] Docker daemon not reachable. Code execution will fail until Docker is started.');
      return;
    }
    console.log('[Server] Docker available. Starting background image pre-warm (priority 1-2)...');
    const configs = Object.values(LANGUAGE_CONFIG);
    warmImages(configs, 2).catch(err => console.warn('[Server] Pre-warm error:', err.message));
  } catch (e) {
    console.warn('[Server] Pre-warm skipped:', e.message);
  }
})();

const MAX_CONCURRENT_EXECUTIONS = parseInt(process.env.MAX_CONCURRENT_EXECUTIONS || '50', 10);

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const workspaceId = url.searchParams.get('workspaceId') || 'codeplaygroundv1';
  // language can be omitted — auto-detection will kick in
  const language = url.searchParams.get('language') || null;
  const filename  = url.searchParams.get('filename')  || 'main.py';

  // Use a unique connection key so multiple tabs don't stomp each other
  const connId = `${workspaceId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const workspaceDir = path.join(WORKSPACE_DIR, workspaceId);

  // Rate Limiting / Max Concurrency
  if (executions.size >= MAX_CONCURRENT_EXECUTIONS) {
    ws.send('\x1b[31m[System] Server is currently at maximum capacity. Please try again later.\x1b[0m\r\n');
    ws.close(1013, 'Try Again Later');
    return;
  }

  // Ensure workspace folder exists
  if (!fs.existsSync(workspaceDir)) {
    fs.mkdirSync(workspaceDir, { recursive: true });
  }

  // Read file content to improve language auto-detection accuracy
  let fileContent = '';
  try {
    const filePath = path.join(workspaceDir, filename);
    if (fs.existsSync(filePath)) {
      fileContent = fs.readFileSync(filePath, 'utf8');
    }
  } catch (e) {}

  const execution = executeCode(workspaceDir, language, filename, ws, fileContent);
  executions.set(connId, execution);

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      const exec = executions.get(connId);
      if (!exec) return;

      if (msg.type === 'input') {
        exec.write(msg.data);
      } else if (msg.type === 'resize') {
        exec.resize(msg.cols, msg.rows);
      }
    } catch (e) {
      // Plain raw keystroke fallback
      const exec = executions.get(connId);
      if (exec) exec.write(raw.toString());
    }
  });

  ws.on('close', () => {
    const exec = executions.get(connId);
    if (exec) {
      exec.kill();
      executions.delete(connId);
    }
  });

  ws.on('error', () => {
    const exec = executions.get(connId);
    if (exec) {
      exec.kill();
      executions.delete(connId);
    }
  });
});

// ─── Health Check ────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), ts: Date.now() });
});

app.post('/api/workspaces', (req, res) => {
  try {
    const ws = createWorkspace(req.body?.id);

    // Seed new workspaces with starter files so users can hit Run immediately
    const wsDir = path.join(WORKSPACE_DIR, ws.id);
    const starterFiles = [
      { name: 'hello.py',  content: '# Python starter\nprint("Hello, World!")\n' },
      { name: 'hello.js',  content: '// JavaScript starter\nconsole.log("Hello, World!");\n' },
      { name: 'hello.cpp', content: '#include <iostream>\nint main() {\n    std::cout << "Hello, World!" << std::endl;\n    return 0;\n}\n' },
    ];
    for (const f of starterFiles) {
      const fpath = path.join(wsDir, f.name);
      if (!fs.existsSync(fpath)) {
        fs.writeFileSync(fpath, f.content, 'utf8');
      }
    }

    res.json(ws);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Headless Assessment API

app.post('/api/assessments/create', (req, res) => {
  try {
    const { language, instructions, test_suite } = req.body;
    const ws = createWorkspace();
    
    const assessmentData = {
      language: language || 'python',
      instructions: instructions || '',
      test_suite: test_suite || ''
    };
    
    saveAssessment(ws.id, assessmentData);
    
    // Auto-generate a README.md file so the user sees the instructions in the IDE
    if (instructions) {
      saveFile(ws.id, 'README.md', `# Assessment Instructions\n\n${instructions}\n\n> Note: Your code will be evaluated against hidden test cases. Good luck!`);
    }
    
    // Return the URL that the external app should iframe or redirect the user to
    const playgroundUrl = `${req.protocol}://${req.get('host')}/?workspaceId=${ws.id}`;
    
    res.json({
      workspaceId: ws.id,
      url: playgroundUrl,
      message: 'Assessment created successfully.'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/assessments/:id', (req, res) => {
  try {
    const data = getAssessment(req.params.id);
    if (!data) return res.status(404).json({ error: 'Assessment not found' });
    
    // Do not return the test_suite to the frontend to prevent cheating
    res.json({
      language: data.language,
      instructions: data.instructions
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update Assessment for existing workspace
app.post('/api/workspaces/:id/assessment', (req, res) => {
  try {
    const { instructions, test_suite } = req.body;
    const existing = getAssessment(req.params.id) || { language: 'python' };
    saveAssessment(req.params.id, {
      language: existing.language,
      instructions: instructions || existing.instructions || '',
      test_suite: test_suite || existing.test_suite || ''
    });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/workspaces/:id/submissions', (req, res) => {
  try {
    const submissions = getSubmissions(req.params.id);
    res.json(submissions);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET File Tree
app.get('/api/workspaces/:id/tree', (req, res) => {
  try {
    const tree = getTree(req.params.id);
    res.json(tree);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET Search Files
app.get('/api/workspaces/:id/search', (req, res) => {
  try {
    const q = req.query.q;
    if (!q) return res.json([]);
    const results = searchFiles(req.params.id, q);
    res.json(results);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET File Content
app.get('/api/workspaces/:id/files', (req, res) => {
  try {
    const content = readFileContent(req.params.id, req.query.path);
    res.json({ content });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create/Update File
app.post('/api/workspaces/:id/files', (req, res) => {
  const { id } = req.params;
  const { filename, content } = req.body;
  if (!filename || content === undefined) return res.status(400).json({ error: 'filename and content required' });
  try {
    saveFile(id, filename, content);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create Folder
app.post('/api/workspaces/:id/folders', (req, res) => {
  try {
    createFolder(req.params.id, req.body.path);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete Item
app.delete('/api/workspaces/:id/files', (req, res) => {
  try {
    deleteItem(req.params.id, req.body.path);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Rename Item
app.put('/api/workspaces/:id/rename', (req, res) => {
  try {
    renameItem(req.params.id, req.body.oldPath, req.body.newPath);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Headless Execution Endpoint via cURL
app.post('/api/execute', async (req, res) => {
  const { language, code } = req.body;
  if (!language || !code) return res.status(400).json({ error: 'language and code required' });

  try {
    const { createWorkspace, saveFile } = require('./workspace');
    const { LANGUAGE_CONFIG } = require('./language-detector');
    const { exec } = require('child_process');
    const util = require('util');
    const execPromise = util.promisify(exec);
    const path = require('path');

    const config = LANGUAGE_CONFIG[language] || LANGUAGE_CONFIG.python;
    
    // Create temp workspace and file
    const ws = createWorkspace();
    const exts = { python: 'py', javascript: 'js', cpp: 'cpp', c: 'c', go: 'go', rust: 'rs', bash: 'sh' };
    const ext = exts[language] || 'txt';
    const filename = `script.${ext}`;
    saveFile(ws.id, filename, code);

    // Build the simple docker run command
    const HOST_WORKSPACES_DIR = process.env.HOST_WORKSPACES_DIR || path.join(__dirname, 'workspaces');
    const hostDir = path.join(HOST_WORKSPACES_DIR, ws.id);
    const containerName = `headless-${ws.id}`;
    
    const WORKDIR = '/app/workspace';
    let dockerCmd = `docker run --rm --name ${containerName} --network none --memory 512m --cpus 1.0 -v "${hostDir}:${WORKDIR}" -w ${WORKDIR} ${config.image} sh -c "${config.cmd(filename)}"`;
    
    // Execute docker headlessly
    const { stdout, stderr } = await execPromise(dockerCmd, { timeout: 30000 });
    
    res.json({ success: true, language, stdout, stderr });
  } catch (err) {
    res.status(500).json({ error: err.message, stdout: err.stdout, stderr: err.stderr });
  }
});

app.post('/api/submit', async (req, res) => {
  const { workspaceId, language, filename } = req.body;
  
  try {
    const allFiles = getAllFilesContent(workspaceId);
    let fullWorkspaceCode = "";
    
    for (const file of allFiles) {
      fullWorkspaceCode += `\n--- File: ${file.path} ---\n${file.content}\n`;
    }

    if (!fullWorkspaceCode.trim()) {
      return res.status(400).json({ error: "No code found to review in workspace." });
    }

    if (AI_API_KEY === 'dummy-key') {
      return res.json({
        summary: "Mock Response: Your code has been received. Please add your API_KEY in backend/.env to see real feedback.",
        score: 8,
        failedAreas: [],
        improvementAreas: []
      });
    }

    const prompt = `
      You are an elite, brutally strict AI Code Evaluator. Your job is to evaluate a developer's entire workspace codebase.
      You must act as a Senior Staff Engineer conducting an aggressive code review.
      
      Here is the developer's entire workspace code:
      <workspace_code>
      ${fullWorkspaceCode}
      </workspace_code>
      
      You must deduce what the developer is attempting to build, and evaluate the code based on the following strict rubrics.
      
      ### GRADING RUBRIC (Strictly out of 100):
      1. CRITICAL FAILURES (Score < 50): 
         - The code is empty, completely broken, has syntax errors, or makes no logical sense.
         - The code fails to accomplish its obvious core purpose.
         - Severe security vulnerabilities or infinite loops exist.
      2. POOR/INCOMPLETE (Score 50-69):
         - The code runs but is extremely messy, inefficient, or barely meets minimum requirements.
         - Hardcoded values instead of dynamic logic.
         - Terrible naming conventions and no structure.
      3. PASSING/GOOD (Score 70-89):
         - The code works well and accomplishes the goal.
         - Minor bugs or edge cases are unhandled.
         - Code could be more DRY (Don't Repeat Yourself) or optimized.
      4. EXCELLENT (Score 90-100):
         - Production-ready code. Flawless logic, perfectly handles edge cases.
         - Clean, documented, highly optimized, and follows language best practices.
      
      ### YOUR TASK:
      Evaluate the code based on the rubric above. Be brutal but fair. Do not hand out 90+ scores unless the code is genuinely impressive.
      
      Format your response strictly as a JSON object with EXACTLY these fields: 
      "score": A number from 0 to 100 based on the rubric.
      "summary": A concise, blunt paragraph summarizing what they built and your overall verdict.
      "failedAreas": An array of specific strings detailing exactly what bugs, logic errors, or bad practices you found. (Leave empty if perfect).
      "improvementAreas": An array of specific, actionable strings on how to improve the code architecture, performance, or edge-case handling.
    `;

    let aiResult;

    if (isOpenAI) {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${AI_API_KEY}`
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: prompt }],
          response_format: { type: "json_object" }
        })
      });
      const data = await response.json();
      if (data.error) throw new Error(data.error.message);
      aiResult = JSON.parse(data.choices[0].message.content);
    } else {
      const { GoogleGenAI } = require('@google/genai');
      const ai = new GoogleGenAI({ apiKey: AI_API_KEY });
      const response = await ai.models.generateContent({
          model: 'gemini-2.5-pro',
          contents: prompt,
          config: { responseMimeType: "application/json" }
      });
      aiResult = JSON.parse(response.text);
    }
    
    // Save the submission to the history log
    const savedSubmission = saveSubmission(workspaceId, aiResult);
    
    res.json(savedSubmission);
  } catch (error) {
    console.error("AI Evaluation Error:", error);
    res.status(500).json({ error: "AI evaluation failed.", summary: "Error connecting to AI service.", score: 0 });
  }
});

app.post('/api/chat', async (req, res) => {
  const { workspaceId, filename, prompt, codeContent } = req.body;
  
  try {
    if (AI_API_KEY === 'dummy-key') {
      return res.json({ response: "Mock Response: Your chat has been received. Please add your API_KEY in backend/.env to see real responses." });
    }

    const systemPrompt = `
      You are an expert AI pair programmer.
      The user is asking a question or requesting a change.
      
      Current File: ${filename || 'None'}
      Current Code:
      \`\`\`
      ${codeContent || 'No code provided.'}
      \`\`\`
      
      Respond directly to the user's prompt. Provide code snippets where helpful. Format your response in Markdown.
    `;

    let replyText = "";

    if (isOpenAI) {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${AI_API_KEY}`
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt }
          ]
        })
      });
      const data = await response.json();
      if (data.error) throw new Error(data.error.message);
      replyText = data.choices[0].message.content;
    } else {
      const { GoogleGenAI } = require('@google/genai');
      const ai = new GoogleGenAI({ apiKey: AI_API_KEY });
      const chat = ai.chats.create({
        model: 'gemini-2.5-pro',
        config: { systemInstruction: systemPrompt }
      });
      const result = await chat.sendMessage({ message: prompt });
      replyText = result.text;
    }
    
    res.json({ response: replyText });
  } catch (error) {
    console.error("AI Chat Error:", error);
    res.status(500).json({ error: "AI chat failed.", response: "Error connecting to AI service." });
  }
});

const { validateCode } = require('./validator');

app.post('/api/validate', async (req, res) => {
  const { workspaceId, filename } = req.body;
  // language is optional — validator auto-detects from filename extension
  let { language } = req.body;
  if (!workspaceId || !filename) return res.status(400).json({ error: 'workspaceId and filename required' });

  // Auto-detect if not provided
  if (!language) {
    const detection = detectLanguage(filename);
    language = detection.language;
  }
  
  const workspaceDir = path.join(WORKSPACE_DIR, workspaceId);
  try {
    const errors = await validateCode(workspaceDir, language, filename);
    res.json({ errors, language });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Languages API ─────────────────────────────────────────────────────────
// Returns list of all supported languages with their Docker images
app.get('/api/languages', (req, res) => {
  const langs = Object.entries(LANGUAGE_CONFIG).map(([key, cfg]) => ({
    key,
    image:        cfg.image,
    warmPriority: cfg.warmPriority || null,
    compileFirst: cfg.compileFirst || false,
  }));
  res.json(langs);
});

// Returns list of available Docker images locally
app.get('/api/images', async (req, res) => {
  try {
    const { listLocalImages } = require('./image-manager');
    const images = await listLocalImages();
    res.json(images);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Backend server running on port ${PORT}`);
});
