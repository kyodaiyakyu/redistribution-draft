-- 通知の記録の表の検索を速く・軽くする（Cronが毎分検索するため）。アプリが自動作成もするため手動適用は任意
CREATE INDEX IF NOT EXISTS idx_notif_status_time ON notification_logs(status, send_after);
CREATE INDEX IF NOT EXISTS idx_notif_kind_time ON notification_logs(kind, send_after);
