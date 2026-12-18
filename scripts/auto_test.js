#!/usr/bin/env node

/**
 * scripts/auto_test.js
 * Comprehensive automated test runner with online server health probe,
 * end-to-end test execution, and continuous watch mode.
 */

const { spawn, execSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const CLOUD_URL = process.env.CLOUD_API_URL || 'http://localhost:3001';
const IS_WATCH = process.argv.includes('--watch');

// Helper: ANSI colors
const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  dim: '\x1b[2m'
};

function log(msg) {
  console.log(msg);
}

function header(title) {
  log(`\n${colors.bold}${colors.cyan}═══════════════════════════════════════════════════════════════${colors.reset}`);
  log(`${colors.bold}${colors.cyan}   ${title}${colors.reset}`);
  log(`${colors.bold}${colors.cyan}═══════════════════════════════════════════════════════════════${colors.reset}\n`);
}

/**
 * 1. Check if the Cloud API server is online and run its internal auto-test probe.
 */
async function checkOnlineHealth(targetUrl = CLOUD_URL) {
  log(`${colors.blue}🔍 Checking online status of Cloud API at ${targetUrl}...${colors.reset}`);
  const startTime = Date.now();

  return new Promise((resolve) => {
    try {
      const urlObj = new URL(targetUrl);
      const req = http.get(
        {
          hostname: urlObj.hostname,
          port: urlObj.port || 80,
          path: '/api/health/auto-test',
          timeout: 2500
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            const latency = Date.now() - startTime;
            try {
              const json = JSON.parse(data);
              if (res.statusCode === 200 && json.status === 'pass') {
                log(`${colors.green}✅ ONLINE: Server is live & healthy! (${latency}ms)${colors.reset}`);
                log(`   • Total Diagnostics: ${json.totalChecks} | Passed: ${json.passedChecks}`);
                if (json.checks) {
                  json.checks.forEach((c) => {
                    log(`     - [PASS] ${c.name}: ${c.message || JSON.stringify(c.details || {})}`);
                  });
                }
                resolve({ online: true, details: json });
              } else {
                log(`${colors.yellow}⚠️ ONLINE (Degraded): HTTP ${res.statusCode}${colors.reset}`);
                resolve({ online: true, details: json });
              }
            } catch {
              log(`${colors.green}✅ ONLINE: Server responded HTTP ${res.statusCode} (${latency}ms)${colors.reset}`);
              resolve({ online: true });
            }
          });
        }
      );

      req.on('error', (err) => {
        log(`${colors.dim}ℹ️  Server offline or not running locally (${err.message}). Proceeding with self-contained test suite.${colors.reset}`);
        resolve({ online: false });
      });

      req.on('timeout', () => {
        req.destroy();
        log(`${colors.dim}ℹ️  Server connection timed out. Proceeding with self-contained test suite.${colors.reset}`);
        resolve({ online: false });
      });
    } catch (err) {
      resolve({ online: false, error: err.message });
    }
  });
}

/**
 * 2. Run an individual test command and return result.
 */
function runCommand(command, cwd, stepName) {
  log(`${colors.bold}▶ Running [${stepName}]...${colors.reset}`);
  const start = Date.now();
  try {
    const output = execSync(command, {
      cwd,
      stdio: 'pipe',
      encoding: 'utf-8'
    });
    const duration = Date.now() - start;
    log(`${colors.green}  ✔ PASSED: ${stepName} (${duration}ms)${colors.reset}`);
    return { name: stepName, success: true, duration, output };
  } catch (err) {
    const duration = Date.now() - start;
    log(`${colors.red}  ✖ FAILED: ${stepName} (${duration}ms)${colors.reset}`);
    if (err.stdout) log(`${colors.dim}${err.stdout.trim()}${colors.reset}`);
    if (err.stderr) log(`${colors.red}${err.stderr.trim()}${colors.reset}`);
    return { name: stepName, success: false, duration, error: err.message };
  }
}

/**
 * 3. Execute all monorepo test suites.
 */
async function executeAutoTests() {
  const rootDir = path.resolve(__dirname, '..');
  header('Workplace-Monitor Automated Test Suite');

  // Step A: Online Server Health Probe
  await checkOnlineHealth();
  log('');

  // Step B: Run Test Suites
  const results = [];

  // Test 1: API Unit & Route Checks
  results.push(
    runCommand('node test_routes.js', path.join(rootDir, 'apps/api'), 'API Route Protection & Health Tests')
  );

  // Test 2: API End-to-End Business Logic & Telemetry Sync
  results.push(
    runCommand('node test_e2e.js', path.join(rootDir, 'apps/api'), 'API E2E Auth, Policy & Sync Tests')
  );

  // Test 3: Desktop Agent Integration Test
  results.push(
    runCommand('node test_server.js', path.join(rootDir, 'apps/agent'), 'Desktop Agent Server Integration Test')
  );

  // Test 4: Web Application Linting
  results.push(
    runCommand('npm run lint', path.join(rootDir, 'apps/web'), 'Web Dashboard ESLint & TypeScript Check')
  );

  // Summary
  const passedCount = results.filter((r) => r.success).length;
  const failedCount = results.filter((r) => !r.success).length;
  const totalDuration = results.reduce((acc, r) => acc + r.duration, 0);

  log(`\n${colors.bold}═══════════════════ Test Execution Summary ═══════════════════${colors.reset}`);
  results.forEach((r) => {
    const mark = r.success ? `${colors.green}✔ PASS` : `${colors.red}✖ FAIL`;
    log(` ${mark}${colors.reset}  ${r.name} ${colors.dim}(${r.duration}ms)${colors.reset}`);
  });
  log(`${colors.bold}─────────────────────────────────────────────────────────────${colors.reset}`);
  log(` Total Tests: ${results.length} | Passed: ${colors.green}${passedCount}${colors.reset} | Failed: ${failedCount > 0 ? colors.red + failedCount : '0'}${colors.reset} | Total Time: ${totalDuration}ms`);

  return failedCount === 0;
}

/**
 * 4. Watch Mode: Listen for file changes and re-run automatically.
 */
function startWatchMode() {
  const rootDir = path.resolve(__dirname, '..');
  const watchDirs = [
    path.join(rootDir, 'apps/api'),
    path.join(rootDir, 'apps/agent'),
    path.join(rootDir, 'apps/web/src')
  ];

  let running = false;
  let queued = false;

  async function trigger() {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      await executeAutoTests();
    } catch (e) {
      log(`${colors.red}Error during test run: ${e.message}${colors.reset}`);
    } finally {
      running = false;
      if (queued) {
        queued = false;
        trigger();
      }
    }
  }

  log(`${colors.yellow}👀 Watch mode active. Monitoring files for changes... (Press Ctrl+C to exit)${colors.reset}`);
  trigger();

  let debounceTimer = null;
  watchDirs.forEach((dir) => {
    if (fs.existsSync(dir)) {
      fs.watch(dir, { recursive: true }, (eventType, filename) => {
        if (filename && (filename.endsWith('.js') || filename.endsWith('.ts') || filename.endsWith('.tsx') || filename.endsWith('.prisma'))) {
          clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            log(`\n${colors.cyan}File change detected: ${filename}. Re-running auto-tests...${colors.reset}`);
            trigger();
          }, 300);
        }
      });
    }
  });
}

// Entrypoint
if (IS_WATCH) {
  startWatchMode();
} else {
  executeAutoTests().then((success) => {
    process.exit(success ? 0 : 1);
  });
}
