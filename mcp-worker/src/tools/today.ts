// MCP ツール (today)。index.ts の tools から切り出し。
import { z } from "zod";
import { ballRank, ballText, personKeys } from "../../../app/lib/ball";
import { listIdleTasks, localDay, nextLookDate, parseShelveRule, TOUCH_SQL } from "../../../app/lib/shelve";
import { workspaceToday } from "../today";
import type { Env } from "../env";
import { McpAuth, SUBTREE_CTE, ToolCtx, ToolDef, assertCanEdit, assertGoalInScope, assertNodeInScope, authForWorkspace, nowIso, reachableWorkspaces, resolveWho } from "../lib";

type Ws = { id: string; name: string };
type WsRow = { workspace: Ws };

// ---- 複数のワークスペースに所属している人の「自分の」一覧 ----
// 接続の既定は1つのワークスペースなので、別の会社・組織にも入っている人は
// 「自分のタスク」を聞かれても既定の分しか返らなかった (2026-10-26 黒崎指摘)。
// workspace を明示しなかったときは、本人が所属する全ワークスペースを、それぞれでの本人の
// 役割・担当範囲 (authForWorkspace) のまま回して集める。見える範囲は1つずつ聞いたときと同じ。

/** 全ワークスペースで回すか。ワークスペースキーの接続・workspace 明示・所属1つなら null */
async function workspacesToSpan(env: Env, auth: McpAuth, ctx?: ToolCtx): Promise<Ws[] | null> {
  if (ctx?.workspaceGiven || !auth.actor) return null;
  const all = await reachableWorkspaces(env, auth);
  if (all.length <= 1) return null;
  // 接続の既定を先頭に (並びが同じときの順)
  return [...all.filter((w) => w.id === auth.wsId), ...all.filter((w) => w.id !== auth.wsId)].map(({ id, name }) => ({ id, name }));
}

/** resolveWho で「その名前の人がこのワークスペースにいない」ときだけ見分ける (他の失敗は投げ直す) */
function isNotMemberHere(e: unknown): boolean {
  return /に当たるメンバーがいません/.test(String((e as { message?: string })?.message ?? e));
}

/** 各ワークスペースで fn を回す。メンバーがいないワークスペースは飛ばし、それ以外の失敗は errors に残す (0件と区別する) */
async function spanWorkspaces<T>(
  env: Env, base: McpAuth, list: Ws[], fn: (wsAuth: McpAuth, ws: Ws) => Promise<T>
): Promise<{ hits: { ws: Ws; value: T }[]; errors: { workspace: string; error: string }[]; notMember: unknown[] }> {
  const hits: { ws: Ws; value: T }[] = [];
  const errors: { workspace: string; error: string }[] = [];
  const notMember: unknown[] = [];
  for (const ws of list) {
    try {
      const wsAuth = await authForWorkspace(env, base, ws.id);
      hits.push({ ws, value: await fn(wsAuth, ws) });
    } catch (e) {
      if (isNotMemberHere(e)) { notMember.push(e); continue; }
      errors.push({ workspace: ws.name, error: String((e as { message?: string })?.message ?? e) });
    }
  }
  return { hits, errors, notMember };
}

const WHY_RANK: Record<string, number> = { today: 0, overdue_or_due_today: 1, in_progress: 2, due_soon: 3, other: 4 };

type MyTaskRow = { id: string; deadline: string | null; why: string } & Record<string, unknown>;

/** 1つのワークスペースでの list_my_tasks の本体 (SQL は従来どおり) */
async function myTasksIn(env: Env, wsId: string, auth: McpAuth, who: string, limit: number, offset: number) {
  const { email, name: memberName } = await resolveWho(env, wsId, auth, who);
  const { date: today } = await workspaceToday(env.DB, wsId);
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + 3);
  const soonDate = soon.toISOString().slice(0, 10);
  const scoped = !!auth.scopeRoots;
  // 番号付きの引数で書く。?7 は担当範囲 (scopeRoots) の JSON。範囲が無いときは使わない
  const cte = `WITH RECURSIVE sub(id) AS (
      SELECT id FROM projects WHERE workspace_id = ?3 AND id IN (SELECT value FROM json_each(?7))
      UNION
      SELECT p.id FROM sub s CROSS JOIN projects p ON p.parent_goal_id = s.id)`;
  const sql = `${scoped ? cte : ""}
    SELECT p.id, p.name, p.deadline, p.today_date, p.started_at, p.started_via,
           p.parent_goal_id, ${scoped ? "CASE WHEN par.id IN (SELECT id FROM sub) THEN par.name END" : "par.name"} AS parent_name,
           substr(p.completion_criteria, 1, 300) AS completion_criteria,
           substr(p.current_state, 1, 300) AS current_state,
           CASE WHEN p.today_date = ?1 THEN 'today'
                WHEN p.deadline IS NOT NULL AND substr(p.deadline, 1, 10) <= ?1 THEN 'overdue_or_due_today'
                WHEN p.started_at IS NOT NULL THEN 'in_progress'
                WHEN p.deadline IS NOT NULL AND substr(p.deadline, 1, 10) <= ?2 THEN 'due_soon'
                ELSE 'other' END AS why
      FROM projects p
      LEFT JOIN projects par ON par.id = p.parent_goal_id
     WHERE p.workspace_id = ?3
       AND p.status NOT IN ('done', 'archived') AND p.archived_at IS NULL AND p.shelved_at IS NULL
       AND EXISTS (SELECT 1 FROM goal_members gm JOIN members m ON m.id = gm.member_id
                    WHERE gm.goal_id = p.id AND m.workspace_id = ?3 AND lower(m.email) = lower(?4))
       AND NOT EXISTS (SELECT 1 FROM projects c
                        WHERE c.parent_goal_id = p.id AND c.workspace_id = ?3
                          AND c.status NOT IN ('done', 'archived') AND c.archived_at IS NULL)
       ${scoped ? "AND p.id IN (SELECT id FROM sub)" : ""}
     ORDER BY CASE why WHEN 'today' THEN 0 WHEN 'overdue_or_due_today' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'due_soon' THEN 3 ELSE 4 END,
              p.deadline IS NULL, p.deadline, p.order_idx
     LIMIT ?5 OFFSET ?6`;
  const binds: unknown[] = [today, soonDate, wsId, email, limit, offset];
  if (scoped) binds.push(JSON.stringify(auth.scopeRoots));
  const rows = ((await env.DB.prepare(sql).bind(...binds).all()).results ?? []) as MyTaskRow[];
  return { today, member: memberName, email, rows };
}

const PICKED_MAX = 5;
type Picked = { id: string; text: string; parent_name: string | null };

/**
 * 今日に入っていなくても、今日の話に出す物。しまう決まり (workspaces.shelve_rule) のある会社だけ。
 * - look_today: 現状に書いた「次に見る日」「判定日」が来て、その日からまだ動いていない物。ただの文字だったので、日が来ても誰も呼ばれなかった
 * - customer_idle: お客様の仕事で、こちらが動く番のまま止まっている物。一覧からしまわない代わりに、ここで先に出す (app/lib/shelve.ts)
 * 見える範囲の中で、本人の担当か、担当がいない物だけ。
 */
async function pickedForToday(env: Env, wsId: string, auth: McpAuth, today: string, skip: Set<string>) {
  const scoped = !!auth.scopeRoots;
  const email = auth.actor?.email?.trim() ?? "";
  const ws = await env.DB.prepare("SELECT shelve_rule, coalesce(nullif(trim(timezone), ''), 'Asia/Tokyo') AS tz FROM workspaces WHERE id = ?").bind(wsId)
    .first<{ shelve_rule: string | null; tz: string }>();
  const rule = parseShelveRule(ws?.shelve_rule);
  if (!ws || !rule) return null;
  const [dated, idle] = await Promise.all([
    env.DB.prepare(
      `SELECT p.id, p.name, p.current_state, coalesce(p.state_updated_at, p.created_at) AS moved_at, par.name AS parent_name, p.parent_goal_id AS parent_id
         FROM projects p LEFT JOIN projects par ON par.id = p.parent_goal_id
        WHERE p.workspace_id = ? AND p.status = 'active' AND p.archived_at IS NULL AND p.shelved_at IS NULL
          AND (p.current_state LIKE '%次に見る日%' OR p.current_state LIKE '%判定日%')`
    ).bind(wsId).all<{ id: string; name: string; current_state: string; moved_at: string; parent_name: string | null; parent_id: string | null }>(),
    listIdleTasks(env.DB as never, wsId, rule, new Date(), ws.tz),
  ]);
  const look = (dated.results ?? []).flatMap((r) => {
    const look_date = nextLookDate(r.current_state);
    // 見る日の当日か後に現状が書き直されていれば、もう見た
    return look_date && look_date <= today && localDay(new Date(r.moved_at), ws.tz) < look_date ? [{ ...r, look_date }] : [];
  }).sort((a, b) => a.look_date.localeCompare(b.look_date));
  const customer = idle.filter((r) => r.customer);
  const ids = [...new Set([...look, ...customer].map((r) => r.id))];
  if (!ids.length) return null;
  const { results: mine } = await env.DB.prepare(
    `${scoped ? SUBTREE_CTE : ""}
     SELECT p.id, ${scoped ? "p.parent_goal_id IN (SELECT id FROM sub)" : "1"} AS parent_seen FROM projects p
      WHERE p.workspace_id = ? AND p.id IN (SELECT value FROM json_each(?))
        ${scoped ? "AND p.id IN (SELECT id FROM sub)" : ""}
        ${email ? `AND (NOT EXISTS (SELECT 1 FROM goal_members g WHERE g.goal_id = p.id)
             OR EXISTS (SELECT 1 FROM goal_members g JOIN members m ON m.id = g.member_id
                         WHERE g.goal_id = p.id AND m.workspace_id = p.workspace_id AND lower(m.email) = lower(?)))` : ""}`
  ).bind(...(scoped ? [wsId, JSON.stringify(auth.scopeRoots)] : []), wsId, JSON.stringify(ids), ...(email ? [email] : []))
    .all<{ id: string; parent_seen: number }>();
  const seen = new Map((mine ?? []).map((r) => [r.id, !!r.parent_seen]));
  const take = <T extends { id: string; name: string; parent_name: string | null }>(rows: T[], extra: (r: T) => object) => {
    const all = rows.filter((r) => seen.has(r.id) && !skip.has(r.id));
    const list = all.slice(0, PICKED_MAX).map((r): Picked & object => ({ id: r.id, text: r.name, parent_name: seen.get(r.id) ? r.parent_name : null, ...extra(r) }));
    for (const r of list) skip.add(r.id);
    return { list, count: all.length };
  };
  return { look: take(look, (r) => ({ look_date: r.look_date })), customer: take(customer, (r) => ({ last_moved: localDay(new Date(r.moved_at), ws.tz) })) };
}

type TodayItem = { id: string; status?: string; completed_at?: string | null };
const OPEN_MAX = 5;
const CARRIED_MAX = 10;

/**
 * 今日に入れた物のほかに、今日の話に要る物。今日に入れる操作 (set_today) をしていない人が「今日のタスクは？」と
 * 聞くと、期限切れがあっても空しか返らず、聞くだけで何も進まなかった (2026-12-27 本番の記録で確認)。
 */
async function besidesToday(env: Env, wsId: string, auth: McpAuth, today: string, items: TodayItem[]) {
  const scoped = !!auth.scopeRoots;
  // 管理者には全員の分が見えるので、同僚の残りを本人の物として出さないよう担当で絞る。
  // ワークスペース全体のキーで繋いでいるときは「本人」が居ないので絞れない (次の一手も付けない)
  const email = auth.actor?.email?.trim() ?? "";
  const { results } = await env.DB.prepare(
    `${scoped ? SUBTREE_CTE : ""}
     SELECT p.id, p.name AS text, p.today_date, p.deadline FROM projects p
      WHERE p.workspace_id = ? AND p.today_date < ? AND p.status NOT IN ('done', 'archived') AND p.archived_at IS NULL AND p.shelved_at IS NULL
        ${scoped ? "AND p.id IN (SELECT id FROM sub)" : ""}
        ${email ? `AND (NOT EXISTS (SELECT 1 FROM goal_members g WHERE g.goal_id = p.id)
             OR EXISTS (SELECT 1 FROM goal_members g JOIN members m ON m.id = g.member_id
                         WHERE g.goal_id = p.id AND m.workspace_id = p.workspace_id AND lower(m.email) = lower(?)))` : ""}
      ORDER BY p.today_date DESC, p.order_idx, p.id LIMIT ${CARRIED_MAX + 1}`
  ).bind(...(scoped ? [wsId, JSON.stringify(auth.scopeRoots)] : []), wsId, today, ...(email ? [email] : []))
    .all<{ id: string; text: string; today_date: string; deadline: string | null }>();
  const carriedAll = results ?? [];
  const carried = carriedAll.slice(0, CARRIED_MAX);
  const shown = new Set([...items, ...carried].map((r) => r.id));
  const picked = await pickedForToday(env, wsId, auth, today, shown);
  const openAll = email
    ? (await myTasksIn(env, wsId, auth, "", OPEN_MAX + 1 + shown.size, 0)).rows.filter((r) => !shown.has(r.id))
    : [];
  const open = openAll.slice(0, OPEN_MAX).map((r) => ({ id: r.id, text: r.name, deadline: r.deadline, why: r.why }));
  // 旧アウトライナーの行には status が無く、済みは completed_at だけで分かる
  const nothingLeft = items.every((r) => r.status === "done" || r.status === "archived" || !!r.completed_at);
  return {
    carried_over: carried,
    carried_over_has_more: carriedAll.length > CARRIED_MAX,
    ...(picked?.customer.list.length ? { customer_idle: picked.customer.list, customer_idle_count: picked.customer.count } : {}),
    ...(picked?.look.list.length ? { look_today: picked.look.list, look_today_count: picked.look.count } : {}),
    my_open: open,
    my_open_has_more: openAll.length > OPEN_MAX,
    ...(email && nothingLeft && (carried.length || open.length || picked?.look.list.length || picked?.customer.list.length)
      ? {
          next_action:
            "今日に入れた未完了のタスクは無い。" +
            (picked?.customer.list.length ? "customer_idle (お客様の仕事で止まっている物) を先に、" : "") +
            (picked?.look.list.length ? "look_today (見る日が来た物) も、" : "") +
            "carried_over と my_open を本人に見せ、終わった物と今日やる物を聞く。" +
            "終わった物は complete_subtask、今日やる物は set_today、途中まで進んだ物は update_goal の current_state で記録する。",
        }
      : {}),
  };
}

type TurnItem = { id: string; name: string; parent_name: string | null; deadline: string | null; state_updated_at: string | null; ball: string | null; direct: boolean };

function turnOrder(a: TurnItem, b: TurnItem): number {
  if (!!a.deadline !== !!b.deadline) return a.deadline ? -1 : 1;
  if (a.deadline && b.deadline && a.deadline !== b.deadline) return a.deadline < b.deadline ? -1 : 1;
  if (a.direct !== b.direct) return a.direct ? -1 : 1;
  return (b.state_updated_at ?? "").localeCompare(a.state_updated_at ?? "");
}

/** 1つのワークスペースでの list_my_turn の本体 (判定は従来どおり) */
async function myTurnIn(env: Env, wsId: string, auth: McpAuth, who: string) {
  const { email, name } = await resolveWho(env, wsId, auth, who);
  const keys = personKeys(name || "");
  if (!keys.length) throw new Error("名簿に表示名が無いので、ボールの行と照らせません");
  const scoped = !!auth.scopeRoots;
  const cte = `WITH RECURSIVE sub(id) AS (
      SELECT id FROM projects WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))
      UNION
      SELECT p.id FROM sub s CROSS JOIN projects p ON p.parent_goal_id = s.id)`;
  const sql = `${scoped ? cte : ""}
    SELECT p.id, p.name, ${scoped ? "CASE WHEN par.id IN (SELECT id FROM sub) THEN par.name END" : "par.name"} AS parent_name, p.deadline, p.state_updated_at, p.current_state
      FROM projects p LEFT JOIN projects par ON par.id = p.parent_goal_id
     WHERE p.workspace_id = ?1 AND p.status NOT IN ('done', 'archived') AND p.archived_at IS NULL
       AND p.current_state LIKE '%ボール%'
       ${scoped ? "AND p.id IN (SELECT id FROM sub)" : ""}`;
  const stmt = scoped ? env.DB.prepare(sql).bind(wsId, JSON.stringify(auth.scopeRoots)) : env.DB.prepare(sql).bind(wsId);
  const rows = ((await stmt.all()).results ?? []) as { id: string; name: string; parent_name: string | null; deadline: string | null; state_updated_at: string | null; current_state: string }[];
  const items: TurnItem[] = rows.flatMap((r) => {
    const ball = ballText(r.current_state);
    const rank = ball ? ballRank(ball, keys) : 0;
    return rank ? [{ id: r.id, name: r.name, parent_name: r.parent_name, deadline: r.deadline, state_updated_at: r.state_updated_at, ball, direct: rank === 1 }] : [];
  });
  items.sort(turnOrder);
  return { member: name, email, items };
}

export const todayTools: Record<string, ToolDef> = {
  // ---- today ----
  // 「今日やる」は2つのテーブルに載っている。type: "goal" が生きているモデル
  // (projects — アプリが描画しているもの。set_today が書く)、
  // type: "node" が旧アウトライナー (nodes — UI からは切れているが、過去に
  // set_today で入れたものと due リマインダーがまだ参照している)。両方返す。
  // 以前は nodes だけを見ていたため、list_today が常に
  // 空を返していた (データが無いのではなく線が繋がっていなかった)。
  list_today: {
    description:
      "指定した日 (today_date) に入っているものを全部返す。日付の省略時はワークスペースのタイムゾーン " +
      "(workspaces.timezone、既定 Asia/Tokyo) での今日。各行の type は \"goal\" (今の形。今日に入れたゴール・タスク) " +
      "か \"node\" (旧アウトライナーの行)。済みかどうかは status='done' / completed_at で分かる。" +
      "今日を見たときは、前の日に入れたまま未完了の分 (carried_over・最大10件。本人の担当と、担当がいない物) と、" +
      "今日に入っていない本人の担当タスク (my_open・期限切れ→進行中→期限が近い順に最大5件) も返す。" +
      "look_today は現状に書いた「次に見る日」「判定日」が来た物、customer_idle はお客様の仕事で止まっている物 (古い順に最大5件、件数は _count)。あれば先に本人へ出す。" +
      "それより多いときは carried_over_has_more / my_open_has_more が true (残りは list_my_tasks で見られる)。",
    schema: z.object({
      date: z.string().optional().describe("YYYY-MM-DD。省略時はワークスペースのタイムゾーンでの今日"),
    }),
    handler: async (args, env, wsId, auth) => {
      const { date: today } = await workspaceToday(env.DB, wsId);
      const date = args.date ?? today;
      const scoped = !!auth.scopeRoots;
      const rootsJson = scoped ? JSON.stringify(auth.scopeRoots) : null;

      // 生きているモデル: projects.today_date
      const goalSql = scoped
        ? `${SUBTREE_CTE}
           SELECT 'goal' AS type, p.id, p.name AS text, p.status, p.completed_at, p.deadline,
                  p.parent_goal_id AS project_id, CASE WHEN par.id IN (SELECT id FROM sub) THEN par.name END AS project_name, p.order_idx
             FROM projects p LEFT JOIN projects par ON par.id = p.parent_goal_id
            WHERE p.today_date = ? AND p.workspace_id = ? AND p.id IN (SELECT id FROM sub)
            ORDER BY p.order_idx`
        : `SELECT 'goal' AS type, p.id, p.name AS text, p.status, p.completed_at, p.deadline,
                  p.parent_goal_id AS project_id, par.name AS project_name, p.order_idx
             FROM projects p LEFT JOIN projects par ON par.id = p.parent_goal_id
            WHERE p.today_date = ? AND p.workspace_id = ?
            ORDER BY p.order_idx`;
      const goalBinds = scoped ? [wsId, rootsJson, date, wsId] : [date, wsId];
      const goals = await env.DB.prepare(goalSql).bind(...goalBinds).all();

      // 旧アウトライナー: nodes.today_date
      const nodeSql = scoped
        ? `${SUBTREE_CTE}
           SELECT 'node' AS type, n.*, p.name AS project_name
             FROM nodes n JOIN projects p ON p.id = n.project_id
            WHERE n.today_date = ? AND n.workspace_id = ? AND n.project_id IN (SELECT id FROM sub)
            ORDER BY p.order_idx, n.order_idx`
        : `SELECT 'node' AS type, n.*, p.name AS project_name
             FROM nodes n JOIN projects p ON p.id = n.project_id
            WHERE n.today_date = ? AND n.workspace_id = ?
            ORDER BY p.order_idx, n.order_idx`;
      const nodeBinds = scoped ? [wsId, rootsJson, date, wsId] : [date, wsId];
      const nodes = await env.DB.prepare(nodeSql).bind(...nodeBinds).all();

      const items = [...(goals.results ?? []), ...(nodes.results ?? [])] as TodayItem[];
      if (date !== today) return { date, items };
      return { date, items, ...(await besidesToday(env, wsId, auth, today, items)) };
    },
  },

  // 「自分の、今手を動かすタスク」の一覧。list_goals は会社全体で担当も出ないので、
  // 予定を組む (app/lib/planDay.ts) ときに AI が自分のタスクを選べなかった (2026-10-05 実データで確認)。
  // 担当 (goal_members) が自分で、未完了で、未完了の子を持たない一番下のタスクだけを、優先の順で返す。
  list_my_tasks: {
    description:
      "自分が担当している未完了のタスク (未完了の子を持たない一番下のもの) を、優先の順で返す。" +
      "長く動かず一覧からしまったものは返さない (list_goals の include_shelved で見られる)。" +
      "順番: 今日に入れたもの → 期限切れ・今日まで → 進行中 → 期限が3日以内 → その他。各行の why がどれに当たるか。" +
      "completion_criteria / current_state は先頭300字。" +
      "他のメンバーの分は member に名前 (姓だけ・スペース抜きでも可) かメールを渡す。1回に返すのは1人分。" +
      "見える範囲は今までどおり (担当範囲が決まっている人は、その範囲のタスクだけ)。" +
      "複数のワークスペースに所属している人は、workspace を渡さなければ所属する全ワークスペースから集め、各行に workspace (id・名前) を付けて返す。1つに絞るときは workspace を渡す。",
    schema: z.object({
      member: z.string().optional().describe("誰のタスクか。名前 (例: 山田 / 山田太郎) かメール。省略時は接続している本人"),
      email: z.string().optional().describe("旧引数。member と同じ扱い"),
      limit: z.number().int().min(1).max(100).optional().describe("既定 30"),
      offset: z.number().int().min(0).optional().describe("既定 0"),
    }),
    handler: async (args, env, wsId, auth, ctx) => {
      // 誰のタスクか: member (名前かメール) → 接続している本人。名前はコメントの @メンションと同じ照合
      const who = (args.member || args.email || "").trim();
      const limit = args.limit ?? 30;
      const offset = args.offset ?? 0;
      const span = await workspacesToSpan(env, auth, ctx);
      if (!span) {
        const r = await myTasksIn(env, wsId, auth, who, limit + 1, offset);
        return { today: r.today, member: r.member, email: r.email, items: r.rows.slice(0, limit), hasMore: r.rows.length > limit, offset };
      }
      // 全ワークスペース: 各所で先頭から offset+limit+1 件取り、並び順 (why → 期限) で混ぜてから切る
      const { hits, errors, notMember } = await spanWorkspaces(env, auth, span, (a, ws) => myTasksIn(env, ws.id, a, who, offset + limit + 1, 0));
      if (!hits.length && !errors.length) throw notMember[0];
      const merged: (MyTaskRow & WsRow)[] = hits.flatMap(({ ws, value }) => value.rows.map((r) => ({ ...r, workspace: ws })));
      const wsOrder = new Map(span.map((w, i) => [w.id, i]));
      const keyed = merged.map((r, i) => ({ r, i }));
      keyed.sort((x, y) => {
        const a = x.r, b = y.r;
        const ra = WHY_RANK[a.why] ?? 9, rb = WHY_RANK[b.why] ?? 9;
        if (ra !== rb) return ra - rb;
        if (!!a.deadline !== !!b.deadline) return a.deadline ? -1 : 1;
        if (a.deadline && b.deadline && a.deadline !== b.deadline) return a.deadline < b.deadline ? -1 : 1;
        const wa = wsOrder.get(a.workspace.id) ?? 0, wb = wsOrder.get(b.workspace.id) ?? 0;
        return wa !== wb ? wa - wb : x.i - y.i;
      });
      const all = keyed.map((k) => k.r);
      const first = hits.find((h) => h.ws.id === wsId) ?? hits[0];
      return {
        today: first?.value.today,
        member: first?.value.member ?? null,
        email: first?.value.email ?? null,
        workspaces: hits.map(({ ws }) => ({ id: ws.id, name: ws.name })),
        ...(errors.length ? { errors } : {}),
        items: all.slice(offset, offset + limit),
        hasMore: all.length > offset + limit,
        offset,
      };
    },
  },

  // 「あなたの番」: 現状の「ボール:」の行に名前があるタスク (app/lib/ball.ts。アプリのタスク画面と同じ判定)
  list_my_turn: {
    description:
      "自分 (または member で指定したメンバー) の番になっている未完了タスクを返す。各タスクの現状の「ボール:」の行に、その人の名前 (フルネームか姓) が書かれているもの。" +
      "direct=true は「ボール: 山田 (…)」のように持ち主として書かれたもの、false は「ボール: こちら (山田の判断待ち)」のように括弧の中に出るもの。" +
      "並びは 期限があるもの → 持ち主として書かれたもの → 現状が新しい順。" +
      "複数のワークスペースに所属している人は、workspace を渡さなければ所属する全ワークスペースから集め、各行に workspace (id・名前) を付けて返す。1つに絞るときは workspace を渡す。",
    schema: z.object({
      member: z.string().optional().describe("誰の番か。名前 (姓だけでも可) かメール。省略時は接続している本人"),
    }),
    handler: async (args, env, wsId, auth, ctx) => {
      const who = (args.member || "").trim();
      const span = await workspacesToSpan(env, auth, ctx);
      if (!span) {
        const r = await myTurnIn(env, wsId, auth, who);
        return { member: r.member, email: r.email, count: r.items.length, items: r.items };
      }
      const { hits, errors, notMember } = await spanWorkspaces(env, auth, span, (a, ws) => myTurnIn(env, ws.id, a, who));
      if (!hits.length && !errors.length) throw notMember[0];
      const items: (TurnItem & WsRow)[] = hits.flatMap(({ ws, value }) => value.items.map((it) => ({ ...it, workspace: ws })));
      items.sort(turnOrder);
      const first = hits.find((h) => h.ws.id === wsId) ?? hits[0];
      return {
        member: first?.value.member ?? null,
        email: first?.value.email ?? null,
        workspaces: hits.map(({ ws }) => ({ id: ws.id, name: ws.name })),
        ...(errors.length ? { errors } : {}),
        count: items.length,
        items,
      };
    },
  },

  set_today: {
    description:
      "1件をある日の予定に入れる、または外す。date = null でどの日からも外す。" +
      "id はゴール (タスク) の id でも、旧アウトライナーの node id でもよい。先にゴールとして探し、無ければ node として扱う。",
    schema: z.object({
      id: z.string().min(1).optional().describe("ゴール (タスク) の id、または旧アウトライナーの node id"),
      nodeId: z.string().min(1).optional().describe("旧引数名。id と同じ扱い"),
      date: z.string().nullable().describe("YYYY-MM-DD。null で外す"),
    }),
    handler: async (args, env, wsId, auth) => {
      const id: string | undefined = args.id ?? args.nodeId;
      if (!id) throw new Error("id が必要です");

      // まずゴールとして扱う (生きているモデル)。
      const asGoal = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND workspace_id = ?")
        .bind(id, wsId).first<{ id: string }>();
      if (asGoal) {
        await assertGoalInScope(env, auth, id);
        await assertCanEdit(env, wsId, auth, id);
        await env.DB.prepare("UPDATE projects SET today_date = ? WHERE id = ? AND workspace_id = ?")
          .bind(args.date, id, wsId).run();
        if (args.date) await env.DB.prepare(TOUCH_SQL).bind(id, wsId).run();
        return { type: "goal", ...(await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND workspace_id = ?").bind(id, wsId).first() as object) };
      }

      // 見つからなければ旧アウトライナーの node。
      await assertNodeInScope(env, auth, id);
      const res = await env.DB.prepare(
        "UPDATE nodes SET today_date = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
      )
        .bind(args.date, nowIso(), id, wsId)
        .run();
      if (!res.meta.changes) throw new Error(`not found: ${id}`);
      return { type: "node", ...(await env.DB.prepare("SELECT * FROM nodes WHERE id = ? AND workspace_id = ?").bind(id, wsId).first() as object) };
    },
  },

};
