'use client';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-expressions, @typescript-eslint/no-unused-vars */

/**
 * TerminalWindow.tsx
 *
 * Full xterm.js terminal connected to the backend PTY via WebSocket.
 *
 * Features:
 *  - Clears and reconnects cleanly every time socketUrl changes (i.e. every Run)
 *  - Shows pull/compile status in real time (streamed from backend)
 *  - Resize observer keeps terminal cols/rows in sync with container
 *  - Keyboard input goes directly to the PTY (interactive programs work)
 *  - "Kill" button terminates the running process
 *  - Shows detected language badge received from backend messages
 */

import React, { useEffect, useRef, useCallback } from 'react';
import { Square } from 'lucide-react';

interface TerminalWindowProps {
  socketUrl?: string;
  onKill?: () => void;
}

export default function TerminalWindow({ socketUrl, onKill }: TerminalWindowProps) {
  const containerRef   = useRef<HTMLDivElement>(null);
  const termRef        = useRef<any>(null);
  const fitAddonRef    = useRef<any>(null);
  const socketRef      = useRef<WebSocket | null>(null);
  const initDoneRef    = useRef(false);
  const prevUrlRef     = useRef<string | undefined>(undefined);

  // ── Initialize xterm.js once (on first mount) ─────────────────────────────
  useEffect(() => {
    if (initDoneRef.current || !containerRef.current) return;
    initDoneRef.current = true;

    Promise.all([
      import('xterm'),
      import('xterm-addon-fit'),
      import('xterm/css/xterm.css'),
    ]).then(([{ Terminal }, { FitAddon }]) => {
      if (!containerRef.current) return;

      const term = new Terminal({
        theme: {
          background:         '#00000000', // transparent
          foreground:         '#e4e4e7',
          cursor:             '#ffffff',
          cursorAccent:       '#00000000',
          selectionBackground:'rgba(255, 255, 255, 0.15)',
          black:              '#09090b',
          brightBlack:        '#27272a',
          red:                '#71717a',
          brightRed:          '#a1a1aa',
          green:              '#ffffff',
          brightGreen:        '#ffffff',
          yellow:             '#a1a1aa',
          brightYellow:       '#e4e4e7',
          blue:               '#a1a1aa',
          brightBlue:         '#e4e4e7',
          magenta:            '#71717a',
          brightMagenta:      '#a1a1aa',
          cyan:               '#a1a1aa',
          brightCyan:         '#e4e4e7',
          white:              '#e4e4e7',
          brightWhite:        '#ffffff',
        },
        cursorBlink:        true,
        cursorStyle:        'bar',
        fontFamily:         '"JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, monospace',
        fontSize:           13,
        lineHeight:         1.45,
        letterSpacing:      0.3,
        allowTransparency:  true,
        scrollback:         10000,
        convertEol:         true,
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(containerRef.current);

      termRef.current    = term;
      fitAddonRef.current = fitAddon;

      // ── Fit + resize sync ────────────────────────────────────────────────
      const fit = () => {
        if (!containerRef.current?.clientWidth) return;
        try {
          fitAddon.fit();
          if (socketRef.current?.readyState === WebSocket.OPEN) {
            socketRef.current.send(JSON.stringify({
              type: 'resize',
              cols: term.cols,
              rows: term.rows,
            }));
          }
        } catch { /* ignore */ }
      };

      setTimeout(fit, 80);
      const ro = new ResizeObserver(fit);
      if (containerRef.current) ro.observe(containerRef.current);
      window.addEventListener('resize', fit);

      // ── Keyboard → PTY ───────────────────────────────────────────────────
      term.onData((data) => {
        if (socketRef.current?.readyState === WebSocket.OPEN) {
          // Provide immediate visual feedback for Ctrl+C
          if (data === '\x03') {
            term.write('^C\r\n');
          }
          socketRef.current.send(JSON.stringify({ type: 'input', data }));
        }
      });

      // Welcome message
      term.writeln('\x1b[2m[Terminal ready — click \x1b[0m\x1b[32mRun\x1b[0m\x1b[2m to execute your code]\x1b[0m');

      return () => {
        ro.disconnect();
        window.removeEventListener('resize', fit);
      };
    });

    // Cleanup on unmount
    return () => {
      termRef.current?.dispose();
      socketRef.current?.close();
      initDoneRef.current = false;
    };
  }, []);

  // ── Connect / reconnect WebSocket when socketUrl changes ──────────────────
  useEffect(() => {
    if (!socketUrl) return;

    // Close previous socket
    if (socketRef.current) {
      socketRef.current.onmessage = null;
      socketRef.current.onclose   = null;
      socketRef.current.onerror   = null;
      socketRef.current.close();
      socketRef.current = null;
    }

    const term = termRef.current;

    // Clear terminal and print a separator for the new run
    if (term && prevUrlRef.current !== undefined) {
      term.write('\r\n\x1b[2m' + '─'.repeat(Math.max(term.cols - 1, 20)) + '\x1b[0m\r\n');
    }
    prevUrlRef.current = socketUrl;

    // Wait a tick for xterm to be initialized if this is the first run
    const connect = () => {
      const ws = new WebSocket(socketUrl);
      socketRef.current = ws;

      ws.onopen = () => {
        // Send initial terminal dimensions
        if (termRef.current && fitAddonRef.current) {
          try { fitAddonRef.current.fit(); } catch { /* ignore */ }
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

      ws.onclose = (ev) => {
        if (ev.code !== 1000 && ev.code !== 1005) {
          // Abnormal close
          termRef.current?.write('\r\n\x1b[31m[Connection lost (code ' + ev.code + ')]\x1b[0m\r\n');
        } else {
          termRef.current?.write('\r\n\x1b[2m[Session ended]\x1b[0m\r\n');
        }
      };

      ws.onerror = () => {
        termRef.current?.write(
          '\r\n\x1b[31m[WebSocket error — is the backend running?]\x1b[0m\r\n' +
          '\x1b[2m[Check: ' + (socketUrl.replace(/\?.*/, '').replace('ws', 'http')) + ']\x1b[0m\r\n'
        );
      };
    };

    // Small delay so xterm is definitely mounted
    const t = setTimeout(connect, 50);

    return () => {
      clearTimeout(t);
      if (socketRef.current) {
        socketRef.current.onmessage = null;
        socketRef.current.onclose   = null;
        socketRef.current.onerror   = null;
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [socketUrl]);

  // ── Kill handler ──────────────────────────────────────────────────────────
  const handleKill = useCallback(() => {
    socketRef.current?.close(1000, 'user-killed');
    termRef.current?.write('\r\n\x1b[33m[Killed by user]\x1b[0m\r\n');
    onKill?.();
  }, [onKill]);

  return (
    <div className="w-full h-full flex flex-col bg-[#0d0d0f]">
      {/* xterm canvas */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 overflow-hidden"
        style={{ padding: '6px 8px' }}
      />
      {/* Kill button — only show when connected */}
      {socketUrl && (
        <div className="flex-shrink-0 h-6 flex items-center px-3 gap-2
                        border-t border-white/[0.04] bg-[#09090b]">
          <button
            onClick={handleKill}
            className="flex items-center gap-1 text-[10px] text-white/25
                       hover:text-white/60 transition-colors"
            title="Kill process"
          >
            <Square size={9} />
            kill process
          </button>
        </div>
      )}
    </div>
  );
}
