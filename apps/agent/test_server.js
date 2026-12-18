// test_server.js – integration test for Workplace-monitor server
const { spawn } = require('child_process');
const http = require('http');
const assert = require('assert');
const net = require('net');
const path = require('path');
const os = require('os');
const fs = require('fs');

(async () => {
  // Find a free port using the net module
  const tempServer = net.createServer();
  await new Promise(resolve => tempServer.listen(0, resolve));
  const port = tempServer.address().port;
  tempServer.close();

  // Create a temporary data directory for the server to avoid DB lock conflicts
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workmonitor-'));

  // Launch the server as a child process with the chosen PORT and temp data dir
  const env = { ...process.env, PORT: String(port), WORKMONITOR_APP_DATA_DIR: tmpDir, WORKMONITOR_DISABLE_KEYCHAIN: '1' };
  const child = spawn('node', [path.join(__dirname, 'server.js')], { env, stdio: ['inherit', 'pipe', 'pipe'] });
  let childExited = null;
  let childLog = '';
  child.stdout.on('data', (d) => { childLog += d; });
  child.stderr.on('data', (d) => { childLog += d; });
  child.on('exit', (code) => { childExited = code; });
  const dumpChildLog = () => {
    const tail = childLog.trim().split('\n').slice(-40).join('\n');
    if (tail) console.error(`--- server child output ---\n${tail}`);
  };

  // Helper to wait for the server to respond
  const waitForServer = async (maxAttempts = 40, intervalMs = 500) => {
    for (let attempt = 0; attempt < maxAttempts; ++attempt) {
      if (childExited !== null) {
        dumpChildLog();
        throw new Error(`Server process exited early with code ${childExited}`);
      }
      try {
        const data = await new Promise((resolve, reject) => {
          const req = http.get(`http://127.0.0.1:${port}/api/local/status`, res => {
            let body = '';
            res.on('data', chunk => (body += chunk));
            res.on('end', () => resolve(body));
          });
          req.on('error', reject);
        });
        return data;
      } catch (_) {
        await new Promise(r => setTimeout(r, intervalMs));
      }
    }
    dumpChildLog();
    if (process.platform === 'darwin') {
      try {
        const out = require('child_process').execSync(`sample ${child.pid} 2 2>&1 | head -150`, { encoding: 'utf8' });
        console.error(`--- DIAG sample ---\n${out}`);
      } catch (e) { console.error('DIAG sample failed', e.message); }
    }
    throw new Error('Server did not respond in time');
  };

  try {
    const raw = await waitForServer();
    const json = JSON.parse(raw);
    assert.strictEqual(json.loggedIn, false, 'Expected loggedIn to be false');
    dumpChildLog();
    console.log('✅ Server startup test passed');
  } finally {
    // Ensure the child process is terminated and temporary directory cleaned up
    child.kill();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
})();
