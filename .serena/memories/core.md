# Workplace Monitor Core Map

Top-level entry point for the Workplace-monitor multi-tenant productivity and wellness tracking application.

## Project Structure
- Client Application (Desktop agent and local dashboard) — lives under `apps/agent/`:
  - Local backend: `apps/agent/server.js` (modularized with `routes/settings.js`, `routes/projects.js`)
  - Controllers layer: `apps/agent/controllers/`
  - Services layer: `apps/agent/services/`
  - Local SQLite database layer: `apps/agent/db.js` (WAL mode)
  - UI Front-end: `apps/agent/public/` (`index.html`, `app.js`, `style.css`, `wellbeing.js`, `profile.html`, `profile.js`)
  - Native tracking utilities:
    - macOS: `apps/agent/mac_utility.swift` (compiled to `mac_utility`)
    - Windows: `apps/agent/win_utility/` (C# .NET Core app)
  - Launcher: `apps/agent/start.sh`
- Central Cloud SaaS Server — lives under `apps/agent/cloud/`:
  - Central backend: `apps/agent/cloud/server.js` (multi-tenant SQLite, API endpoints, Admin Console portal)

## Key Features
- Profile management: dedicated `profile.html` / `profile.js` page (moved from main dashboard)
- Wellbeing / break system: `wellbeing.js` with emoji-based activity picker, break popup, reminder intervals
- Scheduled working hours: `active_hours_start` / `active_hours_end` per tenant; overtime calculated dynamically
- macOS tracking: Swift utility (`mac_utility.swift`), #DeprecatedDeclaration warnings resolved

## Core Invariants
- Multi-tenancy must be strictly enforced via `tenant_id` database scope isolation.
- Desktop clients connect to Cloud SaaS Server via the domain-resolved URL configured in the `CLOUD_API_URL` environment variable.
- Telemetry sync is incremental, checking unsynced local rows and updating cloud databases periodically.

## References
- Tech Stack details: `mem:tech_stack`
- Developer commands: `mem:suggested_commands`
- Code design patterns and conventions: `mem:conventions`
- Task checklist and completion: `mem:task_completion`