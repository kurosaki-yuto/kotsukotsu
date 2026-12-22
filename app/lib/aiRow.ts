// タスクの一覧で「どの AI が・どこまで」を1行で見せるための読み取り (2026-12-22 黒崎 A案)。
// 新しい列は持たない。start_task が残す started_via (AI の名前) と、現状・ボール・止まった印から決める。
import { ballRank, ballText } from "./ball";

export type AiKind = "claude" | "codex" | "gemini" | "cursor" | "antigravity" | "other";
export type AiState = "wait" | "stopped" | "doing" | "idle";
export type AiRow = { kind: AiKind; label: string; state: AiState; note: string };

type Task = {
  status: string; current_state: string | null; started_at?: string | null; started_via?: string | null;
  stalled_at?: string | null; stalled_note?: string | null;
};

function aiOf(via: string): { kind: AiKind; label: string } {
  if (/claude/i.test(via)) return { kind: "claude", label: "Claude" };
  if (/codex|gpt/i.test(via)) return { kind: "codex", label: "Codex" };
  if (/gemini/i.test(via)) return { kind: "gemini", label: "Gemini" };
  if (/antigravity/i.test(via)) return { kind: "antigravity", label: "Antigravity" };
  if (/cursor/i.test(via)) return { kind: "cursor", label: "Cursor" };
  return { kind: "other", label: via };
}

/** 現状から、日付とボールの行を除いた、中身のある最初の1文 */
export function firstNote(state: string | null | undefined): string {
  for (const raw of (state ?? "").split("\n")) {
    if (/^[ \t　]*ボール[ \t　]*[:：]/.test(raw)) continue;
    const line = raw.replace(/^[ \t　]*\d{4}-\d{2}-\d{2}[ \t　]*(?:\d{1,2}:\d{2}[ \t　]*)?時点[。、:：]?[ \t　]*/, "").trim();
    // かっこの中の「。」では切らない。「完了」だけの文は状態の印と同じなので飛ばす
    for (const m of line.matchAll(/(?:[(（][^)）]*[)）]|[^。])+/g)) {
      const text = m[0].trim();
      if (text && !/^[\d\s\-/:]*(完了|済み|終わった)?$/.test(text)) return text;
    }
  }
  return "";
}

/** AI が手を付けていて、まだ終わっていないタスクだけ値を返す。人が「開始」したタスク・未着手・完了は null */
export function aiRow(t: Task, myKeys: string[]): AiRow | null {
  if (t.status === "done") return null;
  // 24時間動かず止まると started_via は消え、記録の文に「黒崎 (Codex) が …に開始し」と残る (lib/stall.ts)
  const via = (t.started_via || "").trim() || (t.stalled_at ? (t.stalled_note ?? "").match(/^[^(]*\(([^)]+)\) が /)?.[1] ?? "" : "");
  if (!via || via === "app") return null;
  const ball = ballText(t.current_state);
  const state: AiState =
    ball && ballRank(ball, myKeys) > 0 ? "wait"
    : t.stalled_at ? "stopped"
    : t.started_at ? "doing"
    : "idle";
  const note = state === "stopped" ? "24時間以上動いていない" : firstNote(t.current_state);
  return { ...aiOf(via), state, note };
}

/** 自分の返事が要るタスクを上に寄せる。ほかの並びは変えない */
export function waitFirst<T>(list: T[], isWait: (t: T) => boolean): T[] {
  const top = list.filter(isWait);
  return top.length ? [...top, ...list.filter((t) => !isWait(t))] : list;
}
