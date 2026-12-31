import { requireWorkspace } from "../../../lib/server/workspace";
import { json } from "../../../lib/server/db";
import { listMemberStatus } from "../../../lib/server/queries";

// メンバー画面 (管理者)。振った仕事が人ごとにどうなっているか
export async function GET(req: Request) {
  const ctx = await requireWorkspace(req);
  if (!ctx) return json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin") return json({ error: "forbidden" }, { status: 403 });
  return json(await listMemberStatus(ctx.user, ctx.workspaceId));
}
