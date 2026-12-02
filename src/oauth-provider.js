/**
 * MongoOAuthProvider — a minimal single-user OAuth 2.1 authorization-server
 * provider for the EMET remote MCP endpoint, implementing the MCP SDK's
 * OAuthServerProvider interface. State (clients / codes / tokens) is stored in
 * the SAME database as memory (collections: <prefix>oauth_clients,
 * <prefix>oauth_codes, <prefix>oauth_tokens), so it survives restarts/redeploys.
 *
 * Client identification — TWO mechanisms, one deprecated (2026-09-07):
 *
 *   CIMD  — Client ID Metadata Documents. The client_id IS an https URL; the
 *           server fetches the JSON document at that URL, checks that the
 *           document names the same URL as its own client_id, and uses its
 *           redirect_uris. No registration call, no per-connection client rows
 *           piling up, and the binding between id and document is the URL
 *           itself. This is the mechanism the MCP 2026-07-28 specification
 *           keeps.
 *   DCR   — Dynamic Client Registration (RFC 7591). Deprecated by the same
 *           specification with a twelve-month window (to ~2027-07). Kept mounted
 *           so hosts that have not moved yet keep working; removal is a separate,
 *           dated decision, not a side effect of adding CIMD.
 *
 * A client that advertises BOTH `client_id_metadata_document_supported: true`
 * and "none" in `token_endpoint_auth_methods_supported` will be offered CIMD
 * by Claude's connector client; see withCimdMetadata(). EMET_CIMD=0 turns the
 * advertisement off without a redeploy — the rollback is a variable flip.
 *
 * Security model: PKCE (S256) is enforced by the SDK handlers. The
 * user-consent step is gated by a single shared passphrase
 * (EMET_OAUTH_PASSPHRASE) that only the user knows - even someone who finds
 * the URL cannot authorize a device without it. Access tokens are opaque,
 * random, short-lived, and validated against Mongo on every /mcp call. Refresh
 * tokens ROTATE on use (OAuth 2.1 requirement for public clients, which both
 * CIMD and DCR clients are) with a short grace window so a client that lost the
 * response to its refresh is not locked out.
 */
import crypto from 'crypto';
import dnsPromises from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { COLLECTION_PREFIX } from './database.js';
import { setting } from './env.js';
import { OWNER_GRAPHIC_PATH } from './owner-session.js';
import { InvalidGrantError, InvalidScopeError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { scopesNotGranted } from './scopes.js';
import { authorizeScopeDecision } from './authorize-scope-statechart.js';
import { CodedError, assignCode } from './error-codes.js';
import { doorFromIssuedVia, grantIdFromFamily, logGrantId, ISSUED_VIA } from './grants.js';
import {
  CONSOLE_SCOPE, CONSOLE_ACCESS_TTL_S, consoleNow, refreshLimits, refreshCollection,
  isDevicePublicJwk, deviceIdForKey, verifyDeviceSignature
} from './console-session.js';
import { credentialBlocked, currentHouseholdGeneration, refuseRotatedCredential } from './rotate.js';
import { owlCredentialBlocked, refuseOwlCredential } from './owl.js';

const CODE_TTL_MS = 5 * 60 * 1000;              // authorization codes: 5 minutes
const ACCESS_TTL_S = 60 * 60;                   // access tokens: 1 hour
const REFRESH_TTL_S = 60 * 60 * 24 * 60;        // refresh tokens: 60 days
const REFRESH_ROTATION_GRACE_S = 60;            // a rotated refresh token stays usable this long
/** The marker on codes and tokens minted from an invite (guest door). */
export const INVITE_GRANT = ISSUED_VIA.guest;
// EMET Member Access tokens carry their own marker, so refresh can check the member flag, not the guest one.
export const MEMBER_GRANT = ISSUED_VIA.member;
/** Passphrase consents. Stored explicitly so a new owner token is not a legacy row. */
export const OWNER_GRANT = ISSUED_VIA.owner;
const STORED_DOORS = new Set([INVITE_GRANT, MEMBER_GRANT, OWNER_GRANT, ISSUED_VIA.key, ISSUED_VIA.secondary]);

/** How long a fetched Client ID Metadata Document is trusted before refetching. */
export const CIMD_TTL_MS = 60 * 60 * 1000;      // 1 hour
const CIMD_FETCH_TIMEOUT_MS = 5000;
const CIMD_MAX_BYTES = 64 * 1024;
/** CIMD document fetches per host per minute. A metadata URL is not a general HTTP client. */
export const CIMD_FETCH_PER_MIN = 60;
const CIMD_FETCH_GLOBAL_PER_MIN = 120;
const cimdFetchTimes = [];
const cimdHostTimes = new Map();

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const randTok = (n = 32) => b64url(crypto.randomBytes(n));

/**
 * Tokens are stored as their SHA-256 digest, never in clear (security audit
 * finding H2, 2026-09-19): a reader of the database must not hold a live
 * bearer. The digest is what is looked up; the token itself exists only in
 * the response that issued it and in the client that holds it.
 *
 * Rows written before this change carry the clear token. They are honoured
 * ONCE: a lookup that misses by digest tries the clear value, and a hit is
 * rewritten as its digest on the spot. No device re-authorizes.
 */
export const tokenDigest = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function consentDoorHref(res, door) {
  const req = res && res.req;
  if (!req || typeof req.originalUrl !== 'string' || !req.originalUrl.startsWith('/')) return '';
  let url;
  try { url = new URL(req.originalUrl, 'http://emet.local'); }
  catch { return ''; }
  url.searchParams.delete('code');
  url.searchParams.delete('access_code');
  if (door) url.searchParams.set('door', door);
  else url.searchParams.delete('door');
  return `${url.pathname}${url.search}`;
}

export function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) {
    try { crypto.timingSafeEqual(ab, Buffer.alloc(ab.length)); } catch { /* noop */ }
    return false;
  }
  return crypto.timingSafeEqual(ab, bb);
}

// ---------------------------------------------------------------------------
// CIMD — pure parts, exported so they can be tested without a network.
// ---------------------------------------------------------------------------

/**
 * Is this client_id a reference to a Client ID Metadata Document?
 * Only an https URL with a real path qualifies: no fragment, no userinfo, no
 * plain-http. Anything else is an opaque (DCR) id and is looked up, not fetched.
 */
export function isCimdClientId(clientId) {
  if (typeof clientId !== 'string' || !/^https:\/\//i.test(clientId)) return false;
  let u;
  try { u = new URL(clientId); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  if (u.hash) return false;
  if (u.username || u.password) return false;
  if (!u.pathname || u.pathname === '/') return false;
  return true;
}

/**
 * Validate a fetched metadata document against the URL it came from.
 * The one check that carries the whole security argument: the document's
 * client_id MUST equal the URL. A document hosted at claude.ai that claims to
 * be some other client is not a client at all.
 * Returns a sanitised client record; never lets a client_secret through.
 */
export function validateCimdDocument(doc, url) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new CodedError('CIMD document must be a JSON object', { code: 'EMET-AUTH-002' });
  }
  if (doc.client_id !== url) {
    throw new CodedError(`CIMD document client_id does not match its URL (expected ${url})`, { code: 'EMET-AUTH-003' });
  }
  if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0 || !doc.redirect_uris.every(r => typeof r === 'string' && r.length > 0)) {
    throw new CodedError('CIMD document must carry a non-empty redirect_uris array of strings', { code: 'EMET-AUTH-004' });
  }
  const method = doc.token_endpoint_auth_method === undefined ? 'none' : doc.token_endpoint_auth_method;
  if (method !== 'none') {
    throw new CodedError(`CIMD clients are public; token_endpoint_auth_method must be "none" (got ${method})`, { code: 'EMET-AUTH-005' });
  }
  const { client_secret, client_secret_expires_at, ...rest } = doc;
  return {
    ...rest,
    client_id: url,
    redirect_uris: [...doc.redirect_uris],
    token_endpoint_auth_method: 'none'
  };
}

/**
 * Decorate authorization-server metadata so a client can choose CIMD.
 * Claude selects CIMD only when BOTH signals are present; either missing and it
 * falls back to DCR. DCR's registration_endpoint is left exactly as it was.
 */
/**
 * Addresses the CIMD fetcher must not connect to, matched by parsed bits.
 * IPv4 and IPv6 are separate lists: an IPv4-mapped subnet also matches every
 * native IPv4 address, so a public IPv4 address is checked only against the
 * IPv4 list.
 */
const cimdBlock4 = new net.BlockList();
const cimdBlock6 = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8],       // unspecified
  ['10.0.0.0', 8],      // private
  ['100.64.0.0', 10],   // carrier-grade NAT
  ['127.0.0.0', 8],     // loopback
  ['169.254.0.0', 16],  // link-local, including metadata 169.254.169.254
  ['172.16.0.0', 12],   // private
  ['192.168.0.0', 16],  // private
  ['224.0.0.0', 4],     // multicast
]) cimdBlock4.addSubnet(addr, prefix, 'ipv4');
// Metadata addresses that do not sit inside the ranges above.
cimdBlock4.addAddress('100.100.100.200', 'ipv4'); // Alibaba
cimdBlock4.addAddress('168.63.129.16', 'ipv4');   // Azure host
for (const [addr, prefix] of [
  ['::', 128],          // unspecified
  ['::1', 128],         // loopback
  ['fc00::', 7],        // unique-local, including fd00:ec2::254
  ['fe80::', 10],       // link-local: fe80:: through febf::
  ['ff00::', 8],        // multicast
  ['::', 96],           // IPv4-compatible
  ['::ffff:0:0', 96],   // IPv4-mapped
  ['64:ff9b::', 96],    // NAT64
]) cimdBlock6.addSubnet(addr, prefix, 'ipv6');

/**
 * True for an address the CIMD fetcher must not connect to. A hostname is
 * not an address and returns false; the resolver result is checked later.
 */
export function isBlockedCimdAddress(address) {
  if (typeof address !== 'string' || !address.trim()) return true;
  let ip = address.trim();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  const family = net.isIP(ip);
  if (family === 4) return cimdBlock4.check(ip, 'ipv4');
  if (family === 6) return cimdBlock6.check(ip, 'ipv6');
  return false;
}

function takeCimdFetchSlot(host) {
  const now = Date.now();
  const windowStart = now - 60_000;
  while (cimdFetchTimes.length && cimdFetchTimes[0] <= windowStart) cimdFetchTimes.shift();
  const hostHits = (cimdHostTimes.get(host) || []).filter((t) => t > windowStart);
  if (cimdFetchTimes.length >= CIMD_FETCH_GLOBAL_PER_MIN || hostHits.length >= CIMD_FETCH_PER_MIN) return false;
  cimdFetchTimes.push(now);
  hostHits.push(now);
  cimdHostTimes.set(host, hostHits);
  return true;
}

/**
 * Resolve the CIMD URL before any connection. Refuses a literal or resolved
 * loopback, private, link-local, or metadata address. `lookup` is injectable.
 */
export async function assertCimdTargetPublic(url, lookup) {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host === 'metadata.google.internal') {
    throw new CodedError('CIMD host is not a public address', { code: 'EMET-AUTH-006' });
  }
  if (isBlockedCimdAddress(host)) throw new CodedError('CIMD host is not a public address', { code: 'EMET-AUTH-006' });
  const fn = lookup || dnsPromises.lookup;
  const found = await fn(host, { all: true, verbatim: true });
  const list = Array.isArray(found) ? found : (found ? [found] : []);
  if (!list.length) throw new CodedError('CIMD host did not resolve', { code: 'EMET-AUTH-007' });
  const checked = [];
  for (const item of list) {
    const address = typeof item === 'string' ? item : item && item.address;
    if (isBlockedCimdAddress(address)) throw new CodedError('CIMD host resolves to a blocked address', { code: 'EMET-AUTH-008' });
    const family = (item && item.family === 6) || String(address).includes(':') ? 6 : 4;
    checked.push({ address, family });
  }
  return checked;
}

/**
 * DNS lookup that always returns the address already checked. A later answer
 * for the same name is never used, so a rebinding cannot move the connection
 * onto a private, loopback, link-local, or metadata address.
 */
export function cimdPinnedLookup(address, family) {
  const fam = family === 6 ? 6 : 4;
  return function lookup(_hostname, options, callback) {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    if (options && options.all) callback(null, [{ address, family: fam }]);
    else callback(null, address, fam);
  };
}

function destroyQuiet(socket) {
  if (!socket || socket.destroyed) return;
  socket.removeAllListeners('error');
  socket.on('error', () => {});
  socket.destroy();
}

function cimdResult(status, chunks) {
  if (status >= 300 && status < 400) {
    return Promise.reject(new Error(`redirect refused (${status})`));
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text
  };
}

/**
 * GET a CIMD document over TLS, connected only through `init.lookup`.
 * `redirect: 'error'` is required: a 3xx is a failure and is not followed.
 *
 * The real client connects with `net.connect` first and attaches an error
 * handler before TLS starts. Wrapping an unreachable IPv6 address in TLS
 * throws on the socket (`setServername` / `ENETUNREACH`) where `req.on('error')`
 * never runs, and that throw crashes the process. A test double still uses
 * `httpsImpl.request` and does not dial.
 */
export function pinnedHttpsGet(url, init, httpsImpl = https) {
  if (!init || init.redirect !== 'error') {
    return Promise.reject(new Error('CIMD fetch does not follow redirects'));
  }
  if (typeof init.lookup !== 'function') {
    return Promise.reject(new Error('CIMD fetch has no pinned address'));
  }
  const u = new URL(url);
  const hostname = u.hostname.replace(/^\[|\]$/g, '');
  if (!httpsImpl || httpsImpl.request !== https.request) {
    return pinnedHttpsGetInjected(u, hostname, init, httpsImpl);
  }
  return pinnedHttpsGetConnected(u, hostname, init);
}

function pinnedHttpsGetInjected(u, hostname, init, httpsImpl) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => { if (!settled) { settled = true; reject(err); } };
    const req = httpsImpl.request({
      protocol: 'https:',
      hostname,
      servername: hostname,
      port: u.port || 443,
      method: 'GET',
      path: `${u.pathname}${u.search}`,
      headers: { ...(init.headers || {}), host: u.host },
      lookup: init.lookup,
      timeout: CIMD_FETCH_TIMEOUT_MS
    }, (res) => {
      const status = res.statusCode || 0;
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', fail);
      res.on('end', () => {
        if (settled) return;
        settled = true;
        Promise.resolve(cimdResult(status, chunks)).then(resolve, reject);
      });
    });
    const onSocket = (socket) => {
      if (!socket || typeof socket.on !== 'function') return;
      socket.on('error', (err) => {
        destroyQuiet(socket);
        fail(err);
      });
    };
    req.on('socket', onSocket);
    req.on('error', fail);
    req.on('timeout', () => req.destroy(new Error('CIMD fetch timed out')));
    if (init.signal) {
      const abort = () => req.destroy(new Error('CIMD fetch aborted'));
      if (init.signal.aborted) abort();
      else init.signal.addEventListener('abort', abort, { once: true });
    }
    req.end();
  });
}

function pinnedHttpsGetConnected(u, hostname, init) {
  const port = Number(u.port || 443);
  return new Promise((resolve, reject) => {
    let settled = false;
    let raw = null;
    let secure = null;
    let req = null;
    const timer = setTimeout(() => fail(new Error('CIMD fetch timed out')), CIMD_FETCH_TIMEOUT_MS);
    const onAbort = () => fail(new Error('CIMD fetch aborted'));
    if (init.signal) {
      if (init.signal.aborted) {
        clearTimeout(timer);
        reject(new Error('CIMD fetch aborted'));
        return;
      }
      init.signal.addEventListener('abort', onAbort, { once: true });
    }
    function cleanup() {
      clearTimeout(timer);
      if (init.signal) init.signal.removeEventListener('abort', onAbort);
      if (req) {
        req.removeAllListeners('error');
        req.on('error', () => {});
        req.destroy();
        req = null;
      }
      destroyQuiet(secure);
      destroyQuiet(raw);
      secure = null;
      raw = null;
    }
    function fail(err) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    }
    function succeed(status, chunks) {
      if (settled) return;
      settled = true;
      cleanup();
      Promise.resolve(cimdResult(status, chunks)).then(resolve, reject);
    }
    try {
      raw = net.connect({ host: hostname, port, lookup: init.lookup });
    } catch (err) {
      fail(err);
      return;
    }
    raw.on('error', fail);
    raw.on('connect', () => {
      if (settled) return;
      // init.ca is only for a test server. Production does not pass it, so the
      // default trust store still checks the certificate.
      secure = tls.connect({
        socket: raw,
        servername: hostname,
        ...(init.ca ? { ca: init.ca } : {})
      });
      secure.on('error', fail);
      secure.on('secureConnect', () => {
        if (settled) return;
        req = http.request({
          createConnection: () => secure,
          method: 'GET',
          host: hostname,
          path: `${u.pathname}${u.search}`,
          headers: { ...(init.headers || {}), host: u.host }
        }, (res) => {
          const status = res.statusCode || 0;
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('error', fail);
          res.on('end', () => succeed(status, chunks));
        });
        req.on('error', fail);
        req.end();
      });
    });
  });
}

export function withCimdMetadata(metadata, enabled) {
  const out = { ...(metadata || {}) };
  const methods = Array.isArray(out.token_endpoint_auth_methods_supported) ? [...out.token_endpoint_auth_methods_supported] : [];
  if (!methods.includes('none')) methods.push('none');
  out.token_endpoint_auth_methods_supported = methods;
  out.client_id_metadata_document_supported = enabled === true;
  return out;
}

// ---------------------------------------------------------------------------

export class MongoOAuthProvider {
  /**
   * @param {() => import('mongodb').Db} getDb  returns the connected Mongo Db (dbManager.db)
   * @param {{ passphrase?: string, issuerUrl?: string, fetch?: Function, cimd?: boolean }} opts
   *   fetch — injectable for tests. Production leaves it unset and connects
   *           with pinnedHttpsGet to the address already checked.
   *   cimd  — whether URL client_ids are resolved by fetching. Defaults to
   *           EMET_CIMD !== '0' (on unless explicitly disabled).
   */
  constructor(getDb, opts = {}) {
    this._getDb = getDb;
    this.prefix = COLLECTION_PREFIX;
    this.passphrase = opts.passphrase || setting('OAUTH_PASSPHRASE') || '';
    this.issuerUrl = opts.issuerUrl || process.env.PUBLIC_URL || '';
    // A caller-supplied fetch is the test double. It does not dial the network.
    // Production passes neither and connects with pinnedHttpsGet, which uses
    // only the address assertCimdTargetPublic already accepted.
    this._fetch = opts.fetch || null;
    this._https = opts.https || https;
    this._lookup = opts.lookup !== undefined
      ? opts.lookup
      : (opts.fetch ? async () => [{ address: '1.1.1.1', family: 4 }] : dnsPromises.lookup);
    this.cimdEnabled = opts.cimd !== undefined ? Boolean(opts.cimd) : (setting('CIMD') !== '0');
    this._resolveSubject = opts.resolveSubject || null;
    // Whether invites are frozen (invites.js INVITES_FROZEN, read at module
    // load like the rest of the invite gate). A function so suites can pin it.
    this._invitesFrozen = typeof opts.invitesFrozen === 'function' ? opts.invitesFrozen : null;
    // The same for EMET Member Access (invites.js MEMBER_ACCESS_FROZEN).
    this._memberAccessFrozen = typeof opts.memberAccessFrozen === 'function' ? opts.memberAccessFrozen : null;
    this.clientsStore = {
      getClient: (id) => this._getClient(id),
      registerClient: (client) => this._registerClient(client),
    };
  }

  col(name) { return this._getDb().collection(`${this.prefix}oauth_${name}`); }

  /** Find a token row by digest, falling back once to a pre-H2 clear row and migrating it. */
  async _findToken(token, kind, extra = {}) {
    const tokens = this.col('tokens');
    const digest = tokenDigest(token);
    const byDigest = await tokens.findOne({ token: digest, kind, ...extra });
    if (byDigest) return byDigest;
    const clear = await tokens.findOne({ token, kind, ...extra });
    // A row that is ALREADY a digest must never match here: otherwise the
    // stored digest itself would work as a bearer, which is the exact thing
    // hashing exists to prevent. Caught by the test, not by the author.
    if (!clear || clear.hashed === true) return null;
    await tokens.updateOne({ _id: clear._id }, { $set: { token: digest, hashed: true } });
    console.error('[emet][oauth] migrated a clear-text', kind, 'token row to its digest');
    return { ...clear, token: digest, hashed: true };
  }

  async _getClient(clientId) {
    if (isCimdClientId(clientId)) {
      if (!this.cimdEnabled) return undefined;
      return this._getCimdClient(clientId);
    }
    const doc = await this.col('clients').findOne({ client_id: clientId });
    if (!doc) return undefined;
    const { _id, ...rest } = doc;
    return rest;
  }

  /**
   * Resolve a CIMD client: serve from cache inside the TTL, otherwise fetch,
   * validate, and cache. A fetch failure falls back to a stale cached copy if
   * one exists (the client is still who it was an hour ago); with no cache it
   * yields undefined, which the SDK reports as an invalid client. A document
   * that fails validation is never cached.
   */
  async _getCimdClient(url) {
    const clients = this.col('clients');
    const cached = await clients.findOne({ client_id: url, cimd: true });
    const fresh = cached && typeof cached.fetched_at === 'number' && (Date.now() - cached.fetched_at) < CIMD_TTL_MS;
    if (fresh) { const { _id, ...rest } = cached; return rest; }

    let doc;
    try {
      doc = await this._fetchCimdDocument(url);
    } catch (e) {
      console.error('[emet][oauth] CIMD fetch failed', url, e.message);
      if (cached) { const { _id, ...rest } = cached; return rest; }
      return undefined;
    }

    let client;
    try {
      client = validateCimdDocument(doc, url);
    } catch (e) {
      console.error('[emet][oauth] CIMD document rejected', url, e.message);
      return undefined;
    }

    const record = { ...client, cimd: true, fetched_at: Date.now() };
    await clients.updateOne({ client_id: url }, { $set: record }, { upsert: true });
    // The success line completes the picture the two failure lines above
    // started: a fetched-and-cached document is the CIMD path proving itself.
    console.error('[emet][oauth] CIMD document fetched and cached', url, cached ? '(refresh)' : '(first registration)');
    return record;
  }

  async _fetchCimdDocument(url) {
    const host = new URL(url).hostname;
    if (!takeCimdFetchSlot(host)) throw new CodedError('CIMD fetch rate limit', { code: 'EMET-AUTH-009' });
    const checked = await assertCimdTargetPublic(url, this._lookup);
    const chosen = checked[0];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CIMD_FETCH_TIMEOUT_MS);
    const init = {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
      lookup: cimdPinnedLookup(chosen.address, chosen.family)
    };
    try {
      const res = this._fetch
        ? await this._fetch(url, init)
        : await pinnedHttpsGet(url, init, this._https);
      if (!res || !res.ok) throw new CodedError(`HTTP ${res ? res.status : 'no response'}`, { code: 'EMET-AUTH-010' });
      const text = await res.text();
      if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > CIMD_MAX_BYTES) {
        throw new CodedError(`document exceeds ${CIMD_MAX_BYTES} bytes`, { code: 'EMET-AUTH-011' });
      }
      try { return JSON.parse(text); }
      catch { throw new CodedError('document is not valid JSON', { code: 'EMET-AUTH-012' }); }
    } finally {
      clearTimeout(timer);
    }
  }

  async _registerClient(client) {
    const client_id = randTok(16);
    const now = Math.floor(Date.now() / 1000);
    const full = { ...client, client_id, client_id_issued_at: now };
    await this.col('clients').insertOne({ ...full });
    return full;
  }

  checkPassphrase(input) {
    if (!this.passphrase) return false;
    return timingSafeEqualStr(input, this.passphrase);
  }

  /**
   * SDK GET /authorize -> renders a passphrase-gated consent page that POSTs
   * to /oauth/approve (mounted by http-remote.js). We do NOT mint the code here;
   * the passphrase check happens on approve.
   */
  async authorize(client, params, res) {
    const consentReq = res && res.req;
    const consentUrl = consentReq && typeof consentReq.originalUrl === 'string' ? consentReq.originalUrl : '';
    const consentKey = (consentReq && consentReq.query && consentReq.query.door === 'key') || /(?:\?|&)door=key(?:&|$)/.test(consentUrl);
    const decision = authorizeScopeDecision({
      scopes: params.scopes || [],
      invite: false,
      door: consentKey ? 'key' : 'owner'
    });
    // A refused console mix posts the scopes the client sent, so approve
    // still refuses. Every other consent posts the scopes that will be granted.
    const formScopes = decision.outcome === 'reject' ? (params.scopes || []) : decision.scopes;
    const fields = {
      client_id: client.client_id,
      redirect_uri: params.redirectUri,
      code_challenge: params.codeChallenge,
      state: params.state || '',
      scopes: formScopes.join(' '),
      resource: params.resource ? params.resource.href : '',
    };
    const hidden = Object.entries(fields)
      .map(([k, v]) => `<input type="hidden" name="${k}" value="${escapeHtml(v)}">`)
      .join('\n');
    // The MCP authorization spec requires the consent screen to show the
    // redirect target clearly, with a warning when it is a loopback address
    // (any local process can bind a port and claim to be the client).
    let redirectHost = '';
    let loopback = false;
    try { const u = new URL(params.redirectUri); redirectHost = u.host; loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname); } catch { /* shown blank */ }
    const clientLabel = client.client_name ? `${escapeHtml(client.client_name)}` : escapeHtml(client.client_id);
    const scopeList = formScopes.map((s) => escapeHtml(s)).filter(Boolean);
    const scopeLine = scopeList.length ? scopeList.join(', ') : '(none requested)';
    const req = res && res.req;
    const original = req && typeof req.originalUrl === 'string' ? req.originalUrl : '';
    const doorKey = (req && req.query && req.query.door === 'key') || /(?:\?|&)door=key(?:&|$)/.test(original);
    const consoleScope = decision.console === true || decision.outcome === 'reject';
    const keyHref = original
      ? `${original}${original.includes('?') ? '&' : '?'}door=key`
      : '/authorize?door=key';
    const textField = 'margin-bottom:10px;width:100%;box-sizing:border-box;padding:12px;border-radius:9px;border:1px solid #333;background:#0e1014;color:#fff;font-size:15px';
    const credential = doorKey
      ? `<p>Key sign-in. Enter the sub-key and the source tag on that key. A secondary owner also enters the connect passphrase. This consent is not the primary owner login.</p>
<input type="password" name="subkey" autocomplete="off" placeholder="Sub-key" style="${textField}">
<input type="text" name="source" autocomplete="off" placeholder="Source tag" style="${textField}">
<input type="password" name="passphrase" autocomplete="current-password" placeholder="Connect passphrase, secondary owner only">`
      : consoleScope
        ? `<p>EMET Console. Enter the admin password. This is the settings password, not the connect passphrase.</p>
<input type="password" name="password" autofocus autocomplete="current-password" placeholder="Admin password">
<label style="display:flex;gap:8px;align-items:center;margin-top:14px;font-size:13px;color:#c8c4bb"><input type="checkbox" name="remember" value="1"> Remember this phone</label>
<p><a href="${escapeHtml(keyHref)}">I have a key</a></p>`
        : `<p>Authorize <b>${clientLabel}</b> to reach this EMET memory store. After approval you will be sent to <code>${escapeHtml(redirectHost)}</code>.${loopback ? ' <span class="warn">That is a local address on this device; only approve if you started this connection yourself.</span>' : ''} This approval grants: <b>${scopeLine}</b>. Owner: enter the connect passphrase and the host source tag. Guest: enter the invite code you were given.</p>
<input type="text" name="source" autocomplete="off" placeholder="Source tag (owner)" style="${textField}">
<input type="password" name="passphrase" autofocus autocomplete="current-password" placeholder="Passphrase (owner)">
<input type="text" name="invite_code" autocomplete="off" placeholder="Invite code (guest)" style="margin-top:10px;${textField}">
<p><a href="${escapeHtml(keyHref)}">I have a key</a></p>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Cache-Control', 'no-store');
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>EMET &middot; EMET</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;background-color:#12141a;background-image:url("${OWNER_GRAPHIC_PATH}");background-repeat:no-repeat;background-position:center;background-size:cover;background-attachment:fixed;color:#e8e6e0;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}form{background:rgba(18, 20, 26, 0.86);padding:30px 26px;border-radius:14px;max-width:340px;width:88%;box-shadow:0 10px 44px #0009}h1{font-size:17px;margin:0 0 6px}p{font-size:13px;line-height:1.5;color:#9aa0ab;margin:0 0 18px}input[type=password]{width:100%;box-sizing:border-box;padding:12px;border-radius:9px;border:1px solid #333;background:#0e1014;color:#fff;font-size:15px}button{margin-top:14px;width:100%;padding:12px;border:0;border-radius:9px;background:#3a6ea5;color:#fff;font-size:15px;font-weight:600;cursor:pointer}small{display:block;margin-top:14px;color:#5c626d;font-size:11px}.warn{color:#d9a441}</style></head>
<body><form method="POST" action="/oauth/approve">${hidden}
<h1>Connect to EMET</h1>
${credential}
<button type="submit">Authorize this device</button>
<small>The well is deep. Only you hold the passphrase.</small>
</form></body></html>`);
  }

  /** Called by /oauth/approve AFTER a successful passphrase check. */
  async createAuthorizationCode({ client_id, redirect_uri, code_challenge, scopes, resource, subject, issued_via, source_tag, key_id, console_grant }) {
    const draft = { client_id, clientId: client_id, source_tag };
    if (await owlCredentialBlocked(this._getDb(), this.prefix, draft)) await refuseOwlCredential(draft, 'code');
    const code = randTok(24);
    const grant = console_grant && typeof console_grant === 'object' ? console_grant : null;
    await this.col('codes').insertOne({
      code: tokenDigest(code), hashed: true, client_id, redirect_uri, code_challenge,
      scopes: scopes || [], resource: resource || null,
      subject: subject || null,
      source_tag: source_tag || null,
      ...(typeof key_id === 'string' && key_id ? { key_id } : {}),
      ...(STORED_DOORS.has(issued_via) ? { issued_via } : {}),
      ...(grant ? {
        console: true,
        door: grant.door || null,
        admin_password_version: grant.admin_password_version ?? null,
        console_remember: grant.remember === true,
        device_public_key: grant.remember === true ? grant.device_public_key : null,
        device_id: grant.remember === true ? grant.device_id : null
      } : {}),
      expiresAtMs: Date.now() + CODE_TTL_MS, used: false, createdAt: new Date(),
      rotation_generation: await currentHouseholdGeneration(this._getDb(), this.prefix)
    });
    return code;
  }

  /** Owner console consent. Scope, audience, and tag are fixed here. */
  async issueConsoleOwnerCode({ client_id, redirect_uri, code_challenge, resource, admin_password_version, remember, device_public_key, device_id }) {
    return this.createAuthorizationCode({
      client_id,
      redirect_uri,
      code_challenge,
      scopes: [CONSOLE_SCOPE],
      resource,
      subject: null,
      issued_via: 'owner',
      source_tag: 'emet-console',
      console_grant: {
        door: 'owner',
        admin_password_version,
        remember,
        device_public_key,
        device_id
      }
    });
  }

  async challengeForAuthorizationCode(client, authorizationCode) {
    const doc = await this.col('codes').findOne({ code: tokenDigest(authorizationCode), client_id: client.client_id });
    if (!doc) throw assignCode(new InvalidGrantError('this authorization code is not recognised - start the connection again'), 'EMET-AUTH-013');
    return doc.code_challenge;
  }

  async exchangeAuthorizationCode(client, authorizationCode, _codeVerifier, redirectUri, resource) {
    const codes = this.col('codes');
    const digest = tokenDigest(authorizationCode);
    const existing = await codes.findOne({ code: digest, client_id: client.client_id });
    if (!existing) throw assignCode(new InvalidGrantError('this authorization code is not recognised - start the connection again'), 'EMET-AUTH-013');
    if (await owlCredentialBlocked(this._getDb(), this.prefix, existing)) await refuseOwlCredential(existing, 'code');
    if (await credentialBlocked(this._getDb(), this.prefix, existing)) await refuseRotatedCredential(existing, 'code');
    if (existing.expiresAtMs < Date.now()) throw assignCode(new InvalidGrantError('this authorization code has expired - start the connection again'), 'EMET-AUTH-014');
    if (redirectUri && existing.redirect_uri && redirectUri !== existing.redirect_uri) throw assignCode(new InvalidGrantError('redirect_uri does not match the one this code was issued for'), 'EMET-AUTH-015');
    const claimed = await codes.findOneAndUpdate(
      { code: digest, client_id: client.client_id, used: false },
      { $set: { used: true } }
    );
    const doc = claimed && Object.prototype.hasOwnProperty.call(claimed, 'value') ? claimed.value : claimed;
    if (!doc) throw assignCode(new InvalidGrantError('this authorization code has already been used - start the connection again'), 'EMET-AUTH-016');
    const issued = await this._issueTokens(client.client_id, doc.scopes || [], doc.resource || (resource ? resource.href : null), doc.subject || null, doc.issued_via || null, null, doc.source_tag || null, doc.key_id || null, doc.console === true ? {
      door: doc.door || doorFromIssuedVia(doc.issued_via),
      admin_password_version: doc.admin_password_version ?? null,
      device_id: doc.device_id || null
    } : null);
    if (doc.console === true && doc.console_remember === true && doc.device_public_key) {
      const row = await createRefreshRow(this._getDb(), this.prefix, {
        door: doc.door || doorFromIssuedVia(doc.issued_via),
        admin_password_version: doc.admin_password_version ?? null,
        key_id: doc.key_id || null,
        device_public_key: doc.device_public_key,
        device_id: doc.device_id || null,
        subject: doc.subject || null,
        client_id: client.client_id,
        source_tag: doc.source_tag || null,
        family: issued.family
      });
      if (row) {
        return {
          access_token: issued.access_token,
          token_type: issued.token_type,
          expires_in: issued.expires_in,
          scope: issued.scope,
          refresh_token: row.refresh_token,
          nonce: row.nonce,
          device_id: row.device_id,
          step_up: null
        };
      }
    }
    const { family, ...publicTokens } = issued;
    void family;
    return publicTokens;
  }

  /**
   * Refresh with ROTATION: every refresh issues a new refresh token and marks
   * the presented one rotated. Inside REFRESH_ROTATION_GRACE_S the old token is
   * still honoured (the client may not have received the response); after that
   * it is refused with invalid_grant - the RFC 6749 code Claude's client expects
   * so it re-authorizes instead of retrying forever.
   */
  async exchangeRefreshToken(client, refreshToken, scopes, resource) {
    const tokens = this.col('tokens');
    const rt = await this._findToken(refreshToken, 'refresh', { client_id: client.client_id });
    // Every refusal here is an OAuth error the SDK maps to 400 invalid_grant
    // (RFC 6749 section 5.2). A plain Error became a 500 server_error, which
    // told the client the server was broken instead of "sign in again".
    if (!rt) throw assignCode(new InvalidGrantError('this refresh token is not recognised (it may have been revoked, or issued to another client) - reconnect to sign in again'), 'EMET-AUTH-017');
    if (rt.console === true || (Array.isArray(rt.scopes) && rt.scopes.includes(CONSOLE_SCOPE))) {
      await this._revokeFamily(rt);
      throw assignCode(new InvalidGrantError('a console login is not refreshed here. Use the console session refresh.'), 'EMET-AUTH-017');
    }
    if (await owlCredentialBlocked(this._getDb(), this.prefix, rt)) await refuseOwlCredential(rt, 'refresh');
    // Household rotation refuses before the 60-second lost-response grace.
    // That grace is one client retry. It is not time left on a revoked grant.
    if (await credentialBlocked(this._getDb(), this.prefix, rt)) await refuseRotatedCredential(rt, 'refresh');
    const nowS = Math.floor(Date.now() / 1000);
    if (rt.expiresAt && rt.expiresAt < nowS) throw assignCode(new InvalidGrantError('this refresh token has expired - reconnect to sign in again'), 'EMET-AUTH-018');
    // A token issued before source tags were stored must not mint another
    // token with an empty tag. The client signs in again; the new consent
    // binds a registered tag. Expiry is reported first, so an expired
    // legacy token still says it has expired.
    if (!rt.source_tag) {
      throw assignCode(new InvalidGrantError('this login has no source tag bound. Sign in again so the new consent binds a registered tag.'), 'EMET-AUTH-019');
    }
    if (typeof rt.rotated_at === 'number') {
      const withinGrace = (nowS - rt.rotated_at) <= REFRESH_ROTATION_GRACE_S && rt.grace_replacement;
      if (withinGrace) return { ...rt.grace_replacement };
      await this._revokeFamily(rt);
      throw assignCode(new InvalidGrantError('this refresh token has already been replaced by a newer one - reconnect to sign in again'), 'EMET-AUTH-020');
    }
    // R6: a token minted from an invite stops refreshing while invites are
    // frozen, so a re-freeze ends it within one access-token lifetime instead
    // of letting rotation renew it for ever. Passphrase tokens are untouched.
    // Each door is checked against its own flag: a member token stops when EMET Member Access is off
    // (even with guest access on), and keeps refreshing when only EMET_MEMBER_ACCESS=1; a guest token
    // likewise against EMET_INVITES.
    const door = await this._tokenDoor(rt);
    if (door === 'member' && await this._memberAccessIsFrozen()) {
      throw assignCode(new InvalidGrantError('this login came from EMET Member Access, and member access is off on this install - it can no longer be refreshed'), 'EMET-AUTH-021');
    }
    if (door === 'guest' && await this._invitesAreFrozen()) {
      throw assignCode(new InvalidGrantError('this login came from an invite, and invites are off on this install - it can no longer be refreshed'), 'EMET-AUTH-022');
    }
    // Defect 1: a refresh keeps or narrows the scopes granted, never widens
    // them (RFC 6749 section 6: a requested scope not originally granted is
    // invalid_scope). No scope requested keeps the stored scopes.
    const requested = (scopes || []).filter((s) => typeof s === 'string' && s.trim() !== '');
    const granted = rt.scopes || [];
    const wider = scopesNotGranted(granted, requested);
    if (wider.length) {
      throw assignCode(new InvalidScopeError(`a refresh cannot widen scope: ${wider.join(', ')} was not granted (granted: ${granted.join(', ')})`), 'EMET-AUTH-023');
    }
    const useScopes = requested.length ? requested : granted;
    const family = rt.family || randTok(16);
    if (rt.key_id && (rt.issued_via === ISSUED_VIA.key || rt.issued_via === ISSUED_VIA.secondary)) {
      const { assertKeyConsentLive } = await import('./subkeys.js');
      const { registeredSourceTags } = await import('./setup.js');
      const { approvalsDeps } = await import('./tools.js');
      try {
        await assertKeyConsentLive({
          ...approvalsDeps,
          endConsents: (keyId) => revokeTokensForKey(this._getDb(), this.prefix, keyId)
        }, {
          keyId: rt.key_id, tag: rt.source_tag, registry: registeredSourceTags(), now: new Date()
        });
      } catch (err) {
        await this._revokeFamily(rt);
        const message = err && err.message ? String(err.message) : 'this key is no longer active. Sign in again.';
        throw assignCode(new InvalidGrantError(message), 'EMET-AUTH-046');
      }
    }
    const out = await this._issueTokens(client.client_id, useScopes, rt.resource || (resource ? resource.href : null), rt.subject || null, rt.issued_via || null, family, rt.source_tag || null, rt.key_id || null);
    delete out.family;
    const claim = await tokens.findOneAndUpdate(
      { _id: rt._id, rotated_at: { $exists: false } },
      { $set: { rotated_at: nowS, replaced_by: tokenDigest(out.refresh_token), grace_replacement: out, family } }
    );
    const won = claim && (Object.prototype.hasOwnProperty.call(claim, 'value') ? claim.value : claim);
    if (!won) {
      await tokens.deleteOne({ token: tokenDigest(out.access_token), kind: 'access' });
      await tokens.deleteOne({ token: tokenDigest(out.refresh_token), kind: 'refresh' });
      const fresh = await tokens.findOne({ _id: rt._id });
      if (fresh && await credentialBlocked(this._getDb(), this.prefix, fresh)) await refuseRotatedCredential(fresh, 'refresh');
      if (fresh && fresh.grace_replacement && typeof fresh.rotated_at === 'number' && (nowS - fresh.rotated_at) <= REFRESH_ROTATION_GRACE_S) {
        return { ...fresh.grace_replacement };
      }
      await this._revokeFamily(fresh || rt);
      throw assignCode(new InvalidGrantError('this refresh token has already been replaced by a newer one - reconnect to sign in again'), 'EMET-AUTH-020');
    }
    return out;
  }

  /**
   * End one grant. The grant id is that token family. This is not rotate-all:
   * a bearer, `*`, or `all` is refused, and deletion stays on _revokeFamily.
   */
  async revokeGrantById(grantId) {
    const family = logGrantId(grantId);
    if (family === 'none' || grantId === 'unknown' || grantId === '*' || grantId === 'all') {
      return { ok: false, reason: 'one_grant' };
    }
    const db = typeof this._getDb === 'function' ? this._getDb() : null;
    if (!db) return { ok: false, reason: 'unavailable' };
    const row = await this.col('tokens').findOne({ family });
    if (!row || grantIdFromFamily(row.family) !== family) return { ok: false, reason: 'missing' };
    const door = doorFromIssuedVia(row.issued_via);
    await this._revokeFamily(row);
    return { ok: true, grant_id: family, door };
  }

  /** One live consent per key. A new consent ends every other grant for that key. */
  async _replaceOtherKeyConsents(keyId, keepFamily) {
    const rows = await this.col('tokens').find({ key_id: keyId }).toArray();
    const drop = new Set();
    for (const row of rows) {
      if (row && row.family && row.family !== keepFamily) drop.add(row.family);
    }
    for (const family of drop) await this.col('tokens').deleteMany({ family });
  }

  /** A reused refresh token outside the grace window ends every token in its family. */
  async _revokeFamily(rt) {
    const tokens = this.col('tokens');
    if (rt && rt.family) {
      await tokens.deleteMany({ family: rt.family });
      return;
    }
    if (rt && rt._id) await tokens.deleteOne({ _id: rt._id });
  }

  /**
   * Whether a stored token came from an invite. New tokens carry
   * issued_via: 'invite' from the code the invite approval minted, and keep it
   * through every refresh. Tokens issued before that field existed are judged
   * by their subject: a person whose role is 'member' was created only by an
   * invite redemption (invites.js), while a passphrase token's subject is the
   * owner person (or the legacy 'owner'), so passphrase tokens never match.
   */
  async _isInviteToken(rt) {
    return (await this._tokenDoor(rt)) !== null;
  }

  /**
   * Which door a stored token came through: 'member' (EMET Member Access, issued_via 'member'),
   * 'guest' (EMET Guest Access, issued_via 'invite'), or null (passphrase). A legacy token with no
   * issued_via is judged by its subject's person row: role 'member' with door 'member' is a member,
   * any other role 'member' is a guest (every such row before the member door was a guest).
   * That person-row reading is for freeze checks only. verifyAccessToken stamps door from
   * doorFromIssuedVia, so a missing issued_via stays null and is not guessed.
   * See docs/proposals/EMET-0002-grant-doors.md §7.
   */
  async _tokenDoor(rt) {
    if (rt.issued_via === MEMBER_GRANT) return 'member';
    if (rt.issued_via === INVITE_GRANT) return 'guest';
    // Owner and any other explicit marker are not invite doors. Freeze checks
    // stay on member and guest. A missing marker still falls through to the
    // legacy person-role lookup below.
    if (rt.issued_via === OWNER_GRANT) return null;
    // A key consent is not EMET Member Access and not an invite. Those freeze
    // flags do not end it. A missing marker still falls through below.
    if (rt.issued_via === ISSUED_VIA.key || rt.issued_via === ISSUED_VIA.secondary) return null;
    if (rt.issued_via !== undefined && rt.issued_via !== null) return null;
    if (!rt.subject || rt.subject === 'owner') return null;
    const person = await this._getDb().collection('persons').findOne({ person_id: rt.subject });
    if (!person || person.role !== 'member') return null;
    return person.door === 'member' ? 'member' : 'guest';
  }

  async _memberAccessIsFrozen() {
    if (this._memberAccessFrozen) return Boolean(await this._memberAccessFrozen());
    const { MEMBER_ACCESS_FROZEN } = await import('./invites.js');
    return MEMBER_ACCESS_FROZEN;
  }

  async _invitesAreFrozen() {
    if (this._invitesFrozen) return Boolean(await this._invitesFrozen());
    const { INVITES_FROZEN } = await import('./invites.js');
    return INVITES_FROZEN;
  }

  async _subject() {
    if (typeof this._resolveSubject === 'function') {
      try { return (await this._resolveSubject()) || 'owner'; }
      catch { return 'owner'; }
    }
    try {
      const { resolveTokenSubject } = await import('./persons.js');
      return await resolveTokenSubject(this._getDb());
    } catch {
      return 'owner';
    }
  }

  async _issueTokens(clientId, scopes, resource, subjectOverride = null, issuedVia = null, family = null, sourceTag = null, keyId = null, consoleGrant = null) {
    const now = Math.floor(Date.now() / 1000);
    const subject = subjectOverride || await this._subject();
    const fam = family || randTok(16);
    const minted = { client_id: clientId, clientId, source_tag: sourceTag, family: fam };
    if (await owlCredentialBlocked(this._getDb(), this.prefix, minted)) await refuseOwlCredential(minted, 'issue');
    const rotation_generation = await currentHouseholdGeneration(this._getDb(), this.prefix);
    const boundKey = typeof keyId === 'string' && keyId ? keyId : null;
    if (boundKey) await this._replaceOtherKeyConsents(boundKey, fam);
    // Only a door grant (guest 'invite' or 'member') is marked; passphrase rows keep today's shape.
    const via = STORED_DOORS.has(issuedVia) ? { issued_via: issuedVia } : {};
    const keyStamp = boundKey ? { key_id: boundKey } : {};
    const consoleToken = Boolean(consoleGrant) || (Array.isArray(scopes) && scopes.includes(CONSOLE_SCOPE));
    const ttl = consoleToken ? CONSOLE_ACCESS_TTL_S : ACCESS_TTL_S;
    const door = consoleGrant && consoleGrant.door ? consoleGrant.door : null;
    const access = randTok(32);
    await this.col('tokens').insertOne({
      token: tokenDigest(access), hashed: true, kind: 'access', client_id: clientId, scopes, resource: resource || null,
      subject, ...via, ...keyStamp, family: fam, source_tag: sourceTag || null, expiresAt: now + ttl, createdAt: new Date(),
      rotation_generation,
      ...(consoleToken ? {
        console: true,
        door,
        admin_password_version: consoleGrant ? (consoleGrant.admin_password_version ?? null) : null,
        device_id: consoleGrant && consoleGrant.device_id ? consoleGrant.device_id : null,
        step_up: null
      } : {})
    });
    const out = { access_token: access, token_type: 'bearer', expires_in: ttl, family: fam };
    if (consoleToken) out.step_up = null;
    if (!consoleToken) {
      const refresh = randTok(32);
      await this.col('tokens').insertOne({
        token: tokenDigest(refresh), hashed: true, kind: 'refresh', client_id: clientId, scopes, resource: resource || null,
        subject, ...via, ...keyStamp, family: fam, source_tag: sourceTag || null, expiresAt: now + REFRESH_TTL_S, createdAt: new Date(),
        rotation_generation
      });
      out.refresh_token = refresh;
    }
    if (scopes && scopes.length) out.scope = scopes.join(' ');
    return out;
  }

  /** A 15-minute console access token. step_up stays null. No OAuth refresh token. */
  async issueConsoleAccess({ clientId, subject, door, sourceTag, keyId, adminPasswordVersion, deviceId, family, resource }) {
    const issuedVia = door === 'key' ? ISSUED_VIA.key : (door === 'secondary' ? ISSUED_VIA.secondary : ISSUED_VIA.owner);
    const issued = await this._issueTokens(
      clientId, [CONSOLE_SCOPE], resource, subject, issuedVia, family || null, sourceTag || null, keyId || null,
      { door, admin_password_version: adminPasswordVersion ?? null, device_id: deviceId || null }
    );
    return {
      access_token: issued.access_token,
      token_type: issued.token_type,
      expires_in: issued.expires_in,
      scope: issued.scope,
      step_up: null
    };
  }

  async verifyAccessToken(token) {
    // InvalidTokenError is what the SDK bearer middleware answers with 401 and a
    // WWW-Authenticate header, so the client refreshes or re-authorizes. A plain
    // Error here became a 500 server_error for every expired or revoked login.
    // No double quotes in these messages: they are copied into that header.
    const doc = await this._findToken(token, 'access');
    if (!doc) throw assignCode(new InvalidTokenError('this access token is not recognised (it may have been revoked or replaced) - sign in again'), 'EMET-AUTH-024');
    if (await owlCredentialBlocked(this._getDb(), this.prefix, doc)) await refuseOwlCredential(doc, 'access');
    if (await credentialBlocked(this._getDb(), this.prefix, doc)) await refuseRotatedCredential(doc, 'access');
    if (doc.expiresAt && doc.expiresAt * 1000 < Date.now()) throw assignCode(new InvalidTokenError('this access token has expired - refresh it or sign in again'), 'EMET-AUTH-025');
    return {
      token,
      clientId: doc.client_id,
      scopes: doc.scopes || [],
      expiresAt: doc.expiresAt,
      extra: {
        subject: doc.subject || 'owner',
        sourceTag: doc.source_tag || null,
        grantId: grantIdFromFamily(doc.family),
        door: doc.console === true && doc.door ? doc.door : doorFromIssuedVia(doc.issued_via),
        keyId: doc.key_id || null,
        ...(doc.console === true ? {
          console: true,
          adminPasswordVersion: doc.admin_password_version ?? null,
          deviceId: doc.device_id || null,
          stepUp: doc.step_up ?? null,
          resource: doc.resource || null
        } : {})
      },
    };
  }

  async revokeToken(client, request) {
    const tokens = this.col('tokens');
    const r = await tokens.deleteOne({ token: tokenDigest(request.token), client_id: client.client_id });
    if (r.deletedCount) return;
    const clear = await tokens.findOne({ token: request.token, client_id: client.client_id }); // a pre-H2 clear row
    if (clear && clear.hashed !== true) await tokens.deleteOne({ _id: clear._id });
  }
}

/**
 * R5 credential bookkeeping. These rows live in the OAuth collections and in
 * emet_rotations. They are not a memory layer, a document, or a transcript.
 * A rotated grant is stamped and kept. Nothing here is deleted.
 */
/** End every OAuth grant bound to this key. The key row stays. */
export async function revokeTokensForKey(db, prefix, keyId) {
  if (!db || typeof keyId !== 'string' || !keyId) return 0;
  const tokens = db.collection(`${prefix}oauth_tokens`);
  const rows = await tokens.find({ key_id: keyId }).toArray();
  const families = new Set(rows.map((row) => row && row.family).filter(Boolean));
  let removed = 0;
  for (const family of families) {
    const result = await tokens.deleteMany({ family });
    removed += result && result.deletedCount ? result.deletedCount : 0;
  }
  try {
    removed += await deleteConsoleForKey(db, prefix, keyId);
  } catch (err) {
    console.error('[emet] console key sessions were not cleared', err && err.message ? err.message : err);
  }
  return removed;
}

function safeEqualText(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * Console refresh rows and console access tokens. They are credentials,
 * not memory, documents, or transcripts. One row per remembered phone.
 */
export async function createRefreshRow(db, prefix, fields) {
  const col = refreshCollection(db, prefix);
  if (!col) return null;
  const jwk = fields && fields.device_public_key;
  if (!isDevicePublicJwk(jwk)) return null;
  const door = fields.door === 'key' || fields.door === 'secondary' || fields.door === 'owner' ? fields.door : null;
  if (!door) return null;
  const keyId = typeof fields.key_id === 'string' && fields.key_id ? fields.key_id : null;
  if ((door === 'key' || door === 'secondary') && !keyId) return null;
  const deviceId = fields.device_id || deviceIdForKey(jwk);
  if (!deviceId) return null;
  const now = consoleNow();
  const limits = refreshLimits();
  const refresh = randTok(32);
  const nonce = randTok(32);
  const row = {
    device_id: deviceId,
    door,
    admin_password_version: door === 'owner' ? Number(fields.admin_password_version) || 0 : null,
    key_id: keyId,
    device_public_key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
    token_hash: tokenDigest(refresh),
    previous_hash: null,
    nonce,
    subject: fields.subject || null,
    client_id: fields.client_id || null,
    source_tag: fields.source_tag || null,
    family: fields.family || null,
    step_up: null,
    created_at: now,
    last_used_at: now,
    idle_expires_at: now + limits.idleMs,
    absolute_expires_at: now + limits.absoluteMs
  };
  await col.deleteMany({ device_id: deviceId });
  await col.insertOne(row);
  return { refresh_token: refresh, nonce, device_id: deviceId, step_up: null };
}

async function deleteRefreshRow(col, row) {
  if (!col || !row) return;
  if (row.device_id) await col.deleteMany({ device_id: row.device_id });
  else if (row._id) await col.deleteOne({ _id: row._id });
}

export async function refreshConsoleSession(db, prefix, presented, check) {
  const col = refreshCollection(db, prefix);
  if (!col) return { ok: false };
  const token = presented && typeof presented.refresh_token === 'string' ? presented.refresh_token : '';
  if (!token) return { ok: false };
  const hash = tokenDigest(token);
  const current = await col.findOne({ token_hash: hash });
  const previous = current ? null : await col.findOne({ previous_hash: hash });
  const row = current || previous;
  if (!row) return { ok: false };
  if (previous || !current) {
    await deleteRefreshRow(col, row);
    return { ok: false };
  }
  const nonce = typeof presented.nonce === 'string' ? presented.nonce : '';
  if (!nonce || !safeEqualText(nonce, row.nonce)) {
    await deleteRefreshRow(col, row);
    return { ok: false };
  }
  if (!verifyDeviceSignature(row.device_public_key, nonce, presented.timestamp, presented.signature)) {
    await deleteRefreshRow(col, row);
    return { ok: false };
  }
  const now = consoleNow();
  if (row.absolute_expires_at <= now || row.idle_expires_at <= now) {
    await deleteRefreshRow(col, row);
    return { ok: false };
  }
  const door = row.door;
  if ((door === 'key' || door === 'secondary') && !row.key_id) {
    await deleteRefreshRow(col, row);
    return { ok: false };
  }
  try {
    if (typeof check === 'function') await check(row);
  } catch {
    await deleteRefreshRow(col, row);
    return { ok: false };
  }
  const limits = refreshLimits();
  const next = randTok(32);
  const nextNonce = randTok(32);
  const updated = await col.updateOne(
    { device_id: row.device_id, token_hash: hash },
    {
      $set: {
        token_hash: tokenDigest(next),
        previous_hash: hash,
        nonce: nextNonce,
        last_used_at: now,
        idle_expires_at: now + limits.idleMs,
        step_up: null
      }
    }
  );
  if (!updated || updated.matchedCount === 0) {
    await deleteRefreshRow(col, row);
    return { ok: false };
  }
  return {
    ok: true,
    refresh_token: next,
    nonce: nextNonce,
    device_id: row.device_id,
    door: row.door,
    subject: row.subject,
    client_id: row.client_id,
    source_tag: row.source_tag,
    family: row.family,
    key_id: row.key_id || null,
    admin_password_version: row.admin_password_version ?? null,
    step_up: null
  };
}

export async function endConsoleFamily(db, prefix, { family, deviceId } = {}) {
  if (!db) return 0;
  let n = 0;
  if (family) {
    const tokens = await db.collection(`${prefix}oauth_tokens`).deleteMany({ family, console: true });
    n += tokens && tokens.deletedCount ? tokens.deletedCount : 0;
  }
  const col = refreshCollection(db, prefix);
  if (col && deviceId) {
    const rows = await col.deleteMany({ device_id: deviceId });
    n += rows && rows.deletedCount ? rows.deletedCount : 0;
  }
  return n;
}

export async function deleteOwnerConsoleSessions(db, prefix) {
  if (!db) return 0;
  const mark = prefix || 'emet_';
  const tokens = await db.collection(`${mark}oauth_tokens`).deleteMany({ console: true, door: 'owner' });
  const col = refreshCollection(db, mark);
  const rows = col ? await col.deleteMany({ door: 'owner' }) : { deletedCount: 0 };
  return (tokens && tokens.deletedCount ? tokens.deletedCount : 0) + (rows && rows.deletedCount ? rows.deletedCount : 0);
}

export async function deleteConsoleForKey(db, prefix, keyId) {
  if (!db || typeof keyId !== 'string' || !keyId) return 0;
  const tokens = await db.collection(`${prefix}oauth_tokens`).deleteMany({ console: true, key_id: keyId });
  const col = refreshCollection(db, prefix);
  const rows = col ? await col.deleteMany({ key_id: keyId }) : { deletedCount: 0 };
  return (tokens && tokens.deletedCount ? tokens.deletedCount : 0) + (rows && rows.deletedCount ? rows.deletedCount : 0);
}

export async function deleteConsoleDevice(db, deviceId, prefix = 'emet_') {
  if (!db || typeof deviceId !== 'string' || !deviceId) return 0;
  const col = refreshCollection(db, prefix);
  const row = col ? await col.findOne({ device_id: deviceId }) : null;
  let n = 0;
  if (row && row.family) {
    const tokens = await db.collection(`${prefix}oauth_tokens`).deleteMany({ family: row.family, console: true });
    n += tokens && tokens.deletedCount ? tokens.deletedCount : 0;
  }
  if (col) {
    const rows = await col.deleteMany({ device_id: deviceId });
    n += rows && rows.deletedCount ? rows.deletedCount : 0;
  }
  return n;
}

export async function deleteAllConsoleSessions(db, prefix = 'emet_') {
  if (!db) return 0;
  const tokens = await db.collection(`${prefix}oauth_tokens`).deleteMany({ console: true });
  const col = refreshCollection(db, prefix);
  const rows = col ? await col.deleteMany({}) : { deletedCount: 0 };
  return (tokens && tokens.deletedCount ? tokens.deletedCount : 0) + (rows && rows.deletedCount ? rows.deletedCount : 0);
}

async function stampCredentialIds(col, ids, eventId, at) {
  if (!ids.length || !col || typeof col.updateMany !== 'function') return 0;
  const result = await col.updateMany(
    { _id: { $in: ids } },
    { $set: { superseded_by: eventId, retired: true, revoked_at: at, deleted: false } }
  );
  return result && result.modifiedCount ? result.modifiedCount : ids.length;
}

export async function openRotationEvent(db, prefix, { event, epochId, household, epochSet, tokenIds, codeIds, at }) {
  const rotations = db.collection(`${prefix}rotations`);
  await rotations.insertOne(event);
  if (household) {
    await rotations.updateOne(
      { _id: epochId },
      { $set: epochSet, $inc: { generation: 1 } },
      { upsert: true }
    );
  }
  await stampCredentialIds(db.collection(`${prefix}oauth_tokens`), tokenIds, event._id, at);
  await stampCredentialIds(db.collection(`${prefix}oauth_codes`), codeIds, event._id, at);
}

export async function finishRotationEvent(db, prefix, eventId, fields) {
  await db.collection(`${prefix}rotations`).updateOne({ _id: eventId }, { $set: fields });
}
