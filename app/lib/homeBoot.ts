export const HOME_BOOT_PATH = "/api/board?boot=1";
// この端末でログインした印。中身は無い。起動中に、ロゴではなく本物と同じ骨組みを出すかどうかと、
// 一覧の取得を JS の読み込みより先に始めるかどうかだけに使う (ログインの確認はサーバーがする)
export const SIGNED_IN_KEY = "kk_in";
export const HOME_BOOT_SCRIPT = `(function(){try{if(localStorage.getItem("${SIGNED_IN_KEY}")!=="1")return;document.documentElement.classList.add("kk-in");if(location.pathname==="/")window.__kkBoot=fetch("${HOME_BOOT_PATH}",{credentials:"same-origin"});if(window.__kkBoot)window.__kkBoot.catch(function(){})}catch(e){}})();`;
let leaving = false;
/** ログアウトを押した。移り終えるまでに届いた返事で、印を付け直さない */
export function leaveNow(): void { leaving = true; }
export function rememberSignedIn(on: boolean): void {
  if (on && leaving) return;
  try { if (on) localStorage.setItem(SIGNED_IN_KEY, "1"); else localStorage.removeItem(SIGNED_IN_KEY); } catch { /* 使えない端末ではロゴを出すだけ */ }
}
