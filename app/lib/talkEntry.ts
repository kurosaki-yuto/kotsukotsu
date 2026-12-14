import type { Goal } from "./db";

// 現状やコメントに過去の商談が書かれていても、今の作業が営業とは限らない。
export function talkEntry(goal: Pick<Goal, "status" | "name" | "completion_criteria" | "current_state">) {
  if (goal.status !== "active") return null;
  if (/^コツコツトーク[:：]/.test(goal.completion_criteria || "") || goal.current_state?.includes("【ロープレ設定】")) {
    return "practice";
  }

  const name = goal.name.normalize("NFKC").replace(/\s/g, "");
  if (/資料(?!を?説明)|議事録|文字起こし|録画|レポート|報告書|見積書|請求|契約書|商談(?:数|室|記録)|データ入力|共有|メモを整理|日報|リスト|集計|日程を?調整|の記録|の整理|の分析|の振り返り|メール|台本|スクリプト|システム|入口|導線|表示条件|ボタン|機能|実装|修正/.test(name)) return null;
  if (/営業の?(?:新人)?研修|(?:電話応対|営業)の?ロープレ|商談練習|商談の?ロープレ|営業トーク練習/.test(name)) return "practice";
  if (/商談|テレアポ|架電|アポ(?:取り|を取|獲得|を獲得)|営業(?:電話|訪問|同行|を?かける|を?する)|訪問営業|(?:初回|顧客)の?ヒアリング|見込み客に電話|新規開拓営業|法人営業$|新規営業$|^営業$/.test(name)) return "sales";
  return null;
}
