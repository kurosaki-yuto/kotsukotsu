-- 動かなくなったタスクを一覧からしまう (2026-12-30)。app/lib/shelve.ts
--
-- 残っているタスクの4件に3件が14日以上止まったままで、新しいタスクが埋もれていた。
-- 完了でも削除でもなく、一覧で折りたたむだけ。動かす (開始・現状・コメント・手順・期限) か「一覧に戻す」で元に戻る。
ALTER TABLE projects ADD COLUMN shelved_at TEXT;
-- 開始・再開・「一覧に戻す」など、ほかの列に時刻が残らない「動いた」を覚える
ALTER TABLE projects ADD COLUMN touched_at TEXT;
-- しまう決まり。NULL の会社では何もしない。例: {"days":14,"keep":["<しまわない目標の id (下も全部)>"]}
ALTER TABLE workspaces ADD COLUMN shelve_rule TEXT;

CREATE INDEX IF NOT EXISTS projects_shelved_idx ON projects(workspace_id, shelved_at) WHERE shelved_at IS NOT NULL;
