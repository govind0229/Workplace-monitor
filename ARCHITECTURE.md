# Workplace Monitor — Architecture

Monorepo: `apps/api` (cloud), `apps/web` (dashboard), `apps/agent` (macOS agent), `apps/win-agent` (stub).

## System overview

```mermaid
flowchart TB
    subgraph Mac["macOS host"]
        Swift["Swift menu-bar app<br/>(mac_utility.swift, monitor.swift)<br/>lock/unlock · frontmost app · CoreLocation"]
        subgraph AgentNode["apps/agent — Node/Express :3000 (loopback only)"]
            SRV["server.js<br/>sessions · breaks · idle prompts · reports"]
            RT["routes/settings.js · routes/projects.js"]
            CSS["services/cloudSyncService.js<br/>push telemetry · pull policies (60s)"]
            SSS["services/statusSyncService.js<br/>Slack / Teams status"]
            DBJS["db.js — better-sqlite3-multiple-ciphers<br/>(SQLCipher encrypted)"]
        end
        KC["macOS Keychain<br/>dbEncryptionKey · authToken<br/>slackUserToken · teamsWebhookUrl"]
        DBF[("working_hours.db<br/>~/Library/Application Support/WorkingHours")]
    end

    subgraph Cloud["Cloud (Express :3001)"]
        API["apps/api — Express + Prisma"]
        direction TB
        AUTH["/api/auth · /api/profile"]
        POL["/api/policies · /api/admin"]
        SYNC["/api/sync · /api/me · /api/health"]
        PG[("PostgreSQL")]
    end

    Web["apps/web — Next.js admin dashboard"]
    Slack["Slack API"] & Teams["Teams webhook"]

    Swift -->|"poll /status, POST /event /app-heartbeat /location"| SRV
    SRV --> DBJS
    RT --> DBJS
    CSS --> DBJS
    DBJS -->|"SQLCipher key + auth token"| KC
    DBJS --> DBF
    CSS -->|"Bearer agentToken — POST /api/sync, GET /api/policies"| API
    SRV -->|"proxy /api/local/auth, /api/local/profile"| API
    SSS --> Slack
    SSS --> Teams
    Web -->|"JWT — auth, users, policies, metrics"| API
    API --> PG
```

## Agent internals (server.js)

```mermaid
flowchart LR
    subgraph Security["Request guard"]
        MW["helmet CSP → Host allowlist<br/>Origin / Sec-Fetch-Site check → 403"]
    end

    subgraph Endpoints["HTTP endpoints"]
        E1["/start /pause /stop<br/>session control"]
        E2["/event lock/unlock"]
        E3["/location geofence"]
        E4["/app-heartbeat<br/>app tracking + break verify"]
        E5["/status?consume<br/>native app poll"]
        E6["/respond-idle-prompt<br/>/dismiss-/snooze-break-reminder"]
        E7["reports: /reports /export-csv<br/>/ai-digest /wellness-report-data<br/>/app-usage-* /app-timeline"]
        E8["/api/local/* auth proxy<br/>/sync-* /cloud-* cloud control"]
    end

    subgraph Loops["Background"]
        BG["runBackgroundLoop<br/>5s active / 15s idle<br/>tick, break reminders, goal notify"]
        CS["runCloudSyncCycle<br/>every 60s + at 15s"]
        DB["updateDynamicBreak<br/>boot + every 24h"]
        TB["checkTimeBasedNotifications<br/>meal/slot reminders"]
    end

    NQ["notificationQueue (cap 100)<br/>consumed by native poll"]
    PR["pendingIdlePrompt · pendingBreakReminder<br/>in-memory state"]

    MW --> Endpoints
    E5 <-->|peek / shift| NQ
    BG --> NQ
    TB --> NQ
    E6 --> PR
    E4 -->|"break-cheat check: minIdle<15<br/>while paused → cancel + penalize"| E4
```

## Data model (local SQLite)

```mermaid
erDiagram
    sessions ||--o{ lock_events : has
    sessions ||--o{ breaks_history : has
    projects ||--o{ sessions : tags

    sessions {
        int id PK
        date date
        datetime start_time
        datetime end_time
        int total_seconds
        text status "active|paused|completed"
        text type "manual|automatic"
        int project_id FK
        int last_break_notify
        int snooze_until
        datetime last_tick
        int notified
    }
    lock_events {
        int id PK
        int session_id FK
        text event_type "lock_* unlock_* idle_respond_*"
        datetime timestamp
    }
    app_usage {
        int id PK
        date date
        text app_name
        int total_seconds
    }
    app_usage_timeline {
        int id PK
        datetime timestamp
        text app_name
        int duration_seconds
    }
    settings {
        text key PK
        text value
    }
    projects {
        int id PK
        text name
        text color
    }
    breaks_history {
        int id PK
        int session_id FK
        text status "offered|snoozed|started|completed|ignored"
    }
    sync_log {
        text table_name PK
        int last_synced_id
    }
    suggestion_history {
        int id PK
        text message_key
    }
```

## Secrets flow

```mermaid
sequenceDiagram
    participant U as User/UI
    participant A as agent :3000
    participant K as macOS Keychain
    participant S as SQLite (SQLCipher)
    participant C as cloud API

    boot->>A: module load
    A->>K: find dbEncryptionKey (stdin-safe writes)
    alt missing — legacy .db_key exists
        A->>K: migrate key
        A->>FS: delete .db_key
    end
    A->>S: open with key → rekey if plaintext

    U->>A: POST /api/local/auth (email,password)
    A->>C: POST /api/auth/login
    C-->>A: agentToken (JWT 90d)
    A->>K: store authToken (delete on logout)
    loop every 60s
        A->>C: POST /api/sync + GET /api/policies (Bearer)
    end
```

## Trust boundaries

```mermaid
flowchart LR
    subgraph Untrusted["Untrusted"]
        B["browser pages<br/>(rebind/CSRF blocked via Host+Origin+Sec-Fetch-Site)"]
        L["other local processes<br/>(no auth on loopback — accepted risk)"]
    end
    subgraph Loopback["Loopback :3000"]
        AG["agent server"]
    end
    subgraph Remote["Network"]
        CL["cloud API — needs HTTPS in prod"]
    end
    B --x AG
    L --> AG
    AG -->|"Bearer + TLS required for prod"| CL
```

## Deployment topology (target)

| Piece | Runs on | Notes |
|---|---|---|
| Swift + Node agent | each employee Mac | single install pkg; Win/Linux pending (Rust port planned) |
| api + Postgres | company server / cloud | needs HTTPS, rotated `JWT_SECRET` |
| web dashboard | same host as api | admin only, JWT auth |
