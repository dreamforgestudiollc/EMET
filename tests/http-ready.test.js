/**
 * GET /ready. The database double is tests/memstore.js.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { test, summary } from './harness.js';
import { makeStore } from './memstore.js';
import { mountReadiness } from '../src/readiness.js';

process.env.EMET_HTTP_LISTEN = '0';
process.env.EMET_REQUEST_LOG = '0';
process.env.LOG_LEVEL = 'error';
delete process.env.MONGODB_URI;
delete process.env.EMET_READY_REQUIRES_DB;
delete process.env.EMET_READY_TIMEOUT_MS;

const LEAK = 'mongodb://user:secret@host/db';

function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  return new Promise((resolve) => server.on('listening', () => resolve(server)));
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function get(port, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'GET', headers }, (res) => {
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

function dbManagerFrom(opts, { db = undefined } = {}) {
  const store = makeStore(opts);
  const database = new store.Client().db();
  return {
    opts,
    db: db === undefined ? database : db,
    database,
    async ensureClient() {
      opts.ensureCount = (opts.ensureCount || 0) + 1;
      if (opts.slowEnsureMs) await new Promise((resolve) => setTimeout(resolve, opts.slowEnsureMs));
      this.db = database;
      return database;
    }
  };
}

test('R1 Mongo up', async () => {
  const opts = { pingCount: 0 };
  const dbManager = dbManagerFrom(opts);
  const app = express();
  mountReadiness(app, { dbManager, drain: { draining: false } });
  const server = await listen(app);
  try {
    const res = await get(server.address().port, '/ready');
    assert.equal(res.status, 200);
    assert.equal(res.body, '{"ok":true,"service":"emet","db":"up"}');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(opts.pingCount, 1);
  } finally {
    await close(server);
  }
});

test('R2 Mongo down does not leak the failure text', async () => {
  const opts = { pingCount: 0, failPing: LEAK };
  const dbManager = dbManagerFrom(opts);
  const app = express();
  mountReadiness(app, { dbManager, drain: { draining: false } });
  const server = await listen(app);
  const lines = [];
  const orig = console.error;
  console.error = (...args) => { lines.push(args.map((item) => String(item)).join(' ')); };
  try {
    const res = await get(server.address().port, '/ready');
    assert.equal(res.status, 503);
    assert.equal(res.body, '{"ok":false,"service":"emet","db":"down"}');
    assert.equal(res.body.includes(LEAK), false);
    assert.equal(res.body.includes('user:secret@host'), false);
    assert.equal(lines.join('\n').includes('user:secret@host'), false);
    assert.equal(lines.join('\n').includes('mongodb://'), false);
  } finally {
    console.error = orig;
    await close(server);
  }
});

test('R3 a slow ping is cut by the timeout', async () => {
  process.env.EMET_READY_TIMEOUT_MS = '500';
  const opts = { pingCount: 0, slowPingMs: 2000 };
  const dbManager = dbManagerFrom(opts);
  const app = express();
  mountReadiness(app, { dbManager, drain: { draining: false } });
  const server = await listen(app);
  try {
    const started = Date.now();
    const res = await get(server.address().port, '/ready');
    const elapsed = Date.now() - started;
    assert.equal(res.status, 503);
    assert.equal(JSON.parse(res.body).db, 'down');
    assert.ok(elapsed < 1200, `elapsed ${elapsed}`);
  } finally {
    delete process.env.EMET_READY_TIMEOUT_MS;
    await close(server);
  }
});

test('R4 cache holds a failure and then recovers', async () => {
  const opts = { pingCount: 0, failPing: true };
  const dbManager = dbManagerFrom(opts);
  const clock = { t: 0 };
  const app = express();
  mountReadiness(app, { dbManager, drain: { draining: false }, now: () => clock.t });
  const server = await listen(app);
  const port = server.address().port;
  try {
    const first = await get(port, '/ready');
    assert.equal(first.status, 503);
    assert.equal(JSON.parse(first.body).db, 'down');
    const second = await get(port, '/ready');
    assert.equal(second.status, 503);
    assert.equal(opts.pingCount, 1);
    clock.t = 5001;
    opts.failPing = false;
    const third = await get(port, '/ready');
    assert.equal(third.status, 200);
    assert.equal(third.body, '{"ok":true,"service":"emet","db":"up"}');
    assert.equal(opts.pingCount, 2);
  } finally {
    await close(server);
  }
});

test('R5 twenty concurrent calls share one ping', async () => {
  const opts = { pingCount: 0, slowPingMs: 80 };
  const dbManager = dbManagerFrom(opts);
  const app = express();
  mountReadiness(app, { dbManager, drain: { draining: false } });
  const server = await listen(app);
  try {
    const port = server.address().port;
    const all = await Promise.all(Array.from({ length: 20 }, () => get(port, '/ready')));
    for (const res of all) {
      assert.equal(res.status, 200);
      assert.equal(res.body, '{"ok":true,"service":"emet","db":"up"}');
    }
    assert.equal(opts.pingCount, 1);
    const again = await get(port, '/ready');
    assert.equal(again.status, 200);
    assert.equal(opts.pingCount, 1);
  } finally {
    await close(server);
  }
});

test('R6 a null db shares one ensureClient', async () => {
  const opts = { pingCount: 0, ensureCount: 0, slowEnsureMs: 50 };
  const dbManager = dbManagerFrom(opts, { db: null });
  const app = express();
  mountReadiness(app, { dbManager, drain: { draining: false } });
  const server = await listen(app);
  try {
    const port = server.address().port;
    const all = await Promise.all(Array.from({ length: 20 }, () => get(port, '/ready')));
    for (const res of all) assert.equal(res.status, 200);
    assert.equal(opts.ensureCount, 1);
    assert.equal(opts.pingCount, 1);
  } finally {
    await close(server);
  }
});

test('R7 the emergency switch skips the ping', async () => {
  process.env.EMET_READY_REQUIRES_DB = '0';
  const opts = { pingCount: 0, failPing: true };
  const dbManager = dbManagerFrom(opts);
  const app = express();
  mountReadiness(app, { dbManager, drain: { draining: false } });
  const server = await listen(app);
  try {
    const res = await get(server.address().port, '/ready');
    assert.equal(res.status, 200);
    assert.equal(res.body, '{"ok":true,"service":"emet","db":"skipped"}');
    assert.equal(opts.pingCount, 0);
  } finally {
    delete process.env.EMET_READY_REQUIRES_DB;
    await close(server);
  }
});

test('R8 /health stays static when the ping fails', async () => {
  const { app, dbManager } = await import('../src/http-remote.js');
  const opts = { pingCount: 0, failPing: true };
  const store = makeStore(opts);
  dbManager.db = new store.Client().db();
  const server = await listen(app);
  try {
    const res = await get(server.address().port, '/health');
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body);
    assert.deepEqual(Object.keys(body).sort(), ['cimd', 'ok', 'service', 'tools']);
    assert.equal(body.ok, true);
    assert.equal(body.service, 'emet');
    assert.equal(typeof body.tools, 'number');
    assert.equal(typeof body.cimd, 'boolean');
    assert.equal(opts.pingCount, 0);
  } finally {
    dbManager.db = null;
    await close(server);
  }
});

test('R9 Host healthcheck.railway.app gets /ready', async () => {
  const { app, dbManager } = await import('../src/http-remote.js');
  const opts = { pingCount: 0 };
  const store = makeStore(opts);
  dbManager.db = new store.Client().db();
  const server = await listen(app);
  try {
    const res = await get(server.address().port, '/ready', { Host: 'healthcheck.railway.app' });
    assert.equal(res.status, 200);
    assert.equal(res.body, '{"ok":true,"service":"emet","db":"up"}');
    assert.equal(res.headers['cache-control'], 'no-store');
  } finally {
    dbManager.db = null;
    await close(server);
  }
});

summary('http ready');
