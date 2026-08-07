import React, { useState } from 'react';
import {
  ChevronRight, Trash2, Edit2,
  File as FileIcon, Terminal,
  FolderOpen, Folder, Code2,
  FilePlus, FolderPlus, FileCode, FileJson, FileText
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
}

const isValidNodeName = (value: string) => /^[^\\/:*?"<>|]+$/.test(value) && value.trim().length > 0;

/* ══════════════════════════════════════════════════════
   ICON SYSTEM — Capsule-pill language badges & standard folders
   ══════════════════════════════════════════════════════ */

const FolderSvg = ({ isOpen }: { isOpen: boolean }) => (
  isOpen
    ? <FolderOpen size={14} strokeWidth={1.5} className="shrink-0 text-zinc-400" />
    : <Folder size={14} strokeWidth={1.5} className="shrink-0 text-zinc-500" />
);

export const getFileIcon = (filename: string) => {
  const ext = filename.split('.').pop()?.toLowerCase() || '';

  if (['py'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-sky-400" />;
  }
  if (['js', 'jsx'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-amber-400" />;
  }
  if (['ts', 'tsx'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-blue-400" />;
  }
  if (['html'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-orange-500" />;
  }
  if (['css'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-indigo-400" />;
  }
  if (['rs'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-orange-600" />;
  }
  if (['go'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-cyan-400" />;
  }
  if (['cpp', 'cc', 'c', 'h'].includes(ext)) {
    return <FileCode size={14} className="shrink-0 text-blue-500" />;
  }
  if (['json', 'yaml', 'yml', 'toml'].includes(ext)) {
    return <FileJson size={14} className="shrink-0 text-emerald-400" />;
  }
  if (['sh', 'bash', 'ps1', 'bat'].includes(ext)) {
    return <Terminal size={14} className="shrink-0 text-green-400" />;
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
          style={{ left: `${i * 18 + 18}px` }}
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
  const submitted = React.useRef(false);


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
      className="relative flex items-center gap-2.5 h-[34px] mx-1"
      style={{ paddingLeft: `${level * 18 + 22}px`, paddingRight: '12px' }}
    >
      <IndentGuides level={level} />
      {type === 'folder' ? <FolderSvg isOpen={false} /> : <FileIcon size={14} className="text-zinc-500 shrink-0" />}
      <input
        autoFocus
        className="bg-[#111827] border border-white/[0.08] focus:border-sky-400/80 focus:shadow-[0_0_0_1px_rgba(56,189,248,0.2)]
                   rounded-md px-2.5 outline-none text-sm text-zinc-100
                   placeholder:text-zinc-500 flex-1 min-w-0 h-7
                   font-[Inter,system-ui,sans-serif] transition-all"
        value={val}
        placeholder={`New ${type}…`}
        onChange={(e) => setVal(e.target.value)}
        onBlur={handleSubmit}
        onKeyDown={handleKeyDown}
      />
      {val.trim() && !isValidNodeName(val.trim()) && (
        <span className="absolute -bottom-4 left-[22px] text-[10px] text-red-300">Use a valid file or folder name.</span>
      )}
    </div>
  );
};

/* ══════════════════════════════════════════════════════
   TREE NODE — Recursive, pill-style rows with guides
   ══════════════════════════════════════════════════════ */
const TreeNode = ({
  node, level, props
}: {
  node: FileNode; level: number; props: FileExplorerProps;
}) => {
  const [isOpen, setIsOpen] = useState(true);

  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(node.name);
  const [isDragOver, setIsDragOver] = useState(false);

  const isActive = props.activePath === node.path;
  const isSelectedCtx = props.selectedPath === node.path;
  const isFolder = node.type === 'folder';

  React.useEffect(() => {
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
        className={`
          relative flex items-center justify-between group
          h-9 cursor-pointer select-none
          rounded-lg mx-2 mb-1
          transition-all duration-150 ease-out
          ${isActive
            ? 'bg-sky-500/10 text-sky-100 border border-sky-500/20 shadow-[0_10px_30px_rgba(14,165,233,0.08)]'
            : isDragOver
              ? 'bg-sky-500/16 ring-1 ring-sky-400/80 text-white'
              : isSelectedCtx && !isActive
                ? 'bg-white/[0.03] text-zinc-200'
                : 'text-zinc-400'
          }
          ${!isActive && !isDragOver ? 'hover:bg-white/[0.04] hover:text-white' : ''}
        `}
        style={{ paddingLeft: `${level * 18 + 10}px`, paddingRight: '8px' }}
        onClick={handleNodeClick}
      >
        {/* Indent guide lines */}
        <IndentGuides level={level} />

        {isActive && (
          <span className="absolute left-0 top-[7px] bottom-[7px] w-[2px] rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
        )}

        {/* Left: chevron + icon + label */}
        <div className="flex items-center gap-2 min-w-0 overflow-hidden flex-1">
          {/* Chevron */}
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

          {/* Icon */}
          {isFolder ? <FolderSvg isOpen={isOpen} /> : getFileIcon(node.name)}

          {/* Name */}
          {isRenaming ? (
              <input
              autoFocus
              className="bg-[#111827] border border-white/[0.08] focus:border-sky-400/80 focus:shadow-[0_0_0_1px_rgba(56,189,248,0.2)]
                         rounded-md px-2.5 outline-none text-sm text-zinc-100 flex-1
                         min-w-0 h-7 font-[Inter,system-ui,sans-serif] transition-all"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={handleRenameSubmit}
              onKeyDown={handleRenameSubmit}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className={`truncate text-sm leading-none
              ${isActive ? 'font-medium' : 'font-normal'}
            `}>
              {node.name}
            </span>
          )}
        </div>

        {/* Right: hover actions */}
        {!isRenaming && (
          <div
            className="flex items-center gap-1 opacity-0 group-hover:opacity-100
                       transition-opacity duration-100"
            onClick={(e) => e.stopPropagation()}
          >
            {isFolder && (
              <>
                <button
                  title="New File"
                  className="w-6 h-6 flex items-center justify-center rounded-md
                             text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors"
                  onClick={() => props.setCreatingNode({ path: node.path, type: 'file' })}
                >
                  <FilePlus size={12} strokeWidth={1.5} />
                </button>
                <button
                  title="New Folder"
                  className="w-6 h-6 flex items-center justify-center rounded-md
                             text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors"
                  onClick={() => props.setCreatingNode({ path: node.path, type: 'folder' })}
                >
                  <FolderPlus size={12} strokeWidth={1.5} />
                </button>
              </>
            )}
            <button
              title="Rename"
              className="w-6 h-6 flex items-center justify-center rounded-md
                         text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors"
              onClick={() => setIsRenaming(true)}
            >
              <Edit2 size={12} strokeWidth={1.5} />
            </button>
            <button
              title="Delete"
              className="w-6 h-6 flex items-center justify-center rounded-md
                         text-zinc-500 hover:text-red-300 hover:bg-red-500/10 transition-colors"
              onClick={() => {
                if (confirm(`Delete "${node.name}"?`)) props.onDelete(node.path);
              }}
            >
              <Trash2 size={12} strokeWidth={1.5} />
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
            <TreeNode key={child.path || i} node={child} level={level + 1} props={props} />
          ))}
        </div>
      )}
    </div>
  );
};

/* ══════════════════════════════════════════════════════
   FILE EXPLORER — Root container
   ══════════════════════════════════════════════════════ */
export default function FileExplorer(props: FileExplorerProps) {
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
      className="flex flex-col h-full overflow-hidden select-none
                 font-[Inter,system-ui,sans-serif]"
      onDragOver={handleRootDragOver}
      onDrop={handleRootDrop}
      onClick={() => props.setSelectedPath('')}
    >
      <div className="flex-1 overflow-y-auto py-1">
        {props.errorMessage && (
          <div className="mx-2 mb-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
            {props.errorMessage}
          </div>
        )}
        <div className="mx-2 mb-3 rounded-2xl border border-white/[0.06] bg-white/[0.025] p-2 shadow-[0_10px_30px_rgba(0,0,0,0.12)]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">Create</p>
              <p className="mt-1 text-[11px] text-zinc-400">Start with a clean file or folder.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCreateFromRoot('file');
                }}
                className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/[0.08] bg-[#111827] px-3 text-xs font-medium text-zinc-100 transition-all hover:border-sky-400/40 hover:bg-[#162033] hover:text-white active:scale-[0.98]"
              >
                <FilePlus size={14} className="text-sky-400" />
                New File
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCreateFromRoot('folder');
                }}
                className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/[0.08] bg-[#111827] px-3 text-xs font-medium text-zinc-100 transition-all hover:border-emerald-400/40 hover:bg-[#152226] hover:text-white active:scale-[0.98]"
              >
                <FolderPlus size={14} className="text-emerald-400" />
                New Folder
              </button>
            </div>
          </div>
        </div>
        {/* Root create input */}
        {props.creatingNode?.path === '' && (
          <CreateInput
            level={0}
            type={props.creatingNode.type}
            onSubmit={handleCreateRoot}
            onCancel={() => props.setCreatingNode(null)}
          />
        )}

        {props.tree.length === 0 && !props.creatingNode ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white/[0.03] border border-white/[0.06]
                            flex items-center justify-center">
              <Code2 size={18} strokeWidth={1.2} className="text-zinc-500" />
            </div>
            <div>
              <p className="text-[13px] text-zinc-300 font-medium">No files yet</p>
              <p className="text-[11px] text-zinc-500 mt-1">Create a file or folder to start building.</p>
            </div>
          </div>
        ) : (
          props.tree.map((node, i) => (
            <TreeNode key={node.path || i} node={node} level={0} props={props} />
          ))
        )}
      </div>
    </div>
  );
}
