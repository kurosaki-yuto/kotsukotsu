"use client";

import { useEffect, useRef } from "react";

const MIN_GAP_MS = 3000;

// Keep a view fresh without realtime infra: refetch when the tab/app regains
// focus or becomes visible, plus a gentle interval while it's open. D1 has no
// push, so this is how changes from other devices / the AI (MCP) show up.
export function useAutoRefresh(fn: () => void, opts?: { intervalMs?: number; enabled?: boolean }) {
  const intervalMs = opts?.intervalMs ?? 15000;
  const enabled = opts?.enabled ?? true;
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; }, [fn]);
  useEffect(() => {
    if (!enabled) return;
    // focus と visibilitychange は同時に来る。変更の知らせは AI が動いている間は続けて来る。
    // MIN_GAP_MS に1回までにまとめ、間に来た変更の知らせは落とさず最後に1回取り直す
    let last = 0;
    let missed = false; // 隠れている間に来た変更の知らせ。見えたら間隔に関係なく1回取り直す
    let later: ReturnType<typeof setTimeout> | null = null;
    const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
    const go = () => { later = null; if (!visible()) { missed = true; return; } missed = false; last = Date.now(); ref.current(); };
    const run = () => { if (visible() && !later && (missed || Date.now() - last >= MIN_GAP_MS)) go(); };
    const onChanged = () => {
      if (!visible()) { missed = true; return; }
      if (later) return;
      later = setTimeout(go, Math.max(0, last + MIN_GAP_MS - Date.now()));
    };
    const iv = setInterval(run, intervalMs);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", run);
    // realtime: refetch instantly when a "changed" ping arrives (WebSocket)
    window.addEventListener("kotsukotsu:changed", onChanged);
    return () => {
      clearInterval(iv);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("kotsukotsu:changed", onChanged);
      if (later) clearTimeout(later);
    };
  }, [enabled, intervalMs]);
}
