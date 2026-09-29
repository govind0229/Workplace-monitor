const express = require('express');
const prisma = require('../lib/prisma');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

function utcDateString(d) {
  return d.toISOString().slice(0, 10);
}

// Session `date` keys are written by the agent in ITS local timezone, so the
// day buckets here must be computed in a matching timezone, not the server's
// UTC clock. The caller passes its IANA timezone; UTC is the fallback.
function dayStringInTz(d, tz) {
  if (!tz) return utcDateString(d);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(d);
  } catch {
    return utcDateString(d);
  }
}

function daysAgoString(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return utcDateString(d);
}

/**
 * GET /api/me/metrics
 * Personal activity summary for the signed-in user (any role).
 */
router.get('/metrics', authenticate, async (req, res) => {
  try {
    const userId = req.user.id;
    const tz = typeof req.query.tz === 'string' ? req.query.tz : '';
    const todayStr = dayStringInTz(new Date(), tz);
    const weekStartStr = daysAgoString(todayStr, 6);
    // Fetch a week of lock events, then bucket by the caller's timezone below.
    const lockEventFloor = new Date(`${weekStartStr}T00:00:00.000Z`);

    const [company, weekSessions, todayEventsAll, appUsages, recentSessions] = await Promise.all([
      prisma.company.findUnique({
        where: { id: req.user.companyId },
        include: { policy: true }
      }),
      prisma.syncedSession.findMany({
        where: { userId, date: { gte: weekStartStr } },
        select: { date: true, totalSeconds: true, type: true, status: true }
      }),
      prisma.syncedLockEvent.findMany({
        where: { userId, timestamp: { gte: lockEventFloor } },
        select: { eventType: true, reason: true, timestamp: true },
        orderBy: { timestamp: 'asc' }
      }),
      prisma.syncedAppUsage.groupBy({
        by: ['appName'],
        where: { userId, date: todayStr },
        _sum: { totalSeconds: true },
        orderBy: { _sum: { totalSeconds: 'desc' } },
        take: 8
      }),
      prisma.syncedSession.findMany({
        where: { userId },
        orderBy: [{ startTime: 'desc' }],
        take: 10,
        select: {
          id: true,
          date: true,
          startTime: true,
          endTime: true,
          totalSeconds: true,
          status: true,
          type: true
        }
      })
    ]);

    const perDay = new Map();
    for (let i = 0; i < 7; i++) {
      perDay.set(daysAgoString(todayStr, 6 - i), 0);
    }
    let todaySeconds = 0;
    let todayManualSeconds = 0;
    for (const s of weekSessions) {
      if (s.date && perDay.has(s.date)) {
        perDay.set(s.date, perDay.get(s.date) + (s.totalSeconds || 0));
      }
      if (s.date === todayStr) {
        todaySeconds += s.totalSeconds || 0;
        if (s.type === 'manual') todayManualSeconds += s.totalSeconds || 0;
      }
    }

    const weeklyTrend = Array.from(perDay.entries()).map(([date, seconds]) => ({
      date,
      hours: parseFloat((seconds / 3600).toFixed(1))
    }));
    const weekSeconds = weekSessions.reduce((sum, s) => sum + (s.totalSeconds || 0), 0);

    // "Today" for lock events follows the caller's timezone (see dayStringInTz).
    const todayEvents = todayEventsAll.filter(e => dayStringInTz(e.timestamp, tz) === todayStr);

    const breaks = todayEvents.filter(e => e.reason && e.reason !== 'lock');
    const firstUnlock = todayEvents.find(e => e.eventType === 'unlock');
    const lastEvent = todayEvents[todayEvents.length - 1] || null;

    res.json({
      user: {
        id: req.user.id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
        status: req.user.status,
        lastSeen: req.user.lastSeen,
        avatarUrl: req.user.avatarUrl
      },
      company: company
        ? { id: company.id, name: company.name, policy: company.policy }
        : null,
      today: {
        date: todayStr,
        totalSeconds: todaySeconds,
        manualSeconds: todayManualSeconds,
        automaticSeconds: Math.max(0, todaySeconds - todayManualSeconds),
        breakCount: breaks.length,
        firstActivity: firstUnlock ? firstUnlock.timestamp : null,
        lastActivity: lastEvent ? lastEvent.timestamp : null
      },
      week: {
        totalSeconds: weekSeconds,
        trend: weeklyTrend
      },
      topApps: appUsages.map(a => ({
        name: a.appName,
        durationMinutes: Math.round((a._sum.totalSeconds || 0) / 60)
      })),
      recentSessions,
      timeline: todayEvents
    });
  } catch (err) {
    console.error('[Me Metrics Error]', err);
    res.status(500).json({ error: err.message || 'Failed to fetch personal metrics' });
  }
});

module.exports = router;
