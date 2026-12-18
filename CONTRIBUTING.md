# Contributing to Workplace Monitor

Thanks for considering contributing!

## Code of Conduct

By participating in this project, you are expected to uphold our Code of Conduct. (See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for details.)

## 🏷️ Issue Labels

| Label | Description |
| :--- | :--- |
| `bug` | Something isn't working correctly |
| `enhancement` | New feature or request |
| `performance` | CPU/Battery related optimizations |
| `ui` | Visual design or UX improvements |
| `mac-native` | Issues specific to the Swift utility |
| `api` | Cloud API (`apps/api`) |
| `agent-rs` | Rust cross-platform agent work |

## 🛠️ Development Setup

The repo is a monorepo — each app installs and runs independently:

```bash
git clone <repo-url>
cd Workplace-monitor
```

**Agent (macOS):**
```bash
cd apps/agent
npm install
./start.sh          # builds local .app for Location permission, runs :3000
```

**Cloud API:**
```bash
cd apps/api
npm install
cp .env.example .env   # set DATABASE_URL, JWT_SECRET
npx prisma migrate deploy
npm start              # runs :3001
npm test               # route + e2e tests
```

**Admin dashboard:**
```bash
cd apps/web
npm install
npm run dev            # Next.js dev server
npm run lint && npm run build
```

## 📐 Style Guide

| Component | Standard |
| :--- | :--- |
| **Logic (JS)** | ES6, 4-space indent, `async/await` |
| **Native (Swift)** | Apple API Design Guidelines |
| **Web (TS/React)** | Next.js App Router, ESLint clean |
| **Styles (CSS)** | CSS Variable tokens, performance-first |
| **Commits** | [Conventional Commits](https://www.conventionalcommits.org/) |

## 🔐 Security rules

- Never store secrets in `settings` rows or files — use the Keychain helpers (`keychainGet/Set/Delete` in `apps/agent/db.js`, keytar for Slack/Teams).
- Local endpoints must pass the Host/Origin/`Sec-Fetch-Site` guard — don't weaken it for tests.
- API: validate all admin/policy inputs; keep parameterized queries (Prisma).
- Don't commit `*.db`, `*.log`, build artifacts, or `node_modules`.

## 🚀 Versioning & CI

- [SemVer](http://semver.org/). `pr-checks.yml` requires a `.version` bump on PRs.
- Bump via `scripts/bump_version.sh`; `build-release.yml` produces pkg/dmg on release.
