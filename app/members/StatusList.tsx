"use client";

// 管理者のメンバー一覧。振った仕事の様子で区分に分け、手を打つ順に上から並べる。区分の決め方は lib/memberStatus.ts。
import { useEffect, useState } from "react";
import { getMemberWork, saveMemberProfile } from "../lib/addness";
import type { Member } from "../lib/db";
import { QUIET_DAYS, type HeldTask, type MemberProfile, type MemberStatus, type MemberWork, type StatusGroup } from "../lib/memberStatus";
import { openTask } from "../lib/openTask";
import { Avatar, ChevronGlyph } from "./glyphs";

const GROUPS: { key: StatusGroup; title: string }[] = [
  { key: "waiting", title: "あなた待ち" },
  { key: "due", title: "期限が来ている" },
  { key: "quiet", title: `${QUIET_DAYS}日以上動きが無い` },
  { key: "moving", title: "進んでいる" },
  { key: "none", title: "仕事を持っていない" },
];

const agoLabel = (days: number) => (days === 0 ? "今日" : days === 1 ? "昨日" : `${days}日前`);
const dueLabel = (days: number) => (days === 0 ? "今日が期限" : days < 0 ? `期限を${-days}日過ぎている` : days === 1 ? "明日が期限" : `期限まで${days}日`);

function Due({ task }: { task: HeldTask }) {
  if (task.dueIn === null) return null;
  return <>{" "}<span className="whitespace-nowrap text-[12px]" style={{ color: task.dueIn <= 0 ? "var(--danger)" : "var(--muted)" }}>{dueLabel(task.dueIn)}</span></>;
}

/** 名前の横の1〜2行。何で止まっているか・次に誰が動くか */
function Lead({ status: { group, tasks, movedAgo } }: { status: MemberStatus }) {
  const [task] = tasks;
  if (!task) return null;
  const waiting = tasks.filter((t) => t.waitsFor !== null).length;
  const notes = [
    task.movedAgo >= QUIET_DAYS && task.movedAgo !== movedAgo && `この仕事は${task.movedAgo}日動いていない`,
    waiting > 1 && `ほか${waiting - 1}件もあなた待ち`,
    tasks.slice(1).some((t) => t.dueIn === 0) && "別に、今日が期限の仕事がある",
  ].filter(Boolean);
  return (
    <>
      <div className="cjk text-[15px] leading-snug">{task.name || "（無題）"}<Due task={task} /></div>
      {group === "waiting" ? (
        <>
          <div className="cjk mt-1 line-clamp-2 text-[13.5px] font-semibold leading-snug text-[var(--accent)]">{task.waitsFor || "あなたの返事を待っている"}</div>
          {notes.length > 0 && <div className="mt-1 text-[12.5px] leading-snug text-[var(--muted)]">{notes.join("・")}</div>}
        </>
      ) : task.ball && (
        <div className="cjk mt-1 line-clamp-1 text-[13px] leading-snug text-[var(--muted)]">次に動く人: {task.ball}</div>
      )}
    </>
  );
}

function ProfileField({ label, value, onSave }: { label: string; value: string | null; onSave: (text: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (draft === null || busy) return;
    setBusy(true);
    try {
      await onSave(draft);
      setDraft(null);
    } catch {
      /* 失敗は api() が上のバナーで知らせる。書いた文は残す */
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <h4 className="text-[12px] font-semibold text-[var(--muted)]">{label}</h4>
      {draft === null ? (
        <button type="button" onClick={() => setDraft(value ?? "")} title="押すと書き換えられます"
          className="cjk -mx-1.5 mt-0.5 block w-full whitespace-pre-wrap rounded-md px-1.5 py-1 text-left text-[13.5px] leading-normal hover:bg-[var(--hover)]">
          {value ?? <span className="text-[var(--muted)]">未記入<span className="ml-2 text-[var(--accent)]">書く</span></span>}
        </button>
      ) : (
        <div className="mt-1 flex flex-col gap-2">
          <textarea autoFocus rows={2} maxLength={500} aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)}
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-2.5 py-2 text-[15px] focus:outline-none md:text-[13.5px]" />
          <div className="flex gap-2">
            <button type="button" className="btn-dark" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存"}</button>
            <button type="button" className="chip" disabled={busy} onClick={() => setDraft(null)}>やめる</button>
          </div>
        </div>
      )}
    </div>
  );
}

const TaskLink = ({ id, children }: { id: string; children: React.ReactNode }) => (
  <button type="button" onClick={() => openTask(id)} className="cjk block w-full py-1 text-left text-[13.5px] leading-normal hover:underline">{children}</button>
);

/** 開いた一番上。一覧では2行で切れる文を最後まで出し、その仕事へ移るボタンを隣に置く */
function LeadTask({ task }: { task: HeldTask }) {
  const asked = task.waitsFor !== null;
  const text = asked ? task.waitsFor || "あなたの返事を待っている" : task.ball ?? "まだ書かれていない";
  return (
    <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <h4 className="text-[12px] font-semibold text-[var(--muted)]">{asked ? "あなたに頼まれていること" : "次に動く人"}</h4>
        <p className="cjk mt-0.5 text-[14px] leading-normal">{text}</p>
      </div>
      <button type="button" className="btn-dark flex-none self-start md:self-center" onClick={() => openTask(task.id)}>{asked ? "仕事を開いて返事する" : "この仕事を開く"}</button>
    </div>
  );
}

const OTHERS_SHOWN = 4;

function PersonDetail({ member, tasks, onManage }: { member: Member; tasks: HeldTask[]; onManage: () => void }) {
  const [work, setWork] = useState<MemberWork | null>(null);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    let alive = true;
    getMemberWork(member.id).then((w) => { if (alive) setWork(w); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [member.id]);

  const save = (col: keyof MemberProfile) => async (text: string) => {
    await saveMemberProfile(member.id, { [col]: text });
    setWork((w) => w && { ...w, profile: { ...w.profile, [col]: text.trim() || null } });
  };
  const others = tasks.slice(1);
  const loading = <p className="py-1 text-[13px] text-[var(--muted)]">{failed ? "読み込めませんでした" : "読み込み中…"}</p>;

  return (
    <div className="border-t border-[var(--border)] px-4 pb-4 pt-3">
      {tasks[0] && <LeadTask task={tasks[0]} />}
      <div className="grid gap-x-7 gap-y-4 md:grid-cols-3">
        <section>
          <h4 className="text-[12px] font-semibold text-[var(--muted)]">本人が終えた仕事</h4>
          {!work ? loading : (
            <>
              {work.finished.map((t) => (
                <TaskLink key={t.id} id={t.id}>
                  {t.name || "（無題）"}{" "}
                  <span className="whitespace-nowrap text-[12px] text-[var(--muted)]">{new Date(t.completed_at).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" })}</span>
                </TaskLink>
              ))}
              {work.finishedTotal === 0 && <p className="py-1 text-[13.5px] text-[var(--muted)]">本人が終えた記録はまだ無い</p>}
              {work.finishedTotal > work.finished.length && <p className="py-1 text-[12.5px] text-[var(--muted)]">全部で{work.finishedTotal}件。新しい{work.finished.length}件を表示</p>}
              {work.closedByOthers > 0 && <p className="py-1 text-[12.5px] leading-normal text-[var(--muted)]">ほかに、担当に入っていて終わった仕事が{work.closedByOthers}件（本人が終えた記録は無い）</p>}
            </>
          )}
        </section>
        <section>
          <h4 className="text-[12px] font-semibold text-[var(--muted)]">ほかに持っている仕事</h4>
          {others.length === 0 && <p className="py-1 text-[13.5px] text-[var(--muted)]">なし</p>}
          {(showAll ? others : others.slice(0, OTHERS_SHOWN)).map((t) => <TaskLink key={t.id} id={t.id}>{t.name || "（無題）"}<Due task={t} /></TaskLink>)}
          {!showAll && others.length > OTHERS_SHOWN && (
            <button type="button" className="py-1 text-[13px] text-[var(--accent)]" onClick={() => setShowAll(true)}>ほか{others.length - OTHERS_SHOWN}件を見る</button>
          )}
        </section>
        <section className="flex flex-col gap-3">
          {!work ? loading : (
            <>
              <ProfileField label="本人の目標" value={work.profile.own_goal} onSave={save("own_goal")} />
              <ProfileField label="使える時間" value={work.profile.available_time} onSave={save("available_time")} />
            </>
          )}
        </section>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="chip" onClick={onManage}>配属・権限を変える</button>
      </div>
    </div>
  );
}

export function StatusList({ members, status, failed, onReload, isYou, onManage }: {
  members: Member[];
  status: Record<string, MemberStatus> | null;
  failed: boolean;
  onReload: () => void;
  isYou: (m: Member) => boolean;
  onManage: (memberId: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  if (!status) {
    return failed ? (
      <div role="alert" className="flex flex-wrap items-center gap-2 px-4 py-6 text-[14px]">
        メンバーの仕事を読み込めませんでした。<button type="button" className="chip" onClick={onReload}>再読み込み</button>
      </div>
    ) : <p role="status" className="px-4 py-6 text-[14px] text-[var(--muted)]">読み込み中…</p>;
  }
  const you = members.find(isYou);
  const people = members.flatMap((m) => (status[m.id] ? [{ m, s: status[m.id] }] : []));
  const toggle = (id: string) => setOpenId((cur) => (cur === id ? null : id));
  const openCard = "rounded-lg border-[1.5px] border-[var(--accent)] bg-[#f6f8fe]";

  return (
    <div className="mx-auto w-full max-w-[960px] px-2 pb-10 md:px-6">
      {people.length === 0 && (
        <p className="px-2 py-6 text-[14px] text-[var(--muted)]">
          {Object.keys(status).length === 0 ? "ほかのメンバーはまだいません。上の「招待」から足せます。" : "当てはまるメンバーがいません"}
        </p>
      )}
      {GROUPS.map(({ key, title }) => {
        const rows = people.filter(({ s }) => s.group === key);
        if (!rows.length) return null;
        // 待たせている人は長い順。期限が来ている人は今日の人から。ほかは、期限の近い順・動きの新しい順
        const order = (s: MemberStatus) => (key === "waiting" ? -s.tasks[0].movedAgo : key === "due" ? -s.tasks[0].dueIn! : s.tasks[0]?.dueIn ?? Infinity);
        if (key !== "none") rows.sort((a, b) => order(a.s) - order(b.s) || (a.s.movedAgo ?? 0) - (b.s.movedAgo ?? 0));
        const opened = key === "none" ? rows.find(({ m }) => m.id === openId) : undefined;
        return (
          <section key={key} className="mt-6">
            <h2 className="flex items-baseline gap-2 border-b border-[var(--foreground)] px-2 pb-1.5 text-[14px] font-bold">
              {title}<span className="font-normal text-[var(--muted)]">{rows.length}人</span>
            </h2>
            {key === "none" ? (
              <>
                <div className="flex flex-wrap gap-x-1 gap-y-1 py-2">
                  {rows.map(({ m }) => (
                    <button key={m.id} type="button" aria-expanded={openId === m.id} onClick={() => toggle(m.id)}
                      className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-[14px] hover:bg-[var(--hover)]"
                      style={openId === m.id ? { background: "var(--accent-soft)" } : undefined}>
                      <Avatar member={m} size={28} />{m.name}
                    </button>
                  ))}
                </div>
                {opened && <div className={openCard}><PersonDetail key={opened.m.id} member={opened.m} tasks={opened.s.tasks} onManage={() => onManage(opened.m.id)} /></div>}
              </>
            ) : rows.map(({ m, s }) => {
              const open = openId === m.id;
              return (
                <div key={m.id} className={open ? `my-2 ${openCard}` : "border-b border-[var(--border)]"}>
                  <button type="button" aria-expanded={open} onClick={() => toggle(m.id)}
                    className={`grid w-full grid-cols-[40px_1fr_auto] items-center gap-x-3 px-2 py-3 text-left md:grid-cols-[40px_120px_1fr_64px_84px_16px] md:gap-x-4 ${open ? "" : "hover:bg-[var(--hover)]"}`}>
                    <Avatar member={m} size={40} />
                    <span className="cjk text-[15px] font-semibold">{m.name}</span>
                    <span className="flex gap-4 text-right text-[12px] leading-tight text-[var(--muted)] md:contents">
                      <span className="md:order-2"><b className="block text-[15px] tabular-nums text-[var(--foreground)] md:text-[17px]">{s.tasks.length}件</b>持っている</span>
                      <span className="md:order-3"><b className="block text-[15px] tabular-nums text-[var(--foreground)] md:text-[17px]">{agoLabel(s.movedAgo ?? 0)}</b>最後の動き</span>
                      <span className={`self-center text-[var(--muted-soft)] transition-transform md:order-4 ${open ? "-rotate-90" : "rotate-90"}`}><ChevronGlyph /></span>
                    </span>
                    <span className="col-span-3 mt-2 block min-w-0 md:order-1 md:col-span-1 md:mt-0"><Lead status={s} /></span>
                  </button>
                  {open && <PersonDetail member={m} tasks={s.tasks} onManage={() => onManage(m.id)} />}
                </div>
              );
            })}
          </section>
        );
      })}
      <p className="mt-6 px-2 text-[12.5px] leading-relaxed text-[var(--muted)]">
        「最後の動き」は、その人が持っている仕事に最後に書き込みがあった日です。本人のほか、ほかの人や AI の書き込みも入ります。何人かで担当している大きな目標は、件数に入れていません。
        {you && <> <button type="button" className="text-[var(--accent)] hover:underline" onClick={() => onManage(you.id)}>自分（{you.name}）の登録内容を見る</button></>}
      </p>
    </div>
  );
}
