# KBS 再分配ドラフト

Cloudflare Workers + D1 + React。

- 開発: `npm install` → `npm run dev:web`（画面）/ `npm run dev`（API）
- 公開: Cloudflare Workers Builds（このリポジトリを接続）。ビルド: `npm run build`、デプロイ: `npx wrangler deploy`
- DB移行: `npm run db:migrate:remote`
- 秘密情報（ADMIN_PIN, PIN_SALT, DISCORD_WEBHOOK_URL）はCloudflareのダッシュボードで設定。リポジトリに入れない。
