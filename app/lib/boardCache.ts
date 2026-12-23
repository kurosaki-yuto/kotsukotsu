import type { Goal } from "./db";
import type { DoneCounts, GoalMember } from "./addness";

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
};
type View = { collapsed: Set<string>; doneShown: Set<string>; scroll: number };

let board: Board | null = null;
let view: View | null = null;
let gen = 0; // 控えを捨てるたびに増やす。捨てる前に出した取得の返事を、次の人の控えに入れないため
let done: DoneCounts | null = null; // 「今日終えた」。遅れて入ると一覧が下へずれるので、前の数をすぐ出す

const FULL_EVERY_MS = 10 * 60 * 1000; // 1日より前に終わったものの変更は、この間隔の全件取得で拾う
export const needsFullFetch = (b: Board): boolean => Date.now() - b.fullAt > FULL_EVERY_MS;
export const asFull = (all: Goal[], members: Record<string, GoalMember[]>): Pick<Board, "all" | "members" | "hash" | "fullAt"> =>
  ({ all, members, hash: null, fullAt: Date.now() });

export function getBoardCache(): Board | null { return board; }
export function setBoardCache(b: Board): void { board = b; }
export function getBoardView(): View | null { return board ? view : null; }
export function saveBoardView(v: Partial<View>): void {
  view = { ...(view ?? { collapsed: new Set(), doneShown: new Set(), scroll: 0 }), ...v };
}
/** ログアウト・ログイン切れ。次の人に前の人の一覧を見せない */
export function clearBoardCache(): void { board = null; view = null; done = null; gen++; }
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

const byOrder = (a: Goal, b: Goal) => a.order_idx - b.order_idx || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);

// 取り直した分 (未完了 + この1日の完了) を、手元の全件に重ねる。
// 手元で未完了だったのに返ってこないものは、削除されたか見える範囲から外れたもの
export function mergeRecent(all: Goal[], recent: Goal[]): Goal[] {
  const got = new Set(recent.map((g) => g.id));
  return [...recent, ...all.filter((g) => g.status === "done" && !got.has(g.id))].sort(byOrder);
}
