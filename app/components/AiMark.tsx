"use client";

import type { AiKind, AiRow, AiState } from "../lib/aiRow";

/** AI のロゴ (public/ai。lobehub/icons 1.107.0・MIT)。名前は隣に文字で出すので、読み上げからは外す */
export function AiLogo({ kind, size = 16 }: { kind: AiKind; size?: number }) {
  if (kind === "other") return null;
  return <img src={`/ai/${kind}.svg`} alt="" aria-hidden width={size} height={size} className="shrink-0" />;
}

/** タスク名の下の1行: ロゴ・AI の名前・現状の1文 */
export function AiLine({ ai }: { ai: AiRow }) {
  return (
    <span className="flex items-center gap-1.5 mt-0.5 min-w-0 text-[12.5px] text-[var(--muted)]">
      <AiLogo kind={ai.kind} />
      <span className="shrink-0 font-bold text-[var(--foreground)]">{ai.label}</span>
      {ai.note && <span className="truncate ml-1">{ai.note}</span>}
    </span>
  );
}

/** 止まった・進行中の印。確認待ちは「開いて確認」のボタンだけで伝える */
export function AiStateBadge({ state }: { state: AiState }) {
  if (state === "doing") return <span className="doing-badge shrink-0"><span className="doing-dot" />進行中</span>;
  if (state === "stopped") return <span className="hidden sm:inline shrink-0 text-[12px] font-bold whitespace-nowrap" style={{ color: "#b01e1e" }}>止まった</span>;
  return null;
}

/** 人が次に押す所。確認待ちと止まったタスクだけに出し、どちらもタスクを開く (OK・直し・再開はその先で行う) */
export function AiOpenButton({ state, onOpen }: { state: AiState; onOpen: () => void }) {
  if (state !== "wait" && state !== "stopped") return null;
  const wait = state === "wait";
  return (
    <button
      type="button"
      onClick={onOpen}
      className="shrink-0 rounded-full border px-3 text-[12px] font-bold leading-[24px] whitespace-nowrap hover:opacity-80"
      style={wait ? { background: "var(--foreground)", borderColor: "var(--foreground)", color: "#fff" } : { borderColor: "var(--border-strong)" }}
    >
      {wait ? "開いて確認" : "開いて再開"}
    </button>
  );
}
