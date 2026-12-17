const { db, getSetting, setSetting, getAuthToken: readAuthToken, setAuthToken } = require('../db');

const DEFAULT_CLOUD_API_URL = 'http://localhost:3001';

function getCloudApiUrl() {
    const configured = getSetting('cloudApiUrl', '') || process.env.CLOUD_API_URL || DEFAULT_CLOUD_API_URL;
    return String(configured).trim().replace(/\/+$/, '');
}

class CloudSyncService {
    constructor() {
        this.lastAttempt = null;
        this.lastResult = null;
    }

    get cloudBaseUrl() {
        return getCloudApiUrl();
    }

    getLocalDb() {
        return db;
    }

    async getAuthToken() {
        return readAuthToken();
    }

    authHeaders(token) {
        return { 'Authorization': `Bearer ${token}` };
    }

    // A 401 means the token is invalid or was signed with a rotated secret; the
    // only recovery is a fresh login, so drop the token and flag it for the UI.
    handleUnauthorized() {
        console.warn('[Cloud Sync] Server rejected the stored token. Signing out locally; please log in again.');
        setAuthToken('');
        setSetting('auth_expired', '1');
        setSetting('policy_is_enforced', '0');
    }

    recordResult(status, message) {
        this.lastAttempt = new Date().toISOString();
        this.lastResult = { status, message, time: this.lastAttempt };
    }

    async syncData() {
        const token = await this.getAuthToken();
        if (!token) {
            return;
        }

        const localDb = this.getLocalDb();
        if (!localDb) return;

        try {
            const lastEventId = this.getLastSyncedId(localDb, 'lock_events');

            // Always fetch today's sessions (including active ones with growing total_seconds)
            // AND any sessions with id > lastSyncedId from previous days not yet synced
            const lastSessionId = this.getLastSyncedId(localDb, 'sessions');
            const sessions = localDb.prepare(`
                SELECT * FROM sessions
                WHERE date = date('now', 'localtime')
                   OR id > ?
                ORDER BY id ASC
            `).all(lastSessionId);

            // Lock events: only new ones (they don't change after creation)
            const lockEvents = localDb.prepare('SELECT * FROM lock_events WHERE id > ? ORDER BY id ASC').all(lastEventId);

            // Always fetch today's app_usage rows (they update in place via UNIQUE constraint,
            // so their IDs never change after first insert — we must re-sync them by date)
            const lastUsageId = this.getLastSyncedId(localDb, 'app_usage');
            const appUsage = localDb.prepare(`
                SELECT * FROM app_usage
                WHERE date = date('now', 'localtime')
                   OR id > ?
                ORDER BY id ASC
            `).all(lastUsageId);

            // Get current agent status to keep backend up to date
            const currentStatus = getSetting('currentStatus') || getSetting('status') || 'active';

            // ALWAYS post sync (even if no new data) to refresh lastSeen in PostgreSQL
            // and keep agent showing as "Online" in the admin dashboard.
            console.log(`[Cloud Sync] Syncing telemetry to ${this.cloudBaseUrl} (Sessions: ${sessions.length}, Events: ${lockEvents.length}, AppUsage: ${appUsage.length}, Status: ${currentStatus})`);

            const res = await fetch(`${this.cloudBaseUrl}/api/sync`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...this.authHeaders(token) },
                body: JSON.stringify({ sessions, lockEvents, appUsage, status: currentStatus })
            });

            if (res.ok) {
                localDb.transaction(() => {
                    if (sessions.length > 0) {
                        this.updateLastSyncedId(localDb, 'sessions', Math.max(...sessions.map(s => s.id)));
                    }
                    if (lockEvents.length > 0) {
                        this.updateLastSyncedId(localDb, 'lock_events', Math.max(...lockEvents.map(e => e.id)));
                    }
                    if (appUsage.length > 0) {
                        this.updateLastSyncedId(localDb, 'app_usage', Math.max(...appUsage.map(u => u.id)));
                    }
                })();
                this.recordResult('ok', `Synced ${sessions.length} sessions, ${lockEvents.length} events, ${appUsage.length} app records`);
                console.log('[Cloud Sync] Telemetry synced successfully.');
            } else if (res.status === 401) {
                this.handleUnauthorized();
                this.recordResult('error', 'Session expired. Please log in again.');
            } else {
                const body = await res.text();
                this.recordResult('error', `Server responded ${res.status}`);
                console.error('[Cloud Sync] Failed to sync telemetry:', res.status, body.slice(0, 200));
            }
        } catch (err) {
            this.recordResult('error', `Cannot reach ${this.cloudBaseUrl}: ${err.message}`);
            console.error('[Cloud Sync] Error during sync:', err.message);
        }
    }

    async pullPolicies() {
        const token = await this.getAuthToken();
        if (!token) return;

        const localDb = this.getLocalDb();
        if (!localDb) return;

        try {
            const res = await fetch(`${this.cloudBaseUrl}/api/policies`, {
                headers: this.authHeaders(token)
            });

            if (res.status === 401) {
                this.handleUnauthorized();
                return;
            }
            if (!res.ok) {
                console.error('[Cloud Sync] Failed to pull policies:', res.status);
                return;
            }

            const policy = await res.json();
            if (!policy || typeof policy !== 'object') return;

            const put = localDb.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
            const setIf = (key, value) => {
                if (value !== undefined && value !== null && value !== '') put.run(key, String(value));
            };

            localDb.transaction(() => {
                setIf('breakInterval', policy.break_interval_minutes);
                setIf('wfhBreakInterval', policy.break_interval_minutes);
                put.run('strictBreakMode', Number(policy.enforce_screen_lock) === 1 ? 'true' : 'false');
                put.run('policy_is_enforced', '1');
                setIf('officeWifiSsid', policy.office_wifi_ssid);
                setIf('officeLat', policy.office_latitude);
                setIf('officeLng', policy.office_longitude);
                setIf('officeRadius', policy.office_geofence_radius);
                setIf('activeHoursStart', policy.active_hours_start);
                setIf('activeHoursEnd', policy.active_hours_end);
            })();

            console.log(`[Cloud Sync] Policies applied locally (Break: ${policy.break_interval_minutes}m, Screen Lock: ${Number(policy.enforce_screen_lock) === 1}, Shift: ${policy.active_hours_start}-${policy.active_hours_end})`);
        } catch (err) {
            console.error('[Cloud Sync] Error pulling policies:', err.message);
        }
    }

    async checkConnection() {
        const url = this.cloudBaseUrl;
        try {
            const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(5000) });
            if (!res.ok) return { ok: false, url, message: `Server responded ${res.status}` };
            const body = await res.json();
            return { ok: body.status === 'healthy', url, message: body.status || 'unknown' };
        } catch (err) {
            return { ok: false, url, message: err.message };
        }
    }

    getLastSyncedId(db, tableName) {
        try {
            const row = db.prepare('SELECT last_synced_id FROM sync_log WHERE table_name = ?').get(tableName);
            return row ? row.last_synced_id : 0;
        } catch {
            return 0;
        }
    }

    updateLastSyncedId(db, tableName, lastSyncedId) {
        db.prepare(`
            INSERT INTO sync_log (table_name, last_synced_id, last_sync_time)
            VALUES (?, ?, datetime('now'))
            ON CONFLICT(table_name) DO UPDATE SET
                last_synced_id = excluded.last_synced_id,
                last_sync_time = datetime('now')
        `).run(tableName, lastSyncedId);
    }
}

module.exports = new CloudSyncService();
module.exports.getCloudApiUrl = getCloudApiUrl;
