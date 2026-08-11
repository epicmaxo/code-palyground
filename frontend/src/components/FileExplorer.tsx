import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronRight, Trash2, Edit2,
  File as FileIcon, Terminal,
  FolderOpen, Folder, Code2,
  FilePlus, FolderPlus, FileCode, FileJson, FileText,
  Copy, ExternalLink
} from 'lucide-react';

export type FileNode = {
  type: 'file' | 'folder';
  name: string;
  path: string;
  children?: FileNode[];
};

export interface FileExplorerProps {
  tree: FileNode[];
  activePath: string;
  selectedPath: string;
  setSelectedPath: (path: string) => void;
  creatingNode: { path: string; type: 'file' | 'folder' } | null;
  setCreatingNode: (node: { path: string; type: 'file' | 'folder' } | null) => void;
  onSelect: (path: string) => void;
  onCreateFile: (parentPath: string, name: string) => void;
  onCreateFolder: (parentPath: string, name: string) => void;
  onRename: (oldPath: string, newPath: string) => void;
  onDelete: (path: string) => void;
  onMove: (sourcePath: string, destPath: string) => void;
  errorMessage?: string | null;
  onCreateFromRoot: (type: 'file' | 'folder') => void;
  requiredFiles?: string[];
}

interface ContextMenuState {
  x: number;
  y: number;
  node: FileNode | null;
}

const isValidNodeName = (value: string) => /^[^\\/:*?"<>|]+$/.test(value) && value.trim().length > 0;

/* ══════════════════════════════════════════════════════
   ICON SYSTEM — Language icons & standard folders
   ══════════════════════════════════════════════════════ */

const FolderSvg = ({ isOpen }: { isOpen: boolean }) => (
  isOpen
    ? <FolderOpen size={14} strokeWidth={1.5} className="shrink-0 text-[#38bdf8]" />
    : <Folder size={14} strokeWidth={1.5} className="shrink-0 text-zinc-400" />
);

export const getFileIcon = (filename: string) => {
  const ext = filename.split('.').pop()?.toLowerCase() || '';

  if (['py'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-sky-400" />;
  }
  if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-amber-400" />;
  }
  if (['ts', 'tsx'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-blue-400" />;
  }
  if (['html', 'htm'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-orange-500" />;
  }
  if (['css', 'scss', 'less', 'postcss'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-indigo-400" />;
  }
  if (['rs'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-orange-600" />;
  }
  if (['go'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-cyan-400" />;
  }
  if (['cpp', 'cc', 'cxx', 'c', 'h', 'hpp'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-blue-500" />;
  }
  if (['json', 'yaml', 'yml', 'toml'].includes(ext)) {
    return <FileJson size={14} className="shrink-0 text-emerald-400" />;
  }
  if (['sh', 'bash', 'zsh', 'ps1', 'bat'].includes(ext)) {
    return <Terminal size={14} className="shrink-0 text-green-400" />;
  }
  if (['md', 'markdown'].includes(ext)) {
    return <FileText size={14} className="shrink-0 text-purple-400" />;
  }
  return <FileText size={14} className="shrink-0 text-zinc-400" />;
};

/* ══════════════════════════════════════════════════════
   INDENT GUIDES — VS Code-style vertical nesting lines
   ══════════════════════════════════════════════════════ */
const IndentGuides = ({ level }: { level: number }) => {
  if (level === 0) return null;
  return (
    <div className="absolute top-0 bottom-0 left-0 pointer-events-none" aria-hidden>
      {Array.from({ length: level }).map((_, i) => (
        <div
          key={i}
          className="absolute top-0 bottom-0 w-px bg-white/[0.06]"
          style={{ left: `${i * 16 + 16}px` }}
        />
      ))}
    </div>
  );
};

/* ══════════════════════════════════════════════════════
   CREATE INPUT — inline new file / folder
   ══════════════════════════════════════════════════════ */
const CreateInput = ({
  level, type, onSubmit, onCancel
}: {
  level: number; type: 'file' | 'folder';
  onSubmit: (val: string) => void; onCancel: () => void;
}) => {
  const [val, setVal] = useState('');
  const submitted = useRef(false);

  const handleSubmit = () => {
    if (submitted.current) return;
    if (val.trim() && !isValidNodeName(val.trim())) return;
    submitted.current = true;
    if (val.trim()) onSubmit(val.trim());
    else onCancel();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSubmit();
    else if (e.key === 'Escape') { submitted.current = true; onCancel(); }
  };

  return (
    <div
      className="relative flex items-center gap-2 h-[30px] mx-1"
      style={{ paddingLeft: `${level * 16 + 18}px`, paddingRight: '12px' }}
    >
      <IndentGuides level={level} />
      {type === 'folder' ? <FolderSvg isOpen={false} /> : <FileIcon size={14} className="text-zinc-500 shrink-0" />}
      <input
        autoFocus
        className="bg-[#111827] border border-sky-400/80 focus:ring-1 focus:ring-sky-400
                   rounded px-2 outline-none text-xs text-zinc-100
                   placeholder:text-zinc-500 flex-1 min-w-0 h-6
                   font-sans transition-all"
        value={val}
        placeholder={`New ${type}…`}
        onChange={(e) => setVal(e.target.value)}
        onBlur={handleSubmit}
        onKeyDown={handleKeyDown}
      />
    </div>
  );
};

/* ══════════════════════════════════════════════════════
   TREE NODE — Recursive, pill-style rows with context menu
   ══════════════════════════════════════════════════════ */
const TreeNode = ({
  node, level, props, onContextMenu
}: {
  node: FileNode; level: number; props: FileExplorerProps;
  onContextMenu: (e: React.MouseEvent, node: FileNode) => void;
}) => {
  const [isOpen, setIsOpen] = useState(true);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(node.name);
  const [isDragOver, setIsDragOver] = useState(false);

  const isActive = props.activePath === node.path;
  const isSelectedCtx = props.selectedPath === node.path;
  const isFolder = node.type === 'folder';
  const isRequiredFile = props.requiredFiles?.includes(node.name) || props.requiredFiles?.includes(node.path);

  useEffect(() => {
    if (props.creatingNode && props.creatingNode.path.startsWith(node.path + '/') && isFolder) {
      setTimeout(() => setIsOpen(true), 0);
    }
  }, [props.creatingNode, node.path, isFolder]);

  const handleRenameSubmit = (e: React.KeyboardEvent | React.FocusEvent) => {
    if ('key' in e && e.key !== 'Enter' && e.key !== 'Escape') return;
    setIsRenaming(false);
    if (('key' in e && e.key === 'Escape') || !renameValue.trim() || renameValue === node.name) {
      setRenameValue(node.name);
      return;
    }
    if (!isValidNodeName(renameValue.trim())) {
      setRenameValue(node.name);
      return;
    }
    const newPath = node.path.substring(0, node.path.lastIndexOf('/') + 1) + renameValue.trim();
    props.onRename(node.path, newPath);
  };

  const handleCreateChild = (val: string) => {
    const parent = isFolder ? node.path : (node.path.substring(0, node.path.lastIndexOf('/')) || '');
    if (props.creatingNode?.type === 'file') props.onCreateFile(parent, val);
    else props.onCreateFolder(parent, val);
    props.setCreatingNode(null);
  };

  const handleNodeClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    props.setSelectedPath(node.path);
    if (isFolder) setIsOpen(!isOpen);
    else props.onSelect(node.path);
  };

  const handleRightClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    props.setSelectedPath(node.path);
    onContextMenu(e, node);
  };

  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation();
    e.dataTransfer.setData('text/plain', node.path);
    e.dataTransfer.effectAllowed = 'move';
  };
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (isFolder) { setIsDragOver(true); e.dataTransfer.dropEffect = 'move'; }
  };
  const handleDragLeave = (e: React.DragEvent) => {
    e.stopPropagation(); setIsDragOver(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setIsDragOver(false);
    if (!isFolder) return;
    const src = e.dataTransfer.getData('text/plain');
    if (src && src !== node.path) props.onMove(src, node.path);
  };

  return (
    <div>
      {/* ── ROW ── */}
      <div
        draggable={!isRenaming}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onContextMenu={handleRightClick}
        className={`
          relative flex items-center justify-between group
          h-6.5 cursor-pointer select-none
          px-2 py-0.5
          transition-colors duration-100 ease-out
          ${isActive
            ? 'bg-sky-500/20 text-white font-medium'
            : isDragOver
              ? 'bg-sky-500/25 ring-1 ring-sky-400 text-white'
              : isSelectedCtx && !isActive
                ? 'bg-white/[0.04] text-zinc-200'
                : 'text-zinc-400'
          }
          ${!isActive && !isDragOver ? 'hover:bg-white/[0.04] hover:text-zinc-200' : ''}
        `}
        style={{ paddingLeft: `${level * 16 + 8}px`, paddingRight: '8px' }}
        onClick={handleNodeClick}
      >
        <IndentGuides level={level} />

        {/* Left: chevron + icon + label */}
        <div className="flex items-center gap-2 min-w-0 overflow-hidden flex-1">
          {isFolder ? (
            <ChevronRight
              size={13}
              strokeWidth={2}
              className={`shrink-0 transition-transform duration-150 ease-out
                ${isOpen ? 'rotate-90 text-zinc-400' : 'text-zinc-600'}`}
            />
          ) : (
            <span className="w-3 shrink-0" />
          )}

          {isFolder ? <FolderSvg isOpen={isOpen} /> : getFileIcon(node.name)}

          {isRenaming ? (
            <input
              autoFocus
              className="bg-[#111827] border border-sky-400/80 focus:ring-1 focus:ring-sky-400
                         rounded px-1.5 outline-none text-xs text-zinc-100 flex-1
                         min-w-0 h-5 font-sans transition-all"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={handleRenameSubmit}
              onKeyDown={handleRenameSubmit}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className={`truncate text-xs leading-none select-none
                ${isActive ? 'text-white font-medium' : 'text-zinc-300 font-normal'}
              `}>
                {node.name}
              </span>
              {isRequiredFile && !isFolder && (
                <span className="text-[9px] rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 px-1 py-0.2 font-mono">
                  req
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: hover action quick buttons */}
        {!isRenaming && (
          <div
            className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-100"
            onClick={(e) => e.stopPropagation()}
          >
            {isFolder && (
              <>
                <button
                  title="New File"
                  className="w-5 h-5 flex items-center justify-center rounded text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors"
                  onClick={() => props.setCreatingNode({ path: node.path, type: 'file' })}
                >
                  <FilePlus size={12} />
                </button>
                <button
                  title="New Folder"
                  className="w-5 h-5 flex items-center justify-center rounded text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors"
                  onClick={() => props.setCreatingNode({ path: node.path, type: 'folder' })}
                >
                  <FolderPlus size={12} />
                </button>
              </>
            )}
            <button
              title="Rename"
              className="w-5 h-5 flex items-center justify-center rounded text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors"
              onClick={() => setIsRenaming(true)}
            >
              <Edit2 size={12} />
            </button>
            <button
              title="Delete"
              className="w-5 h-5 flex items-center justify-center rounded text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
              onClick={() => {
                if (confirm(`Delete "${node.name}"?`)) props.onDelete(node.path);
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>

      {/* Sibling create input */}
      {props.creatingNode?.path === node.path && !isFolder && (
        <CreateInput
          level={level}
          type={props.creatingNode.type}
          onSubmit={handleCreateChild}
          onCancel={() => props.setCreatingNode(null)}
        />
      )}

      {/* ── CHILDREN ── */}
      {isFolder && isOpen && (
        <div>
          {props.creatingNode?.path === node.path && (
            <CreateInput
              level={level + 1}
              type={props.creatingNode.type}
              onSubmit={handleCreateChild}
              onCancel={() => props.setCreatingNode(null)}
            />
          )}
          {node.children?.map((child, i) => (
            <TreeNode key={child.path || i} node={child} level={level + 1} props={props} onContextMenu={onContextMenu} />
          ))}
        </div>
      )}
    </div>
  );
};

/* ══════════════════════════════════════════════════════
   FILE EXPLORER — Root container with Context Menu
   ══════════════════════════════════════════════════════ */
export default function FileExplorer(props: FileExplorerProps) {
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    const handleGlobalClick = () => setContextMenu(null);
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  const handleContextMenu = (e: React.MouseEvent, node: FileNode | null) => {
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      node,
    });
  };

  const handleCreateRoot = (val: string) => {
    if (props.creatingNode?.type === 'file') props.onCreateFile('', val);
    else if (props.creatingNode?.type === 'folder') props.onCreateFolder('', val);
    props.setCreatingNode(null);
  };

  const handleRootDragOver = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleRootDrop = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    const src = e.dataTransfer.getData('text/plain');
    if (src) props.onMove(src, '');
  };

  return (
    <div
      className="flex flex-col h-full overflow-hidden select-none font-sans relative"
      onDragOver={handleRootDragOver}
      onDrop={handleRootDrop}
      onClick={() => props.setSelectedPath('')}
      onContextMenu={(e) => {
        e.preventDefault();
        handleContextMenu(e, null);
      }}
    >
      <div className="flex-1 overflow-y-auto py-1">
        {props.errorMessage && (
          <div className="mx-2 mb-2 rounded border border-red-500/20 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
            {props.errorMessage}
          </div>
        )}

        {props.creatingNode?.path === '' && (
          <CreateInput
            level={0}
            type={props.creatingNode.type}
            onSubmit={handleCreateRoot}
            onCancel={() => props.setCreatingNode(null)}
          />
        )}

        {props.tree.length === 0 && !props.creatingNode ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-center">
              <Code2 size={18} className="text-zinc-500" />
            </div>
            <div>
              <p className="text-xs text-zinc-300 font-medium">No files in workspace</p>
              <p className="text-[11px] text-zinc-500 mt-1">Create a file or folder to start building.</p>
            </div>
          </div>
        ) : (
          props.tree.map((node, i) => (
            <TreeNode key={node.path || i} node={node} level={0} props={props} onContextMenu={handleContextMenu} />
          ))
        )}
      </div>

      {/* ── IDE RIGHT-CLICK CONTEXT MENU ── */}
      {contextMenu && (
        <div
          className="fixed z-50 min-w-[160px] bg-[#0f172a] border border-white/10 rounded-lg shadow-2xl py-1 text-xs text-zinc-200 backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100 font-mono"
          style={{ top: `${contextMenu.y}px`, left: `${contextMenu.x}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.node?.type === 'file' && (
            <>
              <button
                onClick={() => {
                  props.onSelect(contextMenu.node!.path);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-sky-500/20 hover:text-white transition-colors text-left"
              >
                <ExternalLink size={12} className="text-sky-400" /> Open File
              </button>
              <div className="h-px bg-white/[0.08] my-1" />
            </>
          )}

          {(!contextMenu.node || contextMenu.node.type === 'folder') && (
            <>
              <button
                onClick={() => {
                  props.setCreatingNode({ path: contextMenu.node?.path || '', type: 'file' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-sky-500/20 hover:text-white transition-colors text-left"
              >
                <FilePlus size={12} className="text-emerald-400" /> New File
              </button>
              <button
                onClick={() => {
                  props.setCreatingNode({ path: contextMenu.node?.path || '', type: 'folder' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-sky-500/20 hover:text-white transition-colors text-left"
              >
                <FolderPlus size={12} className="text-amber-400" /> New Folder
              </button>
              <div className="h-px bg-white/[0.08] my-1" />
            </>
          )}

          {contextMenu.node && (
            <>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(contextMenu.node!.path);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-sky-500/20 hover:text-white transition-colors text-left"
              >
                <Copy size={12} className="text-zinc-400" /> Copy Path
              </button>
              <button
                onClick={() => {
                  const newName = prompt('Rename item:', contextMenu.node!.name);
                  if (newName && newName.trim() && newName.trim() !== contextMenu.node!.name) {
                    const newPath = contextMenu.node!.path.substring(0, contextMenu.node!.path.lastIndexOf('/') + 1) + newName.trim();
                    props.onRename(contextMenu.node!.path, newPath);
                  }
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-sky-500/20 hover:text-white transition-colors text-left"
              >
                <Edit2 size={12} className="text-zinc-400" /> Rename
              </button>
              <button
                onClick={() => {
                  if (confirm(`Delete "${contextMenu.node!.name}"?`)) {
                    props.onDelete(contextMenu.node!.path);
                  }
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-500/20 hover:text-red-300 transition-colors text-left text-red-400"
              >
                <Trash2 size={12} /> Delete
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
