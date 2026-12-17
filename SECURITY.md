# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 9.x     | :white_check_mark: |
| < 9.0   | :x:                |

## Reporting a Vulnerability

Do NOT use the public issue tracker for security issues.

1. Email the maintainer directly (see repo profile) with details of the vulnerability.
2. Include a proof of concept (PoC) if possible.
3. Allow reasonable time to respond and fix before public disclosure.

We acknowledge reports within 48 hours and provide a fix timeline.

## Security model

### Agent (`apps/agent`, loopback :3000)

- Binds `127.0.0.1` only.
- **Request guard** — Host allowlist (`127.0.0.1`/`localhost`/`[::1]`), Origin allowlist, `Sec-Fetch-Site` rejection of cross-site requests. Blocks DNS-rebinding and browser CSRF.
- Helmet CSP tuned for the bundled dashboard; CORS restricted to local origins.
- Rate limiting on `/api/local/auth`.
- **Secrets in macOS Keychain** (service `WorkplaceMonitor`): SQLCipher DB key, cloud `authToken`, Slack user token, Teams webhook. Legacy file/settings values auto-migrate and are wiped. Secrets are written via stdin (never process args) and masked (`••••••••`) by `GET /settings`.
- SQLite encrypted via SQLCipher (`better-sqlite3-multiple-ciphers`).
- Notification queue capped (memory-DoS bound).

### API (`apps/api`, :3001)

- JWT auth — 30d user token, 90d agent token; `authenticate` middleware on protected routes; admin routes require `ADMIN` role.
- bcrypt password hashing (cost 10); login performs a dummy compare for unknown emails (timing-oracle safe).
- Input validation on all policy/admin fields; parameterized queries via Prisma.
- Account self-protection: admins can't deactivate their own account.

### Known limitations / required before production

- **`JWT_SECRET` ships a dev default in `.env` — must be rotated for any deployment.**
- API serves plain HTTP — put TLS in front (or configure `cloudApiUrl` to an HTTPS endpoint) for any real deployment.
- The local agent API has no per-endpoint auth — any process running as the user can reach `127.0.0.1:3000`. Same trust boundary as other local desktop agents.
- `POST /cloud-settings` accepts arbitrary `cloudApiUrl` values — a local process could redirect sync (token exfil). Restrict changes to HTTPS URLs or require logged-out state.
