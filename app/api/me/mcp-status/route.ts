import { json, first } from "../../../lib/server/db";
import { requireWorkspace } from "../../../lib/server/workspace";

// 自分の AI がこつこつに繋がったか。「はじめの設定（おすすめ）」と 設定 → AIと繋ぐ の「連携完了しました」に使う。
// MCP は initialize のたびに mcp_instruction_delivery に (ワークスペース, 本人の user id, 時刻, どのアプリか) を書く
// (mcp-worker/src/instructions.ts markInstructionsDelivered)。表は MCP が最初に呼ばれた時に作られるので、
// 表がまだ無いのは「誰もまだ繋いでいない」であって故障ではない。client の列は 2026-12-11 に足したので、
// まだ無い環境 (更新前の MCP) では時刻だけ返す。それ以外の失敗は 500 で返す。
const missing = (e: unknown, what: RegExp) => what.test(String((e as { message?: string })?.message ?? e));

export async function GET(req: Request) {
  const ctx = await requireWorkspace(req);
  if (!ctx) return json({ error: "unauthorized" }, { status: 401 });
  const args = [ctx.workspaceId, ctx.user.id] as const;
  try {
    let row: { delivered_at: string; client?: string | null } | null;
    try {
      row = await first<{ delivered_at: string; client: string | null }>(
        "SELECT delivered_at, client FROM mcp_instruction_delivery WHERE ws_id = ? AND actor_key = ?",
        ...args,
      );
    } catch (e) {
      if (!missing(e, /no such column/i)) throw e;
      row = await first<{ delivered_at: string }>(
        "SELECT delivered_at FROM mcp_instruction_delivery WHERE ws_id = ? AND actor_key = ?",
        ...args,
      );
    }
    return json({ connected: !!row, at: row?.delivered_at ?? null, client: row?.client ?? null });
  } catch (e) {
    if (missing(e, /no such table/i)) return json({ connected: false, at: null, client: null });
    throw e;
  }
}
