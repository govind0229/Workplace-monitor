# Conventions

- **Database WAL Mode:** Ensure SQLite connects with WAL mode (`PRAGMA journal_mode = WAL`) to support concurrency.
- **SSL Verification Bypassing:** When connecting through SSL-inspecting proxies in corporate networks, set `rejectUnauthorized: false` for external API requests (e.g. Slack/Teams statuses).
- **Express Router:** Keep routes modularized under `routes/` (e.g., `routes/settings.js`, `routes/projects.js`) instead of bloating `server.js`.
- **UI Customizations:** Dashboard cards should utilize native CSS Grid configurations categorized by their width requirements (wide, medium, narrow) using `adjustRowGridTemplates()` adapter in the UI scripts.