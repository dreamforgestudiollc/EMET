/**
 * EMET-DOC-025 stays the default. An owner door, or a writer approval the owner
 * already granted, may condense when condense_approved is true and the reason
 * is not empty. A sub-key without that approval is still refused.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, testGroup, summary } from './harness.js';
import { makeStore, withStore, withEnv } from './memstore.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.EMET_HUB_TAG = 'hub-bot';
const REASON = 'shrink the handoff to the current punch list';
const BIG = `Handoff\n${'x'.repeat(400)}`;
const SHORT = 'Punch list\n- one open item\n';

const owner = {
  transport: 'http',
  authenticated: true,
  personId: 'owner',
  ownerId: 'owner',
  clientId: 'owner-client',
  sourceTag: 'owner',
  sourceBasis: 'login',
  door: 'owner'
};

const bot = {
  transport: 'http',
  authenticated: true,
  personId: 'owner',
  ownerId: 'owner',
  clientId: 'bot-client',
  sourceTag: 'second-bot',
  effectiveTag: 'second-bot',
  sourceBasis: 'subkey',
  door: 'key',
  subkeyId: 'key-1'
};

const passwordHub = {
  transport: 'http',
  authenticated: true,
  personId: 'owner',
  ownerId: 'owner',
  clientId: 'owner-client',
  sourceTag: 'hub-bot',
  sourceBasis: 'login',
  door: 'owner'
};

const HUB_ENV = {
  EMET_HUB_TAG: 'hub-bot',
  EMET_SOURCE_TAGS: 'hub-bot,owner,project-host'
};

function approvalRow(id, extra = {}) {
  return {
    _id: id,
    request_id: id,
    client_id: 'bot-client',
    claimed_tag: 'second-bot',
    doc_id: 'HANDOFF.md',
    status: 'approved',
    issued: true,
    decider: 'owner',
    deleted: false,
    retained: true,
    history: [{ step: 'decide', decision: 'approve', decider: 'owner', at: '2026-11-27T00:00:00.000Z' }],
    ...extra
  };
}

console.log('\n=== owner-approved condense ===');

testGroup('the floor', () => {
  test('a shorter write is still refused', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const db = makeStore();
    await withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      await assert.rejects(
        () => writeDoc('HANDOFF.md', SHORT, 'project-host', null, null, {
          supersedes: 1, reason: REASON, session_id: 's1'
        }),
        (err) => {
          assert.strictEqual(err.emetCode, 'EMET-DOC-025');
          assert.match(err.message, /Condensing below half is not done on the EMET server/);
          return true;
        }
      );
      assert.strictEqual(db.doc('HANDOFF.md').content, BIG);
      assert.strictEqual(db.collection('documents_history').docs.length, 0);
    });
  });

  test('a bot sub-key with the flag is still refused', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const db = makeStore();
    await withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      await actorStore.run(bot, () => assert.rejects(
        () => writeDoc('HANDOFF.md', SHORT, 'second-bot', null, null, {
          supersedes: 1, reason: REASON, session_id: 's-bot', condense_approved: true
        }),
        (err) => {
          assert.strictEqual(err.emetCode, 'EMET-DOC-025');
          assert.match(err.message, /Nothing was written/);
          return true;
        }
      ));
      assert.strictEqual(db.doc('HANDOFF.md').content, BIG);
    });
  });

  test('the owner password does not let the hub tag condense', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const db = makeStore();
    await withEnv(HUB_ENV, () => withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      await actorStore.run(passwordHub, () => assert.rejects(
        () => writeDoc('HANDOFF.md', SHORT, 'hub-bot', null, null, {
          supersedes: 1, reason: REASON, session_id: 's-hub', condense_approved: true
        }),
        (err) => {
          assert.strictEqual(err.emetCode, 'EMET-DOC-025');
          assert.match(err.message, /Nothing was written/);
          return true;
        }
      ));
      const live = db.doc('HANDOFF.md');
      assert.strictEqual(live.version, 1);
      assert.strictEqual(live.content, BIG);
      assert.ok(!live.condense);
    }));
  });

  test('a missing reason is refused', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const db = makeStore();
    await withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      await actorStore.run(owner, () => assert.rejects(
        () => writeDoc('HANDOFF.md', SHORT, 'owner', null, null, {
          supersedes: 1, session_id: 's-owner', condense_approved: true
        }),
        (err) => {
          assert.strictEqual(err.emetCode, 'EMET-DOC-090');
          assert.match(err.message, /needs a reason/);
          assert.match(err.message, /Nothing was written/);
          return true;
        }
      ));
      assert.strictEqual(db.doc('HANDOFF.md').content, BIG);
    });
  });
});

testGroup('an approved condense', () => {
  test('the owner door writes the short revision and keeps the prior text', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { digest } = await import('../src/aleph.js');
    const { actorStore } = await import('../src/persons.js');
    const { AuditOperation } = await import('../src/logger.js');
    const db = makeStore();
    const audits = [];
    const logger = {
      debug() {},
      info() {},
      warn() {},
      error() {},
      audit(op, details) { audits.push({ op, details }); }
    };
    await withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      const priorSha = db.doc('HANDOFF.md').sha256;
      const receipt = await actorStore.run(owner, () => writeDoc('HANDOFF.md', SHORT, 'owner', null, logger, {
        supersedes: 1,
        reason: REASON,
        session_id: 's-owner',
        condense_approved: true,
        archive_doc: 'HANDOFF-ARCHIVE-2026-11b.md'
      }));
      assert.strictEqual(receipt.verified, true);
      assert.strictEqual(receipt.condensed, true);
      assert.strictEqual(receipt.sha256, digest(SHORT));
      assert.match(receipt.condense_note, /documents_history/);
      const live = db.doc('HANDOFF.md');
      assert.strictEqual(live.content, SHORT);
      assert.strictEqual(live.sha256, digest(SHORT));
      assert.strictEqual(live.condense.reason, REASON);
      assert.strictEqual(live.condense.approver, 'owner');
      assert.strictEqual(live.condense.basis, 'owner-door');
      assert.strictEqual(live.condense.prior_size, BIG.length);
      assert.strictEqual(live.condense.prior_sha256, priorSha);
      assert.strictEqual(live.condense.new_size, SHORT.length);
      assert.strictEqual(live.condense.new_sha256, digest(SHORT));
      assert.strictEqual(live.condense.archive_doc, 'HANDOFF-ARCHIVE-2026-11b.md');
      const kept = db.collection('documents_history').docs.find((row) => row.doc_id === 'HANDOFF.md' && row.version === 1);
      assert.strictEqual(kept.content, BIG);
      assert.strictEqual(kept.sha256, priorSha);
      const episode = db.collection('emet_episodic').docs.find((row) => row.id === receipt.episodic_id);
      assert.ok(episode, 'episodic note was stored');
      assert.match(episode.content, /Condensed HANDOFF.md/);
      assert.match(episode.content, new RegExp(String(BIG.length)));
      assert.strictEqual(episode.metadata.custom.reason, REASON);
      assert.strictEqual(episode.metadata.custom.approver, 'owner');
      assert.strictEqual(episode.metadata.custom.prior_sha256, priorSha);
      assert.strictEqual(episode.metadata.custom.new_sha256, digest(SHORT));
      assert.strictEqual(episode.sha256, digest(episode.content));
      const saved = audits.find((row) => row.op === AuditOperation.MEMORY_SAVE);
      const condensed = audits.find((row) => row.op === AuditOperation.DOCUMENT_CONDENSE);
      assert.ok(saved, 'episodic save is audited');
      assert.ok(condensed, 'condense audit is recorded');
      assert.strictEqual(condensed.details.prior_size, BIG.length);
      assert.strictEqual(condensed.details.new_sha256, digest(SHORT));
    });
  });

  test('a failed live write does not leave a condensed episode', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const db = makeStore();
    await withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      const docs = db.collection('documents');
      const orig = docs.updateOne.bind(docs);
      docs.updateOne = async (q, u, o) => {
        if (u && u.$set && u.$set.content === SHORT) throw new Error('live write refused');
        return orig(q, u, o);
      };
      await actorStore.run(owner, () => assert.rejects(
        () => writeDoc('HANDOFF.md', SHORT, 'owner', null, null, {
          supersedes: 1, reason: REASON, session_id: 's-owner', condense_approved: true
        }),
        /live write refused/
      ));
      assert.strictEqual(db.doc('HANDOFF.md').content, BIG);
      const notes = db.collection('emet_episodic').docs.filter((row) => /Condensed/.test(String(row.content || '')));
      assert.strictEqual(notes.length, 0);
    });
  });

  test('a bot with a granted writer approval can condense the named document', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const { _resetWriterApprovalsForTests } = await import('../src/writer-approval.js');
    _resetWriterApprovalsForTests();
    const id = 'wr-0123456789abcdef';
    const db = makeStore();
    await db.collection('emet_writer_approvals').insertOne(approvalRow(id));
    await withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      const receipt = await actorStore.run(bot, () => writeDoc('HANDOFF.md', SHORT, 'second-bot', null, null, {
        supersedes: 1,
        reason: REASON,
        session_id: 's-bot',
        condense_approved: true,
        writer_approval_id: id
      }));
      assert.strictEqual(receipt.verified, true);
      assert.strictEqual(receipt.condense.basis, 'writer-approval');
      assert.strictEqual(receipt.condense.approver, 'owner');
      assert.strictEqual(receipt.condense.writer_approval_id, id);
      const kept = db.collection('documents_history').docs.find((row) => row.doc_id === 'HANDOFF.md');
      assert.strictEqual(kept.content, BIG);
    });
  });

  test('the hub condenses HANDOFF only with a writer approval for that document', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const { _resetWriterApprovalsForTests } = await import('../src/writer-approval.js');
    _resetWriterApprovalsForTests();
    const id = 'wr-abcdef0123456789';
    const db = makeStore();
    await db.collection('emet_writer_approvals').insertOne(approvalRow(id, {
      client_id: 'owner-client',
      claimed_tag: 'hub-bot',
      doc_id: 'HANDOFF.md'
    }));
    await withEnv(HUB_ENV, () => withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      const receipt = await actorStore.run(passwordHub, () => writeDoc('HANDOFF.md', SHORT, 'hub-bot', null, null, {
        supersedes: 1,
        reason: REASON,
        session_id: 's-hub',
        condense_approved: true,
        writer_approval_id: id
      }));
      assert.strictEqual(receipt.verified, true);
      assert.strictEqual(receipt.condense.basis, 'writer-approval');
      assert.strictEqual(receipt.condense.writer_approval_id, id);
      assert.strictEqual(db.collection('documents_history').docs.find((row) => row.doc_id === 'HANDOFF.md').content, BIG);
    }));
  });

  test('a writer approval does not condense a document it does not name', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const { _resetWriterApprovalsForTests } = await import('../src/writer-approval.js');
    _resetWriterApprovalsForTests();
    const id = 'wr-0011223344556677';
    const db = makeStore();
    await db.collection('emet_writer_approvals').insertOne(approvalRow(id, { doc_id: 'HANDOFF.md' }));
    await withEnv({ EMET_RECORD_DOCS: 'NOTES.md' }, () => withStore(db, async () => {
      await writeDoc('NOTES.md', BIG, 'project-host', null, null, { session_id: 's1' });
      await actorStore.run(bot, () => assert.rejects(
        () => writeDoc('NOTES.md', SHORT, 'second-bot', null, null, {
          supersedes: 1, reason: REASON, session_id: 's-bot', condense_approved: true, writer_approval_id: id
        }),
        (err) => {
          assert.strictEqual(err.emetCode, 'EMET-DOC-090');
          assert.match(err.message, /not valid/);
          return true;
        }
      ));
      assert.strictEqual(db.doc('NOTES.md').content, BIG);
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      const bare = 'wr-fedcba9876543210';
      await db.collection('emet_writer_approvals').insertOne(approvalRow(bare, { doc_id: null }));
      await actorStore.run(bot, () => assert.rejects(
        () => writeDoc('HANDOFF.md', SHORT, 'second-bot', null, null, {
          supersedes: 1, reason: REASON, session_id: 's-bot', condense_approved: true, writer_approval_id: bare
        }),
        (err) => {
          assert.strictEqual(err.emetCode, 'EMET-DOC-090');
          return true;
        }
      ));
    }));
  });

  test('an approval that is not granted yet is refused', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const { _resetWriterApprovalsForTests } = await import('../src/writer-approval.js');
    _resetWriterApprovalsForTests();
    const id = 'wr-abcdefabcdefabcd';
    const db = makeStore();
    await db.collection('emet_writer_approvals').insertOne(approvalRow(id, { status: 'validated', issued: false }));
    await withStore(db, async () => {
      await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
      await actorStore.run(bot, () => assert.rejects(
        () => writeDoc('HANDOFF.md', SHORT, 'second-bot', null, null, {
          supersedes: 1, reason: REASON, session_id: 's-bot', condense_approved: true, writer_approval_id: id
        }),
        (err) => {
          assert.strictEqual(err.emetCode, 'EMET-DOC-090');
          assert.match(err.message, /has not approved/);
          return true;
        }
      ));
      assert.strictEqual(db.doc('HANDOFF.md').content, BIG);
    });
  });
});

testGroup('the owner grants the named condense', () => {
  test('owner chooser approve over HTTP lets the hub shorten HANDOFF.md and mints no code', async () => {
    const express = (await import('express')).default;
    const { ApproveThrottle } = await import('../src/approve-throttle.js');
    const { mountChooser } = await import('../src/chooser.js');
    const { createOwnerGate } = await import('../src/owner-session.js');
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const { prepareWriterRequest, getWriterRequest, _resetWriterApprovalsForTests } = await import('../src/writer-approval.js');
    _resetWriterApprovalsForTests();
    const db = makeStore();
    const mb = {
      transport: 'http',
      authenticated: true,
      sourceBasis: 'login',
      sourceTag: 'hub-bot',
      personId: 'owner',
      ownerId: 'owner',
      clientId: 'mb-client',
      grantId: 'mbgrant00000000000001'
    };
    const prepared = await prepareWriterRequest(db, 'emet_', mb, {
      client: 'owner-client',
      claimed_tag: 'hub-bot',
      tag: 'hub-bot',
      door: 'member',
      reason: REASON,
      correlation_id: 'abc123abc123abc1',
      doc_id: 'HANDOFF.md'
    });
    assert.equal(prepared.status, 'validated');
    assert.equal(prepared.doc_id, 'HANDOFF.md');
    const gate = createOwnerGate({
      checkPassphrase: (input) => input === 'owner-secret-value',
      throttle: new ApproveThrottle()
    });
    const app = express();
    mountChooser(app, { gate, ownerId: 'owner', db: () => db, prefix: 'emet_' });
    const server = await new Promise((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const locked = await fetch(`${base}/owner/chooser/writer`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ decision: 'approve', request_id: prepared.request_id }).toString()
      });
      assert.equal(locked.status, 401);
      const login = await fetch(`${base}/owner/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ passphrase: 'owner-secret-value', next: '/owner/chooser' }).toString()
      });
      assert.equal(login.status, 303);
      const cookie = login.headers.get('set-cookie').split(';')[0];
      const page = await fetch(`${base}/owner/chooser`, { headers: { cookie } });
      const html = await page.text();
      assert.equal(page.status, 200);
      assert.match(html, /Allow hub-bot to shorten HANDOFF.md: shrink the handoff to the current punch list/);
      const csrf = /name="csrf" value="([0-9a-f]{64})"/.exec(html)[1];
      const decided = await fetch(`${base}/owner/chooser/writer`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
        body: new URLSearchParams({ csrf, decision: 'approve', request_id: prepared.request_id }).toString()
      });
      const body = await decided.text();
      assert.equal(decided.status, 200, body);
      const hubNote = /<p class="note">([^<]*)<\/p>/.exec(body)[1];
      assert.match(hubNote, /Allow hub-bot to shorten HANDOFF.md/);
      assert.doesNotMatch(hubNote, /door|code/i);
      assert.doesNotMatch(body, /Access code/);
      assert.equal(db.collection('invites').docs.length, 0);
      const row = getWriterRequest(prepared.request_id);
      assert.equal(row.status, 'approved');
      assert.equal(row.issued, true);
      assert.equal(row.doc_id, 'HANDOFF.md');
      assert.equal(row.decider, 'owner');
      await withEnv(HUB_ENV, () => withStore(db, async () => {
        await writeDoc('HANDOFF.md', BIG, 'project-host', null, null, { session_id: 's1' });
        const receipt = await actorStore.run(passwordHub, () => writeDoc('HANDOFF.md', SHORT, 'hub-bot', null, null, {
          supersedes: 1,
          reason: REASON,
          session_id: 's-hub',
          condense_approved: true,
          writer_approval_id: prepared.request_id
        }));
        assert.equal(receipt.verified, true);
        assert.equal(receipt.condense.basis, 'writer-approval');
        assert.equal(receipt.condense.writer_approval_id, prepared.request_id);
        assert.equal(db.doc('HANDOFF.md').content, SHORT);
        assert.equal(db.collection('documents_history').docs.find((kept) => kept.doc_id === 'HANDOFF.md').content, BIG);
      }));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

testGroup('a named grant does not widen a client door', () => {
  test('approving a shorten grant for project-host leaves CLIENT_APPROVALS unchanged', async () => {
    const express = (await import('express')).default;
    const { ApproveThrottle } = await import('../src/approve-throttle.js');
    const { mountChooser } = await import('../src/chooser.js');
    const { createOwnerGate } = await import('../src/owner-session.js');
    const { approvalsDeps } = await import('../src/tools.js');
    const { parseApprovals } = await import('../src/attribution.js');
    const { prepareWriterRequest, _resetWriterApprovalsForTests } = await import('../src/writer-approval.js');
    _resetWriterApprovalsForTests();
    const db = makeStore();
    const prepared = await prepareWriterRequest(db, 'emet_', {
      transport: 'http',
      authenticated: true,
      sourceBasis: 'login',
      sourceTag: 'hub-bot',
      personId: 'owner',
      ownerId: 'owner',
      clientId: 'mb-client',
      grantId: 'mbgrant00000000000001'
    }, {
      client: 'client-host-example',
      claimed_tag: 'project-host',
      tag: 'project-host',
      door: 'member',
      reason: 'shrink the handoff to the current punch list',
      correlation_id: 'def456def456def4',
      doc_id: 'HANDOFF.md'
    });
    assert.equal(prepared.status, 'validated');
    const gate = createOwnerGate({
      checkPassphrase: (input) => input === 'owner-secret-value',
      throttle: new ApproveThrottle()
    });
    const app = express();
    mountChooser(app, { gate, deps: approvalsDeps, ownerId: 'owner', db: () => db, prefix: 'emet_' });
    const server = await new Promise((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const login = await fetch(`${base}/owner/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ passphrase: 'owner-secret-value', next: '/owner/chooser' }).toString()
      });
      assert.equal(login.status, 303);
      const cookie = login.headers.get('set-cookie').split(';')[0];
      const page = await fetch(`${base}/owner/chooser`, { headers: { cookie } });
      const html = await page.text();
      const csrf = /name="csrf" value="([0-9a-f]{64})"/.exec(html)[1];
      const decided = await withStore(db, () => fetch(`${base}/owner/chooser/writer`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', cookie },
        body: new URLSearchParams({ csrf, decision: 'approve', request_id: prepared.request_id }).toString()
      }));
      const body = await decided.text();
      assert.equal(decided.status, 200, body);
      const note = /<p class="note">([^<]*)<\/p>/.exec(body)[1];
      assert.match(note, /Allow project-host to shorten HANDOFF.md: shrink the handoff to the current punch list/);
      assert.doesNotMatch(note, /door|code/i);
      assert.doesNotMatch(body, /Listed project-host as its own door/);
      assert.doesNotMatch(body, /access code/i);
      const stored = db.doc('emet/CLIENT_APPROVALS.md');
      const approved = stored ? parseApprovals(stored.content).approved : null;
      assert.ok(!approved || !approved['project-host'], stored && stored.content);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

const PEAK = 'P'.repeat(1000);
const MID = 'M'.repeat(200);
const EDIT = 'E'.repeat(140);
const GROW = 'G'.repeat(600);
const ADD = 'A'.repeat(250);
const GRANT = 'wr-415e3d66713e130c';
const HOUR = 60 * 60 * 1000;

function assertPeakRatios() {
  assert.equal(PEAK.length, 1000);
  assert.equal(MID.length, 200);
  assert.equal(EDIT.length, 140);
  assert.equal(Math.floor((EDIT.length / PEAK.length) * 100), 14);
  assert.ok(EDIT.length * 2 >= MID.length);
  assert.ok(EDIT.length * 2 < PEAK.length);
  assert.ok(ADD.length * 2 >= MID.length);
  assert.ok(ADD.length * 2 < PEAK.length);
  assert.ok(ADD.length > MID.length);
  assert.ok(GROW.length * 2 >= PEAK.length);
  assert.ok(GROW.length * 2 >= MID.length);
}

async function grantRow(db, id, extra = {}) {
  const { _resetWriterApprovalsForTests } = await import('../src/writer-approval.js');
  _resetWriterApprovalsForTests();
  await db.collection('emet_writer_approvals').insertOne(approvalRow(id, extra));
}

async function seedPeakHandoff(db, { actor = owner, source = 'owner', approvalId = null } = {}) {
  const { writeDoc } = await import('../src/tools.js');
  const { actorStore } = await import('../src/persons.js');
  await writeDoc('HANDOFF.md', PEAK, 'project-host', null, null, { session_id: 'sess-a' });
  await actorStore.run(actor, () => writeDoc('HANDOFF.md', MID, source, null, null, {
    supersedes: 1,
    reason: REASON,
    session_id: 'sess-a',
    condense_approved: true,
    ...(approvalId ? { writer_approval_id: approvalId } : {})
  }));
  const live = db.doc('HANDOFF.md');
  assert.equal(live.version, 2);
  assert.equal(live.content, MID);
  assert.ok(live.size_samples.some((sample) => sample.size === PEAK.length));
  return live;
}

function historyOf(db, docId) {
  return db.collection('documents_history').docs.filter((row) => row.doc_id === docId);
}

function condenseNotes(db) {
  return db.collection('emet_episodic').docs.filter((row) => /Condensed/.test(String(row.content || '')));
}

function auditLogger() {
  const audits = [];
  return {
    audits,
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      audit(op, details) { audits.push({ op, details }); }
    }
  };
}

testGroup('the 24 hour peak floor', () => {
  test('a new session under the peak and above the session floor is refused', async () => {
    assertPeakRatios();
    const { writeDoc } = await import('../src/tools.js');
    const db = makeStore();
    await withStore(db, async () => {
      await seedPeakHandoff(db);
      const notes = condenseNotes(db).length;
      await assert.rejects(
        () => writeDoc('HANDOFF.md', EDIT, 'project-host', null, null, {
          supersedes: 2, reason: REASON, session_id: 'sess-b'
        }),
        (err) => {
          assert.equal(err.emetCode, 'EMET-DOC-026');
          assert.match(err.message, /14%/);
          assert.match(err.message, /24 hours/);
          assert.match(err.message, /Nothing was written/);
          return true;
        }
      );
      const live = db.doc('HANDOFF.md');
      assert.equal(live.version, 2);
      assert.equal(live.content, MID);
      assert.equal(historyOf(db, 'HANDOFF.md').length, 1);
      assert.equal(historyOf(db, 'HANDOFF.md')[0].content, PEAK);
      assert.equal(condenseNotes(db).length, notes);
    });
  });

  test('a bot or sub-key with the flag and no approval is still refused', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const keyDoor = {
      transport: 'http',
      authenticated: true,
      personId: 'owner',
      ownerId: 'owner',
      clientId: 'bot-client',
      sourceTag: 'second-bot',
      effectiveTag: 'second-bot',
      sourceBasis: 'login',
      door: 'key'
    };
    const db = makeStore();
    await withStore(db, async () => {
      await seedPeakHandoff(db);
      for (const actor of [keyDoor, bot]) {
        await actorStore.run(actor, () => assert.rejects(
          () => writeDoc('HANDOFF.md', EDIT, 'second-bot', null, null, {
            supersedes: 2, reason: REASON, session_id: 'sess-b', condense_approved: true
          }),
          (err) => {
            assert.equal(err.emetCode, 'EMET-DOC-026');
            assert.match(err.message, /Nothing was written/);
            return true;
          }
        ));
      }
      assert.equal(db.doc('HANDOFF.md').version, 2);
      assert.equal(db.doc('HANDOFF.md').content, MID);
      assert.equal(historyOf(db, 'HANDOFF.md').length, 1);
    });
  });

  test('the same granted approval writes the peak-only revision and keeps the prior text', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { digest } = await import('../src/aleph.js');
    const { actorStore } = await import('../src/persons.js');
    const { AuditOperation } = await import('../src/logger.js');
    const db = makeStore();
    await grantRow(db, GRANT);
    const { audits, logger } = auditLogger();
    await withStore(db, async () => {
      await seedPeakHandoff(db, { actor: bot, source: 'second-bot', approvalId: GRANT });
      const prior = db.doc('HANDOFF.md');
      const priorSha = prior.sha256;
      const notesBefore = condenseNotes(db).length;
      assert.equal(notesBefore, 1);
      const receipt = await actorStore.run(bot, () => writeDoc('HANDOFF.md', EDIT, 'second-bot', null, logger, {
        supersedes: 2,
        reason: REASON,
        session_id: 'sess-b',
        condense_approved: true,
        writer_approval_id: GRANT
      }));
      assert.equal(receipt.verified, true);
      assert.equal(receipt.condensed, true);
      assert.equal(receipt.condense.basis, 'writer-approval');
      assert.equal(receipt.condense.writer_approval_id, GRANT);
      assert.equal(receipt.condense.prior_size, MID.length);
      assert.equal(receipt.condense.prior_sha256, priorSha);
      assert.equal(receipt.condense.new_size, EDIT.length);
      assert.equal(receipt.condense.new_sha256, digest(EDIT));
      const live = db.doc('HANDOFF.md');
      assert.equal(live.version, 3);
      assert.equal(live.content, EDIT);
      const kept = historyOf(db, 'HANDOFF.md').find((row) => row.version === 2);
      assert.equal(kept.content, MID);
      assert.equal(kept.sha256, priorSha);
      assert.equal(historyOf(db, 'HANDOFF.md').find((row) => row.version === 1).content, PEAK);
      const notes = condenseNotes(db);
      assert.equal(notes.length, notesBefore + 1);
      const note = notes.find((row) => row.metadata.custom.new_size === EDIT.length);
      assert.ok(note);
      assert.equal(note.metadata.custom.prior_size, MID.length);
      assert.equal(note.metadata.custom.writer_approval_id, GRANT);
      assert.equal(note.id, receipt.episodic_id);
      const condensed = audits.filter((row) => row.op === AuditOperation.DOCUMENT_CONDENSE);
      assert.equal(condensed.length, 1);
      assert.equal(condensed[0].details.prior_size, MID.length);
      assert.equal(condensed[0].details.new_size, EDIT.length);
      assert.equal(condensed[0].details.prior_sha256, priorSha);
    });
  });

  test('an approval for another document is refused', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const db = makeStore();
    await grantRow(db, 'wr-00aabbccddeeff00', { doc_id: 'NOTES.md' });
    await withStore(db, async () => {
      await seedPeakHandoff(db);
      await actorStore.run(bot, () => assert.rejects(
        () => writeDoc('HANDOFF.md', EDIT, 'second-bot', null, null, {
          supersedes: 2, reason: REASON, session_id: 'sess-b',
          condense_approved: true, writer_approval_id: 'wr-00aabbccddeeff00'
        }),
        (err) => {
          assert.equal(err.emetCode, 'EMET-DOC-090');
          assert.match(err.message, /not valid/);
          return true;
        }
      ));
      assert.equal(db.doc('HANDOFF.md').version, 2);
      assert.equal(db.doc('HANDOFF.md').content, MID);
      assert.equal(historyOf(db, 'HANDOFF.md').length, 1);
    });
  });

  test('a pending approval or a missing reason is refused', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const pending = makeStore();
    await grantRow(pending, 'wr-1111222233334444', { status: 'validated', issued: false });
    await withStore(pending, async () => {
      await seedPeakHandoff(pending);
      await actorStore.run(bot, () => assert.rejects(
        () => writeDoc('HANDOFF.md', EDIT, 'second-bot', null, null, {
          supersedes: 2, reason: REASON, session_id: 'sess-b',
          condense_approved: true, writer_approval_id: 'wr-1111222233334444'
        }),
        (err) => {
          assert.equal(err.emetCode, 'EMET-DOC-090');
          assert.match(err.message, /has not approved/);
          return true;
        }
      ));
      assert.equal(pending.doc('HANDOFF.md').content, MID);
      assert.equal(pending.doc('HANDOFF.md').version, 2);
    });
    const missing = makeStore();
    await grantRow(missing, GRANT);
    await withStore(missing, async () => {
      await seedPeakHandoff(missing);
      await actorStore.run(bot, () => assert.rejects(
        () => writeDoc('HANDOFF.md', EDIT, 'second-bot', null, null, {
          supersedes: 2, session_id: 'sess-b',
          condense_approved: true, writer_approval_id: GRANT
        }),
        (err) => {
          assert.equal(err.emetCode, 'EMET-DOC-090');
          assert.match(err.message, /needs a reason/);
          return true;
        }
      ));
      assert.equal(missing.doc('HANDOFF.md').version, 2);
      assert.equal(missing.doc('HANDOFF.md').content, MID);
      assert.equal(historyOf(missing, 'HANDOFF.md').length, 1);
    });
  });

  test('the owner door writes a peak-only revision and an additive edit under the peak', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { digest } = await import('../src/aleph.js');
    const { actorStore } = await import('../src/persons.js');
    const { AuditOperation } = await import('../src/logger.js');
    const db = makeStore();
    const { audits, logger } = auditLogger();
    await withStore(db, async () => {
      await seedPeakHandoff(db);
      const priorSha = db.doc('HANDOFF.md').sha256;
      const receipt = await actorStore.run(owner, () => writeDoc('HANDOFF.md', EDIT, 'owner', null, logger, {
        supersedes: 2, reason: REASON, session_id: 'sess-b', condense_approved: true
      }));
      assert.equal(receipt.condensed, true);
      assert.equal(receipt.condense.basis, 'owner-door');
      assert.equal(receipt.condense.approver, 'owner');
      assert.equal(receipt.condense.prior_size, MID.length);
      assert.equal(receipt.condense.new_size, EDIT.length);
      assert.equal(historyOf(db, 'HANDOFF.md').find((row) => row.version === 2).content, MID);
      assert.equal(historyOf(db, 'HANDOFF.md').find((row) => row.version === 2).sha256, priorSha);
      const grown = makeStore();
      const grownLog = auditLogger();
      await withStore(grown, async () => {
        await seedPeakHandoff(grown);
        const priorBody = grown.doc('HANDOFF.md').content;
        const priorDigest = grown.doc('HANDOFF.md').sha256;
        const added = await actorStore.run(owner, () => writeDoc('HANDOFF.md', ADD, 'owner', null, grownLog.logger, {
          supersedes: 2, reason: REASON, session_id: 'sess-b', condense_approved: true
        }));
        assert.equal(added.condensed, true);
        assert.equal(added.condense.prior_size, MID.length);
        assert.equal(added.condense.new_size, ADD.length);
        assert.equal(added.condense.new_sha256, digest(ADD));
        assert.equal(grown.doc('HANDOFF.md').content, ADD);
        assert.equal(historyOf(grown, 'HANDOFF.md').find((row) => row.version === 2).content, priorBody);
        assert.equal(historyOf(grown, 'HANDOFF.md').find((row) => row.version === 2).sha256, priorDigest);
        assert.equal(grownLog.audits.filter((row) => row.op === AuditOperation.DOCUMENT_CONDENSE).length, 1);
      });
    });
  });

  test('the hub tag on the owner password is still refused', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const db = makeStore();
    await withEnv(HUB_ENV, () => withStore(db, async () => {
      await seedPeakHandoff(db);
      await actorStore.run(passwordHub, () => assert.rejects(
        () => writeDoc('HANDOFF.md', EDIT, 'hub-bot', null, null, {
          supersedes: 2, reason: REASON, session_id: 'sess-b', condense_approved: true
        }),
        (err) => {
          assert.equal(err.emetCode, 'EMET-DOC-026');
          assert.match(err.message, /Nothing was written/);
          return true;
        }
      ));
      assert.equal(db.doc('HANDOFF.md').version, 2);
      assert.equal(db.doc('HANDOFF.md').content, MID);
    }));
  });

  test('patch_doc and write_doc_commit follow the same peak door', async () => {
    const { writeDoc, patchDoc } = await import('../src/tools.js');
    const { beginStagedDoc, appendStagedChunk, commitStagedDoc } = await import('../src/staged-write.js');
    const { digest } = await import('../src/aleph.js');
    const { actorStore } = await import('../src/persons.js');
    const { AuditOperation } = await import('../src/logger.js');
    const patched = makeStore();
    await grantRow(patched, GRANT, { doc_id: 'threads/state-style.md' });
    await withStore(patched, async () => {
      const id = 'threads/state-style.md';
      await writeDoc(id, PEAK, 'project-host', null, null, { session_id: 'sess-a' });
      await actorStore.run(owner, () => patchDoc(id, PEAK, MID, 'owner', null, null, {
        reason: REASON, session_id: 'sess-a', condense_approved: true
      }));
      assert.equal(patched.doc(id).version, 2);
      const priorSha = patched.doc(id).sha256;
      await assert.rejects(
        () => patchDoc(id, MID, EDIT, 'project-host', null, null, {
          reason: REASON, session_id: 'sess-b'
        }),
        (err) => {
          assert.equal(err.emetCode, 'EMET-DOC-026');
          return true;
        }
      );
      assert.equal(patched.doc(id).version, 2);
      assert.equal(patched.doc(id).content, MID);
      const { audits, logger } = auditLogger();
      const notesBefore = condenseNotes(patched).length;
      const receipt = await actorStore.run(bot, () => patchDoc(id, MID, EDIT, 'second-bot', null, logger, {
        reason: REASON,
        session_id: 'sess-b',
        condense_approved: true,
        writer_approval_id: GRANT
      }));
      assert.equal(receipt.condensed, true);
      assert.equal(receipt.condense.writer_approval_id, GRANT);
      assert.equal(receipt.condense.prior_size, MID.length);
      assert.equal(receipt.condense.new_size, EDIT.length);
      assert.equal(patched.doc(id).content, EDIT);
      const kept = historyOf(patched, id).find((row) => row.version === 2);
      assert.equal(kept.content, MID);
      assert.equal(kept.sha256, priorSha);
      assert.equal(condenseNotes(patched).length, notesBefore + 1);
      assert.equal(audits.filter((row) => row.op === AuditOperation.DOCUMENT_CONDENSE).length, 1);
    });
    const staged = makeStore();
    await grantRow(staged, GRANT);
    await withStore(staged, async () => {
      await seedPeakHandoff(staged);
      const priorSha = staged.doc('HANDOFF.md').sha256;
      const { audits, logger } = auditLogger();
      await actorStore.run(bot, async () => {
        const begun = await beginStagedDoc({
          doc_id: 'HANDOFF.md', supersedes: 2, reason: REASON,
          source: 'second-bot', session_id: 'sess-b'
        });
        await appendStagedChunk({
          stage_id: begun.stage_id, part: 1, chunk: EDIT,
          source: 'second-bot', session_id: 'sess-b'
        });
        const sha = digest(EDIT);
        await assert.rejects(
          () => commitStagedDoc({
            stage_id: begun.stage_id, doc_id: 'HANDOFF.md', sha256: sha, part_count: 1,
            source: 'second-bot', session_id: 'sess-b'
          }),
          (err) => {
            assert.equal(err.emetCode, 'EMET-DOC-026');
            return true;
          }
        );
        assert.equal(staged.doc('HANDOFF.md').version, 2);
        assert.equal(staged.doc('HANDOFF.md').content, MID);
        const receipt = await commitStagedDoc({
          stage_id: begun.stage_id, doc_id: 'HANDOFF.md', sha256: sha, part_count: 1,
          source: 'second-bot', session_id: 'sess-b',
          condense_approved: true, writer_approval_id: GRANT
        }, logger);
        assert.equal(receipt.condensed, true);
        assert.equal(receipt.condense.basis, 'writer-approval');
        assert.equal(receipt.condense.writer_approval_id, GRANT);
        assert.equal(receipt.version, 3);
        assert.equal(staged.doc('HANDOFF.md').content, EDIT);
        const kept = historyOf(staged, 'HANDOFF.md').find((row) => row.version === 2);
        assert.equal(kept.content, MID);
        assert.equal(kept.sha256, priorSha);
        assert.equal(audits.filter((row) => row.op === AuditOperation.DOCUMENT_CONDENSE).length, 1);
        assert.equal(condenseNotes(staged).filter((row) => row.metadata.custom.new_size === EDIT.length).length, 1);
      });
    });
  });

  test('a write under neither floor stores no condense record', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const { actorStore } = await import('../src/persons.js');
    const db = makeStore();
    await grantRow(db, 'wr-1111222233334444', { status: 'validated', issued: false });
    await withStore(db, async () => {
      await seedPeakHandoff(db);
      const notes = condenseNotes(db).length;
      const receipt = await actorStore.run(owner, () => writeDoc('HANDOFF.md', GROW, 'owner', null, null, {
        supersedes: 2,
        reason: REASON,
        session_id: 'sess-b',
        condense_approved: true,
        writer_approval_id: 'wr-1111222233334444'
      }));
      assert.equal(receipt.verified, true);
      assert.equal(receipt.condensed, undefined);
      const live = db.doc('HANDOFF.md');
      assert.equal(live.content, GROW);
      assert.equal(live.version, 3);
      assert.equal(live.condense, undefined);
      const kept = historyOf(db, 'HANDOFF.md').find((row) => row.version === 2);
      assert.equal(kept.content, MID);
      assert.equal(kept.condense.prior_size, PEAK.length);
      assert.equal(kept.condense.new_size, MID.length);
      assert.equal(condenseNotes(db).length, notes);
    });
  });

  test('each earlier revision is stored once in size_samples', async () => {
    const { writeDoc, patchDoc } = await import('../src/tools.js');
    const db = makeStore();
    await withStore(db, async () => {
      const id = 'threads/size-samples.md';
      const first = 'A'.repeat(80);
      const second = 'B'.repeat(90);
      const third = 'C'.repeat(100);
      await writeDoc(id, first, 'project-host', null, null, { session_id: 'sess-samples' });
      assert.deepStrictEqual(db.doc(id).size_samples || [], []);
      await patchDoc(id, first, second, 'project-host', null, null, {
        reason: REASON, session_id: 'sess-samples'
      });
      assert.strictEqual((db.doc(id).size_samples || []).length, 1);
      assert.strictEqual(db.doc(id).size_samples[0].size, first.length);
      await patchDoc(id, second, third, 'project-host', null, null, {
        reason: REASON, session_id: 'sess-samples'
      });
      const samples = db.doc(id).size_samples || [];
      assert.strictEqual(samples.length, 2);
      assert.deepStrictEqual(samples.map((sample) => sample.size), [first.length, second.length]);
    });
  });

  test('a large sample older than 24 hours does not count', async () => {
    const { writeDoc } = await import('../src/tools.js');
    const db = makeStore();
    await withStore(db, async () => {
      await seedPeakHandoff(db);
      const live = db.doc('HANDOFF.md');
      const aged = new Date(Date.now() - (24 * HOUR + 1000));
      let agedOne = false;
      for (const sample of live.size_samples) {
        if (sample.size === PEAK.length) {
          sample.at = aged;
          agedOne = true;
        }
      }
      assert.equal(agedOne, true);
      const receipt = await writeDoc('HANDOFF.md', EDIT, 'project-host', null, null, {
        supersedes: 2, reason: REASON, session_id: 'sess-b'
      });
      assert.equal(receipt.verified, true);
      assert.equal(receipt.condensed, undefined);
      assert.equal(db.doc('HANDOFF.md').content, EDIT);
      assert.equal(db.doc('HANDOFF.md').condense, undefined);
      assert.equal(db.doc('HANDOFF.md').version, 3);
    });
  });
});

testGroup('the diagram', () => {
  test('the page and the doc use the checked chart', async () => {
    const { CONDENSE_MERMAID } = await import('../src/condense-statechart.js');
    const { statechartBody } = await import('../src/access-statechart.js');
    const doc = fs.readFileSync(path.join(ROOT, 'docs/condense-approval-statechart.md'), 'utf8');
    const fenced = doc.split('```mermaid\n')[1].split('\n```')[0];
    assert.equal(fenced, CONDENSE_MERMAID);
    assert.match(statechartBody(), /Condensing a document/);
    assert.match(statechartBody(), /EMET-DOC-025/);
    assert.match(statechartBody(), /EMET-DOC-026/);
    assert.match(statechartBody(), /24 hour peak/);
    assert.match(doc, /neither the session floor nor the 24 hour peak floor/);
    const tla = fs.readFileSync(path.join(ROOT, 'verification/condense-approval/CondenseApproval.tla'), 'utf8');
    const cfg = fs.readFileSync(path.join(ROOT, 'verification/condense-approval/CondenseApproval.cfg'), 'utf8');
    assert.match(tla, /EMET-DOC-025/);
    assert.match(tla, /EMET-DOC-026/);
    for (const action of [
      'RefusePlain', 'RefuseBot', 'WrongDocument', 'MissingReason', 'MissingReasonBot',
      'WaitApproval', 'OwnerWrites', 'ApprovalWrites', 'Done'
    ]) {
      assert.match(tla, new RegExp(`^${action} ==`, 'm'), action);
      assert.match(tla, new RegExp(`\\\\/ ${action}\\b`), action);
    }
    for (const name of [
      'NoWriteWithoutFlag', 'NoWriteWithoutReason', 'HistoryKept', 'BotPasswordIsNotEnough',
      'OtherDocWritesNothing', 'FlagOffIsRefusal'
    ]) {
      assert.match(tla, new RegExp(`^${name} ==`, 'm'), name);
      assert.ok(cfg.includes('INVARIANT ' + name), name);
    }
    const tlc = fs.readFileSync(path.join(ROOT, 'verification/condense-approval/tlc-output.txt'), 'utf8');
    assert.match(tlc, /115 distinct states found/);
    assert.match(tlc, /No error has been found/);
    assert.match(tlc, /The depth of the complete state graph search is 2/);
  });
});

summary('Owner-approved condense');
