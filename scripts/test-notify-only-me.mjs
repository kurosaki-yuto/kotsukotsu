#!/usr/bin/env node
// create_notification の only_me: true が本人だけに届き、付けない時は今まで通りかを、手元の SQLite と本物の mcp-worker で確かめる。
// 外へは通信しない (スマホへ送る口は偽物で、渡した宛先だけを見る)。
// 使い方: node scripts/test-notify-only-me.mjs   結果: FAIL が 1 つでもあれば exit 1。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { openD1, applyMigrations } from "../node-server/d1.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kk-onlyme-")), "mcp.mjs");
await build({ entryPoints: [path.join(ROOT, "mcp-worker/src/index.ts")], bundle: true, platform: "node", format: "esm", outfile, logLevel: "error",
  tsconfig: path.join(ROOT, "tsconfig.json"), banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
const { default: mcp } = await import(pathToFileURL(outfile).href);

const DB = openD1(":memory:");
await applyMigrations(DB, path.join(ROOT, "d1-migrations"), fs, path);
const exec = (sql, ...a) => DB.prepare(sql).bind(...a).run();
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  — ${JSON.stringify(got)}`}`); };

await exec("INSERT INTO workspaces (id, name, timezone, mcp_token) VALUES ('wa', 'wa', 'Asia/Tokyo', 'key-wa')");
for (const [id, role] of [["boss", "admin"], ["boss2", "admin"], ["kid", "member"]]) {
  await exec("INSERT INTO users (id, email, password_hash, salt, name) VALUES (?, ?, 'x', 'x', ?)", id, `${id}@example.test`, id);
  await exec("INSERT INTO workspace_members (workspace_id, user_id, role, mcp_token) VALUES ('wa', ?, ?, ?)", id, role, `tok-${id}`);
  await exec("INSERT INTO members (id, name, role, email, workspace_id) VALUES (?, ?, 'Member', ?, 'wa')", `m-${id}`, id, `${id}@example.test`);
}
await exec("INSERT INTO projects (id, name, workspace_id, status) VALUES ('g', '共有の目標', 'wa', 'active')");
for (const id of ["boss", "kid"]) await exec("INSERT INTO goal_members (goal_id, member_id, can_edit) VALUES ('g', ?, 1)", `m-${id}`);

let pushed = [];
const env = { DB, PUSH_URL: "https://app.test", PUSH_SECRET: "s", APP: { fetch: async (u, init) => { if (String(u).endsWith("/internal/push")) pushed.push(JSON.parse(init.body)); return new Response("{}"); } } };
const call = async (token, name, args) => {
  pushed = [];
  const waits = [];
  const res = await mcp.fetch(new Request("https://mcp.test/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), env, { waitUntil: (p) => waits.push(p), passThroughOnException() {} });
  await Promise.all(waits);
  const { result } = await res.json();
  return { error: !!result?.isError, text: result?.content?.[0]?.text ?? "" };
};
const target = () => pushed.map((p) => [p.goalId, p.emails]);

await call("tok-boss", "create_notification", { title: "秘密A", only_me: true });
check("自分だけ: スマホの宛先は本人1人", target(), [[null, ["boss@example.test"]]]);
await call("tok-boss", "create_notification", { title: "秘密B", goalId: "g", only_me: true });
check("自分だけ+タスク: 担当者が2人でも本人1人", target(), [["g", ["boss@example.test"]]]);
check("画面の記録も本人1人", (await DB.prepare("SELECT DISTINCT r.email FROM notification_recipients r JOIN notifications n ON n.id = r.notification_id WHERE n.title LIKE '秘密%'").all()).results, [{ email: "boss@example.test" }]);
check("ほかの管理者の一覧に、自分だけの通知が出ない", (await call("tok-boss2", "list_notifications", {})).text.includes("秘密A"), false);
check("本人の一覧には出る", (await call("tok-boss", "list_notifications", {})).text.includes("秘密A"), true);
await call("tok-kid", "create_notification", { title: "秘密C", only_me: true });
check("管理者でない人も自分だけに送れる", target(), [[null, ["kid@example.test"]]]);
check("共有の鍵では断る", (await call("key-wa", "create_notification", { title: "x", only_me: true })).error, true);
check("断った時は何も送らない", target(), []);
await call("tok-boss", "create_notification", { title: "全員へ" });
check("付けない時は今まで通り (全体)", target(), [[null, null]]);
check("全体の通知はほかの管理者にも出る", (await call("tok-boss2", "list_notifications", {})).text.includes("全員へ"), true);
await call("tok-boss", "create_notification", { title: "担当へ", goalId: "g" });
check("付けない時は今まで通り (タスクの担当)", target(), [["g", null]]);
console.log(bad ? `\nFAIL ${bad} 件` : "\n全部 PASS");
process.exit(bad ? 1 : 0);
