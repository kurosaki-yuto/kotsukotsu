"use client";

import { useEffect, useState } from "react";
import { setStepDone, dismissAttention, type TaskStep } from "../../lib/addness";
import { isShelved } from "../../lib/shelve";
import type { Goal } from "../../lib/db";
import { stalledText } from "../../lib/aiRow";

const OPEN_KEY = "kk:steps:open";

// タスク詳細の「作業の手順」と「止まっている」の知らせ (2026-11-01)。
// 手順は AI が作業を始めるときに切るもの。子タスクにすると人が頼んだタスクと同じ盤に並んでしまうので、
// タスクの中のチェックリストとして見せる。手順が無ければ何も出さない。
// 見出しを押すと開閉する (2026-12-30)。閉じている間も、済んだ数と次の手順は1行で見える。開閉は端末に覚える (全タスク共通)。
export function StepsPanel({ goal, steps, onChanged }: { goal: Goal; steps: TaskStep[]; onChanged: () => Promise<void> | void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try { setOpen(localStorage.getItem(OPEN_KEY) === "1"); } catch { /* private mode */ }
  }, []);
  const toggleOpen = () => {
    const next = !open;
    setOpen(next);
    try { localStorage.setItem(OPEN_KEY, next ? "1" : "0"); } catch { /* private mode */ }
  };
  const done = steps.filter((s) => s.done_at).length;
  const next = steps.find((s) => !s.done_at);
  const toggle = async (s: TaskStep) => {
    setBusy(s.id);
    try { await setStepDone(s.id, !s.done_at, goal.id); await onChanged(); } catch { /* api() がバナーを出す */ } finally { setBusy(null); }
  };
  const ack = async () => {
    setBusy("stall");
    try { await dismissAttention(goal.id, "ack_stall"); await onChanged(); } catch { /* バナー */ } finally { setBusy(null); }
  };
  const unshelve = async () => {
    setBusy("shelf");
    try { await dismissAttention(goal.id, "unshelve"); await onChanged(); } catch { /* バナー */ } finally { setBusy(null); }
  };
  const shelved = isShelved(goal);
  if (!steps.length && !goal.stalled_at && !shelved) return null;
  return (
    <div className="mt-4 mb-3 space-y-3">
      {shelved && (
        <div className="card flex items-start gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold cjk">一覧からしまってあります</div>
            <div className="mt-0.5 text-[12.5px] leading-relaxed" style={{ color: "var(--foreground-soft)" }}>長く動きがなかったためです。始めたり、現状やコメントを書いたりすると一覧に戻ります。</div>
          </div>
          <button type="button" onClick={() => void unshelve()} disabled={busy === "shelf"} className="chip shrink-0">一覧に戻す</button>
        </div>
      )}
      {goal.stalled_at && goal.status === "active" && (
        <div className="card flex items-start gap-3 px-4 py-3" style={{ borderColor: "var(--border-strong)" }}>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold cjk" style={{ color: "var(--danger)" }}>止まっている</div>
            <div className="mt-0.5 text-[12.5px] leading-relaxed" style={{ color: "var(--foreground-soft)" }}>{stalledText(goal.stalled_note)}</div>
          </div>
          <button type="button" onClick={() => void ack()} disabled={busy === "stall"} className="chip shrink-0" title="止まっている印を消す (タスクはそのまま)">確認した</button>
        </div>
      )}
      {steps.length > 0 && (
        <div className="card px-4 py-2">
          <button
            type="button"
            onClick={toggleOpen}
            aria-expanded={open}
            aria-controls="steps-list"
            className="flex w-full min-h-[44px] md:min-h-[32px] items-center gap-2 text-left hover:opacity-80"
          >
            <span style={{ display: "inline-flex", flex: "none", transform: open ? "rotate(90deg)" : "none", transition: "transform .15s" }} aria-hidden>
              <svg viewBox="0 0 16 16" className="w-3 h-3" fill="currentColor"><path d="M6 3l5 5-5 5V3z" /></svg>
            </span>
            <span className="shrink-0 text-[13px] font-bold cjk">作業の手順</span>
            <span className="shrink-0 text-[12px] tabular-nums" style={{ color: "var(--muted)" }}>{done}/{steps.length}</span>
            {open ? (
              <span className="ml-auto hidden sm:inline text-[11.5px]" style={{ color: "var(--muted-soft)" }}>AI が作業を始めるときに切った手順</span>
            ) : (
              <span className="min-w-0 flex-1 truncate text-[12.5px]" style={{ color: "var(--muted)" }}>{next ? `次: ${next.text}` : "全部済み"}</span>
            )}
          </button>
          <ul id="steps-list" hidden={!open}>
            {steps.map((s) => (
              <li key={s.id}>
                <label className="flex items-start gap-2.5 py-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!s.done_at}
                    disabled={busy === s.id}
                    onChange={() => void toggle(s)}
                    className="mt-[3px] h-4 w-4 shrink-0 accent-[var(--done)]"
                  />
                  <span className={`min-w-0 break-words text-[13.5px] leading-relaxed ${s.done_at ? "line-through text-[var(--muted)]" : ""}`}>{s.text}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
