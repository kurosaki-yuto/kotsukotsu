"use client";

// メンバー画面の右ペイン (選んだメンバーの詳細・配属タスク・権限・再設定リンク)。members/page.tsx から切り出し。
import { useMemo, useState } from "react";
import { openTask } from "../lib/openTask";
import { assignGoalMember, unassignGoalMember, createResetLink, type ResetLinkResult } from "../lib/addness";
import type { Member, Goal } from "../lib/db";
import { Avatar, YouPill, ChevronGlyph, formatJoined } from "./glyphs";
import type { Assignments } from "./goalGroups";

export function MemberDetail({ member, assignments, loadFailed, loadAssignments, admin, isYou, done, onError, onRemove, onToggleRole, onBack, backOnDesktop }: {
  member: Member;
  assignments: Assignments | null;
  loadFailed: boolean;
  loadAssignments: () => Promise<void>;
  admin: boolean;
  isYou: boolean;
  done: { today: number; week: number } | undefined;
  onError: (msg: string | null) => void;
  onRemove: () => void;
  onToggleRole: () => void;
  onBack: () => void;
  /** 一覧と並べずに1枚で出すとき、PC でも戻るボタンを出す */
  backOnDesktop: boolean;
}) {
  // パスワード再設定リンク (管理者が発行し、本人の登録メールアドレスへ送る)。メンバーを切り替えたら消す。
  const [resetLink, setResetLink] = useState<({ id: string } & ResetLinkResult) | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetCopied, setResetCopied] = useState(false);
  const issueResetLink = async (m: Member) => {
    if (!window.confirm(`${m.name} さんの登録メールアドレスに、パスワード再設定のリンクを送りますか？\n前に発行したリンクは使えなくなります。`)) return;
    setResetBusy(true);
    try {
      const r = await createResetLink(m.id);
      setResetLink({ id: m.id, ...r });
      setResetCopied(false);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setResetBusy(false);
    }
  };
  const copyResetLink = () => {
    if (!resetLink) return;
    try { navigator.clipboard?.writeText(resetLink.url); } catch { /* clipboard unavailable */ }
    setResetCopied(true);
    setTimeout(() => setResetCopied(false), 1500);
  };

  const entry = assignments?.byMember.get(member.id);
  const groups = entry?.groups ?? [];
  const [editing, setEditing] = useState(false);
  const [assignGoalId, setAssignGoalId] = useState("");
  const [grantEdit, setGrantEdit] = useState(false);
  const [assignBusy, setAssignBusy] = useState(false);

  const goalOptions = useMemo(() => {
    if (!admin || !editing || !assignments) return [];
    const allGoals = assignments.tree.filter((g) => !g.context);
    const byParent = new Map<string | null, Goal[]>();
    for (const g of allGoals) {
      const key = g.parent_goal_id ?? null;
      const bucket = byParent.get(key);
      if (bucket) bucket.push(g);
      else byParent.set(key, [g]);
    }
    const out: { goal: Goal; depth: number }[] = [];
    const walk = (parent: string | null, depth: number) => {
      for (const g of byParent.get(parent) ?? []) {
        out.push({ goal: g, depth });
        walk(g.id, depth + 1);
      }
    };
    walk(null, 0);
    // include any orphans whose parent isn't in the list
    const seen = new Set(out.map((o) => o.goal.id));
    for (const g of allGoals) {
      if (!seen.has(g.id)) out.push({ goal: g, depth: 0 });
    }
    return out;
  }, [admin, editing, assignments]);

  const handleAssign = async () => {
    if (!assignGoalId || assignBusy) return;
    setAssignBusy(true);
    try {
      await assignGoalMember(assignGoalId, member.id, grantEdit);
      setAssignGoalId("");
      setGrantEdit(false);
      await loadAssignments();
      onError(null);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setAssignBusy(false);
    }
  };

  const handleUnassign = async (goalId: string) => {
    if (assignBusy) return;
    setAssignBusy(true);
    try {
      await unassignGoalMember(goalId, member.id);
      await loadAssignments();
      onError(null);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setAssignBusy(false);
    }
  };

  return (
          // min-w-0: 中身 (長いタスク名の選択肢など) に押されて画面より広がり、横スクロールになるのを防ぐ
          <div className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto overflow-x-hidden p-4 md:p-10 pb-24 md:pb-10">
            {/* mobile-only back button to return to the list */}
            {/* .chip の display が md:hidden より強く PC でも出ていたので、外側の箱で隠す */}
            <div className={backOnDesktop ? undefined : "md:hidden"}>
              <button
                type="button"
                className="chip"
                onClick={() => onBack()}
              >
                ← 戻る
              </button>
            </div>
            <div className="flex min-w-0 items-center gap-4">
              <Avatar member={member} size={72} />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  <h1 className="min-w-0 break-words text-2xl font-semibold" style={{ color: "var(--foreground)" }}>
                    {member.name}
                  </h1>
                  {isYou && <YouPill />}
                </div>
                <div className="text-[14px]" style={{ color: "var(--muted)" }}>
                  {member.role === "Admin" ? "管理者" : "メンバー"}
                </div>
                <div className="text-[13px]" style={{ color: "var(--muted-soft)" }}>
                  登録日 {formatJoined(member.joined_at)}
                </div>
              </div>
            </div>

            <section className="min-w-0" aria-labelledby="member-goals">
              <h2 id="member-goals" className="text-[16px] font-bold leading-tight">担当している目標</h2>
              {loadFailed ? (
                <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-[14px]">
                  担当している目標を読み込めませんでした。
                  <button type="button" className="chip" onClick={() => void loadAssignments()}>再読み込み</button>
                </div>
              ) : !assignments ? (
                <p className="mt-3 text-[14px] text-[var(--muted)]" role="status">読み込み中…</p>
              ) : groups.length === 0 ? (
                <p className="mt-3 text-[14px] text-[var(--muted)]">{admin ? "現在、担当している目標はありません。" : "見える範囲に担当している目標はありません。"}</p>
              ) : (
                <div className="mt-3 flex flex-col gap-3">
                  {groups.map(({ root, goals }) => (
                    <div className="card overflow-hidden" key={root.id}>
                      {root.id !== goals[0].id && (
                        <h3 className="cjk bg-[var(--hover)] px-4 py-2 text-[13px] font-medium leading-normal text-[var(--foreground-soft)]">
                          {root.name || "（無題）"}
                        </h3>
                      )}
                      <ul className="divide-y divide-[var(--border)]">
                        {goals.map((g) => (
                          <li key={g.id}>
                            <button
                              type="button"
                              onClick={() => openTask(g.id)}
                              className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--hover)]"
                            >
                              <span className="cjk min-w-0 text-[15px] font-semibold leading-normal">{g.name || "（無題）"}</span>
                              <span className="shrink-0 text-[var(--muted)]"><ChevronGlyph /></span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] tabular-nums text-[var(--muted)]">
              {done && (
                <>
                  <span>今日完了 {done.today}件</span>
                  <span title="月曜日からの集計">今週完了 {done.week}件</span>
                </>
              )}
              <span>達成ポイント {member.points}</span>
              <span>連続 {member.streak}日</span>
            </div>

            {admin && !isYou && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <button type="button" className="chip" onClick={() => void onToggleRole()}>
                  権限: {member.role === "Admin" ? "Admin" : "None"}
                </button>
                <button type="button" className="chip" disabled={resetBusy} onClick={() => void issueResetLink(member)}>
                  {resetBusy ? "送信中…" : "パスワード再設定リンクを送る"}
                </button>
                <button
                  type="button"
                  className="text-[13px] font-medium"
                  style={{ color: "var(--danger)" }}
                  onClick={() => void onRemove()}
                >
                  除外
                </button>
              </div>
            )}

            {admin && resetLink && resetLink.id === member.id && (
              <div className="card px-4 py-3">
                <div className="text-[12.5px] font-semibold mb-2" style={{ color: "var(--foreground)" }}>
                  パスワード再設定リンク
                </div>
                {resetLink.mailed_to ? (
                  <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--foreground)" }}>
                    {resetLink.mailed_to} 宛にメールで送りました。
                  </p>
                ) : (
                  <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--danger)" }}>
                    メールで送れませんでした ({resetLink.mail_error ?? "理由不明"})。下のリンクを LINE や Chatwork で本人にだけ送ってください。
                  </p>
                )}
                <div className="mt-2 flex items-center gap-2">
                  <div className="min-w-0 flex-1 select-all break-all rounded-md border px-2.5 py-1.5 font-mono text-[12px]" style={{ borderColor: "var(--border)" }}>
                    {resetLink.url}
                  </div>
                  <button type="button" className="btn-dark shrink-0 px-3 py-1.5 text-[12.5px]" onClick={copyResetLink}>
                    {resetCopied ? "コピー済" : "コピー"}
                  </button>
                </div>
                <p className="mt-2 text-[11.5px] leading-relaxed" style={{ color: "var(--muted)" }}>
                  メールが届かないときは、このリンクを本人にだけ渡してください。開くと新しいパスワードを決められます。
                  有効期限は {new Date(resetLink.expires_at).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} まで・1回限り。
                  使うと、その人の他の端末はログアウトされます。
                </p>
              </div>
            )}

            {admin && assignments && !loadFailed && (
              <div className="min-w-0 border-t border-[var(--border)] pt-3">
                <button
                  type="button"
                  className="flex min-h-11 items-center gap-1.5 text-[14px] font-semibold"
                  aria-expanded={editing}
                  onClick={() => setEditing((open) => !open)}
                >
                  <span className={editing ? "rotate-90" : undefined}><ChevronGlyph /></span>
                  配属の変更
                </button>
                {editing && (
                  <div className="flex min-w-0 flex-col gap-3">
                    <div className="flex flex-col gap-2 pt-1">
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="配属する目標・タスク"
                          value={assignGoalId}
                          onChange={(e) => setAssignGoalId(e.target.value)}
                          className="w-0 min-w-0 flex-1 rounded-lg px-3 py-2 text-[14px] focus:outline-none border"
                          style={{ background: "var(--hover)", borderColor: "var(--border)", color: "var(--foreground)" }}
                        >
                          <option value="">目標・タスクを選択…</option>
                          {goalOptions.map(({ goal, depth }) => (
                            <option key={goal.id} value={goal.id}>
                              {`${"　".repeat(depth)}${goal.emoji ? `${goal.emoji} ` : ""}${goal.name}`}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn-dark flex-none"
                          disabled={!assignGoalId || assignBusy}
                          onClick={() => void handleAssign()}
                        >
                          {assignBusy ? "配属中…" : "配属"}
                        </button>
                      </div>
                      <label className="flex items-center gap-2 text-[13px]" style={{ color: "var(--muted)" }}>
                        <input
                          type="checkbox"
                          checked={grantEdit}
                          onChange={(e) => setGrantEdit(e.target.checked)}
                        />
                        編集権限を付与
                      </label>
                    </div>
                    <h3 className="mt-2 text-[13px] font-semibold">配属中の目標・タスク（完了を含む）</h3>
                    <ul className="divide-y divide-[var(--border)]">
                      {entry?.goals.map((g) => (
                        <li key={g.id} className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openTask(g.id)}
                            className="cjk min-h-11 min-w-0 flex-1 py-2 text-left text-[14px] leading-normal hover:underline"
                          >
                            {g.status === "done" && <span className="mr-2 text-[12px] text-[var(--done-strong)]">完了</span>}
                            {g.name || "（無題）"}
                          </button>
                          <button
                            type="button"
                            className="min-h-11 shrink-0 px-2 text-[13px] font-medium text-[var(--danger)]"
                            disabled={assignBusy}
                            onClick={() => void handleUnassign(g.id)}
                          >
                            解除
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
  );
}
