// AI の名前とロゴを決める、ただ1つの場所 (2026-12-30)。
// 書いた AI によって「Claude Code」「AI」「codex-GL-01a296e0-send9」のようにばらばらに残るので、
// 画面には残った文字をそのまま出さず、ここで決めたロゴと名前だけを出す。
// どこでも「ロゴ＋名前1つ」で出す (2026-12-30 黒崎「名前もやな」)。画面と mcp-worker の両方から読む。

export type AiKind = "claude" | "codex" | "chatgpt" | "gemini" | "cursor" | "antigravity" | "other";

export const AI_NAME: Record<Exclude<AiKind, "other">, string> = {
  claude: "Claude", codex: "Codex", chatgpt: "ChatGPT", gemini: "Gemini", cursor: "Cursor", antigravity: "Antigravity",
};

/** 残っている文字 (AI が名乗った名前・つないだアプリの名前) から、どの AI かを決める。分からなければ other */
export function aiKindOf(text: string | null | undefined): AiKind {
  const t = text ?? "";
  if (/claude|anthropic/i.test(t)) return "claude";
  if (/codex/i.test(t)) return "codex"; // 「openai-mcp (Codex)」と名乗るので ChatGPT より先に見る
  if (/chatgpt|openai/i.test(t)) return "chatgpt";
  if (/gpt/i.test(t)) return "codex"; // モデル名だけ (gpt-6.1-sol) を書くのは Codex
  if (/antigravity/i.test(t)) return "antigravity";
  if (/gemini/i.test(t)) return "gemini";
  if (/cursor/i.test(t)) return "cursor";
  return "other";
}

/** 名前。分からなければ空 */
export function aiNameOf(text: string | null | undefined): string {
  const kind = aiKindOf(text);
  return kind === "other" ? "" : AI_NAME[kind];
}
