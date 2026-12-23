// タスクと一覧の行き来。router.push はページの枠をサーバーへ取りに行き、その往復の間は何も動かない。
// URL だけを変え (Next の usePathname が追いかける)、中身は AppShell が手元で描く。
export const move = { forward: false }; // 直前の移り方。画面を右から出すか、左から戻すかに使う
const go = (path: string, forward: boolean) => {
  // 同じ住所でも、ほかの画面へ移る途中ならそれを取り消す (Next は URL の書き換えで進行中の移動を捨てる)
  if (window.location.pathname === path) { window.history.replaceState(null, "", window.location.href); return; }
  move.forward = forward;
  window.history.pushState(null, "", path);
};
export const openTask = (id: string | null | undefined): void => { if (id) go(`/goals/${id}`, true); };
export const openBoard = (): void => go("/", false);
