const express = require('express');
const prisma = require('../lib/prisma');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

// Session `date` keys are written by the agent in ITS local timezone, so the
// day buckets here must be computed in a matching timezone, not the server's
// UTC clock. The caller passes its IANA timezone; UTC is the fallback.
function dayStringInTz(d, tz) {
  if (!tz) return new Date().toISOString().slice(0, 10);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function daysAgoString(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * GET /api/admin/metrics
 * Aggregated analytics for managers and company admins.
 */
router.get('/metrics', authenticate, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
  try {
    const companyId = req.companyId;

    // 1. Get company details and policy
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      include: { policy: true }
    });

    if (!company) {
      return res.status(404).json({ error: 'Company not found' });
    }

    // 2. Get all company users
    const users = await prisma.user.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        avatarUrl: true,
        lastSeen: true,
        clockInTime: true,
        clockOutTime: true
      },
      orderBy: { name: 'asc' }
    });

    // `status` is only written when an agent reports in, so a machine that was
    // closed mid-session keeps status='active' forever. Liveness must be derived
    // from lastSeen, the same 15-minute window the per-employee `isStale` uses.
    const isFresh = (u) => !!u.lastSeen && Date.now() - new Date(u.lastSeen).getTime() <= 15 * 60 * 1000;

    const activeCount = users.filter(u => isFresh(u) && u.status === 'active').length;
    const awayCount = users.filter(u => isFresh(u) && (u.status === 'away' || u.status === 'break')).length;
    const offlineCount = users.length - activeCount - awayCount;

    // 3. Today's date string (YYYY-MM-DD) in the caller's timezone, matching
    //    the agent-local date keys stored on synced sessions.
    const tz = typeof req.query.tz === 'string' ? req.query.tz : '';
    const todayStr = dayStringInTz(new Date(), tz);

    // 4. Fetch today's synced sessions for company
    const todaySessions = await prisma.syncedSession.findMany({
      where: {
        companyId,
        date: todayStr
      }
    });

    // 5. Calculate total work hours today
    const totalWorkSeconds = todaySessions.reduce((sum, s) => sum + (s.totalSeconds || 0), 0);
    const totalWorkHours = (totalWorkSeconds / 3600).toFixed(1);

    // 6. Top apps used today
    const appUsages = await prisma.syncedAppUsage.groupBy({
      by: ['appName'],
      where: {
        companyId,
        date: todayStr
      },
      _sum: {
        totalSeconds: true
      },
      orderBy: {
        _sum: {
          totalSeconds: 'desc'
        }
      },
      take: 5
    });

    const topApps = appUsages.map(app => ({
      name: app.appName,
      durationMinutes: Math.round((app._sum.totalSeconds || 0) / 60)
    }));

    // 7. Break / away time today, derived from lock events that are not plain
    //    lock/unlock markers (those carry a `reason`, e.g. coffee/lunch/breathe).
    const todayStart = new Date(`${daysAgoString(todayStr, 6)}T00:00:00.000Z`);
    const recentEvents = await prisma.syncedLockEvent.findMany({
      where: {
        companyId,
        timestamp: { gte: todayStart }
      },
      select: { eventType: true, reason: true, userId: true, timestamp: true }
    });
    // 8. Last 7 days of work, oldest first, for the trend chart.
    const awayEvents = recentEvents.filter(
      e => dayStringInTz(e.timestamp, tz) === todayStr &&
        (e.eventType === 'unlock' || (e.reason && e.reason !== 'lock'))
    );
    const lockedNow = recentEvents.filter(
      e => dayStringInTz(e.timestamp, tz) === todayStr && e.eventType === 'lock'
    ).length;

    // 8. Last 7 days of work, oldest first, for the trend chart. Window is
    //    derived from the timezone-anchored today string, not the server clock.
    const weekStart = new Date(`${todayStr}T00:00:00.000Z`);
    weekStart.setUTCDate(weekStart.getUTCDate() - 6);

    // Only count users who are actually on the roster, so the trend is
    // comparable to the per-employee today figures above.
    const companyUserIds = new Set(users.map(u => u.id));

    const weekSessions = await prisma.syncedSession.findMany({
      where: {
        companyId,
        date: { gte: weekStart.toISOString().slice(0, 10) },
        userId: { in: Array.from(companyUserIds) }
      },
      select: { date: true, totalSeconds: true, userId: true }
    });

    const perDay = new Map();
    for (let i = 0; i < 7; i++) {
      const d = new Date(weekStart);
      d.setUTCDate(d.getUTCDate() + i);
      perDay.set(d.toISOString().slice(0, 10), 0);
    }
    // Sessions are attributed to the day they start. A session that runs past
    // midnight (or is still open) would otherwise add its full duration to the
    // start date, inflating that bar; clamp each contribution to one day.
    const SECONDS_PER_DAY = 24 * 60 * 60;
    for (const s of weekSessions) {
      if (s.date && perDay.has(s.date)) {
        const capped = Math.min(s.totalSeconds || 0, SECONDS_PER_DAY);
        perDay.set(s.date, perDay.get(s.date) + capped);
      }
    }

    const weeklyTrend = Array.from(perDay.entries()).map(([date, seconds]) => ({
      date,
      hours: parseFloat((seconds / 3600).toFixed(1))
    }));

    // 9. Enrich employees with today's tracked time so the dashboard can rank them.
    const sessionsByUser = new Map();
    for (const s of todaySessions) {
      sessionsByUser.set(s.userId, (sessionsByUser.get(s.userId) || 0) + (s.totalSeconds || 0));
    }

    const employeesWithTime = users.map(u => ({
      ...u,
      todaySeconds: sessionsByUser.get(u.id) || 0,
      isStale: !isFresh(u)
    }));

    const reportingCount = employeesWithTime.filter(u => !u.isStale).length;

    res.json({
      company: {
        id: company.id,
        name: company.name,
        policy: company.policy
      },
      summary: {
        totalEmployees: users.length,
        activeNow: activeCount,
        awayNow: awayCount,
        offlineNow: offlineCount,
        totalWorkHoursToday: parseFloat(totalWorkHours),
        totalBreakCount: awayEvents.length,
        reportingAgents: reportingCount,
        staleAgents: users.length - reportingCount,
        lockedEvents: lockedNow
      },
      weeklyTrend,
      employees: employeesWithTime,
      topApps
    });
  } catch (err) {
    console.error('[Admin Metrics Error]', err);
    res.status(500).json({ error: err.message || 'Failed to fetch admin metrics' });
  }
});

module.exports = router;
