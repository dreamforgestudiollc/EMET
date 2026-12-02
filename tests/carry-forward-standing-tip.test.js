/**
 * Carry-forward close. A records/ disposition does not close the graph.
 * emet_session_close with carry_forward does, when the owner door or the
 * credential that opened the session cites that row and either the later
 * HANDOFF and STATE versions, or the standing tips when this session wrote
 * no working document and carried_forward_to says nothing further needs
 * carrying. A normal receipt close is unchanged. Transcripts stay.
 */
import { test, testGroup, summary } from './harness.js';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeStore, withStore, withEnv } from './memstore.js';
import { actorStore } from '../src/persons.js';
import {
  carryForwardAuthority, supersededStrikeSkipped, assessCitations,
  continuityAttestation, CLOSE_ATTESTATION, STANDING_FIELD_FORM, carriedForwardTipVersions
} from '../src/carry-forward-close.js';
import { botHandoffDoc, isBotTag } from '../src/session-graph.js';

process.env.MONGODB_URI = 'mongodb://in-memory.test/emet';
delete process.env.EMET_SOURCE_TAG;
delete process.env.EMET_SOURCE_TAGS;
delete process.env.EMET_RECORD_DOCS;
delete process.env.EMET_HANDOFF_DOC;
delete process.env.EMET_STATE_DOC;
delete process.env.EMET_TEMPLATE_MAP;

console.log('\n=== carry-forward close ===');

const OPENED = new Date('2026-09-30T11:03:13.967Z');
const LATER = new Date('2026-10-28T15:00:00.000Z');
const DOC = 'records/2026-10-28-overdue-sessions.md';
const MARKER = 'verbatim-kept-for-carry-forward';

function dataOf(result) {
  return JSON.parse(result.content[0].text).data;
}

function dispositionText(sessionId, kind, carried = 'records/later-continuity.md') {
  return [
    '## §1 DISPOSITION',
    '| session_id | opened_at | last_saved_at | disposition | reason | evidence | carried_forward_to | inserted_id |',
    '|---|---|---|---|---|---|---|---|',
    `| ${sessionId} | 2026-09-30T11:03:13.967Z | 2026-09-30T11:03:51.407Z | ${kind} | Checkpoint overdue as of 2026-10-28. A later close cannot match receipts. | overdue inventory as of 2026-10-28T07:30:00-04:00. | ${carried} | None — this row dispositions the session, not one transcript document. |`
  ].join('\n');
}

function seedSession(db, id, { kind = 'CARRIED_FORWARD', transcript = true, openedBy = null, carried } = {}) {
  db.col('emet_sessions').docs.push({
    _id: id, opened: true, closed: false, opened_at: OPENED, ...(openedBy ? { opened_by: openedBy } : {})
  });
  if (transcript) {
    db.col('transcripts').docs.push({
      session_id: id,
      channel: 'bound-host',
      exchange_count: 1,
      exchanges: [{
        exchange_index: 1,
        user_message: 'keep this',
        assistant_message: MARKER,
        timestamp: OPENED,
        source: 'bound-host'
      }]
    });
  }
  db.col('documents').docs.push(
    {
      doc_id: 'STATE.md', version: 12, updated_at: LATER, updated_by: 'bound-host',
      session_id: '2026-10-28_later-session', size: 10, content: 'board'
    },
    {
      doc_id: 'HANDOFF.md', version: 9, updated_at: new Date(LATER.getTime() + 60000), updated_by: 'bound-host',
      session_id: '2026-10-28_later-session', size: 10, content: 'handoff'
    },
    {
      doc_id: DOC,
      version: 1,
      updated_at: LATER,
      retired: false,
      content: dispositionText(id, kind, carried),
      conformance: { verdict: 'conforms', template: 'templates/SESSIONDISPOSITION.md' }
    }
  );
}

function citations(extra = {}) {
  return {
    disposition_doc: DOC,
    disposition_version: 1,
    citations: [
      { doc_id: 'HANDOFF.md', version: 9 },
      { doc_id: 'STATE.md', version: 12 }
    ],
    ...extra
  };
}

const go = (db, args, actor) => withStore(db, async () => {
  const { dispatchTool } = await import('../src/dispatch.js');
  const run = () => dispatchTool('emet_session_close', args, { dbManager: db, logger: null });
  return actor ? actorStore.run(actor, run) : run();
});

function transcriptCopy(db) {
  return JSON.parse(JSON.stringify(db.transcripts()));
}

const owner = {
  transport: 'http', personId: 'owner', ownerId: 'owner', clientId: 'login-owner',
  door: 'owner', sourceTag: 'bound-host', sourceBasis: 'login',
  authenticated: true, scopes: ['emet.write']
};

testGroup('authority is the credential, not a claim on the call', () => {
  test('stdio is the local owner, and a declared source is not', () => {
    assert.strictEqual(carryForwardAuthority(null, {}).basis, 'owner');
    const declared = carryForwardAuthority({
      transport: 'http', door: 'member', personId: 'ada', sourceBasis: 'declared',
      declaredTag: 'bound-host', sourceTag: 'bound-host'
    }, { sessionTag: 'bound-host' });
    assert.strictEqual(declared.ok, false);
    assert.match(declared.reason, /declared source/);
  });

  test('the owner door passes, and the opener credential passes', () => {
    assert.strictEqual(carryForwardAuthority(owner, {}).basis, 'owner');
    const writer = carryForwardAuthority({
      transport: 'http', door: 'member', personId: 'ada', clientId: 'login-ada',
      sourceTag: 'bound-host', sourceBasis: 'login', ownerId: 'owner'
    }, {
      sessionTag: 'bound-host',
      openedBy: { person_id: 'ada', client_id: 'login-ada', door: 'member' }
    });
    assert.strictEqual(writer.basis, 'writer');
    const keyOpener = carryForwardAuthority({
      transport: 'http', door: 'key', personId: 'key:intake-bot', clientId: 'subkey',
      sourceTag: 'intake-bot', sourceBasis: 'subkey', effectiveTag: 'intake-bot',
      keyId: 'abc', subkeyId: 'abc', ownerId: 'owner'
    }, {
      sessionTag: 'intake-bot',
      openedBy: { person_id: 'key:intake-bot', client_id: 'subkey', door: 'key', key_id: 'abc' }
    });
    assert.strictEqual(keyOpener.ok, true);
    assert.strictEqual(keyOpener.basis, 'writer');
    const otherKey = carryForwardAuthority({
      transport: 'http', door: 'key', personId: 'key:bound-host', clientId: 'subkey',
      sourceTag: 'bound-host', sourceBasis: 'subkey', effectiveTag: 'bound-host',
      keyId: 'def', ownerId: 'owner'
    }, {
      sessionTag: 'intake-bot',
      openedBy: { person_id: 'key:intake-bot', client_id: 'subkey', door: 'key', key_id: 'abc' }
    });
    assert.strictEqual(otherKey.ok, false);
    const keyIsNotOwner = carryForwardAuthority({
      transport: 'http', door: 'key', personId: 'owner', ownerId: 'owner', clientId: 'subkey',
      sourceTag: 'bound-host', sourceBasis: 'subkey', effectiveTag: 'bound-host', keyId: 'abc'
    }, { sessionTag: 'bound-host', openedBy: { person_id: 'ada', key_id: 'abc' } });
    assert.strictEqual(keyIsNotOwner.basis, null);
    const guest = carryForwardAuthority({
      transport: 'http', door: 'guest', personId: 'owner', ownerId: 'owner', sourceBasis: 'login', sourceTag: 'bound-host'
    }, {});
    assert.strictEqual(guest.ok, false);
  });
});

testGroup('a later continuity mismatch does not count as a blocked close', () => {
  test('store version ahead, written by another session, skips the cap', () => {
    const writers = new Map([['HANDOFF.md', '2026-10-28_later'], ['STATE.md', '2026-10-28_later']]);
    const problems = [
      'handoff: receipt says v3, store holds v9',
      'board STATE.md: receipt says v7, store holds v12'
    ];
    assert.strictEqual(supersededStrikeSkipped(problems, { writers, handoffDoc: 'HANDOFF.md', sessionBase: '2026-09-30_old' }), true);
  });

  test('a same-session version mismatch still counts', () => {
    const writers = new Map([['HANDOFF.md', '2026-09-30_old'], ['STATE.md', '2026-09-30_old']]);
    const problems = ['handoff: receipt says v3, store holds v9'];
    assert.strictEqual(supersededStrikeSkipped(problems, { writers, handoffDoc: 'HANDOFF.md', sessionBase: '2026-09-30_old' }), false);
  });

  test('a missing citation is not a later record', () => {
    assert.ok(assessCitations([], [], { requiredIds: ['HANDOFF.md', 'STATE.md'], anchorMs: 1 }).length);
    const docs = new Map([
      ['HANDOFF.md', { doc_id: 'HANDOFF.md', exists: true, version: 9, updated_at: LATER, session_id: '2026-10-28_later' }]
    ]);
    const missing = assessCitations(
      [{ doc_id: 'HANDOFF.md', version: 9 }],
      docs,
      { requiredIds: ['HANDOFF.md', 'STATE.md'], sessionBase: '2026-09-30_old', anchorMs: OPENED.getTime() }
    );
    assert.ok(missing.some((p) => /citation missing: STATE.md/.test(p)), JSON.stringify(missing));
  });
});

testGroup('happy carry-forward close', () => {
  test('the owner door closes the graph and keeps the transcript', async () => {
    const db = makeStore();
    const id = '2026-09-30_grok-inbox-triage';
    seedSession(db, id);
    const before = transcriptCopy(db);
    const closed = await go(db, { session_id: id, carry_forward: citations(), source: 'not-the-owner' }, owner);
    assert.ok(!closed.isError, JSON.stringify(closed).slice(0, 500));
    const data = dataOf(closed);
    assert.strictEqual(data.state, 'complete', JSON.stringify(data.missing));
    assert.strictEqual(data.carry_forward.authority, 'owner');
    assert.strictEqual(data.carry_forward.transcripts_deleted, false);
    assert.strictEqual(data.closed_recorded, true);
    const row = db.row(id);
    assert.strictEqual(row.closed, true);
    assert.strictEqual(row.closed_via, 'carry_forward');
    assert.strictEqual(row.carry_forward.disposition, 'CARRIED_FORWARD');
    assert.deepStrictEqual(transcriptCopy(db), before);
    assert.ok(transcriptCopy(db).some((doc) => doc.exchanges.some((ex) => ex.assistant_message === MARKER)));
    assert.ok(!db.writes.some((w) => /delete/.test(w) && /transcripts/.test(w)));
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
  });

  test('the opener credential closes, and a JSON carry_forward is read', async () => {
    const db = makeStore();
    const id = '2026-10-02_decisions-batch';
    const openedBy = { person_id: 'ada', client_id: 'login-ada', door: 'member' };
    seedSession(db, id, { openedBy });
    const writer = {
      transport: 'http', door: 'member', personId: 'ada', clientId: 'login-ada',
      sourceTag: 'bound-host', sourceBasis: 'login', ownerId: 'owner',
      authenticated: true, scopes: ['emet.write']
    };
    const before = transcriptCopy(db);
    const closed = await go(db, { session_id: id, carry_forward: JSON.stringify(citations()) }, writer);
    assert.strictEqual(dataOf(closed).state, 'complete', JSON.stringify(dataOf(closed).missing));
    assert.strictEqual(dataOf(closed).carry_forward.authority, 'writer');
    assert.strictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });
});

testGroup('refuse when the disposition or the citations are missing', () => {
  test('no disposition record, three times, does not close and does not count', async () => {
    const db = makeStore();
    const id = '2026-09-30_grok-inbox-triage';
    seedSession(db, id);
    const docs = db.col('documents').docs;
    const at = docs.findIndex((d) => d.doc_id === DOC);
    docs.splice(at, 1);
    const before = transcriptCopy(db);
    for (let n = 0; n < 3; n++) {
      const res = await go(db, { session_id: id, carry_forward: citations(), source: 'owner' }, owner);
      const data = dataOf(res);
      assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
      assert.match(data.missing.join('\n'), /no current conforming session-level disposition/);
      assert.notStrictEqual(data.state, 'escalate');
    }
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
  });

  test('a disposition without the later HANDOFF and STATE citations is refused', async () => {
    const db = makeStore();
    const id = '2026-09-30_grok-inbox-triage';
    seedSession(db, id);
    const before = transcriptCopy(db);
    const res = await go(db, {
      session_id: id,
      carry_forward: { disposition_doc: DOC, disposition_version: 1, citations: [] }
    }, owner);
    const data = dataOf(res);
    assert.strictEqual(data.state, 'refused');
    assert.match(data.missing.join('\n'), /citations/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
  });

  test('RETAINED_OPEN_CRITICAL and an inserted_id row do not close the session', async () => {
    const db = makeStore();
    const id = '2026-10-28_mb-main-chat-backfill-2026-10-26';
    seedSession(db, id, { kind: 'RETAINED_OPEN_CRITICAL' });
    const res = await go(db, { session_id: id, carry_forward: citations() }, owner);
    assert.strictEqual(dataOf(res).state, 'refused');
    assert.match(dataOf(res).missing.join('\n'), /RETAINED_OPEN_CRITICAL/);
    assert.notStrictEqual(db.row(id).closed, true);

    const only = makeStore();
    const inserted = '6ae1df09c4da08b2cadc1fb4';
    only.col('emet_sessions').docs.push({ _id: id, opened: true, opened_at: OPENED });
    only.col('transcripts').docs.push({
      _id: inserted, session_id: id, exchange_count: 1,
      exchanges: [{ exchange_index: 1, user_message: 'dup', assistant_message: MARKER, timestamp: OPENED }]
    });
    only.col('documents').docs.push(
      { doc_id: 'STATE.md', version: 12, updated_at: LATER, session_id: '2026-10-28_later-session' },
      { doc_id: 'HANDOFF.md', version: 9, updated_at: LATER, session_id: '2026-10-28_later-session' },
      {
        doc_id: DOC, version: 1, updated_at: LATER, retired: false,
        conformance: { verdict: 'conforms', template: 'templates/SESSIONDISPOSITION.md' },
        content: [
          '## §1 DISPOSITION',
          '| session_id | opened_at | last_saved_at | disposition | reason | evidence | carried_forward_to | inserted_id |',
          '|---|---|---|---|---|---|---|---|',
          `| ${id} | None — transcript row. | None — transcript row. | SUPERSEDED_BY_LATER_SESSION | Early save_transcript is a SUPERSEDED duplicate and is retained. | inserted_id ${inserted} has 8 exchanges and stays in the store. | ${id}_verbatim_part1 | ${inserted} |`
        ].join('\n')
      }
    );
    const before = transcriptCopy(only);
    const denied = await go(only, { session_id: id, carry_forward: citations() }, owner);
    assert.strictEqual(dataOf(denied).state, 'refused');
    assert.match(dataOf(denied).missing.join('\n'), /inserted_id/);
    assert.notStrictEqual(only.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(only), before);
  });

  test('a guest door that claims source owner is refused', async () => {
    const db = makeStore();
    const id = '2026-09-30_grok-inbox-triage';
    seedSession(db, id);
    const guest = {
      transport: 'http', door: 'guest', personId: 'guest-1', clientId: 'guest-client',
      sourceBasis: 'login', sourceTag: 'guest', authenticated: true, scopes: ['emet.write']
    };
    const res = await go(db, { session_id: id, carry_forward: citations(), source: 'owner' }, guest);
    assert.strictEqual(dataOf(res).state, 'refused');
    assert.match(dataOf(res).missing.join('\n'), /guest door/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
  });
});

testGroup('a normal receipt close still works, and the old path does not burn strikes', () => {
  test('matching receipts still complete and do not delete the transcript', async () => {
    const db = makeStore();
    const wall = Date.now();
    const id = '2026-10-28_same-session-close';
    db.col('emet_sessions').docs.push({ _id: id, opened: true, opened_at: new Date(wall - 3600000) });
    db.col('transcripts').docs.push({
      session_id: id, channel: 'test', exchange_count: 1,
      exchanges: [{ exchange_index: 1, user_message: 'hi', assistant_message: 'no local shell MCP. hello', timestamp: new Date(wall - 600000) }]
    });
    db.col('documents').docs.push(
      { doc_id: 'STATE.md', version: 7, updated_at: new Date(wall - 5 * 60000), updated_by: 'test', session_id: id, size: 10 },
      { doc_id: 'HANDOFF.md', version: 3, updated_at: new Date(wall - 60000), updated_by: 'test', session_id: id, size: 10 }
    );
    db.col('emet_episodic').docs.push({
      id: 42, timestamp: (wall - 10 * 60000) / 1000, importance: 0.5, metadata: { source: 'test' },
      source_session_id: id, source_exchange_end: 1
    });
    const before = transcriptCopy(db);
    const receipts = {
      working_docs: [], episodic_id: 42, board_doc: 'STATE.md', board_version: 7,
      transcript_session_id: id, transcript_parts: [id], transcript_exchanges: 1, handoff_version: 3
    };
    const closed = await go(db, { session_id: id, receipts, session_start: Math.floor((wall - 3600000) / 1000), source: 'test' });
    assert.strictEqual(dataOf(closed).state, 'complete', JSON.stringify(dataOf(closed).missing));
    assert.strictEqual(db.row(id).closed, true);
    assert.strictEqual(db.row(id).closed_via, undefined);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('a same-session version mismatch still counts, and the third escalates', async () => {
    const db = makeStore();
    const wall = Date.now();
    const id = '2026-10-28_same-session-mismatch';
    db.col('emet_sessions').docs.push({ _id: id, opened: true, opened_at: new Date(wall - 3600000) });
    db.col('transcripts').docs.push({
      session_id: id, channel: 'test', exchange_count: 1,
      exchanges: [{ exchange_index: 1, user_message: 'hi', assistant_message: 'kept', timestamp: new Date(wall - 600000) }]
    });
    db.col('documents').docs.push(
      { doc_id: 'STATE.md', version: 8, updated_at: new Date(wall - 5 * 60000), updated_by: 'test', session_id: id, size: 10 },
      { doc_id: 'HANDOFF.md', version: 4, updated_at: new Date(wall - 60000), updated_by: 'test', session_id: id, size: 10 }
    );
    db.col('emet_episodic').docs.push({
      id: 42, timestamp: (wall - 10 * 60000) / 1000, importance: 0.5,
      source_session_id: id, source_exchange_end: 1
    });
    const receipts = {
      working_docs: [], episodic_id: 42, board_doc: 'STATE.md', board_version: 7,
      transcript_session_id: id, transcript_parts: [id], transcript_exchanges: 1, handoff_version: 3
    };
    const args = { session_id: id, receipts, session_start: Math.floor((wall - 3600000) / 1000), source: 'test' };
    const first = dataOf(await go(db, args));
    assert.strictEqual(first.state, 'blocked', JSON.stringify(first.missing));
    assert.strictEqual(first.close_attempts.strike_skipped, undefined);
    assert.strictEqual(db.col('close_attempts').docs[0].blocked_count, 1);
    await go(db, args);
    const third = dataOf(await go(db, args));
    assert.strictEqual(third.state, 'escalate');
    assert.strictEqual(db.col('close_attempts').docs[0].blocked_count, 3);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.ok(db.transcripts().some((doc) => doc.exchanges.some((ex) => ex.assistant_message === 'kept')));
  });

  test('retrying the old path after HANDOFF and STATE moved does not count or escalate', async () => {
    const db = makeStore();
    const id = '2026-09-30_grok-inbox-triage';
    const start = Math.floor(OPENED.getTime() / 1000);
    db.col('emet_sessions').docs.push({ _id: id, opened: true, opened_at: OPENED });
    db.col('transcripts').docs.push({
      session_id: id, channel: 'bound-host', exchange_count: 1,
      exchanges: [{ exchange_index: 1, user_message: 'old', assistant_message: MARKER, timestamp: OPENED, source: 'bound-host' }]
    });
    db.col('documents').docs.push(
      { doc_id: 'STATE.md', version: 12, updated_at: new Date(LATER.getTime() - 60000), session_id: '2026-10-28_later-session', updated_by: 'bound-host', size: 10 },
      { doc_id: 'HANDOFF.md', version: 9, updated_at: LATER, session_id: '2026-10-28_later-session', updated_by: 'bound-host', size: 10 }
    );
    db.col('emet_episodic').docs.push({
      id: 42, timestamp: start + 30, importance: 0.5, metadata: { source: 'bound-host' },
      source_session_id: id, source_exchange_end: 1
    });
    db.col('close_attempts').docs.push({ base_session_id: id, blocked_count: 3 });
    const before = transcriptCopy(db);
    const receipts = {
      working_docs: [], episodic_id: 42, board_doc: 'STATE.md', board_version: 7,
      transcript_session_id: id, transcript_parts: [id], transcript_exchanges: 1, handoff_version: 3
    };
    for (let n = 0; n < 3; n++) {
      const data = dataOf(await go(db, { session_id: id, receipts, session_start: start, source: 'bound-host' }));
      assert.strictEqual(data.state, 'blocked', JSON.stringify(data.missing));
      assert.notStrictEqual(data.state, 'escalate');
      assert.strictEqual(data.close_attempts.strike_skipped, true);
      assert.strictEqual(data.close_attempts.blocked_count, 3);
    }
    assert.strictEqual(db.col('close_attempts').docs[0].blocked_count, 3);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('citing the later versions on the receipt path does not complete', async () => {
    const db = makeStore();
    const id = '2026-09-30_grok-inbox-triage';
    const start = Math.floor(OPENED.getTime() / 1000);
    db.col('emet_sessions').docs.push({ _id: id, opened: true, opened_at: OPENED });
    db.col('transcripts').docs.push({
      session_id: id, channel: 'bound-host', exchange_count: 1,
      exchanges: [{ exchange_index: 1, user_message: 'old', assistant_message: MARKER, timestamp: OPENED }]
    });
    db.col('documents').docs.push(
      { doc_id: 'STATE.md', version: 12, updated_at: new Date(LATER.getTime() - 60000), session_id: '2026-10-28_later-session', size: 10 },
      { doc_id: 'HANDOFF.md', version: 9, updated_at: LATER, session_id: '2026-10-28_later-session', size: 10 }
    );
    db.col('emet_episodic').docs.push({
      id: 42, timestamp: start + 30, importance: 0.5, source_session_id: id, source_exchange_end: 1
    });
    const before = transcriptCopy(db);
    const receipts = {
      working_docs: [], episodic_id: 42, board_doc: 'STATE.md', board_version: 12,
      transcript_session_id: id, transcript_parts: [id], transcript_exchanges: 1, handoff_version: 9
    };
    const data = dataOf(await go(db, { session_id: id, receipts, session_start: start }));
    assert.strictEqual(data.state, 'blocked', JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /carry_forward/);
    assert.strictEqual(data.close_attempts.strike_skipped, true);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });
});

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EARLIER = new Date('2026-09-01T00:00:00.000Z');

function replaceMarked(src, marker, line) {
  const lines = src.split('\n');
  const hits = [];
  lines.forEach((row, i) => { if (row.includes(marker)) hits.push(i); });
  assert.strictEqual(hits.length, 1, marker);
  lines[hits[0]] = line;
  return lines.join('\n');
}

async function loadMutant(name, marker, line) {
  const dir = path.join(ROOT, 'tests/.mutants');
  await fs.promises.mkdir(dir, { recursive: true });
  const src = fs.readFileSync(path.join(ROOT, 'src/carry-forward-close.js'), 'utf8');
  const out = replaceMarked(src, marker, line)
    .replaceAll("from './", "from '../../src/")
    .replaceAll("import('./", "import('../../src/");
  const file = path.join(dir, name);
  await fs.promises.writeFile(file, out);
  return import(pathToFileURL(file).href + `?t=${Date.now()}`);
}

testGroup('RED: carry_forward refusals are load-bearing', () => {
  test('CLOSED_NORMAL is refused, and a mutant that keeps only RETAINED_OPEN_CRITICAL closes it', async () => {
    const db = makeStore();
    const id = '2026-09-30_closed-normal';
    seedSession(db, id, { kind: 'CLOSED_NORMAL' });
    const before = transcriptCopy(db);
    const args = { session_id: id, carry_forward: citations() };
    const real = dataOf(await go(db, args, owner));
    assert.strictEqual(real.state, 'refused', JSON.stringify(real.missing));
    assert.match(real.missing.join('\n'), /CLOSED_NORMAL/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
    const mutant = await loadMutant(
      'closable-disposition.mjs',
      '// closable-disposition',
      "  if (exact.disposition === 'RETAINED_OPEN_CRITICAL') { // closable-disposition"
    );
    const leaked = await mutant.runCarryForwardClose(db, args);
    assert.strictEqual(leaked.state, 'complete', JSON.stringify(leaked.missing));
  });

  test('a citation that is not later than the session is refused, and a mutant that drops the check closes it', async () => {
    const db = makeStore();
    const id = '2026-09-30_early-citation';
    seedSession(db, id);
    for (const docId of ['STATE.md', 'HANDOFF.md']) db.doc(docId).updated_at = EARLIER;
    const before = transcriptCopy(db);
    const args = { session_id: id, carry_forward: citations() };
    const real = dataOf(await go(db, args, owner));
    assert.strictEqual(real.state, 'refused', JSON.stringify(real.missing));
    assert.match(real.missing.join('\n'), /not later than this session/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
    const mutant = await loadMutant(
      'citation-later.mjs',
      '// citation-later',
      '    if (false) { // citation-later'
    );
    const leaked = await mutant.runCarryForwardClose(db, args);
    assert.strictEqual(leaked.state, 'complete', JSON.stringify(leaked.missing));
  });

  test('the disposition doc and version in force are enforced, and a mutant that skips the match closes on a stale cite', async () => {
    const db = makeStore();
    const id = '2026-09-30_stale-disposition';
    seedSession(db, id);
    const before = transcriptCopy(db);
    const wrongVersion = { session_id: id, carry_forward: citations({ disposition_version: 99 }) };
    const wrongDoc = { session_id: id, carry_forward: citations({ disposition_doc: 'records/not-the-one.md' }) };
    const version = dataOf(await go(db, wrongVersion, owner));
    const doc = dataOf(await go(db, wrongDoc, owner));
    assert.strictEqual(version.state, 'refused', JSON.stringify(version.missing));
    assert.strictEqual(doc.state, 'refused', JSON.stringify(doc.missing));
    assert.match(version.missing.join('\n'), /v1/);
    assert.match(version.missing.join('\n'), new RegExp(DOC.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(doc.missing.join('\n'), /records\/not-the-one\.md/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
    const mutant = await loadMutant(
      'disposition-in-force.mjs',
      '// disposition-in-force',
      '  if (false) { // disposition-in-force'
    );
    const leaked = await mutant.runCarryForwardClose(db, wrongVersion);
    assert.strictEqual(leaked.state, 'complete', JSON.stringify(leaked.missing));
  });

  test('a stale HANDOFF or STATE citation version is refused, and a citever mutant that disables the check closes', async () => {
    const db = makeStore();
    const id = '2026-09-30_stale-citation';
    seedSession(db, id);
    const before = transcriptCopy(db);
    const args = {
      session_id: id,
      carry_forward: {
        ...citations(),
        citations: [
          { doc_id: 'HANDOFF.md', version: 3 },
          { doc_id: 'STATE.md', version: 7 }
        ]
      }
    };
    const real = dataOf(await go(db, args, owner));
    assert.strictEqual(real.state, 'refused', JSON.stringify(real.missing));
    assert.match(real.missing.join('\n'), /HANDOFF\.md says v3; the version in force is v9/);
    assert.match(real.missing.join('\n'), /STATE\.md says v7; the version in force is v12/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
    const mutant = await loadMutant(
      'citation-version.mjs',
      '// citation-version',
      '    if (false) { // citation-version'
    );
    const leaked = await mutant.runCarryForwardClose(db, args);
    assert.strictEqual(leaked.state, 'complete', JSON.stringify(leaked.missing));
  });

  test('a stale HANDOFF citation alone is refused, and a blocked-close count already stored does not move', async () => {
    const db = makeStore();
    const id = '2026-09-30_stale-handoff-only';
    seedSession(db, id);
    db.col('close_attempts').docs.push({ base_session_id: id, blocked_count: 2 });
    const before = transcriptCopy(db);
    const args = {
      session_id: id,
      carry_forward: {
        ...citations(),
        citations: [
          { doc_id: 'HANDOFF.md', version: 3 },
          { doc_id: 'STATE.md', version: 12 }
        ]
      }
    };
    const real = dataOf(await go(db, args, owner));
    assert.strictEqual(real.state, 'refused', JSON.stringify(real.missing));
    assert.match(real.missing.join('\n'), /HANDOFF\.md says v3; the version in force is v9/);
    assert.ok(!real.missing.some((line) => /STATE\.md says v/.test(line)), JSON.stringify(real.missing));
    assert.strictEqual(real.close_attempts.counted, false);
    assert.strictEqual(real.close_attempts.escalated, false);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    const attempts = db.col('close_attempts').docs;
    assert.strictEqual(attempts.length, 1);
    assert.strictEqual(attempts[0].blocked_count, 2);
  });
});

testGroup('a bot close cites the tag handoff', () => {
  const tag = 'note-bot';
  const canonical = `HANDOFF/${tag}.md`;
  const legacy = `bots/${tag}/HANDOFF.md`;
  const record = { EMET_RECORD_DOCS: legacy };

  function seedBot(db, id, handoffId) {
    seedSession(db, id, { openedBy: null });
    const transcript = db.transcripts().find((doc) => doc.session_id === id);
    transcript.channel = tag;
    transcript.exchanges[0].source = tag;
    if (handoffId) {
      db.col('documents').docs.push({
        doc_id: handoffId,
        version: 2,
        updated_at: LATER,
        updated_by: tag,
        session_id: '2026-10-28_later-session',
        size: 12,
        content: `# ${tag} handoff\n`,
        retired: false
      });
    }
  }

  function cite(handoffId, version = 2) {
    return {
      disposition_doc: DOC,
      disposition_version: 1,
      citations: [{ doc_id: handoffId, version }]
    };
  }

  test('citing HANDOFF/<tag>.md closes, and that id wins when both copies exist', async () => {
    const db = makeStore();
    const id = '2026-12-01_note-weekly-batch-1207';
    seedBot(db, id, canonical);
    db.col('documents').docs.push({
      doc_id: legacy, version: 1, updated_at: LATER, updated_by: tag,
      session_id: '2026-10-28_later-session', size: 8, content: 'old\n', retired: false
    });
    const closed = await withEnv(record, () => go(db, { session_id: id, carry_forward: cite(canonical) }, owner));
    assert.strictEqual(dataOf(closed).state, 'complete', JSON.stringify(dataOf(closed).missing));
    assert.strictEqual(dataOf(closed).carry_forward.authority, 'owner');
    assert.strictEqual(db.row(id).closed_via, 'carry_forward');
    const onlyOld = makeStore();
    const other = '2026-12-01_note-old-cite';
    seedBot(onlyOld, other, canonical);
    onlyOld.col('documents').docs.push({
      doc_id: legacy, version: 2, updated_at: LATER, updated_by: tag,
      session_id: '2026-10-28_later-session', size: 8, content: 'old\n', retired: false
    });
    const refused = await withEnv(record, () => go(onlyOld, { session_id: other, carry_forward: cite(legacy) }, owner));
    assert.strictEqual(dataOf(refused).state, 'refused');
    assert.match(dataOf(refused).missing.join('\n'), new RegExp(`citation missing: ${canonical.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.notStrictEqual(onlyOld.row(other).closed, true);
  });

  test('the legacy bots/ handoff still closes while it is the only copy', async () => {
    const db = makeStore();
    const id = '2026-12-01_note-legacy';
    seedBot(db, id, legacy);
    const closed = await withEnv(record, () => go(db, { session_id: id, carry_forward: cite(legacy) }, owner));
    assert.strictEqual(dataOf(closed).state, 'complete', JSON.stringify(dataOf(closed).missing));
    assert.strictEqual(db.row(id).closed, true);
    assert.strictEqual(db.row(id).closed_via, 'carry_forward');
  });

  test('slash tags never resolve to a bot handoff doc', async () => {
    await withEnv({ EMET_RECORD_DOCS: 'bots/foo/bar/HANDOFF.md' }, async () => {
      for (const bad of ['../etc', 'foo/bar', 'note/../intake', '']) {
        assert.strictEqual(await botHandoffDoc(bad), null, JSON.stringify(bad));
        assert.strictEqual(isBotTag(bad), false, JSON.stringify(bad));
      }
      assert.strictEqual(await botHandoffDoc('..'), 'HANDOFF/...md');
      assert.notStrictEqual(await botHandoffDoc('..'), 'HANDOFF.md');
    });
  });

  test('citing another tag handoff does not satisfy the close', async () => {
    const otherId = 'HANDOFF/intake-bot.md';
    const db = makeStore();
    const id = '2026-12-01_note-other-tag';
    seedBot(db, id, null);
    db.col('documents').docs.push({
      doc_id: otherId, version: 2, updated_at: LATER, updated_by: 'intake-bot',
      session_id: '2026-10-28_later-session', size: 12, content: '# intake handoff\n', retired: false
    });
    const before = transcriptCopy(db);
    const data = dataOf(await withEnv(record, () => go(db, { session_id: id, carry_forward: cite(otherId) }, owner)));
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /HANDOFF\/note-bot\.md/);
    assert.strictEqual(data.close_attempts.counted, false);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('citing another tag handoff is still refused when this tag handoff exists', async () => {
    const otherId = 'HANDOFF/intake-bot.md';
    const db = makeStore();
    const id = '2026-12-01_note-other-tag-both';
    seedBot(db, id, canonical);
    db.col('documents').docs.push({
      doc_id: otherId, version: 2, updated_at: LATER, updated_by: 'intake-bot',
      session_id: '2026-10-28_later-session', size: 12, content: '# intake handoff\n', retired: false
    });
    const before = transcriptCopy(db);
    const data = dataOf(await withEnv(record, () => go(db, { session_id: id, carry_forward: cite(otherId) }, owner)));
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /citation missing: HANDOFF\/note-bot\.md/);
    assert.strictEqual(data.close_attempts.counted, false);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('a slash tag takes the host path and citing HANDOFF/foo/bar.md does not close', async () => {
    const db = makeStore();
    const id = '2026-12-01_slash-tag';
    const slash = 'foo/bar';
    const slashDoc = 'HANDOFF/foo/bar.md';
    seedSession(db, id);
    const transcript = db.transcripts().find((doc) => doc.session_id === id);
    transcript.channel = slash;
    transcript.exchanges[0].source = slash;
    db.col('documents').docs.push({
      doc_id: slashDoc, version: 2, updated_at: LATER, updated_by: slash,
      session_id: '2026-10-28_later-session', size: 12, content: '# slash handoff\n', retired: false
    });
    const before = transcriptCopy(db);
    const data = dataOf(await withEnv({ EMET_RECORD_DOCS: `bots/${slash}/HANDOFF.md` }, () => go(db, {
      session_id: id, carry_forward: cite(slashDoc)
    }, owner)));
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /citation missing: HANDOFF\.md/);
    assert.match(data.missing.join('\n'), /citation missing: STATE\.md/);
    assert.strictEqual(data.close_attempts.counted, false);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  function shownHandoff(field) {
    const found = String(field || '').match(/(?:HANDOFF\/\S+?\.md|bots\/\S+?\/HANDOFF\.md)/);
    assert.ok(found, String(field));
    return found[0];
  }

  test('a follow-on carry_forward cites the id the close receipt showed', async () => {
    const cases = [
      { name: 'legacy only', handoffId: legacy },
      { name: 'canonical only', handoffId: canonical }
    ];
    for (const c of cases) {
      const db = makeStore();
      const id = `2026-12-01_shown-${c.name.replace(/\s+/g, '-')}`;
      seedBot(db, id, c.handoffId);
      const opened = dataOf(await withEnv(record, () => go(db, { session_id: id })));
      assert.notStrictEqual(opened.state, 'complete', `${c.name} ${JSON.stringify(opened.missing)}`);
      assert.notStrictEqual(db.row(id).closed, true, c.name);
      const shown = shownHandoff(opened.receipt_fields.handoff_doc);
      assert.strictEqual(shown, c.handoffId, c.name);
      const version = db.doc(shown).version;
      const before = transcriptCopy(db);
      const closed = dataOf(await withEnv(record, () => go(db, {
        session_id: id, carry_forward: cite(shown, version)
      }, owner)));
      assert.strictEqual(closed.state, 'complete', `${c.name} ${JSON.stringify(closed.missing)}`);
      assert.strictEqual(db.row(id).closed_via, 'carry_forward', c.name);
      assert.deepStrictEqual(transcriptCopy(db), before, c.name);
    }
  });

  test('when both handoffs exist the receipt shows the canonical id and the legacy citation is refused', async () => {
    const db = makeStore();
    const id = '2026-12-01_shown-both';
    seedBot(db, id, canonical);
    db.col('documents').docs.push({
      doc_id: legacy, version: 2, updated_at: LATER, updated_by: tag,
      session_id: '2026-10-28_later-session', size: 8, content: 'old\n', retired: false
    });
    const opened = dataOf(await withEnv(record, () => go(db, { session_id: id })));
    assert.strictEqual(shownHandoff(opened.receipt_fields.handoff_doc), canonical);
    const refused = dataOf(await withEnv(record, () => go(db, { session_id: id, carry_forward: cite(legacy) }, owner)));
    assert.match(refused.missing.join('\n'), /citation missing: HANDOFF\/note-bot\.md/);
    assert.notStrictEqual(db.row(id).closed, true);
  });

  test('missing both handoffs is refused and names the current id', async () => {
    const db = makeStore();
    const id = '2026-12-01_note-missing';
    seedBot(db, id, null);
    const before = transcriptCopy(db);
    const closed = await withEnv(record, () => go(db, { session_id: id, carry_forward: cite(canonical) }, owner));
    const data = dataOf(closed);
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /HANDOFF\/note-bot\.md/);
    assert.strictEqual(data.close_attempts.counted, false);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });
});

testGroup('a standing tip closes when this session wrote no working document', () => {
  const id = '2026-12-01_mb-tag-handoff-v1';
  const opened = new Date('2026-12-01T18:00:00.000Z');
  const tipAt = new Date('2026-12-01T12:00:00.000Z');
  const prior = '2026-12-01_emet-141-live';
  const record = 'records/2026-12-01-hub-tag-handoff-disposition.md';
  const named = 'HANDOFF.md v396 and STATE.md v645; nothing further needs carrying';

  function plant(db, { fact = null, factRetired = false, handoffVersion = 396, handoffAt = tipAt, carried = named } = {}) {
    seedSession(db, id, { carried });
    db.row(id).opened_at = opened;
    const transcript = db.transcripts().find((doc) => doc.session_id === id);
    transcript.exchanges[0].timestamp = opened;
    transcript.channel = 'hub-bot';
    transcript.exchanges[0].source = 'hub-bot';
    const handoff = db.doc('HANDOFF.md');
    handoff.version = handoffVersion;
    handoff.updated_at = handoffAt;
    handoff.session_id = prior;
    const board = db.doc('STATE.md');
    board.version = 645;
    board.updated_at = tipAt;
    board.session_id = prior;
    const disposition = db.doc(DOC);
    disposition.doc_id = record;
    disposition.session_id = id;
    disposition.content = dispositionText(id, 'CARRIED_FORWARD', carried);
    db.col('emet_episodic').docs.push({
      id: 926, timestamp: Math.floor(opened.getTime() / 1000) + 30, importance: 0.5,
      metadata: { source: 'hub-bot' },
      source_session_id: id, source_exchange_end: 1
    });
    if (fact) {
      db.col('documents').docs.push({
        doc_id: fact, version: 1, updated_at: opened, session_id: id, retired: factRetired, size: 20, content: 'a working note'
      });
    }
    return {
      carry_forward: {
        disposition_doc: record,
        disposition_version: 1,
        citations: [
          { doc_id: 'HANDOFF.md', version: 396 },
          { doc_id: 'STATE.md', version: 645 }
        ]
      }
    };
  }

  test('the live case closes by citing the current HANDOFF and STATE tips', async () => {
    const db = makeStore();
    const spec = plant(db);
    const before = transcriptCopy(db);
    const closed = await go(db, { session_id: id, ...spec }, owner);
    const data = dataOf(closed);
    assert.strictEqual(data.state, 'complete', JSON.stringify(data.missing));
    assert.strictEqual(data.carry_forward.closed, true);
    assert.strictEqual(db.row(id).closed, true);
    assert.strictEqual(db.row(id).closed_via, 'carry_forward');
    assert.ok(data.speak.some((line) => line.startsWith('Standing tip: HANDOFF.md v396, STATE.md v645')), JSON.stringify(data.speak));
    assert.match(data.instructions, /nothing further needs carrying/);
    assert.deepStrictEqual(transcriptCopy(db), before);
    assert.strictEqual(db.col('close_attempts').docs.length, 0);
  });

  test('the receipt close points at that same citation and does not complete', async () => {
    const db = makeStore();
    plant(db);
    const start = Math.floor(opened.getTime() / 1000);
    const receipts = {
      working_docs: [], episodic_id: 926, board_doc: 'STATE.md', board_version: 645,
      transcript_session_id: id, transcript_parts: [id], transcript_exchanges: 1, handoff_version: 396
    };
    const data = dataOf(await go(db, { session_id: id, receipts, session_start: start, source: 'hub-bot' }));
    assert.strictEqual(data.state, 'incomplete', JSON.stringify(data.missing));
    assert.notStrictEqual(db.row(id).closed, true);
    assert.match(data.missing.join('\n'), /HANDOFF\.md was not updated this session/);
    assert.match(data.missing.join('\n'), /STATE\.md was not updated this session/);
    assert.match(data.missing.join('\n'), /still the tip/);
    assert.match(data.missing.join('\n'), /nothing further needs carrying/);
    assert.match(data.instructions, /Close with carry_forward citing those tips/);
    assert.ok(!data.missing.some((line) => /Rewrite the handoff last/.test(line)), JSON.stringify(data.missing));
    const receiptText = `${data.instructions}\n${(data.speak || []).join('\n')}\n${(data.warnings || []).join('\n')}`;
    const hubField = 'HANDOFF.md v396 and STATE.md v645; nothing further needs carrying';
    assert.ok(receiptText.includes(`One valid field is: ${hubField}.`), receiptText);
    assert.ok(receiptText.includes('Any other text is refused'), receiptText);
    assert.ok(!/must name them and say nothing further needs carrying/.test(receiptText), receiptText);
    assert.ok(!receiptText.includes('HANDOFF.md v1 and STATE.md v2'), receiptText);
  });

  function shownField(text) {
    const found = /One valid field is: (.+?)\. Do not rewrite/.exec(text);
    assert.ok(found, text);
    return found[1];
  }

  test('following the shown field closes the hub session', async () => {
    const db = makeStore();
    plant(db);
    const start = Math.floor(opened.getTime() / 1000);
    const receipts = {
      working_docs: [], episodic_id: 926, board_doc: 'STATE.md', board_version: 645,
      transcript_session_id: id, transcript_parts: [id], transcript_exchanges: 1, handoff_version: 396
    };
    const openedClose = dataOf(await go(db, { session_id: id, receipts, session_start: start, source: 'hub-bot' }));
    const field = shownField(`${openedClose.instructions}\n${openedClose.speak.join('\n')}`);
    db.doc(record).content = dispositionText(id, 'CARRIED_FORWARD', field);
    const versions = carriedForwardTipVersions(field);
    const closed = dataOf(await go(db, {
      session_id: id,
      carry_forward: {
        disposition_doc: record,
        disposition_version: 1,
        citations: [...versions].map(([doc_id, version]) => ({ doc_id, version }))
      }
    }, owner));
    assert.strictEqual(closed.state, 'complete', JSON.stringify(closed.missing));
    assert.strictEqual(db.row(id).closed, true);
  });

  test('a stale citation is refused when a newer tip exists', async () => {
    const db = makeStore();
    const spec = plant(db, { handoffVersion: 397, handoffAt: new Date('2026-12-01T20:00:00.000Z') });
    const before = transcriptCopy(db);
    const data = dataOf(await go(db, { session_id: id, ...spec }, owner));
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /HANDOFF\.md says v396; the version in force is v397/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('a session that wrote a working document cannot cite the earlier tip', async () => {
    const db = makeStore();
    const spec = plant(db, { fact: 'threads/mb-tag-note.md' });
    const before = transcriptCopy(db);
    const data = dataOf(await go(db, { session_id: id, ...spec }, owner));
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /not later than this session/);
    assert.match(data.missing.join('\n'), /threads\/mb-tag-note\.md/);
    assert.match(data.missing.join('\n'), /does not record/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    const start = Math.floor(opened.getTime() / 1000);
    const receipts = {
      working_docs: ['threads/mb-tag-note.md'], episodic_id: 926, board_doc: 'STATE.md', board_version: 645,
      transcript_session_id: id, transcript_parts: [id], transcript_exchanges: 1, handoff_version: 396
    };
    const receipt = dataOf(await go(db, { session_id: id, receipts, session_start: start, source: 'hub-bot' }));
    assert.notStrictEqual(receipt.state, 'complete', JSON.stringify(receipt.missing));
    assert.match(receipt.missing.join('\n'), /Do not cite it with carry_forward/);
    assert.match(receipt.missing.join('\n'), /threads\/mb-tag-note\.md/);
  });

  test('a bot incomplete close shows that tag handoff and not the hub example', async () => {
    const tag = 'note-bot';
    const canonical = `HANDOFF/${tag}.md`;
    const botId = '2026-12-01_note-standing-tip';
    const db = makeStore();
    seedSession(db, botId, { carried: `${canonical} v2; nothing further needs carrying` });
    db.row(botId).opened_at = opened;
    const transcript = db.transcripts().find((doc) => doc.session_id === botId);
    transcript.channel = tag;
    transcript.exchanges[0].source = tag;
    transcript.exchanges[0].timestamp = opened;
    db.col('documents').docs.push({
      doc_id: canonical, version: 2, updated_at: tipAt, updated_by: tag,
      session_id: prior, size: 12, content: `# ${tag} handoff\n`, retired: false
    });
    db.col('emet_episodic').docs.push({
      id: 77, timestamp: Math.floor(opened.getTime() / 1000) + 20, importance: 0.5,
      metadata: { source: tag }, source_session_id: botId, source_exchange_end: 1
    });
    const start = Math.floor(opened.getTime() / 1000);
    const receipts = {
      working_docs: [], episodic_id: 77, handoff_doc: canonical, handoff_version: 2,
      transcript_session_id: botId, transcript_parts: [botId], transcript_exchanges: 1
    };
    const env = { EMET_RECORD_DOCS: `bots/${tag}/HANDOFF.md` };
    const data = dataOf(await withEnv(env, () => go(db, { session_id: botId, receipts, session_start: start, source: tag })));
    assert.notStrictEqual(data.state, 'complete', JSON.stringify(data.missing));
    const text = `${data.instructions}\n${(data.speak || []).join('\n')}\n${(data.warnings || []).join('\n')}`;
    const field = shownField(text);
    assert.equal(field, `${canonical} v2; nothing further needs carrying`);
    assert.ok(!text.includes('HANDOFF.md v1 and STATE.md v2'), text);
    assert.ok(!/HANDOFF\.md v\d+/.test(field), field);
    assert.ok(!/STATE\.md v\d+/.test(field), field);
    const before = transcriptCopy(db);
    db.doc(DOC).content = dispositionText(botId, 'CARRIED_FORWARD', field);
    const versions = carriedForwardTipVersions(field);
    const closed = dataOf(await withEnv(env, () => go(db, {
      session_id: botId,
      carry_forward: {
        disposition_doc: DOC,
        disposition_version: 1,
        citations: [...versions].map(([doc_id, version]) => ({ doc_id, version }))
      }
    }, owner)));
    assert.strictEqual(closed.state, 'complete', JSON.stringify(closed.missing));
    assert.strictEqual(db.row(botId).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('a bot cites its own standing handoff and still cannot cite the main records', async () => {
    const tag = 'note-bot';
    const canonical = `HANDOFF/${tag}.md`;
    const botId = '2026-12-01_note-standing-tip';
    const db = makeStore();
    const botCarried = `${canonical} v2; nothing further needs carrying`;
    seedSession(db, botId, { carried: botCarried });
    db.row(botId).opened_at = opened;
    const transcript = db.transcripts().find((doc) => doc.session_id === botId);
    transcript.channel = tag;
    transcript.exchanges[0].source = tag;
    transcript.exchanges[0].timestamp = opened;
    for (const docId of ['HANDOFF.md', 'STATE.md']) {
      const doc = db.doc(docId);
      doc.updated_at = tipAt;
      doc.session_id = prior;
    }
    db.col('documents').docs.push({
      doc_id: canonical, version: 2, updated_at: tipAt, updated_by: tag,
      session_id: prior, size: 12, content: `# ${tag} handoff\n`, retired: false
    });
    const disposition = db.doc(DOC);
    disposition.content = dispositionText(botId, 'CARRIED_FORWARD', botCarried);
    const env = { EMET_RECORD_DOCS: `bots/${tag}/HANDOFF.md` };
    const closed = await withEnv(env, () => go(db, {
      session_id: botId,
      carry_forward: {
        disposition_doc: DOC,
        disposition_version: 1,
        citations: [{ doc_id: canonical, version: 2 }]
      }
    }, owner));
    assert.strictEqual(dataOf(closed).state, 'complete', JSON.stringify(dataOf(closed).missing));
    assert.strictEqual(db.row(botId).closed, true);
    const mains = makeStore();
    seedSession(mains, botId, { carried: 'HANDOFF.md v9 and STATE.md v12' });
    mains.row(botId).opened_at = opened;
    const mainTranscript = mains.transcripts().find((doc) => doc.session_id === botId);
    mainTranscript.channel = tag;
    mainTranscript.exchanges[0].source = tag;
    for (const docId of ['HANDOFF.md', 'STATE.md']) {
      const doc = mains.doc(docId);
      doc.updated_at = tipAt;
      doc.session_id = prior;
    }
    const dispositionMain = mains.doc(DOC);
    dispositionMain.content = dispositionText(botId, 'CARRIED_FORWARD', 'HANDOFF.md v9 and STATE.md v12');
    const refused = await withEnv(env, () => go(mains, { session_id: botId, carry_forward: citations() }, owner));
    assert.strictEqual(dataOf(refused).state, 'refused', JSON.stringify(dataOf(refused).missing));
    assert.match(dataOf(refused).missing.join('\n'), /main record this bot session does not cite/);
    assert.notStrictEqual(mains.row(botId).closed, true);
  });

  async function refusedCarry(carried) {
    const db = makeStore();
    const spec = plant(db, { carried });
    const before = transcriptCopy(db);
    const data = dataOf(await go(db, { session_id: id, ...spec }, owner));
    return { db, data, before };
  }

  test('versions alone are refused until the cell is only the citations and the sentence', async () => {
    const { db, data, before } = await refusedCarry('HANDOFF.md v396 and STATE.md v645');
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.ok(data.missing.includes(STANDING_FIELD_FORM), JSON.stringify(data.missing));
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('an except clause is refused', async () => {
    const { db, data, before } = await refusedCarry('HANDOFF.md v396 and STATE.md v645; nothing further needs carrying except the note');
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.ok(data.missing.includes(STANDING_FIELD_FORM), JSON.stringify(data.missing));
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('a negation before the sentence is refused', async () => {
    const { db, data, before } = await refusedCarry('it is not true that nothing further needs carrying; HANDOFF.md v396 and STATE.md v645');
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.ok(data.missing.includes(STANDING_FIELD_FORM), JSON.stringify(data.missing));
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('a negation after the sentence is refused', async () => {
    const { db, data, before } = await refusedCarry('HANDOFF.md v396 and STATE.md v645; nothing further needs carrying is not true');
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.ok(data.missing.includes(STANDING_FIELD_FORM), JSON.stringify(data.missing));
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('extra prose around the sentence is refused', async () => {
    const { db, data, before } = await refusedCarry('HANDOFF.md v396 and STATE.md v645; nothing further needs carrying. See the transcript.');
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.ok(data.missing.includes(STANDING_FIELD_FORM), JSON.stringify(data.missing));
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('both citation orders close when the field is only the citations and the sentence', async () => {
    for (const carried of [
      'HANDOFF.md v396 and STATE.md v645; nothing further needs carrying',
      'nothing further needs carrying; HANDOFF.md v396, STATE.md v645'
    ]) {
      const db = makeStore();
      const spec = plant(db, { carried });
      const before = transcriptCopy(db);
      const data = dataOf(await go(db, { session_id: id, ...spec }, owner));
      assert.strictEqual(data.state, 'complete', `${carried} ${JSON.stringify(data.missing)}`);
      assert.strictEqual(db.row(id).closed, true);
      assert.deepStrictEqual(transcriptCopy(db), before);
    }
  });

  test('an extra citation besides the required tips is refused', async () => {
    const { db, data, before } = await refusedCarry('HANDOFF.md v396 and STATE.md v645 and GHOST.md v1; nothing further needs carrying');
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.ok(data.missing.includes(STANDING_FIELD_FORM), JSON.stringify(data.missing));
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('a duplicate citation is refused', async () => {
    const { db, data, before } = await refusedCarry('HANDOFF.md v396 and HANDOFF.md v396 and STATE.md v645; nothing further needs carrying');
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.ok(data.missing.includes(STANDING_FIELD_FORM), JSON.stringify(data.missing));
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('the phrase alone, with no version tokens, is not an attestation-only refusal', async () => {
    const db = makeStore();
    const spec = plant(db, { carried: 'nothing further needs carrying' });
    const before = transcriptCopy(db);
    const data = dataOf(await go(db, { session_id: id, ...spec }, owner));
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.ok(!data.missing.includes(STANDING_FIELD_FORM), JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /not later than this session/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('a retired working document this session wrote still blocks the standing tip', async () => {
    const db = makeStore();
    const spec = plant(db, { fact: 'threads/retired-note.md', factRetired: true });
    const before = transcriptCopy(db);
    const data = dataOf(await go(db, { session_id: id, ...spec }, owner));
    assert.strictEqual(data.state, 'refused', JSON.stringify(data.missing));
    assert.match(data.missing.join('\n'), /threads\/retired-note\.md/);
    assert.match(data.missing.join('\n'), /does not record/);
    assert.notStrictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
    const start = Math.floor(opened.getTime() / 1000);
    const receipts = {
      working_docs: [], episodic_id: 926, board_doc: 'STATE.md', board_version: 645,
      transcript_session_id: id, transcript_parts: [id], transcript_exchanges: 1, handoff_version: 396
    };
    const receipt = dataOf(await go(db, { session_id: id, receipts, session_start: start, source: 'hub-bot' }));
    assert.notStrictEqual(receipt.state, 'complete', JSON.stringify(receipt.missing));
    assert.match(receipt.missing.join('\n'), /Do not cite it with carry_forward/);
    assert.match(receipt.missing.join('\n'), /threads\/retired-note\.md/);
  });

  test('a retired records/ row stamped by this session does not block the standing close', async () => {
    const db = makeStore();
    const spec = plant(db);
    db.col('documents').docs.push({
      doc_id: 'records/retired-scratch.md', version: 1, updated_at: opened, session_id: id,
      retired: true, size: 8, content: 'retired disposition scratch'
    });
    const before = transcriptCopy(db);
    const data = dataOf(await go(db, { session_id: id, ...spec }, owner));
    assert.strictEqual(data.state, 'complete', JSON.stringify(data.missing));
    assert.strictEqual(db.row(id).closed, true);
    assert.deepStrictEqual(transcriptCopy(db), before);
  });

  test('the close gate is on the statechart page', async () => {
    const { statechartBody } = await import('../src/access-statechart.js');
    const html = statechartBody();
    assert.match(html, /Session close gate/);
    assert.match(html, /standing tip/);
    assert.match(html, /does not cite the main records/);
  });
});

testGroup('continuity attestation', () => {
  test('the standing-tip phrase is present and is not itself a contradiction', () => {
    assert.deepStrictEqual(continuityAttestation(CLOSE_ATTESTATION), { present: true, contradicted: false });
    assert.deepStrictEqual(continuityAttestation('Nothing   Further\nNeeds Carrying'), { present: true, contradicted: false });
    assert.strictEqual(CLOSE_ATTESTATION.includes('still needs carrying'), false);
    assert.strictEqual(CLOSE_ATTESTATION.includes('still need carrying'), false);
    assert.strictEqual(CLOSE_ATTESTATION.includes('everything still needs carrying'), false);
    assert.strictEqual(CLOSE_ATTESTATION.includes('facts remain'), false);
    assert.strictEqual(CLOSE_ATTESTATION.includes('facts still remain'), false);
    assert.strictEqual(CLOSE_ATTESTATION.includes('needs to be carried'), false);
  });

  test('a contradiction is seen with or without the phrase, and a non-string is neither', () => {
    assert.deepStrictEqual(
      continuityAttestation('nothing further needs carrying. everything still needs carrying into the next handoff.'),
      { present: true, contradicted: true }
    );
    assert.deepStrictEqual(continuityAttestation('facts remain'), { present: false, contradicted: true });
    assert.deepStrictEqual(continuityAttestation('needs to be carried'), { present: false, contradicted: true });
    assert.deepStrictEqual(continuityAttestation(null), { present: false, contradicted: false });
    assert.deepStrictEqual(continuityAttestation(undefined), { present: false, contradicted: false });
  });
});

summary('carry-forward close');
