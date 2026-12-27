// AI からこつこつを使った日を、ワークスペース・人・日ごとの回数だけで残す。
// 書き込みは projects などに残るが、読んだだけの日はどこにも残らず (Workers のログは7日で消える)、
// 使い続けられているかを測れなかった。タスクの名前や本文、呼んだツールの名前は残さない。
import { annotationsFor } from "./annotations";
import type { Env } from "./env";
import type { McpAuth } from "./lib";
import { workspaceToday } from "./today";

let tableReady = false;
async function ensureTable(env: Env): Promise<void> {
  if (tableReady) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS mcp_usage_days (
       ws_id TEXT NOT NULL,
       day TEXT NOT NULL,
       actor_key TEXT NOT NULL,
       reads INTEGER NOT NULL DEFAULT 0,
       writes INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY (ws_id, day, actor_key)
     )`,
  ).run();
  tableReady = true;
}

/** 成功したツールの呼び出し1回を数える。auth は実際に触ったワークスペースのもの。 */
export async function recordUsage(env: Env, auth: McpAuth, tool: string): Promise<void> {
  await ensureTable(env);
  const { date } = await workspaceToday(env.DB, auth.wsId);
  const read = annotationsFor(tool).readOnlyHint ? 1 : 0;
  await env.DB.prepare(
    `INSERT INTO mcp_usage_days (ws_id, day, actor_key, reads, writes) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (ws_id, day, actor_key) DO UPDATE SET reads = reads + ?4, writes = writes + ?5`,
  ).bind(auth.wsId, date, auth.actor?.userId ?? "ws-key", read, 1 - read).run();
}
