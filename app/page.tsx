"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  listGoals,
  createGoal,
  createChild,
  archiveGoal,
  moveGoal,
  listGoalMembersAll,
  getMe,
  getMyTasks,
  getBoardDelta,
  toggleItemDone,
  setItemStarted,
  type GoalMember,
  type MyTask,
} from "./lib/addness";
import type { Goal } from "./lib/db";
import { useAutoRefresh } from "./lib/useAutoRefresh";
import { asFull, boardGeneration, expireBoard, clearBoardCache, needsFullFetch, getBoardCache, getBoardView, mergeRecent, patchBoardGoal, saveBoardView, setBoardCache, type Board } from "./lib/boardCache";
import { useRowFx } from "./lib/useRowFx";
import BoardSummary from "./components/BoardSummary";
import WelcomeSetup from "./components/WelcomeSetup";
import { ItemRow } from "./components/tasks/ItemRow";
import { daysUntil, useIndent, countChildren, buildItemTree, pruneToAssigned, type DropPos, type DropHint } from "./components/tasks/tree";

// 見える範囲の上の親 (context) は名前だけ・閲覧のみ。招待の範囲で全体表示の人でも触れないようにする
function splitContext(visible: Goal[], operableIn: Set<string> | null): { visible: Goal[]; operable: Set<string> | null } {
  const ctxIds = new Set(visible.filter((it) => it.context).map((it) => it.id));
  if (ctxIds.size === 0) return { visible, operable: operableIn };
  return { visible, operable: new Set((operableIn ? [...operableIn] : visible.map((it) => it.id)).filter((id) => !ctxIds.has(id))) };
}

// 控え (全件) から、この人に見せるツリーを作る
const boardView = (b: Board): { visible: Goal[]; operable: Set<string> | null } =>
  b.mine ? pruneToAssigned(b.all, new Set(b.mine)) : { visible: b.all, operable: null };

export default function TasksPage() {
  const router = useRouter();
  // 前に開いた一覧の控え。あれば「読み込み中…」を挟まずそのまま出す
  const [saved] = useState(() => {
    const b = getBoardCache();
    return b ? { b, v: getBoardView(), ...splitContext(boardView(b).visible, boardView(b).operable) } : null;
  });
  const indent = useIndent();
  const [admin, setAdmin] = useState<boolean | null>(saved ? saved.b.admin : null);
  // 新規登録の直後 (/?welcome=1。login/page.tsx が付ける) に「はじめの設定（おすすめ）」を出す。
  // ゴールがまだ無い管理者には、空の画面の中に同じものを出す
  const [welcome, setWelcome] = useState(false);
  useEffect(() => setWelcome(new URLSearchParams(window.location.search).get("welcome") === "1"), []);
  const closeWelcome = () => {
    setWelcome(false);
    const u = new URL(window.location.href);
    u.searchParams.delete("welcome");
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
  };
  const [myEmail, setMyEmail] = useState<string | null>(saved?.b.email ?? null);
  const [scoped, setScoped] = useState(saved?.b.scoped ?? false); // task-scoped member: sees their subtree
  const [items, setItems] = useState<Goal[]>(saved?.visible ?? []);
  const [members, setMembers] = useState<Record<string, GoalMember[]>>(saved?.b.members ?? {});
  const [loading, setLoading] = useState(!saved);
  const [creating, setCreating] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(saved?.v?.collapsed ?? new Set());
  const [operableIds, setOperableIds] = useState<Set<string> | null>(saved?.operable ?? null); // null = full editor view
  const [dragId, setDragId] = useState<string | null>(null); // row being dragged
  const [dropHint, setDropHint] = useState<DropHint>(null); // active drop indicator
  const seededCollapse = useRef<"none" | "active" | "full">(saved?.v ? "full" : "none");
  const toggleCollapse = (id: string) =>
    setCollapsed((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // Apply a computed view (full tree or pruned member view). On the first load,
  // seed the collapsed set so the tree opens closed — but keep the ancestor
  // context chain expanded (only collapse operable parents) so an assigned
  // member can immediately see their item and what it connects to.
  // `activeOnly` = the first, done-less list. When the full list lands after it,
  // only the done parents are added to the collapsed set, so rows the viewer
  // already opened in the meantime stay open.
  const applyView = (visible: Goal[], operableIn: Set<string> | null, activeOnly = false) => {
    const { operable } = splitContext(visible, operableIn);
    setItems(visible);
    setOperableIds(operable);
    if (seededCollapse.current === "full" || visible.length === 0) return;
    if (activeOnly && seededCollapse.current === "active") return;
    const parents = new Set<string>();
    for (const it of visible) {
      const p = it.parent_goal_id;
      if (p && (operable == null || operable.has(p))) parents.add(p);
    }
    if (seededCollapse.current === "none") {
      setCollapsed(parents);
    } else {
      const done = new Set(visible.filter((it) => it.status === "done").map((it) => it.id));
      setCollapsed((prev) => {
        const n = new Set(prev);
        for (const p of parents) if (done.has(p)) n.add(p);
        return n;
      });
    }
    seededCollapse.current = activeOnly ? "active" : "full";
  };

  const shown = useRef(saved?.b ?? null); // いま画面に出している控え
  const showBoard = () => {
    const b = getBoardCache();
    if (!b) return;
    shown.current = b;
    const v = boardView(b);
    applyView(v.visible, v.operable);
    setMembers(b.members);
  };

  // 取り直し。ふだんは変わりやすい分 (未完了 + この1日の完了) だけを取って手元に重ねる。
  // 走っている間に来た分は、終わってからもう1回。画面で押した結果より古い返事は捨てる。
  const sync = useRef({ busy: false, again: null as null | { full: boolean }, edits: 0, writing: 0 });
  const refresh = async (full = false): Promise<void> => {
    const s = sync.current;
    if (s.busy) { s.again = { full: full || !!s.again?.full }; return; }
    const b = getBoardCache();
    if (!b) return;
    s.busy = true;
    // 別のタブで会社や利用者が切り替わっていたら、前の一覧と混ぜずに丸ごと開き直す
    const switched = (d: { view: string } | null) => {
      if (!d || !b.view || d.view === b.view) return false;
      clearBoardCache(); window.location.reload(); return true;
    };
    const edits = s.edits;
    const gen = boardGeneration();
    const needFull = full || needsFullFetch(b);
    try {
      const mineP = b.mine ? getMyTasks().then((ts) => ts.map((t) => t.id)) : Promise.resolve(null);
      mineP.catch(() => {});
      let next: Pick<Board, "all" | "members" | "hash" | "fullAt"> | null = null;
      if (needFull) {
        const [d, all, members] = await Promise.all([getBoardDelta(b.hash), listGoals({ context: true }), listGoalMembersAll()]);
        if (switched(d)) return;
        next = asFull(all, members);
      } else {
        const d = await getBoardDelta(b.hash);
        if (switched(d)) return;
        if (d) next = { all: mergeRecent(b.all, d.goals), members: { ...b.members, ...Object.fromEntries(d.goals.map((g) => [g.id, d.members[g.id] ?? []])) }, hash: d.hash, fullAt: b.fullAt };
      }
      if (next) {
        const mine = await mineP;
        if (s.edits !== edits || s.writing > 0) { s.again = { full: needFull || !!s.again?.full }; }
        else {
          // 待っている間にログアウトしていたら入れない
          const now = getBoardCache();
          if (!now || gen !== boardGeneration()) return;
          // 差分を待つ間に「次は全件」の印が付いていたら消さない
          setBoardCache({ ...b, ...next, fullAt: needFull ? next.fullAt : now.fullAt, mine });
          showBoard();
        }
      } else if (getBoardCache() !== shown.current) showBoard(); // 離れている間に、前の画面の書き込みが控えだけ進めていた
    } catch { /* 前の表示を残す。失敗は api() が上部のバナーで知らせる */ }
    finally { s.busy = false; }
    if (s.again && s.writing === 0) { const again = s.again; s.again = null; await refresh(again.full); }
  };
  // 押した結果をすぐ一覧に出し、書き終えてから取り直す
  const edit = async (id: string | null, patch: Partial<Goal> | null, write: () => Promise<unknown>, full = false) => {
    const s = sync.current;
    s.edits += 1; s.writing += 1;
    if (id) { patchBoardGoal(id, patch); showBoard(); }
    // 失敗したら全件で取り直す。先に画面へ出した変更は、差分だけでは元に戻らないことがある
    try { await write(); } catch { full = true; }
    finally { s.edits += 1; s.writing -= 1; }
    const needFull = full || !!s.again?.full;
    s.again = null;
    if (needFull) expireBoard(); // 通信切れで取り直しも失敗したとき、次も全件にする
    await refresh(needFull);
  };

  useEffect(() => {
    let alive = true;
    // 控えから出したときは、変わった分だけ裏で取り直す
    if (saved) { void refresh(); return; }
    (async () => {
      try {
        setLoading(true);
        // the tree and its assignees don't depend on who we are — start them now
        // and let /api/auth/me resolve in parallel (it used to gate everything)
        // 完了は全体の9割 (2026-10 時点で2,600件超・一覧の大半のバイト数)。未完了だけを
        // 先に取って描き、完了込みの全体は裏で追いかけて差し替える。
        const activeP = listGoals({ activeOnly: true, context: true }).catch(() => null);
        const goalsP = listGoals({ context: true }).catch(() => null);
        const membersP = listGoalMembersAll().catch(() => null);
        const me = await getMe().catch(() => ({ user: null, needsBootstrap: false, scopeGoalId: null, view: null }));
        const isAdmin = me?.user?.role === "admin";
        const isScoped = !!me?.scopeGoalId;
        if (!alive) return;
        setAdmin(isAdmin); setScoped(isScoped); setMyEmail(me?.user?.email ?? null);
        // admins / scoped editors see the full tree (and can mutate it). Plain
        // members see only their assigned items + the ancestor chain showing what
        // those connect to (read-only context); unrelated branches are dropped.
        // admins / scoped: assignees don't depend on the id list, so fetch them in
        // parallel with the tree instead of after it
        const mineP = !isAdmin && !isScoped ? getMyTasks().catch(() => [] as MyTask[]) : null;
        const view = async (all: Goal[]) => {
          if (!mineP) return { visible: all, operable: null };
          const mine = await mineP;
          return pruneToAssigned(all, new Set(mine.map((t) => t.id)));
        };
        let fullApplied = false;
        void activeP.then(async (active) => {
          if (!active) return;
          const v = await view(active);
          if (!alive || fullApplied) return;
          applyView(v.visible, v.operable, true);
          setLoading(false);
        });
        // 全体の取得に失敗したら、先に出した未完了のツリーは消さずに残す (失敗はバナーが出る)
        const got = await goalsP;
        const all = got ?? (await activeP) ?? [];
        if (!alive) return;
        const { visible, operable } = await view(all);
        if (!alive) return;
        fullApplied = true;
        applyView(visible, operable);
        setLoading(false); // render the tree immediately; holder avatars stream in after
        // holder avatars — one batched request, background, non-blocking
        const byGoal = await membersP;
        if (!alive) return;
        if (byGoal) setMembers(byGoal);
        const mine = mineP ? (await mineP).map((t) => t.id) : null;
        // 取れなかったものがあれば、次の取り直しで全件を取る (fullAt = 0)
        setBoardCache({ admin: isAdmin, scoped: isScoped, email: me?.user?.email ?? null, view: me?.view ?? null, all, mine, members: byGoal ?? {}, hash: null, fullAt: got && byGoal ? Date.now() : 0 });
        // 読み込み中に押された分は、古い返事で戻っているかもしれないので取り直す
        if (sync.current.edits > 0) void refresh();
      } catch {
        /* env not set yet / network — stay tolerant */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // 開いたときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 戻ってきたときに同じ所から見られるよう、この画面が外れる瞬間の位置を覚えておく。
  // useLayoutEffect の片付けは中身が消える前に走るので、まだ元の位置が読める。戻すのは AppShell
  useLayoutEffect(() => () => {
    const main = document.querySelector("main");
    if (main) saveBoardView({ scroll: main.scrollTop });
  }, []);

  // keep the tree fresh (other devices / AI via MCP) on focus + interval
  useAutoRefresh(() => { void refresh(); }, { enabled: admin !== null });

  const stats = useMemo(() => countChildren(items), [items]);

  // 完了を出しているタスクの id。行ごとに持つので、見たいところだけ開ける。
  const [doneShown, setDoneShown] = useState<Set<string>>(saved?.v?.doneShown ?? new Set());
  // 完了した子を1件以上持つタスク = 「完了を表示」を出せる行
  const doneParents = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, st] of stats) if (st.done > 0) ids.add(id);
    return ids;
  }, [stats]);
  useEffect(() => { if (seededCollapse.current === "full") saveBoardView({ collapsed, doneShown }); }, [collapsed, doneShown]);
  const showDone = doneShown.size > 0; // 上のトグルの見た目 (1件でも出していれば ON)
  // 押した直後の手応え。完了にした行は取り消し線で1秒ほど見せてから消え、開始した行は一瞬光る
  // (押した行がすぐ消えると効いたのか・何を消したのかが分からない。11/3 黒崎)
  const { fresh: recentlyDone, markDone, markStarted, rowClass: fxRowClass } = useRowFx();

  const toggleDoneChildren = (id: string) =>
    setDoneShown((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try { localStorage.setItem("kk:showDone", next.size >= doneParents.size && doneParents.size > 0 ? "1" : "0"); } catch { /* private mode */ }
      return next;
    });

  // 上のトグルは一括切り替え。全部出す / 全部しまう。
  const toggleShowDone = () => {
    setDoneShown((prev) => {
      const next = prev.size > 0 ? new Set<string>() : new Set(doneParents);
      try { localStorage.setItem("kk:showDone", next.size > 0 ? "1" : "0"); } catch { /* private mode */ }
      return next;
    });
  };
  // 前回「全部表示」で終えていたら、読み込み後にその状態へ戻す
  const restoredDone = useRef(!!saved?.v);
  useEffect(() => {
    if (restoredDone.current || doneParents.size === 0) return;
    restoredDone.current = true;
    try { if (localStorage.getItem("kk:showDone") === "1") setDoneShown(new Set(doneParents)); } catch { /* private mode */ }
  }, [doneParents]);

  // ツリーに出すのは、生きている親にぶら下がっていて、かつその親で「表示」に
  // している完了だけ。親のいない完了 (階層化される前に作られた分が2000件以上ある)
  // を混ぜると最上位が完了で埋まって、今やることが読めなくなる。
  const shownItems = useMemo(() => {
    const alive = items.filter((it) => it.status !== "done" || recentlyDone.has(it.id));
    if (doneShown.size === 0) return alive;
    const included = new Set(alive.map((it) => it.id));
    const pending = items.filter((it) => it.status === "done" && it.parent_goal_id != null);
    // 親が入っていて、その親が「表示」のときだけ足す。最上位へは浮かない
    for (let pass = 0; pass < 40; pass++) {
      let added = false;
      for (const it of pending) {
        if (included.has(it.id)) continue;
        const p = it.parent_goal_id!;
        if (included.has(p) && doneShown.has(p)) { included.add(it.id); added = true; }
      }
      if (!added) break;
    }
    return items.filter((it) => included.has(it.id));
  }, [items, doneShown, recentlyDone]);

  const tree = useMemo(() => buildItemTree(shownItems), [shownItems]);
  // ツリーに出ない完了 (親のいない単発の完了タスク)。常に畳んだまま下に置く
  const doneItems = useMemo(
    () => items.filter((it) => it.status === "done" && !it.parent_goal_id),
    [items]
  );
  // トグルの横に出す件数 = ツリーに出せる完了の数
  const doneCount = useMemo(
    () => items.filter((it) => it.status === "done" && it.parent_goal_id != null).length,
    [items]
  );
  // deadline within a week (or already overdue), soonest first
  // 「期限が近い」に出す範囲。7日にすると同じ期日のゴールが一度に並んで、本当に
  // 今日明日のものが埋もれる。手前の3日だけにして、期限切れは日数に関係なく残す。
  const DEADLINE_SOON_DAYS = 3;
  const upcomingDeadlines = useMemo(
    () =>
      items
        .filter((it) => it.deadline && it.status === "active" && (members[it.id] ?? []).some((m) => m.is_you))
        .map((it) => ({ ...it, daysLeft: daysUntil(it.deadline!) }))
        .filter((it) => it.daysLeft <= DEADLINE_SOON_DAYS)
        .sort((a, b) => a.daysLeft - b.daysLeft),
    [items, members]
  );

  const handleCreate = async () => {
    if (creating) return;
    try {
      setCreating(true);
      const goal = await createGoal("");
      router.push(`/goals/${goal.id}`);
    } catch {
      setCreating(false);
    }
  };

  const handleAddChild = async (parentId: string) => {
    try {
      const child = await createChild(parentId);
      router.push(`/goals/${child.id}`);
    } catch {
      await refresh();
    }
  };

  const handleArchive = async (id: string) => {
    if (!window.confirm("このタスクを削除しますか?")) return;
    await edit(null, null, () => archiveGoal(id), true);
  };

  const handleToggleDone = async (id: string, done: boolean) => {
    markDone(id, done);
    await edit(id, { status: done ? "done" : "active" }, () => toggleItemDone(id, done));
  };

  const handleStart = async (id: string, started: boolean) => {
    markStarted(id, started);
    // 停止は待たずに消す。開始の印は「誰が」が要るので、書き終えてから出す
    await edit(started ? null : id, { started_at: null }, () => setItemStarted(id, started));
  };

  const handleMove = async (id: string, newParentId: string | null, beforeId: string | null = null) => {
    await edit(null, null, () => moveGoal(id, newParentId, beforeId), true);
  };

  // ---- drag & drop reordering / re-parenting ----
  const onDragStartRow = (id: string) => setDragId(id);
  const onDragEndRow = () => { setDragId(null); setDropHint(null); };
  const onDragOverRow = (id: string, pos: DropPos) =>
    setDropHint((h) => (h && h.id === id && h.pos === pos ? h : { id, pos }));
  const onDropRow = () => {
    const dragged = dragId;
    const hint = dropHint;
    setDragId(null);
    setDropHint(null);
    if (!dragged || !hint || dragged === hint.id) return;
    const byId = new Map(items.map((g) => [g.id, g]));
    const target = byId.get(hint.id);
    if (!target) return;
    let newParentId: string | null;
    let beforeId: string | null = null;
    if (hint.pos === "inside") {
      newParentId = target.id; // nest as a child (appended to the end)
    } else {
      newParentId = target.parent_goal_id ?? null;
      const sibs = items
        .filter((g) => (g.parent_goal_id ?? null) === newParentId && g.status !== "archived")
        .sort((a, b) => a.order_idx - b.order_idx);
      const tIdx = sibs.findIndex((s) => s.id === target.id);
      beforeId = hint.pos === "before" ? target.id : sibs[tIdx + 1]?.id ?? null;
    }
    // client-side cycle guard: never drop a node into its own subtree
    let cur: string | null = newParentId;
    while (cur) {
      if (cur === dragged) return;
      cur = byId.get(cur)?.parent_goal_id ?? null;
    }
    void handleMove(dragged, newParentId, beforeId);
  };

  return (
    <div className="min-h-full bg-white">
      <div className="max-w-3xl lg:max-w-[1360px] mx-auto px-4 md:px-10 py-9 pb-24 md:pb-12">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-1">
          <h1 className="text-[22px] font-bold">タスク</h1>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href="/templates" className="chip" title="型 (入力値 + 資料 + タスクの木) からゴールを作って振る">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.5" /></svg>
              <span className="hidden md:inline">型から作る</span><span className="md:hidden">型</span>
            </Link>
            <button
              type="button"
              onClick={toggleShowDone}
              className={`chip${showDone ? " chip-done-on" : ""}`}
              aria-pressed={showDone}
              title={showDone ? "すべてのタスクの完了を隠す" : "すべてのタスクの完了をその場に表示する"}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>
              <span className="hidden md:inline">{showDone ? "完了を全部隠す" : "完了を全部表示"}</span><span className="md:hidden">{showDone ? "完了を隠す" : "完了"}</span>
              {doneCount > 0 && <span className="opacity-70">{doneCount}</span>}
            </button>
            {admin && (
              <button onClick={handleCreate} className="btn-dark shrink-0" disabled={creating}>
                + 新規ゴール
              </button>
            )}
          </div>
        </div>
        <p className="text-[13px] text-[var(--muted)] mb-6 cjk">
          {admin
            ? "番号付きのゴールと、その下のタスク（クリックで中へ）"
            : "あなたのタスク"}
        </p>

        <BoardSummary myEmail={myEmail} deadlines={upcomingDeadlines} />

        {/* 登録直後。ゴールが無い管理者は下の空の画面に同じものが出るので、ここでは出さない */}
        {welcome && admin !== null && !loading && !(admin && tree.length === 0 && doneItems.length === 0) && (
          <div className="mb-6">
            <WelcomeSetup onClose={closeWelcome} />
          </div>
        )}

        <div className="min-w-0">
        {admin === null || loading ? (
          <div className="py-8 text-[14px] text-[var(--muted)]">読み込み中…</div>
        ) : tree.length === 0 && doneItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center gap-4 py-20">
            <span className="w-12 h-12 rounded-2xl border-2 border-dashed flex items-center justify-center" style={{ borderColor: "var(--border-strong)", color: "var(--muted-soft)" }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" /></svg>
            </span>
            {admin ? (
              <>
                <p className="text-[15px] text-[var(--muted-soft)] cjk max-w-sm">
                  まだゴールがありません。最初のゴールを作成しましょう。
                </p>
                <button onClick={handleCreate} className="btn-dark" disabled={creating}>
                  + ゴールを作成
                </button>
                <div className="mt-6 w-full max-w-xl">
                  <WelcomeSetup />
                </div>
              </>
            ) : (
              <p className="text-[15px] text-[var(--muted-soft)] cjk max-w-sm">
                まだタスクがありません。管理者からタスクをもらってください。
              </p>
            )}
          </div>
        ) : (
          <>
            {tree.length > 0 && (
              <div className="card px-3 md:px-5 py-1 divide-y divide-[var(--border)]">
                {tree.map((n, i) => (
                  <ItemRow
                    key={n.id}
                    node={n}
                    depth={0}
                    index={i + 1}
                    indent={indent}
                    members={members}
                    stats={stats}
                    doneShown={doneShown}
                    onToggleDoneChildren={toggleDoneChildren}
                    collapsed={collapsed}
                    canEdit={admin === true || scoped}
                    operableIds={operableIds}
                    parentId={null}
                    outdentTargetId={undefined}
                    indentTargetId={i > 0 ? tree[i - 1].id : undefined}
                    dragId={dragId}
                    dropHint={dropHint}
                    onToggleCollapse={toggleCollapse}
                    onOpen={(id) => router.push(`/goals/${id}`)}
                    onAddChild={handleAddChild}
                    onArchive={handleArchive}
                    onToggleDone={handleToggleDone}
                    onStart={handleStart}
                    rowFxClass={(n) => fxRowClass(n.id, !!n.parent_goal_id && doneShown.has(n.parent_goal_id))}
                    onMove={handleMove}
                    onDragStartRow={onDragStartRow}
                    onDragEndRow={onDragEndRow}
                    onDragOverRow={onDragOverRow}
                    onDropRow={onDropRow}
                  />
                ))}
              </div>
            )}

            {/* ゴールにぶら下がっていない完了。ツリーに出しても位置が無く、数だけ多いので
                ここに畳んで置く。ゴールの中の完了は「完了を表示」でその場に出る */}
            {doneItems.length > 0 && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => setDoneOpen((v) => !v)}
                  className="flex items-center gap-1.5 w-full text-left text-[13px] font-semibold text-[var(--muted)] hover:text-[var(--foreground)] transition-colors py-1.5 cjk"
                  aria-expanded={doneOpen}
                >
                  <svg
                    viewBox="0 0 16 16"
                    className="w-3 h-3 flex-shrink-0 transition-transform"
                    style={{ transform: doneOpen ? "rotate(90deg)" : "none" }}
                    fill="currentColor"
                  >
                    <path d="M6 3l5 5-5 5V3z" />
                  </svg>
                  完了（どのゴールにも紐づいていない）({doneItems.length})
                </button>

                {doneOpen && (
                  <div className="card px-3 md:px-5 py-1 divide-y divide-[var(--border)] mt-1.5">
                    {doneItems.map((it) => {
                      const st = stats.get(it.id);
                      return (
                      <div key={it.id} className="done-row flex items-center gap-2.5 py-2 rounded-lg">
                        {/* 緑のチェック → 押すと未完了に戻る */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleDone(it.id, false);
                          }}
                          className="w-5 h-5 shrink-0 rounded-md border flex items-center justify-center transition-colors"
                          style={{ background: "var(--done)", borderColor: "var(--done)" }}
                          aria-label="未完了に戻す"
                          title="未完了に戻す"
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M20 6L9 17l-5-5" />
                          </svg>
                        </button>
                        {/* name → drill in */}
                        <button
                          type="button"
                          onClick={() => router.push(`/goals/${it.id}`)}
                          className="min-w-0 break-words text-left text-[14px] cjk hover:underline done-label"
                        >
                          {it.emoji && <span className="mr-1.5">{it.emoji}</span>}
                          {it.name || "（無題）"}
                        </button>
                        {st && st.total > 0 && (
                          <span className={`done-badge shrink-0 ${st.done === st.total ? "is-all" : st.done === 0 ? "is-none" : ""}`}>
                            完了 {st.done}/{st.total}
                          </span>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
        </div>
      </div>
    </div>
  );
}
