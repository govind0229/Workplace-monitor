# Workplace Monitor — Admin Dashboard (`apps/web`)

Next.js admin console for the Workplace Monitor platform. Talks to `apps/api` (default `http://localhost:3001`) using JWT auth.

## Features

- **Login** — admin authentication against `POST /api/auth/login`
- **Users** — list, create, deactivate/reactivate, role change, password reset
- **Policies** — company break interval, screen-lock enforcement, active hours, office Wi-Fi/geofence
- **Agents** — online/offline status via `lastSeen` heartbeats
- **Metrics** — company-level usage summary (`GET /api/admin/metrics`)

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run lint
npm run build
```

Set `NEXT_PUBLIC_API_URL` (or the configured env var) if the API is not on `:3001`.

## Notes

- Admin-only area — all writes require `ADMIN` role server-side.
- Policy changes propagate to agents within ~60s (agents poll `/api/policies`).
- See root `ARCHITECTURE.md` for the full system diagram.
