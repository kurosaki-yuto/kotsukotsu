// プロトコル情報・運用ルール (instructions) とその配信管理。

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

import { Env } from "./env";
import { McpAuth } from "./lib";
export const PROTOCOL_VERSION = "2025-03-26";
// icons / websiteUrl は MCP 2025-11-25 の Implementation フィールド。コネクタ一覧の
// アイコンにアプリのファビコンを出してもらうため。
export const SERVER_INFO = {
  name: "kotsukotsu-mcp",
  title: "こつこつ",
  version: "1.0.0",
  websiteUrl: "https://your-app-name.YOUR_SUBDOMAIN.workers.dev",
  icons: [
    { src: "https://your-app-name.YOUR_SUBDOMAIN.workers.dev/icon-512.png", mimeType: "image/png", sizes: ["512x512"] },
    { src: "https://your-app-name.YOUR_SUBDOMAIN.workers.dev/icon-192.png", mimeType: "image/png", sizes: ["192x192"] },
    { src: "https://your-app-name.YOUR_SUBDOMAIN.workers.dev/icon.svg", mimeType: "image/svg+xml", sizes: ["any"] },
  ],
} as const;

// 完了の基準と現状の欄の説明。ツールの説明には「その欄に何が入るか・どの形なら保存されるか」の
// 事実だけを書く (Claude・ChatGPT のコネクタ審査で、ツールの説明にモデルへの指示を書かない決まりがあるため)。
// 書き方の決まり (何を読んでから書くか・何を書かないか) は下の INSTRUCTIONS に置く。
export const COMPLETION_CRITERIA_DOC = [
  "完了の基準。「何が満たされたら完了か」を書く欄。",
  "形式: リード文 → 空行 → 「□ 」で始まる項目を1行1個。",
  "空のもの、どの行にも数値・期日・成果物名 (ファイル名/URL/画面名/テーブル名) が無いもの、「検討する」「対応する」などで終わるだけのものは保存されず、理由が返る。",
  "例) この状態になったら完了。",
  "",
  "□ サービスLPを本番URLで公開し、スマホ実機でフォーム送信まで確認",
  "□ 2026-09-30 までに問い合わせ3件",
  "□ 成果物: lp/index.html と GA4 の cv イベント設定",
].join("\n");

export const CURRENT_STATE_DOC = [
  "現状。(1) 何日時点か (2) 済んだこと — 確認した事実・数字 (3) ボール — こちら / 先方 / なし (4) 残り・詰まり — 何待ちか、いつ誰に投げたか を書く欄。",
  "形式: 1文=1行、話題の切れ目に空行。",
  "空のもの、「進めている」「対応中」「順調」だけのもの、何日時点かの日付か「ボール」の行が無いものは保存されず、理由が返る。",
  "例)",
  "",
  "2026-09-12時点。ヒーローと料金表は実装しVercelにデプロイ済み、表示確認まで完了。",
  "",
  "ボール: 先方。",
  "残り: 画像3点の発注、フォームの送信先結線。",
  "詰まり: 先方のロゴデータ待ち (9/10にメール、返信なし)。",
].join("\n");

// 接続のたびに渡す説明。Claude Code は先頭の約4,000字しか読まないので、権限の文と合わせて 3,500字までにする
// (scripts/test-goal-tasks.mjs が長さを見る)。全文は tools/guide.ts にあり、read_guide で読む。
export const INSTRUCTIONS = `「こつこつ」は、会社の仕事を 目標 → 完了の基準 → 現状 → タスク で持つ場所です。仕事の状態はここを正とし、確認も記録もここで済ませます。

## 目標を進める (「届かせて」「進めて」「タスク出して」と言われたら)
止まらずに、この順で最後までやります。この流れに要る決まりは下に全部あるので、read_guide も型の一覧も先に読みません。タスクを先に出し、書類はその後です。本人は、画面にタスクが並ぶのを待っています。
1. list_goals を1回呼ぶ。未完了の仕事が、完了の基準と現状つきで返る。仕事が多い会社では名前だけになるので、進めたい目標の id を goalId に渡して、その下だけを取り直す。comments と files が 0 の仕事は、もう読む物が無いので開かない。終わった仕事も見ない
2. 足りない数字を出す。目標 − 今。次に、いま待っている物が全部うまくいっても届くかを計算する。届かなければ、残りを埋められる所を探す。そこが一番効く
3. 読んだらすぐ add_subtasks を1回呼び、効く順に最大5本を目標の下 (施策で分けてあれば、その施策の下) に入れる。担当と期限を付ける。add_subtasks が道具に無ければ add_subtask で1本ずつ。同じタスクが既にあれば足さずに、それを進める
4. AI でできる物は、その場で成果物まで作り、complete_subtask で閉じる。人がやる物は、送るだけ・押すだけの所まで作る
5. 最後に、足りない数字・一番効く1本・人がやることを短く伝える

足すのは、目標の数字が動くもの、先方が待っているもの、売上・契約・納品に直結するもの、本番の不具合、法定の期限があるものだけ。改善・調査・検討・「いつかやる」は足しません。
止まって聞くのは、お金・契約・外への送信・消すこと・人にしか決められない判断だけです。上の目標につながらない仕事は、始める前に本人に言います。

## 聞かれたことに答える
- 仕事の中身: list_goals を1回。名前や言葉で探すときは query。足りない時だけ get_goal で1件を開く
- 「どうなってる」「俺の番は」: status_report。何のタスクか・今どうか・何を決めてほしいかを1件1〜3行で
- 「今日なにする」: list_today と list_my_tasks。customer_idle (止まっているお客様の仕事) と look_today (見る日が来た物) があれば先に出す

## 前からあるタスクを進める
- get_goal で完了の基準と現状を読む。comments が 1 件以上なら list_comments も読む (人からの方針の変更はそこに来る)
- 始めるとき start_task。手順は add_steps で2〜5個、終わるたびに check_step。手順を子タスクにしない
- 終えたら complete_subtask。結果 (何をして何が確認できたか) と、書き直した親の現状を渡す

## 書き方
- 完了の基準: 他人が○×を付けられる形で書く。数値・期日・成果物名のどれかを入れる。
- 期限: タスクを作るとき必ず deadline に入れる。約束した日、無ければ目標の期限から逆算した日
- 現状: 何日時点か・済んだこと・ボール (次に動く人)・残り。状態が変わったら update_goal で書き直す。書く前に、つながっている連絡ツール (メール・チャット) の直近のやり取りを読み、見られなければ「LINE未確認」のように書く
- 既にある基準・現状を update_goal で書き換えると、変更前と変更後が返る。本人に見せて「はい」をもらってから confirmed: true で保存する
- コメント (send_chat) は本人の名義で出る。本人が書いて自然な内容だけにする
- 分からないことは推測で埋めない。1タスク = 1アクション

## 細かい決まり
型で仕事を振る・型を作る直す・前例を残す・招待する・資料を置く・階層を直すときだけ、その前に read_guide で要る章を1つ読みます。返り値に kata (この仕事の型) が付いたら、注意点を守ります。`;

/** initialize と指示再配信の両方で使う、権限付きの完全な指示文。 */
export function buildInstructions(auth: McpAuth): string {
  let instructions = INSTRUCTIONS;
  if (auth.actor) {
    instructions += `\n\n## このセッションの権限\nあなたは「${auth.actor.name}」のAIとして接続しています (役割: ${auth.actor.role})。`;
    instructions += `\n本人が複数のワークスペースに所属しているときは、この1本の接続で全部を扱えます。list_workspaces で一覧を見て、既定以外のワークスペースを触るツール呼び出しには workspace (id か名前) を毎回渡してください。省略すると既定のワークスペースになります。どのワークスペースの話か分からないときは推測せず本人に聞いてください。`;
    if (auth.scopeRoots && auth.scopeRoots.length === 0) {
      instructions += `\nまだ担当のゴールがありません。管理者にゴールへアサインしてもらうまで、ゴールやタスクは見えません。`;
    } else if (auth.scopeRoots) {
      instructions += `\nアクセスはアサインされたゴール (id: ${auth.scopeRoots.slice(0, 20).join(", ")}${auth.scopeRoots.length > 20 ? ` ほか${auth.scopeRoots.length - 20}件` : ""}) とその配下の部分木に限定されています。範囲外のゴールは見えず、作成・移動も範囲内のみ可能です。メンバー管理・招待は使えません。この範囲の中で、上の「目標を進める」を最後まで回してください。`;
    }
  }
  return instructions;
}

// Instructions reach clients only at initialize, so a claude.ai conversation
// that outlives an edit to INSTRUCTIONS would keep running on stale rules until
// the user manually reconnects the connector. We edit these rules often, so
// re-delivery has to be automatic.
//
// It used to be keyed on an in-memory Set ("deliver once per worker isolate").
// That was wrong: isolates are recycled constantly, not only on deploy, so the
// Set reset all the time and the block ended up appended to nearly every tool
// result — pure noise in the caller's context.
//
// Now it is keyed on a content hash of the instructions, persisted in D1. Each
// (workspace, actor) gets the block exactly once per version of the text: edit
// the rules, and every live connection picks them up on its next tool call;
// leave them alone, and nothing is ever appended.
export const instructionsVersion = (text: string): string => {
  // FNV-1a — we only need "did the text change", not cryptographic strength.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
};

export const instructionsActorKey = (auth: McpAuth) => auth.actor?.userId ?? "ws-key";

/** Created lazily so a deploy needs no separate migration step. */
export let deliveryTableReady = false;
export async function ensureDeliveryTable(env: Env): Promise<void> {
  if (deliveryTableReady) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS mcp_instruction_delivery (
       ws_id TEXT NOT NULL,
       actor_key TEXT NOT NULL,
       version TEXT NOT NULL,
       delivered_at TEXT NOT NULL,
       PRIMARY KEY (ws_id, actor_key)
     )`,
  ).run();
  // どの AI アプリから繋いだか (initialize の clientInfo.name)。設定画面の「連携完了しました（Cursor）」に使う
  // (2026-12-11)。列を足すだけ。既にあれば duplicate column で落ちるので握る
  await env.DB.prepare("ALTER TABLE mcp_instruction_delivery ADD COLUMN client TEXT").run().catch(() => undefined);
  deliveryTableReady = true;
}

export async function markInstructionsDelivered(env: Env, auth: McpAuth, version: string, client?: string): Promise<void> {
  await ensureDeliveryTable(env);
  await env.DB.prepare(
    `INSERT INTO mcp_instruction_delivery (ws_id, actor_key, version, delivered_at, client)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (ws_id, actor_key) DO UPDATE SET version = ?3, delivered_at = ?4, client = COALESCE(?5, client)`,
  ).bind(auth.wsId, instructionsActorKey(auth), version, new Date().toISOString(), client ? client.slice(0, 80) : null).run();
}

/** True when this caller has not yet seen the current text. */
export async function instructionsAreStale(env: Env, auth: McpAuth, version: string): Promise<boolean> {
  await ensureDeliveryTable(env);
  const row = await env.DB.prepare(
    "SELECT version FROM mcp_instruction_delivery WHERE ws_id = ? AND actor_key = ?",
  ).bind(auth.wsId, instructionsActorKey(auth)).first<{ version: string }>();
  return row?.version !== version;
}
