import React, { useRef, useEffect, useCallback, useState, useImperativeHandle, forwardRef } from 'react';
import Editor, { useMonaco } from '@monaco-editor/react';
import { API_BASE } from '@/lib/config';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface CodeEditorRefHandle {
  undo: () => void;
  redo: () => void;
  cut: () => void;
  copy: () => void;
  paste: () => void;
  selectAll: () => void;
  find: () => void;
  replace: () => void;
  goToLine: (line: number) => void;
  toggleWordWrap: () => boolean;
  toggleMinimap: () => boolean;
  toggleLineNumbers: () => boolean;
  toggleRenderWhitespace: () => boolean;
  zoomIn: () => number;
  zoomOut: () => number;
  resetZoom: () => number;
  formatDocument: () => void;
  expandSelection: () => void;
  shrinkSelection: () => void;
  selectLine: () => void;
  addCursorAbove: () => void;
  addCursorBelow: () => void;
  focus: () => void;
}

interface CodeEditorProps {
  code: string;
  onChange: (value: string | undefined) => void;
  language?: string;
  workspaceId?: string | null;
  filename?: string;
  onCursorChange?: (info: { line: number; column: number }) => void;
}

const MONACO_LANG_MAP: Record<string, string> = {
  python:     'python',
  javascript: 'javascript',
  typescript: 'typescript',
  cpp:        'cpp',
  c:          'c',
  go:         'go',
  rust:       'rust',
  ruby:       'ruby',
  java:       'java',
  kotlin:     'kotlin',
  scala:      'scala',
  php:        'php',
  swift:      'swift',
  csharp:     'csharp',
  r:          'r',
  perl:       'perl',
  lua:        'lua',
  bash:       'shell',
  sh:         'shell',
  html:       'html',
  css:        'css',
  json:       'json',
  markdown:   'markdown',
  md:         'markdown',
  xml:        'xml',
  sql:        'sql',
  yaml:       'yaml',
  yml:        'yaml',
};

const CodeEditor = forwardRef<CodeEditorRefHandle, CodeEditorProps>(function CodeEditor(
  {
    code,
    onChange,
    language = 'python',
    workspaceId,
    filename,
    onCursorChange,
  },
  ref
) {
  const monaco         = useMonaco();
  const editorRef      = useRef<any>(null);
  const debounceRef    = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isEditorLoaded, setIsEditorLoaded] = useState(false);
  const [fontSize, setFontSize] = useState(14);
  const [wordWrap, setWordWrap] = useState<'on' | 'off'>('on');
  const [minimapEnabled, setMinimapEnabled] = useState(false);
  const [lineNumbersEnabled, setLineNumbersEnabled] = useState(true);
  const [renderWhitespace, setRenderWhitespace] = useState<'none' | 'selection' | 'all'>('selection');

  const monacoLang = MONACO_LANG_MAP[language.toLowerCase()] || language;

  const defineCodePlayTheme = useCallback((monacoInstance: any) => {
    monacoInstance.editor.defineTheme('codeplay-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '64748b', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'c084fc', fontStyle: 'bold' },
        { token: 'string', foreground: '86efac' },
        { token: 'number', foreground: 'f97316' },
        { token: 'regexp', foreground: '38bdf8' },
        { token: 'type', foreground: '38bdf8', fontStyle: 'bold' },
        { token: 'class', foreground: '38bdf8', fontStyle: 'bold' },
        { token: 'function', foreground: '60a5fa' },
        { token: 'variable', foreground: 'e2e8f0' },
        { token: 'operator', foreground: 'cbd5e1' },
        { token: 'tag', foreground: 'f43f5e', fontStyle: 'bold' },
        { token: 'tag.html', foreground: 'f43f5e', fontStyle: 'bold' },
        { token: 'attribute.name', foreground: 'fbbf24' },
        { token: 'attribute.name.html', foreground: 'fbbf24' },
        { token: 'attribute.value', foreground: '86efac' },
        { token: 'attribute.value.html', foreground: '86efac' },
        { token: 'delimiter', foreground: '94a3b8' },
        { token: 'delimiter.html', foreground: '94a3b8' },
      ],
      colors: {
        'editor.background': '#090d16',
        'editor.foreground': '#f8fafc',
        'editorCursor.foreground': '#38bdf8',
        'editor.lineHighlightBackground': 'rgba(255, 255, 255, 0.035)',
        'editorLineNumber.foreground': '#64748b',
        'editorLineNumber.activeForeground': '#38bdf8',
        'editor.selectionBackground': 'rgba(56, 189, 248, 0.22)',
        'editor.inactiveSelectionBackground': 'rgba(56, 189, 248, 0.12)',
        'editorWidget.background': '#0f172a',
        'editorWidget.border': 'rgba(255, 255, 255, 0.08)',
        'editorSuggestWidget.selectedBackground': 'rgba(30, 41, 59, 1)',
        'editor.findMatchBackground': 'rgba(245, 158, 11, 0.22)',
        'editor.findMatchHighlightBackground': 'rgba(245, 158, 11, 0.12)',
        'editorHoverWidget.background': '#0f172a',
        'editorHoverWidget.border': 'rgba(255, 255, 255, 0.08)',
        'editorMarkerNavigation.background': '#0f172a',
        'editorError.foreground': '#ef4444',
        'editorError.border': 'transparent',
        'editorError.background': 'transparent',
        'editorWarning.foreground': '#f59e0b',
        'editorWarning.border': 'transparent',
        'editorWarning.background': 'transparent',
        'editorInfo.foreground': '#38bdf8',
        'editorInfo.border': 'transparent',
        'editorInfo.background': 'transparent',
      }
    });
  }, []);

  const handleBeforeMount = (monacoInstance: any) => {
    defineCodePlayTheme(monacoInstance);
    monacoInstance.editor.setTheme('codeplay-dark');
  };

  const handleMount = (editor: any, monacoInstance: any) => {
    editorRef.current = editor;
    setIsEditorLoaded(true);
    if (monacoInstance) {
      defineCodePlayTheme(monacoInstance);
      monacoInstance.editor.setTheme('codeplay-dark');
    }
    editor.focus();

    editor.onDidChangeCursorPosition((e: any) => {
      if (onCursorChange && e?.position) {
        onCursorChange({
          line: e.position.lineNumber || 1,
          column: e.position.column || 1,
        });
      }
    });
  };

  useImperativeHandle(ref, () => ({
    undo: () => {
      editorRef.current?.trigger('menu', 'undo', null);
      editorRef.current?.focus();
    },
    redo: () => {
      editorRef.current?.trigger('menu', 'redo', null);
      editorRef.current?.focus();
    },
    cut: () => {
      document.execCommand('cut');
      editorRef.current?.focus();
    },
    copy: () => {
      document.execCommand('copy');
      editorRef.current?.focus();
    },
    paste: () => {
      document.execCommand('paste');
      editorRef.current?.focus();
    },
    selectAll: () => {
      editorRef.current?.trigger('menu', 'editor.action.selectAll', null);
      editorRef.current?.focus();
    },
    find: () => {
      editorRef.current?.trigger('menu', 'actions.find', null);
      editorRef.current?.focus();
    },
    replace: () => {
      editorRef.current?.trigger('menu', 'editor.action.startFindReplaceAction', null);
      editorRef.current?.focus();
    },
    goToLine: (line: number) => {
      if (!editorRef.current) return;
      const model = editorRef.current.getModel();
      const lineCount = model ? model.getLineCount() : line;
      const targetLine = Math.max(1, Math.min(line, lineCount));
      editorRef.current.setPosition({ lineNumber: targetLine, column: 1 });
      editorRef.current.revealLineInCenter(targetLine);
      editorRef.current.focus();
    },
    toggleWordWrap: () => {
      const next = wordWrap === 'on' ? 'off' : 'on';
      setWordWrap(next);
      editorRef.current?.updateOptions({ wordWrap: next });
      return next === 'on';
    },
    toggleMinimap: () => {
      const next = !minimapEnabled;
      setMinimapEnabled(next);
      editorRef.current?.updateOptions({ minimap: { enabled: next } });
      return next;
    },
    toggleLineNumbers: () => {
      const next = !lineNumbersEnabled;
      setLineNumbersEnabled(next);
      editorRef.current?.updateOptions({ lineNumbers: next ? 'on' : 'off' });
      return next;
    },
    toggleRenderWhitespace: () => {
      const next = renderWhitespace === 'none' ? 'all' : 'none';
      setRenderWhitespace(next);
      editorRef.current?.updateOptions({ renderWhitespace: next });
      return next === 'all';
    },
    zoomIn: () => {
      const next = Math.min(32, fontSize + 2);
      setFontSize(next);
      editorRef.current?.updateOptions({ fontSize: next });
      return next;
    },
    zoomOut: () => {
      const next = Math.max(9, fontSize - 2);
      setFontSize(next);
      editorRef.current?.updateOptions({ fontSize: next });
      return next;
    },
    resetZoom: () => {
      setFontSize(14);
      editorRef.current?.updateOptions({ fontSize: 14 });
      return 14;
    },
    formatDocument: () => {
      editorRef.current?.trigger('menu', 'editor.action.formatDocument', null);
      editorRef.current?.focus();
    },
    expandSelection: () => {
      editorRef.current?.trigger('menu', 'editor.action.smartSelect.expand', null);
      editorRef.current?.focus();
    },
    shrinkSelection: () => {
      editorRef.current?.trigger('menu', 'editor.action.smartSelect.shrink', null);
      editorRef.current?.focus();
    },
    selectLine: () => {
      editorRef.current?.trigger('menu', 'expandLineSelection', null);
      editorRef.current?.focus();
    },
    addCursorAbove: () => {
      editorRef.current?.trigger('menu', 'editor.action.insertCursorAbove', null);
      editorRef.current?.focus();
    },
    addCursorBelow: () => {
      editorRef.current?.trigger('menu', 'editor.action.insertCursorBelow', null);
      editorRef.current?.focus();
    },
    focus: () => {
      editorRef.current?.focus();
    },
  }));

  // ── Backend syntax validation (debounced) ─────────────────────────────────
  const validate = useCallback(async () => {
    if (!monaco || !editorRef.current || !workspaceId || !filename) return;

    try {
      const res = await fetch(`${API_BASE}/api/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, language, filename }),
      });

      if (!res.ok) return;
      const data = await res.json();
      const model = editorRef.current.getModel();
      if (!model) return;

      if (Array.isArray(data.errors) && data.errors.length > 0) {
        const markers = data.errors.map((err: any) => {
          const lineNum = err.line || 1;
          const colNum  = err.column || 1;
          const tokenLen = err.length || 6;
          return {
            startLineNumber: lineNum,
            startColumn:     colNum,
            endLineNumber:   lineNum,
            endColumn:       colNum + tokenLen,
            message:         err.message || 'Syntax error',
            severity:        monaco.MarkerSeverity.Error,
          };
        });
        monaco.editor.setModelMarkers(model, 'backend-linter', markers);
      } else {
        monaco.editor.setModelMarkers(model, 'backend-linter', []);
      }
    } catch {
      // Best-effort validation
    }
  }, [monaco, workspaceId, filename, language]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(validate, 700);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [code, validate]);

  useEffect(() => {
    if (!monaco) return;
    defineCodePlayTheme(monaco);
    monaco.editor.setTheme('codeplay-dark');
  }, [monaco, defineCodePlayTheme]);

  const lines = code.split('\n');

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#090d16]">
      {/* ── Fallback IDE Canvas ── */}
      {!isEditorLoaded && (
        <div className="absolute inset-0 z-10 flex flex-row bg-[#090d16] text-[#ffffff] font-mono text-[14px] leading-[24px]">
          <div className="w-12 flex-shrink-0 select-none bg-[#070a10] border-r border-white/[0.04] py-4 text-right pr-3 text-[#64748b]">
            {lines.map((_, i) => (
              <div key={i} className="h-[24px]">{i + 1}</div>
            ))}
          </div>
          <div className="flex-1 relative py-4 px-4 overflow-auto bg-[#090d16]">
            <textarea
              value={code}
              onChange={e => onChange(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              data-gramm="false"
              className="code-fallback-input w-full h-full bg-transparent text-[#ffffff] focus:outline-none focus:ring-0 border-none p-0 m-0"
              style={{
                lineHeight: '24px',
                fontSize: `${fontSize}px`,
                color: '#ffffff',
                caretColor: '#38bdf8',
                backgroundColor: 'transparent',
                outline: 'none',
                border: 'none',
                boxShadow: 'none',
                WebkitTextFillColor: '#ffffff',
              }}
            />
          </div>
        </div>
      )}

      {/* ── Monaco Editor Container ── */}
      <Editor
        height="100%"
        language={monacoLang}
        theme="codeplay-dark"
        value={code}
        onChange={onChange}
        beforeMount={handleBeforeMount}
        onMount={handleMount}
        options={{
          minimap:                    { enabled: minimapEnabled },
          fontSize:                   fontSize,
          lineHeight:                 24,
          padding:                    { top: 16, bottom: 16 },
          fontFamily:                 '"JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, monospace',
          fontLigatures:              true,
          cursorBlinking:             'smooth',
          cursorSmoothCaretAnimation: 'on',
          smoothScrolling:            true,
          bracketPairColorization:    { enabled: true },
          formatOnPaste:              true,
          tabSize:                    4,
          insertSpaces:               true,
          renderWhitespace:           renderWhitespace,
          scrollBeyondLastLine:       false,
          overviewRulerLanes:         0,
          hideCursorInOverviewRuler:  true,
          renderLineHighlight:        'line',
          suggest:                    { showKeywords: true },
          cursorWidth:                2,
          wordWrap:                   wordWrap,
          automaticLayout:            true,
          glyphMargin:                false,
          lineNumbers:                lineNumbersEnabled ? 'on' : 'off',
          scrollbar:                  { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
        }}
      />
    </div>
  );
});

export default CodeEditor;
