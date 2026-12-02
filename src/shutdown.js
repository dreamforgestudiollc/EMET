/**
 * Graceful shutdown for the HTTP entry. Side-effect free: importing this
 * module does not listen, connect, or register a signal.
 *
 * The first signal sets draining, stops new connections, lets in-flight
 * requests finish, then closes Mongo. A second signal in the same turn is
 * a duplicate and does not start a second run. A second signal once the
 * wait has begun exits 1 and does not call closeAll again.
 */

export const DEFAULT_GRACE_MS = 8000;
export const MONGO_CLOSE_MS = 3000;
const MIN_GRACE_MS = 1000;
export const MAX_GRACE_MS = 10000;
export const BACKSTOP_EXTRA_MS = 4000;

/** Read once before the Mongo connect. Blank or non-finite stays the default. Finite values clamp. */
export function readGraceMs(raw = process.env.EMET_SHUTDOWN_GRACE_MS) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_GRACE_MS;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_GRACE_MS;
  return Math.min(MAX_GRACE_MS, Math.max(MIN_GRACE_MS, Math.floor(n)));
}

/**
 * First middleware. No-op unless drain.draining is true.
 * GET /health and GET /ready pass through. Every other new request is 503.
 */
export function createDrainMiddleware(drain) {
  return function drainMiddleware(req, res, next) {
    if (!drain || drain.draining !== true) return next();
    if (req.method === 'GET' && (req.path === '/health' || req.path === '/ready')) return next();
    res.set('Connection', 'close');
    res.set('Retry-After', '5');
    res.status(503).json({ ok: false });
  };
}

function positiveMs(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

export function createShutdown({
  server,
  getServer,
  dbManager,
  log = () => {},
  graceMs = DEFAULT_GRACE_MS,
  exit = (code) => process.exit(code),
  mongoCloseMs = MONGO_CLOSE_MS,
  drain = { draining: false }
} = {}) {
  const grace = positiveMs(graceMs, DEFAULT_GRACE_MS);
  const mongoBudget = positiveMs(mongoCloseMs, MONGO_CLOSE_MS);
  function currentServer() {
    if (typeof getServer === 'function') return getServer();
    return server;
  }
  let started = false;
  let waiting = false;
  let finished = false;
  let backstop = null;
  let deadlineTimer = null;

  function write(line) {
    try { log(line); } catch { /* a log failure must not block exit */ }
  }

  function finish(code) {
    if (finished) return;
    finished = true;
    if (backstop) clearTimeout(backstop);
    if (deadlineTimer) clearTimeout(deadlineTimer);
    backstop = null;
    deadlineTimer = null;
    try { exit(code); } catch { /* the injected exit owns the outcome */ }
  }

  function onSignal() {
    if (started) {
      if (waiting) finish(1);
      return;
    }
    started = true;
    drain.draining = true;
    write('[emet] shutdown: draining');
    backstop = setTimeout(() => finish(1), grace + BACKSTOP_EXTRA_MS);
    if (backstop && backstop.unref) backstop.unref();
    run().catch(() => finish(1));
  }

  function stopAccepting() {
    const current = currentServer();
    return new Promise((resolve) => {
      if (!current || typeof current.close !== 'function') return resolve();
      try {
        current.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  function closeIdle() {
    const current = currentServer();
    try {
      if (current && typeof current.closeIdleConnections === 'function') current.closeIdleConnections();
    } catch { /* already closing */ }
  }

  function connectionCount() {
    const current = currentServer();
    return new Promise((resolve) => {
      if (!current || typeof current.getConnections !== 'function') return resolve(0);
      try {
        current.getConnections((err, n) => resolve(!err && Number.isFinite(n) ? n : 0));
      } catch {
        resolve(0);
      }
    });
  }

  async function forceClose() {
    const current = currentServer();
    const count = await connectionCount();
    try {
      if (current && typeof current.closeAllConnections === 'function') current.closeAllConnections();
    } catch { /* the count is still the sockets we asked to drop */ }
    write(`[emet] shutdown: force-closed ${count}`);
  }

  function waitForClose(closed) {
    return new Promise((resolve) => {
      let done = false;
      const end = (value) => {
        if (done) return;
        done = true;
        if (deadlineTimer) clearTimeout(deadlineTimer);
        deadlineTimer = null;
        resolve(value);
      };
      deadlineTimer = setTimeout(() => end('deadline'), grace);
      closed.then(() => end('closed'), () => end('closed'));
    });
  }

  async function closeMongo() {
    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), mongoBudget);
    });
    const work = Promise.resolve().then(() => {
      if (!dbManager || typeof dbManager.closeAll !== 'function') return 'closed';
      return dbManager.closeAll();
    }).then(() => 'closed', () => 'ended');
    const which = await Promise.race([work, timeout]);
    if (timer) clearTimeout(timer);
    if (which === 'timeout') write('[emet] shutdown: db close timed out');
    else if (which === 'closed') write('[emet] shutdown: db closed');
    else write('[emet] shutdown: db close ended');
  }

  async function run() {
    const closed = stopAccepting();
    closeIdle();
    // A second signal in this same turn is a duplicate. Waiting starts after this yield.
    await Promise.resolve();
    if (finished) return;
    waiting = true;
    const which = await waitForClose(closed);
    if (finished) return;
    if (which === 'deadline') {
      await forceClose();
      if (finished) return;
    }
    await closeMongo();
    if (finished) return;
    finish(0);
  }

  return { onSignal };
}
