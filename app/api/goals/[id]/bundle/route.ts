import { json } from "../../../../lib/server/db";
import { requireWorkspace, goalVisible, trimAncestors } from "../../../../lib/server/workspace";
import { goalBundle } from "../../../../lib/server/queries";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const wctx = await requireWorkspace(req);
  if (!wctx) return json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  // 見えるかの確認と中身の取得を同時に始める。見えなければ中身は捨てて 404
  const [visible, b] = await Promise.all([goalVisible(wctx, id), goalBundle(id, wctx.workspaceId)]);
  if (!visible || !b) return json({ error: "not found" }, { status: 404 });
  // パンくず: 見える範囲より上の親は名前も返さない
  b.ancestors = await trimAncestors(wctx, b.ancestors);
  return json(b);
}
