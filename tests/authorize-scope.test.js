/**
 * Advertised scopes are emet.read and emet.write.
 * A client that also sends emet.console gets a non-console grant.
 * A console consent is emet.console alone. Console plus an invite is refused.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, testGroup, summary } from './harness.js';

process.env.EMET_HTTP_LISTEN = '0';
process.env.EMET_OAUTH_PASSPHRASE = 'owner-secret-value';
process.env.EMET_REQUEST_LOG = '0';
process.env.EMET_MEMBER_ACCESS = '1';
process.env.EMET_INVITES = '1';
process.env.EMET_SUBKEYS = '1';
process.env.EMET_SUBKEY_PEPPER = 'pepper-pepper-pepper-pepper-pepper-32b';
process.env.EMET_SOURCE_TAGS = 'hub,bot-one';
process.env.LOG_LEVEL = 'error';
delete process.env.EMET_ADMIN_PEPPER;
delete process.env.MONGODB_URI;

const SECRET = 'owner-secret-value';
const ADMIN = 'admin-password-value';
const REDIRECT = 'https://example.com/cb';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL = 'emet.read emet.write emet.console';

const { makeStore, withStore, withEnv } = await import('./memstore.js');
const { MongoOAuthProvider } = await import('../src/oauth-provider.js');
const { createAdminPassword } = await import('../src/admin-password.js');
const { createMemberAccess } = await import('../src/invites.js');
const { ADVERTISED_SCOPES, authorizeScopeRows, grantMixesConsole, AUTHORIZE_SCOPE_MERMAID } = await import('../src/authorize-scope-statechart.js');
const remote = await import('../src/http-remote.js');

const server = await new Promise((resolve) => {
  const listening = remote.app.listen(0, '127.0.0.1', () => resolve(listening));
});
const base = `http://127.0.0.1:${server.address().port}`;

function pkce() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

async function client(db, id) {
  remote.dbManager.db = db;
  await db.collection('emet_oauth_clients').insertOne({
    client_id: id, client_name: 'Host', redirect_uris: [REDIRECT]
  });
}

async function post(db, fields) {
  remote.dbManager.db = db;
  const body = {
    client_id: fields.client_id,
    redirect_uri: REDIRECT,
    code_challenge: fields.code_challenge || 'challenge'
  };
  for (const key of ['scopes', 'passphrase', 'password', 'subkey', 'source', 'invite_code', 'code_challenge_method']) {
    if (fields[key] !== undefined) body[key] = fields[key];
  }
  return withStore(db, async () => {
    const res = await fetch(`${base}/oauth/approve`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString()
    });
    return { status: res.status, text: await res.text(), location: res.headers.get('location') };
  });
}

async function issuedScope(db, clientId, location) {
  const code = new URL(location).searchParams.get('code');
  const provider = new MongoOAuthProvider(() => db, { passphrase: SECRET });
  const issued = await provider.exchangeAuthorizationCode({ client_id: clientId }, code, null, REDIRECT, null);
  return issued.scope || '';
}

function mixes(scope) {
  const list = String(scope).split(' ').filter(Boolean);
  return list.includes('emet.console') && list.some((s) => s === 'emet.read' || s === 'emet.write');
}

console.log('\n=== authorize scopes ===');

testGroup('the decision table', () => {
  test('advertised scopes omit emet.console, and no grant mixes it with read or write', () => {
    assert.deepEqual([...ADVERTISED_SCOPES], ['emet.read', 'emet.write']);
    const rows = authorizeScopeRows();
    assert.equal(rows.length, 15);
    const genericKey = rows.find((row) => row.request === 'generic' && row.door === 'key');
    assert.equal(genericKey.outcome, 'generic_key');
    assert.deepEqual(genericKey.scopes, ['emet.read', 'emet.write']);
    assert.equal(genericKey.console, false);
    const consoleOwner = rows.find((row) => row.request === 'console_only' && row.door === 'owner');
    assert.equal(consoleOwner.outcome, 'console_owner');
    assert.deepEqual(consoleOwner.scopes, ['emet.console']);
    const consoleInvite = rows.find((row) => row.request === 'console_only' && row.door === 'invite');
    assert.equal(consoleInvite.outcome, 'reject');
    assert.equal(consoleInvite.reason, 'console_invite');
    assert.deepEqual(consoleInvite.scopes, []);
    const genericInvite = rows.find((row) => row.request === 'generic' && row.door === 'invite');
    assert.equal(genericInvite.outcome, 'generic_invite');
    assert.equal(genericInvite.console, false);
    for (const row of rows) {
      assert.equal(grantMixesConsole(row.scopes), false, row.outcome);
      if (row.outcome !== 'reject') assert.equal(row.scopes.includes('emet.console') && row.scopes.length > 1, false);
    }
    const doc = fs.readFileSync(path.join(ROOT, 'docs', 'authorize-scope-statechart.md'), 'utf8');
    const fenced = /```mermaid\n([\s\S]*?)\n```/.exec(doc);
    assert.equal(fenced[1], AUTHORIZE_SCOPE_MERMAID);
  });
});

testGroup('metadata and the consent page', () => {
  test('scopes_supported is the advertised pair, and a mixed request is not the console page', async () => {
    const as = await fetch(`${base}/.well-known/oauth-authorization-server`);
    const meta = await as.json();
    assert.deepEqual(meta.scopes_supported, ['emet.read', 'emet.write']);
    const prm = await fetch(`${base}/.well-known/oauth-protected-resource/mcp`);
    const resource = await prm.json();
    assert.equal(resource.scopes_supported.includes('emet.console'), false);
    const db = makeStore();
    await client(db, 'page-client');
    const provider = new MongoOAuthProvider(() => db, { passphrase: SECRET });
    let owner = '';
    await provider.authorize(
      { client_id: 'page-client', client_name: 'Host' },
      { redirectUri: REDIRECT, codeChallenge: 'challenge', scopes: ['emet.read', 'emet.write', 'emet.console'] },
      { setHeader() {}, end(html) { owner = html; }, req: { query: {}, originalUrl: '/authorize?client_id=page-client' } }
    );
    assert.equal(owner.includes('name="passphrase"'), true);
    assert.equal(owner.includes('name="password"'), false);
    assert.equal(owner.includes('emet.console'), false);
    let key = '';
    await provider.authorize(
      { client_id: 'page-client', client_name: 'Host' },
      { redirectUri: REDIRECT, codeChallenge: 'challenge', scopes: ['emet.read', 'emet.write', 'emet.console'] },
      { setHeader() {}, end(html) { key = html; }, req: { query: { door: 'key' }, originalUrl: '/authorize?client_id=page-client&door=key' } }
    );
    assert.equal(key.includes('name="subkey"'), true);
    assert.equal(key.includes('Remember this phone'), false);
    let consolePage = '';
    await createAdminPassword(db, ADMIN, ADMIN);
    await provider.authorize(
      { client_id: 'page-client', client_name: 'Host' },
      { redirectUri: REDIRECT, codeChallenge: 'challenge', scopes: ['emet.console'] },
      { setHeader() {}, end(html) { consolePage = html; }, req: { query: {}, originalUrl: '/authorize?client_id=page-client&scope=emet.console' } }
    );
    assert.equal(consolePage.includes('name="password"'), true);
    assert.equal(consolePage.includes('emet.console'), true);
    const chart = await fetch(`${base}/statechart`);
    const html = await chart.text();
    assert.equal(html.includes('Authorize scopes'), true);
    assert.equal(html.includes('ConsoleOnly'), true);
  });
});

testGroup('grants', () => {
  test('a generic key door binds the sub-key tag and does not grant the console', async () => {
    const db = makeStore();
    const { createMemoryStore } = await import('../src/subkey-store.js');
    const { approvalsDeps } = await import('../src/tools.js');
    const { requestSubkey, decideSubkeyIfPending, claimSubkey } = await import('../src/subkeys.js');
    const memory = createMemoryStore();
    approvalsDeps.subkeys = memory;
    const owner = {
      personId: 'patron', ownerId: 'patron', clientId: 'owner-host', transport: 'http',
      authenticated: true, sourceTag: 'hub', sourceBasis: 'login', door: 'owner', scopes: ['emet']
    };
    const approver = { ...owner, clientId: 'owner-page' };
    const now = new Date('2026-12-01T12:00:00.000Z');
    const registry = ['hub', 'bot-one'];
    await withEnv({
      EMET_SUBKEYS: '1',
      EMET_SUBKEY_PEPPER: 'pepper-pepper-pepper-pepper-pepper-32b',
      EMET_SOURCE_TAGS: 'hub,bot-one'
    }, async () => {
      const req = await requestSubkey({ subkeys: memory }, owner, { tag: 'bot-one' }, registry, now);
      await decideSubkeyIfPending({ subkeys: memory }, approver, 'patron', { tag: 'bot-one', decision: 'approve' }, now);
      const claimed = await claimSubkey({ subkeys: memory }, owner, { key_id: req.key_id, nonce: req.nonce }, now);
      await client(db, 'generic-key');
      const posted = await post(db, {
        client_id: 'generic-key', scopes: ALL, subkey: claimed.subkey, source: 'bot-one'
      });
      assert.equal(posted.status, 302);
      assert.equal(posted.text.includes(claimed.subkey), false);
      const row = (await db.collection('emet_oauth_codes').find({}).toArray())[0];
      assert.equal(row.source_tag, 'bot-one');
      assert.equal(row.issued_via, 'key');
      assert.equal(row.console, undefined);
      assert.deepEqual(row.scopes, ['emet.read', 'emet.write']);
      const scope = await issuedScope(db, 'generic-key', posted.location);
      assert.equal(scope, 'emet.read emet.write');
      assert.equal(mixes(scope), false);
    });
  });

  test('console-only still grants emet.console, and console plus an invite is refused', async () => {
    const db = makeStore();
    await client(db, 'console-only');
    await withStore(db, () => createAdminPassword(db, ADMIN, ADMIN));
    const right = await post(db, { client_id: 'console-only', scopes: 'emet.console', password: ADMIN });
    assert.equal(right.status, 302);
    const scope = await issuedScope(db, 'console-only', right.location);
    assert.equal(scope, 'emet.console');
    assert.equal(mixes(scope), false);
    const pair = pkce();
    const invite = await withStore(db, () => createMemberAccess(db, {
      created_by: 'patron', display_name: 'Ada', source_tag: 'bot-one'
    }));
    const refused = await post(db, {
      client_id: 'console-only',
      scopes: 'emet.console',
      invite_code: invite.code,
      code_challenge: pair.challenge,
      code_challenge_method: 'S256'
    });
    assert.equal(refused.status, 400);
    assert.equal(refused.text.includes('The console asks only for emet.console'), true);
    assert.equal(refused.text.includes(invite.code), false);
    const { inviteDigest } = await import('../src/invites.js');
    const stored = await db.collection('invites').findOne({ digest: inviteDigest(invite.code) });
    assert.equal(stored.used_at, null);
  });

  test('a member who requests every advertised scope plus emet.console still gets the member grant', async () => {
    const db = makeStore();
    await client(db, 'member-generic');
    const pair = pkce();
    const invite = await withStore(db, () => createMemberAccess(db, {
      created_by: 'patron', display_name: 'Ada', source_tag: 'bot-one'
    }));
    const posted = await post(db, {
      client_id: 'member-generic',
      scopes: ALL,
      invite_code: invite.code,
      code_challenge: pair.challenge,
      code_challenge_method: 'S256'
    });
    assert.equal(posted.status, 302);
    const row = (await db.collection('emet_oauth_codes').find({ client_id: 'member-generic' }).toArray())[0];
    assert.equal(row.issued_via, 'member');
    assert.equal(row.source_tag, 'bot-one');
    assert.deepEqual(row.scopes, ['emet.read', 'emet.write']);
    const scope = await issuedScope(db, 'member-generic', posted.location);
    assert.equal(mixes(scope), false);
    assert.equal(scope.includes('emet.console'), false);
  });

  test('the owner passphrase with every advertised scope plus emet.console is not a console grant', async () => {
    const db = makeStore();
    await client(db, 'owner-generic');
    const posted = await post(db, { client_id: 'owner-generic', scopes: ALL, passphrase: SECRET });
    assert.equal(posted.status, 302);
    const row = (await db.collection('emet_oauth_codes').find({ client_id: 'owner-generic' }).toArray())[0];
    assert.equal(row.issued_via, 'owner');
    assert.equal(row.console, undefined);
    assert.deepEqual(row.scopes, ['emet.read', 'emet.write']);
    const scope = await issuedScope(db, 'owner-generic', posted.location);
    assert.equal(mixes(scope), false);
  });
});

test('release the listener', () => { server.close(); });
await summary('authorize scopes');
