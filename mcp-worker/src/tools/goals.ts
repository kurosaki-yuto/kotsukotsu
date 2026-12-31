// MCP ツール (goals)。index.ts の tools から切り出し。
import { z } from "zod";
import { findPrecedents, PRECEDENTS_NOTE, privacyProblem, upsertPlaybook, shouldRecordPlaybook, recordPlaybookAction } from "../playbooks";
import { kataForGoal, kataNote, templateIdForGoal } from "../kata";
import { exportTemplate } from "../../../app/lib/server/templateCore";
import { COMPLETION_CRITERIA_DOC, CURRENT_STATE_DOC } from "../instructions";
import { CLEAR_STALL_SET } from "../../../app/lib/stall";
import { TOUCH_SQL, UNSHELVE_SET, unshelveIfChanged } from "../../../app/lib/shelve";
import { inheritedResources, FILES_NOTE } from "../../../app/lib/server/resourcesCore";
import { criteriaProblem, stateProblem, deadlineProblem, hasNoDeadlineNote, NO_DEADLINE_KINDS, keepNoDeadlineNote, realDay, resultProblem, matchCriteriaLine, numberedCriteria, CONFIRM_NOTE } from "../../../app/lib/server/qualityCore";
import { workspaceToday } from "../today";
import type { Env } from "../env";
import { type McpAuth, GOAL_LIST_COLUMNS, SUBTREE_CTE, ToolDef, templateViewerOf, canEditGoal, assertCanEdit, assertGoalInScope, assignCreatorAsHolder, clearStartedOnParent, formatFieldText, goalInScope, inheritAssigneeFromAncestors, memberIdForUser, nowIso, parentStateNote, recordRecipients, resolveCreator, startedVia, taskProgress, uid } from "../lib";

// get_goal の ancestors。上の親の鎖を [一番上 ... 直接の親] で返す。担当の範囲の外の親は名前だけ・read_only
// (2026-12-04 黒崎「振ったタスクが何に紐づいてるか見せて、上は編集させない」。Web の trimAncestors と同じ決まり)。
// 範囲の外の親の中身・兄弟は返さない。開く・書くは今までどおり assertGoalInScope で not found。
async function ancestorChain(env: Env, wsId: string, auth: McpAuth, parentId: string | null) {
  const chain: { id: string; name: string; read_only?: true }[] = [];
  let cur = parentId;
  let guard = 0;
  while (cur && guard++ < 30) {
    const r = await env.DB.prepare("SELECT id, name, parent_goal_id FROM projects WHERE id = ? AND workspace_id = ?")
      .bind(cur, wsId).first<{ id: string; name: string; parent_goal_id: string | null }>();
    if (!r) break;
    chain.unshift({ id: r.id, name: r.name });
    cur = r.parent_goal_id;
  }
  if (!auth.scopeRoots) return chain;
  // 根 (担当・招待の範囲) より上だけを read_only にする。鎖の中に根が無いのは自分で作ったゴールなど: 全部 read_only
  let at = chain.findIndex((g) => auth.scopeRoots!.includes(g.id));
  if (at < 0) at = chain.length;
  return chain.map((g, i) => (i < at ? { ...g, read_only: true as const } : g));
}

// 名前・現状・完了の基準の上限 (Web の編集 API の GOAL_TEXT_MAX と同じ)。
// MCP だけ上限が無いと、ここで入った長文を画面が触っただけで切ってしまう。
const GOAL_TEXT_MAX = 20000;
function assertTextLen(fields: Record<string, unknown>) {
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "string" && v.length > GOAL_TEXT_MAX) {
      throw new Error(`${k} は${GOAL_TEXT_MAX.toLocaleString()}字までです (今は${v.length.toLocaleString()}字)。長い資料はファイルか外部のURLにして、ここには要点とリンクを書いてください`);
    }
  }
}

// 期限。実在する YYYY-MM-DD だけを受ける (「来週金曜」のような期日は画面の期日欄に出ない)
function parseDay(raw: string): string {
  const day = realDay(raw);
  if (!day) throw new Error(`deadline は YYYY-MM-DD の実在する日付にしてください (受け取った値: ${raw.slice(0, 40)})`);
  return day;
}

const MISSING_NOTE =
  "このタスクは missing の項目が空。手を動かす前に update_goal で入れる。deadline は約束した日、無ければ上の目標の期限から逆算した日。" +
  "顧客や事業の箱のように終わりの日が無いものは、期限を入れずに、現状へ「期限なし: 顧客の箱」のような1行を足す。" +
  "completion_criteria は他人が○×を付けられる形。空の欄に入れるだけなら確認は要らない。入れた内容は本人に一言伝える";

type StepRow = { id: string; text: string; order_idx: number; done_at: string | null };
async function listTaskSteps(env: { DB: D1Database }, wsId: string, taskId: string): Promise<StepRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT id, text, order_idx, done_at FROM task_steps WHERE task_id = ? AND workspace_id = ? ORDER BY order_idx, created_at"
  ).bind(taskId, wsId).all<StepRow>();
  return results ?? [];
}

// 親の完了の基準のどの行を埋めるタスクか (closes) を確かめる。親に基準が無い・行が見つからないときは理由を投げる。
function closesOrThrow(parentCriteria: string | null, closes: string | undefined, parentId: string): string {
  if (!parentCriteria?.trim()) {
    throw new Error(`親 (${parentId}) に完了の基準がありません。タスクは「親の完了の基準」と「親の現状」の差から足すので、先に update_goal で親の完了の基準を書いてください`);
  }
  const list = numberedCriteria(parentCriteria);
  if (!closes?.trim()) {
    throw new Error(`closes が要ります。このタスクが埋める親の完了の基準の行を、行番号か文の一部で渡してください。親の完了の基準:\n${list}\nどの行にも当たらないタスクなら、足す前に親の完了の基準が足りていないかを考え、要るなら update_goal で基準を直してください (本人の確認が出ます)`);
  }
  const line = matchCriteriaLine(parentCriteria, closes);
  if (!line) throw new Error(`closes「${closes.slice(0, 60)}」が親の完了の基準のどの行にも当たりません。行番号か、その行の文の一部で渡してください。親の完了の基準:\n${list}`);
  return line;
}

// list_goals が完了の基準と現状も返す件数と、その文の合計の上限
const LIST_DETAIL_ROWS = 40;
const LIST_DETAIL_CHARS = 24000;

type MemberRow = { id: string; name: string; email: string | null };
// 担当の名前からメンバーを1人に決める。同じ名前が複数・見つからないときは、推測で付けずに理由を返す。
function findMember(members: MemberRow[], raw: string): MemberRow | string {
  const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").replace(/(さん|様|くん|ちゃん)$/, "");
  const want = norm(raw);
  if (!want) return "担当の名前が空です";
  const byKey = members.find((m) => m.id === raw.trim() || (m.email && m.email.toLowerCase() === raw.trim().toLowerCase()));
  if (byKey) return byKey;
  const exact = members.filter((m) => norm(m.name) === want);
  const hit = exact.length ? exact : members.filter((m) => norm(m.name).startsWith(want));
  if (hit.length === 1) return hit[0];
  return hit.length
    ? `担当「${raw}」に当たる人が複数います。メールか id で渡してください: ${hit.map((m) => `${m.name} (${m.email ?? m.id})`).join("、")}`
    : `担当「${raw}」が見つかりません。メンバー: ${members.map((m) => m.name).join("、")}`;
}

// しまっていない行 (ほとんど) には shelved_at を付けない
const dropEmptyShelved = <T extends { shelved_at: string | null }>({ shelved_at, ...r }: T) => (shelved_at ? { ...r, shelved_at } : r);

export const goalsTools: Record<string, ToolDef> = {
  list_goals: {
    description:
      "目標とタスクの一覧。未完了だけを、完了の基準と現状つきで返すので、会社の今の状態はこの1回で分かる" +
      ` (${LIST_DETAIL_ROWS}件を超えると名前だけ。そのときは goalId で、見たい目標の下だけに絞る)。` +
      "comments と files は件数で、0 の仕事はこれ以上読む物が無いので開かなくてよい。" +
      "名前や中身で探すときは query。終わった仕事も見るときは include_done: true。続きは offset。" +
      "長く動かず一覧からしまった仕事 (shelved_at が付く) は、query で探すか include_shelved: true で返る。目標の行の shelved_children がその件数で、付いていたら、似たタスクを足す前に見る。",
    schema: z.object({
      goalId: z.string().min(1).optional().describe("この目標と、その下だけに絞る"),
      query: z.string().max(200).optional().describe("名前・完了の基準・現状に含まれる言葉"),
      include_done: z.boolean().optional().describe("true で完了済みも返す (既定 false)"),
      include_shelved: z.boolean().optional().describe("true で、一覧からしまった仕事も返す (既定 false)"),
      limit: z.number().int().min(1).max(500).optional().describe("Max rows, default 100"),
      offset: z.number().int().min(0).optional().describe("Rows to skip, default 0"),
    }),
    handler: async (args, env, wsId, auth) => {
      if (args.goalId) {
        await assertGoalInScope(env, auth, args.goalId);
        const at = await env.DB.prepare("SELECT 1 AS x FROM projects WHERE id = ? AND workspace_id = ? AND status != 'archived'").bind(args.goalId, wsId).first();
        if (!at) throw new Error(`goal not found: ${args.goalId}`);
      }
      const roots: string[] | null = args.goalId ? [args.goalId] : auth.scopeRoots ?? null;
      const where = ["status != 'archived'", "workspace_id = ?"];
      const binds: unknown[] = [wsId];
      if (roots) where.push("id IN (SELECT id FROM sub)");
      // 完了した目標を goalId で指したときも、その目標自身は返す
      if (!args.include_done) { where.push(`(status != 'done'${args.goalId ? " OR id = ?" : ""})`); if (args.goalId) binds.push(args.goalId); }
      const q = args.query?.trim().replace(/[A-Z]/g, (c: string) => c.toLowerCase()); // SQLite の lower() は A〜Z だけを小文字にする
      if (!q && !args.include_shelved) { where.push(`(shelved_at IS NULL${args.goalId ? " OR id = ?" : ""})`); if (args.goalId) binds.push(args.goalId); }
      if (q) {
        // LIKE は D1 だと 50 バイト (日本語で約16字) を超えると落ちるので instr で探す
        where.push("instr(lower(COALESCE(name, '') || char(10) || COALESCE(completion_criteria, '') || char(10) || COALESCE(current_state, '')), ?) > 0");
        binds.push(q);
      }
      const { results: rows } = await env.DB.prepare(
        `${roots ? SUBTREE_CTE : ""}
         SELECT ${GOAL_LIST_COLUMNS}, shelved_at,
                (SELECT COUNT(*) FROM projects k WHERE k.workspace_id = projects.workspace_id AND k.parent_goal_id = projects.id AND k.shelved_at IS NOT NULL) AS shelved_children,
                (SELECT COUNT(*) FROM chat_messages c WHERE c.goal_id = projects.id) AS comments,
                (SELECT COUNT(*) FROM resources r WHERE r.goal_id = projects.id) AS files
           FROM projects WHERE ${where.join(" AND ")} ORDER BY order_idx, created_at LIMIT ? OFFSET ?`
      ).bind(...(roots ? [wsId, JSON.stringify(roots)] : []), ...binds, args.limit ?? 100, args.offset ?? 0).all<{ id: string; shelved_at: string | null; shelved_children: number }>();
      const results = rows.map(({ shelved_children, ...r }) => ({ ...dropEmptyShelved(r), ...(shelved_children ? { shelved_children } : {}) }));
      if (!results.length || results.length > LIST_DETAIL_ROWS) return results;
      const { results: texts } = await env.DB.prepare(
        "SELECT id, completion_criteria, current_state FROM projects WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))"
      ).bind(wsId, JSON.stringify(results.map((r) => r.id))).all<{ id: string; completion_criteria: string | null; current_state: string | null }>();
      const total = texts.reduce((n, x) => n + (x.completion_criteria?.length ?? 0) + (x.current_state?.length ?? 0), 0);
      // 現状を長く書く会社でも1回の量が膨らまないように、合計が多いときは1件ごとに頭だけにする
      const cap = total <= LIST_DETAIL_CHARS ? Infinity : Math.max(200, Math.floor(LIST_DETAIL_CHARS / (texts.length * 2)));
      const clip = (s: string | null) => (s && s.length > cap ? `${s.slice(0, cap)}… (続きは get_goal)` : s);
      const byId = new Map(texts.map((x) => [x.id, x]));
      return results.map((r) => ({ ...r, completion_criteria: clip(byId.get(r.id)?.completion_criteria ?? null), current_state: clip(byId.get(r.id)?.current_state ?? null) }));
    },
  },

  get_goal: {
    description:
      "ゴール (プロジェクト) を id で1件返す。task_progress は直下のタスクの今の集計 (済み/全体・最近の完了・次の未完了・期限切れ)。" +
      "current_state_is_stale は current_state が最後のタスクの動きより古いかどうか。" +
      "kata はこの仕事の型 (資料・注意点・以前のやり方)。files はこのタスクと上のゴール (顧客の箱など) に付いた資料 (近い順)。" +
      "precedents は似た仕事の前例 (あるときだけ)。" +
      "ancestors は上の親の鎖 (一番上 → 直接の親)。read_only: true の親は担当の範囲の外で、名前だけ見える (中身は開けず、書き換えもできない)。",
    schema: z.object({ id: z.string().min(1).describe("Goal (project) id") }),
    handler: async (args, env, wsId, auth) => {
      await assertGoalInScope(env, auth, args.id);
      const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND workspace_id = ?").bind(args.id, wsId).first();
      if (!row) throw new Error(`goal not found: ${args.id}`);
      const p = await taskProgress(env, wsId, args.id);
      const g = row as { name?: string | null; completion_criteria?: string | null };
      const precedents = await findPrecedents(env.DB, wsId, `${g.name ?? ""}\n${g.completion_criteria ?? ""}`, {
        ai: env.AI,
        excludeSourceIds: [args.id],
        canSee: (id) => goalInScope(env, auth, id),
      });
      const kata = await kataForGoal(env.DB, wsId, { id: args.id, ...g }, env.AI, templateViewerOf(auth));
      const steps = await listTaskSteps(env, wsId, args.id);
      const files = await inheritedResources(env.DB, wsId, args.id, 30);
      const ancestors = await ancestorChain(env, wsId, auth, (row as { parent_goal_id?: string | null }).parent_goal_id ?? null);
      return {
        ...(row as object),
        ...(ancestors.length ? { ancestors } : {}),
        task_progress: p.text,
        ...(files.length ? { files, files_note: FILES_NOTE } : {}),
        current_state_is_stale: p.stale,
        ...(steps.length ? { steps } : {}),
        ...((row as { stalled_at?: string | null }).stalled_at ? { stalled_note_for_ai: "このタスクは進行中のまま24時間以上動かず止まっていた (stalled_note)。続けるなら start_task、終わっているなら complete_subtask、やめるなら update_goal で archived。どれかをすると印は消える" } : {}),
        ...((row as { shelved_at?: string | null }).shelved_at ? { shelved_note_for_ai: "このタスクは長く動かず、一覧からしまってある (消えてはいない)。start_task か現状の更新・コメントで一覧に戻る。もう要らないなら update_goal で archived" } : {}),
        ...(kata ? { kata, kata_note: kataNote(kata, "get") } : {}),
        ...(precedents.length ? { precedents, precedents_note: PRECEDENTS_NOTE } : {}),
      };
    },
  },

  create_goal: {
    description:
      "ゴール (プロジェクト) を作る。兄弟の末尾に並ぶ。parentId を渡すとその下に入る " +
      "(範囲を限られた接続では、省略時はその範囲のゴールの下)。作った本人が担当に付く。",
    schema: z.object({
      name: z.string().min(1).describe(
        "ゴール名。達成したい状態や対象 (例: 「自動車インフラ事業」「〇〇株式会社」)"
      ),
      parentId: z.string().optional().describe("親ゴールの id。省略時は最上位 (範囲を限られた接続では、その範囲のゴールの下)"),
      completion_criteria: z.string().optional().describe(`${COMPLETION_CRITERIA_DOC}\n必須。`),
      current_state: z.string().optional().describe(`${CURRENT_STATE_DOC}\n必須。`),
      closes: z.string().optional().describe("parentId を渡すとき必須。親の完了の基準のどの行を満たすためのゴールか (行番号か、その行の文の一部)"),
      deadline: z.string().nullish().describe("期限 (YYYY-MM-DD)。no_deadline が無いとき必須。空・過ぎた日付・実在しない日付は保存されず、理由が返る"),
      no_deadline: z.string().nullish().describe("終わりの日が無いゴールだけ、期限の代わりに渡す種類。「顧客の箱」「事業の箱」「ずっと続く仕事」のどれか。現状の最後に「期限なし: 種類」と残る"),
    }),
    handler: async (args, env, wsId, auth) => {
      // 目標 → 完了の基準 → 現状 → 差がタスク。甘い基準・現状は受け付けない (qualityCore)
      const cp = criteriaProblem(args.completion_criteria);
      if (cp) throw new Error(cp);
      const sp = stateProblem(args.current_state);
      if (sp) throw new Error(sp);
      const noDeadline = args.deadline?.trim() ? "" : (args.no_deadline ?? "").trim();
      if (noDeadline && !(NO_DEADLINE_KINDS as readonly string[]).includes(noDeadline)) {
        throw new Error(`no_deadline は ${NO_DEADLINE_KINDS.map((k) => `「${k}」`).join("")} のどれかにしてください (受け取った値: ${noDeadline.slice(0, 40)})。どれでもなければ deadline に YYYY-MM-DD を入れてください`);
      }
      if (!noDeadline) {
        const dp = deadlineProblem(args.deadline, (await workspaceToday(env.DB, wsId)).date);
        if (dp) throw new Error(`${dp}。終わりの日が無いものだけ、no_deadline に${NO_DEADLINE_KINDS.map((k) => `「${k}」`).join("")}のどれかを渡せば期限なしで作れます`);
      }
      const state = formatFieldText(args.current_state) + (noDeadline ? `\n\n期限なし: ${noDeadline}` : "");
      // a scoped session may only create inside its subtrees — default to the
      // scope root when there is exactly one, otherwise the caller must pick
      const parentId: string | null =
        args.parentId ?? (auth.scopeRoots && auth.scopeRoots.length === 1 ? auth.scopeRoots[0] : null);
      let closesLine: string | null = null;
      if (auth.scopeRoots && !parentId) {
        throw new Error("parentId is required: 複数のゴールにアサインされているため、どのゴール配下に作成するか parentId で指定してください");
      }
      assertTextLen({ name: args.name, completion_criteria: args.completion_criteria, current_state: state });
      if (parentId) {
        await assertGoalInScope(env, auth, parentId);
        await assertCanEdit(env, wsId, auth, parentId);
        const parent = await env.DB.prepare("SELECT id, completion_criteria FROM projects WHERE id = ? AND workspace_id = ? AND status != 'archived'").bind(parentId, wsId).first<{ id: string; completion_criteria: string | null }>();
        if (!parent) throw new Error(`parent goal not found: ${parentId}`);
        closesLine = closesOrThrow(parent.completion_criteria, args.closes, parentId);
      }
      const id = uid();
      const created = nowIso();
      const max = await env.DB.prepare(
        "SELECT COALESCE(MAX(order_idx), -1) AS m FROM projects WHERE workspace_id = ? AND parent_goal_id IS ?"
      ).bind(wsId, parentId).first<{ m: number }>();
      const orderIdx = (max?.m ?? -1) + 1;
      // 完了の基準と現状は作成時に一緒に書けるようにしてある。後から update_goal で
      // 足す作りだと、その1回が飛ばされて基準が空のままのゴールが積み上がる。
      await env.DB.prepare(
        "INSERT INTO projects (id, name, parent_goal_id, order_idx, created_at, status, workspace_id, completion_criteria, current_state, criteria_updated_at, state_updated_at, deadline) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)"
      )
        .bind(
          id,
          args.name.trim(),
          parentId,
          orderIdx,
          created,
          wsId,
          formatFieldText(args.completion_criteria),
          state,
          created,
          created,
          noDeadline ? null : parseDay(args.deadline)
        )
        .run();
      if (closesLine) await env.DB.prepare("UPDATE projects SET closes_criteria = ? WHERE id = ? AND workspace_id = ?").bind(closesLine, id, wsId).run();
      await clearStartedOnParent(env, wsId, parentId);
      const assignee =
        (await assignCreatorAsHolder(env, wsId, id, auth.actor)) ??
        (await inheritAssigneeFromAncestors(env, wsId, id, parentId));
      const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND workspace_id = ?").bind(id, wsId).first();
      return { ...(row as object), assigned_member_id: assignee };
    },
  },

  update_goal: {
    description:
      "ゴール (プロジェクト) の項目を書き換える。渡した項目だけが変わる。" +
      "name / current_state / completion_criteria / deadline / status を受け付ける。",
    schema: z.object({
      id: z.string().min(1),
      name: z.string().optional().describe("目標名"),
      current_state: z.string().optional().describe(
        CURRENT_STATE_DOC
      ),
      completion_criteria: z.string().optional().describe(
        COMPLETION_CRITERIA_DOC
      ),
      deadline: z.string().optional().describe("期限。ISO 形式の日付か日時"),
      status: z.string().optional().describe("状態。例: active / archived"),
      confirmed: z.boolean().optional().describe(
        "既にある完了の基準・現状の書き換えの確定。true が無いときは保存せず、変更前と変更後 (needs_confirmation) を返す。" +
        "true のとき、渡した内容で保存する"
      ),
    }),
    handler: async (args, env, wsId, auth) => {
      await assertGoalInScope(env, auth, args.id);
      await assertCanEdit(env, wsId, auth, args.id);
      assertTextLen({ name: args.name, current_state: args.current_state, completion_criteria: args.completion_criteria });
      // 状態と期日は画面 (app/lib/server/queries/goals.ts の updateGoal) と同じ値だけ受ける。
      // 決まっていない状態 (completed・foo など) は完了とも未完了とも扱えず一覧に残り続け、
      // 「来週金曜」のような期日は画面の期日欄に出ない。
      if (args.status !== undefined && !["active", "done", "archived"].includes(args.status)) {
        throw new Error(`status は active / done / archived のどれかにしてください (完了にするなら complete_subtask)`);
      }
      if (args.deadline !== undefined) {
        if (args.deadline === "") args.deadline = null;
        else {
          args.deadline = parseDay(args.deadline);
        }
      }
      if (args.current_state !== undefined) args.current_state = formatFieldText(args.current_state);
      if (args.completion_criteria !== undefined) args.completion_criteria = formatFieldText(args.completion_criteria);
      // 甘い完了の基準・現状は受け付けない。既にある完了の基準の書き換えは、本人の「はい」まで反映しない
      if (args.completion_criteria !== undefined) { const p = criteriaProblem(args.completion_criteria); if (p) throw new Error(p); }
      if (args.current_state !== undefined) { const p = stateProblem(args.current_state); if (p) throw new Error(p); }
      const before = await env.DB.prepare("SELECT completion_criteria, current_state, deadline FROM projects WHERE id = ? AND workspace_id = ?").bind(args.id, wsId)
        .first<{ completion_criteria: string | null; current_state: string | null; deadline: string | null }>();
      if (!before) throw new Error(`goal not found: ${args.id}`);
      if (args.current_state !== undefined && !(args.deadline ?? before.deadline)) args.current_state = keepNoDeadlineNote(before.current_state, args.current_state);
      // 既にある完了の基準・現状を書き換えるときは、本人に会話で確かめてから (confirmed: true) 保存する
      const changes: Record<string, { before: string; after: string }> = {};
      if (args.completion_criteria !== undefined && before.completion_criteria?.trim() && args.completion_criteria !== before.completion_criteria) {
        changes.completion_criteria = { before: before.completion_criteria, after: args.completion_criteria };
      }
      if (args.current_state !== undefined && before.current_state?.trim() && args.current_state !== before.current_state) {
        changes.current_state = { before: before.current_state, after: args.current_state };
      }
      if (Object.keys(changes).length && args.confirmed !== true) {
        return { id: args.id, saved: false, needs_confirmation: changes, note: CONFIRM_NOTE };
      }
      const fields: string[] = [];
      const binds: unknown[] = [];
      for (const key of ["name", "current_state", "completion_criteria", "deadline", "status"] as const) {
        if (args[key] !== undefined) {
          fields.push(`${key} = ?`);
          binds.push(args[key]);
        }
      }
      // 中身が実際に変わったときだけ更新日時を付ける (SET の右辺は更新前の値を見る)。
      // タスクが動いた後に現状が書き換えられたかどうかの判定に使う。
      if (args.current_state !== undefined) {
        fields.push("state_updated_at = CASE WHEN current_state IS NOT ? THEN ? ELSE state_updated_at END");
        binds.push(args.current_state, nowIso());
        // 現状を書き直した = 動いたので「止まっている」を外す
        fields.push("stalled_at = CASE WHEN current_state IS NOT ? THEN NULL ELSE stalled_at END", "stalled_note = CASE WHEN current_state IS NOT ? THEN NULL ELSE stalled_note END");
        binds.push(args.current_state, args.current_state);
      }
      // 名前・期限・基準・現状・状態を変えた = 動いたので、しまってあれば一覧に戻す
      const moved = (["name", "deadline", "completion_criteria", "current_state", "status"] as const).filter((k) => args[k] !== undefined);
      if (moved.length) {
        const values = moved.map((k) => args[k]);
        fields.push(unshelveIfChanged(moved));
        binds.push(...values, ...values);
      }
      if (args.completion_criteria !== undefined) {
        fields.push("criteria_updated_at = CASE WHEN completion_criteria IS NOT ? THEN ? ELSE criteria_updated_at END");
        binds.push(args.completion_criteria, nowIso());
      }
      // 終わった日時も残す。無いと「今日終えた」と一覧の取り直しに出てこない
      if (args.status === "done") {
        // 未完了に戻したときの古い日時が残っていることがあるので、完了のままのときだけ元の日時を使う
        fields.push("completed_at = CASE WHEN status = 'done' THEN COALESCE(completed_at, ?) ELSE ? END");
        binds.push(nowIso(), nowIso());
      } else if (args.status === "active") {
        fields.push("completed_at = NULL");
      }
      // archiving convenience: stamp archived_at when status flips to archived
      if (args.status === "archived") {
        fields.push("archived_at = ?");
        binds.push(nowIso());
      }
      if (fields.length === 0) throw new Error("no fields to update");
      binds.push(args.id, wsId);
      const res = await env.DB.prepare(`UPDATE projects SET ${fields.join(", ")} WHERE id = ? AND workspace_id = ?`)
        .bind(...binds)
        .run();
      if (!res.meta.changes) throw new Error(`goal not found: ${args.id}`);
      // アーカイブは配下ごと落とす。自分だけ落とすと、残った子が親を失って
      // 最上位に浮き上がり、文脈のないタスクがトップに並ぶ。
      if (args.status === "archived") {
        await env.DB.prepare(
          `WITH RECURSIVE sub(id) AS (
             SELECT id FROM projects WHERE parent_goal_id = ? AND workspace_id = ?
             UNION
             SELECT c.id FROM sub CROSS JOIN projects c ON c.parent_goal_id = sub.id WHERE c.workspace_id = ?
           )
           UPDATE projects SET status='archived', archived_at=?
            WHERE workspace_id = ? AND status != 'archived' AND id IN (SELECT id FROM sub)`
        ).bind(args.id, wsId, wsId, nowIso(), wsId).run();
      }
      return env.DB.prepare("SELECT * FROM projects WHERE id = ? AND workspace_id = ?").bind(args.id, wsId).first();
    },
  },

  move_goal: {
    description:
      "ゴールの親を付け替える・並べ替える。parentId は新しい親 (null か省略で最上位)。" +
      "beforeId はその兄弟の手前の位置に入れる (null か省略で末尾)。" +
      "自分や自分の子孫の下へは移せない (弾く)。移した先の兄弟の並び順は 0..n に振り直す。",
    schema: z.object({
      id: z.string().min(1).describe("移すゴール (プロジェクト) の id"),
      parentId: z.string().nullable().optional().describe("新しい親ゴールの id。null か省略で最上位"),
      beforeId: z.string().nullable().optional().describe("この兄弟の手前の位置に入れる。null か省略で末尾"),
    }),
    handler: async (args, env, wsId, auth) => {
      const id: string = args.id;
      const newParentId: string | null = args.parentId ?? null;
      const beforeId: string | null = args.beforeId ?? null;
      if (newParentId === id) throw new Error("cannot move a goal under itself");
      await assertGoalInScope(env, auth, id);
      await assertCanEdit(env, wsId, auth, id);
      // a scoped session can never move a goal to the top level (that would
      // lift it out of the subtree); the destination must be in scope too
      if (auth.scopeRoots && !newParentId) throw new Error("scoped session: parentId is required (must stay inside your assigned goals)");
      if (newParentId) await assertGoalInScope(env, auth, newParentId);
      if (newParentId) await assertCanEdit(env, wsId, auth, newParentId);
      const self = await env.DB.prepare("SELECT id, parent_goal_id FROM projects WHERE id = ? AND workspace_id = ?").bind(id, wsId).first<{ id: string; parent_goal_id: string | null }>();
      if (!self) throw new Error(`goal not found: ${id}`);
      if (newParentId) {
        const dest = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND workspace_id = ? AND status != 'archived'").bind(newParentId, wsId).first();
        if (!dest) throw new Error(`parent goal not found: ${newParentId}`);
        await clearStartedOnParent(env, wsId, newParentId);
        // cycle guard: walk up from the destination; hitting `id` means the
        // destination is a descendant of the moved node -> reject.
        let cur: string | null = newParentId;
        let guard = 0;
        while (cur && guard++ < 1000) {
          if (cur === id) throw new Error("cannot move a goal under its own descendant");
          const r: { parent_goal_id: string | null } | null = await env.DB
            .prepare("SELECT parent_goal_id FROM projects WHERE id = ? AND workspace_id = ?")
            .bind(cur, wsId).first();
          cur = r?.parent_goal_id ?? null;
        }
      }
      // existing siblings under the destination (excluding the moved node), in order
      const sibsRes = newParentId
        ? await env.DB.prepare("SELECT id FROM projects WHERE parent_goal_id = ? AND status != 'archived' AND workspace_id = ? AND id <> ? ORDER BY order_idx ASC, created_at ASC").bind(newParentId, wsId, id).all()
        : await env.DB.prepare("SELECT id FROM projects WHERE parent_goal_id IS NULL AND status != 'archived' AND workspace_id = ? AND id <> ? ORDER BY order_idx ASC, created_at ASC").bind(wsId, id).all();
      const order = (sibsRes.results as { id: string }[]).map((s) => s.id);
      let insertAt = order.length;
      if (beforeId) {
        const idx = order.indexOf(beforeId);
        if (idx >= 0) insertAt = idx;
      }
      order.splice(insertAt, 0, id);
      // 上の循環チェックと付け替えの間に別の移動が割り込むと循環ができる。判定と書き込みを1文にする
      // (app/lib/server/queries/goals.ts の moveGoal と同じ)
      const moved = await env.DB.prepare(
        `UPDATE projects SET parent_goal_id = ?1 WHERE id = ?2 AND workspace_id = ?3
           AND (?1 IS NULL OR NOT EXISTS (
             WITH RECURSIVE anc(id) AS (
               SELECT ?1
               UNION
               SELECT p.parent_goal_id FROM anc JOIN projects p ON p.id = anc.id AND p.workspace_id = ?3
                WHERE p.parent_goal_id IS NOT NULL
             )
             SELECT 1 FROM anc WHERE id = ?2
           ))`
      ).bind(newParentId, id, wsId).run();
      if (!moved.meta.changes) throw new Error("cannot move a goal under its own descendant");
      if (order.length) {
        await env.DB.batch(order.map((sid, i) =>
          env.DB.prepare("UPDATE projects SET order_idx = ? WHERE id = ? AND workspace_id = ?").bind(i, sid, wsId)
        ));
      }
      // 移したタスクと、子が減った元の親は動いた (app/lib/shelve.ts)
      for (const x of [id, self.parent_goal_id]) if (x) await env.DB.prepare(TOUCH_SQL).bind(x, wsId).run();
      return env.DB.prepare("SELECT id, name, parent_goal_id, order_idx FROM projects WHERE id = ? AND workspace_id = ?").bind(id, wsId).first();
    },
  },

  // ---- subtasks (nodes) ----
  // NOTE: subtasks are child goals (the same `projects` rows the app's own
  // "タスク" list under a goal renders), NOT the separate `nodes` table. These
  // tools used to write to `nodes`, which nothing in the current app UI reads
  // (only an unused, unmounted Outliner component does) — every subtask
  // created that way was invisible in the app. Fixed to match what the UI
  // actually shows.
  list_subtasks: {
    description: "List subtasks (child goals) under a goal, ordered by order_idx. 長く動かず一覧からしまったものには shelved_at が付く。",
    schema: z.object({ goalId: z.string().min(1).describe("Goal (project) id") }),
    handler: async (args, env, wsId, auth) => {
      await assertGoalInScope(env, auth, args.goalId);
      const { results } = await env.DB.prepare(
        `SELECT ${GOAL_LIST_COLUMNS}, shelved_at FROM projects WHERE parent_goal_id = ? AND status != 'archived' AND workspace_id = ? ORDER BY order_idx`
      )
        .bind(args.goalId, wsId)
        .all<{ shelved_at: string | null }>();
      return results.map(dropEmptyShelved);
    },
  },

  add_subtask: {
    description:
      "ゴールの下にタスク (子ゴール) を1つ足す。アプリのそのゴールの「タスク」一覧と同じもので、盤に1行として並ぶ。" +
      "兄弟の末尾 (order_idx = 最大+1) に入る。足したタスクの id を goalId に渡すと、さらに1段下に足せる。" +
      "担当は作った本人に自動で付く (返り値 assigned_member_id)。返り値に precedents (似た仕事の前例) が付くことがある。" +
      "親に完了の基準か現状が無いときは足せない。",
    schema: z.object({
      goalId: z.string().min(1).describe("タスクを足す先のゴール (プロジェクト) の id"),
      text: z.string().min(1).describe("タスク名"),
      completion_criteria: z.string().optional().describe(
        "必須。この小タスクの完了の基準 (「何ができたら終わりか」を1〜2行)。例: 「原稿3本を 20_法務/ に置き、本番ビルドで 404 になることを確認」。" +
        "空のもの、成果物名・数値・期日のどれも無いもの、「検討する」などで終わるだけのものは保存されず、理由が返る"
      ),
      current_state: z.string().optional().describe("必須。作る時点の現状 (何日時点か・分かっている前提・「ボール: 次に動く人」)。例: 「2026-11-02時点。未着手。先方の資料は受領済み。ボール: こちら」"),
      closes: z.string().optional().describe("必須。このタスクが埋める、親の完了の基準の行 (行番号か、その行の文の一部)"),
      deadline: z.string().nullish().describe("必須。期限 (YYYY-MM-DD)。空・過ぎた日付・実在しない日付は保存されず、理由が返る"),
    }),
    handler: async (args, env, wsId, auth) => {
      await assertGoalInScope(env, auth, args.goalId);
      await assertCanEdit(env, wsId, auth, args.goalId);
      assertTextLen({ text: args.text, completion_criteria: args.completion_criteria, current_state: args.current_state });
      // 削除 (アーカイブ) 済みの親には足さない。親が一覧に無いので子だけがトップに浮く
      const goal = await env.DB.prepare("SELECT id, completion_criteria, current_state FROM projects WHERE id = ? AND workspace_id = ? AND status != 'archived'").bind(args.goalId, wsId)
        .first<{ id: string; completion_criteria: string | null; current_state: string | null }>();
      if (!goal) throw new Error(`goal not found: ${args.goalId}`);
      // 目標 → 完了の基準 → 現状 → 差がタスク。親の基準・現状が無いところにタスクは足せない
      if (!goal.current_state?.trim()) throw new Error(`親 (${args.goalId}) の現状が空です。タスクは「親の完了の基準」と「親の現状」の差から足すので、先に update_goal で親の現状 (日付・済んだこと・ボール・残り) を書いてください`);
      const closesLine = closesOrThrow(goal.completion_criteria, args.closes, args.goalId);
      { const p = criteriaProblem(args.completion_criteria); if (p) throw new Error(p); }
      { const p = stateProblem(args.current_state); if (p) throw new Error(p); }
      { const p = deadlineProblem(args.deadline, (await workspaceToday(env.DB, wsId)).date); if (p) throw new Error(`${p}。この道具に deadline の欄が見えないときは、add_subtasks に1本だけ渡す`); }
      // 同じ名前のタスクが一覧からしまってあったら、二重に作らず戻す
      const kept = await env.DB.prepare("SELECT id FROM projects WHERE workspace_id = ? AND parent_goal_id = ? AND TRIM(name) = ? AND status = 'active' AND shelved_at IS NOT NULL LIMIT 1")
        .bind(wsId, args.goalId, args.text.trim()).first<{ id: string }>();
      if (kept) {
        await env.DB.prepare(TOUCH_SQL).bind(kept.id, wsId).run();
        const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND workspace_id = ?").bind(kept.id, wsId).first<{ deadline: string | null }>();
        return { ...(row as object), already: true, note: `前からあるタスク。長く動かず一覧からしまってあったので、新しく作らずに戻した。完了の基準・現状・期限は前のまま。${row?.deadline ? "" : "期限が空なので update_goal で入れる。"}変えるなら update_goal、今から始めるなら start_task を呼ぶ` };
      }
      const id = uid();
      const created = nowIso();
      const max = await env.DB.prepare(
        "SELECT COALESCE(MAX(order_idx), -1) AS m FROM projects WHERE workspace_id = ? AND parent_goal_id = ?"
      ).bind(wsId, args.goalId).first<{ m: number }>();
      const orderIdx = (max?.m ?? -1) + 1;
      // 小タスクにも完了の基準・現状を持たせる (親だけに書くと、小タスクを開いた人や AI が「何ができたら終わりか」を読めない)
      const criteria = formatFieldText(args.completion_criteria);
      const state = formatFieldText(args.current_state);
      await env.DB.prepare(
        `INSERT INTO projects (id, name, parent_goal_id, order_idx, created_at, status, workspace_id,
                               completion_criteria, current_state, criteria_updated_at, state_updated_at, closes_criteria, deadline)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, args.text.trim(), args.goalId, orderIdx, created, wsId,
          criteria, state, created, created, closesLine, parseDay(args.deadline))
        .run();

      await clearStartedOnParent(env, wsId, args.goalId);
      const assignee =
        (await assignCreatorAsHolder(env, wsId, id, auth.actor)) ??
        (await inheritAssigneeFromAncestors(env, wsId, id, args.goalId));
      const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND workspace_id = ?").bind(id, wsId).first();
      // 親の名前は混ぜない。混ぜると親に似た型が、関係ないタスクにも毎回付く。
      const precedents = await findPrecedents(env.DB, wsId, args.text, {
        ai: env.AI,
        excludeSourceIds: [id, args.goalId],
        canSee: (gid) => goalInScope(env, auth, gid),
      });
      return {
        ...(row as object),
        assigned_member_id: assignee,
        ...(await parentStateNote(env, wsId, args.goalId)),
        ...(precedents.length ? { precedents, precedents_note: PRECEDENTS_NOTE } : {}),
      };
    },
  },

  add_subtasks: {
    description:
      "目標に効くタスクを、効く順に1〜5本まとめて足す。担当・期限・進行中の印まで1回で入る。" +
      "目標を進めるときは add_subtask を何度も呼ばず、一覧を読んだら、書類を作る前にこれを1回呼ぶ (人の画面に先にタスクが並ぶ)。" +
      "1本でも書き方が甘いと、何も保存せずに理由を返す。同じ名前の未完了のタスクが既にあれば、足さずにその id を返す。",
    schema: z.object({
      goalId: z.string().min(1).describe("タスクを足す目標の id"),
      state_note: z.string().max(2000).optional().describe("目標の現状の先頭に足す1〜5行 (日付・今の数字・足りない数字・一番効く所・「ボール: 次に動く人」)。前の現状は消えずに下に残る。現状が空の目標では必須"),
      tasks: z.array(z.object({
        text: z.string().min(1).max(500).describe("タスク名 (1つ = 1アクション)"),
        completion_criteria: z.string().describe("何ができたら終わりか (数値・期日・成果物名のどれかを入れる)"),
        current_state: z.string().describe("今の前提。何日時点かと「ボール: 次に動く人」を入れる"),
        closes: z.string().describe("埋める、目標の完了の基準の行 (行番号か、その行の文の一部)"),
        assignee: z.string().optional().describe("担当の名前 (メンバーの表示名。同じ名前の人がいるときはメールか id)。省略時は本人"),
        deadline: z.string().nullish().describe("必須。期限 (YYYY-MM-DD)。空・過ぎた日付・実在しない日付は保存されず、理由が返る"),
        start: z.boolean().optional().describe("true で、AI が今すぐ始める物として進行中にする"),
      })).min(1).max(5).describe("効く順"),
    }),
    handler: async (args, env, wsId, auth, ctx) => {
      type Item = { text: string; completion_criteria: string; current_state: string; closes: string; assignee?: string; deadline?: string | null; start?: boolean };
      const items = args.tasks as Item[];
      await assertGoalInScope(env, auth, args.goalId);
      await assertCanEdit(env, wsId, auth, args.goalId);
      const goal = await env.DB.prepare("SELECT completion_criteria, current_state FROM projects WHERE id = ? AND workspace_id = ? AND status != 'archived'").bind(args.goalId, wsId)
        .first<{ completion_criteria: string | null; current_state: string | null }>();
      if (!goal) throw new Error(`goal not found: ${args.goalId}`);
      const note = args.state_note?.trim() ? formatFieldText(args.state_note) : "";
      const state = [note, goal.current_state?.trim()].filter(Boolean).join("\n\n");

      // 先に全部を確かめる。途中で止まって半分だけ入ることが無いようにする
      const problems: string[] = [];
      const check = (label: string, f: () => string | null | undefined | void) => {
        try { const p = f(); if (p) problems.push(`${label}: ${p}`); } catch (e) { problems.push(`${label}: ${e instanceof Error ? e.message : String(e)}`); }
      };
      if (!state) problems.push("目標の現状が空です。state_note に、日付・今の数字・足りない数字・ボールを書いてください");
      else if (note) check("state_note", () => { assertTextLen({ current_state: state }); return stateProblem(note); });
      const { results: members } = await env.DB.prepare("SELECT id, name, email FROM members WHERE workspace_id = ? AND is_ai = 0").bind(wsId).all<MemberRow>();
      const assignees: (MemberRow | null)[] = [];
      const today = (await workspaceToday(env.DB, wsId)).date;
      items.forEach((k, n) => {
        const at = `${n + 1}本目「${k.text.slice(0, 30)}」`;
        if (!k.text.trim()) problems.push(`${n + 1}本目: タスク名が空です`);
        if (items.findIndex((x) => x.text.trim() === k.text.trim()) !== n) problems.push(`${at}: 同じ名前のタスクが2本あります`);
        check(at, () => void closesOrThrow(goal.completion_criteria, k.closes, args.goalId));
        check(at, () => { assertTextLen({ completion_criteria: k.completion_criteria, current_state: k.current_state }); return criteriaProblem(k.completion_criteria); });
        check(at, () => stateProblem(k.current_state));
        check(at, () => deadlineProblem(k.deadline, today));
        const m = k.assignee?.trim() ? findMember(members, k.assignee) : null;
        if (typeof m === "string") problems.push(`${at}: ${m}`);
        assignees.push(m && typeof m !== "string" ? m : null);
      });
      if (problems.length) throw new Error(`何も保存していません。次を直して、もう一度まとめて呼んでください。\n- ${problems.join("\n- ")}`);

      // 書き込みは1回の batch (全部入るか、何も入らないか)。同じ頼みがもう一度来ても、2つの AI が同時に呼んでも増えないよう、
      // 「同じ目標の下に同じ名前の未完了があれば入れない」を INSERT の条件にする
      const creator = await resolveCreator(env, wsId, auth.actor);
      const mine = creator ? await memberIdForUser(env, wsId, creator, auth.actor ? auth.actor.role === "admin" : true) : null;
      const at = nowIso();
      const via = startedVia(undefined, ctx?.client);
      const rows = items.map((k, n) => ({ ...k, id: uid(), name: k.text.trim(), holder: assignees[n]?.id ?? mine, closesLine: closesOrThrow(goal.completion_criteria, k.closes, args.goalId) }));
      const sql: D1PreparedStatement[] = [];
      for (const k of rows) {
        sql.push(env.DB.prepare(
          `INSERT INTO projects (id, name, parent_goal_id, order_idx, created_at, status, workspace_id, created_by, deadline,
                                 completion_criteria, current_state, criteria_updated_at, state_updated_at, closes_criteria,
                                 started_at, started_by, started_by_name, started_via)
           SELECT ?, ?, ?, (SELECT COALESCE(MAX(order_idx), -1) + 1 FROM projects WHERE workspace_id = ? AND parent_goal_id = ?), ?, 'active', ?, ?, ?,
                  ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM projects WHERE workspace_id = ? AND parent_goal_id = ? AND TRIM(name) = ? AND status NOT IN ('done', 'archived'))`
        ).bind(k.id, k.name, args.goalId, wsId, args.goalId, at, wsId, creator?.userId ?? null, parseDay(k.deadline!),
          formatFieldText(k.completion_criteria), formatFieldText(k.current_state), at, at, k.closesLine,
          k.start ? at : null, k.start ? creator?.userId ?? null : null, k.start ? creator?.name ?? null : null, k.start ? via : null,
          wsId, args.goalId, k.name));
        if (k.holder) sql.push(env.DB.prepare("INSERT OR IGNORE INTO goal_members (goal_id, member_id, can_edit) SELECT id, ?, 1 FROM projects WHERE id = ?").bind(k.holder, k.id));
      }
      if (note) {
        // 今入っている文の先頭に足す (読んでから書くまでに別の人が直していても消さない)。同じメモが先頭にもうあれば足さない
        sql.push(env.DB.prepare(
          `UPDATE projects SET current_state = CASE WHEN TRIM(COALESCE(current_state, '')) = '' THEN ? ELSE ? || char(10) || char(10) || current_state END,
                  state_updated_at = ?, ${CLEAR_STALL_SET}
            WHERE id = ? AND workspace_id = ? AND substr(COALESCE(current_state, ''), 1, length(?)) != ?`
        ).bind(note, note, at, args.goalId, wsId, note, note));
      }
      // 同じ名前のタスクがしまってあったら、足さずに一覧へ戻す
      for (const k of rows) {
        sql.push(env.DB.prepare(`UPDATE projects SET ${UNSHELVE_SET} WHERE workspace_id = ? AND parent_goal_id = ? AND TRIM(name) = ? AND shelved_at IS NOT NULL`).bind(wsId, args.goalId, k.name));
      }
      await env.DB.batch(sql);
      await clearStartedOnParent(env, wsId, args.goalId);

      const { results: siblings } = await env.DB.prepare("SELECT id, name, status, completed_at, deadline FROM projects WHERE parent_goal_id = ? AND workspace_id = ? AND status != 'archived'").bind(args.goalId, wsId)
        .all<{ id: string; name: string | null; status: string; completed_at: string | null; deadline: string | null }>();
      const viewer = templateViewerOf(auth);
      const tasks = await Promise.all(rows.map(async (k, n) => {
        const added = siblings.some((s) => s.id === k.id);
        if (!added) {
          const old = siblings.find((s) => s.status !== "done" && s.name?.trim() === k.name);
          return { id: old?.id ?? null, text: k.name, already: true as const, deadline: old?.deadline ?? null,
            note: `前からあるタスク。担当・期限・進行中は変えていない。${old?.deadline ? "" : "期限が空なので update_goal で入れる。"}今から始めるなら start_task を呼ぶ` };
        }
        const holder = k.holder ?? (await inheritAssigneeFromAncestors(env, wsId, k.id, args.goalId));
        const done = siblings.find((s) => s.status === "done" && s.name?.trim() === k.name);
        // 今すぐ始める物には、前例と近い型を1つずつ付ける (全文は get_goal / get_template で読める)。
        // ここはもう保存が済んだ後。探す AI が混んでいて落ちても、保存を失敗と返さない (取れなかったことは伝える)
        let lookupError: string | null = null;
        const [pre, kata] = k.start
          ? await Promise.all([
              findPrecedents(env.DB, wsId, k.name, { ai: env.AI, limit: 1, excludeSourceIds: [k.id, args.goalId], canSee: (gid) => goalInScope(env, auth, gid) }),
              kataForGoal(env.DB, wsId, { id: k.id, name: k.name, completion_criteria: k.completion_criteria }, env.AI, viewer),
            ]).catch((e): [Awaited<ReturnType<typeof findPrecedents>>, null] => {
              console.log(`add_subtasks lookup failed: ${e instanceof Error ? e.message : String(e)}`);
              lookupError = "タスクは保存済み。前例と型は探せなかった (混み合っている)。始める前に get_goal で見る";
              return [[], null];
            })
          : [[], null];
        return {
          id: k.id, text: k.name, assignee: members.find((m) => m.id === holder)?.name ?? null, assigned_member_id: holder, started: !!k.start,
          ...(assignees[n] && assignees[n]!.id !== mine ? { notify: assignees[n]!.email ?? undefined } : {}),
          ...(done ? { done_before: { id: done.id, completed_at: done.completed_at, note: "同じ名前の終わった仕事がある。やり直しでなければ、足したタスクを archived にする" } } : {}),
          ...(pre.length ? { precedents: pre, precedents_note: PRECEDENTS_NOTE } : {}),
          ...(kata?.how === "from_template" ? { kata, kata_note: kataNote(kata, "start") } : kata ? { similar_kata: { template_id: kata.template_id, name: kata.name, note: "名前が近い型。合いそうなら get_template で注意点を読んでから始める。合わなければ使わない" } } : {}),
          ...(lookupError ? { lookup_error: lookupError } : {}),
        };
      }));
      const files = await inheritedResources(env.DB, wsId, args.goalId, 10).catch((e) => {
        console.log(`add_subtasks files failed: ${e instanceof Error ? e.message : String(e)}`);
        return [];
      });
      return {
        goalId: args.goalId,
        tasks,
        ...(files.length ? { files: files.map((f) => ({ id: f.id, name: f.name, url: f.url })), files_note: FILES_NOTE } : {}),
        next: "AI でできる物は、今すぐ成果物まで作って complete_subtask で閉じる。人がやる物は、送るだけ・押すだけの所まで作り、何をするかを本人に短く伝える",
      };
    },
  },

  start_task: {
    description:
      "タスクを「進行中」にする。人の画面のそのタスクに、進行中の印と、誰のどのAIが進めているかが出る。" +
      "付けられるのは一番下の小タスク (未完了の子を持たないもの) だけで、子を持つタスクを渡すと何も変えずにその旨を返す。" +
      "開始した人 (接続している本人)・日時・AIの名前が残る。既に進行中なら最初に始めた記録のまま変えない。完了済みのタスクには付かない。" +
      "started=false で進行中を取り消す。返り値に kata (この仕事の型) と files (上のゴールの資料) が付くことがある。",
    schema: z.object({
      id: z.string().min(1).describe("Task (goal) id"),
      agent: z.string().max(40).optional().describe("動かしている AI の名前 (Claude / Codex / Gemini / ChatGPT / Cursor / Antigravity)。画面にはその AI のロゴで出る。別の AI に振ったときは、振った先の名前を書く。省略すると、つないだアプリから決める"),
      started: z.boolean().optional().describe("false で進行中を取り消す (既定 true)"),
    }),
    handler: async (args, env, wsId, auth, ctx) => {
      await assertGoalInScope(env, auth, args.id);
      await assertCanEdit(env, wsId, auth, args.id);
      if (args.started === false) {
        const res = await env.DB.prepare(
          "UPDATE projects SET started_at = NULL, started_by = NULL, started_by_name = NULL, started_via = NULL WHERE id = ? AND workspace_id = ?"
        ).bind(args.id, wsId).run();
        if (!res.meta.changes) throw new Error(`task not found: ${args.id}`);
      } else {
        const who = await resolveCreator(env, wsId, auth.actor);
        const via = startedVia(args.agent, ctx?.client);
        await env.DB.prepare(
          `UPDATE projects SET started_at = ?, started_by = ?, started_by_name = ?, started_via = ?, ${CLEAR_STALL_SET}
            WHERE id = ? AND workspace_id = ? AND status = 'active' AND started_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM projects c WHERE c.parent_goal_id = projects.id AND c.workspace_id = projects.workspace_id AND c.status = 'active')`
        ).bind(nowIso(), who?.userId ?? null, who?.name ?? null, via, args.id, wsId).run();
      }
      const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND workspace_id = ?").bind(args.id, wsId).first<{ status: string; started_at: string | null; name: string | null; completion_criteria: string | null; current_state: string | null; deadline: string | null }>();
      if (!row) throw new Error(`task not found: ${args.id}`);
      const hasKids = await env.DB.prepare("SELECT 1 AS x FROM projects WHERE parent_goal_id = ? AND workspace_id = ? AND status = 'active' LIMIT 1").bind(args.id, wsId).first();
      const note =
        args.started === false ? "進行中を取り消した。"
        : row.status !== "active" ? "完了済み (またはアーカイブ済み) のタスクなので進行中にしていない。開き直すなら complete_subtask で completed=false。"
        : hasKids ? "子を持つタスクなので進行中にしていない。進行中は一番下の小タスクにだけ付ける。今から手を付ける小タスク (list_subtasks で見る) に start_task する。"
        : "進行中。終わったら complete_subtask で完了にする。";
      // 期限の欄ができる前のタスクや画面で足したタスクは、期限か完了の基準が空のことがある。始める今、埋めさせる
      const missing = args.started !== false && row.status === "active" && !hasKids
        ? [...(row.deadline?.trim() || hasNoDeadlineNote(row.current_state) ? [] : ["deadline"]), ...(row.completion_criteria?.trim() ? [] : ["completion_criteria"])] : [];
      // 始めるときに型を読ませる (取り消し・完了済みでは出さない)
      const kata = args.started !== false && row.status === "active" ? await kataForGoal(env.DB, wsId, { id: args.id, ...row }, env.AI, templateViewerOf(auth)) : null;
      const files = args.started !== false && row.status === "active" ? await inheritedResources(env.DB, wsId, args.id, 30) : [];
      return { ...(row as object), note, ...(missing.length ? { missing, missing_note: MISSING_NOTE } : {}), ...(files.length ? { files, files_note: FILES_NOTE } : {}), ...(kata ? { kata, kata_note: kataNote(kata, "start") } : {}) };
    },
  },

  add_steps: {
    description:
      "作業の手順を、タスクの中のチェックリストとして足す (1回に1〜12個)。" +
      "手順は盤 (タスクの一覧) には出ず、そのタスクを開いた人にだけ「作業の手順 2/4」として見える。" +
      "手順を全部済みにしても、タスク本体は自動では閉じない。",
    schema: z.object({
      taskId: z.string().min(1).describe("手順を持たせるタスクの id"),
      steps: z.array(z.string().min(1).max(200)).min(1).max(12).describe("手順の文 (1つ = 1アクション、200字まで)。例: 「請求書PDFを作って 10_財務/請求/ に置く」"),
    }),
    handler: async (args, env, wsId, auth) => {
      await assertGoalInScope(env, auth, args.taskId);
      await assertCanEdit(env, wsId, auth, args.taskId);
      const t = await env.DB.prepare("SELECT id, status FROM projects WHERE id = ? AND workspace_id = ?").bind(args.taskId, wsId).first<{ id: string; status: string }>();
      if (!t || t.status === "archived") throw new Error(`task not found: ${args.taskId}`);
      const who = await resolveCreator(env, wsId, auth.actor);
      const max = await env.DB.prepare("SELECT COALESCE(MAX(order_idx), -1) AS m FROM task_steps WHERE task_id = ? AND workspace_id = ?").bind(args.taskId, wsId).first<{ m: number }>();
      let idx = (max?.m ?? -1) + 1;
      const now = nowIso();
      await env.DB.batch([
        ...args.steps.map((text: string) =>
          env.DB.prepare("INSERT INTO task_steps (id, task_id, workspace_id, text, order_idx, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .bind(uid(), args.taskId, wsId, text.trim(), idx++, now, who?.name ?? null)
        ),
        env.DB.prepare(`UPDATE projects SET ${CLEAR_STALL_SET} WHERE id = ? AND workspace_id = ? AND (stalled_at IS NOT NULL OR shelved_at IS NOT NULL)`).bind(args.taskId, wsId),
      ]);
      const steps = await listTaskSteps(env, wsId, args.taskId);
      return { task_id: args.taskId, steps, note: "手を動かす前に start_task でこのタスクを進行中にする。手順が1つ終わるたびに check_step。" };
    },
  },

  check_step: {
    description:
      "作業の手順 (タスクの中のチェックリストの1項目) を済みにする。人の画面の「作業の手順 2/4」がその場で進む。" +
      "done=false で済みを外す。完了の照合は無い (照合はタスク本体を閉じるときに行う)。",
    schema: z.object({
      id: z.string().min(1).describe("手順の id (手順を足したときの返り値、またはタスクの steps[].id)"),
      done: z.boolean().optional().describe("false で済みを外す (既定 true)"),
    }),
    handler: async (args, env, wsId, auth) => {
      const s = await env.DB.prepare("SELECT task_id FROM task_steps WHERE id = ? AND workspace_id = ?").bind(args.id, wsId).first<{ task_id: string }>();
      if (!s) throw new Error(`step not found: ${args.id}`);
      await assertGoalInScope(env, auth, s.task_id);
      await assertCanEdit(env, wsId, auth, s.task_id);
      const now = nowIso();
      await env.DB.batch([
        env.DB.prepare("UPDATE task_steps SET done_at = ? WHERE id = ? AND workspace_id = ?").bind(args.done === false ? null : now, args.id, wsId),
        env.DB.prepare(`UPDATE projects SET ${CLEAR_STALL_SET} WHERE id = ? AND workspace_id = ? AND (stalled_at IS NOT NULL OR shelved_at IS NOT NULL)`).bind(s.task_id, wsId),
      ]);
      const steps = await listTaskSteps(env, wsId, s.task_id);
      const open = steps.filter((x) => !x.done_at);
      return {
        task_id: s.task_id,
        steps,
        note: open.length
          ? `残り ${open.length} 個。次は「${open[0].text}」`
          : "手順は全部済んだ。完了基準と照らして満たしていれば、タスク本体を complete_subtask で閉じる (current_state に結果を書く)。満たしていなければ足りない手順を add_steps で足す",
      };
    },
  },

  complete_subtask: {
    description:
      "小タスク (子ゴール) を完了にする、または未完了に戻す (status を 'done' か 'active' にする)。" +
      "完了にするとき current_state に渡した結果は、その小タスクの現状に残る。返り値に next_action と kata (この仕事の型) が付くことがある。",
    schema: z.object({
      id: z.string().min(1).describe("小タスク (ゴール) の id"),
      completed: z.boolean().describe("true で完了、false で未完了に戻す"),
      current_state: z.string().optional().describe("この小タスクの結果。何をして・何が確認できたか・未確認は何か (コミットや成果物の場所があれば添える)"),
      parent_current_state: z.string().optional().describe(
        "完了にするとき、親があるなら必須 (無いと完了にならない)。このタスクが終わった後の親の現状を丸ごと書き直したもの " +
        "(日付・済んだこと・ボール・残り、親の完了の基準を満たした行)。親の現状として保存される"
      ),
    }),
    handler: async (args, env, wsId, auth) => {
      await assertGoalInScope(env, auth, args.id);
      await assertCanEdit(env, wsId, auth, args.id);
      assertTextLen({ current_state: args.current_state, parent_current_state: args.parent_current_state });
      const pre = await env.DB.prepare("SELECT parent_goal_id, status, current_state, deadline FROM projects WHERE id = ? AND workspace_id = ?").bind(args.id, wsId)
        .first<{ parent_goal_id: string | null; status: string; current_state: string | null; deadline: string | null }>();
      if (!pre) throw new Error(`subtask not found: ${args.id}`);
      if (args.completed) {
        { const p = resultProblem(args.current_state); if (p) throw new Error(p); }
        if (pre.parent_goal_id) {
          if (!args.parent_current_state?.trim()) {
            throw new Error("parent_current_state が要ります。このタスクを終えたあとの親の現状 (日付・済んだこと・ボール・残り) を書き直して、同じ呼び出しで渡してください。タスクが動いたのに親の現状が古いままだと、次に何をするか分からなくなります");
          }
          const p = stateProblem(args.parent_current_state);
          if (p) throw new Error(`parent_current_state: ${p}`);
          if (await goalInScope(env, auth, pre.parent_goal_id) && await canEditGoal(env, wsId, auth, pre.parent_goal_id)) {
            // 親を直せる人だけ、親の現状を書き換える
          } else {
            args.parent_current_state = undefined; // 親を直せない人 (子だけ担当) は、親の現状を書き換えない
          }
        }
      }
      const status = args.completed ? "done" : "active";
      // completed_at を残す。projects には status='done' しか無かったため
      // 「いつ終わったか」が一切残らず、速度も「提案は実行されたか」も測れなかった
      // (done_log は nodes 側の完了しか書かない)。
      // completed_by は「終えたタスク」の数え上げ用 (0025)。AI が閉じたらトークンの持ち主の完了として数える
      const res = await env.DB.prepare(
        // 削除 (アーカイブ) 済みは done/active に戻さない (一覧に復活していた)
        `UPDATE projects SET status = ?, completed_at = ?, completed_by = ?, ${CLEAR_STALL_SET} WHERE id = ? AND workspace_id = ? AND status != 'archived'`
      )
        .bind(status, args.completed ? nowIso() : null, args.completed ? (auth.actor?.email?.toLowerCase().trim() || null) : null, args.id, wsId)
        .run();
      if (!res.meta.changes) throw new Error(`subtask not found (or archived): ${args.id}`);
      if (args.current_state?.trim()) {
        await env.DB.prepare("UPDATE projects SET current_state = ?, state_updated_at = ? WHERE id = ? AND workspace_id = ?")
          .bind(pre.deadline ? args.current_state.trim() : keepNoDeadlineNote(pre.current_state, args.current_state.trim()), nowIso(), args.id, wsId).run();
      }
      // 親の現状を同じ呼び出しで書き直し、本人に「これでいい？」を出す
      if (args.completed && pre.parent_goal_id && args.parent_current_state?.trim()) {
        const old = await env.DB.prepare("SELECT current_state, deadline FROM projects WHERE id = ? AND workspace_id = ?").bind(pre.parent_goal_id, wsId).first<{ current_state: string | null; deadline: string | null }>();
        const written = formatFieldText(args.parent_current_state);
        const ps = old?.deadline ? written : keepNoDeadlineNote(old?.current_state, written);
        const t = nowIso();
        await env.DB.prepare(`UPDATE projects SET current_state = ?, state_updated_at = ?, ${CLEAR_STALL_SET} WHERE id = ? AND workspace_id = ?`)
          .bind(ps, t, pre.parent_goal_id, wsId).run();
      }
      if (args.completed) {
        // 親を完了したら配下も完了にする (queries.ts の cascadeGoalDone と同じ挙動)。
        // 伝播させないと閉じた親の下に未完のものが残り、一覧・検索・「今日」に出続ける。
        // ゴールだけでなく、ゴールがぶら下げている小タスク (nodes) も閉じること。
        await env.DB.prepare(
          `WITH RECURSIVE sub(id) AS (
             SELECT id FROM projects WHERE id = ?1 AND workspace_id = ?2
             UNION
             SELECT p.id FROM sub CROSS JOIN projects p ON p.parent_goal_id = sub.id WHERE p.workspace_id = ?2
           )
           UPDATE projects SET status = 'done', completed_at = ?3
            WHERE workspace_id = ?2 AND status = 'active' AND id IN (SELECT id FROM sub)`
        )
          .bind(args.id, wsId, nowIso())
          .run();
        await env.DB.prepare(
          `WITH RECURSIVE sub(id) AS (
             SELECT id FROM projects WHERE id = ?1 AND workspace_id = ?2
             UNION
             SELECT p.id FROM sub CROSS JOIN projects p ON p.parent_goal_id = sub.id WHERE p.workspace_id = ?2
           )
           UPDATE nodes SET completed_at = ?3, updated_at = ?3
            WHERE workspace_id = ?2 AND completed_at IS NULL AND project_id IN (SELECT id FROM sub)`
        )
          .bind(args.id, wsId, nowIso())
          .run();
        // mirrors the app's own toggleProjectDone (queries.ts) — without this
        // the phone push callback fires with nothing new to show.
        const goal = await env.DB.prepare("SELECT name FROM projects WHERE id = ?").bind(args.id).first<{ name: string | null }>();
        if (goal?.name?.trim()) {
          const notifId = uid();
          await env.DB.prepare(
            "INSERT INTO notifications (id, kind, title, body, goal_id, created_at, workspace_id) VALUES (?, 'goal', ?, ?, ?, ?, ?)"
          )
            .bind(notifId, "完了", `「${goal.name.trim()}」を完了しました`, args.id, nowIso(), wsId)
            .run();
          await recordRecipients(env, notifId, wsId, args.id);
        }
      }
      const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND workspace_id = ?").bind(args.id, wsId).first<{ parent_goal_id: string | null; name: string | null; completion_criteria: string | null }>();
      const note: { parent_task_progress?: string; next_action?: string; kata?: object; kata_note?: string } =
        row?.parent_goal_id ? await parentStateNote(env, wsId, row.parent_goal_id, args.completed) : {};
      // 中身のあるタスクを閉じたら、そのやり方を型に残させる。次に同じ種類の仕事をする人の AI に渡る。
      if (args.completed && (await shouldRecordPlaybook(env.DB, wsId, args.id))) {
        const a = recordPlaybookAction(args.id);
        note.next_action = note.next_action ? `${note.next_action}\nもう1つ: ${a}` : a;
      }
      // 終えるときは型の注意点で照合させる (サーバー側で渡すので、どのメンバーの AI にも効く)
      if (args.completed && row) {
        const kata = await kataForGoal(env.DB, wsId, { id: args.id, ...row }, env.AI, templateViewerOf(auth));
        if (kata && (kata.how === "from_template" || kata.cautions.length)) { note.kata = kata; note.kata_note = kataNote(kata, "complete"); }
      }
      return { ...(row as object), ...note };
    },
  },

  record_playbook: {
    description:
      "終えたタスクのやり方を「前例」として残す。前例は全メンバーに見え、似たタスクを開いたときやタスクを足したときの返り値 (precedents) に付く。" +
      "同じタスクでもう一度送ると上書き。メールアドレス・電話番号・金額らしき文字列を含むものは弾く。",
    schema: z.object({
      source_goal_id: z.string().min(1).describe("型の元になった (終えた) タスクの id"),
      title: z.string().min(4).max(120).describe("何をするときの型か。一般化した1行。例: 顧客向けLPの公開と問い合わせフォームの送信確認"),
      keywords: z.array(z.string().min(1).max(40)).max(10).optional().describe("探すときの語 3〜8個 (一般名詞・ツール名)"),
      steps: z.string().min(10).describe("実際にやった順の手順。「1. 」から1行1手順、3〜8個。ツール名・コマンド・画面名は具体的に残す"),
      pitfalls: z.string().optional().describe("つまずいたこと・気をつけたこと。無ければ省く"),
      commits: z
        .array(z.object({ repo: z.string().min(1), sha: z.string().min(7), message: z.string().optional() }))
        .max(20)
        .optional()
        .describe("このタスクで入れたコミット (repo・sha・message)"),
    }),
    handler: async (args, env, wsId, auth) => {
      await assertGoalInScope(env, auth, args.source_goal_id);
      await assertCanEdit(env, wsId, auth, args.source_goal_id);
      const src = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND workspace_id = ?").bind(args.source_goal_id, wsId).first();
      if (!src) throw new Error(`goal not found: ${args.source_goal_id}`);
      const body = [args.title, ...(args.keywords ?? []), args.steps, args.pitfalls ?? ""].join("\n");
      const bad = privacyProblem(body);
      if (bad) throw new Error(`前例は全メンバーに見えるため、${bad}らしき文字列は入れられません。「顧客」「先方」「費用」などに一般化して書き直してください`);
      const r = await upsertPlaybook(env.DB, wsId, {
        id: uid(),
        sourceGoalId: args.source_goal_id,
        authorName: auth.actor?.name ?? null,
        authorEmail: auth.actor?.email ?? null,
        title: args.title.trim(),
        keywords: args.keywords ?? [],
        steps: formatFieldText(args.steps),
        pitfalls: args.pitfalls?.trim() ? formatFieldText(args.pitfalls) : null,
        commits: args.commits ?? [],
        now: nowIso(),
      });
      // 型から作ったタスクの前例は、その型の「やり方」として結ぶ (黒崎判断 2026-10-15)
      const tplId = await templateIdForGoal(env.DB, wsId, args.source_goal_id);
      if (tplId) {
        await env.DB.prepare("UPDATE playbooks SET template_id = ? WHERE id = ? AND workspace_id = ? AND template_id IS NULL").bind(tplId, r.id, wsId).run();
        // 型の中身 (前例) が増えたので外の Markdown も書き直す。失敗しても前例の保存は済んでいる
        const ex = await exportTemplate(env.DB, wsId, tplId, env.FILES, nowIso());
        if (ex.error) console.log(`[record_playbook] 型の書き出しに失敗: ${ex.error}`);
      }
      return { playbook_id: r.id, created: r.created, ...(tplId ? { template_id: tplId } : {}) };
    },
  },

};
