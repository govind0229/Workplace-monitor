const express = require('express');
const prisma = require('../lib/prisma');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

/**
 * POST /api/sync
 * Ingests telemetry data from desktop agents (sessions, lock events, app usage).
 */
router.post('/', authenticate, async (req, res) => {
  try {
    const user = req.user;
    const userId = user.id;
    const companyId = user.companyId;

    const { sessions, lockEvents, appUsage, status: agentStatus } = req.body;

    if ((sessions && sessions.length > 500) || (lockEvents && lockEvents.length > 500) || (appUsage && appUsage.length > 500)) {
      return res.status(400).json({ error: 'Payload too large: max 500 items per array' });
    }

    // 1. Determine user current status:
    //    - If the agent sends an explicit status, trust it (most accurate).
    //    - Otherwise, infer from the most recent lock event.
    let userStatus = agentStatus || user.status || 'active';
    if (!agentStatus && lockEvents && Array.isArray(lockEvents) && lockEvents.length > 0) {
      const lastEvent = [...lockEvents].sort((a, b) => {
        const ta = new Date(a.timestamp || 0).getTime();
        const tb = new Date(b.timestamp || 0).getTime();
        return ta - tb || (parseInt(a.id) || 0) - (parseInt(b.id) || 0);
      })[lockEvents.length - 1];
      userStatus = lastEvent.event_type === 'lock' ? 'away' : 'active';
    }

    // 2. Perform upserts in a transaction
    await prisma.$transaction(async (tx) => {
      // Update user status and last seen
      await tx.user.update({
        where: { id: userId },
        data: {
          status: userStatus,
          lastSeen: new Date()
        }
      });

      // Sync Sessions
      if (sessions && Array.isArray(sessions) && sessions.length > 0) {
        for (const s of sessions) {
          const localSessionId = parseInt(s.id);
          if (isNaN(localSessionId)) continue;

          await tx.syncedSession.upsert({
            where: {
              userId_localSessionId: {
                userId,
                localSessionId
              }
            },
            create: {
              companyId,
              userId,
              localSessionId,
              date: s.date ? String(s.date) : null,
              startTime: s.start_time ? new Date(s.start_time) : null,
              endTime: s.end_time ? new Date(s.end_time) : null,
              totalSeconds: Math.min(Math.max(parseInt(s.total_seconds) || 0, 0), 86400),
              status: s.status ? String(s.status).slice(0, 50) : null,
              type: s.type ? String(s.type).slice(0, 50) : 'manual'
            },
            update: {
              endTime: s.end_time ? new Date(s.end_time) : undefined,
              totalSeconds: Math.min(Math.max(parseInt(s.total_seconds) || 0, 0), 86400),
              status: s.status ? String(s.status) : undefined
            }
          });
        }
      }

      // Sync Lock Events
      if (lockEvents && Array.isArray(lockEvents) && lockEvents.length > 0) {
        for (const e of lockEvents) {
          const localEventId = parseInt(e.id);
          if (isNaN(localEventId)) continue;

          // Check if already synced to avoid duplicate error
          const existing = await tx.syncedLockEvent.findUnique({
            where: {
              userId_localEventId: {
                userId,
                localEventId
              }
            }
          });

          if (!existing) {
            await tx.syncedLockEvent.create({
              data: {
                companyId,
                userId,
                localEventId,
                localSessionId: e.session_id ? parseInt(e.session_id) : null,
                eventType: e.event_type ? String(e.event_type) : null,
                timestamp: e.timestamp ? new Date(e.timestamp) : new Date(),
                reason: e.reason ? String(e.reason) : null
              }
            });
          }
        }
      }

      // Sync App Usage
      if (appUsage && Array.isArray(appUsage) && appUsage.length > 0) {
        for (const u of appUsage) {
          const localUsageId = parseInt(u.id);
          if (isNaN(localUsageId)) continue;

          await tx.syncedAppUsage.upsert({
            where: {
              userId_localUsageId: {
                userId,
                localUsageId
              }
            },
            create: {
              companyId,
              userId,
              localUsageId,
              date: u.date ? String(u.date) : null,
              appName: String(u.app_name || 'Unknown').slice(0, 255),
              totalSeconds: Math.min(Math.max(parseInt(u.total_seconds) || 0, 0), 86400)
            },
            update: {
              totalSeconds: Math.min(Math.max(parseInt(u.total_seconds) || 0, 0), 86400)
            }
          });
        }
      }
    });

    res.json({ success: true });
  } catch (err) {
    console.error('[Sync Error]', err);
    res.status(500).json({ error: 'Telemetry sync failed' });
  }
});

module.exports = router;
