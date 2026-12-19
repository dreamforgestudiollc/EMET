/**
 * Client tag approval. Own deny withdraws an unapproved pending tag.
 * Own approve stays EMET-TOOL-007. Another client cannot decide it.
 * The owner still can. The diagram matches the document and the model.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test, testGroup, summary } from './harness.js';
import { makeStore, withStore } from './memstore.js';

process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://in-memory.test/emet';
delete process.env.EMET_SUBKEYS;
delete process.env.EMET_COS_TAG;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  CLIENT_TAG_APPROVAL_MERMAID, clientTagApprovalInvariant
} = await import('../src/client-tag-approval-statechart.js');
const { statechartBody } = await import('../src/access-statechart.js');
const { renderApprovals, parseApprovals, clientApprove, _resetForTests } = await import('../src/attribution.js');
const { actorStore } = await import('../src/persons.js');
const { dispatchTool } = await import('../src/dispatch.js');

function toolBody(result) {
  return JSON.parse(result.content[0].text);
}

console.log('\n=== client tag approval ===');

testGroup('statechart', () => {
  test('the served diagram matches the document', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs', 'client-tag-approval-statechart.md'), 'utf8');
    const fenced = /```mermaid\n([\s\S]*?)\n```/.exec(doc);
    assert.ok(fenced);
    assert.strictEqual(fenced[1], CLIENT_TAG_APPROVAL_MERMAID);
    const html = statechartBody();
    assert.match(html, /Client tag approval/);
    assert.match(html, /EMET-TOOL-007/);
    assert.match(html, /Withdrawn/);
    const tla = fs.readFileSync(path.join(ROOT, 'verification/client-tag-approval/ClientTagApproval.tla'), 'utf8');
    const cfg = fs.readFileSync(path.join(ROOT, 'verification/client-tag-approval/ClientTagApproval.cfg'), 'utf8');
    for (const name of [
      'SelfNeverApproves', 'OtherNeverDecides', 'OwnDenyClearsPending',
      'OwnerDecides', 'RecordKept', 'PendingOnlyWhileQueued', 'NoCoexistence', 'DecidedStays'
    ]) {
      assert.ok(tla.includes(name), name);
      assert.ok(cfg.includes('INVARIANT ' + name), name);
      assert.match(doc, new RegExp(name));
    }
    assert.ok(tla.includes('WithdrawOnlyFromPending'));
    assert.match(cfg, /^PROPERTY WithdrawOnlyFromPending$/m);
    assert.match(doc, /WithdrawOnlyFromPending/);
    assert.match(tla, /\[\]\[\(actor' = "queuer" \/\\ phase' = "Withdrawn"\) => phase = "Pending"\]_vars/);
    const tlcSh = fs.readFileSync(path.join(ROOT, 'scripts/tlc.sh'), 'utf8');
    assert.match(tlcSh, /ClientTagApproval\.tla/);
    assert.match(tlcSh, /ClientTagApprovalWithdrawMutant\.tla/);
    assert.match(tlcSh, /WithdrawOnlyFromPending is violated/);
    const mutant = fs.readFileSync(path.join(ROOT, 'verification/client-tag-approval/ClientTagApprovalWithdrawMutant.tla'), 'utf8');
    const mutantCfg = fs.readFileSync(path.join(ROOT, 'verification/client-tag-approval/ClientTagApprovalWithdrawMutant.cfg'), 'utf8');
    const selfDeny = (src) => {
      const start = src.indexOf('SelfDeny ==');
      const end = src.indexOf('OtherDecide ==', start);
      return src.slice(start, end);
    };
    const bad = selfDeny(mutant);
    const real = selfDeny(tla);
    assert.match(bad, /phase \\in \{"Pending", "Approved"\}/);
    assert.equal(bad.includes('pending = TRUE'), false);
    assert.equal(bad.includes('settled = "none"'), false);
    assert.match(real, /phase = "Pending"/);
    assert.match(real, /pending = TRUE/);
    assert.match(real, /settled = "none"/);
    assert.equal(real.includes('Approved'), false);
    assert.match(mutantCfg, /^PROPERTY WithdrawOnlyFromPending$/m);
    const outsideSelfDeny = (src) => {
      const named = src.replace(/^-+ MODULE \S+ -+$/m, 'MODULE');
      const at = named.indexOf('SelfDeny ==');
      const lines = named.slice(0, at).split('\n');
      let kept = lines.length;
      while (kept > 0 && lines[kept - 1].trim() === '') kept--;
      while (kept > 0 && lines[kept - 1].startsWith('\\*')) kept--;
      const before = lines.slice(0, kept).join('\n');
      const after = named.slice(named.indexOf('OtherDecide =='));
      return { before, after, deny: named.slice(before.length, named.indexOf('OtherDecide ==')) };
    };
    const realParts = outsideSelfDeny(tla);
    const mutantParts = outsideSelfDeny(mutant);
    assert.strictEqual(mutantParts.before, realParts.before);
    assert.strictEqual(mutantParts.after, realParts.after);
    assert.notStrictEqual(mutantParts.deny, realParts.deny);
  });

  test('the withdraw changelog does not promise a silent second deny', () => {
    const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    const entries = log.split('\n').filter((line) => line.includes('unapproved pending tag it queued'));
    assert.ok(entries.length >= 1);
    const text = entries.join('\n');
    assert.equal(/second deny[^.]*writes nothing/i.test(text), false);
    assert.match(text, /EMET-TOOL-007/);
  });

});

testGroup('the tool', () => {
  const actor = {
    personId: 'ada', clientId: 'client-a', grantId: 'g-a',
    transport: 'http', authenticated: true, sourceTag: 'ada-host', sourceBasis: 'login',
    scopes: ['emet.write']
  };
  const owner = {
    personId: 'owner', ownerId: 'owner', clientId: 'claude-phone', grantId: 'g-phone',
    transport: 'http', authenticated: true, sourceTag: 'cowork-cloud', sourceBasis: 'login',
    scopes: ['emet.write']
  };

  function seed(store) {
    const content = renderApprovals({
      approved: {},
      pending: {
        'stale-tag': {
          kind: 'rename', client_id: 'client-a', grant_id: 'g-a',
          first_seen: '2026-12-01T00:00:00.000Z', declared_name: 'stale-tag', basis: 'declared'
        }
      },
      denied: {},
      clients: {}
    });
    store.collection('documents').docs.push({
      _id: 'doc-approvals',
      doc_id: 'emet/CLIENT_APPROVALS.md',
      version: 1,
      content,
      updated_at: new Date('2026-12-01T00:00:00.000Z'),
      updated_by: 'emet-server'
    });
  }

  test('own approve is EMET-TOOL-007 and own deny withdraws the pending tag', async () => {
    _resetForTests();
    const store = makeStore();
    seed(store);
    const refused = await withStore(store, () => actorStore.run(actor, () => dispatchTool(
      'emet_client_approve',
      { tag: 'stale-tag', decision: 'approve' },
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(refused.isError, true);
    assert.strictEqual(toolBody(refused).error.emet_code, 'EMET-TOOL-007');
    assert.match(toolBody(refused).error.message, /only the owner|its own approval|queued the request/);
    const still = store.doc('emet/CLIENT_APPROVALS.md');
    assert.match(still.content, /"stale-tag"/);
    assert.match(still.content, /"pending"/);
    const withdrawn = await withStore(store, () => actorStore.run(actor, () => dispatchTool(
      'emet_client_approve',
      { tag: 'stale-tag', decision: 'deny' },
      { dbManager: store, logger: null }
    )));
    if (withdrawn.isError) assert.fail(toolBody(withdrawn).error && toolBody(withdrawn).error.message);
    const data = toolBody(withdrawn).data || toolBody(withdrawn);
    assert.strictEqual(data.decision, 'deny');
    assert.strictEqual(data.withdrawn, true);
    const saved = store.doc('emet/CLIENT_APPROVALS.md');
    assert.doesNotMatch(saved.content, /"pending":\s*\{\s*"stale-tag"/);
    assert.match(saved.content, /self-withdraw \(client-a\)/);
    const ownerCall = await withStore(store, () => actorStore.run(owner, () => dispatchTool(
      'emet_client_approve',
      { tag: 'stale-tag', decision: 'approve' },
      { dbManager: store, logger: null }
    )));
    if (ownerCall.isError) assert.fail(toolBody(ownerCall).error.message);
    assert.strictEqual((toolBody(ownerCall).data || toolBody(ownerCall)).decision, 'approve');
  });
});

function memDeps(initial) {
  const store = { content: initial, version: 1, writes: 0 };
  return {
    store,
    readDoc: async () => {
      if (store.content == null) throw new Error('Document not found: emet/CLIENT_APPROVALS.md');
      return { content: store.content, version: store.version };
    },
    writeDoc: async (_id, content, expected) => {
      if ((expected ?? null) !== (store.version ?? null)) {
        const err = new Error('conflict');
        err.versionConflict = true;
        throw err;
      }
      store.content = content;
      store.version += 1;
      store.writes += 1;
      return { version: store.version };
    }
  };
}

function modelOf(data, tag, actorKind, refused) {
  const pending = !!(data.pending && data.pending[tag]);
  const approved = !!(data.approved && data.approved[tag]);
  const denied = !!(data.denied && data.denied[tag]);
  let phase = 'Idle';
  let settled = 'none';
  if (pending && !approved && !denied) phase = 'Pending';
  else if (approved && !pending) { phase = 'Approved'; settled = 'approved'; }
  else if (denied && !pending) { phase = 'Withdrawn'; settled = 'denied'; }
  else if (pending) return null;
  const actor = phase === 'Approved' ? 'owner'
    : phase === 'Withdrawn' ? (String(data.denied[tag].by).startsWith('self-withdraw') ? 'queuer' : 'owner')
    : phase === 'Pending' ? (refused ? actorKind : 'queuer')
    : 'none';
  return {
    phase,
    pending: phase === 'Pending',
    settled,
    retained: phase !== 'Idle',
    actor,
    refused: phase === 'Pending' && refused === true
  };
}

testGroup('the real handler matches the model', () => {
  const queuer = {
    personId: 'ada', clientId: 'client-a', grantId: 'g-a', transport: 'http',
    authenticated: true, sourceTag: 'ada-host', sourceBasis: 'login'
  };
  const other = {
    personId: 'bea', clientId: 'client-b', grantId: 'g-b', transport: 'http',
    authenticated: true, sourceTag: 'bea-host', sourceBasis: 'login'
  };
  const owner = {
    personId: 'owner', ownerId: 'owner', clientId: 'claude-phone', grantId: 'g-phone',
    transport: 'http', authenticated: true, sourceTag: 'cowork-cloud', sourceBasis: 'login'
  };
  const actors = { queuer, other, owner };
  const pendingRow = { client_id: 'client-a', grant_id: 'g-a', kind: 'rename', first_seen: '2026-12-01T00:00:00.000Z' };
  const approvedRow = { by: 'owner (owner)', at: '2026-12-01T00:00:00.000Z', request: { client_id: 'client-y' } };
  const deniedRow = { by: 'owner (owner)', at: '2026-12-01T00:00:00.000Z', request: { client_id: 'client-y' } };
  const records = {
    idle: { approved: {}, pending: {}, denied: {}, clients: {} },
    pending: { approved: {}, pending: { tag: pendingRow }, denied: {}, clients: {} },
    approved: { approved: { tag: approvedRow }, pending: {}, denied: {}, clients: {} },
    'pending+approved': { approved: { tag: approvedRow }, pending: { tag: pendingRow }, denied: {}, clients: {} },
    denied: { approved: {}, pending: {}, denied: { tag: deniedRow }, clients: {} },
    'pending+denied': { approved: {}, pending: { tag: pendingRow }, denied: { tag: deniedRow }, clients: {} }
  };

  test('each record, actor, and decision keeps the model invariant on the real result', async () => {
    const cells = [];
    for (const recordName of Object.keys(records)) {
      for (const actorName of Object.keys(actors)) {
        for (const decision of ['approve', 'deny']) cells.push({ recordName, actorName, decision });
      }
    }
    assert.strictEqual(cells.length, 36);
    for (const cell of cells) {
      _resetForTests();
      const deps = memDeps(renderApprovals(records[cell.recordName]));
      const before = parseApprovals(deps.store.content);
      const label = `${cell.recordName} ${cell.actorName} ${cell.decision}`;
      let outcome = null;
      let threw = false;
      try {
        outcome = await clientApprove(deps, actors[cell.actorName], 'owner', { tag: 'tag', decision: cell.decision });
      } catch (err) {
        threw = true;
        assert.strictEqual(err.attributionRefusal, true, label);
        assert.strictEqual(err.withdrawn, undefined, label);
      }
      const after = parseApprovals(deps.store.content);
      if (threw || (outcome && outcome.unchanged === true)) {
        assert.deepStrictEqual(after.approved.tag || null, before.approved.tag || null, label);
        assert.deepStrictEqual(after.denied.tag || null, before.denied.tag || null, label);
      }
      if (outcome && outcome.withdrawn === true) {
        assert.strictEqual(before.approved.tag, undefined, label);
        assert.strictEqual(before.denied.tag, undefined, label);
        assert.strictEqual(after.pending.tag, undefined, label);
        assert.match(after.denied.tag.by, /^self-withdraw \(client-a\)$/, label);
        assert.strictEqual(cell.actorName, 'queuer', label);
        assert.strictEqual(cell.decision, 'deny', label);
        assert.strictEqual(cell.recordName, 'pending', label);
      }
      const state = modelOf(after, 'tag', cell.actorName, threw);
      if (state) {
        assert.strictEqual(clientTagApprovalInvariant(state), true, `${label} ${JSON.stringify(state)}`);
        if (after.approved.tag && after.pending.tag) assert.fail(`${label} left pending beside approved`);
        if (after.denied.tag && after.pending.tag && outcome && outcome.withdrawn === true) {
          assert.fail(`${label} withdrew a denied tag`);
        }
      } else {
        assert.strictEqual(threw, true, label);
        assert.ok(after.pending.tag, label);
        assert.ok(after.approved.tag || after.denied.tag, label);
        assert.deepStrictEqual(after.approved.tag || null, before.approved.tag || null, label);
        assert.deepStrictEqual(after.denied.tag || null, before.denied.tag || null, label);
        assert.notStrictEqual(outcome && outcome.withdrawn, true, label);
      }
    }
  });

  test('the hub login and chief-of-staff approve only with ownerSession', async () => {
    const prev = process.env.EMET_COS_TAG;
    process.env.EMET_COS_TAG = 'chief-of-staff';
    try {
      const pending = {
        approved: {},
        pending: { tag: { client_id: 'client-a', grant_id: 'g-a', first_seen: '2026-12-01T00:00:00.000Z' } },
        denied: {},
        clients: {}
      };
      const masterBlaster = (ownerSession) => ({
        personId: 'owner', ownerId: 'owner', clientId: 'client-mb', grantId: 'g-mb',
        transport: 'http', authenticated: true, sourceTag: 'hub-bot', sourceBasis: 'login',
        effectiveTag: 'hub-bot', ownerSession
      });
      const chiefOfStaff = (ownerSession) => ({
        personId: 'cos-person', clientId: 'client-cos', grantId: 'g-cos',
        transport: 'http', authenticated: true, sourceTag: 'chief-of-staff', sourceBasis: 'login',
        ownerSession
      });
      const rows = [
        { who: 'the hub', ownerSession: true, allowed: true, actor: masterBlaster(true), by: /^owner \(owner\)$/ },
        { who: 'the hub', ownerSession: false, allowed: false, actor: masterBlaster(false), by: null },
        { who: 'chief-of-staff', ownerSession: true, allowed: true, actor: chiefOfStaff(true), by: /^cos chief-of-staff$/ },
        { who: 'chief-of-staff', ownerSession: false, allowed: false, actor: chiefOfStaff(false), by: null }
      ];
      assert.strictEqual(rows.length, 4);
      for (const row of rows) {
        _resetForTests();
        const deps = memDeps(renderApprovals(pending));
        const label = `${row.who} ownerSession ${row.ownerSession}`;
        let outcome = null;
        let threw = null;
        try {
          outcome = await clientApprove(deps, row.actor, 'owner', { tag: 'tag', decision: 'approve' });
        } catch (err) {
          threw = err;
        }
        const saved = parseApprovals(deps.store.content);
        if (row.allowed) {
          assert.strictEqual(threw, null, label + (threw ? ` ${threw.message}` : ''));
          assert.strictEqual(outcome.decision, 'approve', label);
          assert.strictEqual(outcome.withdrawn, undefined, label);
          assert.match(saved.approved.tag.by, row.by, label);
          assert.strictEqual(saved.pending.tag, undefined, label);
        } else {
          assert.ok(threw, label);
          assert.strictEqual(threw.attributionRefusal, true, label);
          assert.match(threw.message, /an AI cannot grant a writer/, label);
          assert.doesNotMatch(threw.message, /waits for/, label);
          assert.strictEqual(saved.approved.tag, undefined, label);
          assert.strictEqual(saved.pending.tag.client_id, 'client-a', label);
          assert.strictEqual(deps.store.writes, 0, label);
        }
      }
    } finally {
      if (prev === undefined) delete process.env.EMET_COS_TAG;
      else process.env.EMET_COS_TAG = prev;
    }
  });
});

summary();
