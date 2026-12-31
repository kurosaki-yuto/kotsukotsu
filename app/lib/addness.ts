"use client";

import { HOME_BOOT_PATH } from "./homeBoot";
import { expireBoard, expireBoardIfDone } from "./boardCache";
import type { MemberProfile, MemberStatus, MemberWork } from "./memberStatus";
import {
  type Goal,
  type DbNode,
  type Member,
  type AppNotification,
  type ChatMessage,
  type Resource,
  type OrgSettings,
  type Template,
  type TemplateSummary,
  type TemplateRevision,
} from "./db";

// ---------- fetch helper ----------
// Almost every caller degrades a failed request to an empty list (`.catch(() => [])`)
// so the page still renders. That is how a broken query has repeatedly looked
// identical to "you have nothing" — assignee avatars all vanishing, notifications
// going missing. The request layer now announces every failure, and AppShell turns
// that into a visible banner, so an empty screen is never silently a broken one.
export const FETCH_ERROR_EVENT = "kotsukotsu:fetch-error";
export const FETCH_OK_EVENT = "kotsukotsu:fetch-ok";
function announce(event: string, detail?: unknown) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(event, { detail }));
}
// 返り値は呼び手が型を付ける (各関数の as ...)。ここで any を使う
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api(path: string, init?: RequestInit, started?: Promise<Response>): Promise<any> {
  let r: Response;
  try {
    r = await (started ?? fetch(path, {
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      ...init,
    }));
  } catch (e) {
    // offline / DNS / aborted — still a failure the viewer must see
    announce(FETCH_ERROR_EVENT, { path, message: e instanceof Error ? e.message : "network error" });
    throw e;
  }
  if (!r.ok) {
    const message = ((await r.json().catch(() => ({}))) as { error?: string }).error || r.statusText;
    // 401 is a normal signed-out state, not a malfunction — the login redirect handles it.
    // 404 は「無い・見える範囲の外」(担当より上の目標を URL で開いた等)。画面が「見つかりません」を
    // 出すので、読み込み失敗の赤帯は出さない (2026-12-05 黒崎「直して」)
    if (r.status !== 401 && r.status !== 404) announce(FETCH_ERROR_EVENT, { path, status: r.status, message });
    throw Object.assign(new Error(message), { status: r.status });
  }
  announce(FETCH_OK_EVENT, { path });
  // tell other devices (via the realtime bridge) that we changed something
  const method = (init?.method ?? "GET").toUpperCase();
  if (method !== "GET" && typeof window !== "undefined") window.dispatchEvent(new Event("kotsukotsu:mutated"));
  return r.status === 204 ? null : r.json();
}

// ---------- current user / role ----------
export type Me = { id: string; email: string; name: string | null; role: string };

type MeResp = { user: Me | null; needsBootstrap: boolean; scopeGoalId?: string | null; view?: string | null };
// Several components ask "who am I" on mount (page, Outliner, header); each was a
// separate ~0.8s round trip fired back to back. Share one in-flight/recent answer.
let meCache: { at: number; p: Promise<MeResp> } | null = null;
export async function getMe(): Promise<MeResp> {
  const now = Date.now();
  if (meCache && now - meCache.at < 5000) return meCache.p;
  const p = api("/api/auth/me") as Promise<MeResp>;
  meCache = { at: now, p };
  p.catch(() => { meCache = null; });
  return p;
}
export function invalidateMe(): void { meCache = null; }

export function isAdmin(me: Me | null): boolean {
  return me?.role === "admin";
}

// ---------- my profile (personal avatar) ----------
export type MyProfile = { id: string; name: string; avatar: string | null };
export async function getMyProfile(): Promise<MyProfile> {
  return (await api("/api/profile")) as MyProfile;
}
export async function updateMyAvatar(avatar: string | null): Promise<void> {
  await api("/api/profile", { method: "PATCH", body: JSON.stringify({ avatar }) });
}

// ---------- password ----------
export async function changeMyPassword(current: string, password: string): Promise<void> {
  await api("/api/auth/password", { method: "POST", body: JSON.stringify({ current, password }) });
}

// ---------- 退会 ----------
export type AccountPlan = {
  purge: { id: string; name: string }[];
  leave: { id: string; name: string }[];
  blocked: { id: string; name: string }[];
};
export async function getAccountPlan(): Promise<AccountPlan> {
  return api("/api/auth/account");
}
export async function deleteMyAccount(password: string): Promise<void> {
  await api("/api/auth/account", { method: "POST", body: JSON.stringify({ password }) });
}

// ---------- date helpers ----------
export function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ---------- workspaces ----------
export type Workspace = { id: string; name: string; role: string; logo_url: string | null };
export async function listWorkspaces(): Promise<{ workspaces: Workspace[]; activeId: string }> {
  return (await api("/api/workspaces")) as { workspaces: Workspace[]; activeId: string };
}
export async function createWorkspace(name: string): Promise<{ id: string }> {
  return (await api("/api/workspaces", { method: "POST", body: JSON.stringify({ name }) })) as { id: string };
}
export async function switchWorkspace(workspaceId: string): Promise<void> {
  await api("/api/workspaces/switch", { method: "POST", body: JSON.stringify({ workspaceId }) });
}

// ---------- goals (projects) ----------
// activeOnly: 完了を除いた一覧。トップ画面が先に描くために使う (完了が全体の9割を占める)
// context: 見える範囲の上の親も名前だけ足す (トップのツリーだけ。検索や選択肢には使わない)
export async function listGoals(opts?: { activeOnly?: boolean; context?: boolean }): Promise<Goal[]> {
  const q = [opts?.activeOnly ? "active=1" : "", opts?.context ? "context=1" : ""].filter(Boolean).join("&");
  const path = q ? `/api/goals?${q}` : "/api/goals";
  return (await api(path)) as Goal[];
}

export async function getGoal(id: string): Promise<Goal | null> {
  try {
    return (await api(`/api/goals/${id}`)) as Goal;
  } catch {
    return null;
  }
}

export async function createGoal(name: string): Promise<Goal> {
  return (await api("/api/goals", {
    method: "POST",
    body: JSON.stringify({ name }),
  })) as Goal;
}

export async function updateGoal(id: string, patch: Partial<Goal>): Promise<void> {
  await api(`/api/goals/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
  expireBoardIfDone(id);
  // 先読み済みの古い中身 (名前など) で詳細画面を描かないよう捨てる
  bundleCache.delete(id);
}

export async function archiveGoal(id: string): Promise<void> {
  await api(`/api/goals/${id}`, { method: "DELETE" });
  expireBoard();
}


// ---------- today's todo ----------
// type: "goal" が生きているモデル (projects — ツリーに出ているタスク。MCP の
// set_today が書く)、type: "node" が旧アウトライナーの行。
// 列名は揃えてあるので、type を見ない既存の呼び出しはそのまま動く。
export type TodayItem = DbNode & {
  type: "goal" | "node";
  project_name: string | null;
  /** ゴール行のみ。node 行では undefined。 */
  status?: string;
  deadline?: string | null;
};


/** id はゴール(タスク)でも旧 node でもよい。 */


// ---------- members ----------
export async function listMembers(): Promise<Member[]> {
  return (await api("/api/members")) as Member[];
}


// admin-only: who still has undone assigned tasks
export type MemberProgress = { id: string; name: string; avatar: string | null; is_you: boolean; pending: number; done: number; total: number };
export async function getMemberTaskProgress(): Promise<MemberProgress[]> {
  return (await api("/api/members/progress")) as MemberProgress[];
}


export async function updateMember(id: string, patch: Partial<Member>): Promise<void> {
  await api(`/api/members/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

// メンバー画面 (管理者だけ)
export async function getMemberStatus(): Promise<Record<string, MemberStatus>> {
  return (await api("/api/members/status")) as Record<string, MemberStatus>;
}
export async function getMemberWork(id: string): Promise<MemberWork> {
  return (await api(`/api/members/${id}/work`)) as MemberWork;
}
export async function saveMemberProfile(id: string, patch: Partial<MemberProfile>): Promise<void> {
  await api(`/api/members/${id}/work`, { method: "PATCH", body: JSON.stringify(patch) });
}

export async function removeMember(id: string): Promise<void> {
  await api(`/api/members/${id}`, { method: "DELETE" });
}

/** 管理者が発行するパスワード再設定リンク (24時間・1回限り)。本人に LINE などで渡す。 */
export type ResetLinkResult = { url: string; expires_at: string; mailed_to: string | null; mail_error: string | null };
export async function createResetLink(id: string): Promise<ResetLinkResult> {
  return api(`/api/members/${id}/reset-link`, { method: "POST" });
}


// ---------- notifications ----------
export type NotificationPage = { items: AppNotification[]; hasMore: boolean; offset: number };
export async function listNotifications(filter: "all" | "unread" = "all", offset = 0): Promise<NotificationPage> {
  return (await api(`/api/notifications?filter=${filter}&offset=${offset}`)) as NotificationPage;
}

export async function unreadCount(): Promise<number> {
  try {
    const { count } = (await api("/api/notifications?count=1")) as { count: number };
    return count ?? 0;
  } catch {
    return 0;
  }
}

export async function markRead(id: string): Promise<void> {
  await api(`/api/notifications/${id}`, { method: "PATCH" });
  announce(UNREAD_CHANGED_EVENT);
}

export async function markAllRead(): Promise<void> {
  await api("/api/notifications", { method: "PATCH", body: JSON.stringify({ all: true }) });
  announce(UNREAD_CHANGED_EVENT);
}

// 「見た」= ベルのバッジを落とすだけ。既読にはしないので、一覧の未読マークは残る。
export const UNREAD_CHANGED_EVENT = "kotsukotsu:unread-changed";
export async function markNotificationsSeen(): Promise<void> {
  await api("/api/notifications", { method: "PATCH", body: JSON.stringify({ seen: true }) });
  announce(UNREAD_CHANGED_EVENT);
}




// author is resolved server-side from the session — never send one from here.
export async function sendMessage(goalId: string, body: string, role: "user" | "addy" | "system" = "user"): Promise<ChatMessage> {
  return (await api("/api/chat", {
    method: "POST",
    body: JSON.stringify({ goalId, body, role }),
  })) as ChatMessage;
}

export async function editMessage(id: string, body: string): Promise<ChatMessage> {
  return (await api(`/api/chat/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ body }),
  })) as ChatMessage;
}

export async function deleteMessage(id: string): Promise<void> {
  await api(`/api/chat/${encodeURIComponent(id)}`, { method: "DELETE" });
}


export async function createResource(goalId: string, name: string, kind = "note", opts?: { content?: string | null; url?: string | null }): Promise<Resource> {
  return (await api("/api/resources", {
    method: "POST",
    body: JSON.stringify({ goalId, name, kind, content: opts?.content ?? null, url: opts?.url ?? null }),
  })) as Resource;
}

export async function updateResource(id: string, patch: Partial<Resource>): Promise<void> {
  await api("/api/resources", { method: "PATCH", body: JSON.stringify({ id, ...patch }) });
}

export async function deleteResource(id: string): Promise<void> {
  await api(`/api/resources/${id}`, { method: "DELETE" });
}

// ---------- org settings ----------
export async function getOrgSettings(): Promise<OrgSettings> {
  return (await api("/api/settings")) as OrgSettings;
}

export async function updateOrgSettings(patch: Partial<OrgSettings>): Promise<void> {
  await api("/api/settings", { method: "PATCH", body: JSON.stringify(patch) });
}


// ---------- usage / api key (settings) ----------
export async function getApiKey(): Promise<string> {
  const { token } = (await api("/api/apikey")) as { token: string };
  return token;
}
export async function regenApiKey(): Promise<string> {
  const { token } = (await api("/api/apikey", { method: "POST" })) as { token: string };
  return token;
}
// per-member key (any role) — the MCP worker confines it to the member's scope
export async function getMyApiKey(): Promise<string> {
  const { token } = (await api("/api/me/mcp-token")) as { token: string };
  return token;
}
export async function regenMyApiKey(): Promise<string> {
  const { token } = (await api("/api/me/mcp-token", { method: "POST" })) as { token: string };
  return token;
}
// 自分の AI がこつこつに繋がったか (MCP の initialize の記録)。はじめの設定の「繋がりました」に使う
export type McpStatus = { connected: boolean; at: string | null; client: string | null };
export async function getMyMcpStatus(): Promise<McpStatus> {
  return (await api("/api/me/mcp-status")) as McpStatus;
}

// ---------- invites ----------
export type Invite = { token: string; email: string | null; role: string; created_at: string; expires_at: string | null };
export async function listInvites(): Promise<Invite[]> {
  return (await api("/api/invites")) as Invite[];
}
export async function createInvite(email?: string, role: "member" | "admin" = "member"): Promise<{ invite: Invite | null; url: string | null }> {
  return (await api("/api/invites", { method: "POST", body: JSON.stringify({ email: email || null, role }) })) as { invite: Invite | null; url: string | null };
}
export async function revokeInvite(token: string): Promise<void> {
  await api(`/api/invites/${token}`, { method: "DELETE" });
}
// (goal-scoped invite helper)
// Invite scoped to one goal: the joiner can only see/touch that goal's subtree.
export async function createGoalInvite(goalId: string): Promise<{ invite: Invite | null; url: string | null }> {
  return (await api("/api/invites", { method: "POST", body: JSON.stringify({ goalId }) })) as { invite: Invite | null; url: string | null };
}
export async function validateInvite(token: string): Promise<{ valid: boolean; email?: string | null; role?: string; reason?: string }> {
  return (await api(`/api/invites/${encodeURIComponent(token)}`)) as { valid: boolean; email?: string | null; role?: string; reason?: string };
}
// Accept an invite while already signed in (joins + switches the session's workspace).
export async function acceptInviteAsUser(token: string): Promise<{ ok: boolean; joined?: boolean; workspaceId?: string }> {
  return (await api(`/api/invites/${encodeURIComponent(token)}/accept`, { method: "POST" })) as { ok: boolean; joined?: boolean; workspaceId?: string };
}

// ---------- goal members (assignment + per-goal edit permission) ----------
export type GoalMember = { id: string; name: string; email: string | null; avatar: string | null; is_you: boolean; can_edit: boolean };
export async function listGoalMembersBatch(goalIds: string[]): Promise<Record<string, GoalMember[]>> {
  if (!goalIds.length) return {};
  return (await api(`/api/goal-members/batch`, { method: "POST", body: JSON.stringify({ ids: goalIds }) })) as Record<string, GoalMember[]>;
}
export async function listGoalMembersAll(): Promise<Record<string, GoalMember[]>> {
  return (await api("/api/goal-members/batch?all=1")) as Record<string, GoalMember[]>;
}
// 開いているトップの取り直し。中身が前と同じなら null
export type BoardDelta = { view: string; hash: string; goals: Goal[]; members: Record<string, GoalMember[]> };
export async function getBoardDelta(known: string | null): Promise<BoardDelta | null> {
  return (await api(`/api/board${known ? `?known=${known}` : ""}`)) as BoardDelta | null;
}
// トップを開いた最初の1回。「自分は誰か」と一覧を1つの返事で受け取り、往復1回で描く。
// HTML が届いた時点で layout の小さなスクリプト (lib/homeBoot.ts) が取得を始めているので、あればそれを使う。
export type HomeBoot = BoardDelta & { me: { user: Me; scopeGoalId: string | null }; mine: string[] | null };
let homeBoot: { at: number; p: Promise<HomeBoot> } | null = null;
export function getHomeBoot(): Promise<HomeBoot> {
  if (homeBoot && Date.now() - homeBoot.at < 5000) return homeBoot.p;
  const w = window as { __kkBoot?: Promise<Response> };
  const early = w.__kkBoot;
  delete w.__kkBoot;
  const p = api(HOME_BOOT_PATH, undefined, early) as Promise<HomeBoot>;
  // 期限は届いてから数える。遅い回線で、届いたばかりの返事を捨てて取り直さないため
  const mine = { at: Infinity, p };
  homeBoot = mine;
  p.then(() => { mine.at = Date.now(); }, () => { if (homeBoot === mine) homeBoot = null; });
  return p;
}
export function clearHomeBoot(): void { homeBoot = null; }
export async function assignGoalMember(goalId: string, memberId: string, canEdit = false): Promise<void> {
  await api(`/api/goals/${goalId}/members`, { method: "POST", body: JSON.stringify({ memberId, canEdit }) });
  expireBoardIfDone(goalId);
}
export async function setGoalMemberEdit(goalId: string, memberId: string, canEdit: boolean): Promise<void> {
  await api(`/api/goals/${goalId}/members`, { method: "PATCH", body: JSON.stringify({ memberId, canEdit }) });
  expireBoardIfDone(goalId);
}
export async function unassignGoalMember(goalId: string, memberId: string): Promise<void> {
  await api(`/api/goals/${goalId}/members`, { method: "DELETE", body: JSON.stringify({ memberId }) });
  expireBoardIfDone(goalId);
}
export type MemberGoal = { id: string; name: string; emoji: string | null; status: string; parent_goal_id: string | null; can_edit: boolean };
export async function listMemberGoals(memberId: string): Promise<MemberGoal[]> {
  return (await api(`/api/members/${memberId}/goals`)) as MemberGoal[];
}

// ---------- node (task) members: who holds each task ----------

// ---------- my tasks (items assigned to the logged-in user) ----------
export type MyTask = { id: string; name: string; emoji: string | null; status: string; parent_goal_id: string | null; parent_name: string | null; parent_emoji: string | null; started_at?: string | null; started_by_name?: string | null; started_via?: string | null; open_children?: number };
export async function getMyTasks(): Promise<MyTask[]> {
  return (await api("/api/my-tasks")) as MyTask[];
}

// ---------- あなたの番 (現状の「ボール:」に本人の名前があるタスク) ----------
export type MyTurnItem = { id: string; name: string; parent_name: string | null; deadline: string | null; state_updated_at: string | null; ball: string; direct: boolean };
export async function getMyTurn(): Promise<MyTurnItem[]> {
  return (await api("/api/my-turn")) as MyTurnItem[];
}

// ---------- 終えたタスク (メンバー全員の今日・今週の完了数。タスク名は本人の分だけ) ----------
export type DoneCounts = {
  timezone: string; dayStart: string; weekStart: string;
  members: { name: string; email: string; today: number; week: number }[];
  mineToday: { id: string; name: string; completed_at: string }[];
};
export async function getDoneCounts(): Promise<DoneCounts> {
  return (await api("/api/done-counts")) as DoneCounts;
}

export async function listChildren(parentId: string): Promise<Goal[]> {
  return (await api(`/api/goals/${parentId}/children`)) as Goal[];
}
export async function createChild(parentId: string, name = ""): Promise<Goal> {
  return (await api(`/api/goals/${parentId}/children`, { method: "POST", body: JSON.stringify({ name }) })) as Goal;
}
// Re-parent / reorder a goal. parentId = null -> top level. beforeId = insert
// before that sibling (null/omitted -> append to the end of the destination).
export async function moveGoal(id: string, parentId: string | null, beforeId: string | null = null): Promise<void> {
  await api(`/api/goals/${id}/move`, { method: "POST", body: JSON.stringify({ parentId, beforeId }) });
}
export async function toggleItemDone(id: string, done: boolean): Promise<void> {
  await api(`/api/goals/${id}/done`, { method: "PATCH", body: JSON.stringify({ done }) });
}
// 「開始」ボタン。started=false で進行中を取り消す (押し間違い用)
export async function setItemStarted(id: string, started: boolean): Promise<void> {
  await api(`/api/goals/${id}/start`, { method: "PATCH", body: JSON.stringify({ started }) });
}

// ---------- 作業の手順 (タスクの中のチェックリスト。AI が作業を始めるときに切る) ----------
export type TaskStep = { id: string; task_id: string; text: string; order_idx: number; created_at: string; done_at: string | null; created_by: string | null };
export async function setStepDone(stepId: string, done: boolean, taskId: string): Promise<void> {
  await api(`/api/steps/${stepId}`, { method: "PATCH", body: JSON.stringify({ done }) });
  bundleCache.delete(taskId);
}

// ---------- 片付け: 閉じていい？ / 止まっている ----------
export type ClosableItem = {
  id: string; name: string; parent_name: string | null; state_updated_at: string | null;
  reason: "children_done" | "steps_done" | "state_says_done"; detail: string;
};
export type StalledItem = { id: string; name: string; parent_name: string | null; stalled_at: string; stalled_note: string | null };
export async function getAttention(): Promise<{ closable: ClosableItem[]; stalled: StalledItem[] }> {
  return (await api("/api/attention")) as { closable: ClosableItem[]; stalled: StalledItem[] };
}
/** keep_open = 「まだ」(現状が変わるまで閉じていい？に出さない) / ack_stall = 「確認した」(止まっているを消す) / unshelve = 「一覧に戻す」 */
export async function dismissAttention(id: string, action: "keep_open" | "ack_stall" | "unshelve"): Promise<void> {
  await api("/api/attention", { method: "POST", body: JSON.stringify({ id, action }) });
  bundleCache.delete(id);
}

// ---------- goal page bundle (fast transitions) ----------
// One request loads everything the goal page needs. Bundles are kept in a
// module-level cache so revisiting (or hover-prefetching) a goal renders
// instantly from cache while a fresh copy loads in the background.
export type GoalBundle = {
  goal: Goal;
  ancestors: { id: string; name: string }[];
  children: Goal[];
  resources: Resource[];
  comments: ChatMessage[];
  assignees: GoalMember[];
  childProgress: Record<string, { done: number; total: number }>;
  childAssignees: Record<string, GoalMember[]>;
  steps?: TaskStep[];
};
const bundleCache = new Map<string, GoalBundle>();
const bundleInflight = new Map<string, Promise<GoalBundle>>();
let bundleGen = 0;
let prefetchTimer: ReturnType<typeof setTimeout> | null = null;

export function cachedGoalBundle(id: string): GoalBundle | null {
  return bundleCache.get(id) ?? null;
}
export async function getGoalBundle(id: string): Promise<GoalBundle> {
  const gen = bundleGen;
  const b = (await api(`/api/goals/${id}/bundle`)) as GoalBundle;
  if (gen === bundleGen) bundleCache.set(id, b); // 待っている間にログアウトしていたら残さない
  return b;
}
// 画面を開くとき用。押す直前に始まった先読みがあれば、それを待つ (同じものを2回取りに行かない)
export function openGoalBundle(id: string): Promise<GoalBundle> {
  const b = bootedBundle?.id === id && Date.now() - bootedBundle.at < 5000 ? bundleCache.get(id) : undefined;
  bootedBundle = null;
  if (b) return Promise.resolve(b);
  return bundleInflight.get(id) ?? getGoalBundle(id);
}
// タスクを直接開いたときは、画面が出る前に AppShell が取っている。その直後に画面側がもう一度取らないようにする
let bootedBundle: { id: string; at: number } | null = null;
export async function bootGoalBundle(id: string): Promise<void> {
  warmGoalBundle(id);
  await openGoalBundle(id);
  bootedBundle = { id, at: Date.now() };
}
export function clearBundleCache(): void { bundleGen++; bundleCache.clear(); bundleInflight.clear(); }
/** 押した瞬間の先読み (指が離れて画面が変わるまでの間も使う) */
export function warmGoalBundle(id: string): void {
  if (prefetchTimer) { clearTimeout(prefetchTimer); prefetchTimer = null; }
  if (bundleCache.has(id) || bundleInflight.has(id)) return;
  const p = getGoalBundle(id).finally(() => bundleInflight.delete(id));
  bundleInflight.set(id, p);
  p.catch(() => {});
}
/**
 * Fire-and-forget warmup (e.g. on hover) so the next click paints instantly.
 * Debounced: sweeping the mouse across many rows only prefetches the row the
 * cursor settles on, instead of firing one request per row it crosses.
 */
export function prefetchGoalBundle(id: string): void {
  if (bundleCache.has(id) || bundleInflight.has(id)) return;
  if (prefetchTimer) clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => {
    prefetchTimer = null;
    if (bundleCache.has(id) || bundleInflight.has(id)) return;
    const p = getGoalBundle(id).finally(() => bundleInflight.delete(id));
    bundleInflight.set(id, p);
    p.catch(() => {});
  }, 150);
}

// ---------- ファイル (分割アップロード) ----------
// 大きいファイル (動画など) も上げられるよう、10MB ずつに分けて送る。上限 2GB。サーバーは app/api/files/upload
export type UploadTarget = { goalId: string } | { templateId: string };
export type UploadedFile = { key: string; size: number; url: string; name: string; id?: string };
export const UPLOAD_LIMIT_BYTES = 2 * 1024 * 1024 * 1024;

export async function uploadFile(file: File, target: UploadTarget, opts?: { caption?: string; onProgress?: (done: number, total: number) => void }): Promise<UploadedFile> {
  if (file.size > UPLOAD_LIMIT_BYTES) throw new Error("ファイルは2GBまでです");
  const start = (await api("/api/files/upload", {
    method: "POST",
    body: JSON.stringify({
      action: "start",
      ...("goalId" in target ? { goal_id: target.goalId } : { template_id: target.templateId }),
      filename: file.name, size: file.size, content_type: file.type || "application/octet-stream",
    }),
  })) as { key: string; upload_id: string; part_bytes: number; parts: number };
  const done: { part: number; etag: string }[] = [];
  try {
    for (let i = 0; i < start.parts; i++) {
      const chunk = file.slice(i * start.part_bytes, Math.min(file.size, (i + 1) * start.part_bytes));
      const q = `key=${encodeURIComponent(start.key)}&upload_id=${encodeURIComponent(start.upload_id)}&part=${i + 1}`;
      let lastErr: unknown = null;
      // 回線が一瞬切れても最初からやり直さずに済むよう、1 つの分割は 3 回まで送り直す
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          done.push((await api(`/api/files/upload?${q}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: chunk })) as { part: number; etag: string });
          lastErr = null;
          break;
        } catch (e) { lastErr = e; }
      }
      if (lastErr) throw lastErr;
      opts?.onProgress?.(Math.min(file.size, (i + 1) * start.part_bytes), file.size);
    }
    const r = (await api("/api/files/upload", {
      method: "POST",
      body: JSON.stringify({ action: "complete", key: start.key, upload_id: start.upload_id, parts: done, filename: file.name, ...(opts?.caption ? { caption: opts.caption } : {}) }),
    })) as { key: string; size: number; id?: string; name?: string };
    return { key: r.key, size: r.size, url: `r2:${r.key}`, name: r.name ?? file.name, ...(r.id ? { id: r.id } : {}) };
  } catch (e) {
    await api("/api/files/upload", { method: "POST", body: JSON.stringify({ action: "abort", key: start.key, upload_id: start.upload_id }) }).catch(() => {});
    throw e;
  }
}

// Word・Excel・PowerPoint は /api/files だとダウンロードになるので、画面内のビューアー (/files/view) で描く。
// 種類はキーの末尾 (上げたときのファイル名の拡張子) で見る。旧形式 (.doc / .ppt) は描けないのでダウンロードのまま
export type OfficeKind = "docx" | "sheet" | "pptx";
export function officeKindOf(name: string): OfficeKind | null {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  const ext = m ? m[1].toLowerCase() : "";
  if (ext === "docx") return "docx";
  if (ext === "xlsx" || ext === "xlsm" || ext === "xls" || ext === "csv") return "sheet";
  if (ext === "pptx") return "pptx";
  return null;
}

/** r2: のキーを画面で開くときの URL (Office はビューアー) */
/** 上のゴール (親・その上) に付いた資料 (近い順)。このゴール自身の分は含めない */
export async function getInheritedResources(goalId: string): Promise<import("./server/resourcesCore").InheritedResource[]> {
  return (await api(`/api/resources?goal=${encodeURIComponent(goalId)}&inherited=1`)) as import("./server/resourcesCore").InheritedResource[];
}

export function fileHref(url: string): string {
  if (!url.startsWith("r2:")) return url;
  const key = url.slice(3);
  return officeKindOf(key) ? `/files/view?key=${encodeURIComponent(key)}` : `/api/files?key=${encodeURIComponent(key)}`;
}

/** 上げたファイルの中身 (ビューアー用)。失敗は api() と同じく読み込み失敗のバナーに出す */
export async function fetchFileBytes(key: string): Promise<ArrayBuffer> {
  const path = `/api/files?key=${encodeURIComponent(key)}`;
  let r: Response;
  try {
    r = await fetch(path, { credentials: "same-origin" });
  } catch (e) {
    announce(FETCH_ERROR_EVENT, { path, message: e instanceof Error ? e.message : "network error" });
    throw e;
  }
  if (!r.ok) {
    const message = ((await r.json().catch(() => ({}))) as { error?: string }).error || r.statusText;
    if (r.status !== 401 && r.status !== 404) announce(FETCH_ERROR_EVENT, { path, status: r.status, message });
    throw new Error(message);
  }
  announce(FETCH_OK_EVENT, { path });
  return r.arrayBuffer();
}

// ---------- 型 (テンプレート) ----------
export type TemplateGoalRow = { id: string; name: string; status: string; created_at: string; completed_at: string | null; deadline: string | null; assignees: GoalMember[] };
export type TemplatePrecedent = { id: string; title: string; author_name: string | null; steps: string; pitfalls: string | null; updated_at: string };
export type TemplateDetail = Template & { goals: TemplateGoalRow[]; revisions: TemplateRevision[]; can_manage: boolean; routine_setup: string | null };
export async function listTemplates(): Promise<TemplateSummary[]> {
  return (await api("/api/templates")) as TemplateSummary[];
}
export async function getTemplate(id: string): Promise<TemplateDetail> {
  return (await api(`/api/templates/${id}`)) as TemplateDetail;
}
export async function createTemplate(draft: Partial<Pick<Template, "name" | "purpose" | "completion_criteria" | "inputs" | "tasks" | "resources" | "function" | "visibility">>): Promise<Template> {
  return (await api("/api/templates", { method: "POST", body: JSON.stringify(draft) })) as Template;
}
// 終えたゴールのタスク木を写して型にする
export async function createTemplateFromGoal(goalId: string): Promise<Template> {
  return (await api("/api/templates", { method: "POST", body: JSON.stringify({ from_goal_id: goalId }) })) as Template;
}
export async function updateTemplate(id: string, patch: Partial<Pick<Template, "name" | "purpose" | "completion_criteria" | "inputs" | "tasks" | "resources" | "cautions" | "function" | "visibility" | "private_note" | "schedule" | "schedule_target">>): Promise<TemplateDetail> {
  return (await api(`/api/templates/${id}`, { method: "PATCH", body: JSON.stringify(patch) })) as TemplateDetail;
}
// このゴールの型 (ゴールか祖先が型から作られていれば)。無ければ null
export async function getGoalKata(goalId: string): Promise<Template | null> {
  return ((await api(`/api/goals/${goalId}/kata`)) as { template: Template | null }).template;
}
// 型の履歴の 1 版を取り消す (その版の直す前に戻す)
export async function revertTemplateRevision(id: string, revisionId: string): Promise<Template> {
  return (await api(`/api/templates/${id}/revert`, { method: "POST", body: JSON.stringify({ revision_id: revisionId }) })) as Template;
}
// 型に結んだ前例と、結ぶ候補 (q で題名・語を探す)
export async function getTemplatePlaybooks(id: string, q = ""): Promise<{ linked: TemplatePrecedent[]; candidates: TemplatePrecedent[] }> {
  return (await api(`/api/templates/${id}/playbooks?q=${encodeURIComponent(q)}`)) as { linked: TemplatePrecedent[]; candidates: TemplatePrecedent[] };
}
export async function linkTemplatePlaybook(id: string, playbookId: string, unlink = false): Promise<void> {
  await api(`/api/templates/${id}/playbooks`, { method: "POST", body: JSON.stringify({ playbook_id: playbookId, unlink }) });
}
export async function archiveTemplate(id: string): Promise<void> {
  await api(`/api/templates/${id}`, { method: "DELETE" });
}
// 型をメンバーに振る。親ゴールの下に新ゴール + タスク木 + リソース + 担当が入る
export async function applyTemplate(id: string, o: { parentId: string; memberId: string; values: Record<string, string>; deadline?: string | null }): Promise<{ goalId: string; created: number }> {
  return (await api(`/api/templates/${id}/apply`, { method: "POST", body: JSON.stringify(o) })) as { goalId: string; created: number };
}
