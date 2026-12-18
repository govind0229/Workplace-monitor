const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// Token secret — loaded from env or generated once per process
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

// Password helpers using Node built-in crypto (no native deps)
function hashPassword(plain) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(plain, salt, 64).toString('hex');
    return `${salt}:${hash}`;
}
function verifyPassword(plain, stored) {
    if (!stored || !stored.includes(':')) return false;
    const [salt, hash] = stored.split(':');
    try {
        const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
        return crypto.timingSafeEqual(Buffer.from(derived, 'hex'), Buffer.from(hash, 'hex'));
    } catch { return false; }
}

// Token helpers — HMAC-SHA256 signed, not bare base64
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
function signToken(payload) {
    const withExp = { ...payload, exp: Date.now() + TOKEN_TTL_MS };
    const data = Buffer.from(JSON.stringify(withExp)).toString('base64url');
    const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
    return `${data}.${sig}`;
}
function verifyToken(token) {
    if (!token) return null;
    const raw = token.startsWith('Bearer ') ? token.slice(7) : token;
    const dot = raw.lastIndexOf('.');
    if (dot === -1) return null;
    const data = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
    try {
        if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
        const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8'));
        if (payload.exp && Date.now() > payload.exp) return null;
        return payload;
    } catch { return null; }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: ['http://localhost:3000', 'app://localhost'] }));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ limit: '5mb', extended: true }));

// Rate limiters
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false });
app.use('/api/auth', authLimiter);
const syncLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });
app.use('/api/sync', syncLimiter);
const adminLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false });
app.use('/api/admin', adminLimiter);

// Request logging (4xx/5xx only)
app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        if (res.statusCode >= 400) {
            console.warn(`[Cloud] ${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
        }
    });
    next();
});

const PORT = process.env.PORT || 3001;
const CLOUD_DB_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(CLOUD_DB_DIR)) {
    fs.mkdirSync(CLOUD_DB_DIR, { recursive: true });
}
const db = new Database(path.join(CLOUD_DB_DIR, 'cloud_db.sqlite'));
db.pragma('journal_mode = WAL');

// Initialize Cloud Multi-Tenant Schema
db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        domain TEXT UNIQUE NOT NULL,
        logo_url TEXT,
        saml_enabled INTEGER DEFAULT 0,
        saml_entry_point TEXT,
        saml_issuer TEXT,
        saml_cert TEXT,
        office_wifi_ssid TEXT DEFAULT NULL,
        office_latitude REAL DEFAULT NULL,
        office_longitude REAL DEFAULT NULL,
        office_geofence_radius REAL DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT DEFAULT 'user', -- 'user', 'admin', 'superadmin'
        status TEXT DEFAULT 'offline', -- 'active', 'away', 'break', 'offline'
        clock_in_time TEXT,
        clock_out_time TEXT,
        last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(tenant_id) REFERENCES tenants(id)
    );

    CREATE TABLE IF NOT EXISTS policies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER UNIQUE,
        break_interval_minutes INTEGER DEFAULT 30,
        enforce_screen_lock INTEGER DEFAULT 1,
        active_hours_start TEXT DEFAULT '09:00',
        active_hours_end TEXT DEFAULT '18:00',
        FOREIGN KEY(tenant_id) REFERENCES tenants(id)
    );

    `);

// ── DB Migration: add active_hours columns if not present ─────
try { db.prepare('ALTER TABLE policies ADD COLUMN active_hours_start TEXT DEFAULT \'09:00\'').run(); } catch(e) {}
try { db.prepare('ALTER TABLE policies ADD COLUMN active_hours_end TEXT DEFAULT \'18:00\'').run(); } catch(e) {}

db.exec(`
    CREATE TABLE IF NOT EXISTS synced_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        local_session_id INTEGER NOT NULL,
        date TEXT,
        start_time DATETIME,
        end_time DATETIME,
        total_seconds INTEGER,
        status TEXT,
        type TEXT,
        FOREIGN KEY(tenant_id) REFERENCES tenants(id),
        FOREIGN KEY(user_id) REFERENCES users(id),
        UNIQUE(user_id, local_session_id)
    );

    CREATE TABLE IF NOT EXISTS synced_lock_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        local_event_id INTEGER NOT NULL,
        local_session_id INTEGER NOT NULL,
        event_type TEXT,
        timestamp DATETIME,
        reason TEXT,
        FOREIGN KEY(tenant_id) REFERENCES tenants(id),
        FOREIGN KEY(user_id) REFERENCES users(id),
        UNIQUE(user_id, local_event_id)
    );

    CREATE TABLE IF NOT EXISTS synced_app_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        local_usage_id INTEGER NOT NULL,
        date TEXT,
        app_name TEXT,
        total_seconds INTEGER,
        FOREIGN KEY(tenant_id) REFERENCES tenants(id),
        FOREIGN KEY(user_id) REFERENCES users(id),
        UNIQUE(user_id, local_usage_id)
    );
`);

// Migrations for new features (avatar photo, policy overrides)
try { db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE users ADD COLUMN break_interval_override INTEGER DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE users ADD COLUMN enforce_screen_lock_override INTEGER DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE users ADD COLUMN phone TEXT DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE users ADD COLUMN department TEXT DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE users ADD COLUMN job_title TEXT DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE tenants ADD COLUMN office_wifi_ssid TEXT DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE tenants ADD COLUMN office_latitude REAL DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE tenants ADD COLUMN office_longitude REAL DEFAULT NULL"); } catch(e){}
try { db.exec("ALTER TABLE tenants ADD COLUMN office_geofence_radius REAL DEFAULT NULL"); } catch(e){}

// Audit log table
db.exec(`CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER,
    admin_id INTEGER,
    admin_email TEXT,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`);

function auditLog(req, action, target, detail) {
    try {
        db.prepare('INSERT INTO audit_log (tenant_id, admin_id, admin_email, action, target, detail) VALUES (?,?,?,?,?,?)')
          .run(req.user.tenant_id || null, req.user.id, req.user.email, action, target || null, detail || null);
    } catch(e) {}
}

// Seed initial database
const tenantCount = db.prepare('SELECT COUNT(*) as count FROM tenants').get().count;
if (tenantCount === 0) {
    // 1. Seed Sandbox Tenants
    const t1 = db.prepare("INSERT INTO tenants (name, domain, office_wifi_ssid, office_latitude, office_longitude, office_geofence_radius) VALUES ('Oozee Software', 'oozee.co.in', 'Oozee-HQ', 37.7749, -122.4194, 200)").run();
    const t2 = db.prepare("INSERT INTO tenants (name, domain, logo_url, office_wifi_ssid, office_latitude, office_longitude, office_geofence_radius) VALUES ('Acme Corp Premium', 'acme.com', 'http://localhost:3000/logo.jpg', 'Acme-Guest', 37.7891, -122.4014, 150)").run();
    const t3 = db.prepare("INSERT INTO tenants (name, domain, office_wifi_ssid, office_latitude, office_longitude, office_geofence_radius) VALUES ('Initech Inc', 'initech.com', 'Initech-WiFi', 37.7682, -122.4411, 300)").run();

    // 2. Seed Tenant Policies
    db.prepare('INSERT INTO policies (tenant_id, break_interval_minutes, enforce_screen_lock) VALUES (?, 30, 1)').run(t1.lastInsertRowid);
    db.prepare('INSERT INTO policies (tenant_id, break_interval_minutes, enforce_screen_lock) VALUES (?, 45, 1)').run(t2.lastInsertRowid);
    db.prepare('INSERT INTO policies (tenant_id, break_interval_minutes, enforce_screen_lock) VALUES (?, 60, 0)').run(t3.lastInsertRowid);

    // 3. Seed Admin and User accounts
    const ins = db.prepare('INSERT INTO users (tenant_id, email, password, name, role) VALUES (?, ?, ?, ?, ?)');
    const insClk = db.prepare('INSERT INTO users (tenant_id, email, password, name, role, clock_in_time) VALUES (?, ?, ?, ?, ?, ?)');
    ins.run(t1.lastInsertRowid, 'superadmin@oozee.co.in', hashPassword('superadmin123'), 'Oozee Super Admin', 'superadmin');
    ins.run(t1.lastInsertRowid, 'admin@oozee.co.in', hashPassword('admin123'), 'Oozee Admin', 'admin');
    ins.run(t1.lastInsertRowid, 'employee@oozee.co.in', hashPassword('user123'), 'Danish Client', 'user');
    ins.run(t1.lastInsertRowid, 'james@oozee.co.in', hashPassword('user123'), 'James Bond', 'user');
    insClk.run(t1.lastInsertRowid, 'oliver@oozee.co.in', hashPassword('user123'), 'Oliver Twist', 'user', '08:25 AM');
    ins.run(t2.lastInsertRowid, 'admin@acme.com', hashPassword('admin123'), 'Acme Admin', 'admin');
    ins.run(t2.lastInsertRowid, 'employee@acme.com', hashPassword('user123'), 'Road Runner', 'user');
    ins.run(t3.lastInsertRowid, 'admin@initech.com', hashPassword('admin123'), 'Initech Admin', 'admin');
    ins.run(t3.lastInsertRowid, 'employee@initech.com', hashPassword('user123'), 'Peter Gibbons', 'user');

    console.log('[Multi-Tenant Seed] Database populated with initial tenants, policies, and users.');
}

// Helper: Parse and verify token
function getUserFromToken(token) {
    const payload = verifyToken(token);
    if (!payload) return null;
    return db.prepare('SELECT * FROM users WHERE id = ?').get(payload.id);
}

// Middleware: Require Admin or Superadmin role
function requireAdmin(req, res, next) {
    const authHeader = req.headers.authorization;
    const user = getUserFromToken(authHeader);
    if (!user || (user.role !== 'admin' && user.role !== 'superadmin')) {
        return res.status(401).json({ error: 'Unauthorized. Admin access required.' });
    }
    if (user.status === 'inactive') {
        return res.status(403).json({ error: 'This account has been deactivated' });
    }
    req.user = user;
    next();
}

// ── One-time migration: hash any plaintext passwords ──────────
(function migratePasswords() {
    const users = db.prepare("SELECT id, password FROM users").all();
    const update = db.prepare("UPDATE users SET password = ? WHERE id = ?");
    let count = 0;
    db.transaction(() => {
        for (const u of users) {
            if (u.password && !u.password.includes(':')) {
                update.run(hashPassword(u.password), u.id);
                count++;
            }
        }
    })();
    if (count > 0) console.log(`[Migration] Hashed ${count} plaintext password(s).`);
})();

// ── API 1: SAML SSO Check ────────────────────────────────────
app.post('/api/auth/saml/check', (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });

    const domain = email.split('@')[1];
    if (!domain) return res.status(400).json({ error: 'Invalid email domain' });

    try {
        const tenant = db.prepare('SELECT * FROM tenants WHERE domain = ?').get(domain);
        if (tenant) {
            return res.json({
                samlEnabled: tenant.saml_enabled === 1,
                ssoUrl: tenant.saml_enabled === 1 ? `/saml/sso?domain=${domain}&email=${encodeURIComponent(email)}` : null,
                companyLogo: tenant.logo_url || null,
                companyName: tenant.name
            });
        }
        res.json({ samlEnabled: false, companyLogo: null, companyName: null });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── SAML Identity Provider (IdP) SSO Mock Portal ──────────────
app.get('/saml/sso', (req, res) => {
    const { domain, email } = req.query;
    const tenant = db.prepare('SELECT * FROM tenants WHERE domain = ?').get(domain);
    if (!tenant) return res.status(404).send('Tenant not found');
    const escHtml = s => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

    res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>${escHtml(tenant.name)} - Single Sign-On Portal</title>
    <style>
        body { background: #f1f5f9; font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
        .sso-card { background: white; padding: 40px; border-radius: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); width: 360px; text-align: center; }
        h1 { font-size: 1.5rem; margin-bottom: 8px; color: #1e293b; }
        p { color: #64748b; font-size: 0.9rem; margin-bottom: 24px; }
        .logo { width: 64px; height: 64px; border-radius: 12px; background: #e2e8f0; margin: 0 auto 20px; display: flex; align-items: center; justify-content: center; font-weight: 700; color: #64748b; }
        .btn { background: #2563eb; color: white; border: none; padding: 12px 24px; border-radius: 8px; font-weight: 600; cursor: pointer; width: 100%; transition: background 0.2s; }
        .btn:hover { background: #1d4ed8; }
    </style>
</head>
<body>
    <div class="sso-card">
        <div class="logo">${escHtml(tenant.name.slice(0, 2).toUpperCase())}</div>
        <h1>${escHtml(tenant.name)} SSO</h1>
        <p>You are logging in as: <strong>${escHtml(email)}</strong> via corporate Identity Provider.</p>
        <form action="/api/auth/saml/callback" method="POST">
            <input type="hidden" name="email" value="${escHtml(email)}">
            <input type="hidden" name="domain" value="${escHtml(domain)}">
            <button type="submit" class="btn">Confirm SSO Authentication</button>
        </form>
    </div>
</body>
</html>
    `);
});

// ── SAML callback ───────────────────────────────────────────
app.post('/api/auth/saml/callback', (req, res) => {
    const { email, domain } = req.body;
    try {
        const tenant = db.prepare('SELECT * FROM tenants WHERE domain = ?').get(domain);
        if (!tenant) return res.status(400).send('Invalid SAML Assertion: Tenant mismatch');

        // Check if user exists in the tenant directory. If not, auto-provision (SAML JIT provisioning)
        let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (!user) {
            const defaultName = email.split('@')[0].replace('.', ' ');
            const insertUser = db.prepare('INSERT INTO users (tenant_id, email, password, name, role) VALUES (?, ?, ?, ?, ?)');
            const info = insertUser.run(tenant.id, email, hashPassword(require('crypto').randomBytes(32).toString('hex')), defaultName, 'user');
            user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
        }

        const token = signToken({ id: user.id, email: user.email, role: user.role, tenant_id: user.tenant_id });

        res.send(`
            <script>
                window.opener.postMessage({ samlToken: "${token}" }, "app://localhost");
                window.close();
            </script>
            <p>Authentication complete. You can close this window now.</p>
        `);
    } catch (err) {
        res.status(500).send('Authentication failed. Please try again.');
    }
});

// ── API 2: Standard Login (Fallback) ─────────────────────────
app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
    if (!EMAIL_RE.test(String(email))) return res.status(401).json({ error: 'Invalid email or password' });
    try {
        const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (!user || !verifyPassword(password, user.password)) {
            return res.status(401).json({ error: 'Invalid email or password' });
        }
        if (user.status === 'inactive') {
            return res.status(403).json({ error: 'This account has been deactivated by an administrator' });
        }
        const token = signToken({ id: user.id, email: user.email, role: user.role, tenant_id: user.tenant_id });
        db.prepare("UPDATE users SET status = 'active', last_seen = datetime('now') WHERE id = ?").run(user.id);
        res.json({
            token,
            user: { id: user.id, email: user.email, name: user.name, role: user.role, avatar_url: user.avatar_url || '', phone: user.phone || '', department: user.department || '', job_title: user.job_title || '' }
        });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 3: Fetch Policies ────────────────────────────────────
app.get('/api/policies', (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const user = getUserFromToken(token);
        if (!user) return res.status(401).json({ error: 'Invalid token' });
        const policy = db.prepare('SELECT * FROM policies WHERE tenant_id = ?').get(user.tenant_id);
        const tenant = db.prepare('SELECT office_wifi_ssid, office_latitude, office_longitude, office_geofence_radius FROM tenants WHERE id = ?').get(user.tenant_id);
        
        const policyPayload = {
            break_interval_minutes: policy ? policy.break_interval_minutes : 30,
            enforce_screen_lock: policy ? policy.enforce_screen_lock : 1,
            active_hours_start: policy ? (policy.active_hours_start || '09:00') : '09:00',
            active_hours_end: policy ? (policy.active_hours_end || '18:00') : '18:00',
            office_wifi_ssid: tenant ? tenant.office_wifi_ssid : null,
            office_latitude: tenant ? tenant.office_latitude : null,
            office_longitude: tenant ? tenant.office_longitude : null,
            office_geofence_radius: tenant ? tenant.office_geofence_radius : null
        };

        if (policyPayload) {
            if (user.break_interval_override !== null && user.break_interval_override !== undefined) {
                policyPayload.break_interval_minutes = user.break_interval_override;
            }
            if (user.enforce_screen_lock_override !== null && user.enforce_screen_lock_override !== undefined) {
                policyPayload.enforce_screen_lock = user.enforce_screen_lock_override;
            }
        }
        res.json(policyPayload);
    } catch (err) {
        res.status(400).json({ error: 'Invalid token' });
    }
});

// ── API 4: Telemetry Sync ─────────────────────────────────────
app.post('/api/sync', (req, res) => {
    const token = req.headers.authorization;
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    try {
        const user = getUserFromToken(token);
        if (!user) return res.status(401).json({ error: 'Invalid token: user not found' });
        const tenantId = user.tenant_id;
        const userId = user.id;
        const { sessions, lockEvents, appUsage } = req.body;

        if ((sessions && sessions.length > 500) || (lockEvents && lockEvents.length > 500) || (appUsage && appUsage.length > 500)) {
            return res.status(400).json({ error: 'Payload too large: max 500 items per array' });
        }

        db.transaction(() => {
            let userStatus = 'active';
            if (lockEvents && lockEvents.length > 0) {
                const lastEvent = lockEvents[lockEvents.length - 1];
                userStatus = lastEvent.event_type === 'lock' ? 'away' : 'active';
            }
            db.prepare("UPDATE users SET status = ?, last_seen = datetime('now') WHERE id = ?").run(userStatus, userId);

            if (sessions) {
                const insertSession = db.prepare(`
                    INSERT INTO synced_sessions (tenant_id, user_id, local_session_id, date, start_time, end_time, total_seconds, status, type)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(user_id, local_session_id) DO UPDATE SET
                        end_time = excluded.end_time,
                        total_seconds = excluded.total_seconds,
                        status = excluded.status
                `);
                for (const s of sessions) {
                    insertSession.run(tenantId, userId, s.id, s.date, s.start_time, s.end_time, s.total_seconds, s.status, s.type);
                }
            }

            if (lockEvents) {
                const insertEvent = db.prepare(`
                    INSERT OR IGNORE INTO synced_lock_events (tenant_id, user_id, local_event_id, local_session_id, event_type, timestamp, reason)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                `);
                for (const e of lockEvents) {
                    insertEvent.run(tenantId, userId, e.id, e.session_id, e.event_type, e.timestamp, e.reason);
                }
            }

            if (appUsage) {
                const insertUsage = db.prepare(`
                    INSERT INTO synced_app_usage (tenant_id, user_id, local_usage_id, date, app_name, total_seconds)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(user_id, local_usage_id) DO UPDATE SET
                        total_seconds = excluded.total_seconds
                `);
                for (const u of appUsage) {
                    const appName = String(u.app_name || 'Unknown').slice(0, 255);
                    const totalSec = Math.min(Math.max(parseInt(u.total_seconds) || 0, 0), 86400);
                    insertUsage.run(tenantId, userId, u.id, u.date, appName, totalSec);
                }
            }
        })();

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 5: Fetch Tenant Settings & Metrics ───────────────────
app.get('/api/admin/metrics', requireAdmin, (req, res) => {
    let tenantId;
    if (req.user.role === 'admin') {
        tenantId = req.user.tenant_id;
    } else {
        const tenantIdParam = req.query.tenant_id;
        tenantId = tenantIdParam ? parseInt(tenantIdParam) : null;
        if (!tenantId) {
            const firstTenant = db.prepare('SELECT id FROM tenants ORDER BY id ASC LIMIT 1').get();
            tenantId = firstTenant ? firstTenant.id : 1;
        }
    }

    try {
        const tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
        const policy = db.prepare('SELECT * FROM policies WHERE tenant_id = ?').get(tenantId);
        const employees = db.prepare("SELECT id, name, email, status, clock_in_time, clock_out_time, last_seen, avatar_url, break_interval_override, enforce_screen_lock_override FROM users WHERE tenant_id = ? AND role != 'admin' AND role != 'superadmin'").all(tenantId);

        function formatDuration(sec) {
            if (!sec || sec < 0) return '0m';
            const hrs = Math.floor(sec / 3600);
            const mins = Math.floor((sec % 3600) / 60);
            return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
        }
        function formatTime(ts) {
            if (!ts) return '09:00 AM';
            const d = new Date(ts.replace(' ', 'T'));
            if (isNaN(d.getTime())) return ts;
            let hrs = d.getHours();
            const mins = d.getMinutes().toString().padStart(2, '0');
            const ampm = hrs >= 12 ? 'PM' : 'AM';
            hrs = hrs % 12 || 12;
            return `${hrs.toString().padStart(2, '0')}:${mins} ${ampm}`;
        }

        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().split('T')[0];

        const employeeMetrics = employees.map(emp => {
            const sessions = db.prepare("SELECT * FROM synced_sessions WHERE user_id = ? AND date >= ?").all(emp.id, thirtyDaysAgo);
            const usage = db.prepare('SELECT app_name, SUM(total_seconds) as total_seconds FROM synced_app_usage WHERE user_id = ? GROUP BY app_name ORDER BY total_seconds DESC LIMIT 10').all(emp.id);

            const totalWorkSeconds = sessions
                .filter(s => s.type === 'manual')
                .reduce((acc, s) => acc + s.total_seconds, 0);

            const totalScreenTime = sessions.reduce((acc, s) => acc + s.total_seconds, 0);
            const focusPct = totalScreenTime > 0 ? Math.min(100, Math.round((totalWorkSeconds / totalScreenTime) * 100)) : 70;

            // Calculate timeline segments
            const lastSession = db.prepare('SELECT MAX(date) as last_date FROM synced_sessions WHERE user_id = ?').get(emp.id);
            const targetDate = lastSession && lastSession.last_date ? lastSession.last_date : new Date().toISOString().split('T')[0];

            const daySessions = db.prepare('SELECT * FROM synced_sessions WHERE user_id = ? AND date = ? ORDER BY start_time ASC').all(emp.id, targetDate);
            const dayLockEvents = db.prepare('SELECT * FROM synced_lock_events WHERE user_id = ? AND date(timestamp) = ? ORDER BY timestamp ASC').all(emp.id, targetDate);

            let timelineSegments = [];
            if (daySessions.length > 0) {
                let minTime = null;
                let maxTime = null;
                daySessions.forEach(s => {
                    const sStart = new Date(s.start_time.replace(' ', 'T')).getTime();
                    const sEnd = new Date((s.end_time || s.start_time).replace(' ', 'T')).getTime();
                    if (!minTime || sStart < minTime) minTime = sStart;
                    if (!maxTime || sEnd > maxTime) maxTime = sEnd;
                });

                if (minTime && maxTime && maxTime > minTime) {
                    const intervals = [];
                    daySessions.forEach(s => {
                        intervals.push({
                            start: new Date(s.start_time.replace(' ', 'T')).getTime(),
                            end: new Date((s.end_time || s.start_time).replace(' ', 'T')).getTime(),
                            type: s.type === 'manual' ? 'focus' : 'private',
                            title: (s.type === 'manual' ? 'Focus Block' : 'Private Block') + `: ${formatDuration(s.total_seconds)} (${formatTime(s.start_time)} - ${formatTime(s.end_time)})`
                        });
                    });

                    let lastLock = null;
                    dayLockEvents.forEach(evt => {
                        if (evt.event_type.startsWith('lock')) {
                            lastLock = evt;
                        } else if (evt.event_type === 'unlock' && lastLock) {
                            const start = new Date(lastLock.timestamp.replace(' ', 'T')).getTime();
                            const end = new Date(evt.timestamp.replace(' ', 'T')).getTime();
                            const durationSec = Math.round((end - start) / 1000);
                            const isWellnessBreak = lastLock.reason && !lastLock.reason.includes('idle') && !lastLock.reason.includes('unknown') && !lastLock.reason.includes('away');
                            intervals.push({
                                start,
                                end,
                                type: isWellnessBreak ? 'break' : 'idle',
                                title: (isWellnessBreak ? `Wellness Break (${lastLock.reason})` : 'Idle Block') + `: ${formatDuration(durationSec)} (${formatTime(lastLock.timestamp)} - ${formatTime(evt.timestamp)})`
                            });
                            lastLock = null;
                        }
                    });

                    const binSize = 60 * 1000;
                    const numBins = Math.ceil((maxTime - minTime) / binSize);
                    const bins = new Array(numBins).fill('other');
                    const binTitles = new Array(numBins).fill('Other time');

                    const getPriority = (type) => {
                        if (type === 'focus') return 1;
                        if (type === 'private') return 2;
                        if (type === 'idle') return 3;
                        if (type === 'break') return 4;
                        return 0;
                    };

                    intervals.forEach(inv => {
                        const startBin = Math.max(0, Math.floor((inv.start - minTime) / binSize));
                        const endBin = Math.min(numBins - 1, Math.floor((inv.end - minTime) / binSize));
                        for (let i = startBin; i <= endBin; i++) {
                            if (getPriority(inv.type) > getPriority(bins[i])) {
                                bins[i] = inv.type === 'break' ? 'private' : inv.type;
                                binTitles[i] = inv.title;
                            }
                        }
                    });

                    const segments = [];
                    let currentSegment = null;
                    for (let i = 0; i < numBins; i++) {
                        const type = bins[i];
                        const title = binTitles[i];
                        if (!currentSegment || currentSegment.type !== type) {
                            if (currentSegment) {
                                segments.push(currentSegment);
                            }
                            currentSegment = {
                                type,
                                count: 1,
                                titles: new Set([title])
                            };
                        } else {
                            currentSegment.count++;
                            currentSegment.titles.add(title);
                        }
                    }
                    if (currentSegment) {
                        segments.push(currentSegment);
                    }

                    timelineSegments = segments.map(seg => {
                        const width = ((seg.count / numBins) * 100).toFixed(1);
                        const title = Array.from(seg.titles).filter(t => t !== 'Other time').join(' | ') || 'Other Session Time';
                        return {
                            type: seg.type,
                            width: parseFloat(width),
                            title
                        };
                    });
                }
            }

            if (timelineSegments.length === 0) {
                timelineSegments.push({
                    type: 'other',
                    width: 100,
                    title: 'No activity recorded today'
                });
            }

            return {
                id: emp.id,
                name: emp.name,
                email: emp.email,
                status: emp.status,
                clockIn: emp.clock_in_time,
                clockOut: emp.clock_out_time,
                lastSeen: emp.last_seen,
                avatar_url: emp.avatar_url,
                break_interval_override: emp.break_interval_override,
                enforce_screen_lock_override: emp.enforce_screen_lock_override,
                totalWorkHours: (totalWorkSeconds / 3600).toFixed(1),
                totalScreenTime: (totalScreenTime / 3600).toFixed(1),
                focusPct,
                appUsage: usage.slice(0, 5),
                timelineSegments
            };
        });

        let tenantList = [];
        if (req.user.role === 'superadmin') {
            tenantList = db.prepare('SELECT id, name, domain FROM tenants').all();
        } else {
            tenantList = [ { id: tenant.id, name: tenant.name, domain: tenant.domain } ];
        }

        // Compute scheduled work hours from policy active hours window
        let scheduledHours = 8.0;
        if (policy && policy.active_hours_start && policy.active_hours_end) {
            const [sh, sm] = policy.active_hours_start.split(':').map(Number);
            const [eh, em] = policy.active_hours_end.split(':').map(Number);
            scheduledHours = Math.max(1, ((eh * 60 + em) - (sh * 60 + sm)) / 60);
        }

        res.json({
            tenant,
            policy,
            employees: employeeMetrics,
            tenants: tenantList,
            role: req.user.role,
            scheduledHours,
            admin: {
                id: req.user.id,
                name: req.user.name,
                email: req.user.email,
                avatar_url: req.user.avatar_url
            }
        });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 5.5: Save Tenant Branding Geofence ────────────────────
app.put('/api/admin/branding', requireAdmin, (req, res) => {
    let tenantId;
    if (req.user.role === 'admin') {
        tenantId = req.user.tenant_id;
    } else {
        tenantId = req.body.tenant_id ? parseInt(req.body.tenant_id) : req.user.tenant_id;
    }
    const { office_wifi_ssid, office_latitude, office_longitude, office_geofence_radius } = req.body;
    const lat = office_latitude !== undefined && office_latitude !== '' ? parseFloat(office_latitude) : null;
    const lng = office_longitude !== undefined && office_longitude !== '' ? parseFloat(office_longitude) : null;
    const radius = office_geofence_radius !== undefined && office_geofence_radius !== '' ? parseFloat(office_geofence_radius) : null;
    if (lat !== null && (isNaN(lat) || lat < -90 || lat > 90)) return res.status(400).json({ error: 'Invalid latitude' });
    if (lng !== null && (isNaN(lng) || lng < -180 || lng > 180)) return res.status(400).json({ error: 'Invalid longitude' });
    if (radius !== null && (isNaN(radius) || radius < 50 || radius > 10000)) return res.status(400).json({ error: 'Geofence radius must be 50..10000 meters' });
    if (office_wifi_ssid && String(office_wifi_ssid).length > 64) return res.status(400).json({ error: 'WiFi SSID too long' });
    try {
        db.prepare(`
            UPDATE tenants
            SET office_wifi_ssid = ?, office_latitude = ?, office_longitude = ?, office_geofence_radius = ?
            WHERE id = ?
        `).run(
            office_wifi_ssid || null,
            lat,
            lng,
            radius,
            tenantId
        );
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 6: Save Tenant Settings (Logo & SAML) ─────────────────
app.post('/api/admin/tenant/settings', requireAdmin, (req, res) => {
    let { tenant_id, company_name, company_domain, logo_url, saml_enabled, saml_entry_point, saml_issuer, saml_cert } = req.body;
    if (req.user.role === 'admin') {
        tenant_id = req.user.tenant_id;
    }
    if (company_name !== undefined && String(company_name).trim().length < 2) {
        return res.status(400).json({ error: 'company_name must be at least 2 characters' });
    }
    try {
        if (company_domain) {
            const domainConflict = db.prepare('SELECT id FROM tenants WHERE domain = ? AND id != ?').get(company_domain, tenant_id);
            if (domainConflict) {
                return res.status(400).json({ error: 'Company domain is already registered to another tenant.' });
            }
        }

        db.prepare(`
            UPDATE tenants
            SET name = ?, domain = ?, logo_url = ?, saml_enabled = ?, saml_entry_point = ?, saml_issuer = ?, saml_cert = ?
            WHERE id = ?
        `).run(company_name ? String(company_name).trim() : null, company_domain ? String(company_domain).trim() : null, logo_url || '', saml_enabled ? 1 : 0, saml_entry_point || '', saml_issuer || '', saml_cert || '', tenant_id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 7: Update Tenant Policy ──────────────────────────────
app.post('/api/admin/policies', requireAdmin, (req, res) => {
    let { tenant_id, break_interval_minutes, enforce_screen_lock, active_hours_start, active_hours_end } = req.body;
    if (req.user.role === 'admin') {
        tenant_id = req.user.tenant_id;
    }
    const breakMins = parseInt(break_interval_minutes);
    if (!breakMins || breakMins < 1 || breakMins > 480) {
        return res.status(400).json({ error: 'break_interval_minutes must be between 1 and 480' });
    }
    const TIME_RE = /^\d{2}:\d{2}$/;
    const startHours = active_hours_start || '09:00';
    const endHours = active_hours_end || '18:00';
    if (!TIME_RE.test(startHours) || !TIME_RE.test(endHours)) {
        return res.status(400).json({ error: 'active_hours must be HH:MM format' });
    }
    try {
        db.prepare(`
            INSERT INTO policies (tenant_id, break_interval_minutes, enforce_screen_lock, active_hours_start, active_hours_end)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(tenant_id) DO UPDATE SET
                break_interval_minutes = excluded.break_interval_minutes,
                enforce_screen_lock = excluded.enforce_screen_lock,
                active_hours_start = excluded.active_hours_start,
                active_hours_end = excluded.active_hours_end
        `).run(tenant_id, breakMins, enforce_screen_lock ? 1 : 0, startHours, endHours);
        auditLog(req, 'policy_updated', `tenant:${tenant_id}`, `Break ${breakMins}min, lock=${enforce_screen_lock ? 1 : 0}, hours ${startHours}-${endHours}`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 8: Create Employee User ────────────────────────────────
app.post('/api/admin/users', requireAdmin, (req, res) => {
    let { name, email, password, tenant_id, break_interval_override, enforce_screen_lock_override, avatar_url } = req.body;
    if (req.user.role === 'admin') {
        tenant_id = req.user.tenant_id;
    }
    if (!name || !email || !password || !tenant_id) {
        return res.status(400).json({ error: 'Name, email, password, and tenant ID are required.' });
    }
    if (!EMAIL_RE.test(String(email))) {
        return res.status(400).json({ error: 'Invalid email address.' });
    }
    if (String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const breakVal = break_interval_override !== undefined && break_interval_override !== null ? parseInt(break_interval_override) : null;
    const lockVal = enforce_screen_lock_override !== undefined && enforce_screen_lock_override !== null ? parseInt(enforce_screen_lock_override) : null;
    try {
        const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existing) {
            return res.status(400).json({ error: 'User with this email already exists.' });
        }
        db.prepare('INSERT INTO users (tenant_id, name, email, password, role, break_interval_override, enforce_screen_lock_override, avatar_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(tenant_id, name, email, hashPassword(password), 'user', breakVal, lockVal, avatar_url || '');
        auditLog(req, 'user_created', email, `Created account for ${name}`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 8a: List All Tenants (superadmin only) ────────────────
app.get('/api/admin/tenants', requireAdmin, (req, res) => {
    if (req.user.role !== 'superadmin') return res.status(403).json({ error: 'Superadmin only' });
    try {
        const tenants = db.prepare('SELECT id, name, domain, saml_enabled, logo_url FROM tenants ORDER BY name').all();
        const result = tenants.map(t => {
            const userCount = db.prepare("SELECT COUNT(*) as n FROM users WHERE tenant_id = ? AND role NOT IN ('admin','superadmin')").get(t.id).n;
            const adminCount = db.prepare("SELECT COUNT(*) as n FROM users WHERE tenant_id = ? AND role = 'admin'").get(t.id).n;
            const lastSeen = db.prepare("SELECT MAX(last_seen) as ls FROM users WHERE tenant_id = ?").get(t.id).ls;
            const activeNow = db.prepare("SELECT COUNT(*) as n FROM users WHERE tenant_id = ? AND status = 'active'").get(t.id).n;
            return { ...t, userCount, adminCount, lastSeen, activeNow };
        });
        res.json({ tenants: result });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 8a2: Create Tenant (superadmin only) ──────────────────
app.post('/api/admin/tenants', requireAdmin, (req, res) => {
    if (req.user.role !== 'superadmin') return res.status(403).json({ error: 'Superadmin only' });
    const { name, domain, adminEmail, adminPassword, adminName } = req.body;
    if (!name || String(name).trim().length < 2) return res.status(400).json({ error: 'name must be at least 2 characters' });
    if (!domain || !String(domain).trim()) return res.status(400).json({ error: 'domain is required' });
    if (!adminEmail || !EMAIL_RE.test(String(adminEmail))) return res.status(400).json({ error: 'Valid adminEmail is required' });
    if (!adminPassword || String(adminPassword).length < 8) return res.status(400).json({ error: 'adminPassword must be at least 8 characters' });
    try {
        const existing = db.prepare('SELECT id FROM tenants WHERE name = ?').get(String(name).trim());
        if (existing) return res.status(409).json({ error: 'A tenant with that name already exists' });
        const domainExisting = db.prepare('SELECT id FROM tenants WHERE domain = ?').get(String(domain).trim());
        if (domainExisting) return res.status(409).json({ error: 'A tenant with that domain already exists' });
        const result = db.transaction(() => {
            const t = db.prepare('INSERT INTO tenants (name, domain) VALUES (?, ?)').run(String(name).trim(), String(domain).trim());
            const tenantId = t.lastInsertRowid;
            db.prepare('INSERT INTO policies (tenant_id, break_interval_minutes, enforce_screen_lock) VALUES (?, 30, 1)').run(tenantId);
            const hashed = hashPassword(String(adminPassword));
            db.prepare('INSERT INTO users (tenant_id, name, email, password, role) VALUES (?, ?, ?, ?, ?)').run(tenantId, adminName ? String(adminName).trim() : 'Admin', String(adminEmail).toLowerCase().trim(), hashed, 'admin');
            return { id: tenantId, name: String(name).trim() };
        })();
        auditLog(req, 'user_created', adminEmail, `Created tenant: ${result.name}`);
        res.status(201).json({ tenant: result });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 8b: List Users ─────────────────────────────────────────
app.get('/api/admin/users', requireAdmin, (req, res) => {
    let tenantId = req.user.role === 'admin' ? req.user.tenant_id : (req.query.tenant_id ? parseInt(req.query.tenant_id) : null);
    try {
        const query = tenantId
            ? "SELECT id, name, email, role, status, avatar_url, last_seen, break_interval_override, enforce_screen_lock_override FROM users WHERE tenant_id = ? AND role NOT IN ('admin','superadmin') ORDER BY name"
            : "SELECT id, name, email, role, status, avatar_url, last_seen, break_interval_override, enforce_screen_lock_override FROM users WHERE role NOT IN ('admin','superadmin') ORDER BY name";
        const users = tenantId ? db.prepare(query).all(tenantId) : db.prepare(query).all();
        res.json({ users });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 9: Update Employee User ────────────────────────────────
app.put('/api/admin/users/:id', requireAdmin, (req, res) => {
    const userId = parseInt(req.params.id);
    let { name, email, password, tenant_id, break_interval_override, enforce_screen_lock_override, avatar_url } = req.body;
    // Always enforce tenant from token for admin; superadmin may specify tenant_id via body
    if (req.user.role === 'admin') {
        tenant_id = req.user.tenant_id;
    } else {
        tenant_id = tenant_id ? parseInt(tenant_id) : null;
    }
    const breakVal = break_interval_override !== undefined && break_interval_override !== null ? parseInt(break_interval_override) : null;
    const lockVal = enforce_screen_lock_override !== undefined && enforce_screen_lock_override !== null ? parseInt(enforce_screen_lock_override) : null;
    try {
        const existingUser = db.prepare('SELECT tenant_id FROM users WHERE id = ?').get(userId);
        if (!existingUser) {
            return res.status(404).json({ error: 'User not found.' });
        }
        // For superadmin: if tenant_id specified, verify it matches target user's tenant
        if (tenant_id !== null && existingUser.tenant_id !== tenant_id) {
            return res.status(403).json({ error: 'Unauthorized user access.' });
        }

        if (name !== undefined && !String(name).trim()) {
            return res.status(400).json({ error: 'Name cannot be empty' });
        }
        if (email) {
            if (!EMAIL_RE.test(String(email))) {
                return res.status(400).json({ error: 'Invalid email address' });
            }
            const conflict = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, userId);
            if (conflict) {
                return res.status(400).json({ error: 'Another user with this email already exists.' });
            }
        }

        const current = db.prepare('SELECT name, email, avatar_url FROM users WHERE id = ?').get(userId);
        const finalName = name !== undefined ? String(name).trim() : current.name;
        const finalEmail = email !== undefined ? email : current.email;
        const finalAvatar = avatar_url !== undefined ? (avatar_url || '') : (current.avatar_url || '');

        if (password) {
            if (String(password).length < 8) {
                return res.status(400).json({ error: 'Password must be at least 8 characters' });
            }
            db.prepare('UPDATE users SET name = ?, email = ?, password = ?, break_interval_override = ?, enforce_screen_lock_override = ?, avatar_url = ? WHERE id = ?')
                .run(finalName, finalEmail, hashPassword(password), breakVal, lockVal, finalAvatar, userId);
        } else {
            db.prepare('UPDATE users SET name = ?, email = ?, break_interval_override = ?, enforce_screen_lock_override = ?, avatar_url = ? WHERE id = ?')
                .run(finalName, finalEmail, breakVal, lockVal, finalAvatar, userId);
        }
        auditLog(req, 'user_updated', email || String(userId), `Updated account for ${name}`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 10: Delete Employee User ───────────────────────────────
app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
    const userId = parseInt(req.params.id);
    let tenant_id = req.user.tenant_id;
    try {
        const existingUser = db.prepare('SELECT tenant_id FROM users WHERE id = ?').get(userId);
        if (!existingUser) {
            return res.status(404).json({ error: 'User not found.' });
        }
        if (req.user.role === 'admin' && existingUser.tenant_id !== tenant_id) {
            return res.status(403).json({ error: 'Unauthorized user access.' });
        }

        const targetUser = db.prepare('SELECT name, email FROM users WHERE id = ?').get(userId);
        db.transaction(() => {
            db.prepare('DELETE FROM synced_sessions WHERE user_id = ?').run(userId);
            db.prepare('DELETE FROM synced_lock_events WHERE user_id = ?').run(userId);
            db.prepare('DELETE FROM synced_app_usage WHERE user_id = ?').run(userId);
            db.prepare('DELETE FROM users WHERE id = ?').run(userId);
        })();
        auditLog(req, 'user_deleted', targetUser ? targetUser.email : String(userId), targetUser ? `Deleted ${targetUser.name}` : null);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 10a: Deactivate / Reactivate Employee User ────────────
app.put('/api/admin/users/:id/status', requireAdmin, (req, res) => {
    const userId = parseInt(req.params.id);
    const { active } = req.body;
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'active (boolean) is required' });
    const newStatus = active ? 'active' : 'inactive';
    try {
        const existing = db.prepare('SELECT tenant_id, email, name FROM users WHERE id = ?').get(userId);
        if (!existing) return res.status(404).json({ error: 'User not found.' });
        if (req.user.role === 'admin' && existing.tenant_id !== req.user.tenant_id) {
            return res.status(403).json({ error: 'Unauthorized user access.' });
        }
        db.prepare("UPDATE users SET status = ? WHERE id = ?").run(newStatus, userId);
        auditLog(req, active ? 'user_activated' : 'user_deactivated', existing.email, `${active ? 'Activated' : 'Deactivated'} ${existing.name}`);
        res.json({ success: true, status: newStatus });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 10b: Reset Employee Password ─────────────────────────
app.put('/api/admin/users/:id/password', requireAdmin, (req, res) => {
    const userId = parseInt(req.params.id);
    const { newPassword } = req.body;
    if (!newPassword || String(newPassword).length < 8) {
        return res.status(400).json({ error: 'newPassword must be at least 8 characters' });
    }
    try {
        const existing = db.prepare('SELECT tenant_id, email, name FROM users WHERE id = ?').get(userId);
        if (!existing) return res.status(404).json({ error: 'User not found.' });
        if (req.user.role === 'admin' && existing.tenant_id !== req.user.tenant_id) {
            return res.status(403).json({ error: 'Unauthorized user access.' });
        }
        const hashed = hashPassword(String(newPassword));
        db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashed, userId);
        auditLog(req, 'user_updated', existing.email, `Password reset for ${existing.name}`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 11: Update Admin Profile Settings ─────────────────────
app.put('/api/admin/profile', requireAdmin, (req, res) => {
    const adminId = req.user.id;
    let { name, email, password, avatar_url } = req.body;
    if (name !== undefined && !String(name).trim()) {
        return res.status(400).json({ error: 'Name cannot be empty' });
    }
    if (email && !EMAIL_RE.test(String(email))) {
        return res.status(400).json({ error: 'Invalid email address' });
    }
    if (password && String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    try {
        if (email) {
            const conflict = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, adminId);
            if (conflict) {
                return res.status(400).json({ error: 'Another user with this email already exists.' });
            }
        }
        
        if (password) {
            db.prepare('UPDATE users SET name = ?, email = ?, password = ?, avatar_url = ? WHERE id = ?')
                .run(name, email, hashPassword(password), avatar_url || null, adminId);
        } else {
            db.prepare('UPDATE users SET name = ?, email = ?, avatar_url = ? WHERE id = ?')
                .run(name, email, avatar_url || null, adminId);
        }
        res.json({ success: true, name, email, avatar_url });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 11.5: Update Employee User Profile Settings ───────────
app.put('/api/profile', (req, res) => {
    const token = req.headers.authorization;
    const user = getUserFromToken(token);
    if (!user) return res.status(401).json({ error: 'Unauthorized. Employee login required.' });

    let { password, avatar_url, name, phone, department, job_title } = req.body;
    if (password && String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    if (name !== undefined && !String(name).trim()) {
        return res.status(400).json({ error: 'Name cannot be empty' });
    }
    if (phone !== undefined && phone !== null && String(phone).length > 30) {
        return res.status(400).json({ error: 'Phone must be 30 characters or fewer' });
    }
    if (department !== undefined && department !== null && String(department).length > 100) {
        return res.status(400).json({ error: 'Department must be 100 characters or fewer' });
    }
    if (job_title !== undefined && job_title !== null && String(job_title).length > 100) {
        return res.status(400).json({ error: 'Job title must be 100 characters or fewer' });
    }
    try {
        if (password) {
            db.prepare('UPDATE users SET name = ?, password = ?, avatar_url = ?, phone = ?, department = ?, job_title = ? WHERE id = ?')
                .run(name || user.name, hashPassword(password), avatar_url || '', phone || null, department || null, job_title || null, user.id);
        } else {
            db.prepare('UPDATE users SET name = ?, avatar_url = ?, phone = ?, department = ?, job_title = ? WHERE id = ?')
                .run(name || user.name, avatar_url || '', phone || null, department || null, job_title || null, user.id);
        }
        res.json({ success: true, avatar_url, name: name || user.name, phone, department, job_title });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 12: Clear All Policy Overrides (Force Global) ───────────
app.post('/api/admin/policies/clear-overrides', requireAdmin, (req, res) => {
    let tenant_id;
    if (req.user.role === 'admin') {
        tenant_id = req.user.tenant_id;
    } else {
        tenant_id = req.body.tenant_id ? parseInt(req.body.tenant_id) : req.user.tenant_id;
    }
    try {
        db.prepare("UPDATE users SET break_interval_override = NULL, enforce_screen_lock_override = NULL WHERE tenant_id = ? AND role != 'admin'").run(tenant_id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── API 13: Audit Log ──────────────────────────────────────────
app.get('/api/admin/audit', requireAdmin, (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 50, 200);
        let rows;
        if (req.user.role === 'superadmin' && req.query.tenant_id) {
            rows = db.prepare('SELECT * FROM audit_log WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?').all(parseInt(req.query.tenant_id), limit);
        } else if (req.user.role === 'superadmin') {
            rows = db.prepare('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?').all(limit);
        } else {
            rows = db.prepare('SELECT * FROM audit_log WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?').all(req.user.tenant_id, limit);
        }
        res.json({ log: rows });
    } catch (err) {
        res.status(500).json({ error: 'Internal server error' });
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
    <script>
        // Avatar error fallback
        function handleAvatarError(img) {
            img.src = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iIzYzNjZmMSI+PHBhdGggZD0iTTEyIDJDNi40OCAyIDIgNi40OCAyIDIDEyczQuNDggMTAgMTAgMTAgMTAtNC40OCAxMC0xMFMxNy41MiAyIDEyIDJ6bTAgM2MxLjY2IDAgMyAxLjM0IDMgM3MtMS4zNCAzLTMgMy0zLTEuMzQtMy0zIDEuMzQtMyAzLTN6bTAgMTQuMGMtMi41IDAtNC43MS0xLjI4LTYtMy4yMi4wMy0xLjk5IDQtMy4wOCA2LTMuMDggMS45OSAwIDUuOTcgMS4wOSA2IDMuMDgtMS4yOSAxLjk0LTMuNSAgMy4yMi02IDMuMnoiLz48L3N2Zz4=';
        }
    </script>
    <style>
        /* system fonts — no external request */
        :root {
            --bg: #09090b;
            --surface: rgba(255, 255, 255, 0.03);
            --surface-hover: rgba(255, 255, 255, 0.06);
            --border: rgba(255, 255, 255, 0.08);
            --border-hover: rgba(255, 255, 255, 0.15);
            --text: #fafafa;
            --text-dim: #a1a1aa;
            --primary: #8b5cf6;
            --primary-dim: rgba(139, 92, 246, 0.15);
            --secondary: #10b981;
            --secondary-dim: rgba(16, 185, 129, 0.15);
            --accent: #0ea5e9;
            --danger: #ef4444;
            --sidebar-bg: rgba(9, 9, 11, 0.7);
            --radius: 20px;
            --radius-sm: 12px;
            --blur: blur(16px);
            --shadow-glass: 0 4px 24px -8px rgba(0, 0, 0, 0.2);
        }
        body[data-theme="light"] {
            --bg: #f4f4f7;
            --surface: #ffffff;
            --surface-hover: #fafafa;
            --border: #e4e4eb;
            --border-hover: #d4d4db;
            --text: #18181b;
            --text-dim: #71717a;
            --primary: #6366f1;
            --primary-dim: rgba(99, 102, 241, 0.08);
            --secondary: #10b981;
            --secondary-dim: rgba(16, 185, 129, 0.08);
            --accent: #3b82f6;
            --danger: #ef4444;
            --sidebar-bg: #ffffff;
            --blur: none;
            --shadow-glass: 0 4px 20px rgba(0, 0, 0, 0.02);
        }
        body {
            background: var(--bg);
            color: var(--text);
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
            margin: 0;
            display: flex;
            height: 100vh;
            overflow: hidden;
            position: relative;
            transition: background 0.3s, color 0.3s;
        }

        /* Ambient Glow Orbs */
        .bg-orb {
            position: absolute;
            width: 500px;
            height: 500px;
            border-radius: 50%;
            filter: blur(120px);
            z-index: -1;
            opacity: 0.08;
            pointer-events: none;
            animation: float 25s infinite alternate;
        }
        .orb-1 { top: -10%; left: -10%; background: var(--primary); }
        .orb-2 { bottom: -10%; right: 10%; background: var(--secondary); }
        @keyframes float {
            0% { transform: translate(0, 0) scale(1); }
            100% { transform: translate(60px, 40px) scale(1.15); }
        }

        /* Scrollbars */
        ::-webkit-scrollbar {
            width: 8px;
            height: 8px;
        }
        ::-webkit-scrollbar-track {
            background: transparent;
        }
        ::-webkit-scrollbar-thumb {
            background: var(--border);
            border-radius: 4px;
        }
        ::-webkit-scrollbar-thumb:hover {
            background: var(--border-hover);
        }

        /* Sidebar Styling */
        .sidebar {
            width: 260px;
            background: var(--sidebar-bg);
            backdrop-filter: var(--blur);
            -webkit-backdrop-filter: var(--blur);
            border-right: 1px solid var(--border);
            display: flex;
            flex-direction: column;
            padding: 28px 24px;
            box-sizing: border-box;
            z-index: 10;
        }
        .logo-row {
            display: flex;
            align-items: center;
            gap: 12px;
            margin-bottom: 32px;
        }
        .logo-img {
            width: 36px;
            height: 36px;
            border-radius: 10px;
            background: linear-gradient(135deg, var(--primary), var(--secondary));
            color: white;
            font-weight: 800;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 1.2rem;
            box-shadow: 0 4px 12px var(--primary-dim);
        }
        .logo-text {
            font-weight: 800;
            font-size: 1.35rem;
            background: linear-gradient(135deg, var(--primary), var(--secondary));
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            letter-spacing: -0.02em;
        }
        .nav-menu {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .nav-item {
            padding: 12px 16px;
            border-radius: 12px;
            cursor: pointer;
            font-weight: 600;
            color: var(--text-dim);
            transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
            display: flex;
            align-items: center;
            gap: 12px;
            border: 1px solid transparent;
            position: relative;
        }
        .nav-item::before {
            content: "";
            position: absolute;
            left: 0;
            top: 25%;
            height: 50%;
            width: 3px;
            background: var(--primary);
            border-radius: 0 4px 4px 0;
            transform: scaleX(0);
            transition: transform 0.2s;
        }
        .nav-item.active::before {
            transform: scaleX(1);
        }
        .nav-item:hover {
            background: var(--surface-hover);
            color: var(--text);
            border-color: var(--border);
        }
        .nav-item.active {
            background: var(--primary-dim);
            color: var(--text);
            border-color: rgba(139, 92, 246, 0.25);
        }
        .nav-section-title {
            font-size: 0.68rem;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: var(--text-dim);
            padding: 16px 16px 6px 16px;
            margin-top: 10px;
        }

        /* Main Workspace */
        .main-container {
            flex: 1;
            display: flex;
            flex-direction: column;
            overflow-y: auto;
            box-sizing: border-box;
            position: relative;
            z-index: 1;
        }
        header {
            padding: 24px 40px;
            border-bottom: 1px solid var(--border);
            background: rgba(255, 255, 255, 0.01);
            backdrop-filter: var(--blur);
            -webkit-backdrop-filter: var(--blur);
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        h1 { margin: 0; font-size: 1.6rem; font-weight: 800; letter-spacing: -0.02em; }
        .tenant-selector-group {
            display: flex;
            align-items: center;
            gap: 12px;
        }
        .tenant-selector-group select {
            background: var(--surface);
            border: 1px solid var(--border);
            padding: 8px 16px;
            border-radius: 8px;
            font-weight: 600;
            outline: none;
            color: var(--text);
            cursor: pointer;
            transition: border 0.2s;
        }
        .tenant-selector-group select:focus {
            border-color: var(--primary);
        }
        .view-pane {
            display: none;
            padding: 40px;
            flex-direction: column;
            gap: 32px;
        }
        .view-pane.active {
            display: flex;
        }

        /* Metrics Cards */
        .telemetry-row {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 20px;
        }
        .telemetry-card {
            background: var(--surface);
            backdrop-filter: var(--blur);
            -webkit-backdrop-filter: var(--blur);
            border: 1px solid var(--border);
            border-radius: 16px;
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            box-shadow: var(--shadow-glass);
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .telemetry-card:hover {
            transform: translateY(-2px);
            border-color: var(--border-hover);
            box-shadow: 0 12px 24px rgba(0, 0, 0, 0.05);
        }
        .telemetry-icon { font-size: 1.5rem; }
        .telemetry-label { font-size: 0.8rem; font-weight: 700; text-transform: uppercase; color: var(--text-dim); letter-spacing: 0.05em; }
        .telemetry-val { font-size: 2rem; font-weight: 800; }

        /* Grid sections */
        .workspace-grid {
            display: grid;
            grid-template-columns: 2fr 1fr;
            gap: 32px;
            align-items: start;
        }
        .card {
            background: var(--surface);
            backdrop-filter: var(--blur);
            -webkit-backdrop-filter: var(--blur);
            border: 1px solid var(--border);
            border-radius: 20px;
            padding: 32px;
            box-shadow: var(--shadow-glass);
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .card:hover {
            transform: translateY(-2px);
            border-color: var(--border-hover);
        }
        .card h2 { margin: 0 0 8px 0; font-size: 1.25rem; font-weight: 800; letter-spacing: -0.01em; }
        
        /* Table Styling */
        table {
            border-collapse: collapse;
            width: 100%;
        }
        th, td { padding: 16px; text-align: left; }
        th { color: var(--text-dim); font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 2px solid var(--border); }
        td { color: var(--text-dim); border-bottom: 1px solid var(--border); }
        tr:hover td { color: var(--text); background: var(--surface-hover); }
        
        /* Wellness widget radial */
        .wellness-radial-box {
            display: flex;
            flex-direction: column;
            align-items: center;
            text-align: center;
            gap: 20px;
        }
        .radial-svg {
            transform: rotate(-90deg);
            width: 120px;
            height: 120px;
        }
        .radial-bg { fill: none; stroke: var(--border); stroke-width: 10; }
        .radial-fill { fill: none; stroke: url(#radialGrad); stroke-width: 10; stroke-linecap: round; transition: stroke-dashoffset 0.5s ease; }
        .wellness-percentage {
            position: absolute;
            font-size: 1.6rem;
            font-weight: 800;
            color: var(--text);
        }

        /* Timeline Rows */
        .timeline-container { display: flex; flex-direction: column; gap: 16px; margin-top: 16px; }
        .timeline-row-item { display: grid; grid-template-columns: 120px 1fr; gap: 20px; align-items: center; padding: 12px 16px; border: 1px solid transparent; border-radius: 12px; transition: all 0.2s; }
        .timeline-row-item:hover { background: var(--surface-hover); border-color: var(--border); }
        .timeline-row-item.selected-employee { border-color: var(--primary); box-shadow: 0 0 12px var(--primary-dim); transform: translateY(-1px); background: var(--surface-hover); }
        .timeline-user-profile { display: flex; align-items: center; gap: 10px; }
        .user-avatar { width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 800; }
        .timeline-bar { height: 16px; border-radius: 99px; background: var(--border); display: flex; overflow: hidden; position: relative; }
        .timeline-segment { height: 100%; transition: opacity 0.2s; cursor: pointer; }
        .timeline-segment:hover { opacity: 0.85; }
        .timeline-segment.focus { background: linear-gradient(to right, var(--primary), #d946ef); }
        .timeline-segment.private { background: linear-gradient(to right, var(--accent), #00f2fe); }
        .timeline-segment.idle { background: #f59e0b; }
        .timeline-segment.other { background: var(--border); }

        /* Forms inputs */
        .form-group { display: flex; flex-direction: column; gap: 8px; margin-bottom: 20px; }
        input[type="text"], input[type="email"], input[type="password"], input[type="number"], select, textarea {
            background: var(--surface);
            border: 1px solid var(--border);
            color: var(--text);
            padding: 12px;
            border-radius: 8px;
            outline: none;
            font-size: 0.95rem;
            box-sizing: border-box;
            width: 100%;
            transition: all 0.25s;
        }
        input[type="text"]:focus, input[type="email"]:focus, input[type="password"]:focus, input[type="number"]:focus, textarea:focus, select:focus {
            border-color: var(--primary);
            background: var(--surface-hover);
            box-shadow: 0 0 0 2px var(--primary-dim);
        }
        .btn {
            background: linear-gradient(135deg, var(--primary) 0%, #d946ef 100%);
            color: white;
            border: none;
            padding: 14px 20px;
            border-radius: 8px;
            font-weight: 700;
            cursor: pointer;
            transition: all 0.25s;
            box-shadow: 0 4px 12px var(--primary-dim);
        }
        .btn:hover {
            transform: translateY(-1px);
            box-shadow: 0 6px 16px rgba(139, 92, 246, 0.3);
        }
        
        .alert-banner {
            background: var(--secondary-dim);
            border: 1px solid rgba(16, 185, 129, 0.2);
            color: var(--secondary);
            padding: 16px 24px;
            border-radius: 12px;
            font-weight: 600;
            display: flex;
            align-items: center;
            gap: 12px;
            font-size: 0.9rem;
        }
        body[data-theme="light"] .alert-banner {
            background: rgba(5, 150, 105, 0.08);
            border-color: rgba(5, 150, 105, 0.2);
            color: #065f46;
        }

        .tooltip {
            position: absolute;
            background: #0f172a;
            color: white;
            padding: 8px 12px;
            border-radius: 8px;
            font-size: 0.75rem;
            pointer-events: none;
            display: none;
            z-index: 10;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        }

        /* Admin Login Screen Styles */
        .login-split-container {
            display: flex;
            width: 1000px;
            max-width: 90%;
            background: var(--surface);
            backdrop-filter: var(--blur);
            -webkit-backdrop-filter: var(--blur);
            border: 1px solid var(--border);
            border-radius: 24px;
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.2);
            overflow: hidden;
            animation: fadeIn 0.5s ease-out;
        }
        
        body[data-theme="light"] .login-split-container {
            background: #ffffff;
            border-color: rgba(0, 0, 0, 0.06);
            box-shadow: 0 24px 60px rgba(15, 23, 42, 0.08);
        }

        .login-info-panel {
            flex: 1;
            background: linear-gradient(135deg, rgba(139, 92, 246, 0.1) 0%, rgba(217, 70, 239, 0.05) 100%);
            padding: 60px 50px;
            border-right: 1px solid var(--border);
            display: flex;
            flex-direction: column;
            justify-content: center;
        }

        .login-info-panel h2 {
            font-size: 2.2rem;
            margin: 0 0 16px 0;
            line-height: 1.2;
            background: linear-gradient(to right, #8b5cf6, #d946ef);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }

        .login-info-panel > p {
            color: var(--text-dim);
            font-size: 1.05rem;
            line-height: 1.6;
            margin: 0 0 40px 0;
        }

        .feature-list {
            display: flex;
            flex-direction: column;
            gap: 24px;
        }

        .feature-item {
            display: flex;
            align-items: flex-start;
            gap: 16px;
        }

        .feature-icon {
            font-size: 1.5rem;
            background: var(--surface-hover);
            padding: 12px;
            border-radius: 12px;
            border: 1px solid var(--border);
        }

        .feature-item div {
            display: flex;
            flex-direction: column;
            gap: 4px;
            text-align: left;
        }

        .feature-item strong {
            color: var(--text);
            font-size: 1rem;
        }

        .feature-item span {
            color: var(--text-dim);
            font-size: 0.85rem;
            line-height: 1.4;
        }

        .login-form-panel {
            flex: 1;
            padding: 60px 50px;
            display: flex;
            align-items: center;
            justify-content: center;
        }
        
        .login-overlay {
            position: fixed;
            top: 0;
            left: 0;
            width: 100vw;
            height: 100vh;
            background: var(--bg);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 9999;
            transition: background 0.3s;
        }
        .login-card {
            background: var(--surface);
            backdrop-filter: var(--blur);
            -webkit-backdrop-filter: var(--blur);
            border: 1px solid var(--border);
            border-radius: 24px;
            padding: 40px;
            width: 420px;
            box-shadow: 0 20px 50px rgba(0, 0, 0, 0.15);
            text-align: center;
            color: var(--text);
            transition: all 0.3s;
        }
        body[data-theme="light"] .login-overlay {
            background: #f1f5f9;
        }
        body[data-theme="light"] .login-card {
            background: #ffffff;
            border-color: rgba(0, 0, 0, 0.06);
            box-shadow: 0 20px 50px rgba(15, 23, 42, 0.05);
        }
        .login-card h2 {
            margin: 0 0 8px 0;
            font-size: 1.8rem;
            font-weight: 800;
            background: linear-gradient(to right, #8b5cf6, #d946ef);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            letter-spacing: -0.01em;
        }
        .login-card p {
            color: var(--text-dim);
            margin: 0 0 28px 0;
            font-size: 0.95rem;
        }
        .login-card .form-group {
            text-align: left;
            margin-bottom: 20px;
        }
        .login-card label {
            color: var(--text-dim);
            font-size: 0.85rem;
            font-weight: 600;
        }
        .login-card input {
            background: var(--surface);
            border: 1px solid var(--border);
            color: var(--text);
            padding: 14px;
            border-radius: 12px;
            font-size: 0.95rem;
            width: 100%;
            box-sizing: border-box;
            outline: none;
            transition: all 0.3s;
        }
        .login-card input:focus {
            border-color: var(--primary);
            background: var(--surface-hover);
            box-shadow: 0 0 0 2px var(--primary-dim);
        }
        body[data-theme="light"] .login-card input {
            background: #f8fafc;
            border-color: #cbd5e1;
            color: #0f172a;
        }
        body[data-theme="light"] .login-card input:focus {
            border-color: #8b5cf6;
            background: #ffffff;
        }
        .login-card button {
            width: 100%;
            background: linear-gradient(135deg, #8b5cf6 0%, #d946ef 100%);
            border: none;
            padding: 16px;
            border-radius: 12px;
            color: white;
            font-weight: 700;
            font-size: 1rem;
            cursor: pointer;
            box-shadow: 0 10px 20px -5px rgba(139, 92, 246, 0.3);
            transition: all 0.3s;
            margin-top: 10px;
        }
        .login-card button:hover {
            transform: translateY(-1px);
            box-shadow: 0 12px 24px -5px rgba(139, 92, 246, 0.4);
        }
        .login-error {
            background: rgba(239, 68, 68, 0.08);
            border: 1px solid rgba(239, 68, 68, 0.2);
            color: var(--danger);
            padding: 12px;
            border-radius: 10px;
            font-size: 0.85rem;
            margin-bottom: 20px;
            display: none;
            text-align: left;
        }
        .sidebar-footer {
            margin-top: auto;
            border-top: 1px solid var(--border);
            padding-top: 16px;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .admin-profile-name {
            font-weight: 700;
            font-size: 0.9rem;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            color: var(--text);
        }
        .admin-profile-role {
            font-size: 0.75rem;
            color: var(--text-dim);
            text-transform: uppercase;
            font-weight: 600;
            letter-spacing: 0.05em;
        }
        .admin-logout-btn {
            color: var(--danger);
            cursor: pointer;
            font-weight: 700;
            font-size: 0.85rem;
            display: flex;
            align-items: center;
            gap: 6px;
            margin-top: 4px;
            transition: opacity 0.2s;
        }
        .admin-logout-btn:hover {
            opacity: 0.8;
        }
    </style>
    <style>
        #adminToast {
            position: fixed; bottom: 24px; right: 24px; z-index: 9999;
            display: flex; flex-direction: column; gap: 8px; pointer-events: none;
        }
        .toast-msg {
            background: var(--surface); border: 1px solid var(--border);
            color: var(--text); padding: 12px 18px; border-radius: 10px;
            font-size: 0.85rem; font-weight: 500; pointer-events: auto;
            backdrop-filter: blur(16px); box-shadow: 0 4px 24px rgba(0,0,0,0.4);
            animation: toastIn 0.2s ease; max-width: 320px;
        }
        .toast-msg.success { border-color: var(--secondary); }
        .toast-msg.error { border-color: var(--danger); color: var(--danger); }
        @keyframes toastIn { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
    </style>
</head>
<body>
    <div id="adminToast"></div>
    <!-- Background Glow Orbs -->
    <div class="bg-orb orb-1"></div>
    <div class="bg-orb orb-2"></div>

    <!-- Admin Login Screen -->
    <div id="adminLoginOverlay" class="login-overlay">
        <div class="login-split-container">
            <!-- Left Info Panel -->
            <div class="login-info-panel">
                <div class="logo-row" style="padding: 0; margin-bottom: 20px; border-bottom: none;">
                    <div class="logo-img" style="width: 48px; height: 48px; font-size: 1.5rem;">O</div>
                    <div class="logo-text" style="font-size: 1.8rem;">Oozee</div>
                </div>
                <h2>Next-Gen Workforce Analytics</h2>
                <p>Empower your organization with real-time telemetry, automated policy enforcement, and wellness insights. Gain unprecedented visibility into employee productivity and operational health.</p>
                
                <div class="feature-list">
                    <div class="feature-item">
                        <span class="feature-icon">🛡️</span>
                        <div>
                            <strong>Dynamic Policy Enforcement</strong>
                            <span>Seamlessly apply break intervals and screen locks across all active sessions.</span>
                        </div>
                    </div>
                    <div class="feature-item">
                        <span class="feature-icon">📊</span>
                        <div>
                            <strong>Real-Time Telemetry</strong>
                            <span>Monitor live active, idle, and offline statuses for your entire workforce.</span>
                        </div>
                    </div>
                    <div class="feature-item">
                        <span class="feature-icon">⏳</span>
                        <div>
                            <strong>Automated Timesheets</strong>
                            <span>Accurate overtime calculation based on scheduled working hours.</span>
                        </div>
                    </div>
                </div>
            </div>
            
            <!-- Right Login Form -->
            <div class="login-form-panel">
                <div class="login-card" style="box-shadow: none; border: none; background: transparent; backdrop-filter: none; -webkit-backdrop-filter: none; padding: 0; width: 100%; max-width: 400px;">
                    <!-- Dynamic Logo Container -->
                    <div id="adminLogoContainer" style="display: none; margin-bottom: 20px; justify-content: center; align-items: center;">
                        <img id="adminLogoImg" src="" style="max-height: 50px; border-radius: 8px;">
                    </div>
                    <h2 id="adminLoginHeader">Welcome Back</h2>
                    <p style="margin-bottom: 30px;">Sign in to your admin dashboard</p>
                    <div id="adminLoginError" class="login-error"></div>
                    <div class="form-group" style="text-align: left; margin-bottom: 24px;">
                        <label style="font-size: 0.85rem; font-weight: 600;">Admin Email</label>
                        <input type="text" id="adminEmail" placeholder="admin@company.com" style="margin-top: 8px;">
                    </div>
                    <div class="form-group" style="text-align: left; margin-bottom: 32px;">
                        <label style="font-size: 0.85rem; font-weight: 600;">Password</label>
                        <input type="password" id="adminPassword" placeholder="••••••••" style="margin-top: 8px;">
                    </div>
                    <button id="adminLoginBtn" onclick="handleAdminLogin()" style="width: 100%; margin-top: 10px;">Sign In as Admin</button>
                </div>
            </div>
        </div>
    </div>

    <!-- Sidebar -->
    <div class="sidebar">
        <div class="logo-row">
            <div class="logo-img" id="sidebarLogoLetter">O</div>
            <div class="logo-text">Oozee</div>
        </div>
        <div class="nav-menu">
            <div class="nav-section-title">Overview</div>
            <div class="nav-item active" data-target="dashboardView">
                📊 Dashboard
            </div>
            <div class="nav-section-title">Management</div>
            <div class="nav-item" data-target="policiesView">
                🛡️ Policies
            </div>
            <div class="nav-item" data-target="samlView">
                🔑 SAML & Branding
            </div>
            <div class="nav-section-title">Accounts</div>
            <div class="nav-item" data-target="usersView">
                👥 Employees
            </div>
            <div class="nav-item" data-target="auditView">📋 Audit Log</div>
            <div class="nav-item superadmin-only" data-target="tenantsView" style="display:none;">
                🏢 Tenants
            </div>
            <div class="nav-section-title">Settings</div>
            <div class="nav-item" data-target="profileView">
                👤 Admin Profile
            </div>
        </div>
        <div class="sidebar-footer" style="display: flex; flex-direction: column; gap: 12px; border-top: 1px solid var(--border); padding-top: 20px; margin-top: auto; padding-bottom: 8px;">
            <div style="display: flex; align-items: center; gap: 12px;">
                <img id="sidebarAdminAvatar" style="width: 36px; height: 36px; border-radius: 50%; object-fit: cover; background: var(--border); border: 2px solid var(--primary);" src="" onerror="handleAvatarError(this)">
                <div style="display: flex; flex-direction: column; min-width: 0;">
                    <div class="admin-profile-name" id="sidebarAdminName" style="font-weight: 700; font-size: 0.9rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text);">Admin</div>
                    <div class="admin-profile-role" id="sidebarAdminRole" style="font-size: 0.75rem; color: var(--text-dim);">Company Admin</div>
                </div>
            </div>
            <div class="admin-logout-btn" onclick="handleAdminLogout()" style="cursor: pointer; color: var(--danger); font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 8px;">
                <span>🚪</span> Logout
            </div>
        </div>
    </div>

    <!-- Main Container -->
    <div class="main-container">
        <header>
            <div>
                <h1 id="headerTenantName">Oozee Enterprise Portal</h1>
                <p style="color: var(--text-dim); margin: 4px 0 0 0;" id="headerTenantDomain">Acme Corp Corporate Directory</p>
            </div>
            <div class="tenant-selector-group">
                <button onclick="exportEmployeeCSV()" style="background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 8px 12px; border-radius: 8px; cursor: pointer; font-size: 0.9rem; font-weight: 600; display: flex; align-items: center; gap: 6px; transition: all 0.2s;">
                    📥 Export CSV
                </button>
                <button id="themeToggleBtn" onclick="toggleAdminTheme()" style="background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 8px 12px; border-radius: 8px; cursor: pointer; font-size: 0.9rem; font-weight: 600; display: flex; align-items: center; gap: 6px; transition: all 0.2s;">
                    <span id="themeToggleIcon">🌙</span> Theme
                </button>
                <label>Company Sandbox:</label>
                <select id="tenantSelect" onchange="loadTenantMetrics()">
                    <!-- Options populated dynamically -->
                </select>
            </div>
        </header>

        <!-- Tooltip -->
        <div id="timelineTooltip" class="tooltip"></div>

        <!-- 1. DASHBOARD VIEW -->
        <div id="dashboardView" class="view-pane active">
            <!-- Overtime alert banner -->
            <div class="alert-banner">
                <span>🔔</span>
                <span id="overtimeAlertText">Danish Client recorded the highest overtime 02h 39m beyond scheduled working hours.</span>
            </div>

            <!-- Live Telemetry Counts -->
            <div class="telemetry-row">
                <div class="telemetry-card">
                    <div class="telemetry-icon" style="color: var(--secondary);">🟢</div>
                    <div class="telemetry-label">Online</div>
                    <div class="telemetry-val" style="color: var(--secondary);" id="telOnline">50</div>
                </div>
                <div class="telemetry-card">
                    <div class="telemetry-icon" style="color: var(--primary);">👥</div>
                    <div class="telemetry-label">Attended</div>
                    <div class="telemetry-val" id="telAttended">52</div>
                </div>
                <div class="telemetry-card">
                    <div class="telemetry-icon" style="color: #f59e0b;">⏳</div>
                    <div class="telemetry-label">Idle</div>
                    <div class="telemetry-val" style="color: #f59e0b;" id="telIdle">2</div>
                </div>
                <div class="telemetry-card">
                    <div class="telemetry-icon" style="color: var(--text-dim);">🏠</div>
                    <div class="telemetry-label">Leave</div>
                    <div class="telemetry-val" style="color: var(--text-dim);" id="telLeave">0</div>
                </div>
            </div>

            <div class="workspace-grid">
                <!-- User Activity Timeline -->
                <div class="card">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:24px; border-bottom:1px solid var(--border); padding-bottom:16px;">
                        <div>
                            <h2 style="margin:0;">Live Session Blocks & Core Timeline</h2>
                            <p style="color: var(--text-dim); margin: 4px 0 0 0; font-size:0.85rem;">Daily focus blocks, screen activity, and idle logs synced from client devices.</p>
                        </div>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <input type="text" id="employeeSearchInput" placeholder="🔍 Search name/email..." style="background:var(--surface); border:1px solid var(--border); color:var(--text); padding:8px 12px; border-radius:8px; font-size:0.85rem; width:180px; font-family:inherit; outline:none; transition:all 0.2s;">
                            <select id="employeeStatusFilter" style="background:var(--surface); border:1px solid var(--border); color:var(--text); padding:8px 12px; border-radius:8px; font-size:0.85rem; font-family:inherit; cursor:pointer; outline:none;">
                                <option value="all">All Statuses</option>
                                <option value="active">Active</option>
                                <option value="idle">Idle / Away</option>
                                <option value="offline">Offline</option>
                            </select>
                        </div>
                    </div>
                    <div class="timeline-container" id="timelineContainerList">
                        <!-- Populated dynamically -->
                    </div>
                </div>

                <!-- Right Column Panel Wrapper -->
                <div style="display:flex; flex-direction:column; gap:24px;">
                    <!-- Wellness circular widget -->
                    <div class="card" style="display:flex; flex-direction:column; align-items:center; justify-content:center; position:relative;">
                        <button id="wellnessResetBtn" onclick="resetWellnessToTeam()" style="display:none; position:absolute; top:16px; right:16px; font-size:0.75rem; font-weight:700; color:var(--primary); cursor:pointer; background:var(--primary-dim); border:1px solid transparent; padding:4px 8px; border-radius:6px; font-family:inherit; transition:opacity 0.2s;">
                            ↺ Team Stats
                        </button>
                        <h2 id="wellnessTitle">Team Wellness Index</h2>
                        <p style="color: var(--text-dim); margin-bottom: 32px; text-align:center;" id="wellnessSubtitle">Average focus density index</p>
                        <div class="wellness-radial-box">
                            <div style="position:relative; display:flex; align-items:center; justify-content:center;">
                                <svg class="radial-svg">
                                    <circle class="radial-bg" cx="60" cy="60" r="50"></circle>
                                    <circle class="radial-fill" id="wellRadialCircle" cx="60" cy="60" r="50" stroke-dasharray="314.15" stroke-dashoffset="94.24"></circle>
                                </svg>
                                <span class="wellness-percentage" id="wellFocusPct">70%</span>
                            </div>
                            <div>
                                <strong style="font-size: 1.1rem; display:block; margin-bottom:6px;" id="wellName">Entire Team</strong>
                                <span class="status-pill active" id="wellStatus"><span class="status-dot"></span>ACTIVE</span>
                            </div>
                            <div style="display:grid; grid-template-columns:1fr 1fr; gap:20px; width:100%; border-top:1px solid var(--border); padding-top:20px;">
                                <div>
                                    <span style="font-size:0.75rem; color:var(--text-dim); display:block; margin-bottom:4px;">Clocked In</span>
                                    <strong style="font-size:0.95rem;" id="wellClockIn">08:25 AM</strong>
                                </div>
                                <div>
                                    <span style="font-size:0.75rem; color:var(--text-dim); display:block; margin-bottom:4px;">Active Rate</span>
                                    <strong style="font-size:0.95rem;" id="wellActivityPct">18.5%</strong>
                                </div>
                            </div>
                            <div class="user-avatar" id="wellAvatar" style="background:linear-gradient(135deg, var(--primary), var(--secondary)); color:white; width:48px; height:48px; font-size:1.2rem;">T</div>
                        </div>
                    </div>

                    <!-- Company-Wide Application Analytics -->
                    <div class="card" id="companyAppAnalyticsCard" style="display:flex; flex-direction:column; gap:16px;">
                        <h2>Company-Wide App Analytics</h2>
                        <p style="color: var(--text-dim); margin:0; font-size:0.85rem;">Top software tools utilized across the entire organization today.</p>
                        <div id="companyAppUsageList" style="display:flex; flex-direction:column; gap:12px; margin-top:8px;">
                            <!-- Populated dynamically -->
                        </div>
                    </div>

                    <!-- Focus & App Audit Panel -->
                    <div class="card" id="employeeAuditCard" style="display:none; flex-direction:column; gap:20px;">
                        <h2>Focus & App Audit</h2>
                        <div id="auditEmployeeInfo" style="display:flex; align-items:center; gap:12px; border-bottom:1px solid var(--border); padding-bottom:16px;">
                            <div class="user-avatar" id="auditAvatar" style="background:var(--primary-dim); color:var(--primary); font-size:1.1rem; font-weight:700; width:40px; height:40px;">U</div>
                            <div>
                                <strong id="auditName" style="font-size:1rem; display:block;">Employee Name</strong>
                                <span id="auditEmail" style="font-size:0.8rem; color:var(--text-dim);">employee@domain.com</span>
                            </div>
                        </div>
                        <div>
                            <h3 style="font-size:0.9rem; font-weight:700; margin:0 0 12px 0; color:var(--text-dim); text-transform:uppercase; letter-spacing:0.05em;">Top Application Usage</h3>
                            <div id="auditAppUsageList" style="display:flex; flex-direction:column; gap:12px;">
                                <!-- Populated dynamically -->
                            </div>
                        </div>
                        <div style="border-top:1px solid var(--border); padding-top:16px;">
                            <h3 style="font-size:0.9rem; font-weight:700; margin:0 0 12px 0; color:var(--text-dim); text-transform:uppercase; letter-spacing:0.05em;">Policy Diagnostics</h3>
                            <div style="display:flex; flex-direction:column; gap:10px;">
                                <div style="display:flex; justify-content:space-between; font-size:0.85rem;">
                                    <span>Focus Streak Warning:</span>
                                    <span id="diagStreak" style="font-weight:700;">Normal</span>
                                </div>
                                <div style="display:flex; justify-content:space-between; font-size:0.85rem;">
                                    <span>Overtime Status:</span>
                                    <span id="diagOvertime" style="font-weight:700;">Normal</span>
                                </div>
                                <div style="display:flex; justify-content:space-between; font-size:0.85rem;">
                                    <span>Lock Policies:</span>
                                    <span id="diagLockOverride" style="font-weight:700;">Enforced</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- 2. POLICIES VIEW -->
        <div id="policiesView" class="view-pane">
            <div class="card" style="max-width: 600px;">
                <h2>Remote Enterprise Policies</h2>
                <p style="color: var(--text-dim); margin-bottom: 24px;">Configure remote settings synced dynamically by tracking clients.</p>
                <form id="policyForm">
                    <div class="form-group">
                        <label>Mandatory Break Interval (minutes)</label>
                        <input type="number" id="breakInterval" min="10" max="180" value="30">
                    </div>
                    <div class="form-group" style="flex-direction:row; align-items:center; justify-content:space-between;">
                        <label>Enforce Screen Lock during Breaks</label>
                        <input type="checkbox" id="enforceLock" style="width:20px; height:20px;" checked>
                    </div>
                    <div style="border-top: 1px solid var(--border); padding-top: 18px; margin-top: 8px; margin-bottom: 16px;">
                        <h3 style="margin: 0 0 6px 0; font-size: 0.95rem; font-weight: 700; color: var(--text);">Scheduled Working Hours</h3>
                        <p style="color: var(--text-dim); font-size: 0.82rem; margin: 0 0 16px 0;">Set the official work window. This is used to calculate overtime across all employee reports.</p>
                        <div style="display: flex; gap: 16px;">
                            <div class="form-group" style="flex: 1; margin-bottom: 0;">
                                <label style="font-size: 0.8rem;">Shift Start Time</label>
                                <input type="time" id="activeHoursStart" value="09:00" style="padding: 10px 12px; font-size: 0.9rem;">
                            </div>
                            <div class="form-group" style="flex: 1; margin-bottom: 0;">
                                <label style="font-size: 0.8rem;">Shift End Time</label>
                                <input type="time" id="activeHoursEnd" value="18:00" style="padding: 10px 12px; font-size: 0.9rem;">
                            </div>
                        </div>
                    </div>
                    <button type="submit" class="btn" style="width:100%;">Deploy Remotely to Devices</button>
                </form>
                <div style="border-top: 1px solid var(--border); padding-top: 24px; margin-top: 24px;">
                    <h3 style="margin-top:0; font-size:1.1rem; font-weight:700;">Global Force Override</h3>
                    <p style="color:var(--text-dim); font-size:0.85rem; margin-bottom:16px; line-height:1.4;">Reset all individual employee policy overrides. This forces all devices on this workspace to strictly inherit the baseline configuration above.</p>
                    <button type="button" onclick="handleForceGlobalPolicy()" style="background:rgba(239,68,68,0.08); color:var(--danger); border:1px solid rgba(239,68,68,0.15); padding:12px 18px; font-size:0.85rem; border-radius:8px; cursor:pointer; font-weight:700; width:100%; transition:all 0.2s; font-family:inherit;">Force Global Policy on All Devices</button>
                </div>
            </div>
        </div>

        <!-- 3. SAML & BRANDING VIEW -->
        <div id="samlView" class="view-pane">
            <div class="card" style="max-width: 600px;">
                <h2>SAML SSO & Custom Branding</h2>
                <p style="color: var(--text-dim); margin-bottom: 24px;">Configure corporate identity integration and custom company brand assets.</p>
                <form id="samlForm">
                    <div class="form-group">
                        <label>Company Name</label>
                        <input type="text" id="companyName" placeholder="Acme Corp" required>
                    </div>
                    <div class="form-group">
                        <label>Company Domain</label>
                        <input type="text" id="companyDomain" placeholder="company.com" required>
                    </div>
                    <div class="form-group">
                        <label>Company Logo Upload</label>
                        <div style="display: flex; gap: 12px; align-items: center; margin-top: 6px;">
                            <input type="file" id="logoFile" accept="image/*" onchange="handleLogoUpload(this)" style="display: none;">
                            <button type="button" onclick="document.getElementById('logoFile').click()" style="background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 8px 16px; border-radius: 8px; font-weight: 600; cursor: pointer; font-family: inherit; font-size: 0.85rem;">Choose Logo</button>
                            <span id="logoFileName" style="font-size: 0.8rem; color: var(--text-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">No file chosen</span>
                        </div>
                        <input type="hidden" id="logoUrl">
                    </div>
                    <div class="form-group" style="flex-direction:row; align-items:center; justify-content:space-between; margin-bottom: 24px;">
                        <label>Enable Corporate SAML Single Sign-On</label>
                        <input type="checkbox" id="samlEnabled" style="width:20px; height:20px;">
                    </div>
                    <div class="form-group">
                        <label>SAML Identity Provider Issuer URI</label>
                        <input type="text" id="samlIssuer" placeholder="urn:enterprise:idp">
                    </div>
                    <div class="form-group">
                        <label>SAML Identity Provider Entry Point (SSO URL)</label>
                        <input type="text" id="samlEntryPoint" placeholder="https://sso.company.com/idp">
                    </div>
                    <div class="form-group">
                        <label>SAML X.509 Certificate (PEM Format)</label>
                        <textarea id="samlCert" rows="4" placeholder="-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"></textarea>
                    </div>
                    <div style="border-top: 1px solid var(--border); padding-top: 24px; margin-top: 24px; margin-bottom: 24px;">
                        <h3 style="margin-top:0; font-size:1.1rem; font-weight:700;">Geofencing & Office Location Settings</h3>
                        <div class="form-group">
                            <label>Office WiFi SSID</label>
                            <input type="text" id="officeWifiSsid" placeholder="e.g. Office-HQ-5G">
                        </div>
                        <div class="form-group">
                            <label>Office Latitude</label>
                            <input type="number" step="any" id="officeLatitude" placeholder="e.g. 37.7749">
                        </div>
                        <div class="form-group">
                            <label>Office Longitude</label>
                            <input type="number" step="any" id="officeLongitude" placeholder="e.g. -122.4194">
                        </div>
                        <div class="form-group">
                            <label>Geofence Radius (meters)</label>
                            <input type="number" id="officeGeofenceRadius" placeholder="e.g. 200" min="10" max="5000">
                        </div>
                    </div>
                    <button type="submit" class="btn" style="width:100%;">Save Config & Update Clients</button>
                </form>
            </div>
        </div>

        <!-- 4. EMPLOYEES VIEW -->
        <div id="usersView" class="view-pane">
            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:24px;">
                    <div>
                        <h2>Employee Directory & Management</h2>
                        <p style="color: var(--text-dim); margin: 4px 0 0 0; font-size:0.85rem;">Add corporate accounts and monitor live connection nodes.</p>
                    </div>
                    <div style="display:flex; align-items:center; gap:12px;">
                        <input type="text" id="directorySearchInput" placeholder="🔍 Search directory..." style="background:var(--surface); border:1px solid var(--border); color:var(--text); padding:8px 12px; border-radius:8px; font-size:0.85rem; width:180px; font-family:inherit; outline:none; transition:all 0.2s;">
                        <button onclick="openAddUserModal()" style="background:var(--primary); color:white; padding:10px 18px; font-size:0.85rem; border-radius:8px; cursor:pointer; font-weight:700; border:none; display:flex; align-items:center; gap:6px; transition:opacity 0.2s;">
                            <span>+</span> Add Account
                        </button>
                    </div>
                </div>
                <table style="width:100%; border-collapse:collapse;" id="employeeAdminTable">
                    <thead>
                        <tr style="border-bottom:2px solid var(--border); text-align:left;">
                            <th style="padding:12px;">Employee</th>
                            <th style="padding:12px;">Official ID</th>
                            <th style="padding:12px;">Connection</th>
                            <th style="padding:12px;">Clock In</th>
                            <th style="padding:12px;">Daily Work</th>
                            <th style="padding:12px; text-align:right;">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        <!-- Population dynamically -->
                    </tbody>
                </table>
            </div>
        </div>

        <!-- 5. TENANTS VIEW (superadmin only) -->
        <div id="tenantsView" class="view-pane">
            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:24px;">
                    <div>
                        <h2>All Tenants</h2>
                        <p style="color:var(--text-dim);margin:4px 0 0;font-size:0.85rem;">Overview of all registered organisations on this server.</p>
                    </div>
                    <div style="display:flex;gap:8px;">
                        <button onclick="showCreateTenantForm()" style="background:var(--primary);color:#fff;border:none;padding:8px 16px;border-radius:8px;cursor:pointer;font-size:0.85rem;font-weight:700;font-family:inherit;">+ New Tenant</button>
                        <button onclick="loadTenantsView()" style="background:var(--surface);border:1px solid var(--border);color:var(--text);padding:8px 14px;border-radius:8px;cursor:pointer;font-size:0.85rem;font-weight:600;font-family:inherit;">↻ Refresh</button>
                    </div>
                </div>
                <div id="tenantsTableWrap">
                    <p style="color:var(--text-dim);text-align:center;padding:24px;">Loading tenants...</p>
                </div>
            </div>
        </div>

        <!-- 5b. AUDIT LOG VIEW -->
        <div id="auditView" class="view-pane">
            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:24px;">
                    <div>
                        <h2>Audit Log</h2>
                        <p style="color:var(--text-dim);margin:4px 0 0;font-size:0.85rem;">Recent admin actions on this workspace.</p>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;">
                        <input type="text" id="auditSearchInput" placeholder="🔍 Search log..." oninput="filterAuditLog()" style="background:var(--surface);border:1px solid var(--border);color:var(--text);padding:8px 12px;border-radius:8px;font-size:0.85rem;width:160px;font-family:inherit;outline:none;">
                        <select id="auditActionFilter" onchange="filterAuditLog()" style="background:var(--surface);border:1px solid var(--border);color:var(--text);padding:8px 10px;border-radius:8px;font-size:0.85rem;font-family:inherit;outline:none;">
                            <option value="all">All actions</option>
                            <option value="user_created">User Created</option>
                            <option value="user_updated">User Updated</option>
                            <option value="user_deleted">User Deleted</option>
                            <option value="policy_updated">Policy Updated</option>
                        </select>
                        <button onclick="loadAuditLog()" style="background:var(--surface);border:1px solid var(--border);color:var(--text);padding:8px 14px;border-radius:8px;cursor:pointer;font-size:0.85rem;font-weight:600;font-family:inherit;">↻ Refresh</button>
                    </div>
                </div>
                <div id="auditLogWrap">
                    <p style="color:var(--text-dim);text-align:center;padding:24px;">Loading...</p>
                </div>
            </div>
        </div>

        <!-- 6. ADMIN PROFILE VIEW -->
        <div id="profileView" class="view-pane">
            <div class="card" style="max-width: 600px;">
                <h2>Admin Personal Profile</h2>
                <p style="color: var(--text-dim); margin-bottom: 24px;">Manage your personal login credentials and administrative profile photo.</p>
                <div id="profileSuccess" style="display:none; background:var(--secondary-dim); color:var(--secondary); border:1px solid rgba(16,185,129,0.2); padding:12px; border-radius:8px; margin-bottom:20px; font-weight:600; font-size:0.9rem;">Profile settings updated successfully!</div>
                <div id="profileError" style="display:none; background:rgba(239,68,68,0.1); color:var(--danger); border:1px solid rgba(239,68,68,0.2); padding:12px; border-radius:8px; margin-bottom:20px; font-weight:600; font-size:0.9rem;"></div>
                <form id="profileForm" onsubmit="handleProfileSubmit(event)">
                    <div style="display:flex; align-items:center; gap:20px; margin-bottom:24px;">
                        <img id="profileAvatarPreview" style="width: 64px; height: 64px; border-radius: 50%; object-fit: cover; background: var(--border); border: 3px solid var(--primary);" src="" onerror="handleAvatarError(this)">
                        <div>
                            <strong style="font-size:1.1rem; display:block; color:var(--text);" id="profilePreviewName">Admin</strong>
                            <span style="font-size:0.85rem; color:var(--text-dim);" id="profilePreviewEmail">admin@company.com</span>
                        </div>
                    </div>
                    <div class="form-group">
                        <label>Full Name</label>
                        <input type="text" id="profileName" placeholder="Oozee Admin" required>
                    </div>
                    <div class="form-group">
                        <label>Email Address</label>
                        <input type="email" id="profileEmail" placeholder="admin@company.com" required>
                    </div>
                    <div class="form-group">
                        <label>Profile Photo Upload</label>
                        <div style="display: flex; gap: 12px; align-items: center; margin-top: 6px;">
                            <input type="file" id="profilePhotoFile" accept="image/*" onchange="handleProfilePhotoUpload(this)" style="display: none;">
                            <button type="button" onclick="document.getElementById('profilePhotoFile').click()" style="background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 8px 16px; border-radius: 8px; font-weight: 600; cursor: pointer; font-family: inherit; font-size: 0.85rem;">Choose Image</button>
                            <span id="profileFileName" style="font-size: 0.8rem; color: var(--text-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">No file chosen</span>
                        </div>
                        <input type="hidden" id="profileAvatarUrl">
                    </div>
                    <div class="form-group">
                        <label>New Password</label>
                        <input type="password" id="profilePassword" placeholder="Leave blank to retain current password">
                    </div>
                    <button type="submit" class="btn" style="width:100%; margin-top:12px; font-family:inherit;">Save Profile Changes</button>
                </form>
            </div>
        </div>

        <!-- Add/Edit User Modal Overlay -->
        <div id="userModal" class="login-overlay" style="display:none; z-index:100;">
            <div class="login-card" style="max-width: 450px; text-align: left;">
                <h2 id="userModalTitle" style="text-align: center; margin-bottom: 6px;">Add New Corporate Account</h2>
                <p id="userModalSubtitle" style="text-align: center; color: var(--text-dim); margin-bottom: 24px;">Create a credentialed employee account for this workspace.</p>
                <div id="userModalError" class="login-error" style="display:none; background:rgba(239,68,68,0.1); color:var(--danger); border:1px solid rgba(239,68,68,0.2); padding:10px; border-radius:8px; margin-bottom:16px; font-weight:600; font-size:0.85rem;"></div>
                <form id="userForm" onsubmit="handleUserSubmit(event)">
                    <input type="hidden" id="modalUserId">
                    <div style="display:flex; align-items:center; gap:16px; margin-bottom:16px;">
                        <img id="modalUserAvatarPreview" style="width: 48px; height: 48px; border-radius: 50%; object-fit: cover; background: var(--border); border: 2px solid var(--primary);" src="" onerror="handleAvatarError(this)">
                        <div class="form-group" style="margin: 0; flex: 1;">
                            <label>Profile Photo</label>
                            <div style="display: flex; gap: 12px; align-items: center; margin-top: 4px;">
                                <input type="file" id="modalUserPhotoFile" accept="image/*" onchange="handleModalUserPhotoUpload(this)" style="display: none;">
                                <button type="button" onclick="document.getElementById('modalUserPhotoFile').click()" style="background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 8px 16px; border-radius: 8px; font-weight: 600; cursor: pointer; font-family: inherit; font-size: 0.85rem;">Choose Image</button>
                                <span id="modalUserPhotoFileName" style="font-size: 0.8rem; color: var(--text-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">No file chosen</span>
                            </div>
                            <input type="hidden" id="modalUserAvatarUrl">
                        </div>
                    </div>
                    <div class="form-group" style="margin-bottom: 16px;">
                        <label>Employee Name</label>
                        <input type="text" id="modalUserName" placeholder="Danish Client" required style="margin-top: 6px;">
                    </div>
                    <div class="form-group" style="margin-bottom: 16px;">
                        <label>Corporate Email</label>
                        <input type="email" id="modalUserEmail" placeholder="employee@company.com" required style="margin-top: 6px;">
                    </div>
                    <div class="form-group" style="margin-bottom: 20px;">
                        <label>Password</label>
                        <input type="password" id="modalUserPassword" placeholder="••••••••" style="margin-top: 6px;">
                        <small id="passwordHelpText" style="color:var(--text-dim); font-size:0.75rem; display:block; margin-top:4px;"></small>
                    </div>
                    
                    <div style="border-top: 1px solid var(--border); padding-top: 16px; margin-top: 16px; margin-bottom: 16px;">
                        <span style="font-weight: 700; font-size: 0.85rem; color: var(--text-dim); display: block; margin-bottom: 12px;">Individual Policy Overrides</span>
                        <div class="form-group" style="flex-direction: row; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                            <label style="font-size: 0.85rem; font-weight: 600;">Custom Break Interval (mins)</label>
                            <input type="checkbox" id="userCustomBreak" onchange="toggleUserBreakInput()" style="width: 18px; height: 18px; margin: 0;">
                        </div>
                        <input type="number" id="modalUserBreak" min="10" max="180" placeholder="Using Global Policy setting" disabled style="margin-top: 4px; margin-bottom: 16px;">
                        
                        <div class="form-group" style="flex-direction: row; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                            <label style="font-size: 0.85rem; font-weight: 600;">Custom Screen Lock</label>
                            <input type="checkbox" id="userCustomLock" onchange="toggleUserLockInput()" style="width: 18px; height: 18px; margin: 0;">
                        </div>
                        <select id="modalUserLock" disabled style="margin-top: 4px; width: 100%;">
                            <option value="1">Enforced</option>
                            <option value="0">Disabled</option>
                        </select>
                    </div>
                    <div style="display: flex; gap: 12px; margin-top: 24px;">
                        <button type="button" onclick="closeUserModal()" style="flex: 1; background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 12px; border-radius: 8px; font-weight:700; cursor:pointer; border-style:solid;">Cancel</button>
                        <button type="submit" class="btn" style="flex: 1; padding: 12px; border-radius: 8px;">Save Account</button>
                    </div>
                </form>
            </div>
        </div>
    </div>

    <script>
        function showAdminConfirm(msg, onYes) {
            const c = document.getElementById('adminToast');
            if (!c) { if (confirm(msg)) onYes(); return; }
            const el = document.createElement('div');
            el.style.cssText = 'background:var(--surface,#1e1e2e);border:1px solid var(--border);color:var(--text);padding:14px 16px;border-radius:10px;font-size:0.85rem;pointer-events:auto;box-shadow:0 4px 16px rgba(0,0,0,0.5);max-width:340px;';
            el.innerHTML = '<div style="margin-bottom:12px;font-weight:600;" id="acMsg"></div><div style="display:flex;gap:8px;justify-content:flex-end;"><button id="acNo" style="background:var(--surface);border:1px solid var(--border);color:var(--text);padding:6px 14px;border-radius:7px;cursor:pointer;font-family:inherit;font-size:0.8rem;">Cancel</button><button id="acYes" style="background:var(--danger,#ef4444);border:none;color:#fff;padding:6px 14px;border-radius:7px;cursor:pointer;font-family:inherit;font-size:0.8rem;font-weight:700;">Confirm</button></div>';
            el.querySelector('#acMsg').textContent = msg;
            c.appendChild(el);
            el.querySelector('#acYes').onclick = () => { el.remove(); onYes(); };
            el.querySelector('#acNo').onclick = () => el.remove();
        }

        // Theme logic
        function loadAdminTheme() {
            const savedTheme = localStorage.getItem('admin_theme') || 'light';
            document.body.setAttribute('data-theme', savedTheme);
            const icon = document.getElementById('themeToggleIcon');
            if (icon) icon.textContent = savedTheme === 'dark' ? '🌙' : '☀️';
        }
        function toggleAdminTheme() {
            const currentTheme = document.body.getAttribute('data-theme') || 'dark';
            const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
            document.body.setAttribute('data-theme', newTheme);
            localStorage.setItem('admin_theme', newTheme);
            const icon = document.getElementById('themeToggleIcon');
            if (icon) icon.textContent = newTheme === 'dark' ? '🌙' : '☀️';
        }
        loadAdminTheme();

        // Navigation logic
        document.querySelectorAll('.nav-item').forEach(item => {
            item.addEventListener('click', () => {
                document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
                document.querySelectorAll('.view-pane').forEach(v => v.classList.remove('active'));
                item.classList.add('active');
                const target = item.getAttribute('data-target');
                document.getElementById(target).classList.add('active');
                if (target === 'usersView') loadUsersDirectory();
                if (target === 'auditView') loadAuditLog();
                if (target === 'tenantsView') loadTenantsView();
            });
        });

        async function loadTenantsView() {
            const token = sessionStorage.getItem('admin_token');
            if (!token) return;
            const wrap = document.getElementById('tenantsTableWrap');
            wrap.innerHTML = '<p style="color:var(--text-dim);text-align:center;padding:24px;">Loading...</p>';
            try {
                const res = await fetch('/api/admin/tenants', { headers: { 'Authorization': token } });
                if (!res.ok) { wrap.innerHTML = '<p style="color:var(--danger);text-align:center;padding:24px;">Failed to load tenants.</p>'; return; }
                const data = await res.json();
                if (!data.tenants || data.tenants.length === 0) {
                    wrap.innerHTML = '<p style="color:var(--text-dim);text-align:center;padding:24px;">No tenants found.</p>'; return;
                }
                let html = '<table style="width:100%;border-collapse:collapse;">' +
                    '<thead><tr style="border-bottom:2px solid var(--border);text-align:left;">' +
                    '<th style="padding:12px;">Organisation</th>' +
                    '<th style="padding:12px;">Domain</th>' +
                    '<th style="padding:12px;">Employees</th>' +
                    '<th style="padding:12px;">Active Now</th>' +
                    '<th style="padding:12px;">SAML</th>' +
                    '<th style="padding:12px;">Last Activity</th>' +
                    '</tr></thead><tbody>';
                data.tenants.forEach(t => {
                    const samlBadge = t.saml_enabled ? '<span style="color:var(--secondary);font-weight:700;font-size:0.75rem;">ON</span>' : '<span style="color:var(--text-dim);font-size:0.75rem;">OFF</span>';
                    const lastSeen = t.lastSeen ? new Date(t.lastSeen).toLocaleString() : '—';
                    const logoHtml = t.logo_url
                        ? '<img src="' + t.logo_url + '" style="width:22px;height:22px;border-radius:4px;object-fit:cover;vertical-align:middle;margin-right:8px;">'
                        : '<span style="display:inline-block;width:22px;height:22px;border-radius:4px;background:var(--primary-dim);color:var(--primary);font-weight:700;font-size:0.7rem;text-align:center;line-height:22px;vertical-align:middle;margin-right:8px;">' + esc(t.name[0]) + '</span>';
                    html += '<tr style="border-bottom:1px solid var(--border);">' +
                        '<td style="padding:12px;font-weight:700;">' + logoHtml + esc(t.name) + '</td>' +
                        '<td style="padding:12px;color:var(--text-dim);font-size:0.9rem;">@' + esc(t.domain) + '</td>' +
                        '<td style="padding:12px;">' + t.userCount + ' <span style="color:var(--text-dim);font-size:0.8rem;">(' + t.adminCount + ' admin)</span></td>' +
                        '<td style="padding:12px;"><span style="color:var(--secondary);font-weight:700;">' + t.activeNow + '</span></td>' +
                        '<td style="padding:12px;">' + samlBadge + '</td>' +
                        '<td style="padding:12px;color:var(--text-dim);font-size:0.8rem;">' + lastSeen + '</td>' +
                        '</tr>';
                });
                html += '</tbody></table>';
                wrap.innerHTML = html;
            } catch (err) {
                wrap.innerHTML = '<p style="color:var(--danger);text-align:center;padding:24px;">Error loading tenants. Please try again.</p>';
            }
        }

        function showCreateTenantForm() {
            const overlay = document.createElement('div');
            overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9000;display:flex;align-items:center;justify-content:center;';
            overlay.innerHTML = '<div style="background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:28px;min-width:360px;max-width:480px;width:90%;">' +
                '<h3 style="margin:0 0 20px;">New Tenant</h3>' +
                '<label style="display:block;margin-bottom:4px;font-size:0.85rem;font-weight:600;">Organisation Name *</label>' +
                '<input id="ctName" placeholder="Acme Corp" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font-family:inherit;font-size:0.9rem;margin-bottom:12px;">' +
                '<label style="display:block;margin-bottom:4px;font-size:0.85rem;font-weight:600;">Domain *</label>' +
                '<input id="ctDomain" placeholder="acme.com" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font-family:inherit;font-size:0.9rem;margin-bottom:12px;">' +
                '<label style="display:block;margin-bottom:4px;font-size:0.85rem;font-weight:600;">Admin Email *</label>' +
                '<input id="ctAdminEmail" type="email" placeholder="admin@acme.com" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font-family:inherit;font-size:0.9rem;margin-bottom:12px;">' +
                '<label style="display:block;margin-bottom:4px;font-size:0.85rem;font-weight:600;">Admin Name</label>' +
                '<input id="ctAdminName" placeholder="Admin" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font-family:inherit;font-size:0.9rem;margin-bottom:12px;">' +
                '<label style="display:block;margin-bottom:4px;font-size:0.85rem;font-weight:600;">Admin Password *</label>' +
                '<input id="ctAdminPw" type="password" placeholder="min 8 characters" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);font-family:inherit;font-size:0.9rem;margin-bottom:20px;">' +
                '<div style="display:flex;gap:10px;justify-content:flex-end;">' +
                '<button onclick="this.closest(\'[style*=fixed]\').remove()" style="background:var(--surface);border:1px solid var(--border);color:var(--text);padding:8px 18px;border-radius:8px;cursor:pointer;font-family:inherit;font-weight:600;">Cancel</button>' +
                '<button id="ctSubmitBtn" onclick="submitCreateTenant()" style="background:var(--primary);color:#fff;border:none;padding:8px 18px;border-radius:8px;cursor:pointer;font-family:inherit;font-weight:700;">Create</button>' +
                '</div></div>';
            document.body.appendChild(overlay);
        }

        async function submitCreateTenant() {
            const name = document.getElementById('ctName').value.trim();
            const domain = document.getElementById('ctDomain').value.trim();
            const adminEmail = document.getElementById('ctAdminEmail').value.trim();
            const adminName = document.getElementById('ctAdminName').value.trim();
            const adminPassword = document.getElementById('ctAdminPw').value;
            if (!name) { showToast('Organisation name is required.', 'error'); return; }
            if (!domain) { showToast('Domain is required.', 'error'); return; }
            if (!adminEmail) { showToast('Admin email is required.', 'error'); return; }
            if (!adminPassword || adminPassword.length < 8) { showToast('Password must be at least 8 characters.', 'error'); return; }
            const btn = document.getElementById('ctSubmitBtn');
            if (btn) { btn.disabled = true; btn.textContent = 'Creating...'; }
            const token = sessionStorage.getItem('admin_token');
            try {
                const res = await fetch('/api/admin/tenants', {
                    method: 'POST',
                    headers: { 'Authorization': token, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, domain, adminEmail, adminName, adminPassword })
                });
                const data = await res.json();
                if (res.ok) {
                    document.querySelector('[style*="fixed"][style*="inset:0"]')?.remove();
                    showToast('Tenant "' + name + '" created.');
                    loadTenantsView();
                } else {
                    showToast(data.error || 'Failed to create tenant.', 'error', 5000);
                    if (btn) { btn.disabled = false; btn.textContent = 'Create'; }
                }
            } catch (err) {
                showToast('Connection error: ' + err.message, 'error', 5000);
                if (btn) { btn.disabled = false; btn.textContent = 'Create'; }
            }
        }

        function timeAgo(ts) {
            const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
            if (diff < 60) return diff + 's ago';
            if (diff < 3600) return Math.floor(diff/60) + 'm ago';
            if (diff < 86400) return Math.floor(diff/3600) + 'h ago';
            return Math.floor(diff/86400) + 'd ago';
        }

        const ACTION_LABEL = { user_created:'User Created', user_updated:'User Updated', user_deleted:'User Deleted', user_activated:'User Activated', user_deactivated:'User Deactivated', policy_updated:'Policy Updated' };
        window._auditLogData = [];

        function renderAuditRows(rows) {
            const wrap = document.getElementById('auditLogWrap');
            if (!rows || rows.length === 0) { wrap.innerHTML = '<p style="color:var(--text-dim);text-align:center;padding:24px;">No matching audit entries.</p>'; return; }
            let html = '<table style="width:100%;border-collapse:collapse;font-size:0.85rem;">' +
                '<thead><tr style="border-bottom:2px solid var(--border);text-align:left;">' +
                '<th style="padding:10px 12px;color:var(--text-dim);font-weight:600;">Time</th>' +
                '<th style="padding:10px 12px;color:var(--text-dim);font-weight:600;">Admin</th>' +
                '<th style="padding:10px 12px;color:var(--text-dim);font-weight:600;">Action</th>' +
                '<th style="padding:10px 12px;color:var(--text-dim);font-weight:600;">Target</th>' +
                '<th style="padding:10px 12px;color:var(--text-dim);font-weight:600;">Detail</th>' +
                '</tr></thead><tbody>';
            rows.forEach(e => {
                const actionColor = e.action === 'user_deleted' ? 'var(--danger)' : e.action === 'user_created' ? 'var(--secondary)' : 'var(--primary)';
                html += '<tr style="border-bottom:1px solid var(--border);">' +
                    '<td style="padding:10px 12px;color:var(--text-dim);white-space:nowrap;">' + timeAgo(e.created_at) + '</td>' +
                    '<td style="padding:10px 12px;font-weight:600;">' + esc(e.admin_email || '—') + '</td>' +
                    '<td style="padding:10px 12px;"><span style="font-size:0.75rem;font-weight:700;padding:2px 8px;border-radius:5px;background:' + actionColor + '22;color:' + actionColor + ';">' + esc(ACTION_LABEL[e.action] || e.action) + '</span></td>' +
                    '<td style="padding:10px 12px;color:var(--text-dim);">' + esc(e.target || '—') + '</td>' +
                    '<td style="padding:10px 12px;color:var(--text-dim);">' + esc(e.detail || '—') + '</td>' +
                    '</tr>';
            });
            html += '</tbody></table>';
            wrap.innerHTML = html;
        }

        function filterAuditLog() {
            const q = (document.getElementById('auditSearchInput')?.value || '').toLowerCase().trim();
            const action = document.getElementById('auditActionFilter')?.value || 'all';
            let rows = window._auditLogData;
            if (action !== 'all') rows = rows.filter(e => e.action === action);
            if (q) rows = rows.filter(e =>
                (e.admin_email || '').toLowerCase().includes(q) ||
                (e.target || '').toLowerCase().includes(q) ||
                (e.detail || '').toLowerCase().includes(q)
            );
            renderAuditRows(rows);
        }

        async function loadAuditLog() {
            const token = sessionStorage.getItem('admin_token');
            if (!token) return;
            const wrap = document.getElementById('auditLogWrap');
            wrap.innerHTML = '<p style="color:var(--text-dim);text-align:center;padding:24px;">Loading...</p>';
            try {
                const res = await fetch('/api/admin/audit?limit=200', { headers: { 'Authorization': token } });
                if (!res.ok) { wrap.innerHTML = '<p style="color:var(--danger);text-align:center;padding:24px;">Failed to load audit log.</p>'; return; }
                const data = await res.json();
                window._auditLogData = data.log || [];
                filterAuditLog();
            } catch (err) {
                wrap.innerHTML = '<p style="color:var(--danger);text-align:center;padding:24px;">Error loading audit log. Please try again.</p>';
            }
        }

        async function loadUsersDirectory() {
            const token = sessionStorage.getItem('admin_token');
            if (!token) return;
            try {
                const url = '/api/admin/users' + (currentTenantId ? '?tenant_id=' + currentTenantId : '');
                const res = await fetch(url, { headers: { 'Authorization': token } });
                if (!res.ok) return;
                const data = await res.json();
                window.currentEmployeesList = data.users.map(u => ({
                    ...u,
                    totalWorkHours: '--',
                    clockIn: '--',
                    focusPct: 0,
                    appUsage: [],
                    timelineSegments: []
                }));
                const tableBody = document.querySelector('#employeeAdminTable tbody');
                tableBody.innerHTML = '';
                if (data.users.length === 0) {
                    tableBody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-dim);">No employee accounts registered.</td></tr>';
                    return;
                }
                data.users.forEach((emp, index) => {
                    const row = document.createElement('tr');
                    row.style.borderBottom = '1px solid var(--border)';
                    const hasOverride = emp.break_interval_override !== null || emp.enforce_screen_lock_override !== null;
                    const overrideBadge = hasOverride ? ' <span style="font-size:0.65rem;font-weight:700;padding:2px 6px;border-radius:4px;background:var(--primary-dim);color:var(--primary);margin-left:6px;vertical-align:middle;">Override</span>' : '';
                    const isInactive = emp.status === 'inactive';
                    const statusClass = isInactive ? 'offline' : (emp.status === 'active' ? 'active' : (emp.status === 'idle' ? 'idle' : 'offline'));
                    const statusHtml = '<span class="status-pill ' + statusClass + '"><span class="status-dot"></span>' + (emp.status || 'offline').toUpperCase() + '</span>';
                    const inactiveBadge = isInactive ? ' <span style="font-size:0.65rem;font-weight:700;padding:2px 6px;border-radius:4px;background:rgba(239,68,68,0.1);color:var(--danger);margin-left:4px;">INACTIVE</span>' : '';
                    const avatarHtml = '<div style="display:flex;align-items:center;gap:10px;"><img src="' + esc(emp.avatar_url || '') + '" onerror="handleAvatarError(this)" style="width:28px;height:28px;border-radius:50%;object-fit:cover;background:var(--border);border:1px solid var(--border);' + (isInactive ? 'opacity:0.4;' : '') + '"><span style="font-weight:700;color:' + (isInactive ? 'var(--text-dim)' : 'var(--text)') + ';">' + esc(emp.name) + overrideBadge + inactiveBadge + '</span></div>';
                    const toggleLabel = isInactive ? 'Activate' : 'Deactivate';
                    const toggleStyle = isInactive
                        ? 'background:rgba(16,185,129,0.1);color:var(--secondary);padding:6px 10px;font-size:0.75rem;border-radius:6px;cursor:pointer;margin-right:4px;border:1px solid transparent;font-weight:600;font-family:inherit;'
                        : 'background:rgba(245,158,11,0.1);color:#f59e0b;padding:6px 10px;font-size:0.75rem;border-radius:6px;cursor:pointer;margin-right:4px;border:1px solid transparent;font-weight:600;font-family:inherit;';
                    row.innerHTML = '<td style="padding:12px;">' + avatarHtml + '</td>' +
                        '<td style="padding:12px;color:var(--text-dim);font-size:0.9rem;">' + esc(emp.email) + '</td>' +
                        '<td style="padding:12px;">' + statusHtml + '</td>' +
                        '<td style="padding:12px;">--</td>' +
                        '<td style="padding:12px;">--</td>' +
                        '<td style="padding:12px;text-align:right;white-space:nowrap;">' +
                            '<button onclick="openEditUserModal(' + index + ')" style="background:var(--primary-dim);color:var(--primary);padding:6px 10px;font-size:0.75rem;border-radius:6px;cursor:pointer;margin-right:4px;border:1px solid transparent;font-weight:600;font-family:inherit;">Edit</button>' +
                            '<button onclick="handleToggleUserStatus(' + emp.id + ',' + !isInactive + ')" style="' + toggleStyle + '">' + toggleLabel + '</button>' +
                            '<button onclick="handleResetPassword(' + emp.id + ')" style="background:rgba(234,179,8,0.08);color:#b45309;padding:6px 10px;font-size:0.75rem;border-radius:6px;cursor:pointer;margin-right:4px;border:1px solid transparent;font-weight:600;font-family:inherit;">Reset PW</button>' +
                            '<button onclick="handleDeleteUser(' + emp.id + ')" style="background:rgba(239,68,68,0.08);color:var(--danger);padding:6px 10px;font-size:0.75rem;border-radius:6px;cursor:pointer;border:1px solid transparent;font-weight:600;font-family:inherit;">Delete</button>' +
                        '</td>';
                    tableBody.appendChild(row);
                });
            } catch (err) {
                console.error('loadUsersDirectory error:', err);
            }
        }

        // Tooltip logic
        const tooltip = document.getElementById('timelineTooltip');
        function showTooltip(e, text) {
            tooltip.textContent = text;
            tooltip.style.display = 'block';
            tooltip.style.left = (e.pageX + 15) + 'px';
            tooltip.style.top = (e.pageY + 15) + 'px';
        }
        function hideTooltip() {
            tooltip.style.display = 'none';
        }

        let currentTenantId = 1;
        let selectedTenantData = null;
        let isSamlEnabled = false;
        let samlSsoUrl = null;

        function esc(str) {
            if (str === null || str === undefined) return '';
            return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
        }

        function showToast(msg, type = 'success', ms = 3000) {
            const container = document.getElementById('adminToast');
            const el = document.createElement('div');
            el.className = 'toast-msg ' + type;
            el.textContent = msg;
            container.appendChild(el);
            setTimeout(() => el.remove(), ms);
        }

        // Check authentication state
        function checkAdminAuth() {
            const token = sessionStorage.getItem('admin_token');
            const adminName = sessionStorage.getItem('admin_name');
            const adminRole = sessionStorage.getItem('admin_role');

            if (!token) {
                document.getElementById('adminLoginOverlay').style.display = 'flex';
                document.querySelector('.sidebar').style.display = 'none';
                document.querySelector('.main-container').style.display = 'none';
                return false;
            }

            document.getElementById('adminLoginOverlay').style.display = 'none';
            document.querySelector('.sidebar').style.display = 'flex';
            document.querySelector('.main-container').style.display = 'flex';
            document.getElementById('sidebarAdminName').textContent = adminName || 'Admin';
            document.getElementById('sidebarAdminRole').textContent = adminRole === 'superadmin' ? 'Super Admin' : 'Company Admin';
            // Show tenants nav only for superadmin
            document.querySelectorAll('.superadmin-only').forEach(el => {
                el.style.display = adminRole === 'superadmin' ? 'flex' : 'none';
            });

            return true;
        }

        async function handleAdminLogin() {
            const email = document.getElementById('adminEmail').value.trim();
            const loginError = document.getElementById('adminLoginError');
            const loginBtn = document.getElementById('adminLoginBtn');

            if (!email) {
                loginError.textContent = 'Please enter your email address';
                loginError.style.display = 'block';
                return;
            }

            if (isSamlEnabled && samlSsoUrl) {
                loginBtn.disabled = true;
                loginBtn.textContent = 'Redirecting to Corporate SSO...';
                loginError.style.display = 'none';

                const onSsoMessage = async function(event) {
                    if (event.data && event.data.samlToken) {
                        window.removeEventListener('message', onSsoMessage);
                        sessionStorage.setItem('admin_token', event.data.samlToken);
                        try {
                            const payload = JSON.parse(atob(event.data.samlToken));
                            sessionStorage.setItem('admin_name', payload.email ? payload.email.split('@')[0] : 'Admin');
                            sessionStorage.setItem('admin_role', payload.role || 'admin');
                        } catch (e) {
                            sessionStorage.setItem('admin_name', 'Admin');
                            sessionStorage.setItem('admin_role', 'admin');
                        }

                        loginBtn.disabled = false;
                        loginBtn.textContent = 'Sign In with Corporate SSO';

                        if (checkAdminAuth()) {
                            await fetchTenants();
                        }
                    }
                };
                window.addEventListener('message', onSsoMessage);
                window.open(samlSsoUrl, 'Corporate SSO Sign-in', 'width=500,height=600');
                
                setTimeout(() => {
                    if (loginBtn.disabled && loginBtn.textContent.includes('Redirecting')) {
                        loginBtn.disabled = false;
                        loginBtn.textContent = 'Sign In with Corporate SSO';
                    }
                }, 10000);
                return;
            }

            const password = document.getElementById('adminPassword').value.trim();
            if (!password) {
                loginError.textContent = 'Please enter your password';
                loginError.style.display = 'block';
                return;
            }

            loginBtn.disabled = true;
            loginBtn.textContent = 'Verifying credentials...';
            loginError.style.display = 'none';

            try {
                const res = await fetch('/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, password })
                });

                const data = await res.json();
                if (res.ok) {
                    if (data.user.role !== 'admin' && data.user.role !== 'superadmin') {
                        loginError.textContent = 'Access denied. Account is not an administrator.';
                        loginError.style.display = 'block';
                    } else {
                        sessionStorage.setItem('admin_token', data.token);
                        sessionStorage.setItem('admin_name', data.user.name);
                        sessionStorage.setItem('admin_role', data.user.role);
                        
                        document.getElementById('adminEmail').value = '';
                        document.getElementById('adminPassword').value = '';
                        
                        if (checkAdminAuth()) {
                            await fetchTenants();
                        }
                    }
                } else {
                    loginError.textContent = data.error || 'Invalid credentials';
                    loginError.style.display = 'block';
                }
            } catch (err) {
                loginError.textContent = 'Server connection failed: ' + err.message;
                loginError.style.display = 'block';
            } finally {
                loginBtn.disabled = false;
                loginBtn.textContent = 'Sign In as Admin';
            }
        }

        function handleAdminLogout() {
            sessionStorage.removeItem('admin_token');
            sessionStorage.removeItem('admin_name');
            sessionStorage.removeItem('admin_role');
            checkAdminAuth();
        }

        // Shared Admin Profile Population
        function populateAdminProfile(admin) {
            if (!admin) return;
            document.getElementById('sidebarAdminName').textContent = admin.name || 'Admin';
            document.getElementById('sidebarAdminAvatar').src = admin.avatar_url || '';
            
            document.getElementById('profilePreviewName').textContent = admin.name || 'Admin';
            document.getElementById('profilePreviewEmail').textContent = admin.email || '';
            
            if (document.activeElement !== document.getElementById('profileName')) {
                document.getElementById('profileName').value = admin.name || '';
            }
            if (document.activeElement !== document.getElementById('profileEmail')) {
                document.getElementById('profileEmail').value = admin.email || '';
            }
            document.getElementById('profileAvatarUrl').value = admin.avatar_url || '';
            document.getElementById('profileAvatarPreview').src = admin.avatar_url || '';
            if (admin.avatar_url) {
                document.getElementById('profileFileName').textContent = 'Avatar Image Uploaded';
            } else {
                document.getElementById('profileFileName').textContent = 'No file chosen';
            }
        }

        // Fetch Tenants list and load first
        async function fetchTenants() {
            if (!checkAdminAuth()) return;
            const token = sessionStorage.getItem('admin_token');
            try {
                const res = await fetch('/api/admin/metrics', {
                    headers: { 'Authorization': token }
                });
                if (res.status === 401) {
                    handleAdminLogout();
                    return;
                }
                const data = await res.json();
                
                // Populate Tenant Select
                const select = document.getElementById('tenantSelect');
                select.innerHTML = '';
                data.tenants.forEach(t => {
                    const opt = document.createElement('option');
                    opt.value = t.id;
                    opt.textContent = t.name;
                    select.appendChild(opt);
                });

                // Show/hide tenant selector group based on role
                const selectorGroup = document.querySelector('.tenant-selector-group');
                if (data.role === 'superadmin') {
                    selectorGroup.style.display = 'flex';
                } else {
                    selectorGroup.style.display = 'none';
                }

                currentTenantId = data.tenant.id;
                select.value = currentTenantId;
                
                // Populate Admin profile details on load!
                populateAdminProfile(data.admin);
                
                await renderMetrics(data);
            } catch (err) {
                console.error('Failed to load tenants list:', err);
            }
        }

        async function loadTenantMetrics() {
            if (!checkAdminAuth()) return;
            const token = sessionStorage.getItem('admin_token');
            const select = document.getElementById('tenantSelect');
            const queryParam = select && select.value ? '?tenant_id=' + select.value : '';

            try {
                const res = await fetch('/api/admin/metrics' + queryParam, {
                    headers: { 'Authorization': token }
                });
                if (res.status === 401) {
                    handleAdminLogout();
                    return;
                }
                const data = await res.json();
                currentTenantId = data.tenant.id;
                
                // Populate Admin Profile Settings & Sidebar Avatar
                populateAdminProfile(data.admin);
                
                await renderMetrics(data);
            } catch (err) {
                console.error('Failed to load metrics:', err);
            }
        }

        async function renderMetrics(data) {
            selectedTenantData = data;

            // 1. Update branding headers
            document.getElementById('headerTenantName').textContent = data.tenant.name;
            document.getElementById('headerTenantDomain').textContent = 'Official domain: @' + data.tenant.domain;
            
            const sidebarLogo = document.getElementById('sidebarLogoLetter');
            sidebarLogo.textContent = data.tenant.name.slice(0, 1).toUpperCase();
            
            if (data.tenant.logo_url) {
                sidebarLogo.style.backgroundImage = "url('" + data.tenant.logo_url + "')";
                sidebarLogo.style.backgroundSize = 'cover';
                sidebarLogo.textContent = '';
            } else {
                sidebarLogo.style.backgroundImage = 'none';
                sidebarLogo.style.background = 'linear-gradient(135deg, var(--primary), var(--secondary))';
            }

            // 2. Populate SAML settings
            document.getElementById('companyName').value = data.tenant.name;
            document.getElementById('companyDomain').value = data.tenant.domain;
            document.getElementById('logoUrl').value = data.tenant.logo_url || '';
            if (data.tenant.logo_url) {
                document.getElementById('logoFileName').textContent = 'Branding Logo Uploaded';
            } else {
                document.getElementById('logoFileName').textContent = 'No file chosen';
            }
            document.getElementById('samlEnabled').checked = data.tenant.saml_enabled === 1;
            document.getElementById('samlIssuer').value = data.tenant.saml_issuer || '';
            document.getElementById('samlEntryPoint').value = data.tenant.saml_entry_point || '';
            document.getElementById('samlCert').value = data.tenant.saml_cert || '';
            document.getElementById('officeWifiSsid').value = data.tenant.office_wifi_ssid || '';
            document.getElementById('officeLatitude').value = (data.tenant.office_latitude !== null && data.tenant.office_latitude !== undefined) ? data.tenant.office_latitude : '';
            document.getElementById('officeLongitude').value = (data.tenant.office_longitude !== null && data.tenant.office_longitude !== undefined) ? data.tenant.office_longitude : '';
            document.getElementById('officeGeofenceRadius').value = (data.tenant.office_geofence_radius !== null && data.tenant.office_geofence_radius !== undefined) ? data.tenant.office_geofence_radius : '';

            // 3. Populate Policies form
            if (data.policy) {
                document.getElementById('breakInterval').value = data.policy.break_interval_minutes;
                document.getElementById('enforceLock').checked = data.policy.enforce_screen_lock === 1;
                document.getElementById('activeHoursStart').value = data.policy.active_hours_start || '09:00';
                document.getElementById('activeHoursEnd').value = data.policy.active_hours_end || '18:00';
            }

            // 4. Update Telemetry Cards
            const empCount = data.employees.length;
            document.getElementById('telOnline').textContent = data.employees.filter(e => e.status === 'active').length;
            document.getElementById('telAttended').textContent = empCount;
            document.getElementById('telIdle').textContent = data.employees.filter(e => e.status === 'away').length;
            document.getElementById('telLeave').textContent = data.employees.filter(e => e.status === 'break').length;

            // 5. Update Wellness widget to Team statistics by default & Render Company App Analytics
            resetWellnessToTeam();
            renderCompanyAppAnalytics(data);

            // 6. Populate Timeline Rows
            const timelineList = document.getElementById('timelineContainerList');
            timelineList.innerHTML = '';
            if (empCount === 0) {
                timelineList.innerHTML = '<p style="color:var(--text-dim); text-align:center;">No employee tracking logs synced yet.</p>';
            } else {
                data.employees.forEach(emp => {
                    const tr = document.createElement('div');
                    tr.className = 'timeline-row-item';
                    tr.setAttribute('data-user-id', emp.id);
                    tr.style.cursor = 'pointer';
                    tr.onclick = () => selectEmployee(emp.id);
                    
                    const statusClass = emp.status === 'active' ? 'active' : (emp.status === 'idle' ? 'idle' : 'offline');
                    const statusLabel = esc((emp.status || 'offline').toUpperCase());
                    const initial = esc(emp.name.slice(0,1).toUpperCase());
                    const userProfile = '<div class="timeline-user-profile">' +
                        '<div class="user-avatar" style="background:#e0f2fe; color:var(--accent); font-size:0.8rem; font-weight:700;">' + initial + '</div>' +
                        '<div>' +
                            '<strong style="font-size:0.85rem; display:block; max-width:80px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + esc(emp.name) + '</strong>' +
                            '<span class="status-pill ' + statusClass + '" style="font-size:0.65rem; padding: 2px 6px; margin-top: 4px; gap: 4px;"><span class="status-dot" style="width: 5px; height: 5px;"></span>' + statusLabel + '</span>' +
                        '</div>' +
                    '</div>';
                    
                    let timelineBar = '<div class="timeline-bar">';
                    if (emp.timelineSegments && emp.timelineSegments.length > 0) {
                        emp.timelineSegments.forEach(seg => {
                            timelineBar += '<div class="timeline-segment ' + seg.type + '" style="width: ' + seg.width + '%;"' +
                                ' data-title="' + esc(seg.title) + '"' +
                                ' onmouseenter="showTooltip(event, this.dataset.title)"' +
                                ' onmouseleave="hideTooltip()"' +
                                '></div>';
                        });
                    } else {
                        timelineBar += '<div class="timeline-segment other" style="width: 100%;"' +
                            ' data-title="No activity logged today"' +
                            ' onmouseenter="showTooltip(event, this.dataset.title)"' +
                            ' onmouseleave="hideTooltip()"' +
                            '></div>';
                    }
                    timelineBar += '</div>';
                    
                    tr.innerHTML = userProfile + timelineBar;
                    timelineList.appendChild(tr);
                });
            }

            // 7. Update Employee List Table
            const tableBody = document.querySelector('#employeeAdminTable tbody');
            tableBody.innerHTML = '';
            window.currentEmployeesList = data.employees;
            if (empCount === 0) {
                tableBody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-dim);">No employee accounts registered.</td></tr>';
            } else {
                data.employees.forEach((emp, index) => {
                    const row = document.createElement('tr');
                    row.style.borderBottom = '1px solid var(--border)';
                    row.style.cursor = 'pointer';
                    row.onclick = (e) => {
                        if (e.target.tagName === 'BUTTON') return;
                        selectEmployee(emp.id);
                    };
                    
                    const statusClass = emp.status === 'active' ? 'active' : (emp.status === 'idle' ? 'idle' : 'offline');
                    const statusHtml = '<span class="status-pill ' + statusClass + '"><span class="status-dot"></span>' + (emp.status || 'offline').toUpperCase() + '</span>';
                    
                    const hasOverride = emp.break_interval_override !== null || emp.enforce_screen_lock_override !== null;
                    const overrideBadge = hasOverride ? ' <span style="font-size:0.65rem; font-weight:700; padding:2px 6px; border-radius:4px; background:var(--primary-dim); color:var(--primary); margin-left:6px; vertical-align:middle; text-transform:uppercase;">Override</span>' : '';
                    
                    const avatarHtml = '<div style="display:flex; align-items:center; gap:10px;">' +
                        '<img src="' + esc(emp.avatar_url || '') + '" onerror="handleAvatarError(this)" style="width:28px; height:28px; border-radius:50%; object-fit:cover; background:var(--border); border:1px solid var(--border);">' +
                        '<span style="font-weight:700; color:var(--text);">' + esc(emp.name) + overrideBadge + '</span>' +
                        '</div>';

                    row.innerHTML = '<td style="padding:12px;">' + avatarHtml + '</td>' +
                        '<td style="padding:12px; color:var(--text-dim); font-size:0.9rem;">' + esc(emp.email) + '</td>' +
                        '<td style="padding:12px;">' + statusHtml + '</td>' +
                        '<td style="padding:12px; font-weight:600;">' + (emp.clockIn || '09:00 AM') + '</td>' +
                        '<td style="padding:12px; font-weight:700;">' + emp.totalWorkHours + ' hrs</td>' +
                        '<td style="padding:12px; text-align:right; white-space:nowrap;">' +
                            '<button onclick="openEditUserModal(' + index + ')" style="background:var(--primary-dim); color:var(--primary); padding:6px 12px; font-size:0.75rem; border-radius:6px; cursor:pointer; margin-right:8px; border:1px solid transparent; font-weight:600; font-family:inherit;">Edit</button>' +
                            '<button onclick="handleDeleteUser(' + emp.id + ')" style="background:rgba(239,68,68,0.08); color:var(--danger); padding:6px 12px; font-size:0.75rem; border-radius:6px; cursor:pointer; border:1px solid transparent; font-weight:600; font-family:inherit;">Delete</button>' +
                        '</td>';
                    tableBody.appendChild(row);
                });
            }

            // 8. Update Overtime banner dynamically
            const scheduledHrs = data.scheduledHours || 8.0;
            const overtimeBanner = document.querySelector('.alert-banner');
            if (empCount > 0) {
                const empsSorted = [...data.employees].sort((a, b) => parseFloat(b.totalWorkHours) - parseFloat(a.totalWorkHours));
                const topEmp = empsSorted[0];
                const topHours = parseFloat(topEmp.totalWorkHours);
                if (topHours > scheduledHrs) {
                    const extraHrs = topHours - scheduledHrs;
                    const extraHrsInt = Math.floor(extraHrs);
                    const extraMins = Math.round((extraHrs - extraHrsInt) * 60);
                    const extraStr = (extraHrsInt > 0 ? extraHrsInt + 'h ' : '') + extraMins + 'm';
                    document.getElementById('overtimeAlertText').textContent = topEmp.name + ' recorded the highest overtime ' + extraStr + ' beyond scheduled working hours (' + scheduledHrs.toFixed(1) + 'h/day).';
                    overtimeBanner.style.display = 'flex';
                } else {
                    overtimeBanner.style.display = 'none';
                }
            } else {
                overtimeBanner.style.display = 'none';
            }
        }

        // Form Submit: Save SAML Settings
        document.getElementById('samlForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const payload = {
                tenant_id: currentTenantId,
                company_name: document.getElementById('companyName').value.trim(),
                company_domain: document.getElementById('companyDomain').value.trim(),
                logo_url: document.getElementById('logoUrl').value.trim(),
                saml_enabled: document.getElementById('samlEnabled').checked,
                saml_entry_point: document.getElementById('samlEntryPoint').value.trim(),
                saml_issuer: document.getElementById('samlIssuer').value.trim(),
                saml_cert: document.getElementById('samlCert').value.trim()
            };

            const brandingPayload = {
                tenant_id: currentTenantId,
                office_wifi_ssid: document.getElementById('officeWifiSsid').value.trim(),
                office_latitude: document.getElementById('officeLatitude').value ? parseFloat(document.getElementById('officeLatitude').value) : null,
                office_longitude: document.getElementById('officeLongitude').value ? parseFloat(document.getElementById('officeLongitude').value) : null,
                office_geofence_radius: document.getElementById('officeGeofenceRadius').value ? parseFloat(document.getElementById('officeGeofenceRadius').value) : null
            };

            try {
                const res = await fetch('/api/admin/tenant/settings', {
                    method: 'POST',
                    headers: { 
                        'Content-Type': 'application/json',
                        'Authorization': sessionStorage.getItem('admin_token')
                    },
                    body: JSON.stringify(payload)
                });
                
                const resBranding = await fetch('/api/admin/branding', {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': sessionStorage.getItem('admin_token')
                    },
                    body: JSON.stringify(brandingPayload)
                });

                if (res.ok && resBranding.ok) {
                    showToast('SAML, branding, and geofencing updated.');
                    await fetchTenants();
                } else {
                    const errText = !res.ok ? await res.text() : await resBranding.text();
                    showToast('Save failed: ' + errText, 'error', 5000);
                }
            } catch (err) {
                showToast('Save failed: ' + err.message, 'error', 5000);
            }
        });

        // Form Submit: Save Policies
        document.getElementById('policyForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const break_interval_minutes = parseInt(document.getElementById('breakInterval').value);
            const enforce_screen_lock = document.getElementById('enforceLock').checked;
            const active_hours_start = document.getElementById('activeHoursStart').value || '09:00';
            const active_hours_end = document.getElementById('activeHoursEnd').value || '18:00';

            try {
                const res = await fetch('/api/admin/policies', {
                    method: 'POST',
                    headers: { 
                        'Content-Type': 'application/json',
                        'Authorization': sessionStorage.getItem('admin_token')
                    },
                    body: JSON.stringify({ tenant_id: currentTenantId, break_interval_minutes, enforce_screen_lock, active_hours_start, active_hours_end })
                });
                if (res.ok) {
                    showToast('Policy deployed successfully.');
                    await loadTenantMetrics();
                } else {
                    const d = await res.json().catch(() => ({}));
                    showToast('Policy deployment failed: ' + (d.error || res.status), 'error', 5000);
                }
            } catch (err) {
                showToast('Policy deployment failed: ' + err.message, 'error', 5000);
            }
        });

        function selectEmployee(empId) {
            const emp = selectedTenantData.employees.find(e => e.id === empId);
            if (!emp) return;

            document.querySelectorAll('.timeline-row-item').forEach(item => {
                item.classList.remove('selected-employee');
                if (item.getAttribute('data-user-id') == empId) {
                    item.classList.add('selected-employee');
                }
            });

            // ── Update Wellness Index Widget to Selected Employee ──
            document.getElementById('wellnessTitle').textContent = 'Employee Wellness Index';
            document.getElementById('wellnessSubtitle').textContent = 'Individual focus density index';
            document.getElementById('wellnessResetBtn').style.display = 'block';

            document.getElementById('wellName').textContent = emp.name;
            const statusClass = emp.status === 'active' ? 'active' : (emp.status === 'idle' ? 'idle' : 'offline');
            const statusLabel = emp.status === 'active' ? 'ACTIVE' : (emp.status || 'offline').toUpperCase();
            
            const wellStatus = document.getElementById('wellStatus');
            wellStatus.className = 'status-pill ' + statusClass;
            wellStatus.innerHTML = '<span class="status-dot"></span>' + statusLabel;
            
            document.getElementById('wellClockIn').textContent = emp.clockIn || '09:00 AM';
            document.getElementById('wellFocusPct').textContent = emp.focusPct + '%';
            document.getElementById('wellActivityPct').textContent = (emp.focusPct > 0 ? Math.round(emp.focusPct * 0.25) : 18.5) + '%';
            
            const avatar = document.getElementById('wellAvatar');
            avatar.textContent = emp.name.slice(0, 1).toUpperCase();
            avatar.style.background = 'linear-gradient(135deg, var(--primary), var(--secondary))';
            
            const circle = document.getElementById('wellRadialCircle');
            const circumference = 314.15;
            const offset = circumference - (emp.focusPct / 100) * circumference;
            circle.setAttribute('stroke-dashoffset', offset);

            // ── Update Focus & App Audit Card ──
            const auditCard = document.getElementById('employeeAuditCard');
            auditCard.style.display = 'flex';

            document.getElementById('auditName').textContent = emp.name;
            document.getElementById('auditEmail').textContent = emp.email;
            document.getElementById('auditAvatar').textContent = emp.name.slice(0, 1).toUpperCase();

            // Formatter helper
            function formatDuration(sec) {
                if (!sec || sec < 0) return '0m';
                const hrs = Math.floor(sec / 3600);
                const mins = Math.floor((sec % 3600) / 60);
                if (hrs > 0) {
                    return hrs + 'h ' + mins + 'm';
                }
                return mins + 'm';
            }

            const appList = document.getElementById('auditAppUsageList');
            appList.innerHTML = '';
            if (!emp.appUsage || emp.appUsage.length === 0) {
                appList.innerHTML = '<p style="color:var(--text-dim); font-size:0.85rem; margin:0;">No app usage telemetry synchronized yet.</p>';
            } else {
                const maxSeconds = Math.max(...emp.appUsage.map(a => a.total_seconds), 1);
                emp.appUsage.forEach(app => {
                    const pct = Math.round((app.total_seconds / maxSeconds) * 100);
                    const item = document.createElement('div');
                    item.style.display = 'flex';
                    item.style.flexDirection = 'column';
                    item.style.gap = '4px';
                    item.innerHTML = 
                        '<div style="display:flex; justify-content:space-between; font-size:0.8rem; font-weight:600;">' +
                            '<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:160px; color:var(--text);">' + esc(app.app_name) + '</span>' +
                            '<span style="color:var(--text-dim);">' + formatDuration(app.total_seconds) + '</span>' +
                        '</div>' +
                        '<div style="background:var(--border); height:6px; border-radius:99px; overflow:hidden;">' +
                            '<div style="background:linear-gradient(to right, var(--primary), var(--secondary)); width:' + pct + '%; height:100%; border-radius:99px;"></div>' +
                        '</div>';
                    appList.appendChild(item);
                });
            }

            const streakVal = emp.focusPct > 85 ? '<span style="color:var(--danger);">⚠️ High Strain Risk</span>' : '<span style="color:var(--secondary);">✓ Normal</span>';
            document.getElementById('diagStreak').innerHTML = streakVal;

            const _sched = (selectedTenantData && selectedTenantData.scheduledHours) ? selectedTenantData.scheduledHours : 8.0;
            const otVal = parseFloat(emp.totalWorkHours) > _sched ? '<span style="color:#f59e0b;">⚠️ Overtime (' + (parseFloat(emp.totalWorkHours) - _sched).toFixed(1) + 'h)</span>' : '<span style="color:var(--text-dim);">No Overtime</span>';
            document.getElementById('diagOvertime').innerHTML = otVal;

            let lockVal = '<span style="color:var(--text-dim);">Default (Enforced)</span>';
            if (emp.enforce_screen_lock_override !== null) {
                lockVal = emp.enforce_screen_lock_override === 1 ? '<span style="color:var(--secondary);">Custom (Enforced)</span>' : '<span style="color:var(--danger);">Custom (Disabled)</span>';
            } else if (selectedTenantData.policy && selectedTenantData.policy.enforce_screen_lock === 0) {
                lockVal = '<span style="color:var(--danger);">Default (Disabled)</span>';
            }
            document.getElementById('diagLockOverride').innerHTML = lockVal;
        }

        function resetWellnessToTeam() {
            if (!selectedTenantData || selectedTenantData.employees.length === 0) return;
            
            document.getElementById('wellnessTitle').textContent = 'Team Wellness Index';
            document.getElementById('wellnessSubtitle').textContent = 'Average focus density index';
            document.getElementById('wellnessResetBtn').style.display = 'none';
            
            const emps = selectedTenantData.employees;
            const avgFocus = Math.round(emps.reduce((sum, e) => sum + (e.focusPct || 0), 0) / emps.length);
            const onlineCount = emps.filter(e => e.status === 'active').length;
            
            document.getElementById('wellName').textContent = 'Entire Team';
            
            const wellStatus = document.getElementById('wellStatus');
            wellStatus.className = 'status-pill active';
            wellStatus.innerHTML = '<span class="status-dot"></span>' + onlineCount + ' ONLINE';
            
            let earliest = null;
            emps.forEach(e => {
                if (e.clockIn) {
                    if (!earliest || e.clockIn < earliest) earliest = e.clockIn;
                }
            });
            document.getElementById('wellClockIn').textContent = earliest || '09:00 AM';
            document.getElementById('wellFocusPct').textContent = avgFocus + '%';
            document.getElementById('wellActivityPct').textContent = Math.round(avgFocus * 0.25) + '%';
            
            const avatar = document.getElementById('wellAvatar');
            avatar.textContent = 'T';
            avatar.style.background = 'linear-gradient(135deg, var(--primary), var(--secondary))';
            
            const circle = document.getElementById('wellRadialCircle');
            const circumference = 314.15;
            const offset = circumference - (avgFocus / 100) * circumference;
            circle.setAttribute('stroke-dashoffset', offset);

            document.getElementById('employeeAuditCard').style.display = 'none';
            document.querySelectorAll('.timeline-row-item').forEach(item => {
                item.classList.remove('selected-employee');
            });
        }

        function renderCompanyAppAnalytics(data) {
            const companyApps = {};
            data.employees.forEach(emp => {
                if (emp.appUsage) {
                    emp.appUsage.forEach(app => {
                        companyApps[app.app_name] = (companyApps[app.app_name] || 0) + app.total_seconds;
                    });
                }
            });

            const sortedApps = Object.entries(companyApps)
                .map(entry => ({ name: entry[0], seconds: entry[1] }))
                .sort((a, b) => b.seconds - a.seconds)
                .slice(0, 5);

            const companyAppList = document.getElementById('companyAppUsageList');
            companyAppList.innerHTML = '';
            
            function formatDuration(sec) {
                if (!sec || sec < 0) return '0m';
                const hrs = Math.floor(sec / 3600);
                const mins = Math.floor((sec % 3600) / 60);
                if (hrs > 0) return hrs + 'h ' + mins + 'm';
                return mins + 'm';
            }

            if (sortedApps.length === 0) {
                companyAppList.innerHTML = '<p style="color:var(--text-dim); font-size:0.85rem; margin:0;">No app telemetry synchronized yet.</p>';
            } else {
                const maxSeconds = Math.max(...sortedApps.map(a => a.seconds), 1);
                sortedApps.forEach(app => {
                    const pct = Math.round((app.seconds / maxSeconds) * 100);
                    const item = document.createElement('div');
                    item.style.display = 'flex';
                    item.style.flexDirection = 'column';
                    item.style.gap = '4px';
                    item.innerHTML = 
                        '<div style="display:flex; justify-content:space-between; font-size:0.8rem; font-weight:600;">' +
                            '<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:160px; color:var(--text);">' + esc(app.name) + '</span>' +
                            '<span style="color:var(--text-dim);">' + formatDuration(app.seconds) + '</span>' +
                        '</div>' +
                        '<div style="background:var(--border); height:6px; border-radius:99px; overflow:hidden;">' +
                            '<div style="background:linear-gradient(to right, var(--secondary), var(--primary)); width:' + pct + '%; height:100%; border-radius:99px;"></div>' +
                        '</div>';
                    companyAppList.appendChild(item);
                });
            }
        }

        function filterTimelineList() {
            const query = document.getElementById('employeeSearchInput').value.toLowerCase().trim();
            const statusFilter = document.getElementById('employeeStatusFilter').value;
            
            document.querySelectorAll('.timeline-row-item').forEach(item => {
                const userId = item.getAttribute('data-user-id');
                const emp = selectedTenantData.employees.find(e => e.id == userId);
                if (!emp) return;
                
                const matchesQuery = emp.name.toLowerCase().includes(query) || emp.email.toLowerCase().includes(query);
                const matchesStatus = statusFilter === 'all' || emp.status === statusFilter;
                
                if (matchesQuery && matchesStatus) {
                    item.style.display = 'flex';
                } else {
                    item.style.display = 'none';
                }
            });
        }

        function filterDirectoryList() {
            const query = document.getElementById('directorySearchInput').value.toLowerCase().trim();
            const rows = document.querySelectorAll('#employeeAdminTable tbody tr');
            if (rows.length === 1 && rows[0].textContent.includes('No employee accounts')) return;
            
            rows.forEach((row, index) => {
                const emp = window.currentEmployeesList[index];
                if (!emp) return;
                
                const matchesQuery = emp.name.toLowerCase().includes(query) || emp.email.toLowerCase().includes(query);
                if (matchesQuery) {
                    row.style.display = '';
                } else {
                    row.style.display = 'none';
                }
            });
        }

        function exportEmployeeCSV() {
            if (!window.currentEmployeesList || window.currentEmployeesList.length === 0) {
                showToast('No employee data to export.', 'error'); return;
            }
            
            function formatDuration(sec) {
                if (!sec || sec < 0) return '0m';
                const hrs = Math.floor(sec / 3600);
                const mins = Math.floor((sec % 3600) / 60);
                if (hrs > 0) {
                    return hrs + 'h ' + mins + 'm';
                }
                return mins + 'm';
            }

            let csv = 'Employee ID,Name,Email,Status,Clock-In,Total Worked Hours,Total Screen Hours,Focus Percentage,Top Applications\\n';
            window.currentEmployeesList.forEach(emp => {
                const topApps = emp.appUsage ? emp.appUsage.map(a => a.app_name + ' (' + formatDuration(a.total_seconds) + ')').join('; ') : '';
                csv += '"' + emp.id + '","' + emp.name + '","' + emp.email + '","' + emp.status + '","' + (emp.clockIn || '09:00 AM') + '","' + emp.totalWorkHours + '","' + emp.totalScreenTime + '","' + emp.focusPct + '%","' + topApps.replace(/"/g, '""') + '"\\n';
            });

            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.setAttribute('href', url);
            const filename = (selectedTenantData && selectedTenantData.tenant ? selectedTenantData.tenant.name.replace(/\s+/g, '_') : 'Employee') + '_Telemetry_Report.csv';
            link.setAttribute('download', filename);
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }

        // Dynamic admin logo lookup based on email domain input
        async function lookupAdminBranding() {
            const email = document.getElementById('adminEmail').value.trim();
            const logoContainer = document.getElementById('adminLogoContainer');
            const logoImg = document.getElementById('adminLogoImg');
            const loginHeader = document.getElementById('adminLoginHeader');
            const passwordField = document.getElementById('adminPassword');
            const passwordGroup = passwordField ? passwordField.closest('.form-group') : null;
            const loginBtn = document.getElementById('adminLoginBtn');

            if (!email || !email.includes('@')) {
                logoContainer.style.display = 'none';
                logoImg.src = '';
                loginHeader.textContent = 'Oozee Cloud Admin Console';
                isSamlEnabled = false;
                samlSsoUrl = null;
                if (passwordGroup) passwordGroup.style.display = 'block';
                if (loginBtn) loginBtn.textContent = 'Sign In as Admin';
                return;
            }

            try {
                const res = await fetch('/api/auth/saml/check', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email })
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data.companyLogo) {
                        logoImg.src = data.companyLogo;
                        logoContainer.style.display = 'flex';
                    } else {
                        logoContainer.style.display = 'none';
                        logoImg.src = '';
                    }
                    if (data.companyName) {
                        loginHeader.textContent = data.companyName + ' Admin Console';
                    } else {
                        loginHeader.textContent = 'Oozee Cloud Admin Console';
                    }

                    if (data.samlEnabled) {
                        isSamlEnabled = true;
                        samlSsoUrl = data.ssoUrl;
                        if (passwordGroup) passwordGroup.style.display = 'none';
                        if (loginBtn) loginBtn.textContent = 'Sign In with Corporate SSO';
                    } else {
                        isSamlEnabled = false;
                        samlSsoUrl = null;
                        if (passwordGroup) passwordGroup.style.display = 'block';
                        if (loginBtn) loginBtn.textContent = 'Sign In as Admin';
                    }
                }
            } catch (err) {
                console.error('Failed to lookup company logo:', err);
            }
        }

        document.getElementById('adminEmail').addEventListener('input', lookupAdminBranding);
        document.getElementById('adminEmail').addEventListener('blur', lookupAdminBranding);
        document.getElementById('adminEmail').addEventListener('keypress', (e) => { if (e.key === 'Enter') handleAdminLogin(); });
        document.getElementById('adminPassword').addEventListener('keypress', (e) => { if (e.key === 'Enter') handleAdminLogin(); });
        
        document.getElementById('employeeSearchInput').addEventListener('input', filterTimelineList);
        document.getElementById('employeeStatusFilter').addEventListener('change', filterTimelineList);
        document.getElementById('directorySearchInput').addEventListener('input', filterDirectoryList);

        // User Overrides toggle controls
        function toggleUserBreakInput() {
            const checked = document.getElementById('userCustomBreak').checked;
            document.getElementById('modalUserBreak').disabled = !checked;
            if (!checked) {
                document.getElementById('modalUserBreak').value = '';
            }
        }

        function toggleUserLockInput() {
            const checked = document.getElementById('userCustomLock').checked;
            document.getElementById('modalUserLock').disabled = !checked;
        }

        // User Modal Helpers
        function openAddUserModal() {
            document.getElementById('userModalTitle').textContent = 'Add New Corporate Account';
            document.getElementById('userModalSubtitle').textContent = 'Create a credentialed employee account for this workspace.';
            document.getElementById('modalUserId').value = '';
            document.getElementById('modalUserName').value = '';
            document.getElementById('modalUserEmail').value = '';
            document.getElementById('modalUserEmail').readOnly = false;
            document.getElementById('modalUserPassword').value = '';
            document.getElementById('modalUserPassword').required = true;
            document.getElementById('passwordHelpText').textContent = 'Temporary password for initial client sign in.';
            document.getElementById('userModalError').style.display = 'none';
            
            // Reset avatar
            document.getElementById('modalUserAvatarUrl').value = '';
            document.getElementById('modalUserAvatarPreview').src = '';
            document.getElementById('modalUserPhotoFileName').textContent = 'No file chosen';
            
            // Reset policy overrides
            document.getElementById('userCustomBreak').checked = false;
            document.getElementById('modalUserBreak').value = '';
            document.getElementById('modalUserBreak').disabled = true;
            document.getElementById('userCustomLock').checked = false;
            document.getElementById('modalUserLock').value = '1';
            document.getElementById('modalUserLock').disabled = true;
            
            document.getElementById('userModal').style.display = 'flex';
        }

        function openEditUserModal(index) {
            const emp = window.currentEmployeesList[index];
            if (!emp) return;
            document.getElementById('userModalTitle').textContent = 'Edit Corporate Account';
            document.getElementById('userModalSubtitle').textContent = 'Update account details or reset credentials for this employee.';
            document.getElementById('modalUserId').value = emp.id;
            document.getElementById('modalUserName').value = emp.name;
            document.getElementById('modalUserEmail').value = emp.email;
            document.getElementById('modalUserEmail').readOnly = true; // Email is the unique key, typically locked for editing
            document.getElementById('modalUserPassword').value = '';
            document.getElementById('modalUserPassword').required = false;
            document.getElementById('passwordHelpText').textContent = 'Leave blank to retain current employee password.';
            document.getElementById('userModalError').style.display = 'none';
            
            // Populate avatar
            document.getElementById('modalUserAvatarUrl').value = emp.avatar_url || '';
            document.getElementById('modalUserAvatarPreview').src = emp.avatar_url || '';
            if (emp.avatar_url) {
                document.getElementById('modalUserPhotoFileName').textContent = 'Avatar Uploaded';
            } else {
                document.getElementById('modalUserPhotoFileName').textContent = 'No file chosen';
            }
            
            // Populate policy overrides
            if (emp.break_interval_override !== null && emp.break_interval_override !== undefined) {
                document.getElementById('userCustomBreak').checked = true;
                document.getElementById('modalUserBreak').value = emp.break_interval_override;
                document.getElementById('modalUserBreak').disabled = false;
            } else {
                document.getElementById('userCustomBreak').checked = false;
                document.getElementById('modalUserBreak').value = '';
                document.getElementById('modalUserBreak').disabled = true;
            }
            if (emp.enforce_screen_lock_override !== null && emp.enforce_screen_lock_override !== undefined) {
                document.getElementById('userCustomLock').checked = true;
                document.getElementById('modalUserLock').value = emp.enforce_screen_lock_override.toString();
                document.getElementById('modalUserLock').disabled = false;
            } else {
                document.getElementById('userCustomLock').checked = false;
                document.getElementById('modalUserLock').value = '1';
                document.getElementById('modalUserLock').disabled = true;
            }
            
            document.getElementById('userModal').style.display = 'flex';
        }

        function closeUserModal() {
            document.getElementById('userModal').style.display = 'none';
        }

        async function handleUserSubmit(e) {
            e.preventDefault();
            const token = sessionStorage.getItem('admin_token');
            const userId = document.getElementById('modalUserId').value;
            const name = document.getElementById('modalUserName').value.trim();
            const email = document.getElementById('modalUserEmail').value.trim();
            const password = document.getElementById('modalUserPassword').value;
            const modalError = document.getElementById('userModalError');

            const customBreak = document.getElementById('userCustomBreak').checked;
            const customLock = document.getElementById('userCustomLock').checked;

            const payload = { 
                name, 
                email, 
                tenant_id: currentTenantId,
                avatar_url: document.getElementById('modalUserAvatarUrl').value,
                break_interval_override: customBreak ? parseInt(document.getElementById('modalUserBreak').value) : null,
                enforce_screen_lock_override: customLock ? parseInt(document.getElementById('modalUserLock').value) : null
            };
            if (password) {
                payload.password = password;
            }

            if (!name) { modalError.textContent = 'Name is required.'; modalError.style.display = 'block'; return; }
            if (!email) { modalError.textContent = 'Email is required.'; modalError.style.display = 'block'; return; }
            if (!userId && !password) { modalError.textContent = 'Password is required for new accounts.'; modalError.style.display = 'block'; return; }
            if (password && password.length < 8) { modalError.textContent = 'Password must be at least 8 characters.'; modalError.style.display = 'block'; return; }

            const url = userId ? '/api/admin/users/' + userId : '/api/admin/users';
            const method = userId ? 'PUT' : 'POST';

            try {
                const res = await fetch(url, {
                    method,
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': token
                    },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (res.ok) {
                    closeUserModal();
                    showToast(userId ? 'Account updated.' : 'Account created.');
                    await loadTenantMetrics();
                } else {
                    modalError.textContent = data.error || 'Failed to save user account.';
                    modalError.style.display = 'block';
                }
            } catch (err) {
                modalError.textContent = 'Connection error: ' + err.message;
                modalError.style.display = 'block';
            }
        }

        function handleResetPassword(userId) {
            const newPw = prompt('Enter new password (min 8 characters):');
            if (!newPw) return;
            if (newPw.length < 8) { showToast('Password must be at least 8 characters.', 'error'); return; }
            showAdminConfirm('Reset password for this employee?', async () => {
                const token = sessionStorage.getItem('admin_token');
                try {
                    const res = await fetch('/api/admin/users/' + userId + '/password', {
                        method: 'PUT',
                        headers: { 'Authorization': token, 'Content-Type': 'application/json' },
                        body: JSON.stringify({ newPassword: newPw })
                    });
                    const data = await res.json();
                    if (res.ok) {
                        showToast('Password reset successfully.');
                    } else {
                        showToast(data.error || 'Failed to reset password.', 'error', 5000);
                    }
                } catch (err) {
                    showToast('Connection error: ' + err.message, 'error', 5000);
                }
            });
        }

        async function handleToggleUserStatus(userId, activate) {
            const label = activate ? 'activate' : 'deactivate';
            showAdminConfirm('Are you sure you want to ' + label + ' this employee?', async () => {
                const token = sessionStorage.getItem('admin_token');
                try {
                    const res = await fetch('/api/admin/users/' + userId + '/status', {
                        method: 'PUT',
                        headers: { 'Authorization': token, 'Content-Type': 'application/json' },
                        body: JSON.stringify({ active: activate })
                    });
                    const data = await res.json();
                    if (res.ok) {
                        showToast('Employee ' + (activate ? 'activated' : 'deactivated') + '.');
                        loadUsersDirectory();
                    } else {
                        showToast(data.error || 'Failed to update status.', 'error', 5000);
                    }
                } catch (err) {
                    showToast('Connection error: ' + err.message, 'error', 5000);
                }
            });
        }

        function handleDeleteUser(userId) {
            showAdminConfirm('Permanently delete this employee account? All tracking history will be removed.', async () => {
                const token = sessionStorage.getItem('admin_token');
                try {
                    const res = await fetch('/api/admin/users/' + userId, {
                        method: 'DELETE',
                        headers: { 'Authorization': token }
                    });
                    const data = await res.json();
                    if (res.ok) {
                        showToast('Employee account deleted.');
                        await loadTenantMetrics();
                    } else {
                        showToast(data.error || 'Failed to delete user.', 'error', 5000);
                    }
                } catch (err) {
                    showToast('Connection error: ' + err.message, 'error', 5000);
                }
            });
        }

        // Profile Settings Helpers
        function handleProfilePhotoUpload(input) {
            const file = input.files[0];
            if (!file) return;
            document.getElementById('profileFileName').textContent = file.name;
            const reader = new FileReader();
            reader.onload = function(e) {
                const base64Str = e.target.result;
                document.getElementById('profileAvatarUrl').value = base64Str;
                document.getElementById('profileAvatarPreview').src = base64Str;
            };
            reader.readAsDataURL(file);
        }

        function handleLogoUpload(input) {
            const file = input.files[0];
            if (!file) return;
            document.getElementById('logoFileName').textContent = file.name;
            const reader = new FileReader();
            reader.onload = function(e) {
                const base64Str = e.target.result;
                document.getElementById('logoUrl').value = base64Str;
                const sidebarLogo = document.getElementById('sidebarLogoLetter');
                sidebarLogo.textContent = '';
                sidebarLogo.style.backgroundImage = "url('" + base64Str + "')";
            };
            reader.readAsDataURL(file);
        }

        function handleModalUserPhotoUpload(input) {
            const file = input.files[0];
            if (!file) return;
            document.getElementById('modalUserPhotoFileName').textContent = file.name;
            const reader = new FileReader();
            reader.onload = function(e) {
                const base64Str = e.target.result;
                document.getElementById('modalUserAvatarUrl').value = base64Str;
                document.getElementById('modalUserAvatarPreview').src = base64Str;
            };
            reader.readAsDataURL(file);
        }

        async function handleProfileSubmit(e) {
            e.preventDefault();
            const token = sessionStorage.getItem('admin_token');
            const name = document.getElementById('profileName').value.trim();
            const email = document.getElementById('profileEmail').value.trim();
            const avatar_url = document.getElementById('profileAvatarUrl').value.trim();
            const password = document.getElementById('profilePassword').value;
            const successAlert = document.getElementById('profileSuccess');
            const errorAlert = document.getElementById('profileError');

            if (successAlert) successAlert.style.display = 'none';
            if (errorAlert) errorAlert.style.display = 'none';

            const payload = { name, email, avatar_url };
            if (password) {
                payload.password = password;
            }

            try {
                const res = await fetch('/api/admin/profile', {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': token
                    },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (res.ok) {
                    successAlert.style.display = 'block';
                    document.getElementById('profilePassword').value = '';
                    // Update session storage
                    sessionStorage.setItem('admin_name', data.name);
                    // Refresh metrics to update sidebar
                    await loadTenantMetrics();
                } else {
                    errorAlert.textContent = data.error || 'Failed to update profile settings.';
                    errorAlert.style.display = 'block';
                }
            } catch (err) {
                errorAlert.textContent = 'Connection error: ' + err.message;
                errorAlert.style.display = 'block';
            }
        }

        // Force Policy overrides bulk reset
        function handleForceGlobalPolicy() {
            showAdminConfirm('Clear all individual user policy overrides? All devices will inherit the global policy.', async () => {
            const token = sessionStorage.getItem('admin_token');
            try {
                const res = await fetch('/api/admin/policies/clear-overrides', {
                    method: 'POST',
                    headers: { 
                        'Content-Type': 'application/json',
                        'Authorization': token 
                    },
                    body: JSON.stringify({ tenant_id: currentTenantId })
                });
                const data = await res.json();
                if (res.ok) {
                    showToast('All policy overrides cleared.');
                    await loadTenantMetrics();
                } else {
                    showToast(data.error || 'Failed to clear overrides.', 'error', 5000);
                }
            } catch (err) {
                showToast('Connection error: ' + err.message, 'error', 5000);
            }
            });
        }

        // Initialize loading
        checkAdminAuth();
        fetchTenants();
    </script>
</body>
</html>
    `);
});

app.use((err, req, res, next) => {
    console.error('[Unhandled Error]', err?.message || err);
    if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
    console.log(`Oozee Cloud Server running on http://localhost:${PORT}`);
    console.log(`Admin Console Dashboard accessible at http://localhost:${PORT}/admin`);
});
