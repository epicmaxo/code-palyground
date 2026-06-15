'use client';
import React, { useEffect, useRef } from 'react';

interface TerminalWindowProps {
  socketUrl?: string;
}

export default function TerminalWindow({ socketUrl }: TerminalWindowProps) {
  const terminalRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<any>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const fitAddonRef = useRef<any>(null);
  const hasInit = useRef(false);

  // Initialize xterm only once
  useEffect(() => {
    if (hasInit.current || !terminalRef.current) return;

    // Dynamic import to avoid SSR issues
    Promise.all([
      import('xterm'),
      import('xterm-addon-fit'),
      import('xterm/css/xterm.css'),
    ]).then(([{ Terminal }, { FitAddon }]) => {
      if (!terminalRef.current || hasInit.current) return;

      const term = new Terminal({
        theme: {
          background:          '#0a0a0b',  /* var(--bg-base) */
          foreground:          '#d4d4d8',
          cursor:              '#6366f1',  /* var(--accent) */
          cursorAccent:        '#0a0a0b',
          selectionBackground: 'rgba(99,102,241,0.25)',
          black:               '#1a1a1c',
          brightBlack:         '#3a3a3d',
          red:                 '#ef4444',
          brightRed:           '#f87171',
          green:               '#22c55e',
          brightGreen:         '#4ade80',
          yellow:              '#eab308',
          brightYellow:        '#facc15',
          blue:                '#6366f1',
          brightBlue:          '#818cf8',
          magenta:             '#a855f7',
          brightMagenta:       '#c084fc',
          cyan:                '#06b6d4',
          brightCyan:          '#22d3ee',
          white:               '#d4d4d8',
          brightWhite:         '#f4f4f5',
        },
        cursorBlink: true,
        cursorStyle: 'bar',
        fontFamily: 'var(--font-geist-mono), "JetBrains Mono", "Cascadia Code", Consolas, monospace',
        fontSize: 13,
        lineHeight: 1.5,
        letterSpacing: 0.3,
        allowTransparency: true,
        scrollback: 5000,
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(terminalRef.current);

      termRef.current = term;
      fitAddonRef.current = fitAddon;
      hasInit.current = true;

      const fit = () => {
        if (!terminalRef.current?.clientWidth) return;
        try {
          fitAddon.fit();
          // Notify backend of new terminal size
          if (socketRef.current?.readyState === WebSocket.OPEN) {
            socketRef.current.send(JSON.stringify({
              type: 'resize',
              cols: term.cols,
              rows: term.rows,
            }));
          }
        } catch (e) {}
      };

      setTimeout(fit, 100);

      const ro = new ResizeObserver(fit);
      if (terminalRef.current) ro.observe(terminalRef.current);
      window.addEventListener('resize', fit);

      // All keystrokes go straight to the PTY — echo is handled server-side
      term.onData((data) => {
        if (socketRef.current?.readyState === WebSocket.OPEN) {
          socketRef.current.send(JSON.stringify({ type: 'input', data }));
        }
      });

      term.writeln('\x1b[2m[Terminal ready — click Run to execute your code]\x1b[0m');

      return () => {
        ro.disconnect();
        window.removeEventListener('resize', fit);
        term.dispose();
        hasInit.current = false;
      };
    });
  }, []);

  // Connect/reconnect WebSocket whenever socketUrl changes
  useEffect(() => {
    if (socketRef.current) {
      socketRef.current.close();
      socketRef.current = null;
    }

    if (!socketUrl) return;

    const ws = new WebSocket(socketUrl);
    socketRef.current = ws;

    ws.onopen = () => {
      // Send current terminal dimensions once connected
      if (termRef.current && fitAddonRef.current) {
        try { fitAddonRef.current.fit(); } catch (e) {}
        ws.send(JSON.stringify({
          type: 'resize',
          cols: termRef.current.cols,
          rows: termRef.current.rows,
        }));
      }
    };

    ws.onmessage = (event) => {
      termRef.current?.write(event.data);
    };

    ws.onclose = () => {
      termRef.current?.write('\r\n\x1b[2m[Process finished]\x1b[0m\r\n');
    };

    ws.onerror = () => {
      termRef.current?.write('\r\n\x1b[31m[Connection error — is the backend running?]\x1b[0m\r\n');
    };

    return () => {
      ws.close();
    };
  }, [socketUrl]);

  return (
    <div
      ref={terminalRef}
      className="w-full h-full"
      style={{ background: '#050505' }}
    />
  );
}
