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
const { createLaunchToken, verifyLaunchToken: verifyLaunchTokenEngine, revokeLaunchToken } = require('./launch-engine');
const { startCleanupDaemon } = require('./cleanup-engine');
const { verifyLaunchToken, sendCompletionWebhook, getSecret } = require('./integration');


const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/terminal' });

const TASK_STATUS = {
  RECEIVED: 'received',
  ACTIVE: 'active',
  SUBMITTED: 'submitted',
  GRADING: 'grading',
  FAILED: 'failed',
  COMPLETED: 'completed',
};

const executions = new Map();

// Initialize background VM container resource cleanup daemon
startCleanupDaemon(executions, 60000);

// ─── Rate Limiting Middleware (Section 82) ─────────────────────────────────
const rateLimitMap = new Map();
function rateLimiter(maxRequests = 60, windowMs = 60000) {
  return (req, res, next) => {
    const key = req.headers['x-launch-token'] || req.ip;
    const now = Date.now();
    let record = rateLimitMap.get(key);
    if (!record || now - record.startTime > windowMs) {
      record = { count: 1, startTime: now };
    } else {
      record.count += 1;
    }
    rateLimitMap.set(key, record);

    if (record.count > maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Rate limit exceeded.' });
    }
    next();
  };
}

// ─── Launch Token Authorization Middleware (Section 77 & 80) ───────────────
function authorizeLaunchToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const launchToken = (authHeader && authHeader.startsWith('Bearer ')) 
    ? authHeader.slice(7) 
    : (req.headers['x-launch-token'] || req.query.token || req.body.token);

  if (!launchToken) {
    return res.status(401).json({ expired: false, error: 'Unauthorized: Launch token missing.' });
  }

  const verification = verifyLaunchTokenEngine(launchToken);
  if (!verification || !verification.valid) {
    return res.status(401).json({ expired: verification.expired, error: verification.error });
  }

  const targetWorkspaceId = req.params.id || req.body.workspaceId || req.query.workspaceId;
  if (targetWorkspaceId && verification.tokenRecord.workspaceId !== targetWorkspaceId) {
    return res.status(403).json({ expired: false, error: 'Access denied: Workspace mismatch.' });
  }

  req.launch = verification.tokenRecord;
  next();
}

// ─── Unified AI Caller supporting Azure OpenAI, OpenAI & Gemini ──────────────
async function callAI({ messages, jsonMode = false, systemInstruction = null }) {
  const azureKey = process.env.AZURE_OPENAI_KEY;
  const azureEndpoint = process.env.AZURE_OPENAI_ENDPOINT;
  const azureModel = process.env.AZURE_OPENAI_MODEL || 'gpt-4o';
  const openAiKey = process.env.OPENAI_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  const formattedMessages = systemInstruction 
    ? [{ role: 'system', content: systemInstruction }, ...messages]
    : messages;

  if (azureKey && azureEndpoint) {
    const res = await fetch(azureEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': azureKey,
        'Authorization': `Bearer ${azureKey}`
      },
      body: JSON.stringify({
        model: azureModel,
        messages: formattedMessages,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
      })
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
    if (data.choices && data.choices[0]?.message?.content) {
      return data.choices[0].message.content;
    }
  }

  if (openAiKey && openAiKey.startsWith('sk-')) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${openAiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: formattedMessages,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
      })
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message);
    return data.choices[0].message.content;
  }

  if (geminiKey) {
    const { GoogleGenAI } = require('@google/genai');
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const userPrompt = messages.map(m => m.content).join('\n\n');
    const fullPrompt = systemInstruction ? `${systemInstruction}\n\n${userPrompt}` : userPrompt;
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-pro',
      contents: fullPrompt,
      config: jsonMode ? { responseMimeType: 'application/json' } : {}
    });
    return response.text;
  }

  throw new Error('No AI service (Azure OpenAI, OpenAI, or Gemini) is configured on the server.');
}

function ensureAiConfigured() {
  if (!process.env.AZURE_OPENAI_KEY && !process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY) {
    const error = new Error('AI service is not configured on the server.');
    error.statusCode = 503;
    throw error;
  }
}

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
  const userId = sanitizeIdentifier(body.userId || body.externalUserId || 'anonymous', 'userId');
  const workspaceId = sanitizeIdentifier(body.workspaceId || sessionId, 'workspaceId');

  const title = taskPayload.title || body.title || 'New Task';
  const description = taskPayload.description || body.description || '';
  const criteria = Array.isArray(taskPayload.requirements)
    ? taskPayload.requirements.join('\n')
    : taskPayload.criteria || body.criteria || '';

  const specification = {
    taskId,
    sessionId,
    userId,
    workspaceId,
    title,
    description,
    difficulty: taskPayload.difficulty || 'intermediate',
    language: taskPayload.language || 'html',
    initialFiles: Array.isArray(body.initialFiles) ? body.initialFiles : [],
    requiredFiles: Array.isArray(taskPayload.requiredFiles) ? taskPayload.requiredFiles : ['index.html', 'styles.css'],
    allowedFiles: Array.isArray(taskPayload.allowedFiles) ? taskPayload.allowedFiles : ['index.html', 'styles.css', 'script.js'],
    expectedFunctionality: Array.isArray(taskPayload.expectedFunctionality)
      ? taskPayload.expectedFunctionality
      : ['Login form exists', 'Email field exists', 'Password field exists', 'Submit button exists'],
    requiredConcepts: Array.isArray(taskPayload.requiredConcepts) ? taskPayload.requiredConcepts : ['HTML Forms', 'CSS Styling'],
    constraints: Array.isArray(taskPayload.constraints) ? taskPayload.constraints : ['Do not use external libraries'],
    inputSpecification: taskPayload.inputSpecification || 'User enters email and password into form inputs.',
    outputSpecification: taskPayload.outputSpecification || 'Rendered login interface matching functional requirements.',
    testCases: Array.isArray(taskPayload.testCases) ? taskPayload.testCases : [
      { type: 'file_exists', target: 'index.html' },
      { type: 'file_exists', target: 'styles.css' },
      { type: 'html_selector', target: 'index.html', selector: 'form' },
      { type: 'html_selector', target: 'index.html', selector: 'email' },
      { type: 'html_selector', target: 'index.html', selector: 'password' },
      { type: 'html_selector', target: 'index.html', selector: 'submit' },
    ],
    gradingCriteria: Array.isArray(taskPayload.gradingCriteria)
      ? taskPayload.gradingCriteria
      : ['Required files exist', 'Valid HTML form structure', 'Required form controls present'],
    submissionRequirements: Array.isArray(taskPayload.submissionRequirements)
      ? taskPayload.submissionRequirements
      : ['Submission must contain valid index.html and styles.css']
  };

  return {
    taskId,
    sessionId,
    userId,
    workspaceId,
    title,
    description,
    criteria,
    requirements: Array.isArray(taskPayload.requirements) ? taskPayload.requirements : [],
    initialFiles: specification.initialFiles || (Array.isArray(body.initialFiles) ? body.initialFiles : []),
    specification: {
      ...specification,
      callbackUrl: taskPayload.callbackUrl || body.callbackUrl || null,
      returnUrl: taskPayload.returnUrl || body.returnUrl || null
    },
    source: body.source || taskPayload.source || 'codeplay',
    externalUserId: body.externalUserId || userId,
    lessonId: body.lessonId || taskPayload.lessonId || null,
    courseId: body.courseId || taskPayload.courseId || null,
    caveats: Array.isArray(body.caveats) ? body.caveats : (taskPayload.caveats || []),
    studentInstructions: body.studentInstructions || taskPayload.studentInstructions || '',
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
  const specJson = JSON.stringify(taskRecord.specification || {});
  const insertTask = db.prepare('INSERT INTO tasks (id, workspaceId, sessionId, userId, title, description, criteria, status, specification, source, externalUserId, lessonId, courseId, caveats, studentInstructions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insertTask.run(
    taskRecord.taskId,
    taskRecord.workspaceId,
    taskRecord.sessionId,
    taskRecord.userId,
    taskRecord.title,
    taskRecord.description,
    taskRecord.criteria,
    TASK_STATUS.ACTIVE,
    specJson,
    taskRecord.source || 'codeplay',
    taskRecord.externalUserId || taskRecord.userId,
    taskRecord.lessonId || null,
    taskRecord.courseId || null,
    taskRecord.caveats || [],
    taskRecord.studentInstructions || ''
  );

  const insertSession = db.prepare('INSERT INTO task_sessions (sessionId, taskId, userId, workspaceId, status, source, lessonId, courseId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insertSession.run(
    taskRecord.sessionId,
    taskRecord.taskId,
    taskRecord.userId,
    taskRecord.workspaceId,
    TASK_STATUS.ACTIVE,
    taskRecord.source || 'codeplay',
    taskRecord.lessonId || null,
    taskRecord.courseId || null
  );
}

function updateTaskLifecycle(taskId, sessionId, status) {
  const updateTask = db.prepare('UPDATE tasks SET status = ? WHERE id = ?');
  updateTask.run(status, taskId);

  const updateSession = db.prepare('UPDATE task_sessions SET status = ? WHERE sessionId = ?');
  updateSession.run(status, sessionId);
}

function buildTaskResponse(task, session) {
  if (!task || !session) return null;
  let spec = null;
  try {
    if (task.specification) spec = JSON.parse(task.specification);
  } catch {}

  return {
    id: task.id,
    sessionId: session.sessionId,
    userId: session.userId,
    workspaceId: task.workspaceId,
    title: task.title,
    description: task.description,
    criteria: task.criteria,
    status: session.status,
    specification: spec,
    source: task.source || 'codeplay',
    lessonId: task.lessonId || null,
    courseId: task.courseId || null,
    caveats: task.caveats || (spec ? spec.caveats : []),
    studentInstructions: task.studentInstructions || (spec ? spec.studentInstructions : ''),
    requirements: task.criteria
      ? task.criteria.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
      : [],
  };
}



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
    console.log('[Server] Docker available. Starting background image pre-warm...');
    const configs = Object.values(LANGUAGE_CONFIG);
    warmImages(configs, 2).catch(err => console.warn('[Server] Pre-warm error:', err.message));
  } catch (e) {
    console.warn('[Server] Pre-warm skipped:', e.message);
  }
})();

const MAX_CONCURRENT_EXECUTIONS = parseInt(process.env.MAX_CONCURRENT_EXECUTIONS || '50', 10);

// ─── WebSocket Terminal Server with Session Token Auto-Disconnect (Section 81) ─
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const launchToken = url.searchParams.get('token');
  const workspaceId = url.searchParams.get('workspaceId');
  const language = url.searchParams.get('language') || null;
  const filename  = url.searchParams.get('filename');
  const interactive = url.searchParams.get('interactive') === 'true';

  if (!launchToken) {
    ws.send('\x1b[31m[System] Access denied: Launch token required.\x1b[0m\r\n');
    ws.close(4001, 'Unauthorized');
    return;
  }

  const verification = verifyLaunchTokenEngine(launchToken);
  if (!verification || !verification.valid) {
    ws.send(`\x1b[31m[System] ${verification.error}\x1b[0m\r\n`);
    ws.close(4001, 'Session Expired');
    return;
  }

  const tokenRecord = verification.tokenRecord;
  if (workspaceId && tokenRecord.workspaceId !== workspaceId) {
    ws.send('\x1b[31m[System] Access denied: Workspace mismatch.\x1b[0m\r\n');
    ws.close(4001, 'Unauthorized');
    return;
  }

  const connId = `${launchToken}|${tokenRecord.workspaceId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let workspaceDir;

  if (executions.size >= MAX_CONCURRENT_EXECUTIONS) {
    ws.send('\x1b[31m[System] Server is currently at maximum capacity. Please try again later.\x1b[0m\r\n');
    ws.close(1013, 'Try Again Later');
    return;
  }

  try {
    workspaceDir = ensureWorkspace(tokenRecord.workspaceId);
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

  let fileContent = '';
  try {
    const filePath = interactive ? workspaceDir : path.join(workspaceDir, filename);
    if (fs.existsSync(filePath)) {
      fileContent = fs.readFileSync(filePath, 'utf8');
    }
  } catch (e) {}

  const execution = executeCode(workspaceDir, language, filename || '', ws, fileContent, interactive);
  executions.set(connId, execution);

  // Auto-disconnect WebSocket and terminate execution when session expires
  const remainingMs = Math.max(1000, verification.remainingSeconds * 1000);
  const expirationTimer = setTimeout(() => {
    try {
      ws.send('\r\n\x1b[31m[System] CodePlay session expired. Connection closed & resources released.\x1b[0m\r\n');
      if (execution && typeof execution.kill === 'function') execution.kill();
      executions.delete(connId);
      ws.close(4001, 'Session Expired');
    } catch (e) {}
  }, remainingMs);

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      const exec = executions.get(connId);
      if (!exec) return;
      if (msg.type === 'input') exec.write(msg.data);
      else if (msg.type === 'resize') exec.resize(msg.cols, msg.rows);
    } catch (e) {
      const exec = executions.get(connId);
      if (exec) exec.write(raw.toString());
    }
  });

  ws.on('close', () => {
    clearTimeout(expirationTimer);
    const exec = executions.get(connId);
    if (exec) { exec.kill(); executions.delete(connId); }
  });
  ws.on('error', () => {
    clearTimeout(expirationTimer);
    const exec = executions.get(connId);
    if (exec) { exec.kill(); executions.delete(connId); }
  });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), ts: Date.now() });
});

app.get('/launch/:token', (req, res) => {
  res.redirect(`/?token=${req.params.token}`);
});

// ─── LAUNCH TOKEN API ENDPOINTS (Sections 70–72, 77–79) ────────────────────
app.post('/api/launch', rateLimiter(30), (req, res) => {
  try {
    const { taskId, userId, workspaceId, parentSessionId, expiresInMinutes } = req.body;

    let targetWorkspaceId = workspaceId;
    let targetTaskId = taskId || `task_${Date.now()}`;
    let targetUserId = userId || `user_${Date.now()}`;

    if (!targetWorkspaceId) {
      const ws = createWorkspace();
      targetWorkspaceId = ws.id;
    }

    const launchData = createLaunchToken({
      taskId: targetTaskId,
      userId: targetUserId,
      workspaceId: targetWorkspaceId,
      parentSessionId,
      expiresInMinutes,
    });

    res.json(launchData);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/launch/:token', rateLimiter(120), (req, res) => {
  try {
    const verification = verifyLaunchTokenEngine(req.params.token);
    if (!verification.valid) {
      return res.status(401).json({
        expired: verification.expired,
        error: verification.error,
      });
    }

    const rec = verification.tokenRecord;
    const task = getTaskByWorkspaceId(rec.workspaceId);
    const session = getTaskSessionBySessionId(rec.parentSessionId);

    res.json({
      valid: true,
      token: rec.token,
      workspaceId: rec.workspaceId,
      taskId: rec.taskId,
      userId: rec.userId,
      parentSessionId: rec.parentSessionId,
      expiresAt: rec.expiresAt,
      remainingSeconds: verification.remainingSeconds,
      task: task ? buildTaskResponse(task, session) : null,
    });
  } catch (error) {
    res.status(400).json({ valid: false, error: 'Invalid launch token format.' });
  }
});

app.post('/api/launch/:token/revoke', rateLimiter(20), (req, res) => {
  try {
    revokeLaunchToken(req.params.token);
    res.json({ success: true, message: 'Launch token revoked.' });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/workspaces', rateLimiter(20), (req, res) => {
  try {
    const ws = createWorkspace(req.body?.id);
    res.json(ws);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/workspaces/:id', authorizeLaunchToken, (req, res) => {
  try {
    const exists = workspaceExists(req.params.id);
    if (!exists) return res.status(404).json({ error: 'Workspace not found' });
    res.json({ id: req.params.id, exists: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// ─── Task API ─────────────────────────────────────────────────────────────
app.post('/api/tasks', rateLimiter(30), (req, res) => {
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

    const launchData = createLaunchToken({
      taskId: payload.taskId,
      userId: payload.userId,
      workspaceId: payload.workspaceId,
      parentSessionId: payload.sessionId,
    });
    
    const host = req.get('host') || '';
    const frontendHost = host.includes(':4000') ? host.replace(':4000', '') : host;
    const baseUrl = process.env.FRONTEND_URL || `${req.protocol}://${frontendHost}`;

    res.json({
      taskId: payload.taskId,
      sessionId: payload.sessionId,
      userId: payload.userId,
      workspaceId: payload.workspaceId,
      status: TASK_STATUS.ACTIVE,
      specification: payload.specification,
      token: launchData.token,
      url: `${baseUrl}/launch/${launchData.token}`,
      message: 'Task created successfully.'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/workspaces/:id/task', authorizeLaunchToken, (req, res) => {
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
    if (!task) return res.status(404).json({ valid: false, error: 'Task not found' });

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

app.get('/api/workspaces/:id/submissions', authorizeLaunchToken, (req, res) => {
  try {
    const submissions = getSubmissions(req.params.id);
    res.json(submissions);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/workspaces/:id/tree', authorizeLaunchToken, (req, res) => {
  try {
    res.json(getTree(req.params.id));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/workspaces/:id/search', authorizeLaunchToken, (req, res) => {
  try {
    const q = req.query.q;
    if (!q) return res.json([]);
    res.json(searchFiles(req.params.id, q));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/workspaces/:id/files', authorizeLaunchToken, (req, res) => {
  try {
    if (!req.query.path) return res.status(400).json({ error: 'path required' });
    res.json({ content: readFileContent(req.params.id, req.query.path) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/workspaces/:id/files', authorizeLaunchToken, (req, res) => {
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

app.post('/api/workspaces/:id/folders', authorizeLaunchToken, (req, res) => {
  try {
    if (!req.body.path) return res.status(400).json({ error: 'path required' });
    createFolder(req.params.id, req.body.path);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/api/workspaces/:id/files', authorizeLaunchToken, (req, res) => {
  try {
    if (!req.body.path) return res.status(400).json({ error: 'path required' });
    deleteItem(req.params.id, req.body.path);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.put('/api/workspaces/:id/rename', authorizeLaunchToken, (req, res) => {
  try {
    if (!req.body.oldPath || !req.body.newPath) return res.status(400).json({ error: 'oldPath and newPath required' });
    renameItem(req.params.id, req.body.oldPath, req.body.newPath);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// ─── Layered Deterministic Checks Helper (Section 35) ─────────────────────
function runLayeredDeterministicChecks(spec, allFiles, language = 'html') {
  const fileMap = {};
  for (const f of allFiles) {
    fileMap[f.path] = f.content || '';
  }

  const defaultMainFile = language === 'python' ? 'script.py' : (language === 'html' ? 'index.html' : 'index.js');
  const defaultRequiredFiles = language === 'html' ? ['index.html', 'styles.css'] : [defaultMainFile];
  const requiredFiles = spec.requiredFiles || defaultRequiredFiles;
  const testCases = spec.testCases || [];

  const requiredFilesDetails = requiredFiles.map(reqFile => {
    const exists = fileMap[reqFile] !== undefined;
    return { file: reqFile, passed: exists, message: exists ? `Required file "${reqFile}" exists.` : `Missing required file "${reqFile}".` };
  });

  const allRequiredExist = requiredFilesDetails.every(d => d.passed);

  let testPassedCount = 0;
  const testDetails = testCases.map(tc => {
    if (tc.type === 'file_exists') {
      const pass = fileMap[tc.target] !== undefined;
      if (pass) testPassedCount++;
      return { target: tc.target, passed: pass, message: pass ? `File "${tc.target}" exists.` : `Missing file "${tc.target}".` };
    } else if (tc.type === 'html_selector') {
      const content = fileMap[tc.target] || '';
      const sel = (tc.selector || '').toLowerCase();
      let pass = false;
      if (sel === 'form') pass = /<form[\s>]/i.test(content);
      else if (sel.includes('email')) pass = /<input[^>]*type=["']email["']/i.test(content) || /<input[^>]*name=["']email["']/i.test(content);
      else if (sel.includes('password')) pass = /<input[^>]*type=["']password["']/i.test(content) || /<input[^>]*name=["']password["']/i.test(content);
      else if (sel.includes('submit')) pass = /<(button|input)[^>]*(type=["']submit["']|submit)/i.test(content);
      else pass = new RegExp(`<${sel}[\\s>]`, 'i').test(content);

      if (pass) testPassedCount++;
      return { target: tc.target, selector: tc.selector, passed: pass, message: pass ? `HTML element "${tc.selector}" found.` : `Missing HTML element "${tc.selector}".` };
    } else if (tc.type === 'regex_match') {
      const content = fileMap[tc.target] || '';
      const pass = new RegExp(tc.pattern || '', 'i').test(content);
      if (pass) testPassedCount++;
      return { target: tc.target, passed: pass, message: pass ? `Pattern matched.` : `Pattern not matched.` };
    }
    return { target: tc.target, passed: true, message: 'Check passed.' };
  });

  const totalTests = testCases.length || 1;
  const testScore = Math.round((testPassedCount / totalTests) * 100);
  const deterministicScore = allRequiredExist ? testScore : Math.min(30, testScore);

  return {
    allRequiredExist,
    requiredFilesDetails,
    testPassedCount,
    totalTests,
    testDetails,
    deterministicScore
  };
}

// ─── SUBMISSION & LAYERED GRADING ENGINE (Section 34, 35, 36) ─────────────
app.post('/api/submit', authorizeLaunchToken, rateLimiter(30), async (req, res) => {
  const { workspaceId, language, filename, taskId, sessionId, userId } = req.body;
  
  try {
    const task = getTaskByWorkspaceId(workspaceId);
    const session = sessionId ? getTaskSessionBySessionId(sessionId) : null;

    if (task && session) {
      if (session.taskId !== task.id) return res.status(400).json({ error: 'Task/session mismatch.' });
      if (taskId && task.id !== taskId) return res.status(400).json({ error: 'Task ID mismatch.' });
      if (userId && session.userId !== userId) return res.status(403).json({ error: 'User is not authorized for this task session.' });

      updateTaskLifecycle(task.id, session.sessionId, TASK_STATUS.SUBMITTED);
      updateTaskLifecycle(task.id, session.sessionId, TASK_STATUS.GRADING);
    }

    const allFiles = getAllFilesContent(workspaceId);
    let fullWorkspaceCode = '';
    for (const file of allFiles) {
      fullWorkspaceCode += `\n--- File: ${file.path} ---\n${file.content}\n`;
    }

    if (!fullWorkspaceCode.trim()) {
      return res.status(400).json({ error: 'No code found to review in workspace.' });
    }

    const defaultMainFile = language === 'python' ? 'script.py' : (language === 'html' ? 'index.html' : 'index.js');
    const defaultRequiredFiles = language === 'html' ? ['index.html', 'styles.css'] : [defaultMainFile];
    let spec = { requiredFiles: defaultRequiredFiles, testCases: [] };
    if (task?.specification) {
      try { spec = JSON.parse(task.specification); } catch {}
    }

    // Layer 1–3: Execute Deterministic Checks
    const deterministicResults = runLayeredDeterministicChecks(spec, allFiles, language);

    ensureAiConfigured();

    // Layer 4: AI Qualitative Evaluation
    const systemPrompt = `
      You are CodePlay's Layered AI Grader.
      Evaluate the student's submission specifically against the provided Task Specification and Deterministic Test Results.
      Do not guess what the code means if a test check already verified it. Focus your evaluation on functional satisfaction, completeness, architecture, and code quality.
    `;

    const userPrompt = `
      ### TASK SPECIFICATION:
      Title: ${spec.title || task?.title || 'Coding Task'}
      Description: ${spec.description || task?.description || ''}
      Required Files: ${JSON.stringify(spec.requiredFiles || [])}
      Constraints: ${JSON.stringify(spec.constraints || [])}

      ### DETERMINISTIC TEST RESULTS:
      Required Files Check: ${deterministicResults.allRequiredExist ? 'PASS' : 'FAIL'}
      Details: ${JSON.stringify(deterministicResults.requiredFilesDetails)}
      Test Cases Score: ${deterministicResults.testPassedCount} / ${deterministicResults.totalTests} Passed

      ### STUDENT WORKSPACE CODE:
      <workspace_code>
      ${fullWorkspaceCode}
      </workspace_code>

      Format your response strictly as a JSON object with EXACTLY these fields:
      "score": A number from 0 to 100 representing qualitative code review score.
      "summary": A concise paragraph summarizing evaluation verdict.
      "failedAreas": An array of specific strings detailing failed criteria or bugs.
      "improvementAreas": An array of actionable improvement suggestions.
    `;

    const rawAiOutput = await callAI({
      messages: [{ role: 'user', content: userPrompt }],
      jsonMode: true,
      systemInstruction: systemPrompt
    });

    const aiResult = JSON.parse(rawAiOutput);
    const finalScore = Math.round((0.5 * (deterministicResults?.deterministicScore || 0)) + (0.5 * (aiResult.score || 0)));

    const failedAreas = [
      ...(deterministicResults?.requiredFilesDetails || []).filter(d => !d.passed).map(d => d.message),
      ...(deterministicResults?.testDetails || []).filter(d => !d.passed).map(d => d.message),
      ...(aiResult.failedAreas || [])
    ];

    const evaluationResult = {
      score: finalScore,
      summary: aiResult.summary || 'Code evaluated against task specification.',
      failedAreas,
      improvementAreas: aiResult.improvementAreas || [],
      deterministicScore: deterministicResults?.deterministicScore || 0,
      mode: task ? 'task' : 'freeplay',
      taskTitle: task?.title || null,
      taskId: task?.id || null,
      sessionId: session?.sessionId || null,
      taskStatus: task && session ? (finalScore >= 70 ? TASK_STATUS.COMPLETED : TASK_STATUS.FAILED) : null,
      filename,
      language,
      returnUrl: spec.returnUrl || null
    };

    // If a callback URL was provided, fire the webhook with the evaluation results
    if (spec.callbackUrl) {
      fetch(spec.callbackUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(evaluationResult)
      }).catch(err => console.error('Webhook dispatch failed:', err.message));
    }

    const savedSubmission = saveSubmission(workspaceId, evaluationResult);

    if (task && session) {
      updateTaskLifecycle(task.id, session.sessionId, evaluationResult.taskStatus);

      // Webhook callback to AI Learning App if task originated from learning app
      if (task.source === 'learning_app' || task.lessonId || session.lessonId) {
        const isPassed = finalScore >= 70;
        sendCompletionWebhook({
          taskId: task.id,
          sessionId: session.sessionId,
          lessonId: task.lessonId || session.lessonId,
          courseId: task.courseId || session.courseId,
          externalUserId: task.externalUserId || session.userId || userId,
          status: isPassed ? TASK_STATUS.COMPLETED : TASK_STATUS.FAILED,
          score: finalScore,
          completed: isPassed,
          summary: evaluationResult.summary,
          criteria: failedAreas
        }).catch(err => console.error('[Webhook Dispatch Error]', err.message));
      }
    }


    res.json(savedSubmission);
  } catch (error) {
    if (taskId && sessionId) {
      try { updateTaskLifecycle(taskId, sessionId, TASK_STATUS.FAILED); } catch (e) {}
    }
    console.error('AI Evaluation Error:', error);
    res.status(error.statusCode || 500).json({
      error: 'AI evaluation failed.',
      mode: 'system_error',
      summary: error.statusCode === 503 ? 'AI evaluation is not configured on the server.' : 'Error connecting to AI service.',
      score: 0
    });
  }
});

// ─── LEARNING-ONLY AI ASSISTANT & GUARDRAILS (Section 38 - 48) ────────────
function sanitizeLearningAssistantOutput(text) {
  const codeBlockRegex = /```[\s\S]*?```/g;
  let hasSolutionBlock = false;

  const sanitized = text.replace(codeBlockRegex, (block) => {
    const lines = block.split('\n');
    if (lines.length > 7 || /function|const|class|def|<body>|<html>/i.test(block)) {
      hasSolutionBlock = true;
      return `\n*💡 Hint: Inspect your code structure for the relevant elements/logic instead of copying complete solution code.*\n`;
    }
    return block;
  });

  if (hasSolutionBlock) {
    return `${sanitized}\n\n*Note: CodePlay AI operates in Learning-Only mode to guide your understanding without providing complete assignment solutions.*`;
  }
  return text;
}

// ─── AI Integration Task Endpoint ───────────────────────────────────────────
app.post('/api/integrations/learning/task', async (req, res) => {

  const secretHeader = req.headers['x-integration-secret'] || req.headers['authorization'];
  const expectedSecret = getSecret();

  if (secretHeader && secretHeader !== expectedSecret && secretHeader !== `Bearer ${expectedSecret}`) {
    return res.status(401).json({ error: 'Unauthorized integration request.' });
  }

  const { lessonId, courseId, externalUserId, externalSessionId, workspaceId: reqWorkspaceId, title, description, learningObjectives, requirements, language, starterCode, difficulty } = req.body;

  if (!lessonId || !externalUserId) {
    return res.status(400).json({ error: 'lessonId and externalUserId are required.' });
  }

  const sessionId = sanitizeIdentifier(externalSessionId || `sess_${externalUserId}_${lessonId}`, 'sessionId');
  const workspaceId = sanitizeIdentifier(reqWorkspaceId || `ws_${externalUserId}_${lessonId}`, 'workspaceId');
  const taskId = sanitizeIdentifier(`task_${sessionId}`, 'taskId');

  try {
    ensureWorkspace(workspaceId);

    // AI Task Specification Generation
    let generatedSpec = {
      caveats: [
        "Only modify the files provided in the workspace.",
        "Ensure all requirements are tested before submitting.",
        "Do not rely on external CDN scripts unless specified."
      ],
      studentInstructions: `Welcome! Your task for "${title || 'this lesson'}" is to implement the requirements below using ${language || 'code'}.`,
      initialFiles: starterCode ? [{ filename: `index.${language === 'python' ? 'py' : 'js'}`, content: starterCode }] : []
    };

    if (AI_API_KEY) {
      try {
        const specPrompt = `
          You are an AI Curriculum Architect for a coding platform.
          Generate a structured specification for a coding task based on this lesson context:
          
          Title: ${title}
          Description: ${description}
          Objectives: ${JSON.stringify(learningObjectives || [])}
          Requirements: ${JSON.stringify(requirements || [])}
          Language: ${language || 'javascript'}
          Difficulty: ${difficulty || 'beginner'}
          
          Respond strictly in JSON with these keys:
          "studentInstructions": Markdown string guiding the student step-by-step.
          "caveats": Array of 3-5 specific constraint strings.
          "initialFileName": Main filename (e.g. "index.js", "app.py", "index.html").
          "starterCode": Clean starter code template.
        `;

        if (isOpenAI) {
          const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${AI_API_KEY}` },
            body: JSON.stringify({
              model: 'gpt-4o-mini',
              messages: [{ role: 'user', content: specPrompt }],
              response_format: { type: 'json_object' }
            })
          });
          const aiData = await aiRes.json();
          if (aiData.choices && aiData.choices[0]) {
            const parsed = JSON.parse(aiData.choices[0].message.content);
            generatedSpec.studentInstructions = parsed.studentInstructions || generatedSpec.studentInstructions;
            generatedSpec.caveats = Array.isArray(parsed.caveats) ? parsed.caveats : generatedSpec.caveats;
            if (parsed.initialFileName && parsed.starterCode) {
              generatedSpec.initialFiles = [{ filename: parsed.initialFileName, content: parsed.starterCode }];
            }
          }
        }
      } catch (specErr) {
        console.warn('[AI Task Gen Error]', specErr.message);
      }
    }

    if (generatedSpec.initialFiles.length > 0) {
      generatedSpec.initialFiles.forEach(f => saveFile(workspaceId, f.filename, f.content));
    } else {
      const mainFile = language === 'python' ? 'script.py' : (language === 'html' ? 'index.html' : 'index.js');
      saveFile(workspaceId, mainFile, starterCode || `// Starter code for ${title}\n`);
    }

    const readmeContent = `# ${title}\n\n${generatedSpec.studentInstructions}\n\n### Important Caveats & Constraints:\n${generatedSpec.caveats.map(c => `- ${c}`).join('\n')}\n\n### Requirements:\n${(requirements || []).map(r => `- ${r}`).join('\n')}`;
    saveFile(workspaceId, 'README.md', readmeContent);

    const taskPayload = {
      taskId,
      sessionId,
      userId: externalUserId,
      workspaceId,
      title,
      description: description || title,
      criteria: Array.isArray(requirements) ? requirements.join('\n') : (requirements || ''),
      source: 'learning_app',
      externalUserId,
      lessonId,
      courseId,
      caveats: generatedSpec.caveats,
      studentInstructions: generatedSpec.studentInstructions
    };

    persistTaskAndSession(taskPayload);

    res.json({
      taskId,
      sessionId,
      userId: externalUserId,
      workspaceId,
      title,
      status: TASK_STATUS.ACTIVE,
      caveats: generatedSpec.caveats,
      studentInstructions: generatedSpec.studentInstructions
    });
  } catch (err) {
    console.error('[Integration Task Creation Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── AI Pair Programmer Chat Endpoint ─────────────────────────────────────────
app.post('/api/chat', async (req, res) => {
  const { workspaceId, filename, prompt, codeContent } = req.body;


  try {
    ensureAiConfigured();
    const task = workspaceId ? getTaskByWorkspaceId(workspaceId) : null;
    const taskContext = task ? `
      Task Title: ${task.title}
      Instructions: ${task.studentInstructions || task.description}
      Caveats: ${Array.isArray(task.caveats) ? task.caveats.join(', ') : ''}
    ` : '';

    const systemInstruction = `
      You are the official CodePlay AI Learning Assistant.
      HARD PRODUCT CONSTRAINT: You are a learning assistant, NOT a code generator or copilot.
      Your purpose is to help the student understand concepts and solve problems themselves.

      ${taskContext}

      TASK_MODE = LEARNING_ONLY

      RULES:
      1. NEVER write or provide complete assignment solutions, full function implementations, or copy-paste ready code.
      2. Provide progressive hints:
         - Level 1: Conceptual hint
         - Level 2: Targeted hint
         - Level 3: Debugging question
         - Level 4: Small concept explanation
      3. If the user asks "Just write the code for me" or "Give me the solution", REFUSE POLITELY:
         "I can't write the solution for an active CodePlay task, but I can help you build it yourself. Let's start by identifying what inputs you need."
      4. Inspect the student's code and point out where to look without providing the replacement code block.

      Current File: ${filename || 'None'}
      Current Task: ${task ? task.title : 'Freeplay Coding'}
    `;


    const userMessage = `
      Current Code:
      \`\`\`
      ${codeContent || 'No code provided.'}
      \`\`\`

      User Question: ${prompt}

      CRITICAL TUTOR GUARDRAILS:
      1. HINTS AND GUIDANCE ONLY: Explain concepts, point out logical mistakes, and guide the student with targeted questions or pseudocode.
      2. NO COMPLETE SOLUTIONS: You MUST NEVER generate the full completed assignment or provide copy-paste solutions for the user's task.
      3. REFUSE FULL SOLUTION REQUESTS: If the user asks you to "write the whole code" or "do my assignment", politely refuse and offer step-by-step guidance instead.
      4. NO HIDDEN TEST REVEALS: Do not reveal hidden test criteria or secret scoring rules.
      
      Respond directly in Markdown.

    `;

    const rawReply = await callAI({
      messages: [{ role: 'user', content: userMessage }],
      systemInstruction
    });

    const safeReply = sanitizeLearningAssistantOutput(rawReply);
    res.json({ response: safeReply });
  } catch (error) {
    console.error('AI Chat Error:', error);
    res.status(error.statusCode || 500).json({
      error: 'AI chat failed.',
      response: error.statusCode === 503 ? 'AI chat is not configured on the server.' : 'Error connecting to AI service.'
    });
  }
});


const { validateCode } = require('./validator');

app.post('/api/validate', authorizeLaunchToken, rateLimiter(60), async (req, res) => {
  const { workspaceId, filename } = req.body;
  let { language } = req.body;
  if (!workspaceId || !filename) return res.status(400).json({ error: 'workspaceId and filename required' });

  try {
    normalizeUserPath(filename);
    ensureWorkspace(workspaceId);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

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

app.get('/api/languages', (req, res) => {
  const langs = Object.entries(LANGUAGE_CONFIG).map(([key, cfg]) => ({
    key,
    image:        cfg.image,
    warmPriority: cfg.warmPriority || null,
    compileFirst: cfg.compileFirst || false,
  }));
  res.json(langs);
});

app.get('/api/images', async (req, res) => {
  try {
    const { listLocalImages } = require('./image-manager');
    res.json(await listLocalImages());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Backend server running on port ${PORT}`);
});
