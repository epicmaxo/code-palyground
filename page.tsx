'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  Play, Square, Bot, Sparkles, ChevronDown, Menu, X, Search, Terminal,
  ListChecks, Code2, FilePlus, FolderPlus, MoreHorizontal, Loader2,
  ClipboardList, Files, History, HelpCircle, Check, Settings, Lock, ShieldAlert, Clock
} from 'lucide-react';
import FileExplorer, { FileNode, getFileIcon } from '@/components/FileExplorer';
import { CodeEditorRefHandle } from '@/components/CodeEditor';
import { API_BASE, WS_BASE } from '@/lib/config';

const CodeEditor = dynamic(() => import('@/components/CodeEditor'), {
  ssr: false,
  loading: () => (
    <div className="flex-1 flex items-center justify-center text-white/20 text-xs font-mono">
      Loading CodePlay Editor...
    </div>
  ),
});

const TerminalWindow = dynamic(() => import('@/components/TerminalWindow'), {
  ssr: false,
  loading: () => (
    <div className="flex-1 flex items-center justify-center text-white/20 text-xs font-mono">
      Loading CodePlay Terminal...
    </div>
  ),
});

const ACTIVE_TASK_STORAGE_KEY = 'codeplay.activeTaskSession';
const ACTIVE_LAUNCH_TOKEN_KEY = 'codeplay.launchToken';

function findNodeByPath(nodes: FileNode[], path: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.children) {
      const found = findNodeByPath(node.children, path);
      if (found) return found;
    }
  }
  return null;
}

type PersistedTaskSession = {
  taskId: string;
  userId: string;
  sessionId: string;
  workspaceId: string;
};

type TaskSpecification = {
  requiredFiles?: string[];
  allowedFiles?: string[];
  expectedFunctionality?: string[];
  constraints?: string[];
  inputSpecification?: string;
  outputSpecification?: string;
  gradingCriteria?: string[];
};

type ActiveTaskState = {
  id: string;
  sessionId: string;
  userId: string;
  workspaceId: string;
  title: string;
  description: string;
  criteria: string;
  requirements?: string[];
  specification?: TaskSpecification;
  status?: string;
};

if (typeof window !== 'undefined') {
  const originalFetch = window.fetch;
  window.fetch = async (input, init) => {
    const launchToken = window.localStorage.getItem(ACTIVE_LAUNCH_TOKEN_KEY);
    const rawSession = window.localStorage.getItem(ACTIVE_TASK_STORAGE_KEY);
    let session: PersistedTaskSession | null = null;
    if (rawSession) {
      try { session = JSON.parse(rawSession) as PersistedTaskSession; } catch {}
    }

    if (typeof input === 'string' || input instanceof URL) {
      const urlStr = input.toString();
      if (urlStr.includes('/api/')) {
        const newInit = { ...init };
        const headers = new Headers(newInit.headers);
        if (launchToken) {
          headers.set('Authorization', `Bearer ${launchToken}`);
          headers.set('X-Launch-Token', launchToken);
        }
        if (session) {
          headers.set('X-User-Id', session.userId);
          headers.set('X-Session-Id', session.sessionId);
        }
        newInit.headers = headers;
        return originalFetch(input, newInit);
      }
    }
    return originalFetch(input, init);
  };
}

function readPersistedTaskSession(): PersistedTaskSession | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(ACTIVE_TASK_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PersistedTaskSession;
  } catch {
    window.localStorage.removeItem(ACTIVE_TASK_STORAGE_KEY);
    return null;
  }
}

function writePersistedTaskSession(session: PersistedTaskSession) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(ACTIVE_TASK_STORAGE_KEY, JSON.stringify(session));
}

function clearPersistedTaskSession() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(ACTIVE_TASK_STORAGE_KEY);
}

function createAnonymousUserId() {
  if (typeof window !== 'undefined' && typeof window.crypto?.randomUUID === 'function') {
    return `anon_${window.crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `anon_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export default function Home() {
  const editorRef = useRef<CodeEditorRefHandle | null>(null);

  // Security & Launch State
  const [launchToken, setLaunchToken] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [sessionExpiredReason, setSessionExpiredReason] = useState<string>('Your CodePlay authorization token has expired.');
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  // State
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [taskSession, setTaskSession] = useState<PersistedTaskSession | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [socketUrl, setSocketUrl]     = useState<string | undefined>(undefined);
  const [terminalSessionLabel, setTerminalSessionLabel] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRunning, setIsRunning]       = useState(false);
  const [runMode, setRunMode] = useState<'idle' | 'running' | 'interactive'>('idle');
  const [showGradingPage, setShowGradingPage] = useState(false);
  const [gradingData, setGradingData]   = useState<{ score: number; summary: string; failedAreas: string[]; improvementAreas: string[]; mode?: string; taskTitle?: string | null; returnUrl?: string | null } | null>(null);
  const [submissionState, setSubmissionState] = useState<'idle' | 'submitting' | 'grading' | 'passed' | 'failed'>('idle');
  const [workspaceActionError, setWorkspaceActionError] = useState<string | null>(null);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const [aiMessages, setAiMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([]);
  const [aiPrompt, setAiPrompt] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [activeMenu, setActiveMenu] = useState<string | null>(null);

  // UI View toggles
  const [showStatusBar, setShowStatusBar] = useState(true);
  const [showActivityBar, setShowActivityBar] = useState(true);

  // Modal dialogs
  const [showGoToLineModal, setShowGoToLineModal] = useState(false);
  const [goToLineInputValue, setGoToLineInputValue] = useState('');
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);

  const [submissionsHistory, setSubmissionsHistory] = useState<{ id?: string; score: number; summary: string; failedAreas: string[]; improvementAreas: string[]; timestamp?: string }[]>([]);
  const [isTerminalOpen, setIsTerminalOpen]   = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isExplorerOpen, setIsExplorerOpen]   = useState(true);
  const [activeSidebarTab, setActiveSidebarTab] = useState<'task' | 'explorer' | 'search' | 'submissions'>('explorer');
  const [taskMode, setTaskMode] = useState<'task' | 'freeplay'>('freeplay');
  const [taskPanelCopy, setTaskPanelCopy] = useState({
    message: 'No task assigned',
    description: 'Explore the workspace and build something of your own.',
  });
  const [activeTask, setActiveTask]     = useState<ActiveTaskState | null>(null);
  const [searchQuery, setSearchQuery]   = useState('');
  const [searchResults, setSearchResults] = useState<{ filepath: string; matches: { line: string; i: number }[] }[]>([]);
  const [tree, setTree]         = useState<FileNode[]>([]);
  const [activePath, setActivePath]     = useState<string>('');
  const [openFiles, setOpenFiles]       = useState<string[]>([]);
  const [fileContents, setFileContents] = useState<Record<string, string>>({});
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [creatingNode, setCreatingNode] = useState<{ path: string; type: 'file' | 'folder' } | null>(null);

  // Dynamic Sidebar & Terminal Heights/Widths
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const isDraggingSidebarRef = useRef(false);
  const dragStartSidebarXRef = useRef(0);
  const dragStartSidebarWRef = useRef(0);

  const [terminalHeight, setTerminalHeight] = useState(260);
  const isDraggingTerminalRef = useRef(false);
  const dragStartTerminalYRef = useRef(0);
  const dragStartTerminalHRef = useRef(0);

  const startSidebarDrag = useCallback((e: React.MouseEvent) => {
    isDraggingSidebarRef.current = true;
    dragStartSidebarXRef.current = e.clientX;
    dragStartSidebarWRef.current = sidebarWidth;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    const onMove = (ev: MouseEvent) => {
      if (!isDraggingSidebarRef.current) return;
      const delta = ev.clientX - dragStartSidebarXRef.current;
      setSidebarWidth(Math.max(180, Math.min(520, dragStartSidebarWRef.current + delta)));
    };
    const onUp = () => {
      isDraggingSidebarRef.current = false;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [sidebarWidth]);

  const startTerminalDrag = useCallback((e: React.MouseEvent) => {
    isDraggingTerminalRef.current = true;
    dragStartTerminalYRef.current = e.clientY;
    dragStartTerminalHRef.current = terminalHeight;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'row-resize';

    const onMove = (ev: MouseEvent) => {
      if (!isDraggingTerminalRef.current) return;
      const delta = dragStartTerminalYRef.current - ev.clientY;
      setTerminalHeight(Math.max(120, Math.min(window.innerHeight * 0.8, dragStartTerminalHRef.current + delta)));
    };
    const onUp = () => {
      isDraggingTerminalRef.current = false;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [terminalHeight]);

  const triggerSessionExpiration = useCallback((reason?: string) => {
    // Session expiration lockout disabled as per user request
    console.log('Session expiration bypassed:', reason);
  }, []);

  // Countdown timer effect
  useEffect(() => {
    if (remainingSeconds === null || sessionExpired) return;
    if (remainingSeconds <= 0) {
      triggerSessionExpiration('Launch token expired. CodePlay execution resources have been released.');
      return;
    }
    const timer = setInterval(() => {
      setRemainingSeconds(prev => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [remainingSeconds, sessionExpired, triggerSessionExpiration]);

  const applyTaskMode = useCallback((task: ActiveTaskState | null, fallback?: { message?: string; description?: string }) => {
    if (task?.id) {
      setTaskMode('task');
      setActiveTask(task);
      setActiveSidebarTab('task');
      setIsExplorerOpen(true);
      return;
    }
    setTaskMode('freeplay');
    setActiveTask(null);
    setTaskPanelCopy({
      message: fallback?.message || 'No task assigned',
      description: fallback?.description || 'Explore the workspace and build something of your own.',
    });
  }, []);

  const persistTaskState = useCallback((task: ActiveTaskState | null) => {
    if (!task?.id || !task.sessionId || !task.userId || !task.workspaceId) {
      setTaskSession(null);
      clearPersistedTaskSession();
      return;
    }
    const next = {
      taskId: task.id,
      userId: task.userId,
      sessionId: task.sessionId,
      workspaceId: task.workspaceId,
    };
    setTaskSession(next);
    writePersistedTaskSession(next);
  }, []);

  const clearTaskState = useCallback(() => {
    setTaskSession(null);
    setActiveTask(null);
    clearPersistedTaskSession();
  }, []);

  useEffect(() => {
    const handleGlobalClick = () => setActiveMenu(null);
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  /* ── Language detection ── */
  const detectLanguage = (f: string): string => {
    const ext = f.includes('.') ? f.slice(f.lastIndexOf('.')).toLowerCase() : '';
    const MAP: Record<string, string> = {
      '.py': 'python', '.pyw': 'python',
      '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
      '.ts': 'typescript', '.tsx': 'typescript',
      '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp',
      '.c': 'c', '.h': 'c',
      '.go': 'go',
      '.rs': 'rust',
      '.rb': 'ruby',
      '.java': 'java',
      '.kt': 'kotlin', '.kts': 'kotlin',
      '.scala': 'scala',
      '.php': 'php',
      '.swift': 'swift',
      '.cs': 'csharp',
      '.r': 'r',
      '.pl': 'perl', '.pm': 'perl',
      '.lua': 'lua',
      '.sh': 'bash', '.bash': 'bash',
      '.html': 'html', '.htm': 'html',
      '.css': 'css',
      '.json': 'json',
      '.md': 'markdown',
      '.xml': 'xml',
      '.yaml': 'yaml', '.yml': 'yaml',
    };
    return MAP[ext] || 'python';
  };

  /* ── Search ── */
  useEffect(() => {
    if (searchQuery.length > 1 && workspaceId) {
      const t = setTimeout(async () => {
        try {
          const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(searchQuery)}`);
          if (res.status === 401) { triggerSessionExpiration(); return; }
          const d = await res.json();
          setSearchResults(Array.isArray(d) ? d : []);
        } catch {}
      }, 300);
      return () => clearTimeout(t);
    }
    setSearchResults([]);
  }, [searchQuery, workspaceId, triggerSessionExpiration]);

  /* ── Submissions history ── */
  useEffect(() => {
    if (!workspaceId) return;
    const params = new URLSearchParams();
    if (launchToken) params.set('token', launchToken);
    fetch(`${API_BASE}/api/workspaces/${workspaceId}/submissions${params.toString() ? `?${params.toString()}` : ''}`)
      .then(r => {
        if (r.status === 401) { triggerSessionExpiration(); return null; }
        return r.json();
      })
      .then(d => d && Array.isArray(d) && setSubmissionsHistory(d))
      .catch(() => {});
  }, [workspaceId, launchToken, triggerSessionExpiration]);

  /* ── Active task ── */
  useEffect(() => {
    if (!workspaceId) return;
    const params = new URLSearchParams();
    if (taskSession?.sessionId) {
      params.set('sessionId', taskSession.sessionId);
    }
    if (launchToken) {
      params.set('token', launchToken);
    }

    fetch(`${API_BASE}/api/workspaces/${workspaceId}/task${params.toString() ? `?${params.toString()}` : ''}`)
      .then(r => {
        if (r.status === 401) { triggerSessionExpiration(); return null; }
        return r.json();
      })
      .then(d => {
        if (!d) return;
        if (d?.mode === 'task' && d.task?.id) {
          const restoredTask = d.task as ActiveTaskState;
          applyTaskMode(restoredTask);
          persistTaskState(restoredTask);
          if (restoredTask.status === 'completed') {
            clearTaskState();
          }
          return;
        }
        clearTaskState();
        applyTaskMode(null, {
          message: d?.message || 'No task assigned',
          description: d?.description || 'Explore the workspace and build something of your own.',
        });
      })
      .catch(() => {});
  }, [workspaceId, taskSession?.sessionId, launchToken, applyTaskMode, persistTaskState, clearTaskState, triggerSessionExpiration]);

  useEffect(() => { if (activePath) setSelectedPath(activePath); }, [activePath]);

  /* ── Workspace tree ── */
  const refreshTree = useCallback(async (wsId: string) => {
    try {
      const res = await fetch(`${API_BASE}/api/workspaces/${wsId}/tree`);
      if (res.status === 401) { triggerSessionExpiration(); return false; }
      if (res.ok) { setTree(await res.json()); return true; }
    } catch {}
    return false;
  }, [triggerSessionExpiration]);

  // Initial Launch Token Validation & Workspace Setup
  useEffect(() => {
    (async () => {
      setWorkspaceReady(false);
      setWorkspaceError(null);
      const urlParams = new URLSearchParams(window.location.search);
      let tokenParam = urlParams.get('token');

      // Check if URL is /launch/<token>
      if (!tokenParam && typeof window !== 'undefined') {
        const pathSegments = window.location.pathname.split('/');
        const launchIdx = pathSegments.indexOf('launch');
        if (launchIdx !== -1 && pathSegments[launchIdx + 1]) {
          tokenParam = pathSegments[launchIdx + 1];
        }
      }

      // Fallback to persisted launch token
      if (!tokenParam && typeof window !== 'undefined') {
        tokenParam = window.localStorage.getItem(ACTIVE_LAUNCH_TOKEN_KEY);
      }

      try {
        let resolvedWorkspaceId: string | null = null;

        if (tokenParam) {
          // Verify launch token with backend
          const tokenRes = await fetch(`${API_BASE}/api/launch/${tokenParam}`);
          const tokenData = await tokenRes.json();

          if (!tokenRes.ok || !tokenData.valid) {
            triggerSessionExpiration(tokenData.error || 'Launch session expired or invalid.');
            return;
          }

          setLaunchToken(tokenParam);
          window.localStorage.setItem(ACTIVE_LAUNCH_TOKEN_KEY, tokenParam);
          resolvedWorkspaceId = tokenData.workspaceId;
          setRemainingSeconds(tokenData.remainingSeconds || null);

          if (tokenData.task) {
            applyTaskMode(tokenData.task);
          }
        } else {
          // Request new launch token from backend
          const launchCreate = await fetch(`${API_BASE}/api/launch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ expiresInMinutes: 60 }),
          });

          if (!launchCreate.ok) throw new Error('Failed to create CodePlay launch token.');
          const launchData = await launchCreate.json();

          setLaunchToken(launchData.token);
          window.localStorage.setItem(ACTIVE_LAUNCH_TOKEN_KEY, launchData.token);
          resolvedWorkspaceId = launchData.workspaceId;
          setRemainingSeconds((launchData.expiresInMinutes || 60) * 60);

          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set('token', launchData.token);
          window.history.replaceState({}, '', nextUrl.toString());
        }

        if (!resolvedWorkspaceId) throw new Error('Workspace not available.');

        setWorkspaceId(resolvedWorkspaceId);
        await refreshTree(resolvedWorkspaceId);
        setWorkspaceReady(true);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Workspace authorization failed.';
        setWorkspaceError(message);
      }
    })();
  }, [refreshTree, applyTaskMode, triggerSessionExpiration]);

  /* ── File handlers ── */
  const handleSelectFile = async (path: string) => {
    setActivePath(path);
    setIsMobileMenuOpen(false);
    if (!openFiles.includes(path)) setOpenFiles(p => [...p, path]);
    if (fileContents[path] === undefined && workspaceId) {
      try {
        const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/files?path=${encodeURIComponent(path)}`);
        if (res.status === 401) { triggerSessionExpiration(); return; }
        const d = await res.json();
        setFileContents(p => ({ ...p, [path]: d.content }));
      } catch {}
    }
  };

  const handleCloseFile = (e: React.MouseEvent | null, path: string) => {
    if (e) e.stopPropagation();
    const next = openFiles.filter(p => p !== path);
    setOpenFiles(next);
    if (activePath === path) setActivePath(next.at(-1) ?? '');
  };

  const handleCloseAllFiles = () => {
    setOpenFiles([]);
    setActivePath('');
  };

  const handleCreateFile = async (parentPath: string, name: string) => {
    if (!workspaceId) return;
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/files`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: fullPath, content: '' }),
    });
    if (res.status === 401) { triggerSessionExpiration(); return; }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setWorkspaceActionError(data.error || 'Unable to create file.');
      return;
    }
    setWorkspaceActionError(null);
    setFileContents(p => ({ ...p, [fullPath]: '' }));
    setActivePath(fullPath);
    if (!openFiles.includes(fullPath)) setOpenFiles(p => [...p, fullPath]);
    refreshTree(workspaceId);
  };

  const handleCreateFolder = async (parentPath: string, name: string) => {
    if (!workspaceId) return;
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/folders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: fullPath }),
    });
    if (res.status === 401) { triggerSessionExpiration(); return; }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setWorkspaceActionError(data.error || 'Unable to create folder.');
      return;
    }
    setWorkspaceActionError(null);
    refreshTree(workspaceId);
  };

  const handleDelete = async (path: string) => {
    if (!workspaceId) return;
    const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/files`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    if (res.status === 401) { triggerSessionExpiration(); return; }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setWorkspaceActionError(data.error || 'Unable to delete item.');
      return;
    }
    setWorkspaceActionError(null);
    if (activePath === path || activePath.startsWith(path + '/')) setActivePath('');
    setOpenFiles(p => p.filter(f => f !== path && !f.startsWith(path + '/')));
    refreshTree(workspaceId);
  };

  const handleRename = async (oldPath: string, newPath: string) => {
    if (!workspaceId) return;
    const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/rename`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath, newPath }),
    });
    if (res.status === 401) { triggerSessionExpiration(); return; }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setWorkspaceActionError(data.error || 'Unable to rename item.');
      return;
    }
    setWorkspaceActionError(null);
    if (fileContents[oldPath] !== undefined) {
      setFileContents(p => { const n = { ...p }; n[newPath] = n[oldPath]; delete n[oldPath]; return n; });
      setOpenFiles(p => p.map(f => f === oldPath ? newPath : f.startsWith(oldPath + '/') ? f.replace(oldPath, newPath) : f));
      if (activePath === oldPath || activePath.startsWith(oldPath + '/')) setActivePath(activePath.replace(oldPath, newPath));
    }
    refreshTree(workspaceId);
  };

  const handleMove = async (sourcePath: string, destPath: string) => {
    if (!workspaceId || sourcePath === destPath || destPath.startsWith(sourcePath + '/')) return;
    const filename = sourcePath.split('/').pop() || '';
    const newPath  = destPath ? `${destPath}/${filename}` : filename;
    const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/rename`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath: sourcePath, newPath }),
    });
    if (res.status === 401) { triggerSessionExpiration(); return; }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setWorkspaceActionError(data.error || 'Unable to move item.');
      return;
    }
    setWorkspaceActionError(null);
    setFileContents(p => { const n = { ...p }; if (n[sourcePath] !== undefined) { n[newPath] = n[sourcePath]; delete n[sourcePath]; } return n; });
    setOpenFiles(p => p.map(f => f === sourcePath ? newPath : f.startsWith(sourcePath + '/') ? f.replace(sourcePath, newPath) : f));
    if (activePath === sourcePath || activePath.startsWith(sourcePath + '/')) setActivePath(activePath.replace(sourcePath, newPath));
    refreshTree(workspaceId);
  };

  const handleCodeChange = (val: string | undefined) => {
    if (activePath) setFileContents(p => ({ ...p, [activePath]: val ?? '' }));
  };

  const stopActiveSession = useCallback(() => {
    setSocketUrl(undefined);
    setIsRunning(false);
    setRunMode('idle');
  }, []);

  const saveAllFiles = async () => {
    if (!workspaceId) return;
    for (const [path, content] of Object.entries(fileContents)) {
      const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/files`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: path, content: content ?? '' }),
      }).catch(() => null);
      if (res && res.status === 401) { triggerSessionExpiration(); break; }
    }
  };

  /* ── Terminal & execution ── */
  const connectTerminal = useCallback((interactive: boolean = false) => {
    if (!workspaceId || !launchToken) return;

    setIsTerminalOpen(true);
    let lang = 'bash';
    let pathParam = '';

    if (!interactive && activePath) {
      lang = detectLanguage(activePath);
      pathParam = activePath;
      setTerminalSessionLabel(`Run ${activePath}`);
    } else {
      setTerminalSessionLabel('Interactive shell');
    }

    const query = new URLSearchParams({
      token: launchToken,
      workspaceId,
      interactive: interactive ? 'true' : 'false',
    });

    if (pathParam) {
      query.set('language', lang);
      query.set('filename', pathParam);
    }

    setSocketUrl(`${WS_BASE}/terminal?${query.toString()}`);
    setIsRunning(true);
    setRunMode(interactive ? 'interactive' : 'running');
    setExecutionError(null);
  }, [workspaceId, launchToken, activePath]);

  const handleRunCode = async () => {
    if (!workspaceId || !activePath) return;
    setIsRunning(true);
    setRunMode('running');
    await saveAllFiles();
    connectTerminal(false);
  };

  const openInteractiveTerminal = useCallback(() => connectTerminal(true), [connectTerminal]);

  const handleSubmit = async () => {
    if (!workspaceId || !activePath) return;
    setIsSubmitting(true);
    setSubmissionState('submitting');
    await saveAllFiles();
    try {
      setSubmissionState('grading');
      const res = await fetch(`${API_BASE}/api/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          language: detectLanguage(activePath),
          filename: activePath,
          taskId: taskSession?.taskId || activeTask?.id || null,
          sessionId: taskSession?.sessionId || activeTask?.sessionId || null,
          userId: taskSession?.userId || activeTask?.userId || null,
        }),
      });
      if (res.status === 401) { triggerSessionExpiration(); return; }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed.');

      setGradingData({
        score: data.score || 0,
        summary: data.summary || 'No summary.',
        failedAreas: data.failedAreas || [],
        improvementAreas: data.improvementAreas || [],
        mode: data.mode,
        taskTitle: data.taskTitle || null,
        returnUrl: data.returnUrl || null,
      });
      setSubmissionState((data.score || 0) >= 70 ? 'passed' : 'failed');
      setSubmissionsHistory(p => [data, ...p]);
      setActiveSidebarTab('submissions');
      setShowGradingPage(true);

      if (data.taskStatus === 'completed') {
        clearTaskState();
        applyTaskMode(null, {
          message: 'Task completed',
          description: 'This task is finalized. The next task can now establish a new session.',
        });
      } else if (data.taskStatus) {
        setActiveTask(current => current ? { ...current, status: data.taskStatus } : current);
      }
    } catch (error) {
      setGradingData({
        score: 0,
        summary: error instanceof Error ? error.message : 'Submission failed.',
        failedAreas: ['Submission failed'],
        improvementAreas: ['Try again after the backend execution and grading services are healthy.'],
        mode: 'system_error',
        taskTitle: null,
      });
      setSubmissionState('failed');
      setShowGradingPage(true);
      setActiveTask(current => current ? { ...current, status: 'failed' } : current);
    } finally {
      setIsSubmitting(false);
    }
  };

  const openCreateAtSelection = (type: 'file' | 'folder') => {
    const basePath = selectedPath || '';
    const selectedNode = findNodeByPath(tree, basePath);
    const createPath = selectedNode?.type === 'folder'
      ? selectedNode.path
      : selectedNode?.path
        ? selectedNode.path.substring(0, selectedNode.path.lastIndexOf('/'))
        : '';

    setIsExplorerOpen(true);
    setActiveSidebarTab('explorer');
    setWorkspaceActionError(null);
    setCreatingNode({ path: createPath || '', type });
  };

  const toggleSidebar = (tab: typeof activeSidebarTab) => {
    if (isExplorerOpen && activeSidebarTab === tab) setIsExplorerOpen(false);
    else { setIsExplorerOpen(true); setActiveSidebarTab(tab); }
  };

  const handleSendAiMessage = async () => {
    if (!aiPrompt.trim() || isAiLoading || !workspaceId) return;
    const userText = aiPrompt.trim();
    setAiPrompt('');
    setAiMessages(prev => [...prev, { role: 'user', text: userText }]);
    setIsAiLoading(true);

    try {
      const res = await fetch(`${API_BASE}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          filename: activePath || '',
          codeContent: activePath ? (fileContents[activePath] || '') : '',
          prompt: userText,
        }),
      });
      if (res.status === 401) { triggerSessionExpiration(); return; }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI request failed.');
      setAiMessages(prev => [...prev, { role: 'assistant', text: data.response || 'No response.' }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error communicating with AI assistant.';
      setAiMessages(prev => [...prev, { role: 'assistant', text: `⚠️ ${msg}` }]);
    } finally {
      setIsAiLoading(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;

      if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveAllFiles();
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        toggleSidebar('search');
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        editorRef.current?.find();
      } else if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        editorRef.current?.replace();
      } else if (e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setShowGoToLineModal(true);
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsExplorerOpen(prev => !prev);
      } else if (e.key === '`') {
        e.preventDefault();
        setIsTerminalOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleExecuteGoToLine = () => {
    const num = parseInt(goToLineInputValue, 10);
    if (!isNaN(num) && num > 0) {
      editorRef.current?.goToLine(num);
    }
    setShowGoToLineModal(false);
    setGoToLineInputValue('');
  };

  const formatRemainingTime = (secs: number | null) => {
    if (secs === null) return 'Active';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}m ${s < 10 ? '0' : ''}${s}s`;
  };

  /* ════════════════════════════════════════════════
     FULL-SCREEN SESSION EXPIRED OVERLAY (Section 73)
     ════════════════════════════════════════════════ */
  if (sessionExpired) {
    return (
      <div className="h-screen w-screen bg-[#070a11] flex flex-col items-center justify-center p-6 text-center select-none font-sans relative z-50">
        <div className="mesh-bg" />
        <div className="w-full max-w-md rounded-2xl border border-red-500/30 bg-black/70 p-8 shadow-2xl backdrop-blur-xl flex flex-col items-center">
          <div className="w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center mb-4">
            <ShieldAlert size={32} className="text-red-400" />
          </div>
          <h1 className="text-xl font-bold text-white mb-2">CodePlay Session Expired</h1>
          <p className="text-xs text-zinc-400 leading-relaxed mb-6 font-mono">
            {sessionExpiredReason}
          </p>
          <p className="text-[11px] text-zinc-500 leading-relaxed mb-6 font-sans">
            To prevent unpaid compute consumption, terminal connections, code execution, and save operations have been terminated. Return to your learning platform to launch a new session.
          </p>
          <button
            onClick={() => {
              if (typeof window !== 'undefined') {
                window.location.href = '/';
              }
            }}
            className="w-full h-10 rounded-lg bg-sky-500 text-black font-semibold text-xs hover:bg-sky-400 transition-all font-mono cursor-pointer shadow-md"
          >
            Return to Parent Application
          </button>
        </div>
      </div>
    );
  }

  /* ════════════════════════════════════════════════
     RENDER — IDE WORKBENCH
     ════════════════════════════════════════════════ */
  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col relative bg-background text-white font-sans">
      <div className="mesh-bg" />

      {workspaceError && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-[#09090b]">
          <div className="w-full max-w-md rounded-2xl border border-red-500/20 bg-black/60 p-6 text-center shadow-2xl">
            <p className="text-sm font-semibold text-red-300">Workspace unavailable</p>
            <p className="mt-2 text-sm text-zinc-300">{workspaceError}</p>
          </div>
        </div>
      )}

      {/* ── CODEPLAY TOP HEADER & FUNCTIONAL IDE MENUS (h-9) ────────────────────── */}
      <header className="flex-shrink-0 w-full h-9 flex items-center justify-between px-3 z-50 border-b border-white/[0.05] bg-[#070a11] select-none">
        <div className="flex items-center gap-3 flex-shrink-0">
          <button
            className="md:hidden p-1 rounded text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          >
            {isMobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
          
          <div className="flex items-center gap-2 pr-2">
            <Code2 size={16} className="text-sky-400 shrink-0" />
            <span className="font-bold text-[12px] font-mono tracking-tight text-white select-none">
              CodePlay
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-0.5 text-[11px] text-zinc-400 pl-2 border-l border-white/[0.06] relative">
            {/* FILE MENU */}
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === 'file' ? null : 'file'); }}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${activeMenu === 'file' ? 'bg-white/10 text-white' : 'hover:bg-white/[0.04] hover:text-zinc-200'}`}
              >
                File
              </button>
              {activeMenu === 'file' && (
                <div
                  className="absolute left-0 top-full mt-1 min-w-[180px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 z-50 font-mono"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button onClick={() => { openCreateAtSelection('file'); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>New File</span> <span className="text-[10px] text-zinc-500">Alt+N</span>
                  </button>
                  <button onClick={() => { openCreateAtSelection('folder'); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>New Folder</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button onClick={() => { setActiveSidebarTab('explorer'); setIsExplorerOpen(true); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Focus Explorer</span> <span className="text-[10px] text-zinc-500">Ctrl+B</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button onClick={() => { saveAllFiles(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Save</span> <span className="text-[10px] text-zinc-500">Ctrl+S</span>
                  </button>
                  <button onClick={() => { saveAllFiles(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Save All</span> <span className="text-[10px] text-zinc-500">Ctrl+Shift+S</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button
                    disabled={!activePath}
                    onClick={() => {
                      if (activePath) {
                        const newName = prompt('Rename file:', activePath.split('/').pop());
                        if (newName && newName.trim()) {
                          const newPath = activePath.substring(0, activePath.lastIndexOf('/') + 1) + newName.trim();
                          handleRename(activePath, newPath);
                        }
                      }
                      setActiveMenu(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left disabled:opacity-30 disabled:hover:bg-transparent"
                  >
                    <span>Rename</span>
                  </button>
                  <button
                    disabled={!activePath}
                    onClick={() => {
                      if (activePath && confirm(`Delete "${activePath}"?`)) {
                        handleDelete(activePath);
                      }
                      setActiveMenu(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-red-500/20 hover:text-red-300 text-left text-red-400 disabled:opacity-30 disabled:hover:bg-transparent"
                  >
                    <span>Delete</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button disabled={!activePath} onClick={() => { if (activePath) handleCloseFile(null, activePath); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left disabled:opacity-30 disabled:hover:bg-transparent">
                    <span>Close File</span>
                  </button>
                  <button disabled={openFiles.length === 0} onClick={() => { handleCloseAllFiles(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left disabled:opacity-30 disabled:hover:bg-transparent">
                    <span>Close All Files</span>
                  </button>
                </div>
              )}
            </div>

            {/* EDIT MENU */}
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === 'edit' ? null : 'edit'); }}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${activeMenu === 'edit' ? 'bg-white/10 text-white' : 'hover:bg-white/[0.04] hover:text-zinc-200'}`}
              >
                Edit
              </button>
              {activeMenu === 'edit' && (
                <div
                  className="absolute left-0 top-full mt-1 min-w-[180px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 z-50 font-mono"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button onClick={() => { editorRef.current?.undo(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Undo</span> <span className="text-[10px] text-zinc-500">Ctrl+Z</span>
                  </button>
                  <button onClick={() => { editorRef.current?.redo(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Redo</span> <span className="text-[10px] text-zinc-500">Ctrl+Y</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button onClick={() => { editorRef.current?.cut(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Cut</span> <span className="text-[10px] text-zinc-500">Ctrl+X</span>
                  </button>
                  <button onClick={() => { editorRef.current?.copy(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Copy</span> <span className="text-[10px] text-zinc-500">Ctrl+C</span>
                  </button>
                  <button onClick={() => { editorRef.current?.paste(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Paste</span> <span className="text-[10px] text-zinc-500">Ctrl+V</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button onClick={() => { editorRef.current?.selectAll(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Select All</span> <span className="text-[10px] text-zinc-500">Ctrl+A</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button onClick={() => { editorRef.current?.find(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Find</span> <span className="text-[10px] text-zinc-500">Ctrl+F</span>
                  </button>
                  <button onClick={() => { editorRef.current?.replace(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Replace</span> <span className="text-[10px] text-zinc-500">Ctrl+H</span>
                  </button>
                </div>
              )}
            </div>

            {/* SELECTION MENU */}
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === 'selection' ? null : 'selection'); }}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${activeMenu === 'selection' ? 'bg-white/10 text-white' : 'hover:bg-white/[0.04] hover:text-zinc-200'}`}
              >
                Selection
              </button>
              {activeMenu === 'selection' && (
                <div
                  className="absolute left-0 top-full mt-1 min-w-[180px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 z-50 font-mono"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button onClick={() => { editorRef.current?.selectAll(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Select All</span> <span className="text-[10px] text-zinc-500">Ctrl+A</span>
                  </button>
                  <button onClick={() => { editorRef.current?.expandSelection(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Expand Selection</span>
                  </button>
                  <button onClick={() => { editorRef.current?.shrinkSelection(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Shrink Selection</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button onClick={() => { editorRef.current?.selectLine(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Select Line</span>
                  </button>
                  <button onClick={() => { editorRef.current?.addCursorAbove(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Add Cursor Above</span>
                  </button>
                  <button onClick={() => { editorRef.current?.addCursorBelow(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Add Cursor Below</span>
                  </button>
                </div>
              )}
            </div>

            {/* VIEW MENU */}
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === 'view' ? null : 'view'); }}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${activeMenu === 'view' ? 'bg-white/10 text-white' : 'hover:bg-white/[0.04] hover:text-zinc-200'}`}
              >
                View
              </button>
              {activeMenu === 'view' && (
                <div
                  className="absolute left-0 top-full mt-1 min-w-[200px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 z-50 font-mono"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button onClick={() => { setIsExplorerOpen(prev => !prev); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Explorer Sidebar</span> <span className="text-[10px] text-zinc-500">{isExplorerOpen ? '✓' : ''}</span>
                  </button>
                  <button onClick={() => { setIsTerminalOpen(prev => !prev); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Terminal Panel</span> <span className="text-[10px] text-zinc-500">{isTerminalOpen ? '✓' : ''}</span>
                  </button>
                  <button onClick={() => { setIsAiPanelOpen(prev => !prev); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>AI Assistant</span> <span className="text-[10px] text-zinc-500">{isAiPanelOpen ? '✓' : ''}</span>
                  </button>
                  <button onClick={() => { setShowStatusBar(prev => !prev); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Status Bar</span> <span className="text-[10px] text-zinc-500">{showStatusBar ? '✓' : ''}</span>
                  </button>
                  <button onClick={() => { setShowActivityBar(prev => !prev); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Activity Bar</span> <span className="text-[10px] text-zinc-500">{showActivityBar ? '✓' : ''}</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button onClick={() => { editorRef.current?.toggleWordWrap(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Toggle Word Wrap</span>
                  </button>
                  <button onClick={() => { editorRef.current?.toggleMinimap(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Toggle Minimap</span>
                  </button>
                  <button onClick={() => { editorRef.current?.toggleLineNumbers(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Toggle Line Numbers</span>
                  </button>
                  <button onClick={() => { editorRef.current?.toggleRenderWhitespace(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Render Whitespace</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button onClick={() => { editorRef.current?.zoomIn(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Zoom In</span>
                  </button>
                  <button onClick={() => { editorRef.current?.zoomOut(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Zoom Out</span>
                  </button>
                  <button onClick={() => { editorRef.current?.resetZoom(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Reset Zoom</span>
                  </button>
                </div>
              )}
            </div>

            {/* GO MENU */}
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === 'go' ? null : 'go'); }}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${activeMenu === 'go' ? 'bg-white/10 text-white' : 'hover:bg-white/[0.04] hover:text-zinc-200'}`}
              >
                Go
              </button>
              {activeMenu === 'go' && (
                <div
                  className="absolute left-0 top-full mt-1 min-w-[180px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 z-50 font-mono"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button onClick={() => { setShowGoToLineModal(true); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Go to Line…</span> <span className="text-[10px] text-zinc-500">Ctrl+G</span>
                  </button>
                  <button onClick={() => { toggleSidebar('search'); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Go to File…</span> <span className="text-[10px] text-zinc-500">Ctrl+P</span>
                  </button>
                  <button onClick={() => { editorRef.current?.formatDocument(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Format Document</span>
                  </button>
                </div>
              )}
            </div>

            {/* RUN MENU */}
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === 'run' ? null : 'run'); }}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${activeMenu === 'run' ? 'bg-white/10 text-white' : 'hover:bg-white/[0.04] hover:text-zinc-200'}`}
              >
                Run
              </button>
              {activeMenu === 'run' && (
                <div
                  className="absolute left-0 top-full mt-1 min-w-[190px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 z-50 font-mono"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button disabled={!activePath} onClick={() => { handleRunCode(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-emerald-500/20 hover:text-emerald-300 text-left text-emerald-400 disabled:opacity-30 disabled:hover:bg-transparent">
                    <span>Run Current File</span> <span className="text-[10px] text-zinc-500">F5</span>
                  </button>
                  <button disabled={!activePath} onClick={() => { handleRunCode(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-emerald-500/20 hover:text-emerald-300 text-left disabled:opacity-30 disabled:hover:bg-transparent">
                    <span>Run Without Debugging</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button disabled={!isRunning} onClick={() => { stopActiveSession(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-red-500/20 hover:text-red-300 text-left text-red-400 disabled:opacity-30 disabled:hover:bg-transparent">
                    <span>Stop Execution</span>
                  </button>
                </div>
              )}
            </div>

            {/* TERMINAL MENU */}
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === 'terminal' ? null : 'terminal'); }}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${activeMenu === 'terminal' ? 'bg-white/10 text-white' : 'hover:bg-white/[0.04] hover:text-zinc-200'}`}
              >
                Terminal
              </button>
              {activeMenu === 'terminal' && (
                <div
                  className="absolute left-0 top-full mt-1 min-w-[190px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 z-50 font-mono"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button onClick={() => { setIsTerminalOpen(prev => !prev); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Toggle Terminal</span> <span className="text-[10px] text-zinc-500">Ctrl+`</span>
                  </button>
                  <button onClick={() => { openInteractiveTerminal(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>New Interactive Shell</span>
                  </button>
                  <div className="h-px bg-white/[0.08] my-1" />
                  <button disabled={!isRunning} onClick={() => { stopActiveSession(); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-red-500/20 hover:text-red-300 text-left text-red-400 disabled:opacity-30 disabled:hover:bg-transparent">
                    <span>Kill Session</span>
                  </button>
                </div>
              )}
            </div>

            {/* HELP MENU */}
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === 'help' ? null : 'help'); }}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${activeMenu === 'help' ? 'bg-white/10 text-white' : 'hover:bg-white/[0.04] hover:text-zinc-200'}`}
              >
                Help
              </button>
              {activeMenu === 'help' && (
                <div
                  className="absolute left-0 top-full mt-1 min-w-[180px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 z-50 font-mono"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button onClick={() => { setShowShortcutsModal(true); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>Keyboard Shortcuts</span>
                  </button>
                  <button onClick={() => { setShowAboutModal(true); setActiveMenu(null); }} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-sky-500/20 hover:text-white text-left">
                    <span>About CodePlay</span>
                  </button>
                </div>
              )}
            </div>

          </div>
        </div>

        {/* Center: Command Palette Search Bar */}
        <div className="flex-1 hidden md:flex items-center justify-center">
          <button
            onClick={() => toggleSidebar('search')}
            type="button"
            className="flex items-center justify-between gap-3 h-6 px-3 rounded bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] hover:border-white/[0.1] transition-all cursor-pointer w-full max-w-xs text-zinc-400 font-mono text-[11px]"
          >
            <div className="flex items-center gap-2 truncate">
              <Search className="h-3 w-3 text-zinc-500 shrink-0" />
              <span className="truncate">Search workspace files…</span>
            </div>
            <kbd className="hidden lg:inline text-[9px] text-zinc-500 bg-white/[0.04] border border-white/[0.08] rounded px-1.5 py-0.2 leading-none font-mono">
              Ctrl+P
            </kbd>
          </button>
        </div>

        {/* Right: Actions Hierarchy (AI Assistant, Terminal, Run, Submit) */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            onClick={() => setIsAiPanelOpen(!isAiPanelOpen)}
            className={`h-6 px-2.5 rounded font-mono text-[10px] font-medium flex items-center gap-1.5 transition-all cursor-pointer
              ${isAiPanelOpen
                ? 'bg-purple-500/20 border border-purple-500/40 text-purple-200'
                : 'bg-purple-500/10 border border-purple-500/20 text-purple-300 hover:bg-purple-500/20'
              }`}
            title="Toggle CodePlay AI Learning Assistant"
          >
            <Sparkles size={12} className="text-purple-400" />
            <span className="hidden sm:inline">AI Assistant</span>
          </button>
          
          <button 
            onClick={() => {
              if (isRunning) {
                stopActiveSession();
                return;
              }
              openInteractiveTerminal();
            }}
            className="h-6 px-2.5 rounded border border-white/[0.06] bg-white/[0.03] hover:bg-white/[0.06] transition-colors cursor-pointer text-zinc-300 font-mono text-[10px] font-medium flex items-center gap-1.5"
            title="Open Interactive CodePlay Terminal"
          >
            <Terminal className="h-3 w-3 text-zinc-400" />
            <span className="hidden sm:inline">
              {runMode === 'interactive' && isRunning ? 'STOP' : 'TERMINAL'}
            </span>
          </button>

          <button
            onClick={() => {
              if (runMode === 'running' && isRunning) {
                stopActiveSession();
                return;
              }
              handleRunCode();
            }}
            disabled={runMode !== 'running' && isRunning || !activePath}
            className="h-6 px-2.5 rounded border border-emerald-500/30 bg-emerald-500/15 hover:bg-emerald-500/25 transition-colors cursor-pointer text-emerald-400 font-mono text-[10px] font-semibold flex items-center gap-1.5 disabled:opacity-50"
            title="Run Code in Container Environment"
          >
            {isRunning ? <Loader2 className="h-3 w-3 animate-spin text-emerald-400" /> : <Play className="h-3 w-3 text-emerald-400" />}
            <span className="hidden sm:inline">
              {runMode === 'running' && isRunning ? 'STOP' : isRunning ? 'RUNNING' : 'RUN'}
            </span>
          </button>

          <div className="hidden sm:block w-px h-4 bg-white/[0.08] mx-0.5" />

          <button
            onClick={handleSubmit}
            disabled={isSubmitting || !activePath}
            className="h-6 px-3 rounded text-[10px] font-semibold tracking-wide font-mono bg-sky-500 text-black hover:bg-sky-400 transition-all cursor-pointer flex items-center gap-1.5 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            title="Submit Code for Layered Evaluation"
          >
            {submissionState === 'submitting' && 'SUBMITTING...'}
            {submissionState === 'grading' && 'GRADING...'}
            {submissionState === 'passed' && 'PASSED'}
            {submissionState === 'failed' && 'FAILED'}
            {submissionState === 'idle' && 'SUBMIT'}
          </button>
        </div>
      </header>

      {/* ═══════════════════════════════════════════
          MAIN WORKSPACE
          ═══════════════════════════════════════════ */}
      <div className="flex-1 flex flex-row w-full overflow-hidden relative z-0">
        {showActivityBar && (
          <aside className="hidden md:flex w-12 flex-shrink-0 flex-col items-center py-2 bg-[#070a11] border-r border-white/[0.05] z-20 select-none">
            {(
              [
                { tab: 'explorer' as const,    Icon: Files,          label: 'Explorer' },
                { tab: 'search' as const,      Icon: Search,         label: 'Search' },
                { tab: 'task' as const,        Icon: ClipboardList,  label: 'Task' },
                { tab: 'submissions' as const, Icon: History,        label: 'Submissions' },
              ]
            ).map(({ tab, Icon, label }) => {
              const isActive = isExplorerOpen && activeSidebarTab === tab;
              return (
                <button
                  key={tab}
                  title={label}
                  onClick={() => toggleSidebar(tab)}
                  className={`w-full h-12 flex items-center justify-center transition-colors relative
                    ${isActive
                      ? 'border-l-2 border-sky-400 text-white bg-white/[0.04]'
                      : 'border-l-2 border-transparent text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.02]'
                    }`}
                >
                  <Icon size={18} strokeWidth={isActive ? 2 : 1.75} />
                </button>
              );
            })}
          </aside>
        )}

        {/* ── RESIZABLE SIDEBAR ── */}
        {(isExplorerOpen || isMobileMenuOpen) && (
          <aside
            style={{ width: isMobileMenuOpen ? undefined : sidebarWidth }}
            className={`
              bg-[#090d16] flex-shrink-0 flex flex-col h-full z-10 border-r border-white/[0.04] backdrop-blur-xl relative
              ${isMobileMenuOpen
                ? 'absolute inset-y-0 left-0 z-40 w-[85vw] max-w-80 shadow-2xl'
                : ''
              }
            `}
          >
            {!isMobileMenuOpen && (
              <div
                onMouseDown={startSidebarDrag}
                className="absolute top-0 bottom-0 -right-1 w-2 cursor-col-resize bg-transparent sidebar-resize-handle hover:bg-sky-500/50 z-30 transition-colors"
                title="Drag to resize sidebar"
              />
            )}

            <div className="h-9 flex-shrink-0 flex flex-row items-center justify-between px-3 border-b border-white/[0.05] bg-[#070a11]">
              <span className="text-[11px] font-bold text-zinc-400 select-none tracking-widest uppercase font-mono">
                {activeSidebarTab}
              </span>
              <div className="flex flex-row items-center gap-0.5">
                {activeSidebarTab === 'explorer' && (
                  <>
                    <button
                      onClick={() => openCreateAtSelection('file')}
                      title="New File"
                      className="w-6 h-6 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                    >
                      <FilePlus size={14} />
                    </button>
                    <button
                      onClick={() => openCreateAtSelection('folder')}
                      title="New Folder"
                      className="w-6 h-6 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                    >
                      <FolderPlus size={14} />
                    </button>
                  </>
                )}
                <button
                  onClick={() => setIsExplorerOpen(false)}
                  title="Close Sidebar"
                  className="w-6 h-6 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overflow-x-hidden">
              {/* TASK SPECIFICATION PANEL (Section 33) */}
              {activeSidebarTab === 'task' && !isMobileMenuOpen && (
                <div className="p-4 flex flex-col h-full overflow-y-auto text-sm text-zinc-300">
                  {activeTask ? (
                    <div className="flex flex-col gap-4">
                      <div>
                        <h2 className="text-lg font-bold text-white leading-tight mb-1">{activeTask.title}</h2>
                        <div className="h-[1px] w-full bg-white/10 my-2" />
                      </div>
                      <div>
                        <h3 className="text-[10px] uppercase tracking-widest text-zinc-500 font-bold mb-1 font-mono">Assignment Description</h3>
                        <p className="leading-relaxed text-zinc-300 whitespace-pre-wrap text-xs font-sans">{activeTask.description}</p>
                      </div>

                      {/* Required Files Section */}
                      <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800">
                        <h3 className="text-[10px] uppercase tracking-widest text-sky-400 font-bold mb-2 font-mono">Required Files to Create</h3>
                        <div className="flex flex-wrap gap-1.5">
                          {(activeTask.specification?.requiredFiles || ['index.html', 'styles.css']).map(f => (
                            <span key={f} className="text-xs font-mono px-2 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20">
                              {f}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Passing Criteria */}
                      <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800">
                        <h3 className="text-[10px] uppercase tracking-widest text-white font-bold mb-2 font-mono">Passing Criteria</h3>
                        {activeTask.requirements && activeTask.requirements.length > 0 ? (
                          <div className="space-y-1.5">
                            {activeTask.requirements.map((requirement, index) => (
                              <div key={`${requirement}-${index}`} className="rounded border border-white/[0.05] bg-white/[0.02] px-2.5 py-1.5 text-xs text-zinc-300 leading-relaxed font-sans">
                                • {requirement}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="leading-relaxed text-zinc-300 text-xs whitespace-pre-wrap">{activeTask.criteria}</p>
                        )}
                      </div>

                      {/* Constraints */}
                      {activeTask.specification?.constraints && activeTask.specification.constraints.length > 0 && (
                        <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800">
                          <h3 className="text-[10px] uppercase tracking-widest text-amber-400 font-bold mb-2 font-mono">Constraints</h3>
                          <div className="space-y-1">
                            {activeTask.specification.constraints.map((c, i) => (
                              <p key={i} className="text-xs text-amber-200/80 font-sans">• {c}</p>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
                      <ClipboardList size={32} className="mb-3 text-zinc-500" />
                      <p className="text-sm font-medium text-white/80">{taskPanelCopy.message}</p>
                      <p className="mt-1 text-xs text-zinc-500">{taskPanelCopy.description}</p>
                    </div>
                  )}
                </div>
              )}

              {/* EXPLORER PANEL */}
              {(activeSidebarTab === 'explorer' || isMobileMenuOpen) && (
                <FileExplorer
                  tree={tree}
                  errorMessage={workspaceActionError}
                  activePath={activePath}
                  selectedPath={selectedPath}
                  setSelectedPath={setSelectedPath}
                  creatingNode={creatingNode}
                  setCreatingNode={setCreatingNode}
                  onSelect={handleSelectFile}
                  onCreateFile={handleCreateFile}
                  onCreateFolder={handleCreateFolder}
                  onRename={handleRename}
                  onDelete={handleDelete}
                  onMove={handleMove}
                  onCreateFromRoot={openCreateAtSelection}
                  requiredFiles={activeTask?.specification?.requiredFiles || ['index.html', 'styles.css']}
                />
              )}

              {/* SEARCH PANEL */}
              {activeSidebarTab === 'search' && !isMobileMenuOpen && (
                <div className="flex flex-col h-full font-mono">
                  <div className="p-3 border-b border-white/[0.06]">
                    <input
                      type="text"
                      placeholder="Search workspace files…"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      className="w-full h-7 px-2.5 bg-white/5 border border-white/10 rounded text-xs text-white placeholder-white/25 outline-none focus:border-sky-400 transition-colors"
                    />
                  </div>
                  <div className="flex-1 overflow-y-auto py-1">
                    {searchResults.length > 0 ? searchResults.map(r => (
                      <div key={r.filepath} className="mb-3">
                        <div
                          onClick={() => handleSelectFile(r.filepath)}
                          className="flex items-center gap-1.5 px-3 py-1 cursor-pointer text-white/70 hover:text-white text-xs"
                        >
                          <ChevronDown size={10} />
                          {getFileIcon(r.filepath.split('/').pop() || '')}
                          <span className="font-medium truncate">{r.filepath}</span>
                        </div>
                        {r.matches.map(m => (
                          <div
                            key={m.i}
                            onClick={() => handleSelectFile(r.filepath)}
                            className="pl-8 pr-3 py-0.5 text-[11px] font-mono text-white/40 hover:bg-white/5 hover:text-white cursor-pointer truncate"
                          >
                            <span className="text-zinc-500 mr-2">{m.i + 1}</span>
                            {m.line.trim()}
                          </div>
                        ))}
                      </div>
                    )) : (
                      <p className="text-xs text-zinc-500 text-center mt-10 px-4">
                        {searchQuery.length > 1 ? 'No results found' : 'Type to search workspace files…'}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* SUBMISSIONS PANEL */}
              {activeSidebarTab === 'submissions' && !isMobileMenuOpen && (
                <div className="p-2 flex flex-col gap-2 font-mono">
                  {submissionsHistory.length > 0 ? submissionsHistory.map((sub, idx) => {
                    const pass = sub.score >= 70;
                    return (
                      <button
                        key={sub.id || idx}
                        onClick={() => { setGradingData(sub); setShowGradingPage(true); }}
                        className="w-full text-left p-2.5 rounded border border-white/[0.06] bg-white/[0.02] hover:bg-white/5 hover:border-white/15 transition-colors cursor-pointer"
                      >
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-xs font-medium text-white/60">
                            Attempt #{submissionsHistory.length - idx}
                          </span>
                          <span className="text-[10px] text-zinc-500">
                            {new Date(sub.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`text-lg font-black leading-none ${pass ? 'text-emerald-400' : 'text-red-400'}`}>
                            {sub.score}
                          </span>
                          <span className="text-[10px] text-zinc-400 truncate flex-1 leading-tight">
                            {sub.summary}
                          </span>
                        </div>
                      </button>
                    );
                  }) : (
                    <p className="text-xs text-zinc-500 text-center mt-10 leading-relaxed px-2">
                      No submissions recorded yet.<br />Run your code, then click SUBMIT for evaluation.
                    </p>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* ── MAIN EDITOR CONTAINER ── */}
        <main className="flex-1 flex flex-row min-w-0 bg-[#090d16] relative z-0">
          <div className="flex-1 flex flex-col min-w-0 h-full relative">
            <div className="h-10 flex-shrink-0 flex flex-row items-center px-2 border-b border-white/[0.05] bg-[#070a11] overflow-x-auto [&::-webkit-scrollbar]:hidden select-none">
              <div className="flex flex-row items-center h-full min-w-0 gap-1">
                {openFiles.map(filepath => {
                  const filename = filepath.split('/').pop() || '';
                  const isActive = activePath === filepath;
                  return (
                    <div
                      key={filepath}
                      onClick={() => handleSelectFile(filepath)}
                      className={`
                        relative h-full flex flex-row items-center gap-2.5 px-3.5
                        flex-shrink-0 cursor-pointer transition-colors duration-150 border-r border-white/[0.04] group
                        ${isActive
                          ? 'bg-[#090d16] text-white border-b-2 border-sky-400 font-medium'
                          : 'bg-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.02]'
                        }
                      `}
                    >
                      {getFileIcon(filename)}
                      <span className="text-[12px] font-mono max-w-[130px] truncate">
                        {filename}
                      </span>
                      <button
                        onClick={e => handleCloseFile(e, filepath)}
                        className={`w-4 h-4 flex items-center justify-center rounded
                          hover:bg-white/10 text-zinc-400 hover:text-white transition-all
                          ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {activePath && (
              <div className="h-7 flex-shrink-0 flex items-center px-4 border-b border-white/[0.04] bg-[#090d16] text-[11px] font-mono text-zinc-400 gap-1.5 select-none">
                <span className="text-zinc-500">workspace</span>
                {activePath.split('/').map((segment, idx, arr) => (
                  <React.Fragment key={idx}>
                    <span className="text-zinc-600">/</span>
                    <span className={idx === arr.length - 1 ? 'text-zinc-200 font-medium' : 'text-zinc-400'}>
                      {segment}
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-hidden relative bg-[#090d16]">
              {activePath ? (
                <div className="w-full h-full flex flex-col">
                  <div className="flex-1 min-h-0">
                    <CodeEditor
                      ref={editorRef}
                      code={fileContents[activePath] || ''}
                      onChange={handleCodeChange}
                      language={detectLanguage(activePath)}
                      workspaceId={workspaceId}
                      filename={activePath}
                      onCursorChange={setCursorPos}
                    />
                  </div>

                  {showStatusBar && (
                    <div className="h-6 flex-shrink-0 flex items-center justify-between px-4 border-t border-white/[0.05] bg-[#070a11] text-[10px] font-mono text-zinc-400 select-none">
                      <div className="flex items-center gap-4">
                        <span>UTF-8</span>
                        <span>Spaces: 4</span>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="text-zinc-300">
                          Ln {cursorPos.line}, Col {cursorPos.column}
                        </span>
                        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 uppercase tracking-wider text-[9px] text-sky-400 font-semibold">
                          {detectLanguage(activePath)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-5 relative z-10 select-none">
                  <div className="w-14 h-14 rounded-2xl border border-white/[0.08] bg-white/[0.03] backdrop-blur-xl shadow-xl flex items-center justify-center">
                    <Code2 size={26} strokeWidth={1.5} className="text-sky-400" />
                  </div>
                  <div className="text-center z-10">
                    <h2 className="text-lg font-bold text-white tracking-tight mb-1">
                      CodePlay Workspace
                    </h2>
                    <p className="text-xs text-zinc-400 max-w-sm leading-relaxed mb-5 mx-auto font-mono">
                      No open files. Create or select a file from the explorer to start editing.
                    </p>
                    <div className="flex flex-col sm:flex-row justify-center gap-2.5">
                      <button
                        onClick={() => openCreateAtSelection('file')}
                        className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-sky-500 text-black font-semibold text-xs hover:bg-sky-400 transition-all shadow-sm cursor-pointer"
                      >
                        <FilePlus size={14} /> New File
                      </button>
                      <button
                        onClick={() => openCreateAtSelection('folder')}
                        className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white/[0.04] border border-white/[0.08] text-zinc-200 text-xs font-medium hover:bg-white/[0.08] hover:text-white transition-all cursor-pointer"
                      >
                        <FolderPlus size={14} /> New Folder
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* ── TERMINAL PANEL ── */}
            {isTerminalOpen && !showGradingPage && (
              <div
                className="flex-shrink-0 flex flex-col bg-[#070a11] border-t border-white/[0.05] z-20 relative"
                style={{ height: isMobileMenuOpen ? Math.min(terminalHeight, 220) : terminalHeight }}
              >
                <div
                  onMouseDown={startTerminalDrag}
                  className="h-1.5 -mt-0.5 flex-shrink-0 cursor-row-resize bg-transparent terminal-resize-handle hover:bg-sky-500/50 transition-colors"
                  title="Drag to resize terminal panel"
                />
                
                <div className="h-8 flex-shrink-0 flex flex-row items-center justify-between px-3 border-b border-white/[0.05] bg-[#070a11]">
                  <div className="flex flex-row items-center gap-2">
                    <Terminal size={12} className="text-sky-400" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 select-none font-mono">
                      CodePlay Terminal
                    </span>
                    {activePath && (
                      <span className="text-[10px] px-2 py-0.2 rounded bg-white/[0.04] border border-white/[0.06] text-zinc-400 font-mono">
                        {detectLanguage(activePath)}
                      </span>
                    )}
                    {isRunning && (
                      <span className="text-[10px] text-emerald-400 flex items-center gap-1.5 bg-emerald-500/10 px-2 py-0.2 rounded border border-emerald-500/20 font-mono">
                        <Loader2 size={10} className="animate-spin" /> running
                      </span>
                    )}
                  </div>
                  <div className="flex flex-row items-center gap-1">
                    {socketUrl && (
                      <button
                        onClick={stopActiveSession}
                        title="Kill process"
                        className="w-5 h-5 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
                      >
                        <Square size={10} />
                      </button>
                    )}
                    <button
                      onClick={() => setIsTerminalOpen(false)}
                      className="w-5 h-5 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-hidden min-h-0 relative">
                  <TerminalWindow
                    socketUrl={socketUrl}
                    sessionLabel={terminalSessionLabel}
                    isRunning={isRunning}
                    onSessionStateChange={(state) => {
                      if (state === 'closed') {
                        setIsRunning(false);
                        setRunMode('idle');
                      }
                      if (state === 'error') {
                        setIsRunning(false);
                        setRunMode('idle');
                        setExecutionError('Execution failed or session expired.');
                      }
                    }}
                    onKill={stopActiveSession}
                  />
                </div>
              </div>
            )}
          </div>

          {/* ── LEARNING-ONLY AI ASSISTANT PANEL (Section 38 - 48) ── */}
          {isAiPanelOpen && (
            <aside className="w-80 lg:w-96 flex-shrink-0 flex flex-col h-full bg-[#070a11] border-l border-white/[0.05] z-30 select-none">
              <div className="h-9 flex-shrink-0 flex items-center justify-between px-3 border-b border-white/[0.05] bg-[#070a11]">
                <div className="flex items-center gap-2 text-xs font-mono">
                  <Sparkles size={14} className="text-purple-400" />
                  <span className="font-bold text-white">AI Learning Assistant</span>
                  <span className="text-[9px] rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 px-1.5 py-0.2 flex items-center gap-1">
                    <Lock size={9} /> Hints Only
                  </span>
                </div>
                <button
                  onClick={() => setIsAiPanelOpen(false)}
                  className="w-6 h-6 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-3 font-sans text-xs">
                {aiMessages.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-zinc-500 gap-3">
                    <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center">
                      <Sparkles size={20} className="text-purple-400" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-zinc-300">CodePlay AI Learning Assistant</p>
                      <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed font-mono">
                        Ask questions or get progressive hints for ({activePath || 'workspace'}). CodePlay AI will guide your understanding without providing full assignment solutions.
                      </p>
                    </div>
                  </div>
                ) : (
                  aiMessages.map((msg, i) => (
                    <div
                      key={i}
                      className={`flex flex-col gap-1.5 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-1.5 text-[10px] text-zinc-500 font-mono">
                        {msg.role === 'user' ? <span>You</span> : (
                          <>
                            <Sparkles size={11} className="text-purple-400" />
                            <span>Learning Assistant</span>
                          </>
                        )}
                      </div>
                      <div
                        className={`max-w-[90%] rounded-lg p-3 text-xs leading-relaxed whitespace-pre-wrap ${
                          msg.role === 'user'
                            ? 'bg-sky-500/15 border border-sky-500/30 text-sky-100 font-sans'
                            : 'bg-white/[0.04] border border-white/[0.06] text-zinc-200 font-mono'
                        }`}
                      >
                        {msg.text}
                      </div>
                    </div>
                  ))
                )}

                {isAiLoading && (
                  <div className="flex items-center gap-2 text-xs text-purple-300 font-mono p-2">
                    <Loader2 size={14} className="animate-spin text-purple-400" />
                    <span>Analyzing code & preparing hint…</span>
                  </div>
                )}
              </div>

              <div className="p-3 border-t border-white/[0.05] bg-[#070a11] flex flex-col gap-2">
                {activePath && (
                  <div className="flex items-center gap-1 text-[10px] text-zinc-500 font-mono">
                    <Code2 size={10} className="text-sky-400" />
                    <span className="truncate">Context: {activePath}</span>
                  </div>
                )}
                <div className="flex gap-2 items-end">
                  <textarea
                    value={aiPrompt}
                    onChange={e => setAiPrompt(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendAiMessage();
                      }
                    }}
                    placeholder="Ask for hints or concept explanations… (Enter to send)"
                    spellCheck={false}
                    className="flex-1 bg-[#111827] border border-white/[0.08] focus:border-purple-400/80 rounded-md p-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none resize-none h-16 font-sans transition-all"
                  />
                  <button
                    onClick={handleSendAiMessage}
                    disabled={!aiPrompt.trim() || isAiLoading}
                    className="h-16 px-3 rounded-md bg-purple-500 text-white font-mono text-xs font-semibold hover:bg-purple-400 disabled:opacity-40 transition-colors flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    Send
                  </button>
                </div>
              </div>
            </aside>
          )}

          {executionError && !showGradingPage && (
            <div className="absolute bottom-4 right-4 z-30 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-100 shadow-lg font-mono">
              {executionError}
            </div>
          )}

          {/* ══ GRADING OVERLAY ══ */}
          {showGradingPage && gradingData && (
            <div className="absolute inset-0 bg-[rgba(9,12,18,0.96)] z-30 flex flex-col overflow-y-auto backdrop-blur-xl font-sans">
              <div className="h-12 flex-shrink-0 flex flex-row items-center justify-between px-6 border-b border-white/[0.06] bg-[#070a11]">
                <h1 className="text-sm font-bold text-white tracking-tight font-mono">CodePlay Layered Evaluation Results</h1>
                <button
                  onClick={() => setShowGradingPage(false)}
                  className="h-7 px-3 flex items-center gap-1.5 rounded border border-white/10 text-white/50 hover:text-white hover:bg-white/5 text-xs transition-colors cursor-pointer font-mono"
                >
                  <X size={11} /> Close
                </button>
              </div>

              <div className="flex-1 p-6 md:p-10 max-w-4xl w-full mx-auto">
                <div className="flex flex-col md:flex-row gap-6 mb-6">
                  <div className="md:w-72 flex-shrink-0 flex flex-col items-center justify-center p-8 rounded-xl border border-zinc-800 bg-zinc-900/50">
                    <div className="relative w-36 h-36 mb-5">
                      <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                        <circle cx="50" cy="50" r="44" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="8" />
                        <circle
                          cx="50" cy="50" r="44" fill="none"
                          stroke={gradingData.score >= 70 ? "#38bdf8" : "#ef4444"}
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray={`${(gradingData.score / 100) * 276.5} 276.5`}
                          className="transition-all duration-1000 ease-out"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-4xl font-black tracking-tight leading-none font-mono">
                          {gradingData.score}
                        </span>
                        <span className="text-[10px] text-zinc-500 uppercase tracking-widest mt-1 font-mono">/ 100</span>
                      </div>
                    </div>
                    {gradingData.score < 70 ? (
                      <div className="text-center w-full">
                        <p className="text-sm font-bold text-zinc-400 mb-4">Did Not Pass</p>
                        <button
                          onClick={() => setShowGradingPage(false)}
                          className="w-full h-9 rounded bg-white/5 border border-white/10 text-white text-sm font-semibold hover:bg-white/10 transition-colors cursor-pointer font-mono"
                        >
                          Retry Challenge
                        </button>
                      </div>
                    ) : (
                      <p className="text-sm font-bold text-sky-400 font-mono">Passed ✓</p>
                    )}
                  </div>

                  <div className="flex-1 flex flex-col gap-4 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[10px] uppercase tracking-[0.18em] text-zinc-400 font-mono">
                        {gradingData.mode === 'task' ? 'Layered Task Evaluation' : 'Code Review'}
                      </span>
                    </div>
                    <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/50">
                      <div className="flex items-center gap-2 mb-3">
                        <Bot size={14} className="text-sky-400" />
                        <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400 font-mono">Evaluation Verdict</span>
                      </div>
                      <p className="text-sm text-zinc-300 leading-relaxed">{gradingData.summary}</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 font-mono">
                      <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/50">
                        <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400 mb-3">Failed Areas</p>
                        <ul className="flex flex-col gap-2">
                          {gradingData.failedAreas?.length ? gradingData.failedAreas.map((item, i) => (
                            <li key={i} className="flex gap-2 text-xs text-zinc-300 leading-relaxed">
                              <X size={12} className="text-red-400 flex-shrink-0 mt-0.5" />
                              {item}
                            </li>
                          )) : <li className="text-xs text-zinc-500 italic">None detected.</li>}
                        </ul>
                      </div>
                      <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/50">
                        <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400 mb-3">Improvement Suggestions</p>
                        <ul className="flex flex-col gap-2">
                          {gradingData.improvementAreas?.length ? gradingData.improvementAreas.map((item, i) => (
                            <li key={i} className="flex gap-2 text-xs text-zinc-300 leading-relaxed">
                              <ListChecks size={12} className="text-sky-400 flex-shrink-0 mt-0.5" />
                              {item}
                            </li>
                          )) : <li className="text-xs text-zinc-500 italic">None needed.</li>}
                        </ul>
                      </div>
                    </div>
                    {gradingData.returnUrl && (
                      <div className="mt-4 flex justify-center">
                        <a 
                          href={gradingData.returnUrl}
                          className="px-6 py-3 rounded-xl bg-sky-500 text-black font-bold text-sm hover:bg-sky-400 transition-all shadow-lg flex items-center gap-2"
                        >
                          Return to Course <Bot size={16} />
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ── GO TO LINE MODAL (Ctrl+G) ── */}
      {showGoToLineModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-24 bg-black/50 backdrop-blur-xs select-none">
          <div className="w-full max-w-sm rounded-xl border border-white/10 bg-[#0f172a] p-4 shadow-2xl font-mono text-xs">
            <div className="flex items-center justify-between mb-3">
              <span className="font-bold text-white">Go to Line</span>
              <button onClick={() => setShowGoToLineModal(false)} className="text-zinc-400 hover:text-white">
                <X size={14} />
              </button>
            </div>
            <input
              autoFocus
              type="number"
              min="1"
              placeholder="Enter line number (e.g. 25)..."
              value={goToLineInputValue}
              onChange={e => setGoToLineInputValue(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') handleExecuteGoToLine();
                if (e.key === 'Escape') setShowGoToLineModal(false);
              }}
              className="w-full h-8 px-3 rounded bg-zinc-900 border border-white/10 text-white outline-none focus:border-sky-400 mb-3"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowGoToLineModal(false)}
                className="px-3 py-1.5 rounded border border-white/10 text-zinc-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleExecuteGoToLine}
                className="px-3 py-1.5 rounded bg-sky-500 text-black font-semibold hover:bg-sky-400"
              >
                Go
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── KEYBOARD SHORTCUTS REFERENCE MODAL ── */}
      {showShortcutsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs font-mono text-xs select-none">
          <div className="w-full max-w-md rounded-xl border border-white/10 bg-[#0f172a] p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <HelpCircle size={16} className="text-sky-400" />
                <span className="font-bold text-white text-sm">CodePlay Keyboard Shortcuts</span>
              </div>
              <button onClick={() => setShowShortcutsModal(false)} className="text-zinc-400 hover:text-white">
                <X size={14} />
              </button>
            </div>
            <div className="space-y-2 text-zinc-300">
              {[
                { key: 'Ctrl + S', desc: 'Save All Files' },
                { key: 'Ctrl + P', desc: 'Go to File / Quick Search' },
                { key: 'Ctrl + F', desc: 'Find in Editor' },
                { key: 'Ctrl + H', desc: 'Replace in Editor' },
                { key: 'Ctrl + G', desc: 'Go to Line' },
                { key: 'Ctrl + B', desc: 'Toggle Explorer Sidebar' },
                { key: 'Ctrl + `', desc: 'Toggle Terminal Panel' },
                { key: 'Ctrl + Z', desc: 'Undo' },
                { key: 'Ctrl + Y', desc: 'Redo' },
                { key: 'F5', desc: 'Run Current File' },
              ].map(item => (
                <div key={item.key} className="flex justify-between items-center py-1 border-b border-white/[0.05]">
                  <span className="text-zinc-400">{item.desc}</span>
                  <kbd className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/10 text-sky-300">{item.key}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── ABOUT CODEPLAY MODAL ── */}
      {showAboutModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs font-mono text-xs select-none">
          <div className="w-full max-w-sm rounded-xl border border-white/10 bg-[#0f172a] p-6 text-center shadow-2xl">
            <div className="w-12 h-12 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center mx-auto mb-3">
              <Code2 size={24} className="text-sky-400" />
            </div>
            <h3 className="text-base font-bold text-white mb-1">CodePlay IDE</h3>
            <p className="text-zinc-400 mb-4">Version 2.2.0 — Secure Launch & Session Lifecycle</p>
            <p className="text-zinc-500 text-[11px] leading-relaxed mb-5">
              Powered by Monaco Editor, Docker Execution, XTerm Terminal, Azure OpenAI gpt-4o, and Cryptographic Session Tokens.
            </p>
            <button
              onClick={() => setShowAboutModal(false)}
              className="px-4 py-1.5 rounded bg-sky-500 text-black font-semibold hover:bg-sky-400"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
