# Workplace Monitor

[![Build and Release PKG](https://github.com/govind0229/Workplace-monitor/actions/workflows/build-release.yml/badge.svg)](https://github.com/govind0229/Workplace-monitor/actions/workflows/build-release.yml)
[![Version](https://img.shields.io/github/v/release/govind0229/Workplace-monitor?color=blue)](https://github.com/govind0229/Workplace-monitor/releases)
[![Platform](https://img.shields.io/badge/platform-macOS-lightgrey.svg)](https://apple.com/macos)
[![License](https://img.shields.io/badge/license-ISC-green.svg)](https://opensource.org/licenses/ISC)

Automated time-tracking and employee wellbeing platform — a macOS agent that tracks work sessions, app usage, and office presence, syncing to a central cloud API with an admin web dashboard.

## Monorepo layout

```
apps/
├── agent/      # macOS agent — Swift menu-bar app + Node/Express :3000 + encrypted SQLite
├── api/        # Cloud API — Express + Prisma/PostgreSQL :3001 (auth, policies, sync, admin)
├── web/        # Admin dashboard — Next.js (users, policies, agents, metrics)
└── win-agent/  # Windows agent — C# (.NET), early stage
```

Architecture diagrams: [ARCHITECTURE.md](ARCHITECTURE.md)

## Components

### `apps/agent` — macOS agent

- **Dual-mode tracking** — manual office sessions (start/pause/stop, daily goal) + automatic WFH tracking on screen unlock.
- **Location automation** — CoreLocation geofence starts/stops the office timer automatically.
- **App usage** — frontmost-app tracking every 5 s, categorized analytics, timeline charts.
- **Wellness engine** — dynamic break intervals learned from history, Tracery-generated break messages, burnout prevention (screen lock after N skipped breaks), wellness score dashboard.
- **Cloud sync** — pushes telemetry + pulls admin policies every 60 s.
- **Slack/Teams status sync** — updates presence on work/break/away transitions.

Security model:
- Server binds `127.0.0.1` only; Host/Origin/`Sec-Fetch-Site` guard blocks DNS-rebinding and CSRF.
- SQLite encrypted with **SQLCipher**; key lives in **macOS Keychain**, not on disk.
- Auth token and Slack/Teams secrets stored in Keychain — never plaintext in the DB.

```bash
cd apps/agent
npm install
./start.sh          # dev — builds local .app for Location permission
# dashboard: http://127.0.0.1:3000
```

Build installers:
```bash
cd apps/agent
./build_app.sh      # WorkingHours.app + .zip
./build_pkg.sh      # WorkingHours.pkg
./build_dmg.sh      # WorkingHours.dmg
```

### `apps/api` — Cloud API

Express + Prisma (PostgreSQL). JWT auth (30d user token, 90d agent token).

| Route | Purpose |
|---|---|
| `POST /api/auth/register` `POST /api/auth/login` | company + admin signup, login (bcrypt, timing-safe) |
| `GET/PUT /api/policies` | company break/lock/geofence/active-hours policies (admin write) |
| `POST /api/sync` | agent telemetry ingest + lastSeen heartbeat |
| `/api/admin/*` | user CRUD, deactivate, role change, password reset, metrics |
| `GET /api/me` `PUT /api/profile` | profile read/update |

```bash
cd apps/api
npm install
npx prisma migrate deploy
npm start           # :3001
npm test            # route + e2e suite
```

Required env: `DATABASE_URL`, `JWT_SECRET` (**rotate the dev value before any deploy**).

### `apps/web` — Admin dashboard

Next.js app for admins: user management, policy editor, agent status, company metrics.

```bash
cd apps/web
npm install
npm run dev         # → http://localhost:3000
npm run build && npm run lint
```

### `apps/win-agent`

C# (.NET) agent — Win32 focus tracking + session lock events. Early stage; a unified Rust agent for all three platforms is under consideration (see `apps/agent-rs`).

## Data flow

```
Swift monitor ──lock/unlock/app/location──▶ agent :3000 ──▶ SQLite (SQLCipher)
      │                                         │
      └── poll /status every 5s ◀───────────────┘
                                                │ every 60s (Bearer agentToken)
                                                ▼
                                   api :3001 ──▶ PostgreSQL
                                                ▲
                             web dashboard ─────┘ (JWT, admin only)
```

## Development

```bash
npm install          # root workspace install
# run each app per instructions above
```

CI: `auto-test.yml` (tests), `pr-checks.yml` (`.version` bump + Node 20), `build-release.yml` (pkg/dmg).

## Project docs

- [ARCHITECTURE.md](ARCHITECTURE.md) — Mermaid diagrams: system, agent internals, ER, secrets flow, trust boundaries
- [CHANGELOG.md](CHANGELOG.md) — release history
- [SECURITY.md](SECURITY.md) — reporting + hardening notes
- `apps/agent/ai_docs/` — feature specs and roadmap docs

## Privacy

- Telemetry syncs **only** to the configured company cloud API (`cloudApiUrl` setting) — no third-party telemetry.
- Location, app usage, and session data live in the local encrypted DB plus the company server.
- Map tiles loaded from OpenStreetMap CDN (browser-side only).
