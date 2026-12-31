"use client";

import { useSyncExternalStore } from "react";
import { AI_NAME } from "./aiName";

// short: 短い指示文を渡す (URL の長さに上限があるアプリ)。全文はクリップボードに入れているので、足りなければ貼れる
//   Antigravity: antigravity://open?prompt= でホームの入力欄に入る (2.34.0 の画面のコードで確認、2026-12-01 全文が入るのを Mac で確認)
//   Cursor: 公式の prompt ディープリンク (cursor.com/docs/reference/deeplinks)。URL は 8000 字ほどまでという報告があるため短い方を渡す。
//           実機で入るかは未確認 (2026-12-01 黒崎の Mac の Cursor が未ログイン) なので、画面には「コピーして開く」と出す
export const APPS = [
  { key: "claude", logo: "claude", label: AI_NAME.claude, short: false, url: (q: string) => `claude://code/new?q=${q}` },
  { key: "codex", logo: "codex", label: AI_NAME.codex, short: false, url: (q: string) => `codex://threads/new?prompt=${q}` },
  { key: "antigravity", logo: "antigravity", label: AI_NAME.antigravity, short: false, url: (q: string) => `antigravity://open?prompt=${q}` },
  { key: "cursor", logo: "cursor", label: AI_NAME.cursor, short: true, url: (q: string) => `cursor://anysphere.cursor-deeplink/prompt?text=${q}` },
] as const;

// 「AIで進める」を押したときに開く AI。設定 › 個人設定 で選ぶ (2026-12-22 黒崎)。
// 入っているアプリは端末ごとに違うので、リポジトリ (kk:cloudRepo) と同じくその端末に覚える。
// web はブラウザの Claude Code。スマホで開けるのは Claude だけなので、web 以外を選んでいてもスマホでは Claude アプリを開く
export type LaunchKey = (typeof APPS)[number]["key"] | "web";
export const LAUNCH_CHOICES: { key: LaunchKey; logo: (typeof APPS)[number]["logo"]; label: string }[] = [
  ...APPS.map(({ key, logo, label }) => ({ key, logo, label })),
  { key: "web", logo: "claude", label: `${AI_NAME.claude}（ブラウザ）` },
];
const KEY = "kk:defaultAi";
const CHANGED = "kk:defaultAi:changed";

function read(): LaunchKey {
  try {
    const v = localStorage.getItem(KEY);
    return LAUNCH_CHOICES.find((c) => c.key === v)?.key ?? "claude";
  } catch { return "claude"; /* private mode */ }
}
function subscribe(fn: () => void): () => void {
  window.addEventListener("storage", fn);
  window.addEventListener(CHANGED, fn);
  return () => { window.removeEventListener("storage", fn); window.removeEventListener(CHANGED, fn); };
}
export function useDefaultAi(): LaunchKey {
  return useSyncExternalStore(subscribe, read, () => "claude");
}
/** 覚えられたら true。シークレットウィンドウなどで保存できなければ false */
export function saveDefaultAi(k: LaunchKey): boolean {
  try { localStorage.setItem(KEY, k); } catch { return false; }
  window.dispatchEvent(new Event(CHANGED));
  return true;
}
