-- メンバー画面で管理者が見る、その人の目標と使える時間 (2026-12-31)。app/lib/server/queries/memberStatus.ts
--
-- members に列を足すと /api/members (全員が読める) に中身が出るので、表を分けて管理者の入口からだけ返す。
CREATE TABLE IF NOT EXISTS member_profiles (
  member_id      TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  workspace_id   TEXT NOT NULL,
  own_goal       TEXT,
  available_time TEXT,
  updated_at     TEXT NOT NULL
);
