"use client";

import type { AiRow, AiState } from "../lib/aiRow";
import { AI_NAME, type AiKind } from "../lib/aiName";

/** AI のロゴ (public/ai。lobehub/icons 1.107.0・MIT)。隣に名前を書く所で使うので、読み上げからは外す */
export function AiLogo({ kind, size = 16 }: { kind: AiKind; size?: number }) {
  if (kind === "other") return null;
  return <img src={`/ai/${kind}.svg`} alt="" aria-hidden width={size} height={size} className="shrink-0" />;
}

/** 「どの AI か」。ロゴと、決まった名前1つ (lib/aiName.ts)。分からないときは何も出さない */
export function AiBadge({ kind, size = 16 }: { kind: AiKind; size?: number }) {
  if (kind === "other") return null;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-bold text-[var(--foreground)]">
      <AiLogo kind={kind} size={size} />{AI_NAME[kind]}
    </span>
  );
}

/** タスク名の下の1行: 現状の1文。どの AI かは、PC は行の右側、題の幅を削りたくないスマホは題のすぐ下に出す */
export function AiLine({ ai }: { ai: AiRow }) {
  if (!ai.note && ai.kind === "other") return null;
  return (
    <span className={`${ai.note ? "block" : "block sm:hidden"} mt-0.5 min-w-0 text-[12.5px] text-[var(--muted)]`}>
      {ai.kind !== "other" && <span className="block sm:hidden"><AiBadge kind={ai.kind} size={14} /></span>}
      {ai.note && <span className="block truncate">{ai.note}</span>}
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
