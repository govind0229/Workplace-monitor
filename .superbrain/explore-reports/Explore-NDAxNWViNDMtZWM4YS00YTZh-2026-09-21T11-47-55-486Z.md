# Sub-Agent Report Trace

- **Agent**: Explore
- **Session**: /NDAxNWViNDMtZWM4YS00YTZhLTljZmYtYTBlZTU0Zjc5ZTA5
- **Raw report chars**: 8298
- **Compressed (delivered to parent) chars**: 9132
- **Distinct files mentioned in raw report**: 17

## Spawn Prompt (what the parent asked)

Survey /Users/297773/Documents/gitlab/Workplace-monitor/apps/api (Node backend, likely Fastify + Prisma). Report: (1) entry point file(s) and framework, (2) top-level directory/module structure with what each does, (3) the main routes/endpoints registered, (4) database schema/model summary (prisma schema location + models), (5) any obvious TODOs, stubs, unfinished features, or broken/disabled code, (6) test setup and whether tests exist. Be concrete with file paths and line numbers. thoroughness=medium

## Raw Report (what the sub-agent produced, pre-compression)

I'll survey the API directory systematically. Let me start by exploring the structure.I have the structure. Now let me read the key files in parallel.I notice the routes reference `../lib/prisma` and `../middleware/auth`, but the directory listing didn't show `lib/` or `middleware/`. Let me verify those and check for TODOs/stubs.The TODO search hit node_modules noise. Let me read the lib and middleware files, and redo the TODO sweep scoped to exclude node_modules.I have complete coverage. Let me verify a couple of key behaviors — the secret fallback and role-check inconsistency in policies PUT (Uses `req.companyId` vs `req.user`). Let me check the .claude/.windsurf/.agents dirs quickly and confirm no migrations exist.I have complete coverage of the API app. No `prisma/migrations/` directory exists (only `schema.prisma`). Writing my report.

## Exploration Report

**Confidence**: HIGH — read every source file in `apps/api` (entry, lib, middleware, all 5 routes, both test files, package.json, schema, config, .env).
**Files Examined**: `index.js`, `package.json`, `prisma.config.ts`, `prisma/schema.prisma`, `.env`, `lib/prisma.js`, `middleware/auth.js`, `routes/{auth,health,metrics,policies,sync}.js`, `test_routes.js`, `test_e2e.js`. Directory listing confirmed `.agents/`, `.claude/`, `.windsurf/` contain only AI-tool skill docs (not app code).
**Key Tool Path**: listDirectory → readFiles (batch) → scoped regex sweep → verify migrations absence

### Findings

**(1) Entry point & framework**
- `index.js` is the entry point (`package.json:5` main, `:7` start script). Framework is **Express 5** (`express ^5.2.1`, `package.json:22`) — NOT Fastify. Uses `cors`, `express.json({limit:'50mb'})`, `express.urlencoded` (`index.js:15-17`). Listens on `PORT || 3001` (`index.js:12`), exports `app` for Supertest (`index.js:50`), guarded by `require.main === module` (`index.js:44`).
- Central error middleware at `index.js:37-42`; root `GET /` info endpoint at `index.js:20-27`.

**(2) Module structure** (all under `apps/api/`)
- `index.js` — app bootstrap + route mounting + error handler.
- `lib/prisma.js` — Prisma client singleton. Uses **driver adapter** `@prisma/adapter-pg` + `pg.Pool` (`lib/prisma.js:3-4,18-22`); if `DATABASE_URL` starts with `prisma+postgres://` or `prisma://` it uses `accelerateUrl` instead (`:11-15`). Falls back to hardcoded `postgresql://postgres:postgres@localhost:5432/workplace_cloud` (`:19`). Caches client on `global` in non-prod (`:25-29`).
- `middleware/auth.js` — `authenticate` (JWT-first then base64-JSON fallback for legacy agents, `:29-43`; accepts `Authorization` or `x-access-token` header, `:12-15`; loads user + company from DB into `req.user`/`req.companyId`, `:49-59`) and `requireRole(...roles)` RBAC factory (`:67-77`). Exports `JWT_SECRET`.
- `routes/` — 5 routers (below). `prisma/` — schema only. `prisma.config.ts` — Prisma 7 config reading `DATABASE_URL`.

**(3) Routes registered** (`index.js:30-34`)
- `/api/health` → `routes/health.js`: `GET /` liveness (`:12`), `GET /auto-test` runs 4 self-diagnostics (JWT roundtrip, Prisma readiness, telemetry schema shape, memory) returning 200/503 (`:29-138`).
- `/api/auth` → `routes/auth.js`: `POST /register` (transactionally creates Company+Policy+ADMIN User, `:26-96`), `POST /login` (`:99-148`), `GET /me` (auth, `:151-183`). Tokens: 30d JWT + legacy base64 (`:10-23`).
- `/api/policies` → `routes/policies.js`: `GET /` (auth, merges company policy + user overrides, snake_case response, `:12-55`), `PUT /` (auth + ADMIN, upserts Policy and company geofence fields, `:61-117`).
- `/api/sync` → `routes/sync.js`: `POST /` (auth, ingests `{sessions, lockEvents, appUsage}` in one `prisma.$transaction`; updates user status from last lock event; upserts sessions/appUsage, create-if-absent lock events, `:11-136`).
- `/api/admin` → `routes/metrics.js`: `GET /metrics` (auth + ADMIN/MANAGER, aggregates company summary + top-5 apps + employee list, `:11-100`).

**(4) Database schema** — `prisma/schema.prisma` (139 lines), provider `postgresql`, generator `prisma-client-js`.
- Models: **Company** (`:12` — domain, officeWifiSsid, officeLat/Lng, officeGeofenceRadius), **User** (`:30` — email/password/role, status string, clockIn/Out, breakIntervalOverride, enforceScreenLockOverride, companyId FK), **Policy** (`:61` — 1:1 with Company via unique companyId; breakIntervalMinutes, enforceScreenLock Int 1/0, activeHoursStart/End), **SyncedSession** (`:73` — unique `[userId, localSessionId]`), **SyncedLockEvent** (`:93` — unique `[userId, localEventId]`), **SyncedAppUsage** (`:110` — unique `[userId, localUsageId]`), **TimeLog** (`:127`). Enum **Role** {ADMIN, MANAGER, EMPLOYEE} (`:55`).

**(5) TODOs / stubs / unfinished / notable gaps**
- **No Prisma migrations exist** — `prisma.config.ts:8-9` points to `prisma/migrations` but that directory does NOT exist; only `schema.prisma`. `db:generate` script exists (`package.json:9`) but no `db:migrate`/`db:push` script. Schema drift risk / no reproducible DB setup.
- **Hardcoded secret fallbacks** (security): `JWT_SECRET` defaults to `'workplace-monitor-cloud-secret-key-2026'` (`middleware/auth.js:4`); DB URL defaults to postgres:postgres localhost (`lib/prisma.js:19`). `.env` ships a real-looking `DATABASE_URL` with a base64 `api_key` (`prisma.config.ts`/`.env:12`).
- **Legacy base64 auth is an auth bypass surface**: `middleware/auth.js:34-43` accepts a raw base64 JSON as a valid token (no signature) — anyone can forge `{id, companyId}`. Deliberate backward-compat for desktop agents, but unsigned.
- **TimeLog model is orphaned** — defined in schema (`:127`) and related on User (`:45`) but no route reads/writes it (grep of routes shows no `prisma.timeLog` usage). Appears unused/reserved.
- **`User.status` is a free-form String, not an enum** (`schema.prisma:36`) — code compares against 'active'/'away'/'break'/'offline' (`metrics.js:38-40`, `sync.js:23`) with no DB-level constraint.
- **Role-check relies on DB role, not token**: `requireRole` reads `req.user.role` (`middleware/auth.js:72`) — fine, but `policies.js:74` and `metrics.js:13` use `req.companyId` while `policies.js GET` uses `req.user.companyId`; both set in middleware so consistent, but the two are implicitly coupled.
- No TODOs/FIXMEs/stubs in application source (all matches were in `node_modules` or the AI skill docs under `.agents/`). No disabled/comment-out routes found.

**(6) Test setup**
- Tests exist (2 files, run via `npm test` = `node test_routes.js && node test_e2e.js`, `package.json:10`). Framework is **supertest** + hand-rolled `test()` runner (no jest/mocha/vitest installed).
- `test_routes.js` (98 lines) — 8 smoke/contract tests: root, health, health auto-test, empty-body validation for register/login, and 401 checks for unauthenticated policies/sync/admin-metrics.
- `test_e2e.js` (289 lines) — 7 business-logic tests that **monkey-patch `prisma` methods** (e.g. `prisma.user.findUnique = ...`, `prisma.$transaction = ...`) rather than a real DB: register, login success/wrong-password, legacy-token policies, PUT policies, sync batch ingestion (counts upserts), admin metrics summary. Both call `process.exit` on completion (`test_e2e.js:281-285`).
- **No real DB integration tests**; no test for `GET /api/auth/me`, no negative RBAC (403) test, no Prisma against a live Postgres.

### Recommendation
Main agent should note the framework is Express 5 (not Fastify). Highest-value findings for a write-up: (a) missing `prisma/migrations` dir + no migrate script, (b) unsigned legacy-base64 auth fallback + hardcoded JWT secret default, (c) orphaned `TimeLog` model. If deeper detail is needed, next step is checking the sibling `apps/agent/server.js` (the desktop agent, ~1869+ lines) to see how it consumes these endpoints and the legacy token format.

### Not covered / Uncertain
- Did NOT inspect `apps/agent/` (only noted `server.js:1869` reference to db.js), other packages, or root `README.md`/monorepo config — out of the requested `apps/api` scope.
- Contents of `.agents/`, `.claude/`, `.windsurf/` were identified only as AI-tool skill documentation (Prisma skills); not read in depth — they are not runtime app code.
- `.env` DB URL/API key value was observed but not decoded/validated against a live DB.

## Compressed Report (what the parent actually received)

<HYDRATION_REPORT>
I'll survey the API directory systematically. Let me start by exploring the structure.I have the structure. Now let me read the key files in parallel.I notice the routes reference `../lib/prisma` and `../middleware/auth`, but the directory listing didn't show `lib/` or `middleware/`. Let me verify those and check for TODOs/stubs.The TODO search hit node_modules noise. Let me read the lib and middleware files, and redo the TODO sweep scoped to exclude node_modules.I have complete coverage. Let me verify a couple of key behaviors — the secret fallback and role-check inconsistency in policies PUT (Uses `req.companyId` vs `req.user`). Let me check the .claude/.windsurf/.agents dirs quickly and confirm no migrations exist.I have complete coverage of the API app. No `prisma/migrations/` directory exists (only `schema.prisma`). Writing my report.

## Exploration Report

**Confidence**: HIGH — read every source file in `apps/api` (entry, lib, middleware, all 5 routes, both test files, package.json, schema, config, .env).
**Files Examined**: `index.js`, `package.json`, `prisma.config.ts`, `prisma/schema.prisma`, `.env`, `lib/prisma.js`, `middleware/auth.js`, `routes/{auth,health,metrics,policies,sync}.js`, `test_routes.js`, `test_e2e.js`. Directory listing confirmed `.agents/`, `.claude/`, `.windsurf/` contain only AI-tool skill docs (not app code).
**Key Tool Path**: listDirectory → readFiles (batch) → scoped regex sweep → verify migrations absence

### Findings

**(1) Entry point & framework**
- `index.js` is the entry point (`package.json:5` main, `:7` start script). Framework is **Express 5** (`express ^5.2.1`, `package.json:22`) — NOT Fastify. Uses `cors`, `express.json({limit:'50mb'})`, `express.urlencoded` (`index.js:15-17`). Listens on `PORT || 3001` (`index.js:12`), exports `app` for Supertest (`index.js:50`), guarded by `require.main === module` (`index.js:44`).
- Central error middleware at `index.js:37-42`; root `GET /` info endpoint at `index.js:20-27`.

**(2) Module structure** (all under `apps/api/`)
- `index.js` — app bootstrap + route mounting + error handler.
- `lib/prisma.js` — Prisma client singleton. Uses **driver adapter** `@prisma/adapter-pg` + `pg.Pool` (`lib/prisma.js:3-4,18-22`); if `DATABASE_URL` starts with `prisma+postgres://` or `prisma://` it uses `accelerateUrl` instead (`:11-15`). Falls back to hardcoded `postgresql://postgres:postgres@localhost:5432/workplace_cloud` (`:19`). Caches client on `global` in non-prod (`:25-29`).
- `middleware/auth.js` — `authenticate` (JWT-first then base64-JSON fallback for legacy agents, `:29-43`; accepts `Authorization` or `x-access-token` header, `:12-15`; loads user + company from DB into `req.user`/`req.companyId`, `:49-59`) and `requireRole(...roles)` RBAC factory (`:67-77`). Exports `JWT_SECRET`.
- `routes/` — 5 routers (below). `prisma/` — schema only. `prisma.config.ts` — Prisma 7 config reading `DATABASE_URL`.

**(3) Routes registered** (`index.js:30-34`)
- `/api/health` → `routes/health.js`: `GET /` liveness (`:12`), `GET /auto-test` runs 4 self-diagnostics (JWT roundtrip, Prisma readiness, telemetry schema shape, memory) returning 200/503 (`:29-138`).
- `/api/auth` → `routes/auth.js`: `POST /register` (transactionally creates Company+Policy+ADMIN User, `:26-96`), `POST /login` (`:99-148`), `GET /me` (auth, `:151-183`). Tokens: 30d JWT + legacy base64 (`:10-23`).
- `/api/policies` → `routes/policies.js`: `GET /` (auth, merges company policy + user overrides, snake_case response, `:12-55`), `PUT /` (auth + ADMIN, upserts Policy and company geofence fields, `:61-117`).
- `/api/sync` → `routes/sync.js`: `POST /` (auth, ingests `{sessions, lockEvents, appUsage}` in one `prisma.$transaction`; updates user status from last lock event; upserts sessions/appUsage, create-if-absent lock events, `:11-136`).
- `/api/admin` → `routes/metrics.js`: `GET /metrics` (auth + ADMIN/MANAGER, aggregates company summary + top-5 apps + employee list, `:11-100`).

**(4) Database schema** — `prisma/schema.prisma` (139 lines), provider `postgresql`, generator `prisma-client-js`.
- Models: **Company** (`:12` — domain, officeWifiSsid, officeLat/Lng, officeGeofenceRadius), **User** (`:30` — email/password/role, status string, clockIn/Out, breakIntervalOverride, enforceScreenLockOverride, companyId FK), **Policy** (`:61` — 1:1 with Company via unique companyId; breakIntervalMinutes, enforceScreenLock Int 1/0, activeHoursStart/End), **SyncedSession** (`:73` — unique `[userId, localSessionId]`), **SyncedLockEvent** (`:93` — unique `[userId, localEventId]`), **SyncedAppUsage** (`:110` — unique `[userId, localUsageId]`), **TimeLog** (`:127`). Enum **Role** {ADMIN, MANAGER, EMPLOYEE} (`:55`).

**(5) TODOs / stubs / unfinished / notable gaps**
- **No Prisma migrations exist** — `prisma.config.ts:8-9` points to `prisma/migrations` but that directory does NOT exist; only `schema.prisma`. `db:generate` script exists (`package.json:9`) but no `db:migrate`/`db:push` script. Schema drift risk / no reproducible DB setup.
- **Hardcoded secret fallbacks** (security): `JWT_SECRET` defaults to `'workplace-monitor-cloud-secret-key-2026'` (`middleware/auth.js:4`); DB URL defaults to postgres:postgres localhost (`lib/prisma.js:19`). `.env` ships a real-looking `DATABASE_URL` with a base64 `api_key` (`prisma.config.ts`/`.env:12`).
- **Legacy base64 auth is an auth bypass surface**: `middleware/auth.js:34-43` accepts a raw base64 JSON as a valid token (no signature) — anyone can forge `{id, companyId}`. Deliberate backward-compat for desktop agents, but unsigned.
- **TimeLog model is orphaned** — defined in schema (`:127`) and related on User (`:45`) but no route reads/writes it (grep of routes shows no `prisma.timeLog` usage). Appears unused/reserved.
- **`User.status` is a free-form String, not an enum** (`schema.prisma:36`) — code compares against 'active'/'away'/'break'/'offline' (`metrics.js:38-40`, `sync.js:23`) with no DB-level constraint.
- **Role-check relies on DB role, not token**: `requireRole` reads `req.user.role` (`middleware/auth.js:72`) — fine, but `policies.js:74` and `metrics.js:13` use `req.companyId` while `policies.js GET` uses `req.user.companyId`; both set in middleware so consistent, but the two are implicitly coupled.
- No TODOs/FIXMEs/stubs in application source (all matches were in `node_modules` or the AI skill docs under `.agents/`). No disabled/comment-out routes found.

**(6) Test setup**
- Tests exist (2 files, run via `npm test` = `node test_routes.js && node test_e2e.js`, `package.json:10`). Framework is **supertest** + hand-rolled `test()` runner (no jest/mocha/vitest installed).
- `test_routes.js` (98 lines) — 8 smoke/contract tests: root, health, health auto-test, empty-body validation for register/login, and 401 checks for unauthenticated policies/sync/admin-metrics.
- `test_e2e.js` (289 lines) — 7 business-logic tests that **monkey-patch `prisma` methods** (e.g. `prisma.user.findUnique = ...`, `prisma.$transaction = ...`) rather than a real DB: register, login success/wrong-password, legacy-token policies, PUT policies, sync batch ingestion (counts upserts), admin metrics summary. Both call `process.exit` on completion (`test_e2e.js:281-285`).
- **No real DB integration tests**; no test for `GET /api/auth/me`, no negative RBAC (403) test, no Prisma against a live Postgres.

### Recommendation
Main agent should note the framework is Express 5 (not Fastify). Highest-value findings for a write-up: (a) missing `prisma/migrations` dir + no migrate script, (b) unsigned legacy-base64 auth fallback + hardcoded JWT secret default, (c) orphaned `TimeLog` model. If deeper detail is needed, next step is checking the sibling `apps/agent/server.js` (the desktop agent, ~1869+ lines) to see how it consumes these endpoints and the legacy token format.

### Not covered / Uncertain
- Did NOT inspect `apps/agent/` (only noted `server.js:1869` reference to db.js), other packages, or root `README.md`/monorepo config — out of the requested `apps/api` scope.
- Contents of `.agents/`, `.claude/`, `.windsurf/` were identified only as AI-tool skill documentation (Prisma skills); not read in depth — they are not runtime app code.
- `.env` DB URL/API key value was observed but not decoded/validated against a live DB.

---
[Exploration: Explore (auto) | 26567ms | 6 turns | 15 tools | 28262in/3620out tokens | status: completed]
</HYDRATION_REPORT>

CRITICAL: Write your final answer DIRECTLY from the findings above. Do NOT re-page files the sub-agent already covered (no whole-file skeleton/symbols/read on those paths). To confirm one specific cited line, a narrow sb_read_code range (<=40 lines) is allowed. Files the report did NOT cover stay fully readable — locate them with superbrain_listDirectory / superbrain_search instead of guessing.

---
**Explore coverage (harness):** opened 0 file(s) over 6 turn(s). listed but not opened: apps/api, apps/api/prisma, apps/api/.claude. Treat any subsystem this report does not explicitly cover as UNVERIFIED, not absent - confirm with a direct read or say what you could not verify.
