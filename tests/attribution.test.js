/**
 * Attribution per session v2 (2026-10-12). Regression for BOUND (bound-host)
 * and Intake (intake-bot) stamped hub-bot on the shared Grok
 * client bound-login-client, for Tester's review findings A1-A4 of PR 32,
 * and for the owner's new-client requirements (COS flag, owner fallback, solo
 * auto-approve, ties across restarts, real tag at startup).
 */
import assert from 'node:assert/strict';
import { test, testGroup, summary } from './harness.js';

console.log('\n=== attribution v2 ===');
const CLIENT = 'bound-login-client';

function fakeDb({ tokens = [], transcripts = [], documents = [], layer = [] } = {}) {
  const data = { oauth_tokens: tokens, transcripts, documents };
  const matchV = (val, cond) => cond instanceof RegExp ? typeof val === 'string' && cond.test(val) : val === cond;
  const get = (row, k) => k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), row);
  const mk = (rows) => ({
    find(q) {
      const out = rows.filter((r) => Object.entries(q).every(([k, v]) => matchV(get(r, k), v)));
      return { limit() { return { toArray: async () => out }; }, toArray: async () => out };
    }
  });
  return {
    layerCol: mk(layer),
    collection(name) { const key = name.replace(/^emet_/, ''); return mk(data[key] || []); }
  };
}
function memDeps(initial = null) {
  const store = { content: initial, version: initial === null ? null : 1, writes: 0, beforeWrite: null };
  return {
    store,
    readDoc: async () => { if (store.content === null) throw new Error('Document not found: emet/CLIENT_APPROVALS.md'); return { content: store.content, version: store.version }; },
    writeDoc: async (_id, c, expected) => {
      if (store.beforeWrite) { const f = store.beforeWrite; store.beforeWrite = null; await f(); }
      if ((expected ?? null) !== (store.version ?? null)) { const e = new Error('conflict'); e.versionConflict = true; throw e; }
      store.content = c; store.version = (store.version || 0) + 1; store.writes++;
      return { version: store.version };
    }
  };
}
// The owner acting as the owner: the owner's own host login (not a bot tag).
const ownerHost = (extra = {}) => ({ personId: 'patron', ownerId: 'patron', clientId: 'claude-host', transport: 'http', authenticated: true, sourceTag: 'cowork-cloud', sourceBasis: 'login', scopes: [], ...extra });
const actorFor = (extra = {}) => ({ personId: 'patron', ownerId: 'patron', clientId: CLIENT, transport: 'http', authenticated: true, sourceTag: 'hub-bot', scopes: [], ...extra });
async function fresh() { const a = await import('../src/attribution.js'); a._resetForTests(); return a; }
const ctx = (over = {}) => ({ db: fakeDb(), prefix: 'emet_', ownerId: 'patron', deps: memDeps(), registry: ['hub-bot', 'intake-bot', 'bound-host', 'cowork-cloud'], ...over });

testGroup('stamp', () => {
  test('Intake declared on the hub login is stamped intake-bot, login kept', async () => {
    const att = await fresh();
    const { resolvedSourceTag } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const a = actorFor();
    await att.preflight(ctx(), a, { source: 'intake-bot', session_id: '2026-10-12_weekly-corpus-intake_verbatim_part1' }, 'save_to_layer');
    assert.deepStrictEqual(actorStore.run(a, () => resolvedSourceTag('intake-bot')), { tag: 'intake-bot', from: 'declared', login: 'hub-bot' });
  });
  test('without preflight a caller tag is still ignored', async () => {
    await fresh();
    const { resolvedSourceTag } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    assert.strictEqual(actorStore.run(actorFor(), () => resolvedSourceTag('intake-bot')).tag, 'hub-bot');
  });
  test('stdio is unchanged', async () => {
    const { resolvedSourceTag } = await import('../src/tools.js');
    assert.deepStrictEqual(resolvedSourceTag('bound-host'), { tag: 'bound-host', from: 'caller' });
  });
});

testGroup('A1 session tie on every write', () => {
  test('a login-tag write into a session owned by another tag is refused', async () => {
    const att = await fresh();
    const c = ctx();
    await att.preflight(c, actorFor(), { source: 'intake-bot', session_id: 's1_verbatim_part1' }, 'emet_transcript_append');
    await assert.rejects(() => att.preflight(c, actorFor(), { session_id: 's1_verbatim_part1' }, 'save_to_layer'), /belongs to "intake-bot"/);
    await assert.rejects(() => att.preflight(c, actorFor(), { source: 'hub-bot', session_id: 's1_verbatim_part2' }, 'write_doc'), /belongs to "intake-bot"/);
  });
  test('reads are not tied', async () => {
    const att = await fresh();
    const c = ctx();
    await att.preflight(c, actorFor(), { source: 'intake-bot', session_id: 's2' }, 'save_to_layer');
    await att.preflight(c, actorFor(), { session_id: 's2' }, 'query_transcripts');
  });
});

testGroup('A2 owner tokens', () => {
  test("the owner's tokens with subject patron, owner or none do not lock the owner out", async () => {
    const att = await fresh();
    const db = fakeDb({ tokens: [{ source_tag: 'intake-bot', subject: 'patron' }, { source_tag: 'intake-bot', subject: 'owner' }, { source_tag: 'intake-bot' }] });
    const a = actorFor();
    await att.preflight(ctx({ db }), a, { source: 'intake-bot' }, 'save_to_layer');
    assert.strictEqual(a.declaredTag, 'intake-bot');
  });
  test("a member may not claim the owner's tag; the owner may not claim a member's", async () => {
    const att = await fresh();
    const db = fakeDb({ tokens: [{ source_tag: 'intake-bot', subject: 'patron' }, { source_tag: 'ana-bot', subject: 'ana' }] });
    await assert.rejects(() => att.preflight(ctx({ db }), actorFor({ personId: 'ana', sourceTag: 'ana-bot' }), { source: 'intake-bot' }, 'save_to_layer'), /another person's login/);
    await assert.rejects(() => att.preflight(ctx({ db }), actorFor(), { source: 'ana-bot' }, 'save_to_layer'), /another person's login/);
  });
});

testGroup('A2 owner status needs the owner acting as the owner', () => {
  test('a bot on the owner login, or a declared tag on it, is not the owner', async () => {
    const att = await fresh();
    process.env.EMET_RECORD_DOCS = 'bots/hub-bot/HANDOFF.md,bots/intake-bot/HANDOFF.md';
    const mb = actorFor(); mb.sourceBasis = 'login';
    assert.strictEqual(att.actorIsOwner(mb, 'patron'), false);
    const decl = ownerHost(); decl.declaredTag = 'intake-bot'; decl.sourceBasis = 'declared';
    assert.strictEqual(att.actorIsOwner(decl, 'patron'), false);
    assert.strictEqual(att.actorIsOwner(ownerHost(), 'patron'), true);
    assert.strictEqual(att.actorIsOwner(ownerHost({ personId: 'ana' }), 'patron'), false);
    delete process.env.EMET_RECORD_DOCS;
  });
});

testGroup('A3 no rights beyond the login tag', () => {
  test('a intake-bound login declaring bound-host cannot write HANDOFF.md, STATE.md or another bot dir', async () => {
    const att = await fresh();
    const { refuseBotMainRecord, refuseBotRetireRename } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    process.env.EMET_RECORD_DOCS = 'bots/intake-bot/HANDOFF.md,bots/tester-bot/HANDOFF.md';
    process.env.EMET_SOURCE_TAGS = 'hub-bot,intake-bot,bound-host';
    const a = actorFor({ sourceTag: 'intake-bot' });
    await att.preflight(ctx(), a, { source: 'bound-host' }, 'write_doc');
    actorStore.run(a, () => {
      assert.throws(() => refuseBotMainRecord('HANDOFF.md', 'bound-host', 'write_doc'), /bot tag/);
      assert.throws(() => refuseBotMainRecord('STATE.md', 'bound-host', 'patch_doc'), /bot tag/);
      assert.throws(() => refuseBotMainRecord('bots/tester-bot/HANDOFF.md', 'bound-host', 'write_doc'), /outside/);
      assert.throws(() => refuseBotRetireRename('bound-host', 'retire_doc'), /not a bot tool/);
    });
    delete process.env.EMET_RECORD_DOCS; delete process.env.EMET_SOURCE_TAGS;
  });
  test('with no registry a declared tag may not write another bot folder, nor its own until approved', async () => {
    const att = await fresh();
    const { refuseBotMainRecord } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const a = actorFor({ sourceTag: null, clientId: 'cx' });
    a.declaredTag = 'newbot'; a.sourceBasis = 'declared'; a.effectiveTag = 'newbot';
    actorStore.run(a, () => {
      assert.throws(() => refuseBotMainRecord('bots/intake-bot/HANDOFF.md', 'newbot', 'write_doc'), /declared tag/);
      assert.throws(() => refuseBotMainRecord('bots/newbot/HANDOFF.md', 'newbot', 'write_doc'), /not yet approved/);
    });
    const auto = actorFor({ sourceTag: null, clientId: 'Zz-9' });
    auto.declaredTag = 'auto-zz9'; auto.sourceBasis = 'auto'; auto.effectiveTag = 'auto-zz9';
    actorStore.run(auto, () => assert.throws(() => refuseBotMainRecord('bots/auto-zz9/notes.md', 'auto-zz9', 'write_doc'), /not yet approved/));
  });
  test('the approvals record is server-only: write_doc, patch_doc, retire_doc, rename_doc refused', async () => {
    await fresh();
    const { refuseBotMainRecord } = await import('../src/tools.js');
    for (const tool of ['write_doc', 'patch_doc', 'retire_doc', 'rename_doc', 'restore_doc']) {
      assert.throws(() => refuseBotMainRecord('emet/CLIENT_APPROVALS.md', 'cowork-cloud', tool), /kept by the server/);
    }
    assert.throws(() => refuseBotMainRecord('emet/client_approvals.md', 'cowork-cloud', 'write_doc'), /kept by the server|variant/);
    refuseBotMainRecord('emet/CLIENT_APPROVALS.md', 'emet-server', 'write_doc', { serverProvision: true, approvalsRecord: true });
  });
  test('a host login declaring a registered host tag keeps host rights', async () => {
    const att = await fresh();
    const { refuseBotMainRecord } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    process.env.EMET_SOURCE_TAGS = 'hub-bot,cowork-cloud';
    const a = actorFor();
    await att.preflight(ctx(), a, { source: 'cowork-cloud' }, 'write_doc');
    actorStore.run(a, () => refuseBotMainRecord('HANDOFF.md', 'cowork-cloud', 'write_doc'));
    delete process.env.EMET_SOURCE_TAGS;
  });
});

testGroup('A4 / (b) ties survive a restart', () => {
  test('after a restart the tie is rebuilt from stored transcript rows', async () => {
    const att = await fresh();
    const db = fakeDb({ transcripts: [{ session_id: 's3_verbatim_part1', channel: 'intake-bot' }] });
    await assert.rejects(() => att.preflight(ctx({ db }), actorFor(), { source: 'cowork-cloud', session_id: 's3_verbatim_part1' }, 'save_to_layer'), /belongs to "intake-bot"/);
  });
  test('rebuilt from documents and layer rows too; the owning tag may continue', async () => {
    const att = await fresh();
    const db = fakeDb({ documents: [{ session_id: 's4_verbatim_part1', updated_by: 'intake-bot' }], layer: [{ metadata: { source: 'intake-bot', derived_from: { session_id: 's4' } } }] });
    const c = ctx({ db, layerCollections: [db.layerCol] });
    await assert.rejects(() => att.preflight(c, actorFor(), { session_id: 's4_verbatim_part1' }, 'patch_doc'), /belongs to "intake-bot"/);
    await att.preflight(c, actorFor(), { source: 'intake-bot', session_id: 's4_verbatim_part1' }, 'patch_doc');
  });
  test('a store read error fails closed', async () => {
    const att = await fresh();
    const db = { collection() { return { find() { return { limit() { return { toArray: async () => { throw new Error('db down'); } }; } }; } }; } };
    await assert.rejects(() => att.preflight(ctx({ db, deps: null }), actorFor(), { session_id: 's9_verbatim_part1' }, 'save_to_layer'), /fail closed/);
  });
  test('emet_session_open claims the session it opens', async () => {
    const att = await fresh();
    const c = ctx({ now: new Date('2026-10-12T12:00:00Z') });
    await att.preflight(c, actorFor(), { source: 'intake-bot', slug: 'weekly-corpus-intake' }, 'emet_session_open');
    assert.strictEqual(att.SESSION_BINDINGS.get('2026-10-12_weekly-corpus-intake').agent_tag, 'intake-bot');
    await assert.rejects(() => att.preflight(c, actorFor(), { session_id: '2026-10-12_weekly-corpus-intake_verbatim_part1' }, 'emet_transcript_append'), /belongs to "intake-bot"/);
  });
  test('the in-memory cache is bounded at BINDING_MAX', async () => {
    const att = await fresh();
    for (let i = 0; i < att.BINDING_MAX + 25; i++) att.bindSession(`b${i}`, 'x');
    assert.strictEqual(att.SESSION_BINDINGS.size, att.BINDING_MAX);
    assert.ok(!att.SESSION_BINDINGS.has('b0'));
    assert.ok(att.SESSION_BINDINGS.has(`b${att.BINDING_MAX + 24}`));
  });
});

testGroup('(a) new clients: COS configured', () => {
  test('a new tag is flagged to the COS, read-limited, and the COS (on its own login) approves it', async () => {
    const att = await fresh();
    process.env.EMET_COS_TAG = 'hub-bot';
    const c = ctx();
    const newcomer = () => actorFor({ clientId: 'claude-xyz', sourceTag: null });
    await assert.rejects(() => att.preflight(c, newcomer(), { source: 'claude-desktop', layer: 'semantic', content: 'hello' }, 'save_to_layer'), /read-limited until the chief of staff \(hub-bot\)/);
    await att.preflight(c, newcomer(), { source: 'claude-desktop' }, 'recall');
    const data = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(data.pending['claude-desktop'].client_id, 'claude-xyz');
    assert.match(data.pending['claude-desktop'].what, /save_to_layer · layer semantic · "hello"/);
    assert.strictEqual(data.pending['claude-desktop'].routed_to, 'hub-bot');
    const cos = actorFor(); cos.sourceBasis = 'login'; cos.effectiveTag = 'hub-bot';
    assert.strictEqual(att.approvalsView(att.cachedApprovals(), cos).pending[0].tag, 'claude-desktop');
    assert.strictEqual(att.approvalsView(att.cachedApprovals(), ownerHost()).pending_count, 1);
    const member = actorFor({ personId: 'ana', sourceTag: 'ana-bot' }); member.sourceBasis = 'login';
    assert.strictEqual(att.approvalsView(att.cachedApprovals(), member), null);
    await assert.rejects(
      () => att.clientApprove(c.deps, cos, 'patron', { tag: 'claude-desktop', decision: 'approve' }),
      /cannot grant a writer|the owner decides/
    );
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'claude-desktop', decision: 'approve' });
    await att.preflight(c, newcomer(), { source: 'claude-desktop', layer: 'semantic', content: 'hello' }, 'save_to_layer');
    delete process.env.EMET_COS_TAG;
  });
  test('a declared copy of the COS tag on another login is not the COS', async () => {
    const att = await fresh();
    process.env.EMET_COS_TAG = 'hub-bot';
    const fake = actorFor({ sourceTag: 'intake-bot' }); fake.declaredTag = 'hub-bot'; fake.sourceBasis = 'declared'; fake.effectiveTag = 'hub-bot';
    assert.strictEqual(att.actorIsCos(fake), false);
    await assert.rejects(() => att.clientApprove(memDeps(), fake, 'patron', { tag: 'x', decision: 'approve' }), /only the owner or the chief of staff/);
    delete process.env.EMET_COS_TAG;
  });
});

testGroup('(a) approvals: no self-approval, idempotent, compare-and-set, fail closed', () => {
  test('a client may not approve itself; a bot on the owner login may not approve', async () => {
    const att = await fresh();
    process.env.EMET_RECORD_DOCS = 'bots/hub-bot/HANDOFF.md';
    const self = ownerHost({ sourceTag: 'chatgpt' }); self.effectiveTag = 'chatgpt';
    await assert.rejects(() => att.clientApprove(memDeps(), self, 'patron', { tag: 'chatgpt', decision: 'approve' }), /its own approval/);
    const mb = actorFor(); mb.sourceBasis = 'login'; mb.effectiveTag = 'hub-bot';
    await assert.rejects(() => att.clientApprove(memDeps(), mb, 'patron', { tag: 'chatgpt', decision: 'approve' }), /only the owner/);
    delete process.env.EMET_RECORD_DOCS;
  });
  test('emet_client_approve and emet_session_open are write tools', async () => {
    const att = await fresh();
    assert.ok(att.WRITE_TOOLS.has('emet_client_approve'));
    assert.ok(att.WRITE_TOOLS.has('emet_session_open'));
  });
  test('Tester r3: a pending newbot on the owner login that omits source cannot approve itself', async () => {
    const att = await fresh();
    const c = ctx();
    // newbot connects on the owner's shared host login, declares itself, gets queued.
    await assert.rejects(() => att.preflight(c, ownerHost({ sourceBasis: undefined, grantId: 'g-host' }), { source: 'newbot', content: 'x' }, 'write_doc'));
    assert.ok(att.parseApprovals(c.deps.store.content).pending.newbot, 'newbot is pending');
    // Same connection, no source: it now looks exactly like the owner.
    const a = ownerHost({ sourceBasis: undefined, grantId: 'g-host' });
    await att.preflight(c, a, { tag: 'newbot', decision: 'approve' }, 'emet_client_approve');
    await assert.rejects(() => att.clientApprove(c.deps, a, 'patron', { tag: 'newbot', decision: 'approve' }), /queued the request/);
    // Same grant on a different client id is refused too.
    await assert.rejects(() => att.clientApprove(c.deps, ownerHost({ clientId: 'other', grantId: 'g-host' }), 'patron', { tag: 'newbot', decision: 'approve' }), /queued the request/);
    assert.ok(att.parseApprovals(c.deps.store.content).pending.newbot, 'still pending');
    assert.ok(!att.parseApprovals(c.deps.store.content).approved.newbot);
    // The owner on another connection can decide it.
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'newbot', decision: 'approve' });
    assert.ok(att.parseApprovals(c.deps.store.content).approved.newbot);
  });
  test('approving twice writes once and keeps the first at and request', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt' }), { source: 'chatgpt', content: 'x' }, 'write_doc'));
    const first = await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'chatgpt', decision: 'approve' }, [], new Date('2026-10-12T12:00:00Z'));
    const writes = c.deps.store.writes;
    const again = await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'chatgpt', decision: 'approve' }, [], new Date('2026-10-12T13:00:00Z'));
    assert.strictEqual(c.deps.store.writes, writes);
    assert.strictEqual(again.unchanged, true);
    assert.strictEqual(again.at, first.at);
    const d = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(d.approved.chatgpt.request.client_id, 'gpt');
  });
  test('a concurrent writer is detected by version and the change is retried, not lost', async () => {
    const att = await fresh();
    const deps = memDeps();
    const c = ctx({ deps });
    // Another server writes the record between our read and our write.
    deps.store.beforeWrite = async () => {
      deps.store.content = att.renderApprovals({ approved: {}, pending: { other: { first_seen: 'x' } }, denied: {} });
      deps.store.version = 7;
    };
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt' }), { source: 'chatgpt' }, 'save_to_layer'), /read-limited/);
    const d = att.parseApprovals(deps.store.content);
    assert.ok(d.pending.other && d.pending.chatgpt);
    assert.strictEqual(deps.store.version, 8);
  });
  test('two first writes at once queue one request, not two overwrites', async () => {
    const att = await fresh();
    const c = ctx();
    const mk = (tag, cid) => att.preflight(c, actorFor({ sourceTag: null, clientId: cid }), { source: tag }, 'save_to_layer').catch(() => null);
    await Promise.all([mk('a1', 'c1'), mk('a2', 'c2'), mk('a1', 'c1')]);
    const d = att.parseApprovals(c.deps.store.content);
    assert.deepStrictEqual(Object.keys(d.pending).sort(), ['a1', 'a2']);
  });
  test('an unparseable record fails closed', async () => {
    const att = await fresh();
    const c = ctx({ deps: memDeps('# CLIENT APPROVALS\n\nnot json') });
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt' }), { source: 'chatgpt' }, 'save_to_layer'), /does not parse/);
    await assert.rejects(() => att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'chatgpt', decision: 'approve' }), /does not parse/);
  });
});

testGroup('(a) new clients: no COS (single-instance users)', () => {
  test('a first, solo client on a truly fresh store is auto-approved as the primary', async () => {
    const att = await fresh();
    const c = ctx({ registry: [], db: fakeDb({ tokens: [{ client_id: 'claude-only', subject: 'patron' }] }) });
    const solo = ownerHost({ sourceTag: null, clientId: 'claude-only', sourceBasis: undefined });
    await att.preflight(c, solo, { source: 'claude', layer: 'semantic', content: 'first note' }, 'save_to_layer');
    assert.strictEqual(att.parseApprovals(c.deps.store.content).approved.claude.primary, true);
  });
  test('no auto-approve when the store already has other clients and no record (fail closed)', async () => {
    const att = await fresh();
    const c = ctx({ registry: [], db: fakeDb({ tokens: [{ client_id: 'claude-only' }, { client_id: 'grok-1' }] }) });
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'claude-only' }), { source: 'claude' }, 'save_to_layer'), /until the owner approves/);
    assert.ok(att.parseApprovals(c.deps.store.content).pending.claude);
  });
  test('a second client is flagged to the owner, who sees it at startup and approves it', async () => {
    const att = await fresh();
    const c = ctx({ registry: [], db: fakeDb({ tokens: [{ client_id: 'claude-only' }] }) });
    await att.preflight(c, actorFor({ sourceTag: null, clientId: 'claude-only' }), { source: 'claude' }, 'save_to_layer');
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt-1' }), { source: 'chatgpt' }, 'save_to_layer'), /until the owner approves/);
    const v = att.approvalsView(att.cachedApprovals(), ownerHost());
    assert.strictEqual(v.routed_to, 'owner');
    assert.strictEqual(v.pending[0].tag, 'chatgpt');
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'chatgpt', decision: 'approve' });
    await att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt-1' }), { source: 'chatgpt' }, 'save_to_layer');
  });
  test('a denied tag stays read-only', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt' }), { source: 'chatgpt' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'chatgpt', decision: 'deny' });
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt' }), { source: 'chatgpt' }, 'write_doc'), /denied/);
  });
  test('a login with no tag and no declaration gets an auto- tag, gated the same way', async () => {
    const att = await fresh();
    await assert.rejects(() => att.preflight(ctx(), actorFor({ sourceTag: null, clientId: 'Zz-9' }), {}, 'save_to_layer'), /"auto-zz9" is a new client/);
  });
});

testGroup('(d) remembered client tags (the owner 2026-10-12)', () => {
  test('an approved client keeps its tag on a later login; startup tells it to use it', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt', grantId: 'g1' }), { source: 'chatgpt', content: 'x' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'chatgpt', decision: 'approve' });
    const d = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(d.clients.gpt.tags.chatgpt.declared_name, 'chatgpt');
    // New login (new grant), same client_id.
    const a = actorFor({ sourceTag: null, clientId: 'gpt', grantId: 'g2' });
    await att.preflight(c, a, { source: 'chatgpt', content: 'y' }, 'write_doc');
    assert.strictEqual(a.effectiveTag, 'chatgpt');
    const v = att.rememberedView(a);
    assert.strictEqual(v.use_tag, 'chatgpt');
    assert.match(v.instruction, /Pass source "chatgpt"/);
  });
  test('a different declared tag is refused and queued as a rename; owner approval switches it', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt' }), { source: 'chatgpt', content: 'x' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'chatgpt', decision: 'approve' });
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt' }), { source: 'gpt-five', content: 'x' }, 'write_doc'), /rename/);
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending['gpt-five'].kind, 'rename');
    await assert.rejects(() => att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'gpt-five', decision: 'approve' }), /Pass "as"/);
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'gpt-five', decision: 'approve', as: 'rename' });
    const d = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(d.clients.gpt.tags.chatgpt.retired, true);
    assert.deepStrictEqual(att.rememberedFor(d, 'gpt'), ['gpt-five']);
    const a = actorFor({ sourceTag: null, clientId: 'gpt' });
    await att.preflight(c, a, { source: 'gpt-five', content: 'y' }, 'write_doc');
    assert.strictEqual(a.effectiveTag, 'gpt-five');
    await assert.rejects(
      () => att.preflight(c, actorFor({ sourceTag: null, clientId: 'gpt' }), { source: 'chatgpt', content: 'z' }, 'write_doc'),
      (err) => {
        assert.match(err.message, /"chatgpt" is already approved\. Nothing was queued\./);
        assert.doesNotMatch(err.message, /waits for/);
        assert.doesNotMatch(err.message, /another client/);
        return true;
      }
    );
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending.chatgpt, undefined);
  });
  test('an auto-generated tag is kept for good, never regenerated', async () => {
    const att = await fresh();
    const c = ctx();
    const first = actorFor({ sourceTag: null, clientId: 'weird-client-123' });
    await assert.rejects(() => att.preflight(c, first, { content: 'x' }, 'write_doc'));
    const auto = first.effectiveTag;
    assert.match(auto, /^auto-/);
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: auto, decision: 'approve' });
    // Even if the auto scheme changed, the remembered tag wins.
    const d = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(d.clients['weird-client-123'].tags[auto].basis, 'auto');
    const a = actorFor({ sourceTag: null, clientId: 'weird-client-123' });
    await att.preflight(c, a, { content: 'y' }, 'write_doc');
    assert.strictEqual(a.effectiveTag, auto);
    assert.strictEqual(a.sourceBasis, 'remembered');
  });
  test('a shared client_id remembers a set and matches by declared name', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'shared' }), { source: 'bot-a', content: 'x' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'bot-a', decision: 'approve' });
    // bot-b on the same client: queued (rename kind, since the client is known), owner approves as a second tag.
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'shared' }), { source: 'bot-b', content: 'x' }, 'write_doc'));
    assert.deepStrictEqual(att.parseApprovals(c.deps.store.content).pending['bot-b'].rename_from, ['bot-a']);
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'bot-b', decision: 'approve', as: 'add', reason: 'second bot' });
    assert.deepStrictEqual(att.rememberedFor(att.parseApprovals(c.deps.store.content), 'shared').sort(), ['bot-a', 'bot-b']);
    const a = actorFor({ sourceTag: null, clientId: 'shared' });
    await att.preflight(c, a, { source: 'bot-b', content: 'y' }, 'write_doc');
    assert.strictEqual(att.rememberedView(a).use_tag, 'bot-b');
    await assert.rejects(() => att.preflight(c, actorFor({ sourceTag: null, clientId: 'shared' }), { content: 'z' }, 'write_doc'), /several tags/);
  });
});

testGroup('(e) Tester delta M2: explicit as on a client with approved tags', () => {
  test("the owner's case: client 8xm with Intake approved, approving bound-host keeps Intake", async () => {
    const att = await fresh();
    const c = ctx({ registry: ['cowork-cloud'] });
    const on8xm = () => actorFor({ sourceTag: null, clientId: 'bound-login-client', grantId: 'g-8xm' });
    await assert.rejects(() => att.preflight(c, on8xm(), { source: 'intake-bot', content: 'x' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'intake-bot', decision: 'approve' });
    await assert.rejects(() => att.preflight(c, on8xm(), { source: 'bound-host', content: 'x' }, 'write_doc'));
    await assert.rejects(() => att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'bound-host', decision: 'approve' }), /already has approved tags \(intake-bot\)/);
    assert.ok(att.parseApprovals(c.deps.store.content).pending['bound-host'], 'unchanged on refusal');
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'bound-host', decision: 'approve', as: 'add' });
    const d = att.parseApprovals(c.deps.store.content);
    assert.deepStrictEqual(att.rememberedFor(d, 'bound-login-client').sort(), ['bound-host', 'intake-bot']);
    assert.ok(!d.clients['bound-login-client'].tags['intake-bot'].retired);
  });
  test('rename on a client with several tags must name the one it replaces', async () => {
    const att = await fresh();
    const c = ctx({ registry: ['cowork-cloud'] });
    const on = () => actorFor({ sourceTag: null, clientId: 'sh' });
    await assert.rejects(() => att.preflight(c, on(), { source: 'a1', content: 'x' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'a1', decision: 'approve' });
    await assert.rejects(() => att.preflight(c, on(), { source: 'a2', content: 'x' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'a2', decision: 'approve', as: 'add' });
    await assert.rejects(() => att.preflight(c, on(), { source: 'a3', content: 'x' }, 'write_doc'));
    await assert.rejects(() => att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'a3', decision: 'approve', as: 'rename' }), /"from"/);
    // Tester should-fix: `from` must be one of the client's own approved tags.
    await assert.rejects(() => att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'a3', decision: 'approve', as: 'rename', from: 'not-a-sibling' }), /"from"/);
    await assert.rejects(() => att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'a3', decision: 'approve', as: 'rename', from: 'a3' }), /"from"/);
    assert.ok(att.parseApprovals(c.deps.store.content).pending.a3, 'still pending after a bad from');
    await att.clientApprove(c.deps, ownerHost(), 'patron', { tag: 'a3', decision: 'approve', as: 'rename', from: 'a1' });
    assert.deepStrictEqual(att.rememberedFor(att.parseApprovals(c.deps.store.content), 'sh').sort(), ['a2', 'a3']);
  });
});

testGroup('(c) startup reports the real tag', () => {
  test('callerAttribution returns the effective tag and basis over HTTP', async () => {
    const att = await fresh();
    const { callerAttribution } = await import('../src/setup.js');
    const { actorStore } = await import('../src/persons.js');
    const a = actorFor();
    await att.preflight(ctx(), a, { source: 'intake-bot' }, 'emet_initialize');
    assert.deepStrictEqual(actorStore.run(a, () => callerAttribution()), { source_tag: 'intake-bot', grant_id: null, door: null, source_basis: 'declared', source_login: 'hub-bot', approval_state: 'registered' });
    const b = actorFor();
    await att.preflight(ctx(), b, {}, 'emet_initialize');
    assert.deepStrictEqual(actorStore.run(b, () => callerAttribution()), { source_tag: 'hub-bot', grant_id: null, door: null, source_basis: 'login', approval_state: 'login' });
    const c = ctx();
    const n = actorFor({ sourceTag: null, clientId: 'gpt' });
    await assert.rejects(() => att.preflight(c, n, { source: 'chatgpt' }, 'save_to_layer'));
    const n2 = actorFor({ sourceTag: null, clientId: 'gpt' });
    await att.preflight(c, n2, { source: 'chatgpt' }, 'emet_initialize');
    assert.strictEqual(actorStore.run(n2, () => callerAttribution()).approval_state, 'pending');
  });
  test('emet_initialize and emet_status accept source in their schemas', async () => {
    const { TOOLS } = await import('../src/tools.js');
    for (const n of ['emet_initialize', 'emet_status']) assert.ok(TOOLS.find((t) => t.name === n).inputSchema.properties.source);
  });
});

testGroup('strict login tag (EMET_STRICT_LOGIN_TAG=1)', () => {
  const withStrict = async (fn) => { const prev = process.env.EMET_STRICT_LOGIN_TAG; process.env.EMET_STRICT_LOGIN_TAG = '1'; try { await fn(); } finally { if (prev === undefined) delete process.env.EMET_STRICT_LOGIN_TAG; else process.env.EMET_STRICT_LOGIN_TAG = prev; } };
  test('a session bound to one tag cannot write as another tag, even a registered one', async () => withStrict(async () => {
    const att = await fresh();
    const { resolvedSourceTag } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    for (const tool of [...att.WRITE_TOOLS, 'emet_initialize']) {
      const a = actorFor();
      await assert.rejects(() => att.preflight(ctx(), a, { source: 'intake-bot', session_id: 'strict_s1' }, tool), /bound to "hub-bot"; it may not write as "intake-bot"/);
      assert.notStrictEqual(a.effectiveTag, 'intake-bot');
      assert.strictEqual(actorStore.run(a, () => resolvedSourceTag('intake-bot')).tag, 'hub-bot');
    }
  }));
  test('the bound tag itself, or no tag, still writes under the login', async () => withStrict(async () => {
    const att = await fresh();
    const a = actorFor();
    await att.preflight(ctx(), a, { source: 'hub-bot', session_id: 'strict_s2' }, 'save_to_layer');
    assert.strictEqual(a.effectiveTag, 'hub-bot');
    assert.strictEqual(a.sourceBasis, 'login');
    const b = actorFor();
    await att.preflight(ctx(), b, { session_id: 'strict_s2' }, 'save_to_layer');
    assert.strictEqual(b.effectiveTag, 'hub-bot');
  }));
  test('reads with a different declared tag are not refused', async () => withStrict(async () => {
    const att = await fresh();
    await att.preflight(ctx(), actorFor(), { source: 'intake-bot' }, 'query_transcripts');
  }));
  test('emet_setup_complete is a write and refuses a mismatched tag', async () => withStrict(async () => {
    const att = await fresh();
    assert.ok(att.WRITE_TOOLS.has('emet_setup_complete'));
    await assert.rejects(() => att.preflight(ctx(), actorFor(), { source: 'intake-bot', answers: { source_tag: 'intake-bot' } }, 'emet_setup_complete'), /bound to "hub-bot"; it may not write as "intake-bot"/);
  }));
  test('emet_initialize refuses a mismatched tag under strict, but stays out of WRITE_TOOLS', async () => withStrict(async () => {
    const att = await fresh();
    assert.ok(!att.WRITE_TOOLS.has('emet_initialize'));
    await assert.rejects(() => att.preflight(ctx(), actorFor(), { source: 'intake-bot' }, 'emet_initialize'), /may not write as "intake-bot"/);
    const a = actorFor();
    await att.preflight(ctx(), a, {}, 'emet_initialize');
    assert.strictEqual(a.effectiveTag, 'hub-bot');
  }));
  test('off by default: attribution v2 declared tags still apply', async () => {
    delete process.env.EMET_STRICT_LOGIN_TAG;
    const att = await fresh();
    const a = actorFor();
    await att.preflight(ctx(), a, { source: 'intake-bot', session_id: 'strict_s3' }, 'save_to_layer');
    assert.strictEqual(a.effectiveTag, 'intake-bot');
  });
});

testGroup('WRITE_TOOLS matches the non-read-only tools', () => {
  test('every non-read-only tool is an attribution write, except the doors kept outside WRITE_TOOLS', async () => {
    const att = await fresh();
    const { TOOLS } = await import('../src/tools.js');
    // emet_initialize stays out so a denied client can still start (STRICT_TAG_TOOLS covers the tag).
    // emet_status is a probe. Invites, member access, and the sub-key doors are not attribution writes.
    const keptOut = new Set([
      'emet_initialize', 'emet_status', 'emet_invite_create', 'emet_member_access_create',
      'emet_subkey_request', 'emet_subkey_claim', 'emet_subkey_revoke', 'emet_subkey_end_session'
    ]);
    const prev = process.env.EMET_SUBKEYS;
    process.env.EMET_SUBKEYS = '1';
    try {
      const seen = new Set();
      for (const tool of TOOLS) {
        seen.add(tool.name);
        const readOnly = tool.annotations && tool.annotations.readOnlyHint === true;
        if (readOnly || keptOut.has(tool.name)) assert.equal(att.WRITE_TOOLS.has(tool.name), false, tool.name);
        else assert.equal(att.WRITE_TOOLS.has(tool.name), true, `${tool.name} is non-read-only and must be in WRITE_TOOLS`);
      }
      for (const name of keptOut) assert.equal(seen.has(name), true, name);
    } finally {
      if (prev === undefined) delete process.env.EMET_SUBKEYS;
      else process.env.EMET_SUBKEYS = prev;
    }
  });
});

testGroup('MB-58 a client may withdraw its own unapproved pending tag', () => {
  const queuer = (extra = {}) => ({
    personId: 'ada', ownerId: 'owner', clientId: 'client-a', grantId: 'g-a',
    transport: 'http', authenticated: true, sourceTag: 'ada-host', sourceBasis: 'login',
    scopes: ['emet.write'], ...extra
  });

  test('a stale rename pending on this client can be denied without the owner', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'old-tag', content: 'x' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'old-tag', decision: 'approve' });
    await assert.rejects(
      () => att.preflight(c, queuer({ grantId: 'g-a2' }), { source: 'stale-tag', content: 'rename' }, 'write_doc'),
      /rename/
    );
    const pending = att.parseApprovals(c.deps.store.content).pending['stale-tag'];
    assert.strictEqual(pending.kind, 'rename');
    assert.strictEqual(pending.client_id, 'client-a');
    const denied = await att.clientApprove(
      c.deps,
      queuer({ grantId: 'g-a2', effectiveTag: 'stale-tag', sourceTag: 'stale-tag' }),
      'owner',
      { tag: 'stale-tag', decision: 'deny' }
    );
    assert.strictEqual(denied.withdrawn, true);
    const data = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(data.pending['stale-tag'], undefined);
    assert.strictEqual(data.denied['stale-tag'].request.kind, 'rename');
    assert.ok(data.approved['old-tag']);
  });

  test('own deny removes the pending tag and keeps the denial', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'stale-tag', content: 'rename me' }, 'write_doc'));
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending['stale-tag'].client_id, 'client-a');
    const denied = await att.clientApprove(c.deps, queuer(), 'patron', { tag: 'stale-tag', decision: 'deny' });
    assert.strictEqual(denied.decision, 'deny');
    assert.strictEqual(denied.withdrawn, true);
    assert.match(denied.by, /^self-withdraw \(client-a\)$/);
    const data = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(data.pending['stale-tag'], undefined);
    assert.strictEqual(data.denied['stale-tag'].request.client_id, 'client-a');
    assert.strictEqual(data.approved['stale-tag'], undefined);
    await assert.rejects(
      () => att.clientApprove(c.deps, queuer(), 'patron', { tag: 'stale-tag', decision: 'deny' }),
      (err) => {
        assert.strictEqual(err.attributionRefusal, true);
        assert.strictEqual(err.withdrawn, undefined);
        return true;
      }
    );
    assert.strictEqual(c.deps.store.writes, 2);
    assert.match(att.parseApprovals(c.deps.store.content).denied['stale-tag'].by, /^self-withdraw \(client-a\)$/);
  });

  test('a pending rename cannot delete another client\'s approved tag', async () => {
    const att = await fresh();
    const c = ctx();
    const other = queuer({ clientId: 'client-y', grantId: 'g-y', personId: 'bea' });
    await assert.rejects(() => att.preflight(c, other, { source: 'taken', content: 'yours' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'taken', decision: 'approve' });
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'old-tag', content: 'mine' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'old-tag', decision: 'approve' });
    const before = att.parseApprovals(c.deps.store.content);
    await assert.rejects(
      () => att.preflight(c, queuer({ grantId: 'g-a2' }), { source: 'taken', content: 'claim' }, 'write_doc'),
      (err) => {
        assert.match(err.message, /belongs to another client and is already approved/);
        assert.match(err.message, /Nothing was queued/);
        assert.doesNotMatch(err.message, /waits for/);
        return true;
      }
    );
    const queued = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(queued.pending.taken, undefined);
    assert.strictEqual(queued.approved.taken.by, before.approved.taken.by);
    await assert.rejects(
      () => att.clientApprove(c.deps, queuer(), 'patron', { tag: 'taken', decision: 'deny' }),
      (err) => {
        assert.strictEqual(err.attributionRefusal, true);
        assert.strictEqual(err.withdrawn, undefined);
        return true;
      }
    );
    const after = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(after.approved.taken.by, before.approved.taken.by);
    assert.strictEqual(after.denied.taken, undefined);
    assert.strictEqual(after.pending.taken, undefined);
  });

  test('a pending row cannot overwrite an owner denial or report withdrawn', async () => {
    const att = await fresh();
    const c = ctx();
    const other = queuer({ clientId: 'client-y', grantId: 'g-y', personId: 'bea' });
    await assert.rejects(() => att.preflight(c, other, { source: 'gone', content: 'no' }, 'write_doc'));
    const denied = await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'gone', decision: 'deny' });
    assert.strictEqual(denied.withdrawn, undefined);
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'old-tag', content: 'mine' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'old-tag', decision: 'approve' });
    await assert.rejects(
      () => att.preflight(c, queuer({ grantId: 'g-a2' }), { source: 'gone', content: 'claim' }, 'write_doc'),
      (err) => {
        assert.match(err.message, /was denied as a client on this store/);
        assert.doesNotMatch(err.message, /waits for/);
        return true;
      }
    );
    const queued = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(queued.pending.gone, undefined);
    assert.match(queued.denied.gone.by, /^owner \(patron\)$/);
    const planted = att.renderApprovals({
      ...queued,
      pending: {
        ...queued.pending,
        gone: { client_id: 'client-a', grant_id: 'g-a', kind: 'rename', first_seen: '2026-12-01T00:00:00.000Z' }
      }
    });
    c.deps.store.content = planted;
    att._resetForTests();
    await assert.rejects(
      () => att.clientApprove(c.deps, queuer(), 'patron', { tag: 'gone', decision: 'deny' }),
      (err) => {
        assert.strictEqual(err.attributionRefusal, true);
        assert.strictEqual(err.withdrawn, undefined);
        return true;
      }
    );
    const after = att.parseApprovals(c.deps.store.content);
    assert.match(after.denied.gone.by, /^owner \(patron\)$/);
    assert.ok(after.pending.gone, 'the planted pending row is not withdrawn');
    assert.notStrictEqual(after.denied.gone.by, 'self-withdraw (client-a)');
  });

  test('a stale peek cannot withdraw a tag the compare-and-set sees as already approved', async () => {
    const att = await fresh();
    const c = ctx();
    const pendingOnly = att.renderApprovals({
      approved: {},
      pending: { taken: { client_id: 'client-a', grant_id: 'g-a', kind: 'rename', first_seen: '2026-12-01T00:00:00.000Z' } },
      denied: {},
      clients: {}
    });
    const both = att.renderApprovals({
      approved: { taken: { by: 'owner (patron)', at: '2026-12-01T00:00:00.000Z', request: { client_id: 'client-y' } } },
      pending: { taken: { client_id: 'client-a', grant_id: 'g-a', kind: 'rename', first_seen: '2026-12-01T00:00:00.000Z' } },
      denied: {},
      clients: {}
    });
    c.deps.store.content = pendingOnly;
    c.deps.store.version = 1;
    await att.preflight(c, queuer(), {}, 'recall');
    c.deps.store.content = both;
    await assert.rejects(
      () => att.clientApprove(c.deps, queuer(), 'patron', { tag: 'taken', decision: 'deny' }),
      (err) => {
        assert.strictEqual(err.attributionRefusal, true);
        assert.strictEqual(err.withdrawn, undefined);
        return true;
      }
    );
    const after = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(after.approved.taken.by, 'owner (patron)');
    assert.strictEqual(after.approved.taken.request.client_id, 'client-y');
    assert.strictEqual(after.denied.taken, undefined);
  });

  test('own approve is still refused and the pending tag stays', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'stale-tag', content: 'x' }, 'write_doc'));
    await assert.rejects(
      () => att.clientApprove(c.deps, queuer(), 'patron', { tag: 'stale-tag', decision: 'approve' }),
      (err) => {
        assert.match(err.message, /only the owner/);
        assert.strictEqual(err.attributionRefusal, true);
        return true;
      }
    );
    const sameTag = queuer({ effectiveTag: 'stale-tag', sourceTag: 'stale-tag' });
    await assert.rejects(
      () => att.clientApprove(c.deps, sameTag, 'patron', { tag: 'stale-tag', decision: 'approve' }),
      (err) => {
        assert.match(err.message, /its own approval/);
        assert.strictEqual(err.attributionRefusal, true);
        return true;
      }
    );
    assert.ok(att.parseApprovals(c.deps.store.content).pending['stale-tag']);
    assert.strictEqual(att.parseApprovals(c.deps.store.content).approved['stale-tag'], undefined);
  });

  test('the connection that looks like the owner still cannot approve the tag it queued, and can deny it', async () => {
    const att = await fresh();
    const c = ctx();
    const host = ownerHost({ sourceBasis: undefined, grantId: 'g-host', clientId: 'shared-host' });
    await assert.rejects(() => att.preflight(c, host, { source: 'newbot', content: 'x' }, 'write_doc'));
    const again = ownerHost({ sourceBasis: undefined, grantId: 'g-host', clientId: 'shared-host' });
    await assert.rejects(
      () => att.clientApprove(c.deps, again, 'patron', { tag: 'newbot', decision: 'approve' }),
      (err) => {
        assert.match(err.message, /queued the request/);
        assert.strictEqual(err.attributionRefusal, true);
        return true;
      }
    );
    assert.ok(att.parseApprovals(c.deps.store.content).pending.newbot);
    const withdrawn = await att.clientApprove(c.deps, again, 'patron', { tag: 'newbot', decision: 'deny' });
    assert.strictEqual(withdrawn.withdrawn, true);
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending.newbot, undefined);
    assert.match(att.parseApprovals(c.deps.store.content).denied.newbot.by, /^self-withdraw \(shared-host\)$/);
  });

  test('another client cannot approve or deny the pending tag', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'stale-tag', content: 'x' }, 'write_doc'));
    const other = queuer({ clientId: 'client-b', grantId: 'g-b', personId: 'bea' });
    for (const decision of ['approve', 'deny']) {
      await assert.rejects(
        () => att.clientApprove(c.deps, other, 'patron', { tag: 'stale-tag', decision }),
        (err) => {
          assert.match(err.message, /only the owner/);
          assert.strictEqual(err.attributionRefusal, true);
          return true;
        }
      );
    }
    const sameGrant = ownerHost({ clientId: 'other', grantId: 'g-a' });
    await assert.rejects(
      () => att.clientApprove(c.deps, sameGrant, 'patron', { tag: 'stale-tag', decision: 'deny' }),
      /queued the request/
    );
    await assert.rejects(
      () => att.clientApprove(c.deps, sameGrant, 'patron', { tag: 'stale-tag', decision: 'approve' }),
      /queued the request/
    );
    assert.ok(att.parseApprovals(c.deps.store.content).pending['stale-tag']);
    assert.strictEqual(att.parseApprovals(c.deps.store.content).denied['stale-tag'], undefined);
  });

  test('the owner on another connection can still approve or deny a pending tag', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'stale-tag', content: 'x' }, 'write_doc'));
    const owner = ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' });
    const denied = await att.clientApprove(c.deps, owner, 'patron', { tag: 'stale-tag', decision: 'deny' });
    assert.strictEqual(denied.decision, 'deny');
    assert.strictEqual(denied.withdrawn, undefined);
    assert.match(denied.by, /^owner \(patron\)$/);
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending['stale-tag'], undefined);
    const approved = await att.clientApprove(c.deps, owner, 'patron', { tag: 'stale-tag', decision: 'approve' });
    assert.strictEqual(approved.decision, 'approve');
    assert.ok(att.parseApprovals(c.deps.store.content).approved['stale-tag']);
    assert.strictEqual(att.parseApprovals(c.deps.store.content).denied['stale-tag'], undefined);
  });

  test('a remembered client cannot deny a tag the owner already approved', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'stale-tag', content: 'x' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'stale-tag', decision: 'approve' });
    await assert.rejects(
      () => att.clientApprove(c.deps, queuer(), 'patron', { tag: 'stale-tag', decision: 'deny' }),
      /only the owner|queued the request|its own approval/
    );
    assert.ok(att.parseApprovals(c.deps.store.content).approved['stale-tag']);
  });

  test('a rename onto an approved or denied tag does not say it waits for approval', async () => {
    const att = await fresh();
    const c = ctx();
    const other = queuer({ clientId: 'client-y', grantId: 'g-y', personId: 'bea' });
    await assert.rejects(() => att.preflight(c, other, { source: 'taken', content: 'yours' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'taken', decision: 'approve' });
    await assert.rejects(() => att.preflight(c, other, { source: 'gone', content: 'no' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'gone', decision: 'deny' });
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'old-tag', content: 'mine' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'old-tag', decision: 'approve' });
    await assert.rejects(
      () => att.preflight(c, queuer({ grantId: 'g-a2' }), { source: 'fresh-tag', content: 'rename' }, 'write_doc'),
      /is a rename and waits for the owner to approve it/
    );
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending['fresh-tag'].kind, 'rename');
    await assert.rejects(
      () => att.preflight(c, queuer({ grantId: 'g-a2' }), { source: 'taken', content: 'claim' }, 'write_doc'),
      (err) => {
        assert.match(err.message, /"taken" belongs to another client and is already approved\. Nothing was queued\./);
        assert.doesNotMatch(err.message, /waits for/);
        return true;
      }
    );
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending.taken, undefined);
    assert.ok(att.parseApprovals(c.deps.store.content).approved.taken);
    await assert.rejects(
      () => att.preflight(c, queuer({ grantId: 'g-a2' }), { source: 'gone', content: 'claim' }, 'write_doc'),
      (err) => {
        assert.match(err.message, /"gone" was denied as a client on this store; it may read only\./);
        assert.doesNotMatch(err.message, /waits for/);
        return true;
      }
    );
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending.gone, undefined);
    assert.match(att.parseApprovals(c.deps.store.content).denied.gone.by, /^owner \(patron\)$/);
  });

  test('an approved tag with no recorded client_id says it is already approved', async () => {
    const att = await fresh();
    const c = ctx();
    await assert.rejects(() => att.preflight(c, queuer(), { source: 'old-tag', content: 'mine' }, 'write_doc'));
    await att.clientApprove(c.deps, ownerHost({ clientId: 'claude-phone', grantId: 'g-phone' }), 'patron', { tag: 'old-tag', decision: 'approve' });
    await att.mutateApprovals(c.deps, (d) => {
      d.approved.orphan = { by: 'owner (patron)', at: '2026-12-01T00:00:00.000Z' };
      return true;
    });
    const stored = att.parseApprovals(c.deps.store.content);
    assert.strictEqual(stored.approved.orphan.client_id, undefined);
    assert.strictEqual(stored.approved.orphan.request, undefined);
    await assert.rejects(
      () => att.preflight(c, queuer({ grantId: 'g-a2' }), { source: 'orphan', content: 'claim' }, 'write_doc'),
      (err) => {
        assert.match(err.message, /"orphan" is already approved\. Nothing was queued\./);
        assert.doesNotMatch(err.message, /belongs to another client/);
        assert.doesNotMatch(err.message, /waits for/);
        return true;
      }
    );
    assert.strictEqual(att.parseApprovals(c.deps.store.content).pending.orphan, undefined);
  });
});

summary();
