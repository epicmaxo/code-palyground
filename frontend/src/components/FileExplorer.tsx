import React, { useState } from 'react';
import {
  ChevronRight, Trash2, Edit2,
  File as FileIcon, Terminal, Braces,
  FolderOpen, Folder, Code2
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
}

/* ══════════════════════════════════════════════════════
   ICON SYSTEM — Muted devicon-inspired, tightly sized
   Each icon: 15×15, consistent visual weight
   ══════════════════════════════════════════════════════ */

const ICON_SIZE = 17;

const FolderSvg = ({ isOpen }: { isOpen: boolean }) => (
  isOpen
    ? <FolderOpen size={ICON_SIZE} strokeWidth={1.5} className="shrink-0 text-[#8b949e]" />
    : <Folder size={ICON_SIZE} strokeWidth={1.5} className="shrink-0 text-[#6e7681]" />
);

const ReactSvg = () => (
  <svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 100 100" fill="none" className="shrink-0">
    <ellipse cx="50" cy="50" rx="14" ry="38" transform="rotate(30 50 50)" stroke="#5ccfe6" strokeWidth="4.5" strokeOpacity="0.6" />
    <ellipse cx="50" cy="50" rx="14" ry="38" transform="rotate(90 50 50)" stroke="#5ccfe6" strokeWidth="4.5" strokeOpacity="0.6" />
    <ellipse cx="50" cy="50" rx="14" ry="38" transform="rotate(150 50 50)" stroke="#5ccfe6" strokeWidth="4.5" strokeOpacity="0.6" />
    <circle cx="50" cy="50" r="5.5" fill="#5ccfe6" fillOpacity="0.7" />
  </svg>
);

const TsSvg = () => (
  <svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24" className="shrink-0">
    <rect x="1.5" y="1.5" width="21" height="21" rx="3" fill="#3178c6" fillOpacity="0.5" />
    <text x="12" y="16.5" textAnchor="middle" fill="white" fillOpacity="0.85" fontSize="10" fontWeight="800" fontFamily="Inter,system-ui,sans-serif">TS</text>
  </svg>
);

const JsSvg = () => (
  <svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24" className="shrink-0">
    <rect x="1.5" y="1.5" width="21" height="21" rx="3" fill="#f0db4f" fillOpacity="0.35" />
    <text x="12" y="16.5" textAnchor="middle" fill="white" fillOpacity="0.8" fontSize="10" fontWeight="800" fontFamily="Inter,system-ui,sans-serif">JS</text>
  </svg>
);

const PySvg = () => (
  <svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24" className="shrink-0">
    <rect x="1.5" y="1.5" width="21" height="21" rx="3" fill="#3572A5" fillOpacity="0.45" />
    <text x="12" y="16.5" textAnchor="middle" fill="white" fillOpacity="0.85" fontSize="9" fontWeight="800" fontFamily="Inter,system-ui,sans-serif">PY</text>
  </svg>
);

const HtmlSvg = () => (
  <svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24" className="shrink-0">
    <rect x="1.5" y="1.5" width="21" height="21" rx="3" fill="#e44d26" fillOpacity="0.35" />
    <text x="12" y="16" textAnchor="middle" fill="white" fillOpacity="0.8" fontSize="8" fontWeight="800" fontFamily="Inter,system-ui,sans-serif">{"<>"}</text>
  </svg>
);

const CssSvg = () => (
  <svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24" className="shrink-0">
    <rect x="1.5" y="1.5" width="21" height="21" rx="3" fill="#264de4" fillOpacity="0.35" />
    <text x="12" y="16" textAnchor="middle" fill="white" fillOpacity="0.8" fontSize="8" fontWeight="700" fontFamily="Inter,system-ui,sans-serif">{"#"}</text>
  </svg>
);

const MdSvg = () => (
  <svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24" fill="none" className="shrink-0">
    <rect x="2" y="3" width="20" height="18" rx="2.5" stroke="#8b949e" strokeWidth="1" strokeOpacity="0.5" fill="white" fillOpacity="0.03" />
    <path d="M6 15V9l3 4 3-4v6M16 12h2m-1-1v4" stroke="#8b949e" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" strokeOpacity="0.6" />
  </svg>
);

const JsonSvg = () => (
  <Braces size={ICON_SIZE} strokeWidth={1.4} className="text-[#6e7681] shrink-0" />
);

const ShellSvg = () => (
  <Terminal size={ICON_SIZE} strokeWidth={1.4} className="text-[#6e7681] shrink-0" />
);

const GenericFileSvg = () => (
  <FileIcon size={ICON_SIZE} strokeWidth={1.4} className="text-[#484f58] shrink-0" />
);

export const getFileIcon = (filename: string) => {
  const ext = filename.split('.').pop()?.toLowerCase();

  if (ext === 'tsx' || ext === 'jsx') return <ReactSvg />;
  if (ext === 'ts') return <TsSvg />;
  if (ext === 'js' || ext === 'cjs' || ext === 'mjs') return <JsSvg />;
  if (ext === 'py' || ext === 'pyw') return <PySvg />;
  if (ext === 'html' || ext === 'htm') return <HtmlSvg />;
  if (ext === 'css' || ext === 'scss' || ext === 'sass' || ext === 'less') return <CssSvg />;
  if (ext === 'md' || ext === 'markdown') return <MdSvg />;
  if (ext === 'json') return <JsonSvg />;
  if (ext === 'sh' || ext === 'bash' || ext === 'zsh') return <ShellSvg />;
  return <GenericFileSvg />;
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
      {type === 'folder' ? <FolderSvg isOpen={false} /> : <GenericFileSvg />}
      <input
        autoFocus
        className="bg-white/[0.04] border border-white/10 focus:border-[#5865f2]/50
                   rounded px-2 outline-none text-sm text-white/90
                   placeholder-white/20 flex-1 min-w-0 h-6
                   font-[Inter,system-ui,sans-serif] transition-colors"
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
   TREE NODE — Recursive, pill-style rows with guides
   ══════════════════════════════════════════════════════ */
const TreeNode = ({
  node, level, props
}: {
  node: FileNode; level: number; props: FileExplorerProps;
}) => {
  const [isOpen, setIsOpen] = useState(true);
  const [isHovered, setIsHovered] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(node.name);
  const [isDragOver, setIsDragOver] = useState(false);

  const isActive = props.activePath === node.path;
  const isSelectedCtx = props.selectedPath === node.path;
  const isFolder = node.type === 'folder';

  React.useEffect(() => {
    if (props.creatingNode && props.creatingNode.path.startsWith(node.path + '/') && isFolder) {
      setIsOpen(true);
    }
  }, [props.creatingNode, node.path, isFolder]);

  const handleRenameSubmit = (e: React.KeyboardEvent | React.FocusEvent) => {
    if ('key' in e && e.key !== 'Enter' && e.key !== 'Escape') return;
    setIsRenaming(false);
    if (('key' in e && e.key === 'Escape') || !renameValue.trim() || renameValue === node.name) {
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
          h-[34px] cursor-pointer select-none
          rounded-md mx-1 mb-[1px]
          transition-all duration-75 ease-out
          ${isActive
            ? 'bg-white/[0.08] text-[#e6edf3]'
            : isDragOver
              ? 'bg-[#5865f2]/[0.08] ring-1 ring-[#5865f2]/30 text-[#e6edf3]'
              : isSelectedCtx && !isActive
                ? 'bg-white/[0.04] text-[#8b949e]'
                : 'text-[#8b949e]'
          }
          ${!isActive && !isDragOver ? 'hover:bg-white/[0.05] hover:text-[#c9d1d9]' : ''}
        `}
        style={{ paddingLeft: `${level * 18 + 10}px`, paddingRight: '8px' }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={handleNodeClick}
      >
        {/* Indent guide lines */}
        <IndentGuides level={level} />

        {/* Active accent */}
        {isActive && (
          <span className="absolute left-0 top-[7px] bottom-[7px] w-[2px] rounded-full bg-[#5865f2]" />
        )}

        {/* Left: chevron + icon + label */}
        <div className="flex items-center gap-2 min-w-0 overflow-hidden flex-1">
          {/* Chevron */}
          {isFolder ? (
            <ChevronRight
              size={13}
              strokeWidth={2}
              className={`shrink-0 transition-transform duration-150 ease-out
                ${isOpen ? 'rotate-90 text-[#8b949e]' : 'text-[#484f58]'}`}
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
              className="bg-white/[0.04] border border-white/15 focus:border-[#5865f2]/50
                         rounded px-2 outline-none text-sm text-white/90 flex-1
                         min-w-0 h-6 font-[Inter,system-ui,sans-serif] transition-colors"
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
            className="flex items-center gap-px opacity-0 group-hover:opacity-100
                       transition-opacity duration-75"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              title="Rename"
              className="w-6 h-6 flex items-center justify-center rounded-[4px]
                         text-[#484f58] hover:text-[#c9d1d9] hover:bg-white/[0.08] transition-colors"
              onClick={() => setIsRenaming(true)}
            >
              <Edit2 size={12} strokeWidth={1.5} />
            </button>
            <button
              title="Delete"
              className="w-6 h-6 flex items-center justify-center rounded-[4px]
                         text-[#484f58] hover:text-[#f85149] hover:bg-[#f85149]/10 transition-colors"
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
            <div className="w-10 h-10 rounded-lg bg-white/[0.04] border border-white/[0.06]
                            flex items-center justify-center">
              <Code2 size={18} strokeWidth={1.2} className="text-[#484f58]" />
            </div>
            <div>
              <p className="text-[13px] text-[#484f58] font-medium">No files yet</p>
              <p className="text-[11px] text-[#30363d] mt-1">Create a file to get started</p>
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
