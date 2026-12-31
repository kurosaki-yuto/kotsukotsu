#!/usr/bin/env node
// メンバー画面の区分 (app/lib/memberStatus.ts) と読み出し (queries/memberStatus.ts) を、手元の SQLite に
// d1-migrations を当て、本物の関数とルートを呼んで確かめる。
//
// 使い方: node scripts/test-member-status.mjs   結果: FAIL が 1 つでもあれば exit 1。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { openD1, applyMigrations } from "../node-server/d1.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kk-member-status-"));
const stub = path.join(tmp, "stub.js");
fs.writeFileSync(stub, "export const getCloudflareContext = () => { throw new Error('not in Cloudflare'); };\n");
const bundle = async (src, name) => {
  const outfile = path.join(tmp, name);
  await build({ entryPoints: [path.join(ROOT, src)], bundle: true, platform: "node", format: "esm", outfile, logLevel: "error", tsconfig: path.join(ROOT, "tsconfig.json"),
    alias: { "server-only": stub, "@opennextjs/cloudflare": stub }, banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
  return import(pathToFileURL(outfile).href);
};
process.env.KOTSUKOTSU_RUNTIME = "node";
const [{ ballAsk }, statusRoute, workRoute] = await Promise.all([
  bundle("app/lib/ball.ts", "ball.mjs"), bundle("app/api/members/status/route.ts", "r1.mjs"), bundle("app/api/members/[id]/work/route.ts", "r2.mjs"),
]);
const DB = openD1(":memory:");
await applyMigrations(DB, path.join(ROOT, "d1-migrations"), fs, path);
globalThis.__KOTSUKOTSU_ENV = { DB };
const exec = (sql, ...a) => DB.prepare(sql).bind(...a).run();
const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
const day = (n) => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
let bad = 0;
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  — ${JSON.stringify(got)} / 期待 ${JSON.stringify(want)}`}`); };

for (const ws of ["wa", "wb"]) await exec("INSERT INTO workspaces (id, name, timezone) VALUES (?, ?, 'Asia/Tokyo')", ws, ws);
const person = async (id, name, ws = "wa", role = "member") => {
  await exec("INSERT INTO users (id, email, password_hash, salt, name) VALUES (?, ?, 'x', 'x', ?)", id, `${id}@example.test`, name);
  await exec("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)", ws, id, role);
  await exec("INSERT INTO members (id, name, role, email, workspace_id) VALUES (?, ?, 'None', ?, ?)", `m-${id}`, name, `${id}@example.test`, ws);
  await exec("INSERT INTO sessions (token, user_id, expires_at, active_workspace_id) VALUES (?, ?, ?, ?)", `t-${id}`, id, ago(-1), ws);
};
const task = async (id, who, { ws = "wa", parent = null, state = null, moved = 0, deadline = null, status = "active", by = null, shelved = null } = {}) => {
  await exec("INSERT INTO projects (id, name, parent_goal_id, workspace_id, status, deadline, created_at, current_state, completed_at, completed_by, shelved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id, id, parent, ws, status, deadline, ago(moved), state, status === "done" ? ago(moved) : null, by, shelved);
  for (const w of [who].flat().filter(Boolean)) await exec("INSERT INTO goal_members (goal_id, member_id, assigned_at) VALUES (?, ?, ?)", id, `m-${w}`, ago(moved));
};
await person("boss", "山田太郎", "wa", "admin");
for (const id of ["wait", "today", "over", "stuck", "stale", "move", "idle", "box", "both", "ask", "apart", "deep", "share", "only"]) await person(id, `人${id}`);
await person("alien", "他社の人", "wb", "admin");
await exec("INSERT INTO members (id, name, is_ai, workspace_id) VALUES ('m-ai', 'AI', 1, 'wa')");

await task("w-new", "wait", { state: "ボール: 山田 (文面のOK)。", moved: 1 });
await task("w-old", "wait", { state: "ボール: 山田。送るかどうか。", moved: 9 });
await task("w-today", "wait", { deadline: day(0) });
await task("t-over", "today", { deadline: day(-40), moved: 30 });
await task("t-today", "today", { deadline: day(0), moved: 30 });
await task("o-over", "over", { deadline: day(-3), moved: 2 });
await task("o-free", "over");
await task("s-over", "stuck", { deadline: day(-50), moved: 50 });
await task("q-7", "stale", { moved: 7 });
await task("mv-6", "move", { moved: 6 });
await task("mv-far", "move", { deadline: day(5), moved: 8 });
await task("mv-shelved", "move", { shelved: ago(1) });
await task("i-done", "idle", { status: "done", by: "idle@example.test", moved: 3 });
await task("i-other", "idle", { status: "done", by: "boss@example.test", moved: 3 });
await task("i-unknown", "idle", { status: "done", moved: 3 });
await task("b-box", "box", { state: "ボール: 山田さん (質問5点に返事)", moved: 20 });
await task("b-child", null, { parent: "b-box", moved: 20 });
await task("bo-box", "both", { state: "ボール: 山田", moved: 1 });
await task("bo-leaf", "both", { parent: "bo-box", moved: 1 });
await task("ap-box", "apart", { state: "ボール: 山田 (契約のOK)", deadline: day(-5), moved: 1 });
await task("ap-child", null, { parent: "ap-box", moved: 1 });
await task("ap-leaf", "apart", { moved: 0 });
await task("sh-box", ["share", "only"], { state: "ボール: 山田 (全体の判断)" });
await task("sh-child", null, { parent: "sh-box" });
await task("sh-leaf", "share");
await task("d-box", "deep", { moved: 20 });
await task("d-mid", null, { parent: "d-box", moved: 20 });
await task("d-low", null, { parent: "d-mid", moved: 1 });
await task("a-to", "ask", { state: "ボール: こちら (山田に渡す)" });

const call = async (route, method, who, id, body) => {
  const res = await route[method](new Request("http://localhost/x", { method, headers: { cookie: `${COOKIE}=t-${who}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};
const COOKIE = fs.readFileSync(path.join(ROOT, "app/lib/server/auth.ts"), "utf8").match(/SESSION_COOKIE\s*=\s*"([^"]+)"/)[1];

const { status: code, body: st } = await call(statusRoute, "GET", "boss");
check("管理者は読める", code, 200);
const g = (id) => [st[`m-${id}`].group, st[`m-${id}`].tasks.map((t) => t.id)];
check("待たせている仕事が先頭。長く待たせている順", g("wait"), ["waiting", ["w-old", "w-new", "w-today"]]);
check("今日が期限なら、前から過ぎている物より先", g("today"), ["due", ["t-today", "t-over"]]);
check("期限を過ぎていて、最近動きがある", g("over"), ["due", ["o-over", "o-free"]]);
check("期限を過ぎたまま動きが無くても、期限の組に入れる", g("stuck"), ["due", ["s-over"]]);
check("7日動きが無い", g("stale"), ["quiet", ["q-7"]]);
check("6日前に動きがある。しまった仕事は数えない", g("move"), ["moving", ["mv-far", "mv-6"]]);
check("終わった仕事だけの人", g("idle"), ["none", []]);
check("箱だけを渡した人は、箱の待ちが見える", [...g("box"), st["m-box"].tasks[0].waitsFor], ["waiting", ["b-box"], "質問5点に返事"]);
check("関係のない仕事を持っていても、箱の待ちは消えない", g("apart"), ["waiting", ["ap-box", "ap-leaf"]]);
check("何人かで担当している箱の待ちは、その人の待ちにしない", g("share"), ["moving", ["sh-leaf"]]);
check("それしか持っていない人には、その箱を出す", g("only"), ["waiting", ["sh-box"]]);
check("箱の下の下が動けば、箱も動いている", [g("deep")[0], st["m-deep"].movedAgo], ["moving", 1]);
check("一番下の仕事があれば、その上の箱は数えない", g("both"), ["moving", ["bo-leaf"]]);
check("渡す相手として名前が出るだけなら、待ちではない", g("ask"), ["moving", ["a-to"]]);
check("自分・AI・他社の人は出ない", ["m-boss", "m-ai", "m-alien"].filter((k) => k in st), []);
check("過ぎた日数と最後の動き", [st["m-stuck"].tasks[0].dueIn, st["m-stuck"].movedAgo], [-50, 50]);

const K = ["山田太郎", "山田"];
check("頼まれている中身", [
  "山田太郎 (見積の文面の確認。至急)。", "山田。送るかどうかと、基準の書き換え。", "山田さん。", "こちら (山田の判断待ち)",
  "佐藤花子 (照合)、山田 (送信承認と (仮) の確認)。",
  "先方 (原稿の提出)、山田の承認", "先方 (山田さんへ返信)、山田 (見積の承認)", "山田、鈴木 (日程の確認)", "山田 / 先方", "山田の確認待ち", "先方 (山田さん本人)",
].map((b) => ballAsk(b, K)), ["見積の文面の確認。至急", "送るかどうかと、基準の書き換え", "", "山田の判断待ち", "送信承認と (仮) の確認",
  "山田の承認", "見積の承認", "", "", "山田の確認待ち", null]);
await exec("INSERT INTO members (id, name, workspace_id) VALUES ('m-nomail', 'メールなし', 'wa')");
await task("n-done", null, { status: "done" }); await exec("INSERT INTO goal_members (goal_id, member_id) VALUES ('n-done', 'm-nomail')");
check("メールの無い人の、終わった仕事も数える", (await call(workRoute, "GET", "boss", "m-nomail")).body.closedByOthers, 1);

const w = (await call(workRoute, "GET", "boss", "m-idle")).body;
check("本人が終えた仕事だけを、できることの根拠にする", [w.finished.map((t) => t.id), w.finishedTotal, w.closedByOthers], [["i-done"], 1, 2]);
check("目標を書く", (await call(workRoute, "PATCH", "boss", "m-idle", { own_goal: " 月20万円 " })).status, 200);
check("片方だけ書いても、もう片方は残る", [(await call(workRoute, "PATCH", "boss", "m-idle", { available_time: "週10時間" })).status, (await call(workRoute, "GET", "boss", "m-idle")).body.profile], [200, { own_goal: "月20万円", available_time: "週10時間" }]);
check("空にすると消える", [(await call(workRoute, "PATCH", "boss", "m-idle", { own_goal: "" })).status, (await call(workRoute, "GET", "boss", "m-idle")).body.profile.own_goal], [200, null]);
check("長すぎる・文字でない・空の依頼は断る", await Promise.all([{ own_goal: "あ".repeat(501) }, { own_goal: 1 }, {}].map(async (b) => (await call(workRoute, "PATCH", "boss", "m-idle", b)).status)), [400, 400, 400]);
await exec("DELETE FROM members WHERE id = 'm-nomail'"); await call(workRoute, "PATCH", "boss", "m-idle", { available_time: "週10時間" });
await exec("DELETE FROM members WHERE id = 'm-idle'");
check("会社から外すと、目標と使える時間も消える", (await DB.prepare("SELECT COUNT(*) AS c FROM member_profiles").bind().first()).c, 0);
check("管理者でない人は、読むのも書くのも断る", [(await call(statusRoute, "GET", "move")).status, (await call(workRoute, "GET", "move", "m-move")).status, (await call(workRoute, "PATCH", "move", "m-move", { own_goal: "x" })).status], [403, 403, 403]);
check("他社の管理者は、この会社の人を読めず書けない", [(await call(workRoute, "GET", "alien", "m-move")).status, (await call(workRoute, "PATCH", "alien", "m-move", { own_goal: "x" })).status, Object.keys((await call(statusRoute, "GET", "alien")).body)], [404, 404, []]);
check("ログインしていなければ断る", (await call(statusRoute, "GET", "nobody")).status, 401);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `\nFAIL ${bad}件` : "\n全部 PASS");
process.exit(bad ? 1 : 0);
