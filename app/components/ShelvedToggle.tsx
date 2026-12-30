"use client";

import type { CSSProperties } from "react";

// 一覧の一番下に出す「しまったタスクを表示 (n)」。しまう決まりは lib/shelve.ts
export function ShelvedToggle({ count, open, onToggle, className = "", style }: { count: number; open: boolean; onToggle: () => void; className?: string; style?: CSSProperties }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      title="長く動きがなく、一覧からしまったタスク。始めたり書き込んだりすると戻ります"
      className={`flex w-full min-h-[44px] md:min-h-0 items-center gap-1.5 py-2 text-left text-[12.5px] font-semibold cjk text-[var(--muted)] hover:text-[var(--foreground)] ${className}`}
      style={style}
    >
      <svg viewBox="0 0 16 16" className="w-3 h-3 flex-shrink-0 transition-transform" style={{ transform: open ? "rotate(90deg)" : "none" }} fill="currentColor" aria-hidden><path d="M6 3l5 5-5 5V3z" /></svg>
      {open ? `しまったタスクを隠す (${count})` : `しまったタスクを表示 (${count})`}
    </button>
  );
}
