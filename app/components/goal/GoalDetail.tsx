"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { openBoard, openTask } from "../../lib/openTask";
import { getGoal, updateGoal, archiveGoal, createResource, getMe, listMembers, createChild, toggleItemDone, setItemStarted, getGoalBundle, openGoalBundle, cachedGoalBundle, prefetchGoalBundle, warmGoalBundle, createTemplateFromGoal, uploadFile, UPLOAD_LIMIT_BYTES, type GoalBundle, type TaskStep } from "../../lib/addness";
import type { Goal, Resource, Member, ChatMessage } from "../../lib/db";
import type { Me, GoalMember } from "../../lib/addness";
import AgentLaunch from "../../components/AgentLaunch";
import { TALK_URL } from "../../lib/talkUrl";
import { talkEntry } from "../../lib/talkEntry";
import AutoGrowTextarea from "../../components/AutoGrowTextarea";
import { I } from "../../components/goal/Icon";
import { SubTree } from "../../components/goal/SubTree";
import { ResourceItem } from "../../components/goal/ResourceItem";
import { CommentsPanel } from "../../components/goal/CommentsPanel";
import { AssignPanel } from "../../components/goal/AssignPanel";
import { MetaSection } from "../../components/goal/MetaSection";
import { KataPanel } from "../../components/goal/KataPanel";
import { InheritedResources } from "../../components/goal/InheritedResources";
import { StepsPanel } from "../../components/goal/StepsPanel";
import { AiBadge, AiLine, AiOpenButton, AiStateBadge } from "../../components/AiMark";
import { aiRow, waitFirst } from "../../lib/aiRow";
import { personKeys } from "../../lib/ball";
import { InProgressBadge, StartButton, TaskCheck, isInProgress } from "../../components/InProgress";
import { Assignees } from "../../components/Assignees";
import { boardPreview } from "../../lib/boardCache";
import { useAutoRefresh } from "../../lib/useAutoRefresh";
import { useRowFx } from "../../lib/useRowFx";
import { isShelved } from "../../lib/shelve";
import { ShelvedToggle } from "../../components/ShelvedToggle";

const PLACEHOLDER = "ここをタップして、達成したいゴールを入力しましょう！";

export default function GoalDetail({ id }: { id: string }) {
  const router = useRouter();
  const [goal, setGoal] = useState<Goal | null>(null);
  const [title, setTitle] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [resources, setResources] = useState<Resource[]>([]);
  const [late, setLate] = useState(false); // 先出しのあとから中身が入った画面。差し込む分は跳ねさせずに広げる
  const [partial, setPartial] = useState(false); // 一覧の控えから先に出している間 (基準・現状・コメント・手順はまだ無い)
  const [showMeta, setShowMeta] = useState(false);
  const [showResources, setShowResources] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [assignees, setAssignees] = useState<GoalMember[]>([]);
  const [members, setMembers] = useState<Member[]>([]);

  // recursive child items (subtasks == child goals)
  const [ancestors, setAncestors] = useState<{ id: string; name: string; context?: boolean }[]>([]);
  const [children, setChildren] = useState<Goal[]>([]);
  const [steps, setSteps] = useState<TaskStep[]>([]);
  const [showDoneChildren, setShowDoneChildren] = useState(false);
  const [showShelved, setShowShelved] = useState(false);
  // 押した直後の手応え。完了にした子タスクは取り消し線で1秒ほど見せてから消え、開始した行は一瞬光る
  // (押した行がすぐ消えると「効いたのか・何を消したのか」が分からない。11/3 黒崎)
  const { fresh: recentlyDone, markDone, markStarted, rowClass: fxRowClass } = useRowFx();
  const [childAssignees, setChildAssignees] = useState<Record<string, GoalMember[]>>({});
  const [childProgress, setChildProgress] = useState<Record<string, { done: number; total: number }>>({});
  const [expandedTop, setExpandedTop] = useState<Set<string>>(new Set());
  const toggleExpandTop = (cid: string) =>
    setExpandedTop((p) => { const n = new Set(p); if (n.has(cid)) n.delete(cid); else n.add(cid); return n; });
  const [editingChild, setEditingChild] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const editRef = useRef<HTMLInputElement | null>(null);

  // comments
  const [comments, setComments] = useState<ChatMessage[]>([]);
  // true = the next applyBundle is "just opened/switched goal" data, not a
  // live update — record the baseline but don't yank the view to the bottom.
  const suppressNextCommentScrollRef = useRef(true);

  // one bundle request refreshes everything on this page (title is left alone
  // so an in-progress rename isn't clobbered)
  const partialRef = useRef(false);
  const pressed = useRef(0); // この画面で完了・開始を押した回数
  const shownName = useRef(""); // 最後にサーバーから受け取った名前
  const settledAt = useRef(0); // 先出しの画面に中身が届いて、行がずれた時刻
  const justShifted = () => Date.now() - settledAt.current < 350;
  const applyBundle = useCallback((b: GoalBundle, opts?: { withTitle?: boolean }) => {
    // 先出しのあと最初に届いた中身は「開いたところ」なので、どの経路で届いてもコメントへ動かさない
    if (partialRef.current) { partialRef.current = false; settledAt.current = Date.now(); setLate(true); suppressNextCommentScrollRef.current = true; }
    setPartial(false);
    setNotFound(false);
    setGoal(b.goal);
    // 見出しは、手を付けていなければ新しい名前に差し替える。古い名前のまま残すと、触って離れただけで上書きしてしまう
    const before = shownName.current;
    const name = shownName.current = b.goal.name || "";
    setTitle((t) => (opts?.withTitle || t === before ? name : t));
    if (opts?.withTitle) { setShowMeta(false); setShowResources(false); }
    setAncestors(b.ancestors);
    setChildren(b.children);
    setChildAssignees(b.childAssignees);
    setChildProgress(b.childProgress);
    setResources(b.resources);
    setComments(b.comments);
    setAssignees(b.assignees);
    setSteps(b.steps ?? []);
  }, []);
  const refreshBundle = useCallback(async () => {
    try { applyBundle(await getGoalBundle(id)); } catch { /* tolerate */ }
  }, [id, applyBundle]);
  // 自動の取り直し。前と同じ中身なら描き直さない (保存に失敗した表示が残らないよう、1分に1回は入れ直す)
  const lastAuto = useRef({ text: "", at: 0 });
  const autoRefresh = useCallback(async () => {
    try {
      const b = await getGoalBundle(id);
      const text = JSON.stringify(b);
      if (text === lastAuto.current.text && Date.now() - lastAuto.current.at < 60000) return;
      lastAuto.current = { text, at: Date.now() };
      applyBundle(b);
    } catch { /* tolerate */ }
  }, [id, applyBundle]);

  const loadResources = refreshBundle;
  const [bulkOpen, setBulkOpen] = useState<{ open: boolean; token: number }>({ open: false, token: 0 });
  const toggleBulkOpen = () => setBulkOpen((p) => ({ open: !p.open, token: p.token + 1 }));
  const fileRef = useRef<HTMLInputElement>(null);
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > UPLOAD_LIMIT_BYTES) { window.alert("ファイルは2GBまで。"); return; }
    // file + memo は必ずペア — 空のまま/キャンセルではアップロードしない。
    let caption = "";
    while (true) {
      const raw = window.prompt("このファイルは何のファイルですか?(必須)");
      if (raw === null) return; // cancelled entirely
      caption = raw.trim();
      if (caption) break;
      window.alert("説明を入力してください。");
    }
    try {
      setUploadPct(0);
      await uploadFile(f, { goalId: id }, { caption, onProgress: (d, t) => setUploadPct(Math.floor((d / t) * 100)) });
      loadResources();
    } catch (err) { console.error(err); window.alert(`アップロードに失敗しました${err instanceof Error ? `: ${err.message}` : ""}`); }
    finally { setUploadPct(null); }
  };
  const onAddLink = async () => {
    const rawUrl = window.prompt("URLを入力してください");
    const url = rawUrl?.trim();
    if (!url) return;
    // link + memo は必ずペア。
    let memo = "";
    while (true) {
      const raw = window.prompt("このリンクは何ですか?(必須)");
      if (raw === null) return;
      memo = raw.trim();
      if (memo) break;
      window.alert("説明を入力してください。");
    }
    let title = url;
    try { title = new URL(url).hostname; } catch { /* not a full URL; use as-is */ }
    try { await createResource(id, title, "link", { url, content: memo }); loadResources(); } catch { window.alert("追加に失敗しました"); }
  };

  const loadAssignees = refreshBundle;
  const ensureMembers = useCallback(async () => {
    try { setMembers((await listMembers()).filter((m) => !m.is_ai)); } catch {}
  }, []);
  const loadComments = refreshBundle;
  const loadChildren = refreshBundle;

  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // just switched goals — the next one or two bundle applies are the
    // opening view of this goal, not a live update, so don't scroll for them
    suppressNextCommentScrollRef.current = true;
    // paint instantly from cache (hover-prefetch / earlier visit), then refresh
    const cached = cachedGoalBundle(id);
    // 控えが無ければ、一覧がもう持っている名前・小タスク・担当だけ先に出す
    const preview = cached ? null : boardPreview(id);
    const first = cached ?? preview;
    if (cached) applyBundle(cached, { withTitle: true });
    else if (preview) { applyBundle({ ...preview, resources: [], comments: [], steps: [] }, { withTitle: true }); partialRef.current = true; setPartial(true); }
    (async () => {
      try {
        const before = pressed.current;
        let b = await openGoalBundle(id);
        // 待つ間に完了・開始を押していたら、押す前の中身では戻さない
        if (alive && before !== pressed.current) b = await getGoalBundle(id);
        if (!alive) return;
        suppressNextCommentScrollRef.current = true;
        applyBundle(b, { withTitle: !first });
      } catch (e) {
        // 先に出した画面は、通信の失敗では消さない (取り直しで直る)。無い・見える範囲の外のときだけ「見つかりません」
        const s = (e as { status?: number }).status;
        if (!alive || cached) return;
        if (s === 401 || s === 403 || s === 404) setNotFound(true);
        else retry = setTimeout(() => { if (alive) void refreshBundle(); }, 2000);
      }
    })();
    (async () => {
      try { const { user } = await getMe(); if (alive) setMe(user); } catch {}
    })();
    return () => { alive = false; clearTimeout(retry); };
  }, [id, applyBundle, refreshBundle]);

  useEffect(() => {
    if (editingChild && editRef.current) { editRef.current.focus(); editRef.current.select(); }
  }, [editingChild]);

  // keep this goal fresh (children/comments/resources/status) on focus + interval.
  // does NOT touch the title field so an in-progress rename isn't clobbered.
  useAutoRefresh(autoRefresh);

  const saveTitle = useCallback(async () => {
    if (!goal) return;
    const v = title.trim();
    if (v === goal.name) return;
    try { await updateGoal(id, { name: v }); shownName.current = v; setTitle((t) => (t.trim() === v ? v : t)); setGoal((g) => (g ? { ...g, name: v } : g)); } catch (e) { console.error(e); }
  }, [goal, title, id]);

  const patch = useCallback(async (p: Partial<Goal>) => {
    if (!goal) return false;
    setGoal((g) => (g ? { ...g, ...p } : g));
    try { await updateGoal(id, p); return true; } catch (e) { console.error(e); return false; }
  }, [goal, id]);

  // toggle THIS item's completion
  const toggleSelfDone = useCallback(async (done: boolean) => {
    if (!goal) return;
    pressed.current++;
    setGoal((g) => (g ? { ...g, status: done ? "done" : "active" } : g));
    try {
      await toggleItemDone(id, done);
      const g = await getGoal(id);
      if (g) { setGoal(g); shownName.current = g.name || ""; setTitle(g.name || ""); }
    } catch (e) { console.error(e); }
  }, [goal, id]);

  // 「開始」。押した人が開始した人として残る。取り消しは押し間違い用
  const toggleSelfStarted = useCallback(async (started: boolean) => {
    if (!goal) return;
    pressed.current++;
    setGoal((g) => (g ? { ...g, started_at: started ? new Date().toISOString() : null, started_by_name: started ? (me?.name || me?.email || null) : null, started_via: started ? "app" : null } : g));
    try {
      await setItemStarted(id, started);
      const g = await getGoal(id);
      if (g) setGoal(g);
    } catch (e) { console.error(e); }
  }, [goal, id, me]);

  const canManage = me?.role === "admin" || (!!goal?.created_by && goal?.created_by === me?.id);

  // メンバー一覧はページを開いた時点で読み込む。以前はアサインパネルを
  // 開くまで空のままで、@メンション候補に「全員」しか出なかった。
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const list = (await listMembers()).filter((m) => !m.is_ai);
        if (alive && list.length > 0) setMembers(list);
      } catch { /* tolerate — アサインパネルを開いた時に再取得する */ }
    })();
    return () => { alive = false; };
  }, []);


  // ----- child item actions -----
  const toggleChildDone = useCallback(async (childId: string, done: boolean) => {
    if (justShifted()) return; // 行がずれた直後は、狙いと違う行を押している
    setChildren((cs) => cs.map((c) => (c.id === childId ? { ...c, status: done ? "done" : "active" } : c)));
    markDone(childId, done);
    try { await toggleItemDone(childId, done); } catch (e) { console.error(e); }
    loadChildren();
  }, [loadChildren, markDone]);

  const startChild = useCallback(async (childId: string, started: boolean) => {
    if (justShifted()) return;
    setChildren((cs) => cs.map((c) => (c.id === childId ? { ...c, started_at: started ? new Date().toISOString() : null, started_by_name: started ? (me?.name || me?.email || null) : null, started_via: started ? "app" : null } : c)));
    markStarted(childId, started);
    try { await setItemStarted(childId, started); } catch (e) { console.error(e); }
    loadChildren();
  }, [loadChildren, me, markStarted]);

  const addChild = useCallback(async () => {
    try {
      const c = await createChild(id);
      await loadChildren();
      setEditingChild(c.id);
      setEditName(c.name || "");
    } catch (e) { console.error(e); }
  }, [id, loadChildren]);

  const deleteChild = useCallback(async (childId: string) => {
    if (!window.confirm("このタスクを削除しますか?")) return;
    try { await archiveGoal(childId); await loadChildren(); } catch (e) { console.error(e); }
  }, [loadChildren]);

  const commitEdit = useCallback(async (childId: string) => {
    const v = editName.trim();
    setEditingChild(null);
    setChildren((cs) => cs.map((c) => (c.id === childId ? { ...c, name: v } : c)));
    try { await updateGoal(childId, { name: v }); } catch (e) { console.error(e); }
  }, [editName]);


  if (notFound) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center text-[var(--muted)]">
          <p className="mb-3">ゴールが見つかりません</p>
          <button onClick={() => openBoard()} className="btn-dark">タスク一覧へ</button>
        </div>
      </div>
    );
  }
  if (!goal) return <div className="flex items-center justify-center min-h-[60vh] text-[var(--muted-soft)]">読み込み中…</div>;

  // AI が手を付けたタスクは、担当の AI のロゴと名前・現状の1文・状態を行に出す。自分の返事が要るものは一番上
  const myKeys = personKeys(me?.name ?? "");
  const aiRows = new Map(children.map((c) => [c.id, aiRow(c, myKeys)]));

  // 終わったタスクは一覧から消す (2026-12-22 黒崎)。今押した分だけ、消えるまで少し見せる
  const isHiddenDone = (c: Goal) => c.status === "done" && !recentlyDone.has(c.id);

  const renderChildRow = (c: Goal) => {
    const done = c.status === "done";
    const ai = aiRows.get(c.id) ?? null;
    const prog = childProgress[c.id];
    const ass = childAssignees[c.id] ?? [];
    const editing = editingChild === c.id;
    return (
      <li key={c.id} className={`border-b last:border-0${fxRowClass(c.id, showDoneChildren)}`} style={{ borderColor: "var(--border)" }}>
      <div className={`kk-press flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--hover)] group${done ? " done-row" : ""}`} onMouseEnter={() => prefetchGoalBundle(c.id)}>
        {/* expand toggle — visible when this task has sub-tasks */}
        {prog && prog.total > 0 ? (
          <button
            onClick={() => toggleExpandTop(c.id)}
            className="w-4 h-4 -ml-1 shrink-0 flex items-center justify-center text-[var(--muted-soft)] hover:text-[var(--foreground)]"
            aria-label={expandedTop.has(c.id) ? "折りたたむ" : "展開"}
            aria-expanded={expandedTop.has(c.id)}
          >
            <svg viewBox="0 0 16 16" className="w-3 h-3 transition-transform" style={{ transform: expandedTop.has(c.id) ? "rotate(90deg)" : "none" }} fill="currentColor"><path d="M6 3l5 5-5 5V3z" /></svg>
          </button>
        ) : (
          <span className="w-4 h-4 -ml-1 shrink-0" aria-hidden />
        )}
        {/* done checkbox */}
        <TaskCheck t={c} onToggle={(d) => toggleChildDone(c.id, d)} onStop={() => startChild(c.id, false)} parent={!!prog && prog.total > prog.done} />
        {/* name */}
        {editing ? (
          <input
            ref={editRef}
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            onBlur={() => commitEdit(c.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); commitEdit(c.id); addChild(); }
              else if (e.key === "Escape") { e.preventDefault(); setEditingChild(null); }
            }}
            placeholder="新しいタスク"
            className="flex-1 min-w-0 bg-transparent text-[14.5px] focus:outline-none border-b"
            style={{ borderColor: "var(--accent)" }}
          />
        ) : (
          <button
            data-open
            onPointerDown={() => warmGoalBundle(c.id)}
            onClick={() => openTask(c.id)}
            className="flex-1 min-w-0 text-left text-[14.5px] break-words group/name"
            title={c.name}
          >
            <span className={`group-hover/name:underline ${done ? "done-label" : ""}`}>{c.name || "無題のタスク"}</span>
            {ai && <AiLine ai={ai} />}
          </button>
        )}
        {/* sub-children progress pill */}
        {prog && prog.total > 0 && (
          <span
            className={`done-badge shrink-0 ${prog.done === prog.total ? "is-all" : prog.done === 0 ? "is-none" : ""}`}
            title={`このタスクの下: ${prog.total} 件中 ${prog.done} 件が完了`}
          >
            完了 {prog.done}/{prog.total}
          </span>
        )}
        {/* 進行中の印 / 未着手なら「開始」(PC はホバー時だけ。スマホはタスクを開いた先のボタンで) */}
        {ai && ai.state !== "idle" ? (
          <>
            <AiStateBadge state={ai.state} />
            <AiOpenButton state={ai.state} onOpen={() => openTask(c.id)} />
          </>
        ) : (
          <InProgressBadge t={c} wrapClass="hidden sm:inline-flex" parent={!!prog && prog.total > prog.done} />
        )}
        {!editing && ai?.state !== "wait" && ai?.state !== "stopped" && <StartButton t={c} parent={!!prog && prog.total > prog.done} onToggle={(on) => startChild(c.id, on)} wrapClass={`hidden sm:inline-flex lg:group-hover:opacity-100 focus-within:opacity-100 transition-opacity ${ai ? "lg:opacity-0" : "lg:opacity-60"}`} />}
        {/* assignee avatars */}
        <Assignees members={ass} size={22} max={3} />
        {/* delete */}
        {!editing && (
          <button onClick={() => deleteChild(c.id)} className="shrink-0 opacity-0 group-hover:opacity-100 text-[var(--danger)]" aria-label="タスクを削除"><I d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></button>
        )}
        {/* どの AI か。ロゴの位置が一列にそろうよう幅を決める (AI でない行も場所だけ空ける)。スマホは題の下の行に出す */}
        <span className="hidden sm:flex w-[94px] shrink-0">{ai && <AiBadge kind={ai.kind} />}</span>
        {/* chevron (navigate in) */}
        {!editing && (
          <button onClick={() => openTask(c.id)} className="shrink-0 text-[var(--muted-soft)] group-hover:text-[var(--muted)]" aria-label="中に入る"><I d="M9 18l6-6-6-6" /></button>
        )}
      </div>
      {expandedTop.has(c.id) && (
        <ul><SubTree parentId={c.id} depth={1} /></ul>
      )}
      </li>
    );
  };

  return (
    <div className="min-h-full bg-white">
      <div className="max-w-3xl lg:max-w-[1360px] mx-auto px-4 md:px-10 py-7 pb-24 md:pb-7">
        {/* breadcrumb + actions */}
        <div className="flex items-center justify-between mb-5 gap-3 flex-wrap">
          <nav className="flex items-center gap-1 text-[13px] text-[var(--muted)] min-w-0 flex-wrap">
            <button onClick={() => openBoard()} className="hover:text-[var(--foreground)] flex items-center gap-1 shrink-0">
              <I d="M15 18l-6-6 6-6" />タスク
            </button>
            {ancestors.map((a, i) => {
              const isLast = i === ancestors.length - 1;
              return (
                <span key={a.id} className="flex items-center gap-1 min-w-0">
                  <span className="text-[var(--muted-soft)] shrink-0">›</span>
                  {a.context && !isLast ? (
                    // 見える範囲の上の親: 何に紐づくかを見せるだけ (開けない・編集できない)
                    <span className="truncate max-w-[10rem] text-[var(--muted-soft)] cursor-default" title={`${a.name}（閲覧のみ）`}>{a.name || "無題"}</span>
                  ) : isLast ? (
                    <span className="font-bold text-[var(--foreground)] truncate max-w-[14rem]" title={a.name}>{a.name || "無題"}</span>
                  ) : (
                    <button onClick={() => openTask(a.id)} className="hover:text-[var(--foreground)] truncate max-w-[10rem]" title={a.name}>{a.name || "無題"}</button>
                  )}
                </span>
              );
            })}
          </nav>
          <div className="flex items-center gap-2 shrink-0">
            <label className="chip cursor-pointer">
              <I d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
              <input type="date" value={goal.deadline ?? ""} onChange={(e) => patch({ deadline: e.target.value || null })}
                className="bg-transparent text-[12.5px] focus:outline-none" style={{ width: goal.deadline ? 110 : 64 }} />
              {!goal.deadline && <span>期日</span>}
            </label>
            <AssignPanel goalId={id} assignees={assignees} members={members} canManage={canManage} loadAssignees={loadAssignees} ensureMembers={ensureMembers} />
            <div className="relative">
              <button onClick={() => setMenu((v) => !v)} className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--muted)] hover:bg-[var(--hover)]" aria-label="メニュー"><I d="M5 12h.01M12 12h.01M19 12h.01" /></button>
              {menu && (
                <div className="absolute right-0 top-9 z-20 card py-1 w-44" style={{ boxShadow: "var(--shadow-pop)" }} onMouseLeave={() => setMenu(false)}>
                  {/* このゴールのタスク木を写して「型」にする。型は /templates でメンバーに振れる */}
                  {canManage && (
                    <button
                      onClick={async () => {
                        setMenu(false);
                        try {
                          const t = await createTemplateFromGoal(id);
                          router.push(`/templates/${t.id}`);
                        } catch (e) { console.error(e); }
                      }}
                      className="block w-full text-left px-4 py-2 text-sm hover:bg-[var(--hover)]"
                    >型にする</button>
                  )}
                  <button onClick={async () => { await archiveGoal(id); openBoard(); }} className="block w-full text-left px-4 py-2 text-sm hover:bg-[var(--hover)] text-[var(--danger)]">アーカイブ</button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* PC(lg+): 左=目標・タスク・リソース / 右=コメント固定パネル。スマホは従来どおり縦1列 */}
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_440px] lg:gap-8 lg:items-start">
        <div className="min-w-0">
        {/* ===== 大ゴール (editable) ===== */}
        {(() => {
          const selfDone = goal.status === "done";
          const entry = goal.id === id ? talkEntry(goal) : null;
          const hasPartner = /^コツコツトーク[:：]/.test(goal.completion_criteria || "");
          return (
        <div className="rounded-2xl border px-5 py-4 mb-4" style={{ borderColor: "var(--border)", background: "#fafafa", borderLeft: `4px solid ${selfDone ? "var(--done)" : "var(--accent)"}` }}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-1">
            <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide whitespace-nowrap" style={{ color: selfDone ? "var(--done-strong)" : "var(--accent)" }}>
              <I d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 8v4M12 12l3 2" />大ゴール（クリックで編集）
              {goal.template_id && (
                <button type="button" onClick={() => router.push(`/templates/${goal.template_id}`)} className="ml-2 chip" style={{ fontSize: 11, padding: "1px 8px" }} title="この型から作られたゴール">型から作成</button>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
            {/* Claude / Codex をこのゴールの指示文入りで開く */}
            <AgentLaunch goalId={id} goalName={goal.name} />
            {selfDone ? (
              <div className="flex items-center gap-2 shrink-0">
                <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold text-white" style={{ background: "var(--done)" }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>
                  完了
                </span>
                <button onClick={() => toggleSelfDone(false)} className="text-[12px] text-[var(--muted)] hover:text-[var(--foreground)] underline underline-offset-2">完了を取り消す</button>
              </div>
            ) : (
              <>
              <StartButton t={goal} parent={children.some((c) => c.status === "active")} onToggle={toggleSelfStarted} className="start-btn-md" />
              <button
                onClick={() => toggleSelfDone(true)}
                className="shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-bold text-white hover:opacity-90 transition-opacity"
                style={{ background: "var(--accent)" }}
                aria-label="このゴールを完了にする"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>
                完了にする
              </button>
              </>
            )}
            </div>
          </div>
          <div className="flex items-start gap-2">
            {selfDone && (
              <span className="mt-2.5 shrink-0 w-5 h-5 rounded-full flex items-center justify-center" style={{ background: "var(--done)" }} title="完了">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>
              </span>
            )}
            <AutoGrowTextarea
              minRows={1}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={saveTitle}
              rows={1}
              placeholder={PLACEHOLDER}
              style={{ fontSize: title.length > 90 ? 16 : title.length > 60 ? 18 : title.length > 32 ? 21 : 24 }}
              className={`w-full resize-none bg-transparent font-bold leading-snug focus:outline-none placeholder:text-[var(--muted-soft)] placeholder:font-normal ${selfDone ? "text-[var(--muted)]" : ""}`}
            />
          </div>
          {TALK_URL && entry && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <a
                href={`${TALK_URL}/?task=${encodeURIComponent(id)}`}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[13px] font-bold border hover:bg-[var(--hover)] transition-colors"
                style={{ borderColor: "var(--accent)", color: "var(--accent)" }}
                title={hasPartner ? "コツコツトークで練習を始める" : "コツコツトークでAIが商談相手を作る"}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z" /></svg>
                {hasPartner ? "この課題を練習する" : "AIで商談相手を作る"}
              </a>
              {!hasPartner && (
                <span className="text-[13px] leading-normal text-[var(--muted)] [line-break:strict]">
                  タスクの内容から架空の相手を作ります。プロフィールを確認してから練習できます。
                </span>
              )}
            </div>
          )}
          {isInProgress(goal) && !children.some((c) => c.status === "active") && (
            <div className="flex items-center gap-2 mt-1.5 min-w-0">
              <InProgressBadge t={goal} detail parent={children.some((c) => c.status === "active")} />
            </div>
          )}
        </div>
          );
        })()}

        <div className={late ? "kk-grow" : undefined}><div><StepsPanel goal={goal} steps={steps} onChanged={refreshBundle} /></div></div>

        {goal.closes_criteria && (
          <p className="mt-3 text-[12.5px] leading-relaxed break-words" style={{ color: "var(--muted)" }}>
            親の完了の基準のうち、このタスクで埋める行: <span style={{ color: "var(--foreground-soft)" }}>{goal.closes_criteria}</span>
          </p>
        )}

        <MetaSection goal={goal} showMeta={showMeta} setShowMeta={setShowMeta} patch={patch} loading={partial} />

        <KataPanel goalId={goal.id} />
        <InheritedResources goalId={goal.id} />

        {/* ===== タスク (recursive child items) ===== */}
        <div className="mt-6">
          <div className="flex items-center justify-between mb-2 gap-3">
            <h3 className="shrink-0 whitespace-nowrap text-[16px] font-bold flex items-center gap-2">
              <I d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />タスク
            </h3>
            <span className="hidden sm:inline text-[11.5px] text-[var(--muted-soft)]">クリックで中に入れます（タスクの中にさらにタスク）</span>
          </div>
          <div className="rounded-2xl border overflow-hidden" style={{ borderColor: "var(--border)" }}>
            {children.length === 0 && editingChild === null ? (
              <div className="px-4 py-8 text-center text-[13px] text-[var(--muted-soft)]">まだタスクがありません</div>
            ) : (
              <ul>{waitFirst(children.filter((c) => (showDoneChildren || !isHiddenDone(c)) && (showShelved || !isShelved(c))), (c) => aiRows.get(c.id)?.state === "wait").map(renderChildRow)}</ul>
            )}
            {/* 今押した分は上に取り消し線で残っているので、ここで出す/隠すのはそれ以外の完了 */}
            {children.some(isShelved) && (
              <ShelvedToggle count={children.filter(isShelved).length} open={showShelved} onToggle={() => setShowShelved((v) => !v)} className="px-4 border-t hover:bg-[var(--hover)]" style={{ borderColor: "var(--border)" }} />
            )}
            {children.some(isHiddenDone) && (
              <button
                type="button"
                onClick={() => setShowDoneChildren((v) => !v)}
                className="flex items-center gap-1.5 w-full px-4 py-2 text-left text-[12.5px] font-semibold hover:bg-[var(--hover)] border-t"
                style={{ borderColor: "var(--border)", color: showDoneChildren ? "var(--done-strong)" : "var(--muted)" }}
                aria-expanded={showDoneChildren}
              >
                <svg viewBox="0 0 16 16" className="w-3 h-3 flex-shrink-0 transition-transform" style={{ transform: showDoneChildren ? "rotate(90deg)" : "none" }} fill="currentColor"><path d="M6 3l5 5-5 5V3z" /></svg>
                {showDoneChildren
                  ? `完了を隠す (${children.filter(isHiddenDone).length})`
                  : `完了を表示 (${children.filter(isHiddenDone).length})`}
              </button>
            )}
            <button onClick={addChild} className="flex items-center gap-2 w-full px-4 py-2.5 text-[13.5px] text-[var(--muted)] hover:bg-[var(--hover)] border-t" style={{ borderColor: "var(--border)" }}>
              <I d="M12 5v14M5 12h14" />タスクを追加
            </button>
          </div>
        </div>

        {/* ===== リソース ===== */}
        <div className="mt-8">
          <button
            type="button"
            onClick={() => setShowResources((v) => !v)}
            aria-expanded={showResources}
            className="text-[16px] font-bold mb-3 flex items-center gap-2 hover:opacity-80"
          >
            <span style={{ display: "inline-flex", transform: showResources ? undefined : "rotate(-90deg)", transition: "transform .15s" }}><I d="M6 9l6 6 6-6" /></span>
            リソース
            <span className="text-[13px] font-normal text-[var(--muted)]">{partial ? "" : resources.length}</span>
          </button>
          {showResources && (
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: "var(--border)" }}>
              <div className="text-[13px] text-[var(--muted)]">
                {partial ? "読み込み中…" : `${resources.length} 件の成果物`}
                {uploadPct !== null && <span className="ml-2" style={{ color: "var(--accent)" }}>アップロード中 {uploadPct}%</span>}
              </div>
              <div className="flex items-center gap-2">
                {resources.length > 0 && (
                  <button onClick={toggleBulkOpen} className="chip">{bulkOpen.open ? "すべて閉じる" : "すべてプレビュー"}</button>
                )}
                <input ref={fileRef} type="file" className="hidden" onChange={onFile} />
                <button onClick={() => fileRef.current?.click()} className="chip" disabled={uploadPct !== null}><I d="M21.44 11.05l-9.19 9.19a5 5 0 0 1-7.07-7.07l9.19-9.19a3 3 0 0 1 4.24 4.24l-9.2 9.19a1 1 0 0 1-1.41-1.41l8.49-8.49" />ファイル+メモ</button>
                <button onClick={onAddLink} className="chip"><I d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />リンク+メモ</button>
              </div>
            </div>
            {partial ? null : resources.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <div className="w-12 h-12 rounded-xl border-2 border-dashed flex items-center justify-center mb-3" style={{ borderColor: "var(--border-strong)", color: "var(--muted-soft)" }}>
                  <I d="M12 19V5M5 12l7-7 7 7" />
                </div>
                <div className="text-sm text-[var(--muted)]">成果物がありません</div>
                <div className="text-xs text-[var(--muted-soft)] mt-1">ファイル+メモ、またはリンク+メモを追加できます</div>
              </div>
            ) : (
              <ul>
                {resources.map((r) => (
                  <ResourceItem key={r.id} r={r} onChanged={loadResources} bulkOpen={bulkOpen} />
                ))}
              </ul>
            )}
          </div>
          )}
        </div>

        </div>

        <CommentsPanel goalId={id} goalName={goal?.name ?? ""} workspaceId={(goal as { workspace_id?: string } | null)?.workspace_id ?? null} loading={partial} comments={comments} setComments={setComments} loadComments={loadComments} me={me} members={members} assignees={assignees} suppressNextCommentScrollRef={suppressNextCommentScrollRef} />
        </div>
      </div>
    </div>
  );
}
