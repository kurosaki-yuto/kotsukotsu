#!/usr/bin/env node
// 「目標を言うと、効くタスクが一度に出て進む」ための MCP の道具を、手元の SQLite で確かめる。
//   list_goals   未完了だけ・完了の基準と現状つき・件数・絞り込み・量の上限・見える範囲
//   add_subtasks まとめて足す・担当・期限・進行中・1本でも甘ければ何も保存しない・権限
//   説明          接続時の説明が切れない長さで、細かい決まりは read_guide で全部読める
// 使い方: node scripts/test-goal-tasks.mjs   結果: FAIL が 1 つでもあれば exit 1。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { openD1, applyMigrations } from "../node-server/d1.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kk-goal-"));
const stub = path.join(tmp, "stub.js");
fs.writeFileSync(stub, "export const getCloudflareContext = () => { throw new Error('not in Cloudflare'); };\n");
const outfile = path.join(tmp, "mcp.mjs");
await build({ entryPoints: [path.join(ROOT, "mcp-worker/src/index.ts")], bundle: true, platform: "node", format: "esm", outfile, logLevel: "error", tsconfig: path.join(ROOT, "tsconfig.json"),
  alias: { "server-only": stub, "@opennextjs/cloudflare": stub }, banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
process.env.KOTSUKOTSU_RUNTIME = "node";
const { default: mcp } = await import(pathToFileURL(outfile).href);

const DB = openD1(":memory:");
await applyMigrations(DB, path.join(ROOT, "d1-migrations"), fs, path);
const pushes = [];
const env = { DB, MCP_TOKEN: "test-key", PUSH_URL: "https://app.test", PUSH_SECRET: "s", APP: { fetch: async (_u, o) => { pushes.push(JSON.parse(o.body)); return new Response("{}"); } } };
globalThis.__KOTSUKOTSU_ENV = env;
const exec = (sql, ...a) => DB.prepare(sql).bind(...a).run();
const all = async (sql, ...a) => (await DB.prepare(sql).bind(...a).all()).results;
const one = async (sql, ...a) => (await all(sql, ...a))[0];

for (const ws of ["wa", "wb"]) await exec("INSERT INTO workspaces (id, name, timezone, mcp_token) VALUES (?, ?, 'Asia/Tokyo', ?)", ws, ws, `key-${ws}`);
const person = async (id, name, ws, role, scope = null) => {
  await exec("INSERT INTO users (id, email, password_hash, salt, name) VALUES (?, ?, 'x', 'x', ?)", id, `${id}@example.test`, name);
  await exec("INSERT INTO workspace_members (workspace_id, user_id, role, scope_goal_id, mcp_token) VALUES (?, ?, ?, ?, ?)", ws, id, role, scope, `tok-${id}`);
  await exec("INSERT INTO members (id, name, role, email, workspace_id) VALUES (?, ?, 'Member', ?, ?)", `m-${id}`, name, `${id}@example.test`, ws);
};
await person("boss", "青葉 花子", "wa", "admin");
await person("mori", "森 一郎", "wa", "admin");
await person("mori2", "森田 次郎", "wa", "admin");
await person("mem", "林 三郎", "wa", "member");
await person("other", "他社の人", "wb", "admin");
const CRIT = "この状態になったら完了。\n\n□ 2月の受注が1,200万円\n□ 契約書.pdf が3件";
const goal = (id, name, ws = "wa", o = {}) => exec(
  "INSERT INTO projects (id, name, workspace_id, order_idx, created_at, status, parent_goal_id, completion_criteria, current_state) VALUES (?, ?, ?, ?, '2027-02-01T00:00:00Z', ?, ?, ?, ?)",
  id, name, ws, o.idx ?? 0, o.status ?? "active", o.parent ?? null, o.crit === undefined ? CRIT : o.crit, o.state === undefined ? "2027-02-01時点。受注は663万円。\n\nボール: こちら。" : o.state);
await goal("top", "2月の受注目標");
await goal("kid", "みなと保育園の見積", "wa", { parent: "top", idx: 1 });
await goal("fin", "終わった仕事", "wa", { idx: 2, status: "done" });
await goal("arc", "しまった仕事", "wa", { idx: 3, status: "archived" });
await goal("side", "別の目標", "wa", { idx: 4 });
await goal("empty", "現状が空の目標", "wa", { idx: 5, state: null });
await goal("bgoal", "他社の目標", "wb");
await exec("INSERT INTO chat_messages (id, goal_id, role, author, body, workspace_id) VALUES ('c1', 'kid', 'user', 'x', 'よろしく', 'wa')");
await exec("INSERT INTO goal_members (goal_id, member_id, can_edit) VALUES ('side', 'm-mem', 0)");

let fails = 0;
const ok = (name, cond, note = "") => { if (!cond) fails++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  — ${note}`}`); };
const rpc = async (who, method, params = {}, ua = "") => (await (await mcp.fetch(new Request("https://mcp.test/mcp", {
  method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer tok-${who}`, "user-agent": ua },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), env, { waitUntil: () => {}, passThroughOnException: () => {} })).json());
const call = async (who, name, args = {}) => {
  const r = await rpc(who, "tools/call", { name, arguments: args });
  if (r.error) return { error: JSON.stringify(r.error) };
  const text = r.result.content[0].text;
  return r.result.isError ? { error: text } : JSON.parse(text);
};
const day = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + n * 86400000));
const T = (text, o = {}) => ({ deadline: day(30), text, completion_criteria: "見積書.pdf を送り、返事をもらう", current_state: "2027-02-05時点。未着手。\n\nボール: こちら。", closes: "1", ...o });
const kids = async (p) => all("SELECT * FROM projects WHERE parent_goal_id = ? ORDER BY order_idx", p);

// ---- 接続時の説明 ----
for (const who of ["boss", "mem"]) {
  const ins = (await rpc(who, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } })).result.instructions;
  ok(`説明: ${who} に渡す全部が 3,500字まで (今 ${ins.length}字)`, ins.length <= 3500);
  ok(`説明: ${who} に目標の進め方と read_guide が届く`, ins.includes("add_subtasks") && ins.includes("read_guide"));
}
await person("many", "担当が多い人", "wa", "member");
for (let i = 0; i < 60; i++) { await goal(`00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`, `m${i}`, "wa", { status: "archived" }); await exec("INSERT INTO goal_members (goal_id, member_id, can_edit) VALUES (?, 'm-many', 1)", `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`); }
const long = (await rpc("many", "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } })).result.instructions;
ok(`説明: 担当が60件の人でも 3,500字まで (今 ${long.length}字)`, long.length <= 3500 && long.includes("ほか40件"));
const listed = (await rpc("boss", "tools/list")).result.tools;
ok("道具: add_subtasks と read_guide が並び、表示名が付く", ["add_subtasks", "read_guide"].every((n) => listed.find((t) => t.name === n)?.annotations?.title));
const topics = listed.find((t) => t.name === "read_guide").inputSchema.properties.topics.items.enum;
const guide = await call("boss", "read_guide", { topics });
ok("決まり: 全部の章が読める", guide.length === topics.length && guide.every((g) => g.text.length > 50), JSON.stringify(topics));
const body = guide.map((g) => g.text).join("\n");
for (const w of ["載せるのはクリティカルなタスクだけ", "止まらず進め", "apply_template", "propose_template_change", "record_playbook", "create_invite", "@全員", "upload_file", "move_goal", "孤立したゴール", "status_report"]) ok(`決まり: 「${w}」が章に残っている`, body.includes(w));

// ---- list_goals ----
let g = await call("boss", "list_goals");
ok("一覧: 未完了だけが返る", g.map((x) => x.id).sort().join() === "empty,kid,side,top", JSON.stringify(g.map((x) => x.id)));
ok("一覧: 完了の基準と現状つき", g.find((x) => x.id === "top").completion_criteria === CRIT && g.find((x) => x.id === "top").current_state.includes("663"));
ok("一覧: コメントと資料の件数", g.find((x) => x.id === "kid").comments === 1 && g.find((x) => x.id === "top").comments === 0 && g.find((x) => x.id === "top").files === 0);
ok("一覧: include_done で完了済みも返り、しまった物は返らない", (await call("boss", "list_goals", { include_done: true })).map((x) => x.id).sort().join() === "empty,fin,kid,side,top");
ok("一覧: goalId でその下だけ", (await call("boss", "list_goals", { goalId: "top" })).map((x) => x.id).sort().join() === "kid,top");
ok("一覧: 言葉で探せる", (await call("boss", "list_goals", { query: "みなと保育園" })).map((x) => x.id).join() === "kid");
ok("一覧: 長い日本語でも落ちない", Array.isArray(await call("boss", "list_goals", { query: "とても長い検索の言葉".repeat(10) })));
ok("一覧: % や _ を記号として扱わない", (await call("boss", "list_goals", { query: "%" })).length === 0);
ok("範囲: 担当の無い目標はメンバーに見えない", (await call("mem", "list_goals")).map((x) => x.id).join() === "side");
ok("範囲: メンバーが goalId で範囲の外を指しても開けない", !!(await call("mem", "list_goals", { goalId: "top" })).error);
ok("範囲: 他社の目標は goalId でも開けない", !!(await call("boss", "list_goals", { goalId: "bgoal" })).error);

// ---- add_subtasks ----
let r = await call("boss", "add_subtasks", { goalId: "top", state_note: "2027-02-05時点。あと537万円。一番効くのは西山製作所。\n\nボール: こちら。", tasks: [
  T("西山製作所に見積を出す", { assignee: "森 一郎さん", deadline: day(7) }), T("確認のメールを作る", { start: true }), T("みなと保育園の見積", { closes: "契約書.pdf が3件" })] });
ok("追加: 3本とも返る", r.tasks?.length === 3, JSON.stringify(r));
let k = await kids("top");
const nishi = k.find((x) => x.name === "西山製作所に見積を出す"), mail = k.find((x) => x.name === "確認のメールを作る");
ok("追加: 並びは効く順で、期限が入る", nishi?.deadline === day(7) && nishi.order_idx < mail.order_idx);
ok("追加: 同じ名前の未完了タスクは増えず、既にある id が返る", r.tasks[2].already === true && r.tasks[2].id === "kid" && k.length === 3);
ok("担当: 頼んだ人だけに付く", (await all("SELECT member_id FROM goal_members WHERE goal_id = ?", nishi.id)).map((x) => x.member_id).join() === "m-mori");
ok("担当: 書かなければ本人に付く", (await all("SELECT member_id FROM goal_members WHERE goal_id = ?", mail.id)).map((x) => x.member_id).join() === "m-boss");
ok("進行中: start の物だけに付く", !!mail.started_at && !nishi.started_at);
ok("知らせ: 頼まれた人の1件だけ鳴る", pushes.length === 1 && pushes[0].goalId === nishi.id && pushes[0].emails?.join() === "mori@example.test" && !JSON.stringify(r).includes("@example.test"), JSON.stringify(pushes));
const st = (await one("SELECT current_state FROM projects WHERE id = 'top'")).current_state;
ok("現状: 先頭に足し、前の現状は残る", st.startsWith("2027-02-05時点。あと537万円") && st.includes("受注は663万円"));
const before = JSON.stringify([await kids("top"), await one("SELECT * FROM projects WHERE id = 'top'")]);
const same = async () => JSON.stringify([await kids("top"), await one("SELECT * FROM projects WHERE id = 'top'")]) === before;
const NOTE = "2027-02-06時点。変えないこと。\n\nボール: こちら。";
for (const [name, tasks, word, n] of [
  ["基準が甘い1本", [T("良いタスク"), T("甘いタスク", { completion_criteria: "検討する" })], "2本目"],
  ["現状に日付とボールが無い", [T("良いタスク"), T("甘いタスク", { current_state: "対応中" })], "2本目"],
  ["どの基準にも当たらない", [T("良いタスク"), T("外れ", { closes: "存在しない行" })], "closes"],
  ["state_note が甘い", [T("良いタスク")], "state_note", "対応中"],
  ["同じ名前が2本", [T("良いタスク"), T("良いタスク ")], "2本あります"],
  ["名前が空白", [T("  ")], "空です"],
  ["無い日付", [T("良いタスク", { deadline: "2027-02-30" })], "deadline"],
  ["期限が無い1本", [T("良いタスク"), T("期限なし", { deadline: undefined })], "2本目"],
  ["期限が空白", [T("期限なし", { deadline: " " })], "期限が空です"],
  ["過ぎた期限", [T("良いタスク", { deadline: day(-1) })], "もう過ぎています"],
  ["居ない人", [T("良いタスク", { assignee: "山本" })], "見つかりません"],
]) {
  const e = await call("boss", "add_subtasks", { goalId: "top", state_note: n ?? NOTE, tasks });
  ok(`失敗: ${name} → 理由が返り、何も変わらない`, !!e.error?.includes(word) && (await same()), JSON.stringify(e).slice(0, 200));
}
await person("mori3", "森 四郎", "wa", "admin");
const amb = await call("boss", "add_subtasks", { goalId: "top", tasks: [T("あいまい", { assignee: "森" })] });
ok("失敗: 名字だけで複数いる → 推測で付けない", !!amb.error?.includes("複数"), JSON.stringify(amb).slice(0, 200));
await person("yamada1", "山田 太郎", "wa", "admin");
await person("yamada2", "山田 太郎", "wa", "admin");
ok("失敗: 同姓同名は、メールか id で渡すように返す", !!(await call("boss", "add_subtasks", { goalId: "top", tasks: [T("y", { assignee: "山田太郎" })] })).error?.includes("メールか id"));
ok("失敗: 6本は受けない", !!(await call("boss", "add_subtasks", { goalId: "top", tasks: Array.from({ length: 6 }, (_, i) => T(`t${i}`)) })).error && (await same()));
ok("失敗: 現状が空の目標は state_note が無いと足せない", !!(await call("boss", "add_subtasks", { goalId: "empty", tasks: [T("x")] })).error);
ok("現状が空でも state_note があれば足せる", (await call("boss", "add_subtasks", { goalId: "empty", state_note: NOTE, tasks: [T("x")] })).tasks?.length === 1);
ok("権限: 見るだけの担当は足せない", !!(await call("mem", "add_subtasks", { goalId: "side", tasks: [T("x")] })).error && (await kids("side")).length === 0);
ok("権限: 範囲の外には足せない", !!(await call("mem", "add_subtasks", { goalId: "top", tasks: [T("x")] })).error && (await same()));
ok("権限: 他社の目標には足せない", !!(await call("other", "add_subtasks", { goalId: "top", tasks: [T("x")] })).error && (await same()));
ok("権限: 他社の人は担当にできない", !!(await call("boss", "add_subtasks", { goalId: "top", tasks: [T("x", { assignee: "他社の人" })] })).error && (await same()));
await exec("UPDATE goal_members SET can_edit = 1 WHERE goal_id = 'side' AND member_id = 'm-mem'");
r = await call("mem", "add_subtasks", { goalId: "side", tasks: [T("メンバーが足す"), T("人に頼む", { assignee: "森田" })] });
ok("権限: 編集できる担当は足せて、人にも頼める", r.tasks?.length === 2 && r.tasks[1].assignee === "森田 次郎", JSON.stringify(r));

// ---- 途中の失敗・再送・同時 ----
await goal("g2", "再送の目標", "wa", { idx: 6 });
const pack = { goalId: "g2", state_note: NOTE, tasks: [T("A", { assignee: "森田", deadline: day(9), start: true }), T("B")] };
const shot = async () => JSON.stringify([await kids("g2"), await one("SELECT current_state FROM projects WHERE id = 'g2'")]);
const clean = await shot();
const real = DB.batch;
DB.batch = async (s) => real.call(DB, [...s, DB.prepare("INSERT INTO no_such_table VALUES (1)")]); // 最後の1文で失敗させる
ok("途中の失敗: 何も残らない", !!(await call("boss", "add_subtasks", pack)).error && (await shot()) === clean);
DB.batch = real;
r = await call("boss", "add_subtasks", pack);
k = await kids("g2");
ok("再送: 担当・期限・進行中まで入る", k.length === 2 && k[0].deadline === day(9) && !!k[0].started_at && (await one("SELECT member_id FROM goal_members WHERE goal_id = ?", k[0].id)).member_id === "m-mori2");
const after = await shot();
r = await call("boss", "add_subtasks", pack);
ok("再送: もう一度来ても、タスクも現状のメモも増えない", (await shot()) === after && r.tasks.every((x) => x.already && x.id), JSON.stringify(r));
await goal("g3", "同時の目標", "wa", { idx: 7 });
const slow = DB.prepare;
DB.prepare = (s) => { const st = slow.call(DB, s); const bind = st.bind.bind(st); st.bind = (...a) => { const b = bind(...a); const f = b.first.bind(b); b.first = async (...x) => { await new Promise((z) => setTimeout(z, 3)); return f(...x); }; return b; }; return st; };
await Promise.all(["boss", "mori"].map((w) => call(w, "add_subtasks", { goalId: "g3", tasks: [T("A"), T("B")] })));
DB.prepare = slow;
k = await kids("g3");
ok("同時: 2人の AI が同じ物を頼んでも増えず、並びも重ならない", k.length === 2 && new Set(k.map((x) => x.order_idx)).size === 2, JSON.stringify(k.map((x) => [x.name, x.order_idx])));

// 前例と型を探す AI が落ちても、保存済みと返り、知らせも出る
await exec("INSERT INTO playbooks (id, title, steps, workspace_id, created_at, updated_at) VALUES ('pb1', '見積の出し方', '1. 雛形を開く', 'wa', '2027-01-01', '2027-01-01')");
await goal("g5", "AIが混んでいる時の目標", "wa", { idx: 7 });
pushes.length = 0;
env.AI = { run: async () => { throw new Error("3040: Capacity temporarily exceeded"); } };
r = await call("boss", "add_subtasks", { goalId: "g5", tasks: [T("今すぐ始める仕事", { start: true }), T("森田さんに頼む仕事", { assignee: "森田" })] });
delete env.AI;
ok("保存の後で前例を探す AI が落ちても、保存済みと返り、知らせが1件出る", r.tasks?.length === 2 && !!r.tasks[0].lookup_error && (await kids("g5")).length === 2 && pushes.length === 1, JSON.stringify(r).slice(0, 300));

// ---- どの AI が始めたか (名乗らなければ、つないだアプリから決める) ----
const { aiKindOf } = await (async () => { const f = path.join(tmp, "ai.mjs"); await build({ entryPoints: [path.join(ROOT, "app/lib/aiName.ts")], bundle: true, format: "esm", outfile: f, logLevel: "error" }); return import(pathToFileURL(f).href); })();
for (const [text, kind] of [["Claude Code", "claude"], ["claude-code/2.1.358 (claude-desktop, agent-sdk/0.3.358)", "claude"], ["Anthropic/ClaudeAI", "claude"], ["Codex", "codex"], ["codex-GL-01a296e0-send9", "codex"], ["openai-mcp (Codex)", "codex"], ["gpt-6.1-sol", "codex"], ["openai-mcp", "chatgpt"], ["ChatGPT", "chatgpt"], ["Gemini", "gemini"], ["Antigravity", "antigravity"], ["Cursor", "cursor"], ["AI", "other"], ["so-draft30-1229", "other"], ["app", "other"], [null, "other"]]) ok(`名前: 「${text}」は ${kind}`, aiKindOf(text) === kind, aiKindOf(text));
await goal("ai", "AI の名前を残す目標", "wa", { idx: 7 });
const viaOf = async (id) => (await one("SELECT started_via FROM projects WHERE id = ?", id)).started_via;
const startAs = async (id, ua, agent) => { await goal(id, id, "wa", { parent: "ai" }); await rpc("boss", "tools/call", { name: "start_task", arguments: { id, ...(agent ? { agent } : {}) } }, ua); return viaOf(id); };
const CC = "claude-code/2.1.358 (claude-desktop, agent-sdk/0.3.358)";
ok("始めた AI: 名乗らなくても Claude Code からなら Claude", (await startAs("s1", CC)) === "Claude");
ok("始めた AI: 「AI」とだけ書いても、つないだアプリの名前", (await startAs("s2", CC, "AI")) === "Claude");
ok("始めた AI: 頭が Claude でも、振り先を Codex と書けば Codex", (await startAs("s3", CC, "Codex")) === "Codex");
ok("始めた AI: 会話の目印は書いたまま残す", (await startAs("s4", CC, "so-draft30-1229")) === "so-draft30-1229");
ok("始めた AI: どちらでも分からなければ AI", (await startAs("s5", "undici")) === "AI");
const made = JSON.parse((await rpc("boss", "tools/call", { name: "add_subtasks", arguments: { goalId: "ai", tasks: [T("まとめて足して始める", { start: true })] } }, CC)).result.content[0].text);
ok("始めた AI: まとめて足した分も、つないだアプリの名前", (await viaOf(made.tasks[0].id)) === "Claude", JSON.stringify(made).slice(0, 200));

// ---- 終わった同名・型 ----
await goal("old", "前に終えた仕事", "wa", { parent: "g3", idx: 9, status: "done" });
r = await call("boss", "add_subtasks", { goalId: "g3", tasks: [T("前に終えた仕事")] });
ok("同じ名前の終わった仕事があれば知らせる", r.tasks[0].done_before?.id === "old", JSON.stringify(r));
await exec("INSERT INTO templates (id, name, purpose, cautions, resources, workspace_id, visibility, created_at, updated_at) VALUES ('tp', '見積の型', '見積を出す', ?, '[]', 'wa', 'workspace', '2027-01-01', '2027-01-01')", JSON.stringify(["金額を二度見る"]));
await goal("g4", "型から作った目標", "wa", { idx: 8 });
await exec("UPDATE projects SET template_id = 'tp' WHERE id = 'g4'");
r = await call("boss", "add_subtasks", { goalId: "g4", tasks: [T("見積を作って送る", { start: true }), T("あとでやる")] });
ok("型: 今すぐ始める物に、型の注意点が付く", r.tasks[0].kata?.cautions?.includes("金額を二度見る") && !r.tasks[1].kata, JSON.stringify(r).slice(0, 300));
ok("一覧: 全角の英字でも探せる", (await goal("abc", "ＡＢＣ商事の見積", "wa", { idx: 9 }), (await call("boss", "list_goals", { query: "ＡＢＣ商事" })).map((x) => x.id).join()) === "abc");
ok("一覧: 完了した目標を goalId で指しても、その目標は返る", (await call("boss", "list_goals", { goalId: "fin" })).map((x) => x.id).join() === "fin");

// ---- 期限と完了の基準 (1本ずつ足す・目標を作る・型を振る・始める) ----
await goal("d", "期限の目標", "wa", { idx: 10 });
const ST = "2027-02-05時点。未着手。\n\nボール: こちら。", DONE_WHEN = "見積書.pdf を送り、返事をもらう";
const count = async () => (await one("SELECT COUNT(*) AS n FROM projects")).n;
const makers = {
  add_subtask: (o) => ({ goalId: "d", text: "1本足す", completion_criteria: DONE_WHEN, current_state: ST, closes: "1", ...o }),
  create_goal: (o) => ({ parentId: "d", name: "目標を作る", completion_criteria: DONE_WHEN, current_state: ST, closes: "1", ...o }),
  apply_template: (o) => ({ template: "tp", member: "m-mori", parentId: "d", ...o }),
};
await exec("UPDATE templates SET tasks = ? WHERE id = 'tp'", JSON.stringify([{ text: "雛形を開く", completion_criteria: DONE_WHEN, children: [{ text: "金額を入れる" }] }]));
for (const [tool, args] of Object.entries(makers)) {
  const n = await count();
  for (const [why, deadline, word] of [["無い", undefined, "期限が空です"], ["null", null, "期限が空です"], ["空白", " ", "期限が空です"], ["過ぎた日", day(-1), "もう過ぎています"], ["無い日付", "2027-02-30", "実在する日付"], ["言葉", "来週金曜", "実在する日付"]]) {
    const e = await call("boss", tool, args({ deadline }));
    ok(`期限: ${tool} は、${why}なら理由を返して何も作らない`, !!e.error?.includes(word) && (await count()) === n, JSON.stringify(e).slice(0, 200));
  }
  const made = await call("boss", tool, args({ deadline: day(0) }));
  const id = made.goal?.id ?? made.id;
  ok(`期限: ${tool} は、今日の日付なら作れて期限が入る`, (await one("SELECT deadline FROM projects WHERE id = ?", id))?.deadline === day(0), JSON.stringify(made).slice(0, 200));
  if (tool === "apply_template") {
    const tree = await all("WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT p.id FROM projects p JOIN t ON p.parent_goal_id = t.id) SELECT deadline FROM projects WHERE id IN (SELECT id FROM t)", id);
    ok("期限: 型は新しいゴールにだけ入り、子は始めるときに埋める", tree.length === 3 && tree.filter((x) => x.deadline).length === 1, JSON.stringify(tree));
  }
}
r = await call("boss", "create_goal", makers.create_goal({ name: "顧客の箱", no_deadline: "顧客の箱" }));
ok("期限: 終わりの日が無い箱だけ、理由つきで期限なしにできて理由が残る", !r.deadline && r.current_state?.endsWith("期限なし: 顧客の箱"), JSON.stringify(r).slice(0, 200));
const box = r.id;
const boxAsks = async () => "missing" in (await call("boss", "start_task", { id: box }));
const boxState = async () => (await one("SELECT current_state FROM projects WHERE id = ?", box)).current_state;
ok("期限: 期限なしと決めた箱を始めても、期限を入れろと言わない", !(await boxAsks()));
await call("boss", "update_goal", { id: box, current_state: "2027-02-06時点。電話した。\n\nボール: 先方。", confirmed: true });
ok("期限: 箱の現状を書き直しても、期限なしの印は残る", (await boxState()).endsWith("電話した。\n\nボール: 先方。\n\n期限なし: 顧客の箱") && !(await boxAsks()), await boxState());
await call("boss", "add_subtask", makers.add_subtask({ goalId: box, text: "箱の中の仕事", deadline: day(2) }));
const inBox = (await kids(box))[0].id;
await call("boss", "complete_subtask", { id: inBox, completed: true, current_state: "見積書.pdf を2/6に送り、返事をもらった", parent_current_state: "2027-02-07時点。見積を送った。\n\nボール: 先方。" });
ok("期限: 中の仕事を終えて親の現状が書き直されても、印は残り、二重にもならない", (await boxState()).split("期限なし").length === 2 && (await boxState()).includes("見積を送った") && !(await boxAsks()), await boxState());
await exec("UPDATE projects SET current_state = '2027-02-07時点。\nボール: 先方\n期限なし：顧客の箱' WHERE id = ?", box);
ok("期限: 全角のコロンでも印と読む", !(await boxAsks()));
await call("boss", "complete_subtask", { id: box, completed: true, current_state: "契約が終わり、資料を片付けた", parent_current_state: ST });
await call("boss", "complete_subtask", { id: box, completed: false });
ok("期限: 箱を終えて、また開いても、印は残る", !(await boxAsks()) && (await boxState()).includes("資料を片付けた"), await boxState());
for (const [v, word] of [["  ", "期限が空です"], [null, "期限が空です"], ["未定です", "どれかにしてください"], ["決めていない", "どれかにしてください"], ["顧客", "どれかにしてください"]]) {
  r = await call("boss", "create_goal", makers.create_goal({ name: "種類が違う", no_deadline: v }));
  ok(`期限: no_deadline が「${v}」なら作れない`, !!r.error?.includes(word), JSON.stringify(r).slice(0, 200));
}
for (const v of ["顧客の箱", "事業の箱", "ずっと続く仕事"]) ok(`期限: no_deadline が「${v}」なら作れる`, !!(await call("boss", "create_goal", makers.create_goal({ name: `箱 ${v}`, no_deadline: v }))).id);
r = await call("boss", "create_goal", makers.create_goal({ name: "両方", deadline: day(3), no_deadline: "顧客の箱" }));
ok("期限: 期限と理由の両方が来たら、期限を取る", r.deadline === day(3) && !r.current_state.includes("期限なし"));
// 東京と日付が違う場所を選ぶ。1日のどの時刻に流しても、進んだ島か遅れた島のどちらかは必ず違う
const dayAt = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
const far = dayAt("Pacific/Kiritimati") !== day(0) ? "Pacific/Kiritimati" : "Pacific/Niue";
await exec("UPDATE workspaces SET timezone = ? WHERE id = 'wa'", far);
r = await call("boss", "add_subtask", makers.add_subtask({ text: "時差", deadline: far.endsWith("Niue") ? dayAt(far) : day(0) }));
ok(`期限: 過ぎたかどうかは、その会社の時刻で見る (${far})`, dayAt(far) !== day(0) && (far.endsWith("Niue") ? !!r.id : !!r.error?.includes("もう過ぎています")), JSON.stringify(r).slice(0, 200));
await exec("UPDATE workspaces SET timezone = 'Asia/Tokyo' WHERE id = 'wa'");
r = await call("boss", "add_subtask", makers.add_subtask({ text: "長い基準", deadline: day(5), completion_criteria: "見積書.pdf を送った。返事をもらった。", current_state: "2027-02-05時点。ボール: こちら。" }));
ok("書式: 1本ずつ足しても、基準も現状も1文1行に分かれる", r.completion_criteria === "見積書.pdf を送った。\n返事をもらった。" && r.current_state === "2027-02-05時点。\nボール: こちら。", JSON.stringify([r.completion_criteria, r.current_state]));
await goal("bare", "前からある、空のタスク", "wa", { parent: "d", idx: 20, crit: null });
r = await call("boss", "start_task", { id: "bare" });
ok("始める: 期限も基準も空なら、両方が返る。進行中にはなる", r.missing?.join() === "deadline,completion_criteria" && !!r.missing_note && !!r.started_at, JSON.stringify(r).slice(0, 300));
await call("boss", "update_goal", { id: "bare", deadline: day(4), completion_criteria: DONE_WHEN });
r = await call("boss", "start_task", { id: "bare" });
ok("始める: 確認なしで埋められ、埋めたら出ない", r.deadline === day(4) && r.completion_criteria === DONE_WHEN && !("missing" in r), JSON.stringify(r).slice(0, 300));
await goal("same", "同じ名前", "wa", { parent: "d", idx: 22 });
r = await call("boss", "add_subtasks", { goalId: "d", tasks: [T("同じ名前")] });
ok("期限: 前からある同じ名前のタスクの期限が空なら、入れるように返る", r.tasks[0].already && r.tasks[0].note.includes("期限が空"), JSON.stringify(r).slice(0, 300));
await goal("bare2", "取り消すタスク", "wa", { parent: "d", idx: 21 });
ok("始める: 取り消しと、子を持つ箱と、終わった物には出ない", !("missing" in (await call("boss", "start_task", { id: "bare2", started: false }))) && !("missing" in (await call("boss", "start_task", { id: "d" }))) && !("missing" in (await call("boss", "start_task", { id: "fin" }))));

// ---- 量 ----
await exec("UPDATE projects SET status = 'archived' WHERE parent_goal_id = 'd'"); // 期限の試験で作った分。40件を超えると名前だけの表示に変わる
await exec("UPDATE projects SET current_state = ? WHERE id = 'side'", "2027-02-01時点。" + "長い現状。".repeat(5000));
let raw = JSON.stringify(await call("boss", "list_goals"));
ok(`量: 現状がとても長くても1回は 4万字まで (今 ${raw.length}字)`, raw.length < 40000 && raw.includes("続きは get_goal"));
for (let i = 0; i < 60; i++) await goal(`n${i}`, `たくさんの仕事 ${i}`, "wa", { idx: 100 + i });
g = await call("boss", "list_goals");
ok("量: 40件を超えると名前と件数だけ", g.length > 40 && !("current_state" in g[0]) && "comments" in g[0]);
const cut = await rpc("boss", "tools/call", { name: "list_goals", arguments: { limit: 20 } });
ok("量: 上限で切れたら、続きがあると伝える", cut.result.content.length === 2 && cut.result.content[1].text.includes("offset: 20") && JSON.parse(cut.result.content[0].text).length === 20);
ok("量: goalId で絞ると、また現状つき", "current_state" in (await call("boss", "list_goals", { goalId: "top" }))[0]);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\nFAIL ${fails} 件` : "\n全部 PASS");
process.exit(fails ? 1 : 0);
