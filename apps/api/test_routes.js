const request = require('supertest');
const app = require('./index');

async function runTests() {
  console.log('--- Starting API Route Tests ---');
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

  // 1. Root info check
  await test('GET / returns 200 and online status', async () => {
    const res = await request(app).get('/');
    if (res.status !== 200 || res.body.status !== 'online') {
      throw new Error(`Unexpected response: ${JSON.stringify(res.body)}`);
    }
  });

  // 2. Health check endpoint
  await test('GET /api/health returns 200 and healthy status', async () => {
    const res = await request(app).get('/api/health');
    if (res.status !== 200 || res.body.status !== 'healthy') {
      throw new Error(`Unexpected health response: ${JSON.stringify(res.body)}`);
    }
  });

  // 3. Health auto-test diagnostic endpoint
  await test('GET /api/health/auto-test executes internal diagnostics', async () => {
    const res = await request(app).get('/api/health/auto-test');
    if (res.status !== 200 || !res.body.autoTest || res.body.status !== 'pass') {
      throw new Error(`Auto-test failed or unexpected status: ${JSON.stringify(res.body)}`);
    }
    if (!Array.isArray(res.body.checks) || res.body.checks.length < 4) {
      throw new Error(`Expected at least 4 diagnostic checks, got: ${res.body.checks?.length}`);
    }
  });

  // 4. Auth: Registration validation (empty body)
  await test('POST /api/auth/register fails with 400 when body empty', async () => {
    const res = await request(app).post('/api/auth/register').send({});
    if (res.status !== 400 || !res.body.error) {
      throw new Error(`Expected 400 with error, got: ${res.status}`);
    }
  });

  // 5. Auth: Login validation (empty body)
  await test('POST /api/auth/login fails with 400 when body empty', async () => {
    const res = await request(app).post('/api/auth/login').send({});
    if (res.status !== 400 || !res.body.error) {
      throw new Error(`Expected 400 with error, got: ${res.status}`);
    }
  });

  // 6. Policy: Rejects unauthorized request
  await test('GET /api/policies returns 401 when unauthenticated', async () => {
    const res = await request(app).get('/api/policies');
    if (res.status !== 401) {
      throw new Error(`Expected 401 Unauthorized, got: ${res.status}`);
    }
  });

  // 7. Sync: Rejects unauthorized request
  await test('POST /api/sync returns 401 when unauthenticated', async () => {
    const res = await request(app).post('/api/sync').send({ sessions: [] });
    if (res.status !== 401) {
      throw new Error(`Expected 401 Unauthorized, got: ${res.status}`);
    }
  });

  // 8. Admin Metrics: Rejects unauthorized request
  await test('GET /api/admin/metrics returns 401 when unauthenticated', async () => {
    const res = await request(app).get('/api/admin/metrics');
    if (res.status !== 401) {
      throw new Error(`Expected 401 Unauthorized, got: ${res.status}`);
    }
  });

  // 9. Personal metrics: Rejects unauthorized request
  await test('GET /api/me/metrics returns 401 when unauthenticated', async () => {
    const res = await request(app).get('/api/me/metrics');
    if (res.status !== 401) {
      throw new Error(`Expected 401 Unauthorized, got: ${res.status}`);
    }
  });

  // 10. Profile: Rejects unauthorized request
  await test('PUT /api/profile returns 401 when unauthenticated', async () => {
    const res = await request(app).put('/api/profile').send({ name: 'x' });
    if (res.status !== 401) {
      throw new Error(`Expected 401 Unauthorized, got: ${res.status}`);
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

runTests();
