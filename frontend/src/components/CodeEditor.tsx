import React, { useRef, useEffect, useState, useCallback } from 'react';
import Editor, { useMonaco } from '@monaco-editor/react';

interface CodeEditorProps {
  code: string;
  onChange: (value: string | undefined) => void;
  language?: string;
  workspaceId?: string | null;
  filename?: string;
}

export default function CodeEditor({ code, onChange, language = 'python', workspaceId, filename }: CodeEditorProps) {
  const monaco = useMonaco();
  const editorRef = useRef<any>(null);
  const debounceTimer = useRef<NodeJS.Timeout | null>(null);

  const handleEditorDidMount = (editor: any, monacoInstance: any) => {
    editorRef.current = editor;
  };

  const validateCode = useCallback(async () => {
    if (!monaco || !editorRef.current || !workspaceId || !filename) return;

    // Only validate Python, JS, and C++ through our backend. Monaco natively handles JS/TS but we can layer our own checks.
    if (language !== 'python' && language !== 'cpp' && language !== 'javascript') return;

    try {
      const res = await fetch('http://127.0.0.1:4000/api/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, language, filename })
      });
      
      const data = await res.json();
      const model = editorRef.current.getModel();
      
      if (!model) return;

      if (data.errors && Array.isArray(data.errors)) {
        const markers = data.errors.map((err: any) => ({
          startLineNumber: err.line || 1,
          startColumn: err.column || 1,
          endLineNumber: err.line || 1,
          endColumn: 100, // Approximate end column to draw a visible squiggle
          message: err.message,
          severity: monaco.MarkerSeverity.Error,
        }));
        
        monaco.editor.setModelMarkers(model, 'backend-validator', markers);
      } else {
        monaco.editor.setModelMarkers(model, 'backend-validator', []);
      }
    } catch (err) {
      console.error('Validation failed:', err);
    }
  }, [monaco, workspaceId, filename, language]);

  useEffect(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    
    // Quick debounce to avoid spamming the backend
    debounceTimer.current = setTimeout(() => {
      validateCode();
    }, 600);

    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [code, validateCode]);

  return (
    <div className="w-full h-full overflow-hidden" style={{ background: 'var(--bg-base)' }}>
      <Editor
        height="100%"
        defaultLanguage={language}
        language={language}
        theme="vs-dark"
        value={code}
        onChange={onChange}
        onMount={handleEditorDidMount}
        options={{
          minimap: { enabled: false },
          fontSize: 13.5,
          lineHeight: 1.6,
          padding: { top: 16, bottom: 16 },
          fontFamily: '"Geist Mono", "JetBrains Mono", "Cascadia Code", Consolas, monospace',
          fontLigatures: true,
          cursorBlinking: 'smooth',
          cursorSmoothCaretAnimation: 'on',
          smoothScrolling: true,
          bracketPairColorization: { enabled: true },
          formatOnPaste: true,
          renderLineHighlight: 'gutter',
          overviewRulerBorder: false,
          scrollbar: {
            verticalScrollbarSize: 5,
            horizontalScrollbarSize: 5,
            verticalSliderSize: 5,
            horizontalSliderSize: 5,
          },
          lineNumbers: 'on',
          lineNumbersMinChars: 3,
          glyphMargin: false,
          folding: true,
          automaticLayout: true,
        }}
      />
    </div>
  );
}
