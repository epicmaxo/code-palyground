const express = require('express');
const cors = require('cors');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const { createWorkspace, workspaceExists, ensureWorkspace, normalizeUserPath, saveFile, readFileContent, createFolder, deleteItem, renameItem, getTree, searchFiles, saveSubmission, getSubmissions, getAllFilesContent, WORKSPACE_DIR } = require('./workspace');
const { executeCode, LANGUAGE_CONFIG } = require('./docker');
const { detectLanguage } = require('./language-detector');
const { warmImages, isDockerAvailable } = require('./image-manager');
const db = require('./db');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/terminal' });

// API configuration
const AI_API_KEY = process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || '';
const isOpenAI = AI_API_KEY.startsWith('sk-');

const TASK_STATUS = {
  RECEIVED: 'received',
  ACTIVE: 'active',
  SUBMITTED: 'submitted',
  GRADING: 'grading',
  FAILED: 'failed',
  COMPLETED: 'completed',
};

function sanitizeIdentifier(value, fieldName) {
  if (!value || typeof value !== 'string') {
    throw new Error(`${fieldName} is required`);
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(value)) {
    throw new Error(`Invalid ${fieldName}`);
  }

  return value;
}

function parseTaskPayload(body = {}) {
  const taskPayload = body.task && typeof body.task === 'object' ? body.task : body;
  const taskId = sanitizeIdentifier(body.taskId || `task_${Date.now()}`, 'taskId');
  const sessionId = sanitizeIdentifier(body.sessionId || body.workspaceId || `session_${Date.now()}`, 'sessionId');
  const userId = sanitizeIdentifier(body.userId || 'anonymous', 'userId');
  const workspaceId = sanitizeIdentifier(body.workspaceId || sessionId, 'workspaceId');

  return {
    taskId,
    sessionId,
    userId,
    workspaceId,
    title: taskPayload.title || body.title || 'New Task',
    description: taskPayload.description || body.description || '',
    criteria: Array.isArray(taskPayload.requirements)
      ? taskPayload.requirements.join('\n')
      : taskPayload.criteria || body.criteria || '',
    requirements: Array.isArray(taskPayload.requirements) ? taskPayload.requirements : [],
    initialFiles: Array.isArray(body.initialFiles) ? body.initialFiles : [],
  };
}

function getTaskByWorkspaceId(workspaceId) {
  const stmt = db.prepare('SELECT * FROM tasks WHERE workspaceId = ? ORDER BY created_at DESC LIMIT 1');
  return stmt.get(workspaceId);
}

function getTaskSessionBySessionId(sessionId) {
  const stmt = db.prepare('SELECT * FROM task_sessions WHERE sessionId = ?');
  return stmt.get(sessionId);
}

function persistTaskAndSession(taskRecord) {
  const insertTask = db.prepare('INSERT INTO tasks (id, workspaceId, sessionId, userId, title, description, criteria, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insertTask.run(
    taskRecord.taskId,
    taskRecord.workspaceId,
    taskRecord.sessionId,
    taskRecord.userId,
    taskRecord.title,
    taskRecord.description,
    taskRecord.criteria,
    TASK_STATUS.ACTIVE
  );

  const insertSession = db.prepare('INSERT INTO task_sessions (sessionId, taskId, userId, workspaceId, status) VALUES (?, ?, ?, ?, ?)');
  insertSession.run(
    taskRecord.sessionId,
    taskRecord.taskId,
    taskRecord.userId,
    taskRecord.workspaceId,
    TASK_STATUS.ACTIVE
  );
}

function updateTaskLifecycle(taskId, sessionId, status) {
  const updateTask = db.prepare('UPDATE tasks SET status = ? WHERE id = ?');
  updateTask.run(status, taskId);

  const updateSession = db.prepare('UPDATE task_sessions SET status = ? WHERE sessionId = ?');
  updateSession.run(status, sessionId);
}

function buildTaskResponse(task, session) {
  if (!task || !session) {
    return null;
  }

  return {
    id: task.id,
    sessionId: session.sessionId,
    userId: session.userId,
    workspaceId: task.workspaceId,
    title: task.title,
    description: task.description,
    criteria: task.criteria,
    status: session.status,
    requirements: task.criteria
      .split(/\r?\n/)
      .map(item => item.trim())
      .filter(Boolean),
  };
}

function ensureAiConfigured() {
  if (!AI_API_KEY) {
    const error = new Error('AI service is not configured on the server.');
    error.statusCode = 503;
    throw error;
  }
}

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
  const workspaceId = url.searchParams.get('workspaceId');
  // language can be omitted — auto-detection will kick in
  const language = url.searchParams.get('language') || null;
  const filename  = url.searchParams.get('filename');
  const interactive = url.searchParams.get('interactive') === 'true';

  // Use a unique connection key so multiple tabs don't stomp each other
  const connId = `${workspaceId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  let workspaceDir;

  // Rate Limiting / Max Concurrency
  if (executions.size >= MAX_CONCURRENT_EXECUTIONS) {
    ws.send('\x1b[31m[System] Server is currently at maximum capacity. Please try again later.\x1b[0m\r\n');
    ws.close(1013, 'Try Again Later');
    return;
  }

  try {
    workspaceDir = ensureWorkspace(workspaceId);
  } catch (error) {
    ws.send(`\x1b[31m[System] ${error.message}\x1b[0m\r\n`);
    ws.close(1008, 'Workspace Required');
    return;
  }

  if (!interactive) {
    try {
      normalizeUserPath(filename || '');
    } catch (error) {
      ws.send(`\x1b[31m[System] ${error.message}\x1b[0m\r\n`);
      ws.close(1008, 'Invalid File');
      return;
    }
  }

  // Read file content to improve language auto-detection accuracy
  let fileContent = '';
  try {
    const filePath = interactive ? workspaceDir : path.join(workspaceDir, filename);
    if (fs.existsSync(filePath)) {
      fileContent = fs.readFileSync(filePath, 'utf8');
    }
  } catch (e) {}

    const execution = executeCode(workspaceDir, language, filename || '', ws, fileContent, interactive);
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
    res.json(ws);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/workspaces/:id', (req, res) => {
  try {
    const exists = workspaceExists(req.params.id);
    if (!exists) {
      return res.status(404).json({ error: 'Workspace not found' });
    }
    res.json({ id: req.params.id, exists: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// ─── Task API (SQLite Integration) ──────────────────────────────────────────

app.post('/api/tasks', (req, res) => {
  try {
    const payload = parseTaskPayload(req.body);
    createWorkspace(payload.workspaceId);

    if (payload.initialFiles.length > 0) {
      payload.initialFiles.forEach(file => {
        if (file.filename && file.content !== undefined) {
          saveFile(payload.workspaceId, file.filename, file.content);
        }
      });
    } else {
      saveFile(payload.workspaceId, 'README.md', `# ${payload.title}\n\n${payload.description}\n\n### Requirements:\n${payload.criteria}`);
    }

    persistTaskAndSession(payload);

    const playgroundUrl = `${req.protocol}://${req.get('host')}/?workspaceId=${payload.workspaceId}&taskId=${payload.taskId}&sessionId=${payload.sessionId}&userId=${payload.userId}`;
    
    res.json({
      taskId: payload.taskId,
      sessionId: payload.sessionId,
      userId: payload.userId,
      workspaceId: payload.workspaceId,
      status: TASK_STATUS.ACTIVE,
      url: playgroundUrl,
      message: 'Task created successfully.'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/workspaces/:id/task', (req, res) => {
  try {
    const task = getTaskByWorkspaceId(req.params.id);
    const requestedSessionId = req.query.sessionId;
    const session = requestedSessionId ? getTaskSessionBySessionId(requestedSessionId) : db.prepare('SELECT * FROM task_sessions WHERE workspaceId = ?').get(req.params.id);

    if (!task || !session) {
      return res.json({
        mode: 'freeplay',
        task: null,
        message: 'No task assigned',
        description: 'Explore the workspace and build something of your own.'
      });
    }

    res.json({
      mode: 'task',
      task: buildTaskResponse(task, session)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/task-sessions/:sessionId', (req, res) => {
  try {
    const sessionId = sanitizeIdentifier(req.params.sessionId, 'sessionId');
    const userId = sanitizeIdentifier(req.query.userId || 'anonymous', 'userId');
    const taskId = sanitizeIdentifier(req.query.taskId || '', 'taskId');
    const session = getTaskSessionBySessionId(sessionId);

    if (!session || session.userId !== userId || session.taskId !== taskId) {
      return res.status(404).json({ valid: false, error: 'Task session not found' });
    }

    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    if (!task) {
      return res.status(404).json({ valid: false, error: 'Task not found' });
    }

    res.json({
      valid: true,
      mode: 'task',
      task: buildTaskResponse(task, session)
    });
  } catch (error) {
    res.status(400).json({ valid: false, error: error.message });
  }
});

app.get('/api/tasks', (req, res) => {
  try {
    const stmt = db.prepare('SELECT * FROM tasks ORDER BY created_at DESC');
    res.json(stmt.all());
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
    if (!req.query.path) return res.status(400).json({ error: 'path required' });
    const content = readFileContent(req.params.id, req.query.path);
    res.json({ content });
  } catch (error) {
    res.status(400).json({ error: error.message });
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
    res.status(400).json({ error: error.message });
  }
});

// Create Folder
app.post('/api/workspaces/:id/folders', (req, res) => {
  try {
    if (!req.body.path) return res.status(400).json({ error: 'path required' });
    createFolder(req.params.id, req.body.path);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Delete Item
app.delete('/api/workspaces/:id/files', (req, res) => {
  try {
    if (!req.body.path) return res.status(400).json({ error: 'path required' });
    deleteItem(req.params.id, req.body.path);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Rename Item
app.put('/api/workspaces/:id/rename', (req, res) => {
  try {
    if (!req.body.oldPath || !req.body.newPath) return res.status(400).json({ error: 'oldPath and newPath required' });
    renameItem(req.params.id, req.body.oldPath, req.body.newPath);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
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
  const { workspaceId, language, filename, taskId, sessionId, userId } = req.body;
  
  try {
    const task = getTaskByWorkspaceId(workspaceId);
    const session = sessionId ? getTaskSessionBySessionId(sessionId) : null;

    if (task && session) {
      if (session.taskId !== task.id) {
        return res.status(400).json({ error: 'Task/session mismatch.' });
      }

      if (taskId && task.id !== taskId) {
        return res.status(400).json({ error: 'Task ID mismatch.' });
      }

      if (userId && session.userId !== userId) {
        return res.status(403).json({ error: 'User is not authorized for this task session.' });
      }

      updateTaskLifecycle(task.id, session.sessionId, TASK_STATUS.SUBMITTED);
      updateTaskLifecycle(task.id, session.sessionId, TASK_STATUS.GRADING);
    }

    const allFiles = getAllFilesContent(workspaceId);
    let fullWorkspaceCode = "";
    
    for (const file of allFiles) {
      fullWorkspaceCode += `\n--- File: ${file.path} ---\n${file.content}\n`;
    }

    if (!fullWorkspaceCode.trim()) {
      return res.status(400).json({ error: "No code found to review in workspace." });
    }

    // Fetch the task requirements for this workspace
    const evaluationMode = task ? 'task' : 'freeplay';

    const taskContext = task ? `
      ### TASK REQUIREMENTS:
      Title: ${task.title}
      Description: ${task.description}
      Criteria: ${task.criteria}
    ` : `
      ### TASK REQUIREMENTS:
      (No specific task assigned. Evaluate the code based on general software engineering best practices).
    `;

    ensureAiConfigured();

    const prompt = `
      You are an elite, brutally strict AI Code Evaluator. Your job is to evaluate a developer's entire workspace codebase.
      You must act as a Senior Staff Engineer conducting an aggressive code review.
      
      Here is the developer's entire workspace code:
      <workspace_code>
      ${fullWorkspaceCode}
      </workspace_code>
      
      ${taskContext}
      
      You must deduce what the developer is attempting to build, and evaluate the code specifically against the TASK REQUIREMENTS provided above.
      
      ### GRADING RUBRIC (Strictly out of 100):
      1. CRITICAL FAILURES (Score < 50): 
         - The code completely ignores the Task Requirements or is entirely broken.
         - Syntax errors, missing logic, or makes no logical sense.
      2. POOR/INCOMPLETE (Score 50-69):
         - The code partially meets the requirements but is extremely messy or incomplete.
         - Hardcoded values, terrible naming conventions, poor architecture.
      3. PASSING/GOOD (Score 70-89):
         - The code fulfills the Task Requirements effectively.
         - Minor bugs, edge cases unhandled, or minor DRY violations.
      4. EXCELLENT (Score 90-100):
         - Production-ready code. Flawless logic perfectly meeting the Task Requirements.
         - Clean, documented, optimized, follows best practices.
      
      ### YOUR TASK:
      Evaluate the code based on the rubric above. Be brutal but fair. Do not hand out 90+ scores unless the code perfectly matches all Task criteria.
      
      Format your response strictly as a JSON object with EXACTLY these fields: 
      "score": A number from 0 to 100 based on the rubric.
      "summary": A concise, blunt paragraph summarizing your verdict based on the task requirements.
      "failedAreas": An array of specific strings detailing exactly what criteria failed or what bugs exist. (Leave empty if perfect).
      "improvementAreas": An array of specific, actionable strings on how to improve the code.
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
    const savedSubmission = saveSubmission(workspaceId, {
      ...aiResult,
      mode: evaluationMode,
      taskTitle: task?.title || null,
      taskId: task?.id || null,
      sessionId: session?.sessionId || null,
      taskStatus: task && session ? ((aiResult.score || 0) >= 70 ? TASK_STATUS.COMPLETED : TASK_STATUS.FAILED) : null,
      filename,
      language,
    });

    if (task && session) {
      const finalStatus = (aiResult.score || 0) >= 70 ? TASK_STATUS.COMPLETED : TASK_STATUS.FAILED;
      updateTaskLifecycle(task.id, session.sessionId, finalStatus);
    }
    
    res.json(savedSubmission);
  } catch (error) {
    try {
      if (taskId && sessionId) {
        updateTaskLifecycle(taskId, sessionId, TASK_STATUS.FAILED);
      }
    } catch (lifecycleError) {}
    console.error("AI Evaluation Error:", error);
    res.status(error.statusCode || 500).json({ error: "AI evaluation failed.", mode: 'system_error', summary: error.statusCode === 503 ? "AI evaluation is not configured on the server." : "Error connecting to AI service.", score: 0 });
  }
});

app.post('/api/chat', async (req, res) => {
  const { workspaceId, filename, prompt, codeContent } = req.body;
  
  try {
    ensureAiConfigured();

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
    res.status(error.statusCode || 500).json({ error: "AI chat failed.", response: error.statusCode === 503 ? "AI chat is not configured on the server." : "Error connecting to AI service." });
  }
});

const { validateCode } = require('./validator');

app.post('/api/validate', async (req, res) => {
  const { workspaceId, filename } = req.body;
  // language is optional — validator auto-detects from filename extension
  let { language } = req.body;
  if (!workspaceId || !filename) return res.status(400).json({ error: 'workspaceId and filename required' });

  try {
    normalizeUserPath(filename);
    ensureWorkspace(workspaceId);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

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
