import { useCallback, useEffect, useRef, useState } from "react";

export function useWebSocket({ url, onMessage, onOpen, onClose, stallCheckMs = 0 }) {
  const wsRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [refused, setRefused] = useState(false);
  const onMessageRef = useRef(onMessage);
  const onOpenRef = useRef(onOpen);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);
  useEffect(() => {
    onOpenRef.current = onOpen;
  }, [onOpen]);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    let reconnectTimer = null;
    let stallTimer = null;
    let drainedAt = performance.now();
    let lastQueued = 0;

    function connect() {
      if (!alive) return;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!alive) return;
        setConnected(true);
        setRefused(false);
        drainedAt = performance.now();
        lastQueued = 0;
        onOpenRef.current?.(ws);
      };

      ws.onmessage = (e) => {
        if (alive && wsRef.current === ws) onMessageRef.current?.(e, ws);
      };

      ws.onclose = (e) => {
        if (!alive) return;
        const isRefused = e.code === 4401;
        setConnected(false);
        setRefused(isRefused);
        onCloseRef.current?.(e);
        reconnectTimer = setTimeout(connect, isRefused ? 5000 : 1000);
      };
    }

    connect();

    if (stallCheckMs > 0) {
      stallTimer = setInterval(() => {
        const ws = wsRef.current;
        if (ws?.readyState !== 1) {
          drainedAt = performance.now();
          return;
        }
        const q = ws.bufferedAmount;
        if (q === 0 || q < lastQueued) drainedAt = performance.now();
        lastQueued = q;
        if (performance.now() - drainedAt > stallCheckMs) {
          ws.onclose = null;
          try {
            ws.close();
          } catch {}
          drainedAt = performance.now();
          lastQueued = 0;
          setConnected(false);
          connect();
        }
      }, 1000);
    }

    return () => {
      alive = false;
      clearTimeout(reconnectTimer);
      clearInterval(stallTimer);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {}
      }
    };
  }, [url, stallCheckMs]);

  const send = useCallback((data) => {
    const ws = wsRef.current;
    if (ws?.readyState === 1) {
      ws.send(typeof data === "string" ? data : JSON.stringify(data));
      return true;
    }
    return false;
  }, []);

  return { wsRef, connected, refused, send };
}
