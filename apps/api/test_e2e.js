const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const app = require('./index');
const prisma = require('./lib/prisma');
const { JWT_SECRET } = require('./middleware/auth');

async function runE2ETests() {
  console.log('--- Starting API End-to-End Business Logic Tests ---');
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`✅ PASS: ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ FAIL: ${name}`, err.message);
      failed++;
    }
  }

  // Sample test state
  const mockCompany = {
    id: 'test-company-123',
    name: 'Acme Corp',
    officeWifiSsid: 'Acme-Guest',
    officeLatitude: 37.7749,
    officeLongitude: -122.4194,
    officeGeofenceRadius: 200,
    policy: {
      id: 'policy-123',
      companyId: 'test-company-123',
      breakIntervalMinutes: 45,
      enforceScreenLock: 1,
      activeHoursStart: '08:30',
      activeHoursEnd: '17:30'
    }
  };

  const mockHashedPassword = await bcrypt.hash('secret123', 10);
  const mockAdminUser = {
    id: 'user-admin-456',
    email: 'admin@acme.com',
    name: 'Alice Admin',
    password: mockHashedPassword,
    role: 'ADMIN',
    status: 'active',
    companyId: mockCompany.id,
    company: mockCompany,
    breakIntervalOverride: null,
    enforceScreenLockOverride: null
  };

  const adminToken = jwt.sign({
    id: mockAdminUser.id,
    email: mockAdminUser.email,
    role: mockAdminUser.role,
    companyId: mockCompany.id
  }, JWT_SECRET, { expiresIn: '1h' });

  const agentToken = jwt.sign({
    id: mockAdminUser.id,
    email: mockAdminUser.email,
    role: mockAdminUser.role,
    companyId: mockCompany.id
  }, JWT_SECRET, { expiresIn: '90d' });

  // Test 1: User Registration
  await test('POST /api/auth/register registers company & user', async () => {
    prisma.user.findUnique = async () => null; // email not taken
    prisma.$transaction = async (cb) => {
      return cb({
        company: {
          create: async (args) => ({ id: mockCompany.id, ...args.data })
        },
        user: {
          create: async (args) => ({
            id: mockAdminUser.id,
            ...args.data,
            company: mockCompany
          })
        }
      });
    };

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        companyName: 'Acme Corp',
        name: 'Alice Admin',
        email: 'admin@acme.com',
        password: 'secret123'
      });

    if (res.status !== 201 || !res.body.token || !res.body.agentToken) {
      throw new Error(`Registration failed: ${JSON.stringify(res.body)}`);
    }
    if (res.body.user.email !== 'admin@acme.com') {
      throw new Error('User email mismatch');
    }
  });

  // Test 2: User Login (Success)
  await test('POST /api/auth/login succeeds with correct password', async () => {
    prisma.user.findUnique = async () => mockAdminUser;
    prisma.user.update = async () => mockAdminUser;

    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'admin@acme.com',
        password: 'secret123'
      });

    if (res.status !== 200 || !res.body.token) {
      throw new Error(`Login failed: ${JSON.stringify(res.body)}`);
    }
  });

  // Test 3: User Login (Wrong password)
  await test('POST /api/auth/login fails with wrong password', async () => {
    prisma.user.findUnique = async () => mockAdminUser;

    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'admin@acme.com',
        password: 'wrongpassword'
      });

    if (res.status !== 401) {
      throw new Error(`Expected 401, got ${res.status}`);
    }
  });

  // Test 4: Unsigned base64 tokens must be rejected (auth bypass regression guard)
  await test('GET /api/policies rejects an unsigned base64 token', async () => {
    prisma.user.findUnique = async () => mockAdminUser;
    prisma.company.findUnique = async () => mockCompany;

    const forged = Buffer.from(JSON.stringify({
      id: mockAdminUser.id,
      companyId: mockAdminUser.companyId
    })).toString('base64');

    const res = await request(app)
      .get('/api/policies')
      .set('Authorization', forged);

    if (res.status !== 401) {
      throw new Error(`Expected 401 for forged token, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
  });

  // Test 4b: A signed agent token is accepted
  await test('GET /api/policies works with a signed agent token', async () => {
    prisma.user.findUnique = async () => mockAdminUser;
    prisma.company.findUnique = async () => mockCompany;

    const res = await request(app)
      .get('/api/policies')
      .set('Authorization', agentToken);

    if (res.status !== 200) {
      throw new Error(`Expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    if (res.body.break_interval_minutes !== 45 || res.body.enforce_screen_lock !== 1) {
      throw new Error(`Policy response unexpected: ${JSON.stringify(res.body)}`);
    }
  });

  // Test 5: Update policies via PUT /api/policies
  await test('PUT /api/policies updates company break settings and geofence', async () => {
    prisma.user.findUnique = async () => mockAdminUser;
    prisma.company.update = async () => mockCompany;
    prisma.policy.upsert = async (args) => ({ ...mockCompany.policy, ...args.update });

    const res = await request(app)
      .put('/api/policies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        breakIntervalMinutes: 60,
        enforceScreenLock: 0,
        officeWifiSsid: 'HQ-WiFi',
        officeLatitude: 40.7128,
        officeLongitude: -74.0060,
        officeGeofenceRadius: 300
      });

    if (res.status !== 200 || !res.body.success) {
      throw new Error(`Policy update failed: ${JSON.stringify(res.body)}`);
    }
    if (res.body.policy.breakIntervalMinutes !== 60) {
      throw new Error('Break interval not updated');
    }
  });

  // Test 6: Sync telemetry (sessions, lock events, app usage)
  await test('POST /api/sync ingests telemetry batch', async () => {
    prisma.user.findUnique = async () => mockAdminUser;
    let updatedStatus = null;
    let syncedSessionsCount = 0;
    let syncedLockEventsCount = 0;
    let syncedAppUsageCount = 0;

    prisma.$transaction = async (cb) => {
      return cb({
        user: {
          update: async ({ data }) => {
            updatedStatus = data.status;
            return { ...mockAdminUser, status: data.status };
          }
        },
        syncedSession: {
          upsert: async () => {
            syncedSessionsCount++;
            return {};
          }
        },
        syncedLockEvent: {
          findUnique: async () => null,
          create: async () => {
            syncedLockEventsCount++;
            return {};
          }
        },
        syncedAppUsage: {
          upsert: async () => {
            syncedAppUsageCount++;
            return {};
          }
        }
      });
    };

    const payload = {
      sessions: [
        { id: 1, date: '2026-09-16', start_time: '2026-09-16T09:00:00Z', total_seconds: 3600, status: 'completed', type: 'manual' }
      ],
      lockEvents: [
        { id: 10, session_id: 1, event_type: 'unlock', timestamp: '2026-09-16T09:00:00Z', reason: 'user_active' }
      ],
      appUsage: [
        { id: 101, date: '2026-09-16', app_name: 'Visual Studio Code', total_seconds: 3000 },
        { id: 102, date: '2026-09-16', app_name: 'Google Chrome', total_seconds: 600 }
      ]
    };

    const res = await request(app)
      .post('/api/sync')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(payload);

    if (res.status !== 200 || !res.body.success) {
      throw new Error(`Sync failed: ${JSON.stringify(res.body)}`);
    }
    if (syncedSessionsCount !== 1 || syncedLockEventsCount !== 1 || syncedAppUsageCount !== 2) {
      throw new Error(`Sync count mismatch: sessions=${syncedSessionsCount}, locks=${syncedLockEventsCount}, apps=${syncedAppUsageCount}`);
    }
    if (updatedStatus !== 'active') {
      throw new Error(`User status expected active, got ${updatedStatus}`);
    }
  });

  // Test 7: Admin metrics endpoint
  await test('GET /api/admin/metrics returns company summary and usage', async () => {
    prisma.user.findUnique = async () => mockAdminUser;
    prisma.company.findUnique = async () => mockCompany;
    prisma.user.findMany = async () => [
      // Liveness is derived from lastSeen, so the active user needs a fresh
      // heartbeat -- a bare status:'active' with no lastSeen is stale.
      { ...mockAdminUser, lastSeen: new Date() },
      { id: 'user-2', name: 'Bob Dev', role: 'EMPLOYEE', status: 'away', lastSeen: new Date() }
    ];
    prisma.syncedSession.findMany = async () => [
      { totalSeconds: 7200 }
    ];
    prisma.syncedAppUsage.groupBy = async () => [
      { appName: 'Visual Studio Code', _sum: { totalSeconds: 5400 } }
    ];
    prisma.syncedLockEvent.findMany = async () => [];

    const res = await request(app)
      .get('/api/admin/metrics')
      .set('Authorization', `Bearer ${adminToken}`);

    if (res.status !== 200) {
      throw new Error(`Metrics failed: ${JSON.stringify(res.body)}`);
    }
    if (res.body.summary.totalEmployees !== 2 || res.body.summary.activeNow !== 1 || res.body.summary.awayNow !== 1) {
      throw new Error(`Summary counts mismatch: ${JSON.stringify(res.body.summary)}`);
    }
    if (res.body.topApps[0].name !== 'Visual Studio Code') {
      throw new Error('Top app mismatch');
    }
  });

  console.log('--------------------------------');
  console.log(`Summary: ${passed} passed, ${failed} failed`);

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runE2ETests();
