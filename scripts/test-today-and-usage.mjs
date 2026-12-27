#!/usr/bin/env node
// (1) list_today が、今日に入れた物が無くても前の日の残りと本人の担当を返すこと
// (2) AI から使った日が、読み書きの回数だけで mcp_usage_days に残り、退会で消えること
// (3) 会社ごとの利用日数の集計 (scripts/usage-days.mjs)
// を、手元の SQLite に d1-migrations を当て、MCP の入口 (fetch) から呼んで確かめる。
//
// 使い方: node scripts/test-today-and-usage.mjs   結果: FAIL が 1 つでもあれば exit 1。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { openD1, applyMigrations } from "../node-server/d1.mjs";
import { firstDay, usageSql } from "./usage-days.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kk-today-"));
const stub = path.join(tmp, "stub.js");
fs.writeFileSync(stub, "export const getCloudflareContext = () => { throw new Error('not in Cloudflare'); };\n");
const bundle = async (src, name) => {
  const outfile = path.join(tmp, name);
  await build({ entryPoints: [path.join(ROOT, src)], bundle: true, platform: "node", format: "esm", outfile, logLevel: "error", tsconfig: path.join(ROOT, "tsconfig.json"),
    alias: { "server-only": stub, "@opennextjs/cloudflare": stub }, banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
  return import(pathToFileURL(outfile).href);
};
process.env.KOTSUKOTSU_RUNTIME = "node";
const [{ default: mcp }, { recordUsage }, { deleteAccount }] = await Promise.all([bundle("mcp-worker/src/index.ts", "mcp.mjs"), bundle("mcp-worker/src/usage.ts", "usage.mjs"), bundle("app/lib/server/account.ts", "account.mjs")]);

const DB = openD1(":memory:");
await applyMigrations(DB, path.join(ROOT, "d1-migrations"), fs, path);
globalThis.__KOTSUKOTSU_ENV = { DB };
const exec = (sql, ...a) => DB.prepare(sql).bind(...a).run();
const all = async (sql, ...a) => (await DB.prepare(sql).bind(...a).all()).results;
const day = (n) => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10);

for (const [ws, tz] of [["wa", "Asia/Tokyo"], ["wb", "Asia/Tokyo"], ["wc", "Asia/Tokyo"]]) await exec("INSERT INTO workspaces (id, name, timezone, mcp_token) VALUES (?, ?, ?, ?)", ws, ws, tz, `key-${ws}`);
const person = async (id, ws, role, scope = null) => {
  await exec("INSERT INTO users (id, email, password_hash, salt, name) VALUES (?, ?, 'x', 'x', ?)", id, `${id}@example.test`, id);
  await exec("INSERT INTO workspace_members (workspace_id, user_id, role, scope_goal_id, mcp_token) VALUES (?, ?, ?, ?, ?)", ws, id, role, scope, `tok-${id}`);
  await exec("INSERT INTO members (id, name, role, email, workspace_id) VALUES (?, ?, 'Member', ?, ?)", `m-${id}`, id, `${id}@example.test`, ws);
};
const task = async (id, ws, { parent = null, today = null, deadline = null, status = "active", who = null, created = "2026-12-01T00:00:00Z" } = {}) => {
  await exec("INSERT INTO projects (id, name, parent_goal_id, workspace_id, status, today_date, deadline, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", id, id, parent, ws, status, today, deadline, created);
  if (who) await exec("INSERT INTO goal_members (goal_id, member_id) VALUES (?, ?)", id, `m-${who}`);
};
await task("box", "wa");
await task("inside", "wa", { parent: "box" });
await person("boss", "wa", "admin");
await person("kid", "wa", "member", "inside");
await person("other", "wb", "admin");
await person("empty", "wc", "admin");
await task("late", "wa", { parent: "box", deadline: day(-2), who: "boss" });
await task("soon", "wa", { parent: "box", deadline: day(2), who: "boss" });
await task("left", "wa", { parent: "box", today: day(-1), who: "boss" });
await task("leftDone", "wa", { parent: "box", today: day(-1), status: "done", who: "boss" });
for (let i = 0; i < 6; i++) await task(`more${i}`, "wa", { parent: "box", who: "boss" });
await task("kidTask", "wa", { parent: "inside", today: day(-3), who: "kid" });
await task("kidOutside", "wa", { parent: "box", deadline: day(-4), who: "kid" }); // 担当だが、招待の範囲 (inside) の外
await task("nobody", "wa", { parent: "box", today: day(-4) });
await task("otherLate", "wb", { deadline: day(-5), today: day(-1), who: "other" });

const waits = [];
const env = { DB };
const call = async (token, name, args = {}) => {
  const res = await mcp.fetch(new Request("https://mcp.test/mcp", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), env, { waitUntil: (p) => waits.push(p) });
  const j = await res.json();
  await Promise.all(waits.splice(0));
  if (j.error || j.result.isError) return { failed: true };
  return JSON.parse(j.result.content[0].text);
};
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  — " + JSON.stringify(got)}`); };
const ids = (r) => (r ?? []).map((x) => x.id).join();

const a = await call("tok-boss", "list_today");
check("今日が空: 期限切れ→期限が近い順で担当を5件まで返す", ids(a.my_open).startsWith("late,soon,") && a.my_open.length === 5, a);
check("前の日の残り: 本人の担当と担当なしの未完了だけ (同僚の分は出さない)", ids(a.carried_over) === "left,nobody" && !ids(a.my_open).includes("left"), a);
check("今日が空: items は空のまま、次の一手が付く", a.items.length === 0 && !!a.next_action, a);
const k = await call("tok-kid", "list_today");
check("続きの有無: 6件以上あれば my_open_has_more", a.my_open_has_more === true && a.carried_over_has_more === false, a);
check("担当範囲の外: 担当でも範囲の外のタスクは出ない", ids(k.carried_over) === "kidTask" && k.my_open.length === 0, k);
const o = await call("tok-other", "list_today");
check("他のワークスペースのタスクは出ない", ids(o.carried_over) === "otherLate" && o.my_open.length === 0, o);
const w = await call("key-wa", "list_today");
check("ワークスペースのキー: 前の日の残りだけを返し、落ちない", w.my_open?.length === 0 && w.carried_over.length === 3 && !w.next_action, w);
const e = await call("tok-empty", "list_today");
check("何も無い人には次の一手を付けない", e.items.length === 0 && !e.next_action, e);
const past = await call("tok-boss", "list_today", { date: day(-1) });
check("過去の日を指定したときは今までと同じ形", Object.keys(past).join() === "date,items" && past.items.length === 2, past);
await call("tok-boss", "set_today", { id: "soon", date: day(0) });
const b = await call("tok-boss", "list_today");
check("今日に入れたら items に出て、次の一手は消える", ids(b.items) === "soon" && !b.next_action && !ids(b.my_open).includes("soon"), b);

const usage = async (ws, who) => (await all("SELECT day, reads, writes FROM mcp_usage_days WHERE ws_id = ? AND actor_key = ?", ws, who));
const u = await usage("wa", "boss");
check("回数: 読み3・書き1が今日の1行に入る", u.length === 1 && u[0].day === day(0) && u[0].reads === 3 && u[0].writes === 1, u);
await call("tok-boss", "get_goal", { id: "otherLate" });
await call("tok-boss", "get_goal", {});
await call("tok-boss", "no_such_tool", {});
check("失敗した呼び出しは数えない", (await usage("wa", "boss"))[0].reads === 3, await usage("wa", "boss"));
check("ワークスペースのキーは ws-key で数える", (await usage("wa", "ws-key"))[0]?.reads === 1);
const cols = (await all("PRAGMA table_info(mcp_usage_days)")).map((c) => c.name).join();
check("残すのは日・人・回数だけ", cols === "ws_id,day,actor_key,reads,writes", cols);
const RealDate = Date;
const at = async (iso) => {
  globalThis.Date = class extends RealDate { constructor(...x) { super(...(x.length ? x : [iso])); } static now() { return new RealDate(iso).getTime(); } };
  try { await recordUsage(env, { wsId: "wb", scopeRoots: null, actor: { userId: "clock" } }, "get_goal"); } finally { globalThis.Date = RealDate; }
};
await at("2026-12-27T14:59:59Z");
await at("2026-12-27T15:00:00Z");
check("日付は日本時間の0時で変わる", (await usage("wb", "clock")).map((r) => r.day).sort().join() === "2026-12-27,2026-12-28", await usage("wb", "clock"));

// 旧アウトライナーの済みの行だけが今日にあるとき
await exec("INSERT INTO nodes (id, project_id, text, today_date, completed_at, workspace_id) VALUES ('n1', 'otherLate', '済み', ?, ?, 'wb')", day(0), new Date().toISOString());
const n = await call("tok-other", "list_today");
check("今日の物が済みだけなら、次の一手が付く", n.items.length === 1 && !!n.next_action, n);

// 集計: 会社 wd は AI で2日読み、1日書いた。定期の型が作っただけの we は出ない。社内の人が管理する wf も出ない
for (const ws of ["default", "wd", "we", "wf"]) await exec("INSERT OR IGNORE INTO workspaces (id, name) VALUES (?, ?)", ws, ws);
await person("staff", "default", "member");
await exec("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ('wf', 'staff', 'admin')");
for (const [ws, d, w] of [["wd", day(-1), 0], ["wd", day(-2), 3], ["wd", day(-40), 1], ["wf", day(-1), 1]]) await exec("INSERT INTO mcp_usage_days VALUES (?, ?, 'p', 1, ?)", ws, d, w);
await task("auto", "we", { created: new Date().toISOString() });
await exec("UPDATE projects SET template_id = 't', state_updated_at = created_at WHERE id = 'auto'");
const report = await all(usageSql(firstDay(), true));
const wd = report.find((r) => r.ws === "wd");
check("集計: 28日の中の読んだ日・書いた日を数える", wd?.days === 2 && wd.write_days === 1, report);
check("集計: 型が作っただけの会社と社内の会社は出ない", !report.some((r) => ["we", "wf", "default"].includes(r.ws)), report);

// 退会: 先に外されていたワークスペースの分も含めて本人の行が消える
await exec("INSERT INTO mcp_usage_days VALUES ('wb', ?, 'kid', 1, 0)", day(-1));
await exec("DELETE FROM workspace_members WHERE user_id = 'kid' AND workspace_id = 'wb'");
const gone = await deleteAccount("kid", "kid@example.test");
check("退会で本人の利用の記録が全部消え、ほかの人の分は残る",
  gone.ok && (await all("SELECT 1 FROM mcp_usage_days WHERE actor_key = 'kid'")).length === 0 && (await usage("wa", "boss")).length === 1, gone);

process.exit(bad ? 1 : 0);
