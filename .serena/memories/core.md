# Workplace Monitor Core Map

Top-level entry point for the Workplace-monitor multi-tenant productivity and wellness tracking application.

## Project Structure
- Client Application (Desktop agent and local dashboard):
  - Local backend: `server.js` (modularized with `routes/settings.js`, `routes/projects.js`)
  - Local SQLite database layer: `db.js` (utilizes WAL mode)
  - UI Front-end: `/public` directory (`index.html`, `app.js`, `style.css`, `wellbeing.js`)
  - Native tracking utilities:
    - macOS: `mac_utility.swift`
    - Windows: `win_utility/` (C# .NET Core app)
- Central Cloud SaaS Server:
  - Central backend: `cloud/server.js` (serves multi-tenant SQLite database, API endpoints, Admin Console portal)

## Core Invariants
- Multi-tenancy must be strictly enforced via `tenant_id` database scope isolation.
- Desktop clients connect to Cloud SaaS Server via the domain-resolved URL configured in the `CLOUD_API_URL` environment variable.
- Telemetry sync is incremental, checking unsynced local rows and updating cloud databases periodically.

## References
- Tech Stack details: `mem:tech_stack`
- Developer commands: `mem:suggested_commands`
- Code design patterns and conventions: `mem:conventions`
- Task checklist and completion: `mem:task_completion`