// 動かなくなったタスクを一覧からしまう (2026-12-30)。
// 止まったタスクは期限も担当の動きも無いまま残り続け、今やるタスクが埋もれていた
// (もちもつの残り360件のうち267件が14日以上動きなし)。
//
// しまうのは、社内の仕事で、こちらが動く番のまま N 日動いていない一番下のタスクだけ。
// お客様の仕事・人の返事待ち・期限のあるもの (完了の基準の期日・すぐ上の目標の期限が先のものも) はしまわず、AI が list_today で先に出す。
// status は active のまま shelved_at だけ立てる。動いたら (CLEAR_STALL_SET ほか) その場で戻る。
// 会社ごとの決まり (workspaces.shelve_rule) が無ければ何もしない。
import { ballText } from "./ball";

type DB = {
  prepare(sql: string): { bind(...args: unknown[]): { all<T>(): Promise<{ results?: T[] }>; run(): Promise<unknown> } };
};

export type ShelveRule = { days: number; keep: string[] };

export function parseShelveRule(raw: string | null | undefined): ShelveRule | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as { days?: unknown; keep?: unknown };
    if (typeof r.days !== "number" || !Number.isInteger(r.days) || r.days < 1) return null;
    return { days: r.days, keep: Array.isArray(r.keep) ? r.keep.filter((x): x is string => typeof x === "string") : [] };
  } catch {
    return null;
  }
}

const SQL_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
/** 動いたので一覧に戻す SET 句 */
export const UNSHELVE_SET = `shelved_at = NULL, touched_at = ${SQL_NOW}`;
/** 動いたと覚え、しまってあれば一覧に戻す。引数は id, workspace_id */
export const TOUCH_SQL = `UPDATE projects SET ${UNSHELVE_SET} WHERE id = ? AND workspace_id = ?`;
/** 渡した列の中身が変わるときだけ一覧に戻す SET 句。引数は columns と同じ並びの新しい値を2回 */
export const unshelveIfChanged = (columns: string[]): string => {
  const changed = columns.map((c) => `${c} IS NOT ?`).join(" OR ");
  return `shelved_at = CASE WHEN ${changed} THEN NULL ELSE shelved_at END, touched_at = CASE WHEN ${changed} THEN ${SQL_NOW} ELSE touched_at END`;
};

/** 現状に書いた「次に見る日: 2027-01-11」「判定日 2027-01-11」。複数あれば一番あとの日。無ければ null */
export function nextLookDate(state: string | null | undefined): string | null {
  let last: string | null = null;
  for (const m of (state ?? "").matchAll(/(?:次に見る日|判定日)[^0-9\n]{0,8}(\d{4}-\d{2}-\d{2})(?!\d)/g)) {
    if (!Number.isNaN(Date.parse(m[1])) && (!last || m[1] > last)) last = m[1];
  }
  return last;
}

// 人の動きを待っている書き方。「ボール: こちら (先方の確認待ち)」のようなものも、しまわない側に倒す
const WAITING = /先方|様|さん|待ち|判断|承認|返事|確認|OK/;

/** 完了の基準に、from かそれより後の期日 (2027-02-26 / 2027/2/26 / 2027年2月26日) が書いてあるか */
export function hasDateFrom(text: string | null | undefined, from: string): boolean {
  return [...(text ?? "").matchAll(/(?<!\d)(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})(?!\d)/g)]
    .some(([, y, m, d]) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` >= from);
}

/**
 * こちら (AI か、持ち主を決めていない社内) が動く番か。
 * 現状が空なら true。ボールの行が無ければ文全体から、人の動きを待っていないかを見る。
 * 「ボール」と書いてあるのに持ち主を読めないものは false (しまわない)。
 */
export function isOurTurn(state: string | null | undefined, memberNames: string[]): boolean {
  if (!state?.trim()) return true;
  const waitsForPerson = (s: string) => WAITING.test(s) || memberNames.some((n) => n.length >= 2 && s.includes(n));
  if (!state.includes("ボール")) return !waitsForPerson(state);
  // 行の途中に「…未着手。ボール: こちら」と書いたものも読む
  const ball = ballText(state) ?? state.match(/ボール[ \t　]*[:：][ \t　]*([^\n]+)/)?.[1]?.trim();
  return !!ball && /^(こちら|AI|Claude|Codex|なし)/.test(ball) && !waitsForPerson(ball);
}

/** 名簿の名前から、ボールの行に出てくる呼び方 (フルネーム・姓) */
export function callNames(names: (string | null)[]): string[] {
  const out = new Set<string>();
  for (const raw of names) {
    const name = raw?.trim();
    if (!name) continue;
    out.add(name);
    const parts = name.split(/[\s　]+/);
    out.add(parts.length > 1 ? parts[0] : name.length >= 3 ? name.slice(0, 2) : name);
  }
  return [...out];
}

export type IdleTask = { id: string; name: string; parent_id: string; parent_name: string | null; moved_at: string; look_date: string | null; customer: boolean; shelved: boolean };

const COMPANY = ["株式会社", "合同会社", "有限会社", "（株）", "(株)", "㈱", "㈲", "医療法人", "社会福祉法人", "学校法人", "宗教法人", "社団法人", "財団法人", "協同組合"];
const companyName = (col: string) => COMPANY.map((w) => `instr(coalesce(${col}, ''), '${w}') > 0`).join(" OR ");

// 最後に動いた時刻。ISO 文字列は辞書順で比べられる。scalar の max() は NULL が混ざると NULL になるので '' に寄せる
export const MOVED = `max(
  p.created_at, coalesce(p.state_updated_at, ''), coalesce(p.criteria_updated_at, ''), coalesce(p.touched_at, ''), coalesce(p.stalled_at, ''),
  coalesce((SELECT max(c.created_at) FROM chat_messages c WHERE c.goal_id = p.id), ''),
  coalesce((SELECT max(coalesce(s.done_at, s.created_at)) FROM task_steps s WHERE s.task_id = p.id), ''),
  coalesce((SELECT max(r.created_at) FROM resources r WHERE r.goal_id = p.id), ''),
  coalesce((SELECT max(g.assigned_at) FROM goal_members g WHERE g.goal_id = p.id), ''),
  coalesce((SELECT max(max(k.created_at, coalesce(k.completed_at, ''), coalesce(k.archived_at, ''))) FROM projects k WHERE k.parent_goal_id = p.id), '')
)`;

/** その地域での日付 (YYYY-MM-DD) */
export const localDay = (d: Date, tz: string): string => {
  try { return new Intl.DateTimeFormat("sv-SE", { timeZone: tz }).format(d); } catch { return d.toISOString().slice(0, 10); }
};

/**
 * こちらが動く番のまま rule.days 日動いていない、一番下のタスク。古い順。しまってあるものも含む。
 * customer = 会社名の目標か rule.keep の目標の下 (しまわない)。
 */
export async function listIdleTasks(db: DB, wsId: string, rule: ShelveRule, now: Date, tz: string): Promise<IdleTask[]> {
  const cutoff = new Date(now.getTime() - rule.days * 86400_000);
  const today = localDay(now, tz);
  const [{ results }, { results: members }] = await Promise.all([
    db.prepare(
      `WITH RECURSIVE tree(id, customer) AS (
         SELECT p.id, (${companyName("p.name")}) OR p.id IN (SELECT value FROM json_each(?2))
           FROM projects p WHERE p.workspace_id = ?1 AND p.parent_goal_id IS NULL AND p.status = 'active'
         UNION
         SELECT k.id, tree.customer OR (${companyName("k.name")}) OR k.id IN (SELECT value FROM json_each(?2))
           FROM tree CROSS JOIN projects k ON k.parent_goal_id = tree.id
          WHERE k.workspace_id = ?1 AND k.status = 'active'
       ),
       idle AS MATERIALIZED (
         SELECT p.id, p.name, p.parent_goal_id AS parent_id, par.name AS parent_name, p.current_state, p.completion_criteria, p.shelved_at, tree.customer, ${MOVED} AS moved_at
           FROM tree CROSS JOIN projects p ON p.id = tree.id JOIN projects par ON par.id = p.parent_goal_id
          WHERE p.archived_at IS NULL AND p.started_at IS NULL
            AND p.created_at < ?4 AND coalesce(p.state_updated_at, '') < ?4 AND coalesce(p.touched_at, '') < ?4
            AND coalesce(p.deadline, '') = '' AND coalesce(p.today_date, '') < ?3
            AND coalesce(substr(par.deadline, 1, 10), '') < ?3
            AND NOT EXISTS (SELECT 1 FROM projects c WHERE c.parent_goal_id = p.id AND c.workspace_id = ?1 AND c.status = 'active')
            AND NOT EXISTS (SELECT 1 FROM nodes n WHERE n.project_id = p.id AND n.completed_at IS NULL AND n.due_at IS NOT NULL)
       )
       SELECT * FROM idle WHERE moved_at < ?4 ORDER BY moved_at`
    ).bind(wsId, JSON.stringify(rule.keep), today, cutoff.toISOString())
      .all<Omit<IdleTask, "customer" | "look_date" | "shelved"> & { customer: number; current_state: string | null; completion_criteria: string | null; shelved_at: string | null }>(),
    db.prepare("SELECT name FROM members WHERE workspace_id = ? AND is_ai = 0").bind(wsId).all<{ name: string | null }>(),
  ]);
  const names = callNames((members ?? []).map((m) => m.name));
  // 見る日・完了の基準の期日が来てからも days 日は残す (見る日は、その間 list_today に出る)
  const lookBefore = localDay(cutoff, tz);
  return (results ?? []).flatMap(({ current_state, completion_criteria, customer, shelved_at, ...r }) => {
    const look_date = nextLookDate(current_state);
    if (look_date && look_date >= lookBefore) return [];
    // お客様の仕事は、動く番の人が書いていなければ誰も拾わないので出す。社内の仕事は、少しでも人待ちか先の期日があればしまわない
    if (!(customer && !current_state?.includes("ボール")) && !isOurTurn(current_state, names)) return [];
    if (!customer && hasDateFrom(completion_criteria, lookBefore)) return [];
    return [{ ...r, look_date, customer: !!customer, shelved: !!shelved_at }];
  });
}

/**
 * 決まりのある会社ごとに、しまう条件を今も満たすものだけがしまわれている状態にそろえる (毎時の cron)。
 * 条件から外れたもの (動いた・期限や担当が付いた・お客様の目標の下へ移した…) は、どの経路の変化でもここで戻る。
 * 返り値は新しくしまった件数。
 */
export async function sweepShelved(db: DB, now: Date): Promise<number> {
  const { results } = await db.prepare(
    `SELECT id, shelve_rule, coalesce(nullif(trim(timezone), ''), 'Asia/Tokyo') AS tz FROM workspaces
      WHERE shelve_rule IS NOT NULL OR id IN (SELECT DISTINCT workspace_id FROM projects WHERE shelved_at IS NOT NULL)`
  ).bind().all<{ id: string; shelve_rule: string | null; tz: string }>();
  let shelved = 0;
  for (const ws of results ?? []) {
    const rule = parseShelveRule(ws.shelve_rule);
    // 決まりを外した会社では、しまうものが0件 = 全部戻す
    const idle = rule ? (await listIdleTasks(db, ws.id, rule, now, ws.tz)).filter((t) => !t.customer) : [];
    await db.prepare(
      "UPDATE projects SET shelved_at = NULL WHERE workspace_id = ? AND shelved_at IS NOT NULL AND id NOT IN (SELECT value FROM json_each(?))"
    ).bind(ws.id, JSON.stringify(idle.map((t) => t.id))).run();
    const fresh = idle.filter((t) => !t.shelved).map((t) => t.id);
    if (!rule || !fresh.length) continue;
    // 選んでから書くまでに始めた・書き直したものは、しまわない
    const cutoff = new Date(now.getTime() - rule.days * 86400_000).toISOString();
    await db.prepare(
      `UPDATE projects SET shelved_at = ?1
        WHERE workspace_id = ?2 AND id IN (SELECT value FROM json_each(?3)) AND status = 'active' AND started_at IS NULL
          AND coalesce(state_updated_at, '') < ?4 AND coalesce(touched_at, '') < ?4`
    ).bind(now.toISOString(), ws.id, JSON.stringify(fresh), cutoff).run();
    shelved += fresh.length;
  }
  return shelved;
}

/** 一覧で折りたたむタスク */
export const isShelved = (g: { status: string; shelved_at?: string | null }): boolean => g.status === "active" && !!g.shelved_at;
