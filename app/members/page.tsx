"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listMembers, listGoals, listGoalMembersAll, createInvite, removeMember, updateMember, getMe, getDoneCounts, getMemberStatus, type Me } from "../lib/addness";
import type { Member } from "../lib/db";
import type { MemberStatus } from "../lib/memberStatus";
import { useAutoRefresh } from "../lib/useAutoRefresh";
import { MemberDetail } from "./MemberDetail";
import { StatusList } from "./StatusList";
import { indexAssignments, type Assignments } from "./goalGroups";
import { Avatar, YouPill, StatPill, PersonPlusGlyph, TrophyGlyph, ChevronGlyph } from "./glyphs";

export default function MembersPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [query, setQuery] = useState("");
  const [ranking, setRanking] = useState(false);
  // ランキングの並べ方。既定は今日終えたタスクの数 (同数は名前順)
  const [rankBy, setRankBy] = useState<"today" | "week" | "points">("today");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const admin = me?.role === "admin";
  // 管理者の一覧は、振った仕事の様子を人ごとに出す (StatusList)。ランキングと、管理者以外の一覧は今までの2列のまま
  const statusView = admin && !ranking;
  // the signed-in viewer's email, lowercased — basis for per-viewer "あなた" detection
  const meEmail = me?.email?.toLowerCase();
  // a member is "you" only when both emails are present and match (case-insensitive)
  const isYou = useCallback(
    (m: Member) => !!meEmail && !!m.email && m.email.toLowerCase() === meEmail,
    [meEmail]
  );

  const [assignments, setAssignments] = useState<Assignments | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const request = useRef(0);
  const loadAssignments = useCallback(async () => {
    const current = ++request.current;
    setLoadFailed(false);
    try {
      const [tree, byGoal] = await Promise.all([listGoals({ context: true }), listGoalMembersAll()]);
      if (current === request.current) setAssignments(indexAssignments(tree, byGoal));
    } catch {
      if (current !== request.current) return;
      setAssignments(null);
      setLoadFailed(true);
    }
  }, []);
  useEffect(() => {
    if (!request.current) void loadAssignments();
  }, [loadAssignments]);

  // 今日・今週に終えたタスクの数 (タスク画面の「終えたタスク」と同じ /api/done-counts)。数はメンバー全員が全員分見られる
  const [done, setDone] = useState<Record<string, { today: number; week: number }>>({});
  const loadDone = useCallback(async () => {
    try {
      const d = await getDoneCounts();
      setDone(Object.fromEntries(d.members.map((m) => [m.email.toLowerCase(), { today: m.today, week: m.week }])));
    } catch {
      /* api() が上部のバナーで知らせる */
    }
  }, []);
  useEffect(() => {
    void loadDone();
  }, [loadDone]);
  useAutoRefresh(() => { void loadDone(); }, { intervalMs: 60000 });
  const doneOf = useCallback((m: Member) => (m.email ? done[m.email.toLowerCase()] : undefined), [done]);

  const [status, setStatus] = useState<Record<string, MemberStatus> | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const statusAt = useRef(0);
  const loadStatus = useCallback(async () => {
    statusAt.current = Date.now();
    try {
      setStatus(await getMemberStatus());
      setStatusFailed(false);
    } catch {
      setStatusFailed(true);
    }
  }, []);
  useEffect(() => {
    if (admin) void loadStatus();
  }, [admin, loadStatus]);
  // 会社の未完了を全部読むので、AI が続けて書き込んでいる間も取り直しは30秒に1回まで
  useAutoRefresh(() => { if (Date.now() - statusAt.current >= 30000) void loadStatus(); }, { intervalMs: 60000, enabled: admin });

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { user } = await getMe();
        if (alive) setMe(user);
      } catch {
        /* tolerate; treat as non-admin */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const reload = useCallback(async () => {
    try {
      const rows = await listMembers();
      setMembers(rows);
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);


  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q ? members.filter((m) => m.name.toLowerCase().includes(q)) : members;
    if (ranking) {
      // 順位を付けるので「あなた」を先頭に浮かせない
      const score = (m: Member) => (rankBy === "points" ? m.points : (doneOf(m)?.[rankBy] ?? 0));
      return [...base].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name, "ja"));
    }
    if (!meEmail) return base;
    // float the current viewer to the top by email match (stable for everyone else)
    return [...base].sort((a, b) => Number(isYou(b)) - Number(isYou(a)));
  }, [members, query, meEmail, isYou, ranking, rankBy, doneOf]);

  const selected = useMemo(
    () => members.find((m) => m.id === selectedId) ?? null,
    [members, selectedId]
  );

  const submitInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const { url } = await createInvite(inviteEmail.trim() || undefined, inviteRole);
      setInviteUrl(url);
      setInviteCopied(false);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const copyInviteUrl = () => {
    if (!inviteUrl) return;
    try {
      navigator.clipboard?.writeText(inviteUrl);
    } catch {
      /* clipboard unavailable */
    }
    setInviteCopied(true);
    setTimeout(() => setInviteCopied(false), 1500);
  };

  const handleRemove = async (id: string) => {
    try {
      await removeMember(id);
      setSelectedId((cur) => (cur === id ? null : cur));
      await reload();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleRole = async (m: Member) => {
    const next = m.role === "Admin" ? "None" : "Admin";
    try {
      await updateMember(m.id, { role: next });
      await reload();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    // 高さは main に合わせる (h-screen だと上のバーの分はみ出し、下のナビに最後の行が隠れていた)
    <div className="flex flex-1 min-h-0 h-full" style={{ background: "var(--app-bg)" }}>
      {/* LEFT: list pane */}
      <aside
        className={`${
          selected ? "hidden md:flex" : "flex"
        } w-full ${statusView ? (selected ? "md:hidden" : "") : "md:w-[440px] md:shrink-0 border-r"} flex-col min-h-0`}
        style={{ background: "var(--background)", borderColor: "var(--border)" }}
      >
        {/* header: title + viewer role */}
        <div
          className="flex items-center justify-between gap-3 px-4 pt-4 pb-3 border-b"
          style={{ borderColor: "var(--border)" }}
        >
          <h1 className="text-[16px] font-semibold leading-none" style={{ color: "var(--foreground)" }}>
            メンバー
          </h1>
          <span
            className="inline-flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            あなた: {admin ? "管理者" : "メンバー"}
          </span>
        </div>

        {/* toolbar: search + actions */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b" style={{ borderColor: "var(--border)" }}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="メンバーを検索"
            className="min-w-0 flex-1 rounded-lg px-3 py-2 text-[15px] focus:outline-none border"
            style={{ background: "var(--hover)", borderColor: "var(--border)", color: "var(--foreground)" }}
          />
          {admin && (
            <button
              type="button"
              className={`chip flex-none${inviteOpen ? " active" : ""}`}
              onClick={() => setInviteOpen((v) => !v)}
            >
              <PersonPlusGlyph />
              招待
            </button>
          )}
          <button
            type="button"
            className={`chip flex-none${ranking ? " active" : ""}`}
            onClick={() => { setRanking((v) => !v); if (admin) setSelectedId(null); }}
          >
            <TrophyGlyph />
            ランキング
          </button>
        </div>

        {ranking && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b text-[12px]" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
            並べ方
            <div className="tab-seg" role="tablist" aria-label="ランキングの並べ方">
              {([["today", "今日終えた数"], ["week", "今週終えた数"], ["points", "達成ポイント"]] as const).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={rankBy === k} className={rankBy === k ? "active" : ""} onClick={() => setRankBy(k)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* invite form */}
        {admin && inviteOpen && (
          <form
            onSubmit={submitInvite}
            className="flex flex-col gap-2 px-4 py-3 border-b"
            style={{ borderColor: "var(--border)", background: "var(--hover)" }}
          >
            <input
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="メールアドレス（任意）"
              type="email"
              className="rounded-lg px-3 py-2 text-[15px] focus:outline-none border"
              style={{ background: "var(--background)", borderColor: "var(--border)", color: "var(--foreground)" }}
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as "member" | "admin")}
              className="rounded-lg px-3 py-2 text-[15px] focus:outline-none border"
              style={{ background: "var(--background)", borderColor: "var(--border)", color: "var(--foreground)" }}
            >
              <option value="member">メンバー</option>
              <option value="admin">管理者</option>
            </select>
            <div className="flex justify-end">
              <button type="submit" className="btn-dark" disabled={submitting}>
                {submitting ? "作成中…" : "招待リンクを作成"}
              </button>
            </div>

            {inviteUrl && (
              <div className="flex flex-col gap-1.5">
                <div
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                  style={{ background: "var(--background)", borderColor: "var(--border)" }}
                >
                  <div className="min-w-0 flex-1 select-all break-all font-mono text-[12px]" style={{ color: "var(--foreground)" }}>
                    {inviteUrl}
                  </div>
                  <button type="button" className="chip flex-none" onClick={copyInviteUrl}>
                    {inviteCopied ? "コピー済" : "コピー"}
                  </button>
                </div>
                <p className="text-[12px]" style={{ color: "var(--muted)" }}>
                  リンクを共有してください。相手が登録するとメンバーに追加されます。
                </p>
              </div>
            )}
          </form>
        )}

        {error && (
          <div className="px-4 py-2 text-[12px]" style={{ color: "var(--danger)" }}>
            {error}
          </div>
        )}

        {loadFailed && (
          <div role="alert" className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px]">
            担当している目標を読み込めませんでした。
            <button type="button" className="chip" onClick={() => void loadAssignments()}>再読み込み</button>
          </div>
        )}

        {/* member rows */}
        <div className="flex-1 min-h-0 overflow-y-auto pb-24 md:pb-0">
          {statusView ? (
            <StatusList members={filtered} status={status} failed={statusFailed} onReload={() => void loadStatus()} isYou={isYou} onManage={setSelectedId} />
          ) : filtered.length === 0 ? (
            <div className="px-4 py-6 text-[14px]" style={{ color: "var(--muted)" }}>
              メンバーがいません
            </div>
          ) : (
            filtered.map((m, i) => {
              const active = m.id === selectedId;
              const entry = assignments?.byMember.get(m.id);
              const goals = entry?.groups.flatMap((group) => group.goals) ?? [];
              const count = rankBy === "points" ? m.points : doneOf(m)?.[rankBy];
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedId(m.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors"
                  style={{ background: active ? "var(--selected)" : "transparent" }}
                  onMouseEnter={(e) => {
                    if (!active) (e.currentTarget as HTMLButtonElement).style.background = "var(--hover)";
                  }}
                  onMouseLeave={(e) => {
                    if (!active) (e.currentTarget as HTMLButtonElement).style.background = "transparent";
                  }}
                >
                  {ranking && (
                    <span
                      className="w-6 flex-none text-center text-[13px] font-semibold tabular-nums"
                      style={{ color: i < 3 ? "var(--accent)" : "var(--muted-soft)" }}
                    >
                      #{i + 1}
                    </span>
                  )}
                  <Avatar member={m} size={40} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="cjk min-w-0 font-medium text-[var(--foreground)]">{m.name}</span>
                      {isYou(m) && <YouPill />}
                      {ranking && (
                        <StatPill>
                          {rankBy === "points" ? "達成ポイント" : rankBy === "week" ? "今週完了" : "今日完了"}
                          {count == null ? "—" : rankBy === "points" ? count : `${count}件`}
                        </StatPill>
                      )}
                    </div>
                    <div className="flex items-end gap-1.5 text-[13px] leading-normal text-[var(--muted)]">
                      {loadFailed ? "担当を取得できません" : !assignments ? "読み込み中…" : !goals.length ? (
                        admin ? "担当なし" : "見える範囲に担当なし"
                      ) : (
                        <>
                          <span className="min-w-0">
                            {goals.slice(0, 2).map((g) => (
                              <span key={g.id} className="block truncate" title={g.name}>{g.name || "（無題）"}</span>
                            ))}
                          </span>
                          {goals.length > 2 && <span className="shrink-0 text-[12px]">ほか{goals.length - 2}件</span>}
                        </>
                      )}
                    </div>
                  </div>
                  <span className="flex-none" style={{ color: "var(--muted-soft)" }}>
                    <ChevronGlyph />
                  </span>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* RIGHT: detail pane */}
      <section
        className={`${
          selected ? "flex" : statusView ? "hidden" : "hidden md:flex"
        } min-w-0 flex-1 min-h-0 flex-col`}
        style={{ background: "var(--background)" }}
      >
        {!selected ? (
          <div className="flex flex-1 items-center justify-center text-[15px]" style={{ color: "var(--muted)" }}>
            一覧からメンバーを選択してください
          </div>
        ) : (
          <MemberDetail
            key={selected.id}
            member={selected}
            assignments={assignments}
            loadFailed={loadFailed}
            loadAssignments={loadAssignments}
            admin={!!admin}
            isYou={isYou(selected)}
            done={doneOf(selected)}
            onError={setError}
            onRemove={() => void handleRemove(selected.id)}
            onToggleRole={() => void toggleRole(selected)}
            onBack={() => { setSelectedId(null); if (admin) void loadStatus(); }}
            backOnDesktop={statusView}
          />
        )}
      </section>
    </div>
  );
}
