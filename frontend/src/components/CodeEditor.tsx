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
        { token: 'comment', foreground: '94a3b8', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'ffffff', fontStyle: 'bold' },
        { token: 'string', foreground: 'd4d4d8' },
        { token: 'number', foreground: 'f4f4f5' },
        { token: 'regexp', foreground: 'd4d4d8' },
        { token: 'type', foreground: 'ffffff', fontStyle: 'bold' },
        { token: 'class', foreground: 'ffffff', fontStyle: 'bold' },
        { token: 'function', foreground: 'ffffff' },
        { token: 'variable', foreground: 'f4f4f5' },
        { token: 'operator', foreground: 'd4d4d8' },
      ],
      colors: {
        'editor.background': '#000000', // True black to match MentrastChat sanctum
        'editor.foreground': '#ffffff', // Brilliant white for base text
        'editorCursor.foreground': '#ffffff',
        'editor.lineHighlightBackground': '#18181b',
        'editorLineNumber.foreground': '#52525b',
        'editorLineNumber.activeForeground': '#ffffff',
        'editor.selectionBackground': 'rgba(255, 255, 255, 0.15)',
        'editor.inactiveSelectionBackground': 'rgba(255, 255, 255, 0.05)',
        'editorWidget.background': '#09090b',
        'editorWidget.border': 'rgba(255, 255, 255, 0.1)',
        'editorSuggestWidget.selectedBackground': 'rgba(255, 255, 255, 0.15)',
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
        }}
      />
    </div>
  );
}
