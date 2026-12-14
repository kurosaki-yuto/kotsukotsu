import assert from "node:assert/strict";
import test from "node:test";
import { talkEntry } from "../app/lib/talkEntry.ts";

const task = { status: "active", name: "予算を聞き出す", completion_criteria: null, current_state: null };
for (const [expected, names] of [
  ["sales", ["商談で資料を説明する", "初回のヒアリング", "初回商談", "法人営業", "営業電話をかける", "初回ヒアリング", "新規のアポ取り", "テレアポ", "見込み客に架電", "A社に営業する", "新規営業をかける", "顧客に営業電話", "新規アポを獲得する"]],
  ["practice", ["新人の電話応対ロープレ", "新人の営業研修", "営業の新人研修", "営業ロープレ", "商談練習"]],
  [null, ["商談室の予約", "商談後のデータ入力", "商談記録を書く", "商談の日程を調整する", "商談内容を共有する", "請求書を作る", "開発", "3営業日以内に返信", "営業資料の作成", "商談の議事録整理", "商談の分析", "営業会議", "商談日程調整", "商談練習ボタンを追加", "商談後のお礼メール", "商談後の請求", "商談メモを整理", "営業日報", "商談の振り返り記事を書く", "商談数の確認"]],
]) {
  for (const name of names) test(name, () => assert.equal(talkEntry({ ...task, name, current_state: "昨日商談した" }), expected));
}

for (const prefix of ["コツコツトーク:", "コツコツトーク："]) {
  test(prefix, () => assert.equal(talkEntry({ ...task, completion_criteria: prefix + " 店長 を 1回練習し、「予算」を聞き出す" }), "practice"));
}
test("明示した練習設定", () => assert.equal(talkEntry({ ...task, current_state: "【ロープレ設定】店長" }), "practice"));
for (const status of ["done", "archived"]) {
  test(status, () => assert.equal(talkEntry({ ...task, status, name: "商談", completion_criteria: "コツコツトーク: 店長 を 1回" }), null));
}
test("練習機能の開発タスク", () => assert.equal(talkEntry({ ...task, name: "トークをレコと並べ、商談練習の入口を営業・研修タスクに絞る" }), null));
