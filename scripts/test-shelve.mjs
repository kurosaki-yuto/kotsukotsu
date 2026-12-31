#!/usr/bin/env node
// 長く動かないタスクを一覧からしまう仕組み (app/lib/shelve.ts) を、手元の SQLite に d1-migrations を当て、
// 毎時の見回り・MCP の入口・画面側の関数を本物のまま呼んで確かめる。
//
// 使い方: node scripts/test-shelve.mjs   結果: FAIL が 1 つでもあれば exit 1。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { openD1, applyMigrations } from "../node-server/d1.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kk-shelve-"));
const stub = path.join(tmp, "stub.js");
fs.writeFileSync(stub, "export const getCloudflareContext = () => { throw new Error('not in Cloudflare'); };\n");
const bundle = async (src, name) => {
  const outfile = path.join(tmp, name);
  await build({ entryPoints: [path.join(ROOT, src)], bundle: true, platform: "node", format: "esm", outfile, logLevel: "error", tsconfig: path.join(ROOT, "tsconfig.json"),
    alias: { "server-only": stub, "@opennextjs/cloudflare": stub }, banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
  return import(pathToFileURL(outfile).href);
};
process.env.KOTSUKOTSU_RUNTIME = "node";
const [{ default: mcp }, { sweepShelved, nextLookDate, isOurTurn, hasDateFrom }, app] = await Promise.all([
  bundle("mcp-worker/src/index.ts", "mcp.mjs"), bundle("app/lib/shelve.ts", "shelve.mjs"), bundle("app/lib/server/queries.ts", "app.mjs"),
]);

const DB = openD1(":memory:");
await applyMigrations(DB, path.join(ROOT, "d1-migrations"), fs, path);
globalThis.__KOTSUKOTSU_ENV = { DB };
const exec = (sql, ...a) => DB.prepare(sql).bind(...a).run();
const all = async (sql, ...a) => (await DB.prepare(sql).bind(...a).all()).results;
const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
const day = (n) => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  — " + JSON.stringify(got)}`); };

const RULE = JSON.stringify({ days: 14, keep: ["keepBox"] });
for (const ws of ["wa", "wb"]) await exec("INSERT INTO workspaces (id, name, timezone, mcp_token, shelve_rule) VALUES (?, ?, 'Asia/Tokyo', ?, ?)", ws, ws, `key-${ws}`, ws === "wa" ? RULE : null);
const person = async (id, name, ws, role, scope = null) => {
  await exec("INSERT INTO users (id, email, password_hash, salt, name) VALUES (?, ?, 'x', 'x', ?)", id, `${id}@example.test`, name);
  await exec("INSERT INTO workspace_members (workspace_id, user_id, role, scope_goal_id, mcp_token) VALUES (?, ?, ?, ?, ?)", ws, id, role, scope, `tok-${id}`);
  await exec("INSERT INTO members (id, name, role, email, workspace_id) VALUES (?, ?, 'Member', ?, ?)", `m-${id}`, name, `${id}@example.test`, ws);
};
const CRIT = "□ 原稿3本を docs/a.md に置く";
const task = async (id, { ws = "wa", parent = "box", name = id, state = null, moved = 20, deadline = null, today = null, started = null, status = "active", who = "boss", crit = CRIT } = {}) => {
  await exec("INSERT INTO projects (id, name, parent_goal_id, workspace_id, status, today_date, deadline, created_at, state_updated_at, current_state, completion_criteria, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id, name, parent, ws, status, today, deadline, ago(moved), state ? ago(moved) : null, state, crit, started);
  if (who) await exec("INSERT INTO goal_members (goal_id, member_id, assigned_at) VALUES (?, ?, ?)", id, `m-${who}`, ago(moved));
};
await task("box", { parent: null, who: null });
await task("co", { name: "株式会社サンプル", who: null });
await task("keepBox", { who: null });
await task("wbBox", { ws: "wb", parent: null, who: null });
await person("boss", "山田 太郎", "wa", "admin");
await person("kid", "佐藤花子", "wa", "member", "co");
await person("other", "鈴木一", "wb", "admin");

// しまうもの
await task("empty");
await task("ours", { state: "2026-12-01時点。未着手。\nボール: こちら\n残り: 全部" });
await task("oursInline", { state: "2026-12-01時点。未着手。ボール: こちら。" });
await task("ai", { state: "ボール: AI (Claude Code)" });
await task("lookOld", { state: `ボール: こちら\n次に見る日: ${day(-15)}`, moved: 30 });
await task("plain", { state: "9/4に案を出した。着手していない。" });
const SHELVE = ["ai", "empty", "lookOld", "ours", "oursInline", "pastKid", "plain"];
// しまわないもの
await task("recent", { moved: 13 });
await task("boss1", { state: "ボール: 山田さんの判断待ち" });
await task("boss2", { state: "ボール: こちら (山田が文面を見る)" });
await task("client", { state: "ボール: 先方。" });
await task("clientWait", { state: "ボール: こちら (先方の確認待ち)" });
await task("person", { state: "ボール: 佐藤花子" });
await task("unread", { state: "ボールは誰か未定" });
await task("noBall1", { state: "見積を送付済み。先方の返事待ち。" });
await task("noBall2", { state: "次に動く人: 佐藤花子" });
await task("files"); await exec("INSERT INTO resources (id, goal_id, name, workspace_id) VALUES ('r1', 'files', 'x', 'wa')");
await task("remind"); await exec("INSERT INTO nodes (id, project_id, text, workspace_id, due_at) VALUES ('n1', 'remind', 'x', 'wa', ?)", ago(-5));
await task("kidsDone"); await task("kidDone", { parent: "kidsDone", status: "done" }); await exec("UPDATE projects SET completed_at = ? WHERE id = 'kidDone'", ago(0.1));
await task("clinic", { name: "医療法人さくら会", who: null }); await task("clinicKid", { parent: "clinic" });
await task("critDate", { crit: `□ ${day(40)} までに合格する` });
await task("critNow", { crit: `□ ${day(0)} までに提出する` }); await task("critJust", { crit: `□ ${day(-13)} までに提出する` });
await exec("INSERT INTO members (id, name, role, is_ai, workspace_id) VALUES ('m-ai', 'AIコーチ', 'AI', 1, 'wa')");
await task("coNoBall", { parent: "co", state: "書類を先方に確認する", moved: 16 });
await task("due", { deadline: day(-3) });
await task("today", { today: day(0) });
await task("running", { started: ago(0.1) });
await task("lookSoon", { state: `ボール: こちら\n次に見る日: ${day(5)}` });
await task("lookNow", { state: `ボール: こちら\n判定日 ${day(-1)}` });
await task("talked"); await exec("INSERT INTO chat_messages (id, goal_id, role, author, body, workspace_id) VALUES ('c1', 'talked', 'user', 'x', 'x', 'wa')");
await task("stepped"); await exec("INSERT INTO task_steps (id, task_id, workspace_id, text, created_at, done_at) VALUES ('s1', 'stepped', 'wa', 'x', ?, ?)", ago(20), ago(1));
await task("coTask", { parent: "co", state: "ボール: こちら", moved: 40 });
await task("coDeep", { parent: "co" }); await task("coDeepKid", { parent: "coDeep", state: "ボール: こちら", moved: 50 });
await task("kept", { parent: "keepBox" });
await task("yearBox", { deadline: day(60), who: null }); await task("yearly", { parent: "yearBox" });
await task("pastBox", { deadline: day(-60), who: null }); await task("pastKid", { parent: "pastBox" });
await task("doneOne", { status: "done" });
await task("wbTask", { ws: "wb", parent: "wbBox", who: "other" });

const shelvedIds = async () => (await all("SELECT id FROM projects WHERE shelved_at IS NOT NULL ORDER BY id")).map((r) => r.id);
const n = await sweepShelved(DB, new Date());
check("しまう: 社内の仕事で、こちらの番のまま14日動いていない一番下のタスクだけ", (await shelvedIds()).join() === SHELVE.join() && n === SHELVE.length, [n, await shelvedIds()]);
check("状態は未完了のまま", (await all("SELECT DISTINCT status FROM projects WHERE shelved_at IS NOT NULL")).map((r) => r.status).join() === "active");
check("2回目は何も増えない", (await sweepShelved(DB, new Date())) === 0 && (await shelvedIds()).length === SHELVE.length);

const waits = [];
const call = async (token, name, args = {}) => {
  const res = await mcp.fetch(new Request("https://mcp.test/mcp", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), { DB }, { waitUntil: (p) => waits.push(p) });
  const j = await res.json();
  await Promise.all(waits.splice(0));
  if (j.error || j.result.isError) return { failed: j.error ?? j.result.content };
  return JSON.parse(j.result.content[0].text);
};
const ids = (r) => (r ?? []).map((x) => x.id);

const g = await call("tok-boss", "list_goals");
check("AI の一覧: しまったものは出ず、ほかは出る", !ids(g).some((i) => SHELVE.includes(i)) && ids(g).includes("recent") && ids(g).includes("kept"), g);
check("AI の一覧: しまっていない行に shelved_at を付けない", g.every((r) => !("shelved_at" in r)));
const inc = await call("tok-boss", "list_goals", { include_shelved: true });
check("AI の一覧: 親の行に、しまった子の件数が付く (しまった子が無ければ付けない)", g.find((r) => r.id === "box").shelved_children === SHELVE.length - 1 && !("shelved_children" in g.find((r) => r.id === "co")), g.find((r) => r.id === "box"));
check("AI の一覧: include_shelved で印つきで出る", SHELVE.every((i) => inc.find((r) => r.id === i)?.shelved_at), ids(inc));
check("AI の一覧: 名前で探せば出る", ids(await call("tok-boss", "list_goals", { query: "oursinline" })).join() === "oursInline");
check("AI の一覧: しまったタスク自身を goalId で指せば返る", ids(await call("tok-boss", "list_goals", { goalId: "ours" })).join() === "ours");
check("担当の一覧にも出ない", !ids((await call("tok-boss", "list_my_tasks", { limit: 100 })).items).some((i) => SHELVE.includes(i)));
check("開けば、しまってあると分かる", !!(await call("tok-boss", "get_goal", { id: "ours" })).shelved_note_for_ai);
const sub = await call("tok-boss", "list_subtasks", { goalId: "box" });
check("子の一覧: 印つきで出る (二重に作らないため)", !!sub.find((r) => r.id === "ours")?.shelved_at && !("shelved_at" in sub.find((r) => r.id === "recent")), sub);
const board = await app.listGoals("wa", null, "recent");
check("画面の一覧: 行は届き、しまった印が付く", !!board.find((r) => r.id === "ours")?.shelved_at && board.find((r) => r.id === "recent").shelved_at === null);

const t = await call("tok-boss", "list_today");
check("今日: お客様の仕事で止まっている物が古い順に出る", ids(t.customer_idle).slice(0, 2).join() === "coDeepKid,coTask" && ids(t.customer_idle).includes("clinicKid") && t.customer_idle_count === 5 && ids(t.customer_idle).includes("coNoBall"), t);
check("今日: 見る日が来た物が出る (先の日・しまった物は出ない)", ids(t.look_today).join() === "lookNow", t);
check("今日: 同じ物を2つの欄に出さない", !ids(t.my_open).some((i) => ["coDeepKid", "coTask", "kept", "lookNow"].includes(i)), t);
const k = await call("tok-kid", "list_today");
check("今日: ほかの人の担当は出ない", !k.customer_idle && !k.look_today, k);
await exec("INSERT INTO goal_members (goal_id, member_id, assigned_at) VALUES ('coTask', 'm-kid', ?1), ('kept', 'm-kid', ?1)", ago(20));
const k2 = await call("tok-kid", "list_today");
check("今日: 担当でも、招待の範囲の外は出ない", ids(k2.customer_idle).join() === "coTask" && k2.customer_idle[0].parent_name === "株式会社サンプル", k2);
await task("wbLook", { ws: "wb", parent: "wbBox", state: `ボール: こちら\n次に見る日: ${day(-1)}`, who: null });
const o = await call("tok-other", "list_today");
check("今日: 決まりの無い会社の答えは変わらない (見る日が来ていても)", !o.customer_idle && !o.look_today && ids(o.my_open).join() === "wbTask", o);

// 動いたら戻り、次の見回りでもしまわれない
const back = async (label, id, act) => {
  await exec("UPDATE projects SET shelved_at = ?, touched_at = NULL WHERE id = ?", ago(0.01), id);
  const r = await act();
  const now = !(await shelvedIds()).includes(id);
  await sweepShelved(DB, new Date());
  check(`戻る: ${label}`, now && !(await shelvedIds()).includes(id), r);
};
const fresh = async (id, extra = {}) => { await task(id, extra); return id; };
await back("start_task → 取り消し", await fresh("b1"), async () => { await call("tok-boss", "start_task", { id: "b1" }); return call("tok-boss", "start_task", { id: "b1", started: false }); });
await back("現状の更新", await fresh("b2"), () => call("tok-boss", "update_goal", { id: "b2", current_state: "2026-12-30時点。原稿を docs/a.md に置いた。\nボール: こちら。" }));
await back("期限を付ける", await fresh("b3"), () => call("tok-boss", "update_goal", { id: "b3", deadline: day(9) }));
await back("コメント", await fresh("b4"), () => call("tok-boss", "send_chat", { goalId: "b4", body: "見ます" }));
await back("手順を足す", await fresh("b5"), () => call("tok-boss", "add_steps", { taskId: "b5", steps: ["読む"] }));
await back("今日に入れる", await fresh("b6"), () => call("tok-boss", "set_today", { id: "b6", date: day(0) }));
await back("子を足す", await fresh("b7", { state: "2026-12-01時点。ボール: こちら" }), () => call("tok-boss", "add_subtask", { goalId: "b7", text: "子", closes: "1", deadline: day(9), completion_criteria: CRIT, current_state: "2026-12-30時点。未着手。\nボール: こちら" }));
await back("同じ名前を add_subtasks で足す (足さずに戻す)", await fresh("b8"), async () => { await exec("UPDATE projects SET current_state = '2026-12-01時点。\nボール: こちら' WHERE id = 'box'"); return call("tok-boss", "add_subtasks", { goalId: "box", tasks: [{ text: "b8", closes: "1", deadline: day(9), completion_criteria: CRIT, current_state: "2026-12-30時点。未着手。\nボール: こちら" }] }); });
check("  同じ名前は増えていない", (await all("SELECT id FROM projects WHERE name = 'b8'")).length === 1);
await back("同じ名前を add_subtask で足す (足さずに戻す)", await fresh("b8b"), () => call("tok-boss", "add_subtask", { goalId: "box", text: "b8b", closes: "1", deadline: day(9), completion_criteria: CRIT, current_state: "2026-12-30時点。未着手。\nボール: こちら" }));
check("  同じ名前は増えていない (add_subtask)", (await all("SELECT id FROM projects WHERE name = 'b8b'")).length === 1);
await back("画面の「一覧に戻す」", await fresh("b9"), () => app.unshelve("b9", "wa"));
await back("画面で名前を変える", await fresh("b10"), () => app.updateGoal("b10", { name: "新しい名前" }, "wa"));
await back("画面のコメント", await fresh("b11"), () => app.sendMessage("b11", "見ます", "wa"));
await back("画面の開始", await fresh("b12"), () => app.setProjectStarted("b12", true, "wa", { userId: "boss", name: "山田", via: "app" }));
await back("完了 → 未完了に戻す", await fresh("b13"), async () => { await app.toggleProjectDone("b13", true, "wa"); return app.toggleProjectDone("b13", false, "wa"); });
await back("担当を付ける", await fresh("b14", { who: null }), () => call("tok-boss", "assign_member_to_goal", { goalId: "b14", memberId: "m-boss" }));
check("  振られた人の一覧に出る", ids((await call("tok-boss", "list_my_tasks", { limit: 100 })).items).includes("b14"));
await back("画面で担当を付ける", await fresh("b15", { who: null }), () => app.assignGoalMember("b15", "m-boss"));
await back("別の目標の下へ移す", await fresh("b16"), () => call("tok-boss", "move_goal", { id: "b16", parentId: "keepBox" }));
await back("画面で移す", await fresh("b17"), () => app.moveGoal("b17", "keepBox", null, "wa"));
await back("今日に入れて、翌日", await fresh("b18"), async () => { await call("tok-boss", "set_today", { id: "b18", date: day(0) }); return exec("UPDATE projects SET today_date = ? WHERE id = 'b18'", day(-1)); });
await back("アーカイブから戻す", await fresh("b19"), async () => { await call("tok-boss", "update_goal", { id: "b19", status: "archived" }); return call("tok-boss", "update_goal", { id: "b19", status: "active" }); });
// 条件から外れたら、どの経路でも次の見回りで戻る
const drift = async (label, id, act) => {
  await sweepShelved(DB, new Date());
  const was = (await shelvedIds()).includes(id);
  await act();
  await sweepShelved(DB, new Date());
  check(`見回りで戻る: ${label}`, was && !(await shelvedIds()).includes(id), was);
};
await fresh("dBox", { who: null, moved: 1 }); await fresh("d1", { parent: "dBox" });
await drift("親に先の期限が付いた", "d1", () => exec("UPDATE projects SET deadline = ? WHERE id = 'dBox'", day(30)));
await fresh("d2"); await drift("お客様の目標の下へ移った", "d2", () => exec("UPDATE projects SET parent_goal_id = 'co' WHERE id = 'd2'"));
await fresh("dKeep", { who: null, moved: 1 }); await fresh("d3", { parent: "dKeep" });
await drift("しまわない目標に足した", "d3", () => exec("UPDATE workspaces SET shelve_rule = ? WHERE id = 'wa'", JSON.stringify({ days: 14, keep: ["keepBox", "dKeep"] })));
await task("moveFrom"); await task("moveKid", { parent: "moveFrom", moved: 1 });
await call("tok-boss", "move_goal", { id: "moveKid", parentId: "keepBox" }); await sweepShelved(DB, new Date());
check("子を外へ移した直後の親は、しまわない", !(await shelvedIds()).includes("moveFrom"));
await fresh("same"); await exec("UPDATE projects SET shelved_at = ? WHERE id = 'same'", ago(0.01));
await app.updateGoal("same", { name: "same", deadline: null }, "wa");
check("開いて欄から離れただけ (同じ値) では戻らない", (await shelvedIds()).includes("same"));
await exec("INSERT INTO projects (id, name, parent_goal_id, workspace_id, status) VALUES ('raw', 'raw', 'same', 'wa', 'active')");
await sweepShelved(DB, new Date());
check("別の経路で子が増えても、見回りで戻る", !(await shelvedIds()).includes("same"));

await exec("UPDATE workspaces SET shelve_rule = NULL WHERE id = 'wa'");
await sweepShelved(DB, new Date());
check("決まりを外すと全部戻る", (await shelvedIds()).length === 0, await shelvedIds());
await exec("UPDATE workspaces SET shelve_rule = '{\"days\":0}' WHERE id = 'wa'");
check("壊れた決まりでは何もしない", (await sweepShelved(DB, new Date())) === 0 && (await shelvedIds()).length === 0);

check("見る日: いちばん後の日を読む・無ければ null", nextLookDate("次に見る日: 2026-12-15 (x)。判定日 2027-01-11") === "2027-01-11" && nextLookDate("12/15 に見る") === null && nextLookDate("次に見る日: 2026-13-45") === null);
check("期日の読み方: その日から先だけ", hasDateFrom("2027/2/6 まで", "2027-02-05") && hasDateFrom("2027年2月5日", "2027-02-05") && !hasDateFrom("2027-02-04 まで", "2027-02-05") && !hasDateFrom("件数 12/40", "2026-01-01"));
check("番の読み方: 全角のコロン・なし", isOurTurn("ボール：こちら", []) && isOurTurn("ボール: なし", []) && !isOurTurn("ボール: 黒崎", ["黒崎"]));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `\n${bad} 件 FAIL` : "\n全部 PASS");
process.exit(bad ? 1 : 0);
