const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WORKSPACE_DIR = path.join(__dirname, 'workspaces');
const WORKSPACE_META_FILE = '.workspace.json';

const RESERVED_NAMES = new Set([
  WORKSPACE_META_FILE,
  '.assessment.json',
  '.submissions.json',
]);

function ensureWorkspaceRoot() {
  if (!fs.existsSync(WORKSPACE_DIR)) {
    fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  }
}

ensureWorkspaceRoot();

function assertWorkspaceId(workspaceId) {
  if (!workspaceId || typeof workspaceId !== 'string') {
    throw new Error('Workspace ID is required');
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(workspaceId)) {
    throw new Error('Invalid workspace ID');
  }
}

function getWorkspaceDir(workspaceId) {
  return path.join(WORKSPACE_DIR, workspaceId);
}

function ensureWorkspaceMeta(dir, workspaceId) {
  const metaPath = path.join(dir, WORKSPACE_META_FILE);
  if (!fs.existsSync(metaPath)) {
    fs.writeFileSync(metaPath, JSON.stringify({ id: workspaceId, createdAt: new Date().toISOString() }, null, 2), 'utf8');
  }
}

function getSafePath(workspaceId, targetPath) {
  const dir = ensureWorkspace(workspaceId);
  const safePath = path.resolve(dir, targetPath || '');
  if (!safePath.startsWith(dir)) {
    throw new Error('Invalid path: Directory traversal detected');
  }
  return safePath;
}

function normalizeUserPath(inputPath) {
  if (typeof inputPath !== 'string') {
    throw new Error('Path is required');
  }

  const normalized = inputPath.replace(/\\/g, '/').trim().replace(/^\/+|\/+$/g, '');
  if (!normalized) {
    throw new Error('Path is required');
  }

  const segments = normalized.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new Error('Invalid path');
    }
    if (segment.startsWith('.') || RESERVED_NAMES.has(segment)) {
      throw new Error('Reserved path');
    }
  }

  return segments.join('/');
}

function createWorkspace(id) {
  const workspaceId = id || crypto.randomUUID();
  assertWorkspaceId(workspaceId);
  const dir = getWorkspaceDir(workspaceId);
  fs.mkdirSync(dir, { recursive: true });
  ensureWorkspaceMeta(dir, workspaceId);
  return { id: workspaceId, dir };
}

function workspaceExists(workspaceId) {
  assertWorkspaceId(workspaceId);
  return fs.existsSync(getWorkspaceDir(workspaceId));
}

function ensureWorkspace(workspaceId) {
  assertWorkspaceId(workspaceId);
  const dir = getWorkspaceDir(workspaceId);
  if (!fs.existsSync(dir)) {
    throw new Error('Workspace not found');
  }
  ensureWorkspaceMeta(dir, workspaceId);
  return dir;
}

function saveFile(workspaceId, filename, content) {
  const filePath = getSafePath(workspaceId, normalizeUserPath(filename));
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  return filePath;
}

function readFileContent(workspaceId, filename) {
  const filePath = getSafePath(workspaceId, normalizeUserPath(filename));
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    return fs.readFileSync(filePath, 'utf8');
  }
  return '';
}

function createFolder(workspaceId, folderPath) {
  const dirPath = getSafePath(workspaceId, normalizeUserPath(folderPath));
  fs.mkdirSync(dirPath, { recursive: true });
}

function deleteItem(workspaceId, targetPath) {
  const itemPath = getSafePath(workspaceId, normalizeUserPath(targetPath));
  if (fs.existsSync(itemPath)) {
    fs.rmSync(itemPath, { recursive: true, force: true });
  }
}

function renameItem(workspaceId, oldPath, newPath) {
  const safeOld = getSafePath(workspaceId, normalizeUserPath(oldPath));
  const safeNew = getSafePath(workspaceId, normalizeUserPath(newPath));
  if (fs.existsSync(safeOld)) {
    fs.mkdirSync(path.dirname(safeNew), { recursive: true });
    fs.renameSync(safeOld, safeNew);
  }
}

function getTree(workspaceId, dirPath = '') {
  const basePath = getSafePath(workspaceId, dirPath);
  if (!fs.existsSync(basePath)) return [];
  
  const items = fs.readdirSync(basePath);
  const tree = [];
  
  for (const item of items) {
    if (item === WORKSPACE_META_FILE) continue;
    if (item.startsWith('.')) continue; // Hide metadata files
    
    const fullPath = path.join(basePath, item);
    const relativePath = path.join(dirPath, item).replace(/\\/g, '/');
    const stat = fs.statSync(fullPath);
    
    if (stat.isDirectory()) {
      tree.push({
        type: 'folder',
        name: item,
        path: relativePath,
        children: getTree(workspaceId, relativePath)
      });
    } else {
      tree.push({
        type: 'file',
        name: item,
        path: relativePath
      });
    }
  }
  // Sort folders first, then files
  return tree.sort((a, b) => {
    if (a.type === b.type) return a.name.localeCompare(b.name);
    return a.type === 'folder' ? -1 : 1;
  });
}

function getAllFilesContent(workspaceId, dirPath = '') {
  const basePath = getSafePath(workspaceId, dirPath);
  if (!fs.existsSync(basePath)) return [];
  
  const items = fs.readdirSync(basePath);
  let files = [];
  
  for (const item of items) {
    if (item === WORKSPACE_META_FILE) continue;
    if (item.startsWith('.')) continue; // Hide metadata files and hidden folders
    if (item === 'node_modules' || item === '__pycache__') continue; // Skip large auto-generated folders
    
    const fullPath = path.join(basePath, item);
    const relativePath = path.join(dirPath, item).replace(/\\/g, '/');
    const stat = fs.statSync(fullPath);
    
    if (stat.isDirectory()) {
      files = files.concat(getAllFilesContent(workspaceId, relativePath));
    } else {
      try {
        files.push({
          path: relativePath,
          content: fs.readFileSync(fullPath, 'utf8')
        });
      } catch(e) {
        // Skip binary files or unreadable files
      }
    }
  }
  return files;
}

function saveAssessment(workspaceId, data) {
  const filePath = getSafePath(workspaceId, '.assessment.json');
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function getAssessment(workspaceId) {
  const filePath = getSafePath(workspaceId, '.assessment.json');
  if (fs.existsSync(filePath)) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }
  return null;
}

function saveSubmission(workspaceId, data) {
  const filePath = getSafePath(workspaceId, '.submissions.json');
  let submissions = [];
  if (fs.existsSync(filePath)) {
    try {
      submissions = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (e) {}
  }
  const newSubmission = {
    id: Date.now().toString(),
    timestamp: new Date().toISOString(),
    ...data
  };
  submissions.unshift(newSubmission); // Add to beginning
  fs.writeFileSync(filePath, JSON.stringify(submissions, null, 2), 'utf8');
  return newSubmission;
}

function getSubmissions(workspaceId) {
  const filePath = getSafePath(workspaceId, '.submissions.json');
  if (fs.existsSync(filePath)) {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (e) {}
  }
  return [];
}

function searchFiles(workspaceId, query) {
  const basePath = getSafePath(workspaceId, '');
  const results = [];
  
  function traverse(dir, relativeDir) {
    if (!fs.existsSync(dir)) return;
    const items = fs.readdirSync(dir);
    for (const item of items) {
      if (item === WORKSPACE_META_FILE) continue;
      if (item.startsWith('.')) continue; // ignore hidden
      if (item === 'node_modules') continue; // ignore heavy folders
      
      const fullPath = path.join(dir, item);
      const relPath = path.join(relativeDir, item).replace(/\\/g, '/');
      const stat = fs.statSync(fullPath);
      
      if (stat.isDirectory()) {
        traverse(fullPath, relPath);
      } else {
        const content = fs.readFileSync(fullPath, 'utf8');
        const lines = content.split('\n');
        const matches = [];
        
        if (item.toLowerCase().includes(query.toLowerCase())) {
          matches.push({ line: `File: ${item}`, i: -1 });
        }
        
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(query.toLowerCase())) {
            matches.push({ line: lines[i], i });
          }
        }
        if (matches.length > 0) {
          results.push({ filepath: relPath, matches });
        }
      }
    }
  }
  
  if (fs.existsSync(basePath)) traverse(basePath, '');
  return results;
}

module.exports = {
  WORKSPACE_DIR,
  WORKSPACE_META_FILE,
  createWorkspace,
  workspaceExists,
  ensureWorkspace,
  saveFile,
  readFileContent,
  createFolder,
  deleteItem,
  renameItem,
  getTree,
  searchFiles,
  saveAssessment,
  getAssessment,
  getSubmissions,
  saveSubmission,
  getAllFilesContent,
  normalizeUserPath
};
