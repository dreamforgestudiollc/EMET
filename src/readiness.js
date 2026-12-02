/**
 * GET /ready. Side-effect free: importing this module does not listen,
 * connect, or ping. The body never includes an error string, a host, or a URI.
 */

export const DEFAULT_READY_TIMEOUT_MS = 3000;
export const READY_CACHE_MS = 5000;
const MIN_READY_TIMEOUT_MS = 500;
const MAX_READY_TIMEOUT_MS = 8000;

/** Per check. Blank or non-finite stays the default. Finite values clamp. */
export function readReadyTimeoutMs(raw = process.env.EMET_READY_TIMEOUT_MS) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_READY_TIMEOUT_MS;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_READY_TIMEOUT_MS;
  return Math.min(MAX_READY_TIMEOUT_MS, Math.max(MIN_READY_TIMEOUT_MS, Math.floor(n)));
}

function payload(db) {
  return { ok: db === 'up' || db === 'skipped', service: 'emet', db };
}

function send(res, status, db) {
  res.set('Cache-Control', 'no-store');
  res.status(status).json(payload(db));
}

export function createReadiness({
  dbManager,
  drain = { draining: false },
  now = () => Date.now(),
  cacheMs = READY_CACHE_MS
} = {}) {
  let cache = null;
  let inflight = null;

  function skipped() {
    return String(process.env.EMET_READY_REQUIRES_DB ?? '').trim() === '0';
  }

  function draining() {
    return Boolean(drain && drain.draining === true);
  }

  async function probe(timeoutMs) {
    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const work = Promise.resolve().then(async () => {
      let db = dbManager && dbManager.db;
      if (!db) db = await dbManager.ensureClient();
      if (!db || typeof db.command !== 'function') return 'down';
      await db.command({ ping: 1 });
      return 'up';
    }).then((value) => value, () => 'down');
    const which = await Promise.race([work, timeout]);
    if (timer) clearTimeout(timer);
    return which === 'up' ? 'up' : 'down';
  }

  function startCheck() {
    if (inflight) return inflight;
    const timeoutMs = readReadyTimeoutMs();
    inflight = probe(timeoutMs).then((db) => {
      cache = { at: now(), db };
      return db;
    }).finally(() => {
      inflight = null;
    });
    return inflight;
  }

  async function check() {
    if (draining()) return 'draining';
    if (skipped()) return 'skipped';
    const at = now();
    if (cache && at - cache.at < cacheMs) return cache.db;
    return startCheck();
  }

  async function handler(req, res) {
    try {
      const db = await check();
      send(res, db === 'up' || db === 'skipped' ? 200 : 503, db);
    } catch {
      send(res, 503, 'down');
    }
  }

  return { handler, check };
}

/** Mount GET /ready. Does not change any other route. */
export function mountReadiness(app, options) {
  const ready = createReadiness(options);
  app.get('/ready', ready.handler);
  return ready;
}
