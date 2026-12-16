import { useCallback, useEffect, useRef } from "react";

export function useWakeLock() {
  const wantedRef = useRef(false);
  const lockRef = useRef(null);

  const keepAwake = useCallback(async () => {
    wantedRef.current = true;
    if (!navigator.wakeLock || document.visibilityState !== "visible") return;
    const current = lockRef.current;
    if (current) {
      const lock = await current;
      if (lock && !lock.released) return;
      if (!wantedRef.current || lockRef.current !== current) return;
    }
    lockRef.current = navigator.wakeLock.request("screen").catch(() => null);
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (wantedRef.current) {
        keepAwake();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      wantedRef.current = false;
      lockRef.current?.then((lock) => lock?.release()).catch(() => {});
      lockRef.current = null;
    };
  }, [keepAwake]);

  return keepAwake;
}
