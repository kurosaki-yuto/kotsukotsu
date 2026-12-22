import "server-only";
import { json, db } from "./db";
import { goalVisible, viewRoots, requireGoalEdit, type WorkspaceCtx } from "./workspace";
import { getTemplate, templateViewer } from "./queries";
import { canReadTemplate } from "./templateCore";
import { isAncestorOfAny } from "./resourcesCore";

// R2 のキーの決まりと、誰が読めて誰が書けるか。
//   ゴールのファイル: <ワークスペース>/<ゴールid>/<uuid>-<名前>
//   型のファイル    : <ワークスペース>/templates/<型id>/<uuid>-<名前>
// 型のファイルは、型を振ったゴールのリソースからも同じキーで参照する (コピーしない)。
// ゴール側でリソースを消しても、削除はゴールの接頭辞のキーにしか効かないので型のファイルは残る。
export type FileTarget = { kind: "goal"; goalId: string } | { kind: "template"; templateId: string };

export function keyPrefix(wsId: string, t: FileTarget): string {
  return t.kind === "goal" ? `${wsId}/${t.goalId}/` : `${wsId}/templates/${t.templateId}/`;
}

/** キーからどのゴール・型のファイルかを読む。ワークスペースが違う・形が違うキーは null。 */
export function targetOfKey(wsId: string, key: string): FileTarget | null {
  const parts = key.split("/");
  if (parts[0] !== wsId || parts.some((p) => !p || p === "." || p === "..")) return null;
  if (parts[1] === "templates") return parts.length >= 4 ? { kind: "template", templateId: parts[2] } : null;
  return parts.length >= 3 ? { kind: "goal", goalId: parts[1] } : null;
}

/**
 * 読めるか:
 * - ゴールのファイル: そのゴールが見える人。加えて、その下のタスクを見られる人も読める
 *   (上のゴールの資料はタスクに要る情報。黒崎判断 2026-11-02)
 * - 型のファイル: その型を読める人 (型の見える範囲。templates.visibility)
 */
export async function canReadTarget(ctx: WorkspaceCtx, t: FileTarget): Promise<boolean> {
  if (t.kind === "goal") {
    // キーのワークスペースは targetOfKey で確かめ済み。ゴールが消えた後のファイルも管理者は読める
    if (ctx.role === "admin" || (await goalVisible(ctx, t.goalId))) return true;
    const roots = await viewRoots(ctx);
    return !!roots && roots.length > 0 && isAncestorOfAny(db(), ctx.workspaceId, t.goalId, roots);
  }
  const tpl = await getTemplate(t.templateId, ctx.workspaceId);
  return !!tpl && canReadTemplate(db(), ctx.workspaceId, tpl.id, templateViewer(ctx));
}

/** 書けるか: ゴールは編集できる人、型は管理者と型を作った本人。だめなら応答を返す。 */
export async function denyWrite(ctx: WorkspaceCtx, t: FileTarget): Promise<Response | null> {
  if (t.kind === "goal") return requireGoalEdit(ctx, t.goalId);
  const tpl = await getTemplate(t.templateId, ctx.workspaceId);
  if (!tpl || tpl.archived_at) return json({ error: "not found" }, { status: 404 });
  if (!(ctx.role === "admin" || (!!tpl.created_by && tpl.created_by === ctx.user.id))) return json({ error: "forbidden" }, { status: 403 });
  return null;
}
