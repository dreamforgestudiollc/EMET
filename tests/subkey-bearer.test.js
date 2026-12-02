/**
 * POST /mcp accepts a sub-key bearer and X-EMET-Source.
 * The login tag is the tag on the key. The login is not the owner.
 * The key is not logged and is not copied into the refusal.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test, testGroup, summary } from './harness.js';

process.env.EMET_HTTP_LISTEN = '0';
process.env.EMET_OAUTH_PASSPHRASE = 'owner-secret-value';
process.env.EMET_REQUEST_LOG = '1';
process.env.EMET_SUBKEYS = '1';
process.env.EMET_SUBKEY_PEPPER = 'pepper-pepper-pepper-pepper-pepper-32b';
process.env.EMET_SOURCE_TAGS = 'hub,bot-one,bot-two';
process.env.LOG_LEVEL = 'error';
delete process.env.MONGODB_URI;

const { makeStore, withStore, withEnv, layerHonouringDb } = await import('./memstore.js');
const { createMemoryStore } = await import('../src/subkey-store.js');
const { approvalsDeps } = await import('../src/tools.js');
const { requestSubkey, decideSubkeyIfPending, claimSubkey } = await import('../src/subkeys.js');
const { httpToolActor } = await import('../src/persons.js');
const { actorStore } = await import('../src/persons.js');
const { preflight, actorIsOwner } = await import('../src/attribution.js');
const { rightsTags } = await import('../src/tools.js');
const { subkeyBearerAuth } = await import('../src/subkey-bearer.js');
const { StructuredLogger } = await import('../src/logger.js');
const { revokeSubkey } = await import('../src/subkeys.js');
const remote = await import('../src/http-remote.js');

const ENV = {
  EMET_SUBKEYS: '1',
  EMET_SUBKEY_PEPPER: 'pepper-pepper-pepper-pepper-pepper-32b',
  EMET_SOURCE_TAGS: 'hub,bot-one,bot-two'
};
const REGISTRY = ['hub', 'bot-one', 'bot-two'];
const NOW = new Date('2026-12-01T15:00:00.000Z');

const server = await new Promise((resolve) => {
  const listening = remote.app.listen(0, '127.0.0.1', () => resolve(listening));
});
const base = `http://127.0.0.1:${server.address().port}`;

const owner = {
  personId: 'patron', ownerId: 'patron', clientId: 'owner-host', transport: 'http',
  authenticated: true, sourceTag: 'hub', sourceBasis: 'login', door: 'owner', scopes: ['emet']
};
const approver = { ...owner, clientId: 'owner-page' };

function unknownKey() {
  return `emk_${'a'.repeat(32)}_${'b'.repeat(43)}`;
}

async function issue(memory, tag) {
  const deps = { subkeys: memory };
  const req = await requestSubkey(deps, owner, { tag }, REGISTRY, NOW);
  await decideSubkeyIfPending(deps, approver, 'patron', { tag, decision: 'approve' }, NOW);
  const claimed = await claimSubkey(deps, owner, { key_id: req.key_id, nonce: req.nonce }, NOW);
  return { key: claimed.subkey, key_id: claimed.key_id, tag };
}

function pushChunk(chunks, value) {
  if (value == null) return;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') chunks.push(String(value));
  else if (Buffer.isBuffer(value)) chunks.push(value.toString('utf8'));
  else {
    try { chunks.push(JSON.stringify(value)); } catch { chunks.push(String(value)); }
  }
}

/** Every sink a log line can leave through. Restores them when fn finishes. */
async function captureLogs(fn) {
  const chunks = [];
  const methods = ['log', 'info', 'warn', 'error', 'debug'];
  const savedConsole = {};
  for (const method of methods) {
    savedConsole[method] = console[method];
    console[method] = (...args) => { for (const arg of args) pushChunk(chunks, arg); };
  }
  const stdoutWrite = process.stdout.write;
  const stderrWrite = process.stderr.write;
  const swallow = (chunk, enc, cb) => {
    pushChunk(chunks, chunk);
    const done = typeof enc === 'function' ? enc : cb;
    if (typeof done === 'function') done();
    return true;
  };
  process.stdout.write = swallow;
  process.stderr.write = swallow;
  try {
    const result = await fn();
    return { result, text: chunks.join('\n') };
  } finally {
    for (const method of methods) console[method] = savedConsole[method];
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}

function leaked(text, key) {
  const header = `Bearer ${key}`;
  return text.includes(key) || text.includes(header);
}

function parseRpc(body) {
  let msg = null;
  const chunks = body.includes('data:')
    ? body.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim())
    : [body];
  for (const chunk of chunks) {
    if (!chunk) continue;
    try { msg = JSON.parse(chunk); } catch { /* keep looking */ }
  }
  if (!msg || !msg.result) return { rawStatus: true };
  const text = msg.result.content && msg.result.content[0] && msg.result.content[0].text;
  let parsed = null;
  if (typeof text === 'string') {
    try { parsed = JSON.parse(text); } catch { parsed = null; }
  }
  return { isError: msg.result.isError === true, parsed, text: typeof text === 'string' ? text : '' };
}

async function mcp(db, key, tag, name, args) {
  const headers = {
    authorization: `Bearer ${key}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream'
  };
  if (tag !== null) headers['x-emet-source'] = tag;
  const captured = await captureLogs(() => withStore(db, async () => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    });
    const text = await res.text();
    return { status: res.status, text, rpc: parseRpc(text) };
  }));
  return { ...captured.result, log: captured.text };
}

function hides(result, key) {
  assert.equal(leaked(result.text, key), false);
  assert.equal(leaked(result.log, key), false);
}

async function plantKey(memory, tag) {
  const id = crypto.randomBytes(16).toString('hex');
  const secret = 'c'.repeat(43);
  const mac = crypto.createHmac('sha256', process.env.EMET_SUBKEY_PEPPER).update(secret).digest('hex');
  await memory.mutate((data) => {
    data.keys[id] = {
      key_id: id,
      tag,
      status: 'active',
      secret_hmac: { mac, pepper_version: 1 },
      expires_at: '2027-06-01T00:00:00.000Z',
      history: []
    };
    return true;
  });
  return { key: `emk_${id}_${secret}`, key_id: id, tag };
}

console.log('\n=== sub-key bearer ===');

testGroup('a matching header', () => {
  test('the login tag is the bot tag and rights stay on that tag', async () => {
    const db = makeStore();
    const memory = createMemoryStore();
    approvalsDeps.subkeys = memory;
    remote.dbManager.db = db;
    await withEnv(ENV, async () => {
      const one = await issue(memory, 'bot-one');
      const two = await issue(memory, 'bot-two');
      const status = await mcp(db, one.key, 'bot-one', 'emet_status', {});
      assert.equal(status.status, 200);
      hides(status, one.key);
      const body = status.rpc.parsed && status.rpc.parsed.data ? status.rpc.parsed.data : status.rpc.parsed;
      assert.equal(status.rpc.isError, false);
      assert.equal(body && body.source_tag, 'bot-one');
      assert.equal(body && body.door, 'key');
      const refused = await mcp(db, one.key, 'bot-one', 'emet_client_approve', { tag: 'bot-two', decision: 'approve' });
      assert.equal(refused.status, 200);
      hides(refused, one.key);
      assert.equal(refused.rpc.isError, true);
      assert.equal(refused.text.includes('only the owner'), true);
      const other = await mcp(db, two.key, 'bot-two', 'emet_status', {});
      hides(other, two.key);
      const otherBody = other.rpc.parsed && other.rpc.parsed.data ? other.rpc.parsed.data : other.rpc.parsed;
      assert.equal(otherBody && otherBody.source_tag, 'bot-two');
      assert.equal(otherBody && otherBody.door, 'key');
      const auth = await subkeyBearerAuth({ subkeys: memory }, {
        authorization: `Bearer ${one.key}`,
        source: 'bot-one',
        registry: REGISTRY,
        now: NOW
      });
      assert.equal(JSON.stringify(auth).includes(one.key), false);
      assert.equal(auth.extra.door, 'key');
      assert.equal(auth.extra.sourceTag, 'bot-one');
      assert.deepEqual(auth.scopes, ['emet.read', 'emet.write']);
      const actor = httpToolActor({ authInfo: auth });
      await actorStore.run(actor, async () => {
        await preflight({
          db, prefix: 'emet_', ownerId: 'patron', deps: { subkeys: memory }, registry: REGISTRY, now: NOW
        }, actor, {}, 'emet_status');
        assert.deepEqual(rightsTags('bot-one'), ['bot-one']);
        assert.equal(rightsTags('bot-one').includes('owner'), false);
        assert.equal(actorIsOwner(actor, 'patron'), false);
      });
    });
  });

  test('a header login stamps subkey on status and on writes, and issues no handle', async () => {
    const db = makeStore();
    const memory = createMemoryStore();
    approvalsDeps.subkeys = memory;
    remote.dbManager.db = db;
    await withEnv(ENV, async () => {
      const one = await issue(memory, 'bot-one');
      const status = await mcp(db, one.key, 'bot-one', 'emet_status', {});
      assert.equal(status.status, 200);
      hides(status, one.key);
      const body = status.rpc.parsed && status.rpc.parsed.data ? status.rpc.parsed.data : status.rpc.parsed;
      assert.equal(status.rpc.isError, false);
      assert.equal(body && body.source_tag, 'bot-one');
      assert.equal(body && body.door, 'key');
      assert.equal(body && body.source_basis, 'subkey');
      assert.equal(body && body.approval_state, 'subkey');
      assert.equal(body && body.session_handle, undefined);
      assert.equal(JSON.stringify(body).includes('emh_'), false);
      const auth = await subkeyBearerAuth({ subkeys: memory }, {
        authorization: `Bearer ${one.key}`, source: 'bot-one', registry: REGISTRY, now: NOW
      });
      const actor = httpToolActor({ authInfo: auth });
      const layers = layerHonouringDb();
      await withStore(db, () => actorStore.run(actor, async () => {
        await preflight({
          db, prefix: 'emet_', ownerId: 'patron', deps: { subkeys: memory }, registry: REGISTRY, now: NOW
        }, actor, {}, 'emet_status');
        const { callerAttribution } = await import('../src/setup.js');
        const attr = callerAttribution();
        assert.equal(attr.source_basis, 'subkey');
        assert.equal(attr.approval_state, 'subkey');
        assert.equal(attr.door, 'key');
        const { readFileSync } = await import('node:fs');
        const ready = readFileSync(new URL('../src/setup.js', import.meta.url), 'utf8');
        const at = ready.indexOf("state: 'ready'");
        assert.match(ready.slice(at, at + 600), /\.\.\.callerAttribution\(\)/);
        assert.equal(actor.subkeySession, undefined);
        assert.equal(actor.subkeyId, one.key_id);
        assert.equal(actorIsOwner(actor, 'patron'), false);
        const { writeDoc, transcriptAppend, saveMemory } = await import('../src/tools.js');
        const saved = await saveMemory(layers, 'Path B note.', 'working', { source: 'bot-two' });
        const meta = layers.row('working', saved.id).metadata;
        assert.equal(meta.source_basis, 'subkey');
        assert.equal(meta.key_id, one.key_id);
        assert.equal(meta.door, 'key');
        await writeDoc('notes/path-b.md', 'Path B wrote this.\n', 'bot-two');
        const doc = db.doc('notes/path-b.md');
        assert.equal(doc.source_basis, 'subkey');
        assert.equal(doc.key_id, one.key_id);
        assert.equal(doc.door, 'key');
        await transcriptAppend({
          session_id: '2026-12-01_path-b',
          user_message: 'hi',
          assistant_message: 'hello',
          exchange_index: 1,
          channel: 'bot-two'
        });
        const ex = db.transcripts()[0].exchanges[0];
        assert.equal(ex.source_basis, 'subkey');
        assert.equal(ex.key_id, one.key_id);
        assert.equal(ex.door, 'key');
        const dumped = JSON.stringify({ doc, ex, meta });
        assert.equal(dumped.includes(one.key), false);
        assert.equal(dumped.includes('emh_'), false);
      }));
      const refused = await mcp(db, one.key, 'bot-one', 'emet_client_approve', { tag: 'bot-two', decision: 'approve' });
      hides(refused, one.key);
      assert.equal(refused.rpc.isError, true);
      assert.equal(refused.text.includes('only the owner'), true);
    });
  });
});

testGroup('refusals', () => {
  test('a mismatched tag, an unknown key, an expired key, and a missing header are refused', async () => {
    const db = makeStore();
    const memory = createMemoryStore();
    approvalsDeps.subkeys = memory;
    remote.dbManager.db = db;
    await withEnv(ENV, async () => {
      const one = await issue(memory, 'bot-one');
      const mismatch = await mcp(db, one.key, 'bot-two', 'emet_status', {});
      assert.equal(mismatch.status, 401);
      hides(mismatch, one.key);
      assert.equal(mismatch.text.includes('not the tag on this key'), true);
      const bogus = unknownKey();
      const unknown = await mcp(db, bogus, 'bot-one', 'emet_status', {});
      assert.equal(unknown.status, 401);
      hides(unknown, bogus);
      assert.equal(unknown.text.includes('does not match an active key'), true);
      await memory.mutate((data) => {
        data.keys[one.key_id].expires_at = '2000-01-01T00:00:00.000Z';
        return true;
      });
      const expired = await mcp(db, one.key, 'bot-one', 'emet_status', {});
      assert.equal(expired.status, 401);
      hides(expired, one.key);
      assert.equal(expired.text.includes('expired'), true);
      const fresh = await issue(memory, 'bot-two');
      const missing = await mcp(db, fresh.key, null, 'emet_status', {});
      assert.equal(missing.status, 401);
      hides(missing, fresh.key);
      assert.equal(missing.text.includes('X-EMET-Source'), true);
      const malformed = 'emk_not-a-key';
      const badShape = await mcp(db, malformed, 'bot-one', 'emet_status', {});
      assert.equal(badShape.status, 401);
      hides(badShape, malformed);
      assert.equal(badShape.text.includes('does not match an active key'), false);
      const live = await issue(memory, 'bot-one');
      await revokeSubkey({ subkeys: memory }, owner, 'patron', { key_id: live.key_id, reason: 'test' }, NOW);
      const revoked = await mcp(db, live.key, 'bot-one', 'emet_status', {});
      assert.equal(revoked.status, 401);
      hides(revoked, live.key);
      assert.equal(revoked.text.includes('revoked'), true);
      const registered = await issue(memory, 'bot-two');
      process.env.EMET_SOURCE_TAGS = 'hub,bot-one';
      const unregistered = await mcp(db, registered.key, 'bot-two', 'emet_status', {});
      process.env.EMET_SOURCE_TAGS = ENV.EMET_SOURCE_TAGS;
      assert.equal(unregistered.status, 401);
      hides(unregistered, registered.key);
      assert.equal(unregistered.text.includes('not registered'), true);
    });
  });
});

testGroup('the capture sees every sink', () => {
  test('a planted key at console, the logger, stdout, or stderr is in the capture', async () => {
    const marker = `emk_${'d'.repeat(32)}_${'e'.repeat(43)}`;
    const header = `Bearer ${marker}`;
    const captured = await captureLogs(async () => {
      console.log(marker);
      console.info(header);
      console.warn(marker);
      console.error(header);
      console.debug(marker);
      process.stdout.write(marker);
      process.stderr.write(header);
      const logger = new StructuredLogger({ minLevel: 'debug', jsonOutput: true, auditEnabled: false });
      logger.debug(marker);
      logger.info(header);
      logger.warn(marker);
      logger.error(header);
      logger.audit('TOOL_CALL', { note: marker });
    });
    assert.equal(captured.text.includes(marker), true);
    assert.equal(captured.text.includes(header), true);
  });
});

testGroup('reserved tags', () => {
  test('a sub-key is not issued for the owner tag or the console tag', async () => {
    const memory = createMemoryStore();
    const registry = ['hub', 'owner', 'emet-console'];
    await withEnv({ ...ENV, EMET_SOURCE_TAGS: registry.join(',') }, async () => {
      for (const tag of ['owner', 'emet-console']) {
        await assert.rejects(
          () => requestSubkey({ subkeys: memory }, owner, { tag }, registry, NOW),
          /reserved/
        );
      }
      const snap = await memory.snapshot();
      assert.equal(Object.keys(snap.keys).length, 0);
    });
  });

  test('a header login for a stored owner key or console key is refused', async () => {
    const db = makeStore();
    const memory = createMemoryStore();
    approvalsDeps.subkeys = memory;
    remote.dbManager.db = db;
    await withEnv({ ...ENV, EMET_SOURCE_TAGS: 'hub,owner,emet-console' }, async () => {
      for (const tag of ['owner', 'emet-console']) {
        const planted = await plantKey(memory, tag);
        const res = await mcp(db, planted.key, tag, 'emet_status', {});
        assert.equal(res.status, 401);
        hides(res, planted.key);
        assert.equal(res.text.includes('reserved'), true);
        assert.equal(res.text.includes('"door":"owner"'), false);
      }
    });
  });

  test('a planted reserved key cannot open a session as a tool argument', async () => {
    const db = makeStore();
    const memory = createMemoryStore();
    approvalsDeps.subkeys = memory;
    await withEnv({ ...ENV, EMET_SOURCE_TAGS: 'hub,owner,emet-console' }, async () => {
      for (const tag of ['owner', 'emet-console']) {
        const planted = await plantKey(memory, tag);
        const actor = {
          ...owner, sourceTag: 'hub', sourceBasis: 'login', door: 'owner', scopes: ['emet']
        };
        await assert.rejects(
          () => preflight({
            db, prefix: 'emet_', ownerId: 'patron', deps: { subkeys: memory },
            registry: ['hub', 'owner', 'emet-console'], now: NOW
          }, actor, { slug: 'reserved-open', subkey: planted.key }, 'emet_session_open'),
          (err) => {
            assert.equal(err.attributionRefusal, true);
            assert.match(err.message, /reserved/);
            assert.equal(err.message.includes(planted.key), false);
            assert.equal(err.message.includes('Nothing was opened'), true);
            return true;
          }
        );
        assert.equal(actor.subkeySession, undefined);
        const snap = await memory.snapshot();
        assert.equal((snap.sessions || []).length, 0);
        assert.equal(JSON.stringify(snap).includes(planted.key), false);
      }
    });
  });
});

test('release the listener', () => { server.close(); });
await summary('sub-key bearer');
