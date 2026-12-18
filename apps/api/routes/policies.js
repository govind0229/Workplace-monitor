const express = require('express');
const prisma = require('../lib/prisma');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

/**
 * GET /api/policies
 * Fetches company policy and office geofence settings for the current user/agent.
 * Applies user-specific overrides if configured.
 */
router.get('/', authenticate, async (req, res) => {
  try {
    const user = req.user;
    const company = await prisma.company.findUnique({
      where: { id: user.companyId },
      include: { policy: true }
    });

    if (!company) {
      return res.status(404).json({ error: 'Company not found' });
    }

    const policy = company.policy || {
      breakIntervalMinutes: 30,
      enforceScreenLock: 1,
      activeHoursStart: '09:00',
      activeHoursEnd: '18:00'
    };

    let breakInterval = policy.breakIntervalMinutes;
    let enforceLock = policy.enforceScreenLock;

    if (user.breakIntervalOverride !== null && user.breakIntervalOverride !== undefined) {
      breakInterval = user.breakIntervalOverride;
    }
    if (user.enforceScreenLockOverride !== null && user.enforceScreenLockOverride !== undefined) {
      enforceLock = user.enforceScreenLockOverride;
    }

    res.json({
      break_interval_minutes: breakInterval,
      enforce_screen_lock: enforceLock,
      active_hours_start: policy.activeHoursStart || '09:00',
      active_hours_end: policy.activeHoursEnd || '18:00',
      office_wifi_ssid: company.officeWifiSsid || null,
      office_latitude: company.officeLatitude || null,
      office_longitude: company.officeLongitude || null,
      office_geofence_radius: company.officeGeofenceRadius || null
    });
  } catch (err) {
    console.error('[Policies GET Error]', err);
    res.status(500).json({ error: 'Failed to fetch policies' });
  }
});

/**
 * PUT /api/policies
 * Admin updates company policies and geofence settings
 */
router.put('/', authenticate, requireRole('ADMIN'), async (req, res) => {
  try {
    const {
      breakIntervalMinutes,
      enforceScreenLock,
      activeHoursStart,
      activeHoursEnd,
      officeWifiSsid,
      officeLatitude,
      officeLongitude,
      officeGeofenceRadius
    } = req.body;

    const companyId = req.companyId;

    // Update Company geofence/wifi settings if provided
    const companyUpdateData = {};
    if (officeWifiSsid !== undefined) {
      if (officeWifiSsid !== null && String(officeWifiSsid).length > 64) {
        return res.status(400).json({ error: 'officeWifiSsid must be 64 characters or fewer' });
      }
      companyUpdateData.officeWifiSsid = officeWifiSsid || null;
    }
    if (officeLatitude !== undefined) {
      const lat = officeLatitude ? parseFloat(officeLatitude) : null;
      if (lat !== null && (isNaN(lat) || lat < -90 || lat > 90)) {
        return res.status(400).json({ error: 'officeLatitude must be between -90 and 90' });
      }
      companyUpdateData.officeLatitude = lat;
    }
    if (officeLongitude !== undefined) {
      const lng = officeLongitude ? parseFloat(officeLongitude) : null;
      if (lng !== null && (isNaN(lng) || lng < -180 || lng > 180)) {
        return res.status(400).json({ error: 'officeLongitude must be between -180 and 180' });
      }
      companyUpdateData.officeLongitude = lng;
    }
    if (officeGeofenceRadius !== undefined) {
      const r = officeGeofenceRadius ? parseFloat(officeGeofenceRadius) : null;
      if (r !== null && (isNaN(r) || r < 50 || r > 10000)) {
        return res.status(400).json({ error: 'officeGeofenceRadius must be between 50 and 10000' });
      }
      companyUpdateData.officeGeofenceRadius = r;
    }

    if (Object.keys(companyUpdateData).length > 0) {
      await prisma.company.update({
        where: { id: companyId },
        data: companyUpdateData
      });
    }

    // Upsert Policy
    const policyUpdateData = {};
    if (breakIntervalMinutes !== undefined) {
    const parsed = parseInt(breakIntervalMinutes);
    if (isNaN(parsed) || parsed < 5 || parsed > 180) {
      return res.status(400).json({ error: 'breakIntervalMinutes must be an integer between 5 and 180' });
    }
    policyUpdateData.breakIntervalMinutes = parsed;
  }
    if (enforceScreenLock !== undefined) policyUpdateData.enforceScreenLock = enforceScreenLock ? 1 : 0;
    const TIME_RE = /^\d{2}:\d{2}$/;
    if (activeHoursStart !== undefined) {
      if (!TIME_RE.test(String(activeHoursStart))) return res.status(400).json({ error: 'activeHoursStart must be HH:MM' });
      policyUpdateData.activeHoursStart = activeHoursStart;
    }
    if (activeHoursEnd !== undefined) {
      if (!TIME_RE.test(String(activeHoursEnd))) return res.status(400).json({ error: 'activeHoursEnd must be HH:MM' });
      policyUpdateData.activeHoursEnd = activeHoursEnd;
    }

    const updatedPolicy = await prisma.policy.upsert({
      where: { companyId },
      create: {
        companyId,
        breakIntervalMinutes: policyUpdateData.breakIntervalMinutes ?? 30,
        enforceScreenLock: policyUpdateData.enforceScreenLock ?? 1,
        activeHoursStart: policyUpdateData.activeHoursStart ?? '09:00',
        activeHoursEnd: policyUpdateData.activeHoursEnd ?? '18:00'
      },
      update: policyUpdateData
    });

    res.json({
      success: true,
      policy: updatedPolicy
    });
  } catch (err) {
    console.error('[Policies PUT Error]', err);
    res.status(500).json({ error: 'Failed to update policy' });
  }
});

module.exports = router;
