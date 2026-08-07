import React, { useRef, useEffect, useCallback } from 'react';
import Editor, { useMonaco } from '@monaco-editor/react';
import { API_BASE } from '@/lib/config';

/* eslint-disable @typescript-eslint/no-explicit-any */

interface CodeEditorProps {
  code: string;
  onChange: (value: string | undefined) => void;
  language?: string;
  workspaceId?: string | null;
  filename?: string;
}

// Monaco uses different language IDs than our backend keys.
// Map backend language key → Monaco language ID.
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
  haskell:    'haskell',
  elixir:     'elixir',
  dart:       'dart',
  julia:      'julia',
  clojure:    'clojure',
  nim:        'nim',
  fortran:    'fortran',
};

export default function CodeEditor({
  code,
  onChange,
  language = 'python',
  workspaceId,
  filename,
}: CodeEditorProps) {
  const monaco         = useMonaco();
  const editorRef      = useRef<any>(null);
  const debounceRef    = useRef<ReturnType<typeof setTimeout> | null>(null);

  const monacoLang = MONACO_LANG_MAP[language] || language;

  const handleMount = (editor: any) => {
    editorRef.current = editor;
    editor.focus();
  };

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
        const markers = data.errors.map((err: any) => ({
          startLineNumber: err.line   || 1,
          startColumn:     err.column || 1,
          endLineNumber:   err.line   || 1,
          endColumn:       999,
          message:         err.message || 'Syntax error',
          severity:        monaco.MarkerSeverity.Error,
        }));
        monaco.editor.setModelMarkers(model, 'backend-linter', markers);
      } else {
        // Clear markers when code is clean
        monaco.editor.setModelMarkers(model, 'backend-linter', []);
      }
    } catch {
      // Validation is best-effort — don't surface errors to user
    }
  }, [monaco, workspaceId, filename, language]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(validate, 700);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [code, validate]);

  useEffect(() => {
    if (!monaco) return;
    monaco.editor.defineTheme('custom-dark-ide', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '6b7280', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'c084fc', fontStyle: 'bold' },
        { token: 'string', foreground: '86efac' },
        { token: 'number', foreground: 'fbbf24' },
        { token: 'regexp', foreground: '67e8f9' },
        { token: 'type', foreground: '93c5fd', fontStyle: 'bold' },
        { token: 'class', foreground: '93c5fd', fontStyle: 'bold' },
        { token: 'function', foreground: 'f8fafc' },
        { token: 'variable', foreground: 'e5e7eb' },
        { token: 'operator', foreground: 'cbd5e1' },
      ],
      colors: {
        'editor.background': '#0b0f14',
        'editor.foreground': '#e5e7eb',
        'editorCursor.foreground': '#f8fafc',
        'editor.lineHighlightBackground': '#111827',
        'editorLineNumber.foreground': '#6b7280',
        'editorLineNumber.activeForeground': '#f8fafc',
        'editor.selectionBackground': 'rgba(56, 189, 248, 0.22)',
        'editor.inactiveSelectionBackground': 'rgba(56, 189, 248, 0.12)',
        'editorWidget.background': '#111827',
        'editorWidget.border': 'rgba(148, 163, 184, 0.2)',
        'editorSuggestWidget.selectedBackground': 'rgba(30, 41, 59, 1)',
        'editor.findMatchBackground': 'rgba(245, 158, 11, 0.22)',
        'editor.findMatchHighlightBackground': 'rgba(245, 158, 11, 0.12)',
        'editorHoverWidget.background': '#111827',
        'editorHoverWidget.border': 'rgba(148, 163, 184, 0.2)',
        'editorMarkerNavigation.background': '#111827',
      }
    });
  }, [monaco]);

  return (
    <div className="w-full h-full overflow-hidden">
      <Editor
        height="100%"
        language={monacoLang}
        theme="custom-dark-ide"
        value={code}
        onChange={onChange}
        onMount={handleMount}
        options={{
          minimap:                    { enabled: false },
          fontSize:                   13,
          lineHeight:                 22,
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
          renderWhitespace:           'selection',
          scrollBeyondLastLine:       false,
          overviewRulerLanes:         0,
          hideCursorInOverviewRuler:  true,
          renderLineHighlight:        'all',
          suggest:                    { showKeywords: true },
          cursorWidth:                2,
          wordWrap:                   'on',
          automaticLayout:            true,
          glyphMargin:                false,
          scrollbar:                  { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
        }}
      />
    </div>
  );
}
