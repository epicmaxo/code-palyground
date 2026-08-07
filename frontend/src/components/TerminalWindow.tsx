'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RotateCcw, Square, TerminalSquare } from 'lucide-react';

interface TerminalWindowProps {
  socketUrl?: string;
  sessionLabel?: string;
  isRunning?: boolean;
  onKill?: () => void;
  onSessionStateChange?: (state: 'connecting' | 'open' | 'closed' | 'error') => void;
}

export default function TerminalWindow({ socketUrl, sessionLabel, isRunning = false, onKill, onSessionStateChange }: TerminalWindowProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<any>(null);
  const fitAddonRef = useRef<any>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const cleanupFitRef = useRef<(() => void) | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [connectionState, setConnectionState] = useState<'idle' | 'connecting' | 'open' | 'closed' | 'error'>('idle');

  const statusLabel = useMemo(() => {
    if (isRunning || connectionState === 'connecting') return 'Running';
    if (connectionState === 'open') return 'Interactive';
    if (connectionState === 'error') return 'Error';
    if (connectionState === 'closed') return 'Finished';
    return 'Ready';
  }, [connectionState, isRunning]);

  const writeLine = useCallback((value: string) => {
    termRef.current?.write(value);
  }, []);

  const disconnectSocket = useCallback((code?: number, reason?: string) => {
    const socket = socketRef.current;
    if (!socket) return;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    socket.close(code, reason);
    socketRef.current = null;
  }, []);

  const fitTerminal = useCallback(() => {
    if (!containerRef.current || !fitAddonRef.current || !termRef.current) return;
    try {
      fitAddonRef.current.fit();
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        socketRef.current.send(JSON.stringify({
          type: 'resize',
          cols: termRef.current.cols,
          rows: termRef.current.rows,
        }));
      }
    } catch {}
  }, []);

  useEffect(() => {
    let mounted = true;

    Promise.all([
      import('xterm'),
      import('xterm-addon-fit'),
      import('xterm/css/xterm.css'),
    ]).then(([{ Terminal }, { FitAddon }]) => {
      if (!mounted || !containerRef.current || termRef.current) return;

      const term = new Terminal({
        theme: {
          background: '#0a0a0d',
          foreground: '#e4e4e7',
          cursor: '#f8fafc',
          cursorAccent: '#0a0a0d',
          selectionBackground: 'rgba(56, 189, 248, 0.24)',
          selectionInactiveBackground: 'rgba(63, 63, 70, 0.2)',
          black: '#09090b',
          red: '#f87171',
          green: '#4ade80',
          yellow: '#facc15',
          blue: '#60a5fa',
          magenta: '#c084fc',
          cyan: '#22d3ee',
          white: '#e4e4e7',
          brightBlack: '#52525b',
          brightRed: '#fca5a5',
          brightGreen: '#86efac',
          brightYellow: '#fde68a',
          brightBlue: '#93c5fd',
          brightMagenta: '#d8b4fe',
          brightCyan: '#67e8f9',
          brightWhite: '#fafafa',
        },
        cursorBlink: true,
        cursorStyle: 'bar',
        fontFamily: '"JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, monospace',
        fontSize: 13,
        lineHeight: 1.5,
        letterSpacing: 0.2,
        scrollback: 10000,
        convertEol: true,
        allowTransparency: false,
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(containerRef.current);

      termRef.current = term;
      fitAddonRef.current = fitAddon;
      setIsReady(true);

      term.onData((data: string) => {
        if (socketRef.current?.readyState === WebSocket.OPEN) {
          socketRef.current.send(JSON.stringify({ type: 'input', data }));
        }
      });

      cleanupFitRef.current = () => {
        resizeObserverRef.current?.disconnect();
        resizeObserverRef.current = null;
        window.removeEventListener('resize', fitTerminal);
      };

      resizeObserverRef.current = new ResizeObserver(() => fitTerminal());
      resizeObserverRef.current.observe(containerRef.current);
      window.addEventListener('resize', fitTerminal);
      setTimeout(() => fitTerminal(), 80);

      term.writeln('\x1b[2m[Terminal ready — start a run or open an interactive shell]\x1b[0m');
      term.writeln('\x1b[2m[Input stays active while the session is connected]\x1b[0m');
    });

    return () => {
      mounted = false;
      disconnectSocket();
      cleanupFitRef.current?.();
      cleanupFitRef.current = null;
      termRef.current?.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
      setIsReady(false);
    };
  }, [disconnectSocket, fitTerminal]);

  useEffect(() => {
    if (!socketUrl || !isReady) {
      if (!socketUrl) setConnectionState('idle');
      return;
    }

    disconnectSocket();
    setConnectionState('connecting');
    onSessionStateChange?.('connecting');
    writeLine(`\r\n\x1b[2m${'─'.repeat(48)}\x1b[0m\r\n`);
    writeLine(`\x1b[36m[Session] ${sessionLabel || 'Terminal session'}\x1b[0m\r\n`);

    const ws = new WebSocket(socketUrl);
    socketRef.current = ws;

    ws.onopen = () => {
      setConnectionState('open');
      onSessionStateChange?.('open');
      fitTerminal();
      writeLine('\x1b[32m[Connected]\x1b[0m\r\n');
    };

    ws.onmessage = (event) => {
      writeLine(event.data);
    };

    ws.onclose = (event) => {
      socketRef.current = null;
      setConnectionState('closed');
      onSessionStateChange?.('closed');
      if (event.code !== 1000 && event.code !== 1005) {
        writeLine(`\r\n\x1b[31m[Connection closed: ${event.code}]\x1b[0m\r\n`);
      }
      writeLine('\x1b[2m[Session complete — terminal stays ready for the next run or shell]\x1b[0m\r\n');
    };

    ws.onerror = () => {
      setConnectionState('error');
      onSessionStateChange?.('error');
      writeLine('\r\n\x1b[31m[Terminal connection failed]\x1b[0m\r\n');
    };

    return () => {
      disconnectSocket();
    };
  }, [disconnectSocket, fitTerminal, isReady, onSessionStateChange, sessionLabel, socketUrl, writeLine]);

  const handleResetView = useCallback(() => {
    termRef.current?.clear();
    termRef.current?.writeln('\x1b[2m[Terminal cleared]\x1b[0m');
  }, []);

  const handleKill = useCallback(() => {
    disconnectSocket(1000, 'user-killed');
    writeLine('\r\n\x1b[33m[Session stopped by user]\x1b[0m\r\n');
    setConnectionState('closed');
    onKill?.();
  }, [disconnectSocket, onKill, writeLine]);

  return (
    <div className="flex h-full w-full flex-col bg-[#0b0f14]">
      <div className="flex h-11 flex-shrink-0 items-center justify-between border-b border-white/[0.05] bg-[#111827] px-4">
        <div className="flex items-center gap-2 text-xs text-zinc-300">
          <TerminalSquare size={14} className="text-sky-400" />
          <span className="font-medium text-zinc-100">Interactive Terminal</span>
          <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10px] uppercase tracking-[0.18em] text-zinc-400">
            {statusLabel}
          </span>
          {sessionLabel && <span className="hidden text-[11px] text-zinc-500 md:inline">{sessionLabel}</span>}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetView}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] px-2 text-[11px] text-zinc-400 transition-colors hover:bg-white/[0.05] hover:text-white"
          >
            <RotateCcw size={12} />
            Clear
          </button>
          <button
            type="button"
            onClick={handleKill}
            disabled={!socketUrl}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-red-500/20 px-2 text-[11px] text-red-300 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isRunning ? <Loader2 size={12} className="animate-spin" /> : <Square size={12} />}
            Stop
          </button>
        </div>
      </div>
      <div className="flex-shrink-0 border-b border-white/[0.04] bg-[#0f172a] px-4 py-2 text-[11px] text-zinc-500">
        Click inside the terminal to type. Interactive programs can read stdin directly from this session.
      </div>
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden px-3 py-3" />
    </div>
  );
}
