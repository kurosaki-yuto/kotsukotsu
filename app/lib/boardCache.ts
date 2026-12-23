import type { Goal } from "./db";
import type { DoneCounts, GoalMember } from "./addness";
import { SIGNED_IN_KEY } from "./homeBoot";

// トップの一覧の控え。別の画面へ行って戻ったとき、「読み込み中…」を挟まずに前の一覧・開いていた行・
// スクロール位置のまま出し、裏で変わった分だけ取り直す。ページを読み込み直すと消える (メモリの中だけ)。
export type Board = {
  admin: boolean;
  scoped: boolean;
  email: string | null;
  view: string | null; // 誰の・どの会社の一覧か (/api/board の view)
  all: Goal[]; // 完了も含む全件 (担当で絞る前)
  mine: string[] | null; // 普通のメンバーだけ: 自分の担当の id
  members: Record<string, GoalMember[]>;
  hash: string | null; // 最後に反映した取り直しの中身。手元で書き換えたら null
  fullAt: number; // 最後に全件を取った時刻
  disk?: boolean; // 端末に残した前回の一覧。最新が届くまでの間だけ出す
};
export type BoardPreview = {
  goal: Goal; ancestors: { id: string; name: string; context?: boolean }[]; children: Goal[];
  childProgress: Record<string, { done: number; total: number }>; assignees: GoalMember[]; childAssignees: Record<string, GoalMember[]>;
};
// seeded: 折りたたみをどの一覧から決めたか。active = 終わった分がまだ届いていない
type View = { collapsed: Set<string>; doneShown: Set<string>; scroll: number; seeded: "active" | "full" };

let board: Board | null = null;
let view: View | null = null;
let gen = 0; // 控えを捨てるたびに増やす。捨てる前に出した取得の返事を、次の人の控えに入れないため
let done: DoneCounts | null = null; // 「今日終えた」。遅れて入ると一覧が下へずれるので、前の数をすぐ出す

const FULL_EVERY_MS = 10 * 60 * 1000; // 1日より前に終わったものの変更は、この間隔の全件取得で拾う
export const needsFullFetch = (b: Board): boolean => Date.now() - b.fullAt > FULL_EVERY_MS;
export const asFull = (all: Goal[], members: Record<string, GoalMember[]>): Pick<Board, "all" | "members" | "hash" | "fullAt"> =>
  ({ all, members, hash: null, fullAt: Date.now() });

export function getBoardCache(): Board | null { return board; }
export function setBoardCache(b: Board): void { board = b; keepSoon(); }

// 前回の一覧を端末に残し、次に開いた瞬間に出す (最新は裏で取って差し替える)。残すのは未完了だけ。
// ログアウト・ログイン切れ・会社の切り替えで消す (clearBoardCache)。ログイン中の印が無い端末では使わない
const KEPT_KEY = "kk_board";
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
let keepTimer: ReturnType<typeof setTimeout> | null = null;
function keepSoon(): void {
  if (keepTimer) clearTimeout(keepTimer);
  keepTimer = setTimeout(() => {
    keepTimer = null;
    if (!board || board.disk) return;
    try {
      if (localStorage.getItem(SIGNED_IN_KEY) !== "1") return;
      const all = board.all.filter((g) => g.status !== "done");
      const people: Record<string, GoalMember> = {};
      const held: Record<string, [string, boolean][]> = {}; // 同じ人が何百行にも出るので、人は1回だけ書く
      for (const g of all) {
        const ms = board.members[g.id];
        if (!ms?.length) continue;
        held[g.id] = ms.map((m) => { people[m.id] = m; return [m.id, !!m.can_edit]; });
      }
      const { admin, scoped, email, view: whose, mine } = board;
      localStorage.setItem(KEPT_KEY, JSON.stringify({ v: 1, at: Date.now(), admin, scoped, email, view: whose, mine, all, people, held }));
    } catch { try { localStorage.removeItem(KEPT_KEY); } catch { /* 使えない端末では残さない */ } }
  }, 1500);
}
// 別の窓でログアウト・会社の切り替えをしたら、この窓の書き込み待ちで前の一覧を戻さない
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => { if (e.key === KEPT_KEY && !e.newValue && keepTimer) { clearTimeout(keepTimer); keepTimer = null; } });
}
/** 開いた瞬間に出す、前回の一覧。無い・古い・壊れているときは false */
export function restoreBoard(): boolean {
  if (board) return true;
  try {
    if (localStorage.getItem(SIGNED_IN_KEY) !== "1") { localStorage.removeItem(KEPT_KEY); return false; }
    const k = JSON.parse(localStorage.getItem(KEPT_KEY) ?? "null");
    if (k?.v !== 1 || !k.all.length || Date.now() - k.at > KEEP_MS) { localStorage.removeItem(KEPT_KEY); return false; }
    const members: Board["members"] = {};
    for (const [id, ms] of Object.entries(k.held as Record<string, [string, boolean][]>)) members[id] = ms.map(([m, e]) => ({ ...k.people[m], can_edit: e }));
    board = { admin: k.admin, scoped: k.scoped, email: k.email, view: k.view, mine: k.mine, all: k.all, members, hash: null, fullAt: 0, disk: true };
    return true;
  } catch { return false; }
}
export function getBoardView(): View | null { return board ? view : null; }
export function saveBoardView(v: Partial<View>): void {
  view = { ...(view ?? { collapsed: new Set(), doneShown: new Set(), scroll: 0, seeded: "full" }), ...v };
}
/** ログアウト・ログイン切れ。次の人に前の人の一覧を見せない */
export function clearBoardCache(): void {
  board = null; view = null; done = null; gen++;
  if (keepTimer) { clearTimeout(keepTimer); keepTimer = null; }
  try { localStorage.removeItem(KEPT_KEY); } catch { /* 残していない */ }
}
export function boardGeneration(): number { return gen; }
/** 次の取り直しを全件にする。1日より前に終わったものを書き換えた・何かを消したとき (差分には出てこない) */
export function expireBoard(): void { if (board) board = { ...board, fullAt: 0 }; }
export function expireBoardIfDone(id: string): void {
  if (board?.all.some((g) => g.id === id && g.status === "done")) expireBoard();
}
export function getDoneCache(): DoneCounts | null { return done; }
export function setDoneCache(d: DoneCounts): void { done = d; }

// 画面で押した結果を、サーバーの返事を待たずに一覧へ入れる
export function patchBoardGoal(id: string, patch: Partial<Goal> | null): void {
  if (!board) return;
  board = { ...board, hash: null, all: patch ? board.all.map((g) => (g.id === id ? { ...g, ...patch } : g)) : board.all.filter((g) => g.id !== id) };
}

/** 一覧から行を開いた瞬間に出す、一覧の控えから分かる分だけのタスク画面。
 *  完了の基準・現状・コメント・手順は控えに無いので、届くまでは「読み込み中」にする */
export function boardPreview(id: string): BoardPreview | null {
  if (!board) return null;
  const byId = new Map(board.all.map((g) => [g.id, g]));
  const row = byId.get(id);
  if (!row || row.context) return null;
  const fill = (g: Goal): Goal => ({ ...g, current_state: null, completion_criteria: null }); // 一覧はこの2つを持たない
  const goal = fill(row);
  const members = board.members;
  const ancestors: BoardPreview["ancestors"] = [];
  for (let g: Goal | undefined = goal; g && ancestors.length < 50; g = g.parent_goal_id ? byId.get(g.parent_goal_id) : undefined) {
    ancestors.unshift({ id: g.id, name: g.name, ...(g.context ? { context: true } : {}) });
  }
  const children = board.all.filter((g) => g.parent_goal_id === id).sort(byOrder).map(fill);
  const childProgress: BoardPreview["childProgress"] = Object.fromEntries(children.map((c) => [c.id, { done: 0, total: 0 }]));
  for (const g of board.all) {
    const p = g.parent_goal_id ? childProgress[g.parent_goal_id] : undefined;
    // 終わった分がまだ届いていない控えでは数が足りないので、件数は出さない (続きは bundle で届く)
    if (p && board.fullAt) { p.total++; if (g.status === "done") p.done++; }
  }
  return {
    goal, ancestors, children, childProgress, assignees: members[id] ?? [],
    childAssignees: Object.fromEntries(children.map((c) => [c.id, members[c.id] ?? []])),
  };
}

const byOrder = (a: Goal, b: Goal) => a.order_idx - b.order_idx || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);

// 取り直した分 (未完了 + この1日の完了) を、手元の全件に重ねる。
// 手元で未完了だったのに返ってこないものは、削除されたか見える範囲から外れたもの
export function mergeRecent(all: Goal[], recent: Goal[]): Goal[] {
  const got = new Set(recent.map((g) => g.id));
  return [...recent, ...all.filter((g) => g.status === "done" && !got.has(g.id))].sort(byOrder);
}
