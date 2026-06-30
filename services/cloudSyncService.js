const { db, getSetting } = require('../db');

class CloudSyncService {
    constructor() {
        this.cloudBaseUrl = 'http://localhost:3001';
    }

    getLocalDb() {
        return db;
    }

    async getAuthToken() {
        return getSetting('auth_token');
    }

    async syncData() {
        const token = await this.getAuthToken();
        if (!token) {
            console.log('[Cloud Sync] Skipping sync: User not authenticated.');
            return;
        }

        const localDb = this.getLocalDb();
        if (!localDb) return;

        try {
            // 1. Get last synced checkpoints
            const lastSessionId = this.getLastSyncedId(localDb, 'sessions');
            const lastEventId = this.getLastSyncedId(localDb, 'lock_events');
            const lastUsageId = this.getLastSyncedId(localDb, 'app_usage');

            // 2. Fetch unsynced data
            const sessions = localDb.prepare('SELECT * FROM sessions WHERE id > ?').all(lastSessionId);
            const lockEvents = localDb.prepare('SELECT * FROM lock_events WHERE id > ?').all(lastEventId);
            const appUsage = localDb.prepare('SELECT * FROM app_usage WHERE id > ?').all(lastUsageId);

            if (sessions.length === 0 && lockEvents.length === 0 && appUsage.length === 0) {
                return; // Nothing to sync
            }

            console.log(`[Cloud Sync] Syncing telemetry... (Sessions: ${sessions.length}, Events: ${lockEvents.length}, AppUsage: ${appUsage.length})`);

            // 3. Post to Cloud
            const res = await fetch(`${this.cloudBaseUrl}/api/sync`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': token
                },
                body: JSON.stringify({ sessions, lockEvents, appUsage })
            });

            if (res.ok) {
                // 4. Update sync checkpoints
                localDb.transaction(() => {
                    if (sessions.length > 0) {
                        const maxId = Math.max(...sessions.map(s => s.id));
                        this.updateLastSyncedId(localDb, 'sessions', maxId);
                    }
                    if (lockEvents.length > 0) {
                        const maxId = Math.max(...lockEvents.map(e => e.id));
                        this.updateLastSyncedId(localDb, 'lock_events', maxId);
                    }
                    if (appUsage.length > 0) {
                        const maxId = Math.max(...appUsage.map(u => u.id));
                        this.updateLastSyncedId(localDb, 'app_usage', maxId);
                    }
                })();
                console.log('[Cloud Sync] Telemetry synced successfully.');
            } else {
                console.error('[Cloud Sync] Failed to sync telemetry:', await res.text());
            }
        } catch (err) {
            console.error('[Cloud Sync] Error during sync:', err.message);
        }
    }

    async pullPolicies() {
        const token = await this.getAuthToken();
        if (!token) return;

        const localDb = this.getLocalDb();
        if (!localDb) return;

        try {
            console.log('[Cloud Sync] Pulling latest admin policies...');
            const res = await fetch(`${this.cloudBaseUrl}/api/policies`, {
                headers: { 'Authorization': token }
            });

            if (res.ok) {
                const policy = await res.json();
                if (policy) {
                        localDb.transaction(() => {
                            localDb.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
                                .run('breakInterval', String(policy.break_interval_minutes));
                            localDb.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
                                .run('wfhBreakInterval', String(policy.break_interval_minutes));
                            localDb.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
                                .run('strictBreakMode', policy.enforce_screen_lock === 1 ? 'true' : 'false');
                            localDb.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
                                .run('policy_is_enforced', '1');
                        })();
                    console.log(`[Cloud Sync] Policies applied locally (Break Interval: ${policy.break_interval_minutes}m, Screen Lock: ${policy.enforce_screen_lock === 1})`);
                }
            } else {
                console.error('[Cloud Sync] Failed to pull policies:', await res.text());
            }
        } catch (err) {
            console.error('[Cloud Sync] Error pulling policies:', err.message);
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
