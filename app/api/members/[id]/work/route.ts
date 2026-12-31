import { requireWorkspace } from "../../../../lib/server/workspace";
import { bad, json } from "../../../../lib/server/db";
import { getMemberWork, PROFILE_TEXT_MAX, saveMemberProfile } from "../../../../lib/server/queries";
import type { MemberProfile } from "../../../../lib/memberStatus";

// メンバー画面 (管理者) で1人を開いたとき: 本人が終えた仕事・本人の目標・使える時間
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireWorkspace(req);
  if (!ctx) return json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin") return json({ error: "forbidden" }, { status: 403 });
  const work = await getMemberWork((await params).id, ctx.workspaceId);
  return work ? json(work) : json({ error: "not found" }, { status: 404 });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireWorkspace(req);
  if (!ctx) return json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin") return json({ error: "forbidden" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const patch: Partial<MemberProfile> = {};
  for (const col of ["own_goal", "available_time"] as const) {
    const v = body?.[col];
    if (v === undefined) continue;
    if (typeof v !== "string") return bad("文字で入れてください");
    if (v.trim().length > PROFILE_TEXT_MAX) return bad(`${PROFILE_TEXT_MAX}字までです`);
    patch[col] = v.trim() || null;
  }
  if (!Object.keys(patch).length) return bad("変える内容がありません");
  return (await saveMemberProfile((await params).id, ctx.workspaceId, patch)) ? json({ ok: true }) : json({ error: "not found" }, { status: 404 });
}
