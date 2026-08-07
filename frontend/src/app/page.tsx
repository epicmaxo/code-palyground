'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { Play, Square, Bot, Sparkles, ChevronDown, Menu, X, Search, Terminal, ListChecks, Code2, FilePlus, FolderPlus, MoreHorizontal, Loader2, ClipboardList } from 'lucide-react';
import FileExplorer, { FileNode, getFileIcon } from '@/components/FileExplorer';
import { API_BASE, WS_BASE } from '@/lib/config';

const CodeEditor = dynamic(() => import('@/components/CodeEditor'), { ssr: false, loading: () => <div className="flex-1 flex items-center justify-center text-white/20 text-xs">Loading Editor...</div> });
const TerminalWindow = dynamic(() => import('@/components/TerminalWindow'), { ssr: false, loading: () => <div className="flex-1 flex items-center justify-center text-white/20 text-xs">Loading Terminal...</div> });

const ACTIVE_TASK_STORAGE_KEY = 'codeplay.activeTaskSession';

type PersistedTaskSession = {
  taskId: string;
  userId: string;
  sessionId: string;
  workspaceId: string;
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
  status?: string;
};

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
  const [gradingData, setGradingData]   = useState<{ score: number; summary: string; failedAreas: string[]; improvementAreas: string[]; mode?: string; taskTitle?: string | null } | null>(null);
  const [submissionState, setSubmissionState] = useState<'idle' | 'submitting' | 'grading' | 'passed' | 'failed'>('idle');
  const [workspaceActionError, setWorkspaceActionError] = useState<string | null>(null);
  const [executionError, setExecutionError] = useState<string | null>(null);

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

  // Terminal resize state
  const [terminalHeight, setTerminalHeight] = useState(280);
  const isDraggingRef = useRef(false);
  const dragStartYRef = useRef(0);
  const dragStartHRef = useRef(0);

  const startTerminalDrag = useCallback((e: React.MouseEvent) => {
    isDraggingRef.current  = true;
    dragStartYRef.current  = e.clientY;
    dragStartHRef.current  = terminalHeight;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'row-resize';
    const onMove = (ev: MouseEvent) => {
      if (!isDraggingRef.current) return;
      const delta = dragStartYRef.current - ev.clientY;
      setTerminalHeight(Math.max(120, Math.min(window.innerHeight * 0.8, dragStartHRef.current + delta)));
    };
    const onUp = () => {
      isDraggingRef.current = false;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [terminalHeight]);

  /* ── search ── */
  useEffect(() => {
    if (searchQuery.length > 1 && workspaceId) {
      const t = setTimeout(async () => {
        try {
          const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(searchQuery)}`);
          const d   = await res.json();
          setSearchResults(Array.isArray(d) ? d : []);
        } catch {}
      }, 300);
      return () => clearTimeout(t);
    }
    setSearchResults([]);
  }, [searchQuery, workspaceId]);

  /* ── submissions history ── */
  useEffect(() => {
    if (!workspaceId) return;
    fetch(`${API_BASE}/api/workspaces/${workspaceId}/submissions`)
      .then(r => r.json())
      .then(d => Array.isArray(d) && setSubmissionsHistory(d))
      .catch(() => {});
  }, [workspaceId]);

  /* ── active task ── */
  useEffect(() => {
    if (!workspaceId) return;
    const params = new URLSearchParams();
    if (taskSession?.sessionId) {
      params.set('sessionId', taskSession.sessionId);
    }

    fetch(`${API_BASE}/api/workspaces/${workspaceId}/task${params.toString() ? `?${params.toString()}` : ''}`)
      .then(r => r.json())
      .then(d => {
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
  }, [workspaceId, taskSession?.sessionId, applyTaskMode, persistTaskState, clearTaskState]);

  useEffect(() => { if (activePath) setSelectedPath(activePath); }, [activePath]);

  /* ── workspace init ── */
  const refreshTree = useCallback(async (wsId: string) => {
    try {
      const res = await fetch(`${API_BASE}/api/workspaces/${wsId}/tree`);
      if (res.ok) { setTree(await res.json()); return true; }
    } catch {}
    return false;
  }, []);

  useEffect(() => {
    (async () => {
      setWorkspaceReady(false);
      setWorkspaceError(null);
      const urlParams = new URLSearchParams(window.location.search);
      const requestedWorkspaceId = urlParams.get('workspaceId');
      const requestedTaskId = urlParams.get('taskId');
      const requestedSessionId = urlParams.get('sessionId');
      const requestedUserId = urlParams.get('userId');
      const persistedSession = readPersistedTaskSession();

      try {
        let targetWorkspaceId = requestedWorkspaceId;
        let resolvedTaskSession: PersistedTaskSession | null = null;

        if (requestedTaskId && requestedSessionId) {
          resolvedTaskSession = {
            taskId: requestedTaskId,
            sessionId: requestedSessionId,
            userId: requestedUserId || createAnonymousUserId(),
            workspaceId: requestedWorkspaceId || requestedSessionId,
          };
        } else if (persistedSession) {
          resolvedTaskSession = persistedSession;
          targetWorkspaceId = persistedSession.workspaceId;
        }

        if (resolvedTaskSession) {
          const validationParams = new URLSearchParams({
            taskId: resolvedTaskSession.taskId,
            userId: resolvedTaskSession.userId,
          });
          const validation = await fetch(`${API_BASE}/api/task-sessions/${resolvedTaskSession.sessionId}?${validationParams.toString()}`);

          if (!validation.ok) {
            clearTaskState();
            resolvedTaskSession = null;
            if (!requestedWorkspaceId) {
              targetWorkspaceId = null;
            }
          } else {
            const validationData = await validation.json();
            if (validationData?.task?.status === 'completed') {
              clearTaskState();
              resolvedTaskSession = null;
              if (!requestedWorkspaceId) {
                targetWorkspaceId = null;
              }
            } else {
              setTaskSession(resolvedTaskSession);
              writePersistedTaskSession(resolvedTaskSession);
              targetWorkspaceId = validationData?.task?.workspaceId || targetWorkspaceId;
            }
          }
        }

        if (targetWorkspaceId) {
          const existing = await fetch(`${API_BASE}/api/workspaces/${targetWorkspaceId}`);
          if (!existing.ok) {
            throw new Error('Workspace not found');
          }
        } else {
          const created = await fetch(`${API_BASE}/api/workspaces`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
          });

          if (!created.ok) {
            throw new Error('Failed to create workspace');
          }

          const createdWorkspace = await created.json();
          targetWorkspaceId = createdWorkspace.id;

          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set('workspaceId', targetWorkspaceId);
          window.history.replaceState({}, '', nextUrl.toString());
        }

        if (!targetWorkspaceId) {
          throw new Error('Workspace not available');
        }

        setWorkspaceId(targetWorkspaceId);
        if (resolvedTaskSession) {
          setTaskSession(resolvedTaskSession);
        }
        await refreshTree(targetWorkspaceId);
        setWorkspaceReady(true);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Workspace initialization failed';
        setWorkspaceError(message);
      }
    })();
  }, [refreshTree, clearTaskState]);

  /* ── file handlers ── */
  const handleSelectFile = async (path: string) => {
    setActivePath(path);
    setIsMobileMenuOpen(false);
    if (!openFiles.includes(path)) setOpenFiles(p => [...p, path]);
    if (fileContents[path] === undefined && workspaceId) {
      try {
        const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/files?path=${encodeURIComponent(path)}`);
        const d   = await res.json();
        setFileContents(p => ({ ...p, [path]: d.content }));
      } catch {}
    }
  };

  const handleCloseFile = (e: React.MouseEvent, path: string) => {
    e.stopPropagation();
    const next = openFiles.filter(p => p !== path);
    setOpenFiles(next);
    if (activePath === path) setActivePath(next.at(-1) ?? '');
  };

  const handleCreateFile = async (parentPath: string, name: string) => {
    if (!workspaceId) return;
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    const res = await fetch(`${API_BASE}/api/workspaces/${workspaceId}/files`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: fullPath, content: '' }),
    });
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
      await fetch(`${API_BASE}/api/workspaces/${workspaceId}/files`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: path, content: content ?? '' }),
      }).catch(() => {});
    }
  };

  // Language detection — matches backend LANGUAGE_CONFIG keys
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
      '.hs': 'haskell',
      '.ex': 'elixir', '.exs': 'elixir',
      '.dart': 'dart',
      '.jl': 'julia',
      '.clj': 'clojure',
      '.nim': 'nim',
      '.f': 'fortran', '.f90': 'fortran',
    };
    // Return null if no match — backend will auto-detect
    return MAP[ext] || 'python';
  };

  /* ── terminal execution ── */
  const connectTerminal = useCallback((interactive: boolean = false) => {
    if (!workspaceId) return;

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
  }, [workspaceId, activePath]);

  const runCode = useCallback(() => connectTerminal(false), [connectTerminal]);
  const openInteractiveTerminal = useCallback(() => connectTerminal(true), [connectTerminal]);

  const handleRunCode = async () => {
    if (!workspaceId || !activePath) return;
    setIsRunning(true);
    setRunMode('running');
    await saveAllFiles();
    connectTerminal(false);
  };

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
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Submission failed.');
      }
      setGradingData({
        score: data.score || 0,
        summary: data.summary || 'No summary.',
        failedAreas: data.failedAreas || [],
        improvementAreas: data.improvementAreas || [],
        mode: data.mode,
        taskTitle: data.taskTitle || null,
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

  const toggleSidebar = (tab: typeof activeSidebarTab) => {
    if (isExplorerOpen && activeSidebarTab === tab) setIsExplorerOpen(false);
    else { setIsExplorerOpen(true); setActiveSidebarTab(tab); }
  };

  /* ════════════════════════════════════════════════
     RENDER — RIGID STRUCTURAL GRID
     ════════════════════════════════════════════════ */
  return (
    /*
     * ROOT CANVAS
     * h-screen w-screen overflow-hidden flex flex-col
     * Locks everything to viewport. Zero page scroll.
     */
    <div className="h-screen w-screen overflow-hidden flex flex-col relative bg-background text-white">
      <div className="mesh-bg" />

      {workspaceError && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-[#09090b]">
          <div className="w-full max-w-md rounded-2xl border border-red-500/20 bg-black/60 p-6 text-center shadow-2xl">
            <p className="text-sm font-semibold text-red-300">Workspace unavailable</p>
            <p className="mt-2 text-sm text-zinc-300">{workspaceError}</p>
          </div>
        </div>
      )}

      <header className="flex-shrink-0 w-full h-16 flex items-center justify-between px-4 md:px-6 z-50 border-b border-white/[0.05] bg-[rgba(10,15,20,0.82)] backdrop-blur-xl">
        
        {/* ── LEFT: Logo & Mobile Toggle ────────────────────────────────── */}
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            className="md:hidden p-1.5 rounded text-white/50 hover:text-white hover:bg-white/5 transition-colors group active:scale-95"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          >
            {isMobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[15px] tracking-[0.02em] text-zinc-100 hidden sm:block">
              CodePlay
            </span>
          </div>
        </div>

        {/* ── CENTER: Search Pill (Command Palette Mock) ────────────────── */}
        <div className="flex-1 hidden md:flex items-center justify-center pointer-events-none">
          <div className="pointer-events-auto w-full max-w-xs">
            <button
              onClick={() => toggleSidebar('search')}
              className="flex items-center gap-2.5 px-4 py-2 rounded-xl border border-white/[0.06] bg-white/[0.03] hover:bg-white/[0.05] hover:border-white/[0.12] transition-all cursor-pointer w-full group active:scale-[0.98] shadow-[0_10px_30px_rgba(0,0,0,0.16)]"
              type="button"
            >
              <Search className="h-3.5 w-3.5 text-white/25 shrink-0" strokeWidth={2} />
              <span className="text-[12px] text-white/25 flex-1 text-left">
                Search Files…
              </span>
              <kbd className="hidden lg:inline text-[10px] text-white/20 border border-white/[0.08] rounded px-1.5 py-0.5 leading-none font-mono">
                ⌘P
              </kbd>
            </button>
          </div>
        </div>

        {/* ── RIGHT: Controls & Actions ────────────────────────────────── */}
        <div className="flex items-center gap-2 flex-shrink-0">
          
          {/* Active File Indicator */}
          {activePath && (
            <div className="hidden lg:flex items-center text-[10px] text-zinc-500 font-mono tracking-wider px-2 border-r border-white/10 mr-1">
              {activePath}
            </div>
          )}

          <button 
            onClick={() => {
              if (isRunning) {
                stopActiveSession();
                return;
              }
              openInteractiveTerminal();
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/[0.05] bg-white/[0.02] hover:bg-white/[0.05] transition-colors cursor-pointer text-zinc-400 hover:text-white disabled:opacity-50 group active:scale-95"
            title="Open Interactive Terminal"
          >
            <Terminal className="h-4 w-4" strokeWidth={1.5} />
            <span className="hidden lg:inline text-[10px] font-medium tracking-wider font-mono">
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
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md hover:bg-white/[0.04] transition-colors cursor-pointer text-white/35 hover:text-white/60 disabled:opacity-50 group active:scale-95"
          >
            {isRunning ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <Play className="h-4 w-4" strokeWidth={1.5} />}
            <span className="hidden lg:inline text-[10px] font-medium tracking-wider font-mono">
              {runMode === 'running' && isRunning ? 'STOP' : isRunning ? 'RUNNING' : 'RUN'}
            </span>
          </button>

          <div className="hidden sm:block w-px h-5 bg-white/[0.06] mx-1" />

          <button
            onClick={handleSubmit}
            disabled={isSubmitting || !activePath}
            className="relative flex items-center justify-center gap-2 h-9 px-4 rounded-xl text-[11px] font-semibold tracking-wide bg-white text-black hover:bg-zinc-200 transition-all cursor-pointer group active:scale-95 shadow-[0_14px_40px_rgba(255,255,255,0.08)] disabled:opacity-50 disabled:cursor-not-allowed"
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
          WORKSPACE — flex-1 flex flex-row overflow-hidden
          Sits below header, fills the rest of viewport.
          Contains activity bar + sidebar + editor area.
          ═══════════════════════════════════════════ */}
      <div className="flex-1 flex flex-row w-full overflow-hidden relative z-0">

        {/* ── ACTIVITY BAR ── */}
        <aside className="hidden md:flex w-14 flex-shrink-0 flex-col items-center py-4 bg-[rgba(8,12,18,0.72)] border-r border-white/[0.04] z-20 backdrop-blur-xl">
          {(
            [
              { tab: 'task' as const,        Icon: ClipboardList, label: 'Task' },
              { tab: 'explorer' as const,    Icon: Code2,       label: 'Explorer' },
              { tab: 'search' as const,      Icon: Search,      label: 'Search' },
              { tab: 'submissions' as const, Icon: ListChecks,  label: 'Submissions' },
            ]
          ).map(({ tab, Icon, label }) => {
            const isActive = isExplorerOpen && activeSidebarTab === tab;
            return (
              <button
                key={tab}
                title={label}
                onClick={() => toggleSidebar(tab)}
                className={`relative w-8 h-8 flex items-center justify-center rounded-lg mb-2
                  transition-all duration-200
                  ${isActive ? 'text-white bg-white/[0.05] shadow-[0_10px_20px_rgba(0,0,0,0.18)]' : 'text-zinc-500 hover:text-white hover:bg-white/[0.04]'}`}
              >
                {isActive && (
                  <span className="absolute -left-2 top-1/2 -translate-y-1/2 w-1 h-4 rounded-r-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.4)]" />
                )}
                <Icon size={16} strokeWidth={isActive ? 2 : 1.75} />
              </button>
            );
          })}
        </aside>

        {/* ── SIDEBAR ── */}
        {(isExplorerOpen || isMobileMenuOpen) && (
          <aside
            className={`
              bg-[rgba(9,12,18,0.88)] flex-shrink-0 flex flex-col h-full z-10 border-r border-white/[0.04] backdrop-blur-xl
              ${isMobileMenuOpen
                ? 'absolute inset-y-0 left-0 z-40 w-[85vw] max-w-80 shadow-[10px_0_30px_rgba(0,0,0,0.5)]'
                : 'w-64 xl:w-72'
              }
            `}
          >
            {/* Sidebar header — h-10 */}
            <div className="h-12 flex-shrink-0 flex flex-row items-center justify-between px-4 border-b border-white/[0.04]">
              <span className="text-[10px] font-semibold text-white/50 select-none tracking-widest uppercase">
                {activeSidebarTab}
              </span>
              <div className="flex flex-row items-center gap-1">
                {activeSidebarTab === 'explorer' && (
                  <>
                    <button
                      onClick={() => openCreateAtSelection('file')}
                      title="New File"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2.5 text-[11px] font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06] transition-colors"
                    >
                      <FilePlus size={12} />
                      <span>File</span>
                    </button>
                    <button
                      onClick={() => openCreateAtSelection('folder')}
                      title="New Folder"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2.5 text-[11px] font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06] transition-colors"
                    >
                      <FolderPlus size={12} />
                      <span>Folder</span>
                    </button>
                  </>
                )}
                <button
                  className="w-5 h-5 flex items-center justify-center rounded text-white/30
                             hover:text-white hover:bg-white/5 transition-colors"
                >
                  <MoreHorizontal size={12} />
                </button>
              </div>
            </div>

            {/* Sidebar body — flex-1 overflow-y-auto, independent scroll */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden">

              {/* TASK PANEL */}
              {activeSidebarTab === 'task' && !isMobileMenuOpen && (
                <div className="p-4 flex flex-col h-full overflow-y-auto text-sm text-zinc-300">
                  {activeTask ? (
                    <div className="flex flex-col gap-4">
                      <div>
                        <h2 className="text-lg font-bold text-white leading-tight mb-1">{activeTask.title}</h2>
                        <div className="h-[1px] w-full bg-white/10 my-2" />
                      </div>
                      <div>
                        <h3 className="text-[10px] uppercase tracking-widest text-zinc-500 font-bold mb-2">Description</h3>
                        <p className="leading-relaxed text-zinc-300 whitespace-pre-wrap">{activeTask.description}</p>
                      </div>
                      <div className="mt-2 p-3 rounded-lg bg-zinc-900 border border-zinc-800">
                        <h3 className="text-[10px] uppercase tracking-widest text-white font-bold mb-2">Passing Criteria</h3>
                        {activeTask.requirements && activeTask.requirements.length > 0 ? (
                          <div className="space-y-2">
                            {activeTask.requirements.map((requirement, index) => (
                              <div key={`${requirement}-${index}`} className="rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2 text-zinc-300 leading-relaxed">
                                {requirement}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="leading-relaxed text-zinc-300 whitespace-pre-wrap">{activeTask.criteria}</p>
                        )}
                      </div>
                      <div className="rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2">
                        <h3 className="text-[10px] uppercase tracking-widest text-zinc-500 font-bold mb-2">Submission Mode</h3>
                        <p className="text-zinc-300 leading-relaxed">Grading runs against the active task requirements for this workspace.</p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
                      <ClipboardList size={32} className="mb-3 text-zinc-500" />
                      <p className="text-sm font-medium text-white/80">{taskPanelCopy.message}</p>
                      <p className="mt-1 text-xs text-zinc-500">{taskPanelCopy.description}</p>
                      <p className="mt-4 text-[11px] uppercase tracking-[0.18em] text-zinc-600">Submission mode: code review</p>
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
                />
              )}

              {/* SEARCH PANEL */}
              {activeSidebarTab === 'search' && !isMobileMenuOpen && (
                <div className="flex flex-col h-full">
                  <div className="p-3 border-b border-white/[0.06]">
                    <input
                      type="text"
                      placeholder="Search files…"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      className="w-full h-7 px-2.5 bg-white/5 border border-white/10 rounded
                                 text-xs text-white placeholder-white/25
                                 outline-none focus:border-white/30 transition-colors"
                    />
                  </div>
                  <div className="flex-1 overflow-y-auto py-1">
                    {searchResults.length > 0 ? searchResults.map(r => (
                      <div key={r.filepath} className="mb-3">
                        <div
                          onClick={() => handleSelectFile(r.filepath)}
                          className="flex items-center gap-1.5 px-3 py-1 cursor-pointer text-white/60
                                     hover:text-white text-xs"
                        >
                          <ChevronDown size={10} />
                          {getFileIcon(r.filepath.split('/').pop() || '')}
                          <span className="font-medium truncate">{r.filepath}</span>
                        </div>
                        {r.matches.map(m => (
                          <div
                            key={m.i}
                            onClick={() => handleSelectFile(r.filepath)}
                            className="pl-8 pr-3 py-0.5 text-[11px] font-mono text-white/35
                                       hover:bg-white/5 hover:text-white/70 cursor-pointer truncate"
                          >
                            <span className="text-white/20 mr-2">{m.i + 1}</span>
                            {m.line.trim()}
                          </div>
                        ))}
                      </div>
                    )) : (
                      <p className="text-xs text-white/25 text-center mt-10 px-4">
                        {searchQuery.length > 1 ? 'No results found' : 'Type to search all files…'}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* SUBMISSIONS PANEL */}
              {activeSidebarTab === 'submissions' && !isMobileMenuOpen && (
                <div className="p-2 flex flex-col gap-2">
                  {submissionsHistory.length > 0 ? submissionsHistory.map((sub, idx) => {
                    const pass = sub.score >= 50;
                    return (
                      <button
                        key={sub.id || idx}
                        onClick={() => { setGradingData(sub); setShowGradingPage(true); }}
                        className="w-full text-left p-2.5 rounded border border-white/[0.06]
                                   bg-white/[0.02] hover:bg-white/5 hover:border-white/15
                                   transition-colors"
                      >
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-xs font-medium text-white/60">
                            Attempt #{submissionsHistory.length - idx}
                          </span>
                          <span className="text-[10px] text-white/25">
                            {new Date(sub.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`text-lg font-black leading-none ${pass ? 'text-white' : 'text-zinc-500'}`}>
                            {sub.score}
                          </span>
                          <span className="text-[10px] text-white/30 truncate flex-1 leading-tight">
                            {sub.summary}
                          </span>
                        </div>
                      </button>
                    );
                  }) : (
                    <p className="text-xs text-white/25 text-center mt-10 leading-relaxed px-2">
                      No submissions yet.<br />Run your code, then submit when you want an evaluation.
                    </p>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* ── MAIN EDITOR AREA ── */}
        <main className="flex-1 flex flex-col min-w-0 bg-transparent relative z-0">

          {/* Editor Header / Breadcrumbs (Capsule Tab bar) */}
          <div className="h-11 flex-shrink-0 flex flex-row items-center px-4 border-b border-white/[0.04] bg-[rgba(10,15,20,0.42)] overflow-x-auto [&::-webkit-scrollbar]:hidden backdrop-blur-xl">
            <div className="flex flex-row items-center h-full min-w-0 gap-1">
              {openFiles.map(filepath => {
                const filename = filepath.split('/').pop() || '';
                const isActive = activePath === filepath;
                return (
                  <div
                    key={filepath}
                    onClick={() => handleSelectFile(filepath)}
                    className={`
                      relative h-7 flex flex-row items-center gap-2
                      px-3 rounded-full flex-shrink-0 cursor-pointer transition-all duration-150 group
                      ${isActive
                        ? 'bg-white/[0.06] border border-white/[0.08] text-white shadow-sm'
                        : 'bg-transparent text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.02]'
                      }
                    `}
                  >
                    {getFileIcon(filename)}
                    <span className="text-xs font-medium max-w-[120px] truncate select-none leading-none">
                      {filename}
                    </span>
                    <button
                      onClick={e => handleCloseFile(e, filepath)}
                      className={`w-3.5 h-3.5 flex items-center justify-center rounded-full
                        hover:bg-white/10 text-zinc-500 hover:text-white transition-all
                        ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                    >
                      <X size={10} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* ── EDITOR CANVAS — flex-1 overflow-hidden ── */}
          <div className="flex-1 overflow-hidden relative bg-transparent">
            {!workspaceReady ? (
              <div className="w-full h-full flex items-center justify-center text-sm text-zinc-500">
                Preparing workspace...
              </div>
            ) : activePath ? (
              /* Code editor fills this container 100% */
              <div className="w-full h-full rounded-tl-2xl overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] mt-2 ml-2 bg-[#0b0f14] border-t border-l border-white/[0.04]">
                <CodeEditor
                  code={fileContents[activePath] || ''}
                  onChange={handleCodeChange}
                  language={detectLanguage(activePath)}
                  workspaceId={workspaceId}
                  filename={activePath}
                />
              </div>
            ) : (
              /* Empty state — centred, no shift */
              <div className="w-full h-full flex flex-col items-center justify-center gap-6 relative z-10 auth-bg">
                <div className="w-20 h-20 rounded-2xl border border-zinc-800 bg-zinc-900/50 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.3)]
                                flex items-center justify-center animate-pulse-subtle mb-2">
                  <Sparkles size={32} strokeWidth={1.5} className="text-zinc-300" />
                </div>
                <div className="text-center z-10">
                  <h2 className="text-2xl font-bold text-white tracking-tight mb-2">
                    Start with a Clean Workspace
                  </h2>
                  <p className="text-sm text-zinc-400 max-w-sm leading-relaxed mb-8 mx-auto">
                    Your workspace is completely empty. Create a file or folder to start building your next great idea.
                  </p>
                  <div className="flex flex-col sm:flex-row justify-center gap-4">
                    <button
                      onClick={() => openCreateAtSelection('file')}
                      className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-white text-black font-semibold hover:bg-zinc-200 transition-all shadow-sm"
                    >
                      <FilePlus size={16} /> New File
                    </button>
                    <button
                      onClick={() => openCreateAtSelection('folder')}
                      className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300 font-medium hover:bg-zinc-800 hover:text-white transition-all"
                    >
                      <FolderPlus size={16} /> New Folder
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ── TERMINAL — resizable, slides in below editor ── */}
          {isTerminalOpen && !showGradingPage && (
            <div
              className="flex-shrink-0 flex flex-col bg-[rgba(9,12,18,0.9)] border-t border-white/[0.04] z-20 backdrop-blur-xl"
              style={{ height: isMobileMenuOpen ? Math.min(terminalHeight, 220) : terminalHeight }}
            >
              {/* Drag handle — grab here to resize */}
              <div
                onMouseDown={startTerminalDrag}
                className="h-1.5 -mt-0.5 flex-shrink-0 cursor-row-resize bg-transparent terminal-resize-handle group hover:bg-white/10 transition-colors"
                title="Drag to resize terminal"
              />
              {/* Terminal titlebar — h-9 */}
              <div className="h-9 flex-shrink-0 flex flex-row items-center justify-between px-4 border-b border-white/[0.02] bg-[#09090b]">
                <div className="flex flex-row items-center gap-2">
                  <Terminal size={12} className="text-white" />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 select-none">
                    Terminal
                  </span>
                  {activePath && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] text-zinc-400 font-mono shadow-sm">
                      {detectLanguage(activePath)}
                    </span>
                  )}
                  {isRunning && (
                    <span className="text-[10px] text-white flex items-center gap-1.5 bg-white/[0.06] px-2 py-0.5 rounded border border-white/[0.1]">
                      <Loader2 size={10} className="animate-spin" /> running
                    </span>
                  )}
                </div>
                <div className="flex flex-row items-center gap-2">
                  {socketUrl && (
                    <button
                      onClick={stopActiveSession}
                      title="Kill process"
                      className="w-6 h-6 flex items-center justify-center rounded-md
                                 text-zinc-500 hover:text-white hover:bg-white/10 transition-colors"
                    >
                      <Square size={10} />
                    </button>
                  )}
                  <button
                    onClick={() => setIsTerminalOpen(false)}
                    className="w-6 h-6 flex items-center justify-center rounded-md
                               text-zinc-500 hover:text-white hover:bg-white/5 transition-colors"
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>
              {/* Terminal body — flex-1 */}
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
                      setExecutionError('Execution failed. Check the terminal output and try again.');
                    }
                  }}
                    onKill={stopActiveSession}
                />
              </div>
            </div>
          )}

          {executionError && !showGradingPage && (
            <div className="absolute bottom-4 right-4 z-30 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-100 shadow-lg">
              {executionError}
            </div>
          )}

          {/* ══ GRADING OVERLAY — absolute over editor area ══ */}
          {showGradingPage && gradingData && (
            <div className="absolute inset-0 bg-[rgba(9,12,18,0.96)] z-30 flex flex-col overflow-y-auto backdrop-blur-xl">
              {/* Grading header */}
              <div className="h-12 flex-shrink-0 flex flex-row items-center justify-between
                              px-6 border-b border-white/[0.06] bg-[#09090b]">
                <h1 className="text-sm font-bold text-white tracking-tight">Evaluation Results</h1>
                <button
                  onClick={() => setShowGradingPage(false)}
                  className="h-7 px-3 flex items-center gap-1.5 rounded border border-white/10
                             text-white/50 hover:text-white hover:bg-white/5 text-xs transition-colors"
                  >
                  <X size={11} /> Close
                </button>
              </div>

              {/* Grading body */}
              <div className="flex-1 p-6 md:p-10 max-w-4xl w-full mx-auto">
                {/* Score + status row */}
                <div className="flex flex-col md:flex-row gap-6 mb-6">
                  {/* Score ring card */}
                  <div className="md:w-72 flex-shrink-0 flex flex-col items-center justify-center
                                  p-8 rounded-xl border border-zinc-800 bg-zinc-900/50">
                    <div className="relative w-36 h-36 mb-5">
                      <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                        <circle cx="50" cy="50" r="44" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="8" />
                        <circle
                          cx="50" cy="50" r="44" fill="none"
                          stroke={gradingData.score >= 50 ? "#ffffff" : "#ef4444"}
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray={`${(gradingData.score / 100) * 276.5} 276.5`}
                          className="transition-all duration-1000 ease-out"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-4xl font-black tracking-tight leading-none">
                          {gradingData.score}
                        </span>
                        <span className="text-[10px] text-white/30 uppercase tracking-widest mt-1">/ 100</span>
                      </div>
                    </div>
                    {gradingData.score < 50 ? (
                      <div className="text-center w-full">
                        <p className="text-sm font-bold text-zinc-400 mb-4">Did Not Pass</p>
                        <button
                          onClick={() => setShowGradingPage(false)}
                          className="w-full h-9 rounded bg-white/5 border border-white/10
                                     text-white text-sm font-semibold hover:bg-white/10 transition-colors"
                        >
                          Retry Challenge
                        </button>
                      </div>
                    ) : (
                      <p className="text-sm font-bold text-white">Passed ✓</p>
                    )}
                  </div>

                  {/* Summary + details */}
                  <div className="flex-1 flex flex-col gap-4 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[10px] uppercase tracking-[0.18em] text-zinc-400">
                        {gradingData.mode === 'task' ? 'Task Evaluation' : gradingData.mode === 'freeplay' ? 'Code Review' : 'System State'}
                      </span>
                      {gradingData.taskTitle && (
                        <span className="rounded-full border border-sky-500/20 bg-sky-500/10 px-2.5 py-1 text-[10px] uppercase tracking-[0.18em] text-sky-200">
                          {gradingData.taskTitle}
                        </span>
                      )}
                    </div>
                    <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/50">
                      <div className="flex items-center gap-2 mb-3">
                        <Bot size={12} className="text-white/30" />
                        <span className="text-[10px] font-semibold uppercase tracking-widest text-white/30">AI Summary</span>
                      </div>
                      <p className="text-sm text-white/70 leading-relaxed">{gradingData.summary}</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/50">
                        <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400 mb-3">Failed Areas</p>
                        <ul className="flex flex-col gap-2">
                          {gradingData.failedAreas?.length ? gradingData.failedAreas.map((item, i) => (
                            <li key={i} className="flex gap-2 text-xs text-white/60 leading-relaxed">
                              <X size={12} className="text-red-500 flex-shrink-0 mt-0.5" />
                              {item}
                            </li>
                          )) : <li className="text-xs text-white/25 italic">None detected.</li>}
                        </ul>
                      </div>
                      <div className="p-5 rounded-xl border border-zinc-800 bg-zinc-900/50">
                        <p className="text-[10px] font-semibold uppercase tracking-widest text-white/80 mb-3">How to Improve</p>
                        <ul className="flex flex-col gap-2">
                          {gradingData.improvementAreas?.length ? gradingData.improvementAreas.map((item, i) => (
                            <li key={i} className="flex gap-2 text-xs text-white/60 leading-relaxed">
                              <ListChecks size={12} className="text-white/60 flex-shrink-0 mt-0.5" />
                              {item}
                            </li>
                          )) : <li className="text-xs text-white/25 italic">None needed.</li>}
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
