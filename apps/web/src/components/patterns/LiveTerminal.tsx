import { IS_MOCK_MODE, apiClient } from '@/api/client';
import { Button } from '@/components/ui/button';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';

interface LiveTerminalProps {
  kind: 'host_terminal' | 'container_exec' | 'container_logs';
  nodeId: string;
  containerId?: string;
  shell?: '/bin/bash' | '/bin/sh';
  targetLabel: string;
  readOnly?: boolean;
  className?: string;
}

export function LiveTerminal({
  kind,
  nodeId,
  containerId,
  shell = '/bin/sh',
  targetLabel,
  readOnly = false,
  className,
}: LiveTerminalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const [statusText, setStatusText] = useState<'connecting' | 'connected' | 'offline'>(
    'connecting',
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: !readOnly,
      disableStdin: readOnly,
      fontSize: 12,
      fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: {
        background: '#09090b',
        foreground: '#e4e4e7',
        cursor: '#3b82f6',
      },
      convertEol: true,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    try {
      fitAddon.fit();
    } catch {
      // container may not be laid out yet
    }
    termRef.current = term;

    let cancelled = false;

    const sendResize = () => {
      try {
        fitAddon.fit();
      } catch {
        return;
      }
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && !readOnly) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    };

    const resizeObserver = new ResizeObserver(() => sendResize());
    resizeObserver.observe(el);

    const dataDisposable = term.onData((data) => {
      if (readOnly) return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    });

    async function connect() {
      if (IS_MOCK_MODE) {
        setStatusText('connected');
        term.writeln(`\x1b[90m[mock] Connected to ${targetLabel} (${shell})\x1b[0m`);
        term.writeln(`root@${targetLabel}:~# `);
        return;
      }

      term.writeln(
        `\x1b[90m[dockhub] Requesting single-use stream ticket for ${targetLabel}...\x1b[0m`,
      );
      try {
        const ticketRes = await apiClient.issueStreamTicket({
          kind,
          nodeId,
          containerId,
          shell,
        });
        if (cancelled) return;

        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const fullWsUrl = ticketRes.wsUrl.startsWith('ws')
          ? ticketRes.wsUrl
          : `${proto}//${window.location.host}${ticketRes.wsUrl}`;

        const ws = new WebSocket(fullWsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) return;
          setStatusText('connected');
          term.writeln(`\x1b[32m[dockhub] Connected (${kind})\x1b[0m`);
          sendResize();
        };

        ws.onmessage = (ev) => {
          if (typeof ev.data === 'string') {
            term.write(ev.data);
          }
        };

        ws.onerror = () => {
          if (cancelled) return;
          setStatusText('offline');
          term.writeln(
            '\r\n\x1b[31m[dockhub] WebSocket stream error — ensure dockhub-hub and target worker agent are online.\x1b[0m',
          );
        };

        ws.onclose = () => {
          if (cancelled) return;
          setStatusText('offline');
          term.writeln('\r\n\x1b[90m[dockhub] Stream closed.\x1b[0m');
        };
      } catch (err) {
        if (cancelled) return;
        setStatusText('offline');
        const msg = err instanceof Error ? err.message : 'Unable to authenticate stream.';
        term.writeln(`\r\n\x1b[31m[dockhub] ${msg}\x1b[0m`);
      }
    }

    void connect();

    return () => {
      cancelled = true;
      resizeObserver.disconnect();
      dataDisposable.dispose();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      term.dispose();
      termRef.current = null;
    };
  }, [kind, nodeId, containerId, shell, targetLabel, readOnly]);

  const sendShortcut = (seq: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(seq);
    } else if (seq === 'clear\r') {
      termRef.current?.clear();
    }
  };

  return (
    <div className={`flex flex-col gap-2 ${className ?? ''}`}>
      <div
        ref={containerRef}
        className="h-72 w-full overflow-hidden rounded-lg border border-border bg-terminal-bg p-2"
        data-stream-status={statusText}
      />
      {!readOnly && (
        <div className="flex flex-wrap gap-1.5 md:hidden">
          {[
            { label: 'Ctrl+C', seq: '\x03' },
            { label: 'Tab', seq: '\t' },
            { label: 'Esc', seq: '\x1b' },
            { label: '↑', seq: '\x1b[A' },
            { label: '↓', seq: '\x1b[B' },
            { label: 'Clear', seq: 'clear\r' },
          ].map((item) => (
            <Button
              key={item.label}
              size="xs"
              variant="outline"
              className="font-mono"
              onClick={() => sendShortcut(item.seq)}
            >
              {item.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
