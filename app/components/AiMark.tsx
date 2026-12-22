"use client";

import type { AiKind, AiRow, AiState } from "../lib/aiRow";

const COLOR: Record<AiKind, { color: string; background: string }> = {
  claude: { color: "#a8481f", background: "#fdf1ec" },
  codex: { color: "#17614f", background: "#eaf6f2" },
  gemini: { color: "#2f54ad", background: "#edf2fd" },
  other: { color: "var(--muted)", background: "var(--surface)" },
};

const STATE: Record<Exclude<AiState, "idle">, { label: string; color: string; background: string }> = {
  wait: { label: "あなたの確認待ち", color: "var(--foreground)", background: "var(--hover)" },
  stopped: { label: "止まった", color: "#b01e1e", background: "#fdecec" },
  doing: { label: "進行中", color: "#b03a09", background: "var(--doing-soft)" },
  done: { label: "終わった", color: "var(--done-strong)", background: "var(--done-soft)" },
};

/** 担当の AI の名前 */
export function AiName({ ai }: { ai: AiRow }) {
  return (
    <span className="shrink-0 w-[68px] truncate text-center rounded-full border px-2 text-[12px] font-bold leading-[20px]" style={{ ...COLOR[ai.kind], borderColor: "currentColor" }} title={ai.label}>
      {ai.label}
    </span>
  );
}

export function AiStateBadge({ state }: { state: AiState }) {
  if (state === "idle") return null;
  const s = STATE[state];
  return <span className="shrink-0 rounded-full px-2.5 text-[12px] font-bold leading-[22px] whitespace-nowrap" style={{ color: s.color, background: s.background }}>{s.label}</span>;
}

/** 人が次に押す所。確認待ちと止まったタスクだけに出し、どちらもタスクを開く (OK・直し・再開はその先で行う) */
export function AiOpenButton({ state, onOpen, className = "" }: { state: AiState; onOpen: () => void; className?: string }) {
  if (state !== "wait" && state !== "stopped") return null;
  const wait = state === "wait";
  return (
    <button
      onClick={onOpen}
      className={`shrink-0 rounded-full border px-3 text-[12px] font-bold leading-[24px] whitespace-nowrap hover:opacity-80 ${className}`}
      style={wait ? { background: "var(--foreground)", borderColor: "var(--foreground)", color: "#fff" } : { borderColor: "var(--border-strong)" }}
    >
      {wait ? "開いて確認" : "開いて再開"}
    </button>
  );
}
