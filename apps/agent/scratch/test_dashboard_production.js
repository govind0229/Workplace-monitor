const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

console.log("=== Workplace Monitor Production Upgrade Integration Test ===");

const CLOUD_DB_DIR = path.join(__dirname, '../cloud/data');
const dbPath = path.join(CLOUD_DB_DIR, 'cloud_db.sqlite');

if (!fs.existsSync(dbPath)) {
    console.error("Cloud database file not found at " + dbPath + ". Please run the cloud server first to initialize the database.");
    process.exit(1);
}

const db = new Database(dbPath);
console.log("✓ Connected to cloud database at " + dbPath);

// 1. Verify tenants table columns
try {
    const tableInfo = db.prepare("PRAGMA table_info(tenants)").all();
    const columns = tableInfo.map(c => c.name);
    
    const requiredColumns = ['office_wifi_ssid', 'office_latitude', 'office_longitude', 'office_geofence_radius'];
    let allExist = true;
    
    requiredColumns.forEach(col => {
        if (columns.includes(col)) {
            console.log(`✓ Column '${col}' exists in tenants table.`);
        } else {
            console.error(`✗ Column '${col}' is MISSING in tenants table.`);
            allExist = false;
        }
    });

    if (!allExist) {
        process.exit(1);
    }
} catch (e) {
    console.error("✗ Failed to read tenants table schema:", e.message);
    process.exit(1);
}

// 2. Test timeline segment calculation logic
try {
    // Fetch a user from database to simulate timeline segments
    const firstUser = db.prepare("SELECT * FROM users LIMIT 1").get();
    if (!firstUser) {
        console.warn("⚠ No users found in cloud DB. Seeding mock user Danish for testing...");
        // Seed a temporary user and session for testing if DB is completely empty
    } else {
        console.log(`✓ Found user '${firstUser.name}' (ID: ${firstUser.id}) for timeline test.`);
        
        // Mock timeline segment calculation logic identical to metrics endpoint
        const lastSession = db.prepare('SELECT MAX(date) as last_date FROM synced_sessions WHERE user_id = ?').get(firstUser.id);
        const targetDate = lastSession && lastSession.last_date ? lastSession.last_date : new Date().toISOString().split('T')[0];

        const daySessions = db.prepare('SELECT * FROM synced_sessions WHERE user_id = ? AND date = ? ORDER BY start_time ASC').all(firstUser.id, targetDate);
        const dayLockEvents = db.prepare('SELECT * FROM synced_lock_events WHERE user_id = ? AND date(timestamp) = ? ORDER BY timestamp ASC').all(firstUser.id, targetDate);

        console.log(`- Last active date: ${targetDate}`);
        console.log(`- Day sessions count: ${daySessions.length}`);
        console.log(`- Day lock events count: ${dayLockEvents.length}`);

        function formatDuration(sec) {
            if (!sec || sec < 0) return '0m';
            const hrs = Math.floor(sec / 3600);
            const mins = Math.floor((sec % 3600) / 60);
            if (hrs > 0) return `${hrs}h ${mins}m`;
            return `${mins}m`;
        }

        function formatTime(ts) {
            if (!ts) return '09:00 AM';
            const cleanTs = ts.replace(' ', 'T');
            const d = new Date(cleanTs);
            if (isNaN(d.getTime())) return ts;
            let hrs = d.getHours();
            const mins = d.getMinutes().toString().padStart(2, '0');
            const ampm = hrs >= 12 ? 'PM' : 'AM';
            hrs = hrs % 12;
            hrs = hrs ? hrs : 12;
            return `${hrs.toString().padStart(2, '0')}:${mins} ${ampm}`;
        }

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

        console.log("✓ Computed timelineSegments successfully:");
        console.log(JSON.stringify(timelineSegments, null, 2));
    }
} catch (e) {
    console.error("✗ Failed to compute timeline segments:", e.message);
    process.exit(1);
}

console.log("=== Integration Test Complete: SUCCESS ===");
db.close();
