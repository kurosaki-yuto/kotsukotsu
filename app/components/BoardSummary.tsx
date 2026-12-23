"use client";

import { useCallback, useEffect, useState } from "react";
import { openTask } from "../lib/openTask";
import {
  getDoneCounts, prefetchGoalBundle,
  type DoneCounts,
} from "../lib/addness";
import { useAutoRefresh } from "../lib/useAutoRefresh";
import { boardGeneration, getDoneCache, setDoneCache } from "../lib/boardCache";
import { DoneCountsBody, myDoneToday } from "./DoneCounts";

// 期限切れ・期限が近い・今日終えたを、件数付きで別々に表示する。
// 開いた直後は全部閉じていて、すぐ下にゴールのツリーが見える。札を押すとその1つだけ下に開き、もう一度押すと閉じる。
// 開け閉めは覚えない (毎回閉じた状態から始める)。期限の札は0件なら出さない。
// 読み込みに失敗したら api() が上部のバナーで知らせる (空と区別するため)。前の表示は残す。
export type DeadlineItem = { id: string; name: string; emoji: string | null; daysLeft: number };
type Key = "overdue" | "upcoming" | "done";
type Tone = { fg: string; border: string; bg: string };

const TONE: Record<Key, Tone> = {
  overdue: { fg: "#dc2626", border: "var(--border-strong)", bg: "var(--surface)" },
  upcoming: { fg: "var(--foreground-soft)", border: "var(--border-strong)", bg: "var(--surface)" },
  done: { fg: "var(--done-strong)", border: "var(--done-border)", bg: "var(--done-soft)" },
};
const HINT: Record<Key, string> = {
  overdue: "あなたの担当で、昨日までに期限を迎えたもの",
  upcoming: "あなたの担当で、今日から3日後までに期限を迎えるもの",
  done: "メンバー全員の今日・今週の完了数",
};

export default function BoardSummary({ myEmail, deadlines }: { myEmail: string | null; deadlines: DeadlineItem[] }) {
  const [done, setDone] = useState<DoneCounts | null>(getDoneCache);
  const [open, setOpen] = useState<Key | null>(null);

  const loadDone = useCallback(async () => { const gen = boardGeneration(); try { const d = await getDoneCounts(); if (gen !== boardGeneration()) return; setDoneCache(d); setDone(d); } catch { /* バナー */ } }, []);
  const loadAll = useCallback(() => { void loadDone(); }, [loadDone]);
  useEffect(() => { loadAll(); }, [loadAll]);
  // 現状は AI が書き換えるので、戻ってきたとき・変更の知らせで読み直す (間隔は長め)
  useAutoRefresh(loadAll, { intervalMs: 60000 });

  const overdue = deadlines.filter((d) => d.daysLeft < 0);
  const upcoming = deadlines.filter((d) => d.daysLeft >= 0);
  const chips: { key: Key; label: string; count: number }[] = [];
  if (overdue.length) chips.push({ key: "overdue", label: "期限切れ", count: overdue.length });
  if (upcoming.length) chips.push({ key: "upcoming", label: "期限が近い", count: upcoming.length });
  // 数が届くまでも場所は空けておく。遅れて足すと、下の一覧がまるごと下へずれる
  if (!done || done.members.length) chips.push({ key: "done", label: "今日終えた", count: done ? myDoneToday(done, myEmail) : 0 });
  if (!chips.length) return null;

  // 開いていた札が0件になったら (全部閉じた等) 何も開かない
  const shown = open && chips.some((c) => c.key === open) ? open : null;
  const tone = shown ? TONE[shown] : null;

  return (
    <div className="mb-6">
      <div className="flex flex-wrap gap-1.5 md:gap-2" role="tablist" aria-label="今見ておくもの">
        {chips.map((c) => {
          const t = TONE[c.key];
          const active = shown === c.key;
          return (
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls="board-summary-panel"
              onClick={() => setOpen((v) => (v === c.key ? null : c.key))}
              title={HINT[c.key]}
              className="flex min-h-[44px] md:min-h-0 items-center gap-1 md:gap-1.5 rounded-full border px-2 md:px-3 py-1.5 text-[12.5px] leading-[1.5] font-bold cjk transition-colors"
              style={{
                visibility: c.key === "done" && !done ? "hidden" : undefined,
                color: t.fg,
                borderColor: active ? t.fg : t.border,
                background: active ? t.bg : "var(--surface)",
                boxShadow: active ? `inset 0 0 0 1px ${t.fg}` : undefined,
              }}
            >
              {c.label}
              <span className="tabular-nums font-normal">{c.count}</span>
            </button>
          );
        })}
      </div>
      {shown && tone && (
        <section id="board-summary-panel" role="tabpanel" className="card mt-2 px-4 py-1" style={{ borderColor: tone.border, background: tone.bg }} aria-label={chips.find((c) => c.key === shown)?.label}>
          <p className="pt-2.5 text-[11.5px] cjk" style={{ color: "var(--muted)" }}>{HINT[shown]}</p>
          {shown === "overdue" && <DeadlineList items={overdue} />}
          {shown === "upcoming" && <DeadlineList items={upcoming} />}
          {shown === "done" && done && <DoneCountsBody data={done} myEmail={myEmail} />}
        </section>
      )}
    </div>
  );
}

function DeadlineList({ items }: { items: DeadlineItem[] }) {
  return (
    <div className="divide-y divide-[var(--border)]">
      {items.map((g) => (
        <button
          key={g.id}
          type="button"
          onClick={() => openTask(g.id)}
          onMouseEnter={() => prefetchGoalBundle(g.id)}
          className="flex items-center gap-2 w-full text-left py-2.5 hover:bg-[var(--hover)]"
        >
          {g.emoji && <span className="shrink-0">{g.emoji}</span>}
          <span className="flex-1 min-w-0 break-words text-[14px] cjk text-[var(--foreground)]">{g.name || "（無題）"}</span>
          <span
            className="shrink-0 text-[12.5px] font-medium"
            style={{ color: g.daysLeft < 0 ? "#dc2626" : g.daysLeft <= 2 ? "#d97706" : "var(--muted)" }}
          >
            {g.daysLeft < 0 ? `期限切れ ${Math.abs(g.daysLeft)}日` : g.daysLeft === 0 ? "今日まで" : `あと${g.daysLeft}日`}
          </span>
        </button>
      ))}
    </div>
  );
}
