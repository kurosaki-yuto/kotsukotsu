#!/usr/bin/env node
// 社外のワークスペースごとに、直近28日でこつこつを使った日数を出す (読むだけ)。
// 使った日 = AI から呼んだ日 (mcp_usage_days) か、タスク・コメントを足した/書き換えた/終えた日。
// 型から作られたタスクは、定期実行が人の手なしで作ることがあるので、作られただけでは数えない。
// 社外 = 既定のワークスペース (default) のメンバーが管理者をしていないワークスペース。
//
// 使い方: node scripts/usage-days.mjs [--local]
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** 日本時間で今日を含む28日の最初の日 */
export const firstDay = (now = Date.now()) => new Date(now + 9 * 3600e3 - 27 * 864e5).toISOString().slice(0, 10);

export function usageSql(from, hasUsage) {
  const since = new Date(`${from}T00:00:00+09:00`).toISOString();
  const jst = (col) => `substr(datetime(${col}, '+9 hours'), 1, 10)`;
  return `
  WITH outside AS (
    SELECT w.id, w.name, substr(w.created_at, 1, 10) AS since FROM workspaces w
     WHERE w.id <> 'default' AND NOT EXISTS (
       SELECT 1 FROM workspace_members a JOIN workspace_members d ON d.user_id = a.user_id AND d.workspace_id = 'default'
        WHERE a.workspace_id = w.id AND a.role = 'admin')),
  used(ws, day, wrote) AS (
    ${hasUsage ? `SELECT ws_id, day, writes > 0 FROM mcp_usage_days WHERE day >= '${from}' UNION ALL` : ""}
    SELECT workspace_id, ${jst("created_at")}, 1 FROM projects WHERE created_at >= '${since}' AND template_id IS NULL
    UNION ALL SELECT workspace_id, ${jst("completed_at")}, 1 FROM projects WHERE completed_at >= '${since}'
    UNION ALL SELECT workspace_id, ${jst("state_updated_at")}, 1 FROM projects WHERE state_updated_at >= '${since}' AND state_updated_at <> created_at
    UNION ALL SELECT workspace_id, ${jst("created_at")}, 1 FROM chat_messages WHERE created_at >= '${since}')
  SELECT o.name AS ws, o.since, count(DISTINCT u.day) AS days,
         count(DISTINCT CASE WHEN u.wrote THEN u.day END) AS write_days, max(u.day) AS last
    FROM outside o JOIN used u ON u.ws = o.id GROUP BY o.id ORDER BY days DESC, last DESC`;
}

function main() {
  const where = process.argv.includes("--local") ? "--local" : "--remote";
  const run = (sql) => {
    const out = execFileSync("wrangler", ["d1", "execute", "kotsukotsu-db", where, "--json", "--command", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    return JSON.parse(out)[0].results;
  };
  const from = firstDay();
  const hasUsage = run("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'mcp_usage_days'").length > 0;
  const rows = run(usageSql(from, hasUsage));
  if (!hasUsage) console.log("注意: mcp_usage_days がまだ無いので、AI から読んだだけの日は入っていない");
  console.log(`${from} からの28日`);
  console.table(rows.map((r) => ({ 会社: r.ws, 登録日: r.since, 使った日: r.days, 書いた日: r.write_days, 最後: r.last })));
  console.log(`28日で10日以上使った会社: ${rows.filter((r) => r.days >= 10).length}`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
