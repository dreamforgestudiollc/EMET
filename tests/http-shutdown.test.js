/**
 * Graceful shutdown. S1-S5 drive createShutdown. S6 uses the real Express app.
 * S7 spawns the image entry.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, summary } from './harness.js';
import express from 'express';
import { createDrainMiddleware, createShutdown, DEFAULT_GRACE_MS, MAX_GRACE_MS, BACKSTOP_EXTRA_MS, readGraceMs } from '../src/shutdown.js';
import { mountReadiness } from '../src/readiness.js';

process.env.EMET_HTTP_LISTEN = '0';
process.env.EMET_REQUEST_LOG = '0';
process.env.LOG_LEVEL = 'error';
delete process.env.MONGODB_URI;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('S1 drain finishes the in-flight response before closeAll', async () => {
  const order = [];
  const server = http.createServer((_req, res) => {
    setTimeout(() => {
      order.push('response');
      res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '9' });
      res.end('full-body');
    }, 300);
  });
  const port = await listen(server);
  let closeAllAt = -1;
  const dbManager = {
    async closeAll() {
      closeAllAt = order.length;
      order.push('closeAll');
    }
  };
  const exits = [];
  const shutdown = createShutdown({
    server,
    dbManager,
    graceMs: 2000,
    log: () => {},
    exit: (code) => exits.push(code)
  });
  let seen = false;
  const arrived = new Promise((resolve) => server.on('request', () => {
    if (seen) return;
    seen = true;
    resolve();
  }));
  const pending = new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/',
      method: 'GET',
      headers: { connection: 'close' }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
  await arrived;
  shutdown.onSignal();
  const result = await pending;
  assert.equal(result.status, 200);
  assert.equal(result.body, 'full-body');
  const exitCode = await Promise.race([
    new Promise((resolve) => {
      const wait = () => exits.length ? resolve(exits[0]) : setTimeout(wait, 10);
      wait();
    }),
    sleep(1000).then(() => 'late')
  ]);
  assert.equal(exitCode, 0);
  assert.ok(order.indexOf('response') >= 0 && order.indexOf('response') < order.indexOf('closeAll'), order.join(','));
  assert.equal(closeAllAt >= 0, true);
  assert.deepEqual(exits, [0]);
  await Promise.race([
    new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.on('connect', () => { socket.destroy(); reject(new Error('accepted a new connection')); });
      socket.on('error', () => resolve());
    }),
    sleep(500).then(() => { throw new Error('still accepting'); })
  ]);
});

test('S2 idle keep-alive does not stall shutdown', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '2' });
    res.end('ok');
  });
  const port = await listen(server);
  const graceMs = 1000;
  const socket = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('error', reject);
  });
  const received = new Promise((resolve) => {
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (buf.includes('ok')) resolve(buf);
    });
  });
  socket.write('GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n');
  const raw = await received;
  assert.match(raw, /200/);
  const exits = [];
  const shutdown = createShutdown({
    server,
    dbManager: { async closeAll() {} },
    graceMs,
    log: () => {},
    exit: (code) => exits.push(code)
  });
  const started = Date.now();
  shutdown.onSignal();
  await sleep(0);
  const code = await Promise.race([
    new Promise((resolve) => {
      const wait = () => exits.length ? resolve(exits[0]) : setTimeout(wait, 10);
      wait();
    }),
    sleep(graceMs).then(() => 'late')
  ]);
  const elapsed = Date.now() - started;
  socket.destroy();
  assert.equal(code, 0);
  assert.ok(elapsed < graceMs / 2, `elapsed ${elapsed}`);

  // Node's server.close also closes idle sockets. This double only finishes
  // when closeIdleConnections runs, so dropping that call misses the grace.
  let closeCb = null;
  const held = {
    close(cb) { closeCb = cb; },
    closeIdleConnections() {
      if (!closeCb) return;
      const cb = closeCb;
      closeCb = null;
      cb();
    },
    closeAllConnections() {},
    getConnections(cb) { cb(null, 0); }
  };
  const heldExits = [];
  const heldGrace = 400;
  const heldShutdown = createShutdown({
    server: held,
    dbManager: { async closeAll() {} },
    graceMs: heldGrace,
    log: () => {},
    exit: (value) => heldExits.push(value)
  });
  const heldStart = Date.now();
  heldShutdown.onSignal();
  const heldCode = await Promise.race([
    new Promise((resolve) => {
      const wait = () => heldExits.length ? resolve(heldExits[0]) : setTimeout(wait, 10);
      wait();
    }),
    sleep(heldGrace).then(() => 'late')
  ]);
  assert.equal(heldCode, 0);
  assert.ok(Date.now() - heldStart < heldGrace / 2, 'idle close did not release the drain');
});

test('S3 grace deadline force-closes a handler that never answers', async () => {
  const server = http.createServer(() => {});
  let forced = 0;
  const orig = server.closeAllConnections.bind(server);
  server.closeAllConnections = () => {
    forced += 1;
    return orig();
  };
  const port = await listen(server);
  const graceMs = 200;
  const socket = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('error', reject);
  });
  socket.write('GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
  await sleep(20);
  let closed = 0;
  const exits = [];
  const shutdown = createShutdown({
    server,
    dbManager: { async closeAll() { closed += 1; } },
    graceMs,
    log: () => {},
    exit: (code) => exits.push(code)
  });
  const started = Date.now();
  shutdown.onSignal();
  const code = await Promise.race([
    new Promise((resolve) => {
      const wait = () => exits.length ? resolve(exits[0]) : setTimeout(wait, 10);
      wait();
    }),
    sleep(1500).then(() => 'late')
  ]);
  const elapsed = Date.now() - started;
  socket.destroy();
  assert.equal(code, 0);
  assert.ok(elapsed + 25 >= graceMs, `elapsed ${elapsed}`);
  assert.ok(elapsed < graceMs + 700, `elapsed ${elapsed}`);
  assert.equal(forced, 1);
  assert.equal(closed, 1);
  assert.deepEqual(exits, [0]);
});

test('S4 a hung Mongo close times out and exits 0', async () => {
  const server = http.createServer((_req, res) => res.end('ok'));
  await listen(server);
  const logs = [];
  const exits = [];
  const shutdown = createShutdown({
    server,
    dbManager: { closeAll() { return new Promise(() => {}); } },
    graceMs: 50,
    mongoCloseMs: 40,
    log: (line) => logs.push(String(line)),
    exit: (code) => exits.push(code)
  });
  shutdown.onSignal();
  const code = await Promise.race([
    new Promise((resolve) => {
      const wait = () => exits.length ? resolve(exits[0]) : setTimeout(wait, 10);
      wait();
    }),
    sleep(400).then(() => 'hung')
  ]);
  const text = logs.join('\n');
  assert.equal(code, 0);
  assert.match(text, /timed out/);
  assert.equal(text.includes('mongodb://'), false);
  assert.equal(text.includes('secret'), false);
  await closeServer(server);
});

test('S5 two signals in one turn run once, and a second signal during a stuck drain exits 1', async () => {
  const server = http.createServer((_req, res) => res.end('ok'));
  let closes = 0;
  let idles = 0;
  const origClose = server.close.bind(server);
  const origIdle = server.closeIdleConnections.bind(server);
  server.close = (cb) => {
    closes += 1;
    return origClose(cb);
  };
  server.closeIdleConnections = () => {
    idles += 1;
    return origIdle();
  };
  await listen(server);
  let closed = 0;
  const exits = [];
  const shutdown = createShutdown({
    server,
    dbManager: { async closeAll() { closed += 1; } },
    graceMs: 1000,
    log: () => {},
    exit: (code) => exits.push(code)
  });
  shutdown.onSignal();
  shutdown.onSignal();
  const code = await Promise.race([
    new Promise((resolve) => {
      const wait = () => exits.length ? resolve(exits[0]) : setTimeout(wait, 10);
      wait();
    }),
    sleep(1000).then(() => 'hung')
  ]);
  assert.equal(code, 0);
  assert.equal(closes, 1);
  assert.ok(idles >= 1);
  assert.equal(closed, 1);
  assert.deepEqual(exits, [0]);

  const stuck = {
    close() {},
    closeIdleConnections() {},
    closeAllConnections() {},
    getConnections(cb) { cb(null, 1); }
  };
  let stuckCloses = 0;
  const stuckExits = [];
  const second = createShutdown({
    server: stuck,
    dbManager: { async closeAll() { stuckCloses += 1; } },
    graceMs: 5000,
    log: () => {},
    exit: (value) => stuckExits.push(value)
  });
  second.onSignal();
  await sleep(20);
  const marked = Date.now();
  second.onSignal();
  assert.deepEqual(stuckExits, [1]);
  assert.ok(Date.now() - marked < 50);
  await sleep(30);
  assert.equal(stuckCloses, 0);
});

test('S6 draining returns 503, keeps /health at 200, and /ready says draining', async () => {
  const { app, drainState } = await import('../src/http-remote.js');
  drainState.draining = true;
  const server = app.listen(0, '127.0.0.1');
  const port = await new Promise((resolve) => server.on('listening', () => resolve(server.address().port)));
  function get(urlPath) {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'GET' }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        }));
      });
      req.on('error', reject);
      req.end();
    });
  }
  try {
    const other = await get('/anything');
    assert.equal(other.status, 503);
    assert.equal(String(other.headers.connection).toLowerCase(), 'close');
    assert.equal(String(other.headers['retry-after']), '5');
    const otherBody = JSON.parse(other.body);
    assert.deepEqual(otherBody, { ok: false });
    const health = await get('/health');
    assert.equal(health.status, 200);
    const healthBody = JSON.parse(health.body);
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.service, 'emet');
    const ready = await get('/ready');
    assert.equal(ready.status, 503);
    assert.deepEqual(JSON.parse(ready.body), { ok: false, service: 'emet', db: 'draining' });
    assert.equal(ready.headers['cache-control'], 'no-store');
  } finally {
    drainState.draining = false;
    await new Promise((resolve) => server.close(() => resolve()));
  }
});

test('S7 the image entry exits 0 on SIGTERM', async () => {
  if (process.platform === 'win32') return;
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const found = probe.address().port;
      probe.close(() => resolve(found));
    });
  });
  const child = spawn(process.execPath, ['src/http-remote.js'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH || '',
      HOME: process.env.HOME || '',
      TMPDIR: process.env.TMPDIR || '/tmp',
      HOST: '127.0.0.1',
      PORT: String(port),
      PUBLIC_URL: `http://127.0.0.1:${port}`,
      EMET_OAUTH_PASSPHRASE: 'ci',
      MONGODB_URI: 'mongodb://127.0.0.1:9/emet',
      EMET_REQUEST_LOG: '0',
      LOG_LEVEL: 'error'
    }
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { log += chunk.toString('utf8'); });
  const bootStarted = Date.now();
  const heard = await Promise.race([
    new Promise((resolve) => {
      const wait = () => {
        if (log.includes('listening')) resolve(true);
        else if (child.exitCode !== null) resolve(false);
        else setTimeout(wait, 50);
      };
      wait();
    }),
    sleep(40000).then(() => false)
  ]);
  const bootMs = Date.now() - bootStarted;
  assert.equal(heard, true, 'listening line missing');
  console.log(`  boot_ms=${bootMs}`);
  function get(urlPath) {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'GET' }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.end();
    });
  }
  try {
    const health = await get('/health');
    assert.equal(health.status, 200);
    const ready = await get('/ready');
    assert.equal(ready.status, 503);
    const readyBody = JSON.parse(ready.body);
    assert.equal(readyBody.db, 'down');
    assert.equal(ready.body.includes('127.0.0.1'), false);
    child.kill('SIGTERM');
    const code = await Promise.race([
      new Promise((resolve) => child.on('exit', (value) => resolve(value))),
      sleep(15000).then(() => 'timeout')
    ]);
    assert.equal(code, 0);
    assert.equal(log.includes('[emet] shutdown: draining'), true);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});

test('the first signal refuses a new request and /ready while one request is in flight', async () => {
  const drain = { draining: false };
  const app = express();
  app.use(createDrainMiddleware(drain));
  let arrived;
  const seen = new Promise((resolve) => { arrived = resolve; });
  app.get('/slow', (_req, res) => {
    arrived();
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    }, 200);
  });
  mountReadiness(app, {
    dbManager: { db: { async command() { return { ok: 1 }; } } },
    drain
  });
  const server = app.listen(0, '127.0.0.1');
  const port = await new Promise((resolve) => server.on('listening', () => resolve(server.address().port)));
  const socket = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('error', reject);
  });
  let buf = '';
  socket.on('data', (chunk) => { buf += chunk.toString('utf8'); });
  socket.write('GET /slow HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n');
  await seen;
  const shutdown = createShutdown({
    server,
    drain,
    graceMs: 2000,
    dbManager: { async closeAll() {} },
    log: () => {},
    exit: () => {}
  });
  shutdown.onSignal();
  socket.write('GET /ready HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n');
  const statuses = () => [...buf.matchAll(/HTTP\/1\.1 (\d+)/g)].map((item) => Number(item[1]));
  const ready = await Promise.race([
    new Promise((resolve) => {
      const wait = () => {
        if (statuses().length >= 2 && buf.includes('"db":"draining"')) resolve(statuses());
        else setTimeout(wait, 20);
      };
      wait();
    }),
    sleep(2000).then(() => null)
  ]);
  assert.deepEqual(ready, [200, 503]);
  socket.write('GET /other HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
  const all = await Promise.race([
    new Promise((resolve) => {
      const wait = () => {
        if (statuses().length >= 3) resolve(statuses());
        else setTimeout(wait, 20);
      };
      wait();
    }),
    sleep(2000).then(() => null)
  ]);
  socket.destroy();
  assert.deepEqual(all, [200, 503, 503]);
});

test('the grace env var is what the image entry waits', async () => {
  if (process.platform === 'win32') return;
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const found = probe.address().port;
      probe.close(() => resolve(found));
    });
  });
  const child = spawn(process.execPath, ['src/http-remote.js'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH || '',
      HOME: process.env.HOME || '',
      TMPDIR: process.env.TMPDIR || '/tmp',
      HOST: '127.0.0.1',
      PORT: String(port),
      PUBLIC_URL: `http://127.0.0.1:${port}`,
      EMET_OAUTH_PASSPHRASE: 'ci',
      EMET_SHUTDOWN_GRACE_MS: '1000',
      MONGODB_URI: 'mongodb://127.0.0.1:9/emet',
      EMET_REQUEST_LOG: '0',
      LOG_LEVEL: 'error'
    }
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { log += chunk.toString('utf8'); });
  const heard = await Promise.race([
    new Promise((resolve) => {
      const wait = () => {
        if (log.includes('listening')) resolve(true);
        else if (child.exitCode !== null) resolve(false);
        else setTimeout(wait, 50);
      };
      wait();
    }),
    sleep(40000).then(() => false)
  ]);
  assert.equal(heard, true, 'listening line missing');
  const socket = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('error', reject);
  });
  socket.write('GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n');
  await sleep(30);
  const started = Date.now();
  child.kill('SIGTERM');
  const code = await Promise.race([
    new Promise((resolve) => child.on('exit', (value) => resolve(value))),
    sleep(5000).then(() => 'late')
  ]);
  const elapsed = Date.now() - started;
  socket.destroy();
  try {
    assert.equal(code, 0);
    assert.ok(elapsed >= 800, `elapsed ${elapsed}`);
    assert.ok(elapsed < 4000, `elapsed ${elapsed}`);
    assert.equal(log.includes('[emet] shutdown: force-closed'), true);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});

test('a signal during boot exits before listen', async () => {
  if (process.platform === 'win32') return;
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const found = probe.address().port;
      probe.close(() => resolve(found));
    });
  });
  const child = spawn(process.execPath, ['src/http-remote.js'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH || '',
      HOME: process.env.HOME || '',
      TMPDIR: process.env.TMPDIR || '/tmp',
      HOST: '127.0.0.1',
      PORT: String(port),
      PUBLIC_URL: `http://127.0.0.1:${port}`,
      EMET_OAUTH_PASSPHRASE: 'ci',
      MONGODB_URI: 'mongodb://127.0.0.1:9/emet',
      EMET_REQUEST_LOG: '0',
      LOG_LEVEL: 'error'
    }
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { log += chunk.toString('utf8'); });
  const booted = await Promise.race([
    new Promise((resolve) => {
      const wait = () => {
        if (log.includes('[emet] boot')) resolve(true);
        else if (child.exitCode !== null) resolve(false);
        else setTimeout(wait, 20);
      };
      wait();
    }),
    sleep(20000).then(() => false)
  ]);
  assert.equal(booted, true, 'boot line missing');
  assert.equal(log.includes('listening'), false);
  child.kill('SIGTERM');
  const code = await Promise.race([
    new Promise((resolve) => child.on('exit', (value) => resolve(value))),
    sleep(8000).then(() => 'late')
  ]);
  try {
    assert.equal(code, 0);
    assert.equal(log.includes('[emet] shutdown: draining'), true);
    assert.equal(log.includes('listening'), false);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});

test('documented drain seconds stay above the default backstop', () => {
  const deploy = fs.readFileSync(path.join(ROOT, 'docs/DEPLOY.md'), 'utf8');
  const match = deploy.match(/RAILWAY_DEPLOYMENT_DRAINING_SECONDS=(\d+)/);
  assert.ok(match, 'RAILWAY_DEPLOYMENT_DRAINING_SECONDS');
  const seconds = Number(match[1]);
  assert.equal(seconds, 15);
  assert.equal(DEFAULT_GRACE_MS, 8000);
  assert.equal(readGraceMs(''), DEFAULT_GRACE_MS);
  assert.equal(readGraceMs('999999'), MAX_GRACE_MS);
  assert.equal(MAX_GRACE_MS, 10000);
  assert.ok(seconds * 1000 > DEFAULT_GRACE_MS + BACKSTOP_EXTRA_MS, `${seconds}s vs ${DEFAULT_GRACE_MS + BACKSTOP_EXTRA_MS}ms`);
  assert.ok(seconds * 1000 > MAX_GRACE_MS + BACKSTOP_EXTRA_MS, `${seconds}s vs ${MAX_GRACE_MS + BACKSTOP_EXTRA_MS}ms`);
});

test('the backstop exits 1 when the force-close count never returns', async () => {
  const server = {
    close() {},
    closeIdleConnections() {},
    closeAllConnections() {},
    getConnections() {}
  };
  const exits = [];
  const graceMs = 40;
  const shutdown = createShutdown({
    server,
    graceMs,
    dbManager: { closeAll() { return new Promise(() => {}); } },
    log: () => {},
    exit: (code) => exits.push(code)
  });
  const hold = setTimeout(() => {}, 20000);
  const started = Date.now();
  shutdown.onSignal();
  const code = await Promise.race([
    new Promise((resolve) => {
      const wait = () => exits.length ? resolve(exits[0]) : setTimeout(wait, 20);
      wait();
    }),
    sleep(graceMs + BACKSTOP_EXTRA_MS + 1500).then(() => 'late')
  ]);
  clearTimeout(hold);
  const elapsed = Date.now() - started;
  assert.equal(code, 1);
  assert.ok(elapsed >= graceMs + BACKSTOP_EXTRA_MS - 50, `elapsed ${elapsed}`);
  assert.ok(elapsed < graceMs + BACKSTOP_EXTRA_MS + 1200, `elapsed ${elapsed}`);
});

summary('http shutdown');
