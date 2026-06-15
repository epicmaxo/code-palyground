'use client';

import React, { useState, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import {
  Play, X, Search, Terminal, ListChecks, Code2,
  FilePlus, FolderPlus, ChevronDown, Bot, Sparkles,
  Files, Menu, SquareTerminal, CheckCircle2, XCircle, ArrowLeft
} from 'lucide-react';
import FileExplorer, { FileNode, getFileIcon } from '@/components/FileExplorer';

const CodeEditor = dynamic(() => import('@/components/CodeEditor'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center">
      <div className="text-xs shimmer" style={{ color: 'var(--text-muted)' }}>Loading editor…</div>
    </div>
  )
});

const TerminalWindow = dynamic(() => import('@/components/TerminalWindow'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center">
      <div className="text-xs shimmer" style={{ color: 'var(--text-muted)' }}>Loading terminal…</div>
    </div>
  )
});

/* ─── tiny helpers ─────────────────────────────────────────── */
type SidebarTab = 'explorer' | 'search' | 'submissions';

function ActivityIcon({
  icon: Icon, label, active, onClick,
}: { icon: React.ElementType; label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={label}
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 40,
        height: 40,
        borderRadius: 8,
        border: 'none',
        background: active ? 'var(--bg-selected)' : 'transparent',
        color: active ? 'var(--text-primary)' : 'var(--text-muted)',
        cursor: 'pointer',
        transition: 'all 150ms cubic-bezier(0.4,0,0.2,1)',
      }}
      onMouseEnter={e => { if (!active) (e.currentTarget as HTMLElement).style.background = 'var(--bg-overlay)'; (e.currentTarget as HTMLElement).style.color = 'var(--text-primary)'; }}
      onMouseLeave={e => { if (!active) (e.currentTarget as HTMLElement).style.background = 'transparent'; (e.currentTarget as HTMLElement).style.color = active ? 'var(--text-primary)' : 'var(--text-muted)'; }}
    >
      {active && (
        <span style={{
          position: 'absolute', left: 0, top: '50%', transform: 'translateY(-50%)',
          width: 2, height: 16, background: 'var(--accent)', borderRadius: '0 2px 2px 0'
        }} />
      )}
      <Icon size={18} strokeWidth={1.75} />
    </button>
  );
}

/* ─── main component ───────────────────────────────────────── */
export default function Home() {
  const FIXED_WS = 'codeplaygroundv1';

  const [workspaceId, setWorkspaceId]           = useState<string | null>(null);
  const [socketUrl, setSocketUrl]               = useState<string | undefined>(undefined);
  const [isSubmitting, setIsSubmitting]         = useState(false);
  const [showGrading, setShowGrading]           = useState(false);
  const [gradingData, setGradingData]           = useState<any>(null);
  const [submissionsHistory, setSubmissionsHistory] = useState<any[]>([]);
  const [isTerminalOpen, setIsTerminalOpen]     = useState(false);
  const [isMobileOpen, setIsMobileOpen]         = useState(false);
  const [isExplorerOpen, setIsExplorerOpen]     = useState(true);
  const [sidebarTab, setSidebarTab]             = useState<SidebarTab>('explorer');
  const [searchQuery, setSearchQuery]           = useState('');
  const [searchResults, setSearchResults]       = useState<any[]>([]);
  const [tree, setTree]                         = useState<FileNode[]>([]);
  const [activePath, setActivePath]             = useState('');
  const [openFiles, setOpenFiles]               = useState<string[]>([]);
  const [fileContents, setFileContents]         = useState<Record<string, string>>({});
  const [selectedPath, setSelectedPath]         = useState('');
  const [creatingNode, setCreatingNode]         = useState<{ path: string; type: 'file' | 'folder' } | null>(null);

  /* search */
  useEffect(() => {
    if (searchQuery.length <= 1 || !workspaceId) { setSearchResults([]); return; }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(searchQuery)}`);
        setSearchResults(Array.isArray(await res.json()) ? await res.json() : []);
      } catch {}
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery, workspaceId]);

  /* submissions */
  useEffect(() => {
    if (!workspaceId) return;
    fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/submissions`)
      .then(r => r.json()).then(d => Array.isArray(d) && setSubmissionsHistory(d)).catch(() => {});
  }, [workspaceId]);

  useEffect(() => { if (activePath) setSelectedPath(activePath); }, [activePath]);

  const refreshTree = useCallback(async (wsId: string) => {
    try {
      const res = await fetch(`http://127.0.0.1:4000/api/workspaces/${wsId}/tree`);
      if (res.ok) { setTree(await res.json()); return true; }
    } catch {}
    return false;
  }, []);

  /* init */
  useEffect(() => {
    (async () => {
      const ok = await refreshTree(FIXED_WS);
      if (ok) { setWorkspaceId(FIXED_WS); return; }
      try {
        await fetch('http://127.0.0.1:4000/api/workspaces', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: FIXED_WS }),
        });
        setWorkspaceId(FIXED_WS);
        refreshTree(FIXED_WS);
      } catch (e) { console.error('workspace init failed', e); }
    })();
  }, [refreshTree]);

  /* file operations */
  const handleSelectFile = async (path: string) => {
    setActivePath(path);
    setIsMobileOpen(false);
    if (!openFiles.includes(path)) setOpenFiles(p => [...p, path]);
    if (fileContents[path] === undefined && workspaceId) {
      try {
        const res = await fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/files?path=${encodeURIComponent(path)}`);
        const d = await res.json();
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

  const handleCreateFile = async (parent: string, name: string) => {
    if (!workspaceId) return;
    const full = parent ? `${parent}/${name}` : name;
    await fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/files`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: full, content: '' })
    });
    setFileContents(p => ({ ...p, [full]: '' }));
    setActivePath(full);
    if (!openFiles.includes(full)) setOpenFiles(p => [...p, full]);
    refreshTree(workspaceId);
  };

  const handleCreateFolder = async (parent: string, name: string) => {
    if (!workspaceId) return;
    const full = parent ? `${parent}/${name}` : name;
    await fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/folders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: full })
    });
    refreshTree(workspaceId);
  };

  const handleDelete = async (path: string) => {
    if (!workspaceId) return;
    await fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/files`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path })
    });
    if (activePath === path || activePath.startsWith(path + '/')) setActivePath('');
    setOpenFiles(p => p.filter(f => f !== path && !f.startsWith(path + '/')));
    refreshTree(workspaceId);
  };

  const handleRename = async (oldPath: string, newPath: string) => {
    if (!workspaceId) return;
    await fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/rename`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath, newPath })
    });
    if (fileContents[oldPath] !== undefined) {
      setFileContents(p => { const n = { ...p }; n[newPath] = n[oldPath]; delete n[oldPath]; return n; });
      setOpenFiles(p => p.map(f => f === oldPath ? newPath : f.startsWith(oldPath + '/') ? f.replace(oldPath, newPath) : f));
      if (activePath === oldPath || activePath.startsWith(oldPath + '/')) setActivePath(activePath.replace(oldPath, newPath));
    }
    refreshTree(workspaceId);
  };

  const handleMove = async (src: string, dest: string) => {
    if (!workspaceId || src === dest || dest.startsWith(src + '/')) return;
    const name = src.split('/').pop() ?? '';
    const newPath = dest ? `${dest}/${name}` : name;
    await fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/rename`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath: src, newPath })
    });
    setFileContents(p => { const n = { ...p }; if (n[src] !== undefined) { n[newPath] = n[src]; delete n[src]; } return n; });
    setOpenFiles(p => p.map(f => f === src ? newPath : f.startsWith(src + '/') ? f.replace(src, newPath) : f));
    if (activePath === src || activePath.startsWith(src + '/')) setActivePath(activePath.replace(src, newPath));
    refreshTree(workspaceId);
  };

  const handleCodeChange = (val: string | undefined) => {
    if (activePath) setFileContents(p => ({ ...p, [activePath]: val ?? '' }));
  };

  const saveAll = async () => {
    if (!workspaceId) return;
    for (const [path, content] of Object.entries(fileContents)) {
      await fetch(`http://127.0.0.1:4000/api/workspaces/${workspaceId}/files`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: path, content: content ?? '' })
      }).catch(() => {});
    }
  };

  const detectLang = (f: string) => {
    if (f.endsWith('.py'))                           return 'python';
    if (f.endsWith('.js') || f.endsWith('.ts'))     return 'javascript';
    if (f.endsWith('.cpp') || f.endsWith('.c') || f.endsWith('.cc')) return 'cpp';
    if (f.endsWith('.go'))                           return 'go';
    if (f.endsWith('.rs'))                           return 'rust';
    if (f.endsWith('.rb'))                           return 'ruby';
    if (f.endsWith('.java'))                         return 'java';
    if (f.endsWith('.php'))                          return 'php';
    if (f.endsWith('.swift'))                        return 'swift';
    return 'python';
  };

  const handleRun = async () => {
    if (!workspaceId || !activePath) return;
    await saveAll();
    setSocketUrl(undefined);
    setIsTerminalOpen(true);
    setTimeout(() => {
      setSocketUrl(`ws://127.0.0.1:4000/terminal?workspaceId=${workspaceId}&language=${detectLang(activePath)}&filename=${encodeURIComponent(activePath)}&t=${Date.now()}`);
    }, 80);
  };

  const handleSubmit = async () => {
    if (!workspaceId || !activePath) return;
    setIsSubmitting(true);
    await saveAll();
    try {
      const res = await fetch('http://127.0.0.1:4000/api/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, language: detectLang(activePath), filename: activePath })
      });
      const data = await res.json();
      setGradingData(data);
      setSubmissionsHistory(p => [data, ...p]);
      setSidebarTab('submissions');
      setShowGrading(true);
    } catch {
      setGradingData({ score: 0, summary: 'Backend connection failed.', failedAreas: ['Connection Error'], improvementAreas: ['Start the backend'] });
      setShowGrading(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleSidebar = (tab: SidebarTab) => {
    if (isExplorerOpen && sidebarTab === tab) setIsExplorerOpen(false);
    else { setIsExplorerOpen(true); setSidebarTab(tab); }
  };

  const isPass = (gradingData?.score ?? 0) >= 50;
  const scoreColor = !gradingData ? '#6366f1' : gradingData.score >= 80 ? '#22c55e' : gradingData.score >= 50 ? '#eab308' : '#ef4444';

  /* ─────────────────── render ─────────────────── */
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: 'var(--bg-base)', overflow: 'hidden', fontFamily: "'Geist', sans-serif" }}>

      {/* ── MOBILE TOPBAR ── */}
      <div className="md:hidden" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '0 12px', height: 48, flexShrink: 0,
        borderBottom: '1px solid var(--border-subtle)',
        background: 'var(--bg-surface)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="btn-icon" onClick={() => setIsMobileOpen(!isMobileOpen)}>
            {isMobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>
            Antigravity
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn-ghost" onClick={handleRun} disabled={!activePath} style={{ height: 30, fontSize: 12 }}>
            <Play size={12} style={{ color: 'var(--green)' }} fill="currentColor" /> Run
          </button>
          <button className="btn-primary" onClick={handleSubmit} disabled={isSubmitting || !activePath} style={{ height: 30, fontSize: 12 }}>
            {isSubmitting ? '…' : 'Submit'}
          </button>
        </div>
      </div>

      {/* ── MAIN BODY (flex-row on desktop) ── */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>

        {/* ── ACTIVITY BAR (desktop) ── */}
        <div className="hidden md:flex" style={{
          width: 48, flexShrink: 0,
          background: 'var(--bg-base)',
          borderRight: '1px solid var(--border-subtle)',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '8px 0',
          gap: 4,
        }}>
          <ActivityIcon icon={Files}      label="Explorer"     active={isExplorerOpen && sidebarTab === 'explorer'}     onClick={() => toggleSidebar('explorer')} />
          <ActivityIcon icon={Search}     label="Search"       active={isExplorerOpen && sidebarTab === 'search'}       onClick={() => toggleSidebar('search')} />
          <ActivityIcon icon={ListChecks} label="Submissions"  active={isExplorerOpen && sidebarTab === 'submissions'}  onClick={() => toggleSidebar('submissions')} />
        </div>

        {/* ── SIDEBAR ── */}
        {(isExplorerOpen || isMobileOpen) && (
          <div style={{
            width: 240,
            flexShrink: 0,
            background: 'var(--bg-surface)',
            borderRight: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            ...(isMobileOpen ? { position: 'absolute', inset: '48px 0 0 0', zIndex: 100, width: '100%' } : {}),
          }}>

            {/* Sidebar header */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '0 12px', height: 36,
              borderBottom: '1px solid var(--border-subtle)',
              flexShrink: 0,
            }}>
              <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-muted)' }}>
                {(isMobileOpen || sidebarTab === 'explorer') ? 'Explorer' : sidebarTab === 'search' ? 'Search' : 'Submissions'}
              </span>
              {(sidebarTab === 'explorer' || isMobileOpen) && (
                <div style={{ display: 'flex', gap: 2 }}>
                  <button className="btn-icon" style={{ width: 24, height: 24 }}
                    onClick={() => setCreatingNode({ path: selectedPath, type: 'file' })} title="New File">
                    <FilePlus size={14} />
                  </button>
                  <button className="btn-icon" style={{ width: 24, height: 24 }}
                    onClick={() => setCreatingNode({ path: selectedPath, type: 'folder' })} title="New Folder">
                    <FolderPlus size={14} />
                  </button>
                </div>
              )}
            </div>

            {/* Sidebar content */}
            <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              {(sidebarTab === 'explorer' || isMobileOpen) && (
                <div style={{ flex: 1, overflowY: 'auto' }}>
                  <FileExplorer
                    tree={tree}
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
                  />
                </div>
              )}

              {sidebarTab === 'search' && !isMobileOpen && (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                  <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border-subtle)' }}>
                    <input
                      className="input-modern"
                      placeholder="Search files…"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                    />
                  </div>
                  <div style={{ flex: 1, overflowY: 'auto', padding: '8px 0' }}>
                    {searchResults.length > 0 ? searchResults.map(r => (
                      <div key={r.filepath} style={{ marginBottom: 12 }}>
                        <div
                          onClick={() => handleSelectFile(r.filepath)}
                          style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 12px', cursor: 'pointer', color: 'var(--text-secondary)', fontSize: 12 }}
                        >
                          {getFileIcon(r.filepath.split('/').pop() ?? '')}
                          <span style={{ fontWeight: 500, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.filepath}</span>
                        </div>
                        {r.matches?.map((m: any) => (
                          <div key={m.i} onClick={() => handleSelectFile(r.filepath)}
                            style={{ padding: '2px 12px 2px 28px', fontSize: 11, fontFamily: 'Geist Mono, monospace', color: 'var(--text-muted)', cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            <span style={{ color: 'var(--text-muted)', marginRight: 8 }}>{m.i + 1}</span>{m.line.trim()}
                          </div>
                        ))}
                      </div>
                    )) : (
                      <p style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, marginTop: 32 }}>
                        {searchQuery.length > 1 ? 'No results' : 'Type to search…'}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {sidebarTab === 'submissions' && !isMobileOpen && (
                <div style={{ flex: 1, overflowY: 'auto', padding: '8px 8px' }}>
                  {submissionsHistory.length > 0 ? submissionsHistory.map((sub, idx) => {
                    const pass = sub.score >= 50;
                    return (
                      <div key={sub.id ?? idx}
                        onClick={() => { setGradingData(sub); setShowGrading(true); }}
                        style={{
                          marginBottom: 6, padding: '10px 12px', borderRadius: 8,
                          border: '1px solid var(--border-subtle)',
                          background: 'var(--bg-elevated)', cursor: 'pointer',
                          transition: 'border-color 150ms',
                        }}
                        onMouseEnter={e => (e.currentTarget as HTMLElement).style.borderColor = 'var(--border-medium)'}
                        onMouseLeave={e => (e.currentTarget as HTMLElement).style.borderColor = 'var(--border-subtle)'}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                          <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>Attempt #{submissionsHistory.length - idx}</span>
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{new Date(sub.timestamp ?? Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 20, fontWeight: 700, color: pass ? 'var(--green)' : 'var(--red)', letterSpacing: '-0.04em' }}>{sub.score}</span>
                          <span style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{sub.summary}</span>
                        </div>
                      </div>
                    );
                  }) : (
                    <p style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, marginTop: 40, lineHeight: 1.6 }}>
                      No submissions yet.<br />Click Submit to get AI feedback.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── EDITOR + TERMINAL COLUMN ── */}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>

          {/* ── TAB BAR ── */}
          <div style={{
            height: 40, flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface)',
            padding: '0 8px 0 0',
          }}>
            {/* Tabs */}
            <div style={{ display: 'flex', alignItems: 'center', flex: 1, overflowX: 'auto', height: '100%' }} className="no-scrollbar">
              {openFiles.map(fp => {
                const fname = fp.split('/').pop() ?? '';
                const isActive = activePath === fp;
                return (
                  <div key={fp} onClick={() => handleSelectFile(fp)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 6,
                      padding: '0 10px 0 12px', height: '100%',
                      borderRight: '1px solid var(--border-subtle)',
                      background: isActive ? 'var(--bg-base)' : 'transparent',
                      cursor: 'pointer',
                      flexShrink: 0,
                      position: 'relative',
                      transition: 'background 100ms',
                    }}
                  >
                    {isActive && <span style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 1, background: 'var(--accent)' }} />}
                    {getFileIcon(fname)}
                    <span style={{ fontSize: 12, fontWeight: isActive ? 500 : 400, color: isActive ? 'var(--text-primary)' : 'var(--text-muted)', whiteSpace: 'nowrap', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {fname}
                    </span>
                    <button
                      onClick={e => handleCloseFile(e, fp)}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)', borderRadius: 3, flexShrink: 0, opacity: isActive ? 1 : 0.5 }}
                      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--bg-overlay)'; (e.currentTarget as HTMLElement).style.color = 'var(--text-primary)'; }}
                      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent'; (e.currentTarget as HTMLElement).style.color = 'var(--text-muted)'; }}
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Action buttons */}
            <div className="hidden md:flex" style={{ alignItems: 'center', gap: 6, flexShrink: 0, paddingLeft: 8 }}>
              <button
                onClick={() => setIsTerminalOpen(t => !t)}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  width: 28, height: 28, border: '1px solid',
                  borderColor: isTerminalOpen ? 'var(--border-medium)' : 'transparent',
                  background: isTerminalOpen ? 'var(--bg-selected)' : 'transparent',
                  borderRadius: 6, cursor: 'pointer',
                  color: isTerminalOpen ? 'var(--text-primary)' : 'var(--text-muted)',
                  transition: 'all 150ms',
                }}
                title="Toggle Terminal"
              >
                <SquareTerminal size={14} />
              </button>

              <button
                onClick={handleRun}
                disabled={!activePath}
                style={{
                  display: 'flex', alignItems: 'center', gap: 5,
                  height: 28, padding: '0 12px',
                  border: '1px solid var(--border-medium)',
                  background: 'var(--bg-elevated)',
                  borderRadius: 6, cursor: activePath ? 'pointer' : 'not-allowed',
                  fontSize: 12, fontWeight: 500, fontFamily: 'Geist, sans-serif',
                  color: activePath ? 'var(--text-primary)' : 'var(--text-muted)',
                  opacity: activePath ? 1 : 0.4,
                  transition: 'all 150ms',
                }}
                onMouseEnter={e => { if (activePath) { (e.currentTarget as HTMLElement).style.borderColor = '#22c55e44'; (e.currentTarget as HTMLElement).style.background = 'var(--bg-overlay)'; }}}
                onMouseLeave={e => { (e.currentTarget as HTMLElement).style.borderColor = 'var(--border-medium)'; (e.currentTarget as HTMLElement).style.background = 'var(--bg-elevated)'; }}
              >
                <Play size={12} style={{ color: 'var(--green)', flexShrink: 0 }} fill="currentColor" />
                Run
              </button>

              <button
                onClick={handleSubmit}
                disabled={isSubmitting || !activePath}
                className="btn-primary"
                style={{ opacity: (isSubmitting || !activePath) ? 0.4 : 1, cursor: (isSubmitting || !activePath) ? 'not-allowed' : 'pointer' }}
              >
                {isSubmitting ? 'Evaluating…' : 'Submit Code'}
              </button>
            </div>
          </div>

          {/* ── EDITOR ── */}
          <div style={{ flex: 1, overflow: 'hidden', background: 'var(--bg-base)' }}>
            {activePath ? (
              <CodeEditor
                code={fileContents[activePath] ?? ''}
                onChange={handleCodeChange}
                language={detectLang(activePath)}
                workspaceId={workspaceId}
                filename={activePath}
              />
            ) : (
              <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12 }}>
                <div style={{
                  width: 56, height: 56, borderRadius: 12,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-elevated)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <Code2 size={24} strokeWidth={1.5} style={{ color: 'var(--text-muted)' }} />
                </div>
                <div style={{ textAlign: 'center' }}>
                  <p style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}>No file open</p>
                  <p style={{ fontSize: 12, color: 'var(--text-muted)', maxWidth: 240, lineHeight: 1.6 }}>
                    Select a file from the explorer or create a new one to start coding.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* ── TERMINAL ── */}
          {isTerminalOpen && !showGrading && (
            <div style={{
              flexShrink: 0,
              height: 260,
              background: 'var(--bg-base)',
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
            }}>
              {/* Terminal header */}
              <div style={{
                height: 32, flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '0 12px',
                borderBottom: '1px solid var(--border-subtle)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Terminal size={12} style={{ color: 'var(--text-muted)' }} />
                  <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Terminal</span>
                  {activePath && (
                    <span style={{
                      fontSize: 10, padding: '1px 6px', borderRadius: 4,
                      background: 'var(--bg-overlay)', color: 'var(--text-muted)',
                      border: '1px solid var(--border-subtle)',
                      fontFamily: 'Geist Mono, monospace',
                    }}>{detectLang(activePath)}</span>
                  )}
                </div>
                <button className="btn-icon" style={{ width: 22, height: 22 }} onClick={() => setIsTerminalOpen(false)}>
                  <X size={12} />
                </button>
              </div>
              <div style={{ flex: 1, overflow: 'hidden' }}>
                <TerminalWindow socketUrl={socketUrl} />
              </div>
            </div>
          )}

          {/* ── GRADING OVERLAY ── */}
          {showGrading && gradingData && (
            <div className="fade-in" style={{
              position: 'absolute', inset: 0, zIndex: 50,
              background: 'var(--bg-base)',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
            }}>
              {/* Grading header */}
              <div style={{
                height: 56, flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '0 24px',
                borderBottom: '1px solid var(--border-subtle)',
                background: 'var(--bg-surface)',
              }}>
                <button
                  onClick={() => setShowGrading(false)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--text-secondary)', background: 'none', border: 'none', cursor: 'pointer', padding: '4px 8px', borderRadius: 6, transition: 'all 150ms' }}
                  onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--bg-overlay)'; (e.currentTarget as HTMLElement).style.color = 'var(--text-primary)'; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'none'; (e.currentTarget as HTMLElement).style.color = 'var(--text-secondary)'; }}
                >
                  <ArrowLeft size={14} /> Back to Editor
                </button>
                <span style={{ fontSize: 14, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--text-primary)' }}>Assessment Results</span>
                <div style={{ width: 100 }} />
              </div>

              {/* Grading body */}
              <div style={{ flex: 1, padding: 32, maxWidth: 900, width: '100%', margin: '0 auto' }}>
                {/* Score card */}
                <div style={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center',
                  padding: '40px 24px', marginBottom: 24,
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 16, background: 'var(--bg-surface)',
                  gap: 16,
                }}>
                  {/* SVG ring */}
                  <div style={{ position: 'relative', width: 160, height: 160 }}>
                    <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
                      <circle cx="50" cy="50" r="44" fill="none" stroke="var(--bg-overlay)" strokeWidth="7" />
                      <circle
                        cx="50" cy="50" r="44" fill="none"
                        stroke={scoreColor}
                        strokeWidth="7"
                        strokeDasharray={`${(gradingData.score / 100) * 276.5} 276.5`}
                        strokeLinecap="round"
                        style={{ transition: 'stroke-dasharray 1s cubic-bezier(0.4,0,0.2,1)' }}
                      />
                    </svg>
                    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
                      <span style={{ fontSize: 42, fontWeight: 700, letterSpacing: '-0.06em', color: scoreColor }}>{gradingData.score}</span>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>/ 100</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {isPass
                      ? <><CheckCircle2 size={18} style={{ color: 'var(--green)' }} /><span style={{ fontSize: 16, fontWeight: 600, color: 'var(--green)' }}>Passed</span></>
                      : <><XCircle size={18} style={{ color: 'var(--red)' }} /><span style={{ fontSize: 16, fontWeight: 600, color: 'var(--red)' }}>Did Not Pass</span></>
                    }
                  </div>

                  {!isPass && (
                    <button className="btn-primary" onClick={() => setShowGrading(false)} style={{ marginTop: 8 }}>
                      ↩ Retry Challenge
                    </button>
                  )}
                </div>

                {/* Summary */}
                <div style={{ padding: 20, marginBottom: 16, border: '1px solid var(--border-subtle)', borderRadius: 12, background: 'var(--bg-surface)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
                    <Bot size={14} style={{ color: 'var(--text-muted)' }} />
                    <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-muted)' }}>AI Summary</span>
                  </div>
                  <p style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--text-secondary)' }}>{gradingData.summary}</p>
                </div>

                {/* Failures + Improvements */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                  <div style={{ padding: 20, border: '1px solid rgba(239,68,68,0.2)', borderRadius: 12, background: 'var(--bg-surface)' }}>
                    <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--red)', marginBottom: 12 }}>Areas That Failed</div>
                    <ul style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {gradingData.failedAreas?.length ? gradingData.failedAreas.map((item: string, i: number) => (
                        <li key={i} style={{ display: 'flex', gap: 8, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                          <XCircle size={14} style={{ color: 'var(--red)', flexShrink: 0, marginTop: 1 }} />
                          {item}
                        </li>
                      )) : <li style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>No critical failures.</li>}
                    </ul>
                  </div>

                  <div style={{ padding: 20, border: '1px solid rgba(99,102,241,0.2)', borderRadius: 12, background: 'var(--bg-surface)' }}>
                    <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent)', marginBottom: 12 }}>How to Improve</div>
                    <ul style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {gradingData.improvementAreas?.length ? gradingData.improvementAreas.map((item: string, i: number) => (
                        <li key={i} style={{ display: 'flex', gap: 8, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                          <Sparkles size={14} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 1 }} />
                          {item}
                        </li>
                      )) : <li style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>No major optimisations needed.</li>}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
