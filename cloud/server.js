const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

const PORT = 3001;
const CLOUD_DB_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(CLOUD_DB_DIR)) {
    fs.mkdirSync(CLOUD_DB_DIR, { recursive: true });
}
const db = new Database(path.join(CLOUD_DB_DIR, 'cloud_db.sqlite'));
db.pragma('journal_mode = WAL');

// Initialize Cloud Enterprise Schema
db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT DEFAULT 'user', -- 'user', 'admin'
        status TEXT DEFAULT 'offline', -- 'active', 'away', 'break', 'offline'
        last_seen DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS policies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER UNIQUE, -- NULL if global policy
        break_interval_minutes INTEGER DEFAULT 30,
        enforce_screen_lock INTEGER DEFAULT 1,
        active_hours_start TEXT DEFAULT '09:00',
        active_hours_end TEXT DEFAULT '18:00',
        FOREIGN KEY(user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS synced_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        local_session_id INTEGER NOT NULL,
        date TEXT,
        start_time DATETIME,
        end_time DATETIME,
        total_seconds INTEGER,
        status TEXT,
        type TEXT,
        FOREIGN KEY(user_id) REFERENCES users(id),
        UNIQUE(user_id, local_session_id)
    );

    CREATE TABLE IF NOT EXISTS synced_lock_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        local_event_id INTEGER NOT NULL,
        local_session_id INTEGER NOT NULL,
        event_type TEXT,
        timestamp DATETIME,
        reason TEXT,
        FOREIGN KEY(user_id) REFERENCES users(id),
        UNIQUE(user_id, local_event_id)
    );

    CREATE TABLE IF NOT EXISTS synced_app_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        local_usage_id INTEGER NOT NULL,
        date TEXT,
        app_name TEXT,
        total_seconds INTEGER,
        FOREIGN KEY(user_id) REFERENCES users(id),
        UNIQUE(user_id, local_usage_id)
    );
`);

// Seed initial users if database is empty
const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
if (userCount === 0) {
    db.prepare('INSERT INTO users (email, password, name, role) VALUES (?, ?, ?, ?)').run(
        'admin@oozee.co.in', 'admin123', 'Admin Owner', 'admin'
    );
    db.prepare('INSERT INTO users (email, password, name, role) VALUES (?, ?, ?, ?)').run(
        'employee@oozee.co.in', 'user123', 'John Doe', 'user'
    );
    
    // Seed global policy (user_id = NULL)
    db.prepare('INSERT INTO policies (user_id, break_interval_minutes, enforce_screen_lock) VALUES (NULL, 30, 1)').run();
    console.log('[Seed] Database seeded with default users and global policies.');
}

// ── API 1: User Login ────────────────────────────────────────
app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body;
    try {
        const user = db.prepare('SELECT * FROM users WHERE email = ? AND password = ?').get(email, password);
        if (!user) {
            return res.status(401).json({ error: 'Invalid email or password' });
        }
        // Simplified token for demonstration (contains user metadata)
        const token = Buffer.from(JSON.stringify({ id: user.id, email: user.email, role: user.role })).toString('base64');
        
        // Update user status to online/active
        db.prepare("UPDATE users SET status = 'active', last_seen = datetime('now') WHERE id = ?").run(user.id);

        res.json({
            token,
            user: { id: user.id, email: user.email, name: user.name, role: user.role }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── API 2: Fetch Policies ────────────────────────────────────
app.get('/api/policies', (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    try {
        const userPayload = JSON.parse(Buffer.from(token, 'base64').toString('utf-8'));
        
        // Try user-specific policy first, fallback to global policy (user_id IS NULL)
        let policy = db.prepare('SELECT * FROM policies WHERE user_id = ?').get(userPayload.id);
        if (!policy) {
            policy = db.prepare('SELECT * FROM policies WHERE user_id IS NULL').get();
        }
        res.json(policy);
    } catch (err) {
        res.status(400).json({ error: 'Invalid token' });
    }
});

// ── API 3: Telemetry Sync ─────────────────────────────────────
app.post('/api/sync', (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    try {
        const userPayload = JSON.parse(Buffer.from(token, 'base64').toString('utf-8'));
        const userId = userPayload.id;
        const { sessions, lockEvents, appUsage } = req.body;

        db.transaction(() => {
            // Update last seen status
            let userStatus = 'active';
            if (lockEvents && lockEvents.length > 0) {
                const lastEvent = lockEvents[lockEvents.length - 1];
                userStatus = lastEvent.event_type === 'lock' ? 'away' : 'active';
            }
            db.prepare("UPDATE users SET status = ?, last_seen = datetime('now') WHERE id = ?").run(userStatus, userId);

            // Sync Sessions
            if (sessions) {
                const insertSession = db.prepare(`
                    INSERT INTO synced_sessions (user_id, local_session_id, date, start_time, end_time, total_seconds, status, type)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(user_id, local_session_id) DO UPDATE SET
                        end_time = excluded.end_time,
                        total_seconds = excluded.total_seconds,
                        status = excluded.status
                `);
                for (const s of sessions) {
                    insertSession.run(userId, s.id, s.date, s.start_time, s.end_time, s.total_seconds, s.status, s.type);
                }
            }

            // Sync Lock Events
            if (lockEvents) {
                const insertEvent = db.prepare(`
                    INSERT OR IGNORE INTO synced_lock_events (user_id, local_event_id, local_session_id, event_type, timestamp, reason)
                    VALUES (?, ?, ?, ?, ?, ?)
                `);
                for (const e of lockEvents) {
                    insertEvent.run(userId, e.id, e.session_id, e.event_type, e.timestamp, e.reason);
                }
            }

            // Sync App Usage
            if (appUsage) {
                const insertUsage = db.prepare(`
                    INSERT INTO synced_app_usage (user_id, local_usage_id, date, app_name, total_seconds)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(user_id, local_usage_id) DO UPDATE SET
                        total_seconds = excluded.total_seconds
                `);
                for (const u of appUsage) {
                    insertUsage.run(userId, u.id, u.date, u.app_name, u.total_seconds);
                }
            }
        })();

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── API 4: Admin Dashboard Metrics ────────────────────────────
app.get('/api/admin/metrics', (req, res) => {
    try {
        const users = db.prepare("SELECT id, name, email, status, last_seen FROM users WHERE role != 'admin'").all();
        const metrics = users.map(user => {
            const sessions = db.prepare('SELECT * FROM synced_sessions WHERE user_id = ?').all(user.id);
            const usage = db.prepare('SELECT * FROM synced_app_usage WHERE user_id = ?').all(user.id);
            
            const totalWorkSeconds = sessions
                .filter(s => s.type === 'manual')
                .reduce((acc, s) => acc + s.total_seconds, 0);
            
            const totalScreenTime = sessions.reduce((acc, s) => acc + s.total_seconds, 0);

            return {
                id: user.id,
                name: user.name,
                email: user.email,
                status: user.status,
                lastSeen: user.last_seen,
                totalWorkHours: (totalWorkSeconds / 3600).toFixed(1),
                totalScreenTime: (totalScreenTime / 3600).toFixed(1),
                appUsage: usage.slice(0, 5)
            };
        });
        
        // Fetch current global policy
        const globalPolicy = db.prepare('SELECT * FROM policies WHERE user_id IS NULL').get();

        res.json({ employees: metrics, globalPolicy });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── API 5: Admin Update Policy ────────────────────────────────
app.post('/api/admin/policies', (req, res) => {
    const { break_interval_minutes, enforce_screen_lock } = req.body;
    try {
        db.prepare(`
            UPDATE policies 
            SET break_interval_minutes = ?, enforce_screen_lock = ? 
            WHERE user_id IS NULL
        `).run(break_interval_minutes, enforce_screen_lock ? 1 : 0);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Embedded Admin Dashboard HTML Console ────────────────────
app.get('/admin', (req, res) => {
    res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>Oozee Cloud Admin Console</title>
    <style>
        :root {
            --bg: #0f172a;
            --surface: #1e293b;
            --border: #334155;
            --text: #f8fafc;
            --text-dim: #94a3b8;
            --primary: #8b5cf6;
            --secondary: #10b981;
            --danger: #ef4444;
        }
        body {
            background: var(--bg);
            color: var(--text);
            font-family: system-ui, -apple-system, sans-serif;
            margin: 0;
            padding: 30px;
        }
        .container {
            max-width: 1200px;
            margin: 0 auto;
            display: flex;
            flex-direction: column;
            gap: 30px;
        }
        header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px solid var(--border);
            padding-bottom: 20px;
        }
        h1 { margin: 0; font-weight: 800; font-size: 1.8rem; background: linear-gradient(135deg, #a78bfa, #10b981); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
        .grid {
            display: grid;
            grid-template-columns: 2fr 1fr;
            gap: 30px;
        }
        .card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 16px;
            padding: 24px;
        }
        h2 { margin-top: 0; font-size: 1.2rem; font-weight: 700; border-bottom: 1px solid var(--border); padding-bottom: 12px; }
        table {
            width: 100%;
            border-collapse: collapse;
        }
        th, td {
            text-align: left;
            padding: 12px;
            border-bottom: 1px solid var(--border);
        }
        th { color: var(--text-dim); font-size: 0.85rem; text-transform: uppercase; }
        .status-badge {
            display: inline-block;
            padding: 4px 8px;
            border-radius: 20px;
            font-size: 0.75rem;
            font-weight: 700;
        }
        .status-badge.active { background: rgba(16, 185, 129, 0.15); color: var(--secondary); }
        .status-badge.away { background: rgba(245, 158, 11, 0.15); color: #f59e0b; }
        .status-badge.offline { background: rgba(148, 163, 184, 0.15); color: var(--text-dim); }
        .form-group {
            margin-bottom: 20px;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        label { font-weight: 600; font-size: 0.9rem; color: var(--text-dim); }
        input[type="number"] {
            background: var(--bg);
            border: 1px solid var(--border);
            color: var(--text);
            padding: 10px;
            border-radius: 8px;
            font-size: 1rem;
        }
        button {
            background: var(--primary);
            color: var(--text);
            border: none;
            padding: 12px;
            border-radius: 8px;
            font-weight: 700;
            cursor: pointer;
            transition: opacity 0.2s;
        }
        button:hover { opacity: 0.9; }
    </style>
</head>
<body>
    <div class="container">
        <header>
            <h1>Oozee Enterprise Cloud Console</h1>
            <div>Logged in as: <strong>Admin Owner</strong></div>
        </header>

        <div class="grid">
            <!-- Employee Monitoring -->
            <div class="card">
                <h2>Active Employee Monitoring</h2>
                <table id="employeeTable">
                    <thead>
                        <tr>
                            <th>Name</th>
                            <th>Email</th>
                            <th>Live Status</th>
                            <th>Total Work Hours</th>
                            <th>Total Screen Time</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr><td colspan="5" style="text-align:center;color:var(--text-dim)">Loading active user data...</td></tr>
                    </tbody>
                </table>
            </div>

            <!-- Remote Policy Enforcement -->
            <div class="card">
                <h2>Corporate Policies</h2>
                <form id="policyForm">
                    <div class="form-group">
                        <label for="breakInterval">Mandatory Break Interval (minutes)</label>
                        <input type="number" id="breakInterval" min="10" max="180" value="30">
                    </div>
                    <div class="form-group" style="flex-direction:row;align-items:center;justify-content:space-between">
                        <label for="enforceLock">Enforce Screen Lock during Breaks</label>
                        <input type="checkbox" id="enforceLock" style="width:20px;height:20px" checked>
                    </div>
                    <button type="submit" style="width:100%">Deploy Policy to Laptops</button>
                </form>
            </div>
        </div>
    </div>

    <script>
        async function fetchMetrics() {
            try {
                const res = await fetch('/api/admin/metrics');
                const data = await res.json();
                
                // Populate Table
                const tbody = document.querySelector('#employeeTable tbody');
                tbody.innerHTML = '';
                if (data.employees.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center">No users synced yet</td></tr>';
                } else {
                    data.employees.forEach(emp => {
                        const tr = document.createElement('tr');
                        tr.innerHTML = \`
                            <td><strong>\${emp.name}</strong></td>
                            <td>\${emp.email}</td>
                            <td><span class="status-badge \${emp.status}">\${emp.status.toUpperCase()}</span></td>
                            <td>\${emp.totalWorkHours} hrs</td>
                            <td>\${emp.totalScreenTime} hrs</td>
                        \`;
                        tbody.appendChild(tr);
                    });
                }

                // Populate Policy Inputs
                if (data.globalPolicy) {
                    document.getElementById('breakInterval').value = data.globalPolicy.break_interval_minutes;
                    document.getElementById('enforceLock').checked = data.globalPolicy.enforce_screen_lock === 1;
                }
            } catch (err) {
                console.error('Failed to load metrics:', err);
            }
        }

        document.getElementById('policyForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const break_interval_minutes = parseInt(document.getElementById('breakInterval').value);
            const enforce_screen_lock = document.getElementById('enforceLock').checked;

            try {
                const res = await fetch('/api/admin/policies', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ break_interval_minutes, enforce_screen_lock })
                });
                if (res.ok) {
                    alert('Policy deployed successfully to all user laptops!');
                    fetchMetrics();
                }
            } catch (err) {
                alert('Failed to deploy policy: ' + err.message);
            }
        });

        // Poll metrics every 3 seconds
        fetchMetrics();
        setInterval(fetchMetrics, 3000);
    </script>
</body>
</html>
    `);
});

app.listen(PORT, () => {
    console.log(`Oozee Cloud Server running on http://localhost:${PORT}`);
    console.log(`Admin Console Dashboard accessible at http://localhost:${PORT}/admin`);
});
