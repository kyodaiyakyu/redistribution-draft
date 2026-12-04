# 通し動作確認（ローカル専用）
`npx wrangler dev --port 8789`（空のローカルDB、.dev.vars に ADMIN_PIN=9999 / PIN_SALT=localsalt）を起動し、
01 → 02 → 03 → 04 の順に(05 は `--test-scheduled` 付きで起動し、空のDBで単独実行) `python3` で実行する。ルール変更後の回帰確認に使う。本番では実行しないこと。
