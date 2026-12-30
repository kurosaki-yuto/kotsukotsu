// ツールの表示 (MCP の annotations)。Claude のコネクタ一覧・ChatGPT のアプリ審査で、
// 全ツールに title と「読むだけ / 書き換える / 消す」の印が要る。
// readOnlyHint: データを変えない。destructiveHint: 既にあるものを消す・上書きする (足すだけなら false)。
// openWorldHint: こつこつの外 (メンバーの端末への通知・GitHub など) に届く。
// 顧客台帳 (kotsukotsu-crm)・こつこつノート (kotsukotsu-note) のツールも同じ接続に並ぶので、ここで一緒に持つ。

export interface ToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
}

type Kind = "read" | "add" | "change" | "delete";

// [表示名, 種類, 外に届くか]
const TABLE: Record<string, [string, Kind, boolean?]> = {
  // こつこつ本体: 読むだけ
  list_goals: ["ゴールの一覧を見る", "read"],
  get_goal: ["ゴールを開く", "read"],
  list_subtasks: ["タスクの一覧を見る", "read"],
  list_today: ["今日の予定を見る", "read"],
  list_my_tasks: ["自分のタスクを見る", "read"],
  list_my_turn: ["自分の番のタスクを見る", "read"],
  status_report: ["人の判断が要るタスクをまとめて見る", "read"],
  list_comments: ["コメントを読む", "read"],
  list_resources: ["資料の一覧を見る", "read"],
  list_members: ["メンバーの一覧を見る", "read"],
  list_notifications: ["通知を見る", "read"],
  list_workspaces: ["ワークスペースの一覧を見る", "read"],
  list_templates: ["型の一覧を見る", "read"],
  get_template: ["型を開く", "read"],
  get_template_markdown: ["型を文章で読む", "read"],
  get_file: ["上げたファイルを読む", "read"],
  read_guide: ["こつこつの決まりを読む", "read"],
  // こつこつ本体: 足す・進める (既にあるものは消さない)
  create_goal: ["ゴールを作る", "add"],
  add_subtask: ["タスクを足す", "add"],
  add_subtasks: ["効くタスクをまとめて足す", "add", true],
  add_steps: ["作業の手順を足す", "add"],
  check_step: ["手順を済みにする", "add"],
  start_task: ["タスクを進行中にする", "add"],
  complete_subtask: ["タスクを完了にする", "add", true],
  set_today: ["今日の予定に入れる", "add"],
  send_chat: ["コメントを書く", "add", true],
  create_notification: ["通知を出す", "add", true],
  assign_member_to_goal: ["担当を付ける", "add", true],
  create_invite: ["招待リンクを作る", "add"],
  upload_file: ["ファイルを付ける", "add", true],
  record_playbook: ["やり方を前例として残す", "add"],
  create_template: ["型を作る", "add"],
  upload_template_file: ["型に資料を足す", "add"],
  propose_template_change: ["型に注意点を足す", "add"],
  link_playbook_to_template: ["前例を型に結ぶ", "add"],
  apply_template: ["型をメンバーに振る", "add", true],
  record_template_export: ["型の写しを置き直す", "add", true],
  // こつこつ本体: 書き換える・外す
  update_goal: ["ゴールを書き換える", "change"],
  move_goal: ["ゴールを移す", "change"],
  edit_chat: ["コメントを直す", "change"],
  update_template: ["型を書き換える", "change"],
  revert_template_change: ["型の変更を取り消す", "change"],
  set_member_role: ["メンバーの役割を変える", "change"],
  unassign_member_from_goal: ["担当を外す", "change"],
  archive_template: ["型を一覧から外す", "change"],
  delete_chat: ["コメントを消す", "delete"],

  // 顧客台帳: 読むだけ
  customer_context: ["会社のこれまでを見る", "read"],
  list_companies: ["会社の一覧を見る", "read"],
  list_channels: ["集客の入口を見る", "read"],
  list_inquiries: ["問い合わせを見る", "read"],
  list_appointments: ["商談を見る", "read"],
  list_contracts: ["契約を見る", "read"],
  list_expiring: ["期限が近い契約を見る", "read"],
  list_funnels: ["動線を見る", "read"],
  list_dashboards: ["ダッシュボードの一覧を見る", "read"],
  list_analyses: ["置いた分析を見る", "read"],
  marketing_status: ["集客の数字を見る", "read"],
  sales_status: ["営業の数字を見る", "read"],
  contract_status: ["契約の状況を見る", "read"],
  source_report: ["流入元ごとの売上を見る", "read"],
  funnel: ["広告ごとの効き目を見る", "read"],
  funnel_gap: ["目標との差を見る", "read"],
  analyze: ["台帳を集計する", "read"],
  // 顧客台帳: 足す
  add_note: ["会社のメモを残す", "add"],
  log_activity: ["営業の活動を記録する", "add"],
  log_appointment: ["商談を記録する", "add"],
  log_contract_event: ["契約の出来事を記録する", "add"],
  log_inquiry: ["問い合わせを記録する", "add"],
  log_post: ["投稿・広告を記録する", "add"],
  register_contract: ["契約を登録する", "add"],
  link_inquiry_to_deal: ["問い合わせと商談を結ぶ", "add"],
  acknowledge_alert: ["知らせを確認済みにする", "add"],
  raise_todos: ["足りない分をタスクにする", "add"],
  // 顧客台帳: 書き換える (同じ相手なら上書き)
  log_metrics: ["日ごとの数字を記録する", "change"],
  update_appointment: ["商談の結果を書き換える", "change"],
  upsert_company: ["会社を登録・書き換える", "change"],
  upsert_contact: ["担当者を登録・書き換える", "change"],
  upsert_channel: ["集客の入口を登録・書き換える", "change"],
  upsert_offering: ["商材を登録・書き換える", "change"],
  design_funnel: ["動線を作る・書き換える", "change"],
  set_target: ["目標の数字を決める", "change"],
  save_dashboard: ["ダッシュボードを作る・書き換える", "change"],
  save_analysis: ["分析を置く・書き換える", "change"],
  // 顧客台帳: 消す・まとめる
  merge_companies: ["同じ会社を1つにまとめる", "delete"],
  delete_activity: ["営業の活動を消す", "delete"],
  delete_dashboard: ["ダッシュボードを消す", "delete"],
  delete_analysis: ["分析を外す", "delete"],
  delete_appointment: ["商談を消す", "delete"],
  delete_funnel: ["動線を消す", "delete"],
  delete_inquiry: ["問い合わせを消す", "delete"],

  // こつこつノート (会議の記録): 読むだけ
  list_meetings: ["会議の記録の一覧を見る", "read"],
  search_meetings: ["会議の発言を探す", "read"],
  get_meeting: ["会議の記録を開く", "read"],
};

/** 表に無いツールは名前から決める (顧客台帳に新しいツールが足されたとき用)。決めかねる分は「書き換える」に倒す。 */
function guess(name: string): [string, Kind, boolean?] {
  if (/^(list|get)_/.test(name) || /_(status|report|context)$/.test(name)) return [name, "read"];
  if (/^(delete|remove|merge)_/.test(name)) return [name, "delete"];
  if (/^(log|add|create|register|record)_/.test(name)) return [name, "add"];
  return [name, "change"];
}

export function annotationsFor(name: string): ToolAnnotations {
  const [title, kind, openWorld] = TABLE[name] ?? guess(name);
  return {
    title,
    readOnlyHint: kind === "read",
    destructiveHint: kind === "change" || kind === "delete",
    ...(kind === "read" ? { idempotentHint: true } : {}),
    openWorldHint: openWorld === true,
  };
}

/** 表にあるツール名 (テストで全ツールが表に載っているかを見る) */
export const ANNOTATED_TOOLS = new Set(Object.keys(TABLE));
