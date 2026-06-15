import React, { useState } from 'react';
import { 
  Folder, FileCode, ChevronRight, Plus, Trash2, Edit2, 
  File as FileIcon, FileJson, FileText, Terminal, Code2, 
  Paintbrush, Globe, Braces, Coffee, FileArchive 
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

// Comprehensive VS Code-style Icon Engine
export const getFileIcon = (filename: string) => {
  const ext = filename.split('.').pop()?.toLowerCase();
  
  switch (ext) {
    case 'js': case 'cjs': case 'mjs':
      return <div className="w-4 h-4 bg-[#f7df1e] rounded flex items-center justify-center text-black font-bold text-[8px] shadow-sm">JS</div>;
    case 'jsx': case 'tsx': case 'react':
      return <div className="w-4 h-4 bg-[#61dafb] rounded flex items-center justify-center text-black font-bold text-[8px] shadow-sm">Re</div>;
    case 'ts':
      return <div className="w-4 h-4 bg-[#3178c6] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">TS</div>;
    case 'py': case 'pyw': case 'pyc':
      return <div className="w-4 h-4 bg-[#3776ab] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">PY</div>;
    case 'html': case 'htm':
      return <div className="w-4 h-4 bg-[#e34f26] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">{'</>'}</div>;
    case 'css': case 'scss': case 'sass': case 'less':
      return <div className="w-4 h-4 bg-[#1572b6] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">#</div>;
    case 'xml':
      return <div className="w-4 h-4 bg-[#ff6600] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">XML</div>;
    case 'json':
      return <Braces size={14} className="text-[#cbcb41] min-w-[14px]" />;
    case 'md': case 'markdown':
      return <FileText size={14} className="text-[#083fa1] min-w-[14px]" />;
    case 'svg':
      return <div className="w-4 h-4 bg-[#ffb13b] rounded flex items-center justify-center text-black font-bold text-[8px] shadow-sm">SVG</div>;
    case 'cpp': case 'cc': case 'cxx':
      return <div className="w-4 h-4 bg-[#00599c] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">C++</div>;
    case 'c':
      return <div className="w-4 h-4 bg-[#a8b9cc] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">C</div>;
    case 'java':
      return <div className="w-4 h-4 bg-[#b07219] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">J</div>;
    case 'go':
      return <div className="w-4 h-4 bg-[#00add8] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">GO</div>;
    case 'rs':
      return <div className="w-4 h-4 bg-[#dea584] rounded flex items-center justify-center text-black font-bold text-[8px] shadow-sm">RS</div>;
    case 'php':
      return <div className="w-4 h-4 bg-[#4f5d95] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">PHP</div>;
    case 'rb':
      return <div className="w-4 h-4 bg-[#701516] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">RB</div>;
    case 'sh': case 'bash': case 'zsh':
      return <Terminal size={14} className="text-[#4ebd5c] min-w-[14px]" />;
    case 'yml': case 'yaml':
      return <div className="w-4 h-4 bg-[#cb171e] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">YML</div>;
    case 'sql':
      return <div className="w-4 h-4 bg-[#e38c00] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">SQL</div>;
    case 'env':
      return <div className="w-4 h-4 bg-[#2c3e50] rounded flex items-center justify-center text-[#f1c40f] font-bold text-[8px] shadow-sm">.E</div>;
    case 'gitignore':
      return <div className="w-4 h-4 bg-[#f14e32] rounded flex items-center justify-center text-white font-bold text-[8px] shadow-sm">git</div>;
    default:
      return <FileIcon size={14} className="text-white/60 min-w-[14px]" />;
  }
};

const CreateInput = ({ level, type, onSubmit, onCancel }: { level: number, type: 'file' | 'folder', onSubmit: (val: string) => void, onCancel: () => void }) => {
  const [val, setVal] = useState('');
  const submitted = React.useRef(false);

  const handleSubmit = () => {
    if (submitted.current) return;
    submitted.current = true;
    if (val.trim()) onSubmit(val.trim());
    else onCancel();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSubmit();
    } else if (e.key === 'Escape') {
      submitted.current = true;
      onCancel();
    }
  };

  return (
    <div className="flex items-center gap-2 py-2 bg-[#111] border-l border-white/[0.08]" style={{ paddingLeft: `${level * 12 + 22}px`, paddingRight: '12px' }}>
      {type === 'folder' ? <Folder size={14} className="text-white/40 min-w-[14px]" /> : <FileIcon size={14} className="text-white/40 min-w-[14px]" />}
      <input 
        autoFocus
        className="input-modern flex-1 min-w-0 text-xs py-1 px-2"
        value={val}
        placeholder={`New ${type} name...`}
        onChange={(e) => setVal(e.target.value)}
        onBlur={handleSubmit}
        onKeyDown={handleKeyDown}
      />
    </div>
  );
};

const TreeNode = ({ node, level, props }: { node: FileNode; level: number; props: FileExplorerProps }) => {
  const [isOpen, setIsOpen] = useState(true);
  const [isHovered, setIsHovered] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(node.name);
  const [isDragOver, setIsDragOver] = useState(false);

  const isActive = props.activePath === node.path;
  const isSelectedContext = props.selectedPath === node.path || props.selectedPath.startsWith(node.path + '/');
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
    if (isFolder) {
      setIsOpen(!isOpen);
    } else {
      props.onSelect(node.path);
    }
  };

  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation();
    e.dataTransfer.setData('text/plain', node.path);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isFolder) {
      setIsDragOver(true);
      e.dataTransfer.dropEffect = 'move';
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.stopPropagation();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (!isFolder) return;
    
    const sourcePath = e.dataTransfer.getData('text/plain');
    if (sourcePath && sourcePath !== node.path) {
      props.onMove(sourcePath, node.path);
    }
  };

  return (
    <div>
      <div 
        draggable={!isRenaming}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex items-center justify-between group cursor-pointer text-sm transition-colors duration-100 
          ${isActive ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}
          ${isDragOver ? 'bg-[var(--accent-dim)] ring-1 ring-[var(--accent)]' : isActive ? 'bg-[var(--bg-selected)]' : 'hover:bg-[var(--bg-overlay)]'}
        `}
        style={{ paddingTop: 3, paddingBottom: 3, paddingLeft: `${level * 12 + 8}px`, paddingRight: 8 }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={handleNodeClick}
      >
        <div className="flex items-center gap-2 min-w-0 overflow-hidden flex-1">
          {isFolder ? (
            <ChevronRight size={14} className={`min-w-[14px] transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`} />
          ) : (
            <span className="min-w-[14px] inline-block"></span>
          )}
          {isFolder ? <Folder size={14} className={`min-w-[14px] ${isOpen ? 'text-white/80' : 'text-white/60'}`} /> : getFileIcon(node.name)}
          
          {isRenaming ? (
            <input 
              autoFocus
              className="input-modern flex-1 min-w-0 text-xs py-0.5 px-1.5"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={handleRenameSubmit}
              onKeyDown={handleRenameSubmit}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className="truncate tracking-wide">{node.name}</span>
          )}
        </div>

        {/* Hover Actions */}
        {!isRenaming && (
          <div className="flex items-center gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity duration-150" onClick={e => e.stopPropagation()}>
            <button title="Rename" className="btn-ghost p-1 hover:text-white" onClick={() => setIsRenaming(true)}>
              <Edit2 size={14} />
            </button>
            <button title="Delete" className="btn-ghost p-1 hover:text-white" onClick={() => {
              if (confirm(`Are you sure you want to delete ${node.name}?`)) props.onDelete(node.path);
            }}>
              <Trash2 size={14} />
            </button>
          </div>
        )}
      </div>
      
      {/* Target for CreateInput if this exact node (FILE) is targeted */}
      {props.creatingNode?.path === node.path && !isFolder && (
        <CreateInput 
          level={level} 
          type={props.creatingNode.type} 
          onSubmit={handleCreateChild} 
          onCancel={() => props.setCreatingNode(null)} 
        />
      )}
      
      {isFolder && isOpen && (
        <div className="overflow-hidden">
          {props.creatingNode?.path === node.path && (
            <CreateInput level={level + 1} type={props.creatingNode.type} onSubmit={handleCreateChild} onCancel={() => props.setCreatingNode(null)} />
          )}
          
          {node.children?.map((child, i) => (
            <TreeNode key={i} node={child} level={level + 1} props={props} />
          ))}
        </div>
      )}
    </div>
  );
};

export default function FileExplorer(props: FileExplorerProps) {
  const handleCreateRoot = (val: string) => {
    if (props.creatingNode?.type === 'file') props.onCreateFile('', val);
    else if (props.creatingNode?.type === 'folder') props.onCreateFolder('', val);
    props.setCreatingNode(null);
  };

  const handleRootDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleRootDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const sourcePath = e.dataTransfer.getData('text/plain');
    if (sourcePath) {
      props.onMove(sourcePath, '');
    }
  };

  return (
    <div 
      className="flex flex-col h-full overflow-hidden select-none"
      onDragOver={handleRootDragOver}
      onDrop={handleRootDrop}
      onClick={() => props.setSelectedPath('')} // Clicking empty space deselects
    >
      <div className="flex-1 overflow-y-auto pb-4">
        {props.creatingNode?.path === '' && (
          <CreateInput level={0} type={props.creatingNode.type} onSubmit={handleCreateRoot} onCancel={() => props.setCreatingNode(null)} />
        )}
        
        {props.tree.length === 0 && !props.creatingNode ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center opacity-50">
            <p className="text-xs">Drag and drop files here to start.</p>
          </div>
        ) : (
          props.tree.map((node, i) => (
            <TreeNode key={i} node={node} level={0} props={props} />
          ))
        )}
      </div>
    </div>
  );
}
