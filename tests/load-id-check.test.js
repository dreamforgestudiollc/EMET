/**
 * Startup load_id check (board 139).
 * Off unless EMET_LOAD_ID_CHECK is warn or enforce.
 * Warn reports. Enforce refuses before the write.
 * A compact floor re-read issues or refreshes a receipt.
 * In-memory store. No database.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test, testGroup, summary } from './harness.js';
import { makeStore, withStore, withEnv } from './memstore.js';

process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://in-memory.test/emet';
for (const key of [
  'EMET_LOAD_ID_CHECK', 'CASCADE_LOAD_ID_CHECK',
  'EMET_CONTINUITY_CURRENCY', 'CASCADE_CONTINUITY_CURRENCY',
  'EMET_RELOAD_FRESH_MINUTES', 'EMET_RELOAD_GAP_HOURS',
  'EMET_SOURCE_TAG', 'EMET_SOURCE_TAGS', 'EMET_TIMEZONE'
]) delete process.env[key];

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { initialize, setupComplete } = await import('../src/setup.js');
const { clearPageCache, noteReloadBaseline, reloadBaseline, issueFloorReload, SERVED_MAX, FLOOR_RECEIPT_MAX } = await import('../src/startup-pages.js');
const { dispatchTool } = await import('../src/dispatch.js');
const { readFloor } = await import('../src/floor.js');
const {
  loadIdCheckMode, assessLoadId, attachFloorReceipt, prepareLoadIdCheck, startupLoadReport, VALID_LOAD_NOTICE
} = await import('../src/reload-after-compaction.js');
const {
  LOAD_ID_CHECK_MERMAID, loadIdCheckInvariant
} = await import('../src/load-id-check-statechart.js');
const { statechartBody } = await import('../src/access-statechart.js');

const ANSWERS = {
  assistant_name: 'Ada',
  assistant_character: 'Plain and careful.',
  user_name: 'Sam Example',
  user_context: 'Testing the startup load id check.',
  more_than_one_bot: 'no',
  source_tag: 'example-host'
};

const RULE = 'After any context summary or compaction, reload EMET before you answer.';

function toolBody(result) {
  return JSON.parse(result.content[0].text);
}

function toolData(result) {
  const body = toolBody(result);
  return body.data !== undefined ? body.data : body;
}

async function readyStore() {
  const store = makeStore();
  await withStore(store, () => setupComplete(ANSWERS));
  return store;
}

function modelState(report, mode) {
  if (!report) {
    return {
      phase: 'CheckOff', mode: 'off', warning: false, blocked: false,
      handoffMutated: false, stateMutated: false, deleted: false
    };
  }
  const blocked = report.does_not_block === false;
  let phase = 'Watching';
  if (blocked) phase = 'Refused';
  else if (report.status === 'valid') phase = 'Valid';
  else if (report.status === 'missing') phase = 'Missing';
  else if (report.status === 'unknown') phase = 'Unknown';
  else if (report.status === 'stale') phase = 'Stale';
  else if (report.status === 'unreadable' || report.status === 'partial') phase = 'Unreadable';
  const warning = phase === 'Refused' || phase === 'Missing' || phase === 'Unknown' || phase === 'Stale';
  return {
    phase,
    mode: report.mode === 'enforce' ? 'enforce' : (mode === 'off' ? 'off' : 'warn'),
    warning,
    blocked,
    handoffMutated: false,
    stateMutated: false,
    deleted: false
  };
}

const LOAD_NOW = new Date('2026-12-12T15:00:00.000Z');
const FRESH_MS = 15 * 60 * 1000;

async function realLoadReport(cell) {
  if (cell.mode === 'off') {
    return withEnv({ EMET_LOAD_ID_CHECK: 'off' }, () => prepareLoadIdCheck('emet_transcript_append', {}, LOAD_NOW, null));
  }
  if (cell.status === 'unreadable') {
    return withEnv({ EMET_LOAD_ID_CHECK: cell.mode }, () => prepareLoadIdCheck(
      'emet_transcript_append',
      { session_id: 'sess-1' },
      LOAD_NOW,
      { collection() { throw new Error('db down'); } }
    ));
  }
  if (cell.status === 'partial') {
    clearPageCache();
    noteReloadBaseline('partialloadpartial', null, { complete: false, fresh: true, now: LOAD_NOW.getTime() });
    return withEnv({ EMET_LOAD_ID_CHECK: cell.mode }, () => startupLoadReport(
      { startup_page: { load_id: 'partialloadpartial', index: 1, of: 2 } },
      LOAD_NOW
    ));
  }
  const baseline = cell.status === 'valid'
    ? { at: LOAD_NOW.getTime() - 1000, complete: true }
    : cell.status === 'stale'
      ? { at: LOAD_NOW.getTime() - FRESH_MS - 1000, complete: true }
      : null;
  const loadId = cell.status === 'missing' ? null : (cell.status === 'unknown' ? 'nope' : 'abc');
  return assessLoadId({ loadId, baseline, now: LOAD_NOW, freshMs: FRESH_MS, mode: cell.mode });
}

async function openedSession(store, env, slug) {
  clearPageCache();
  const whole = await withEnv(env, () => withStore(store, () => initialize({ page: 'all' })));
  const loadId = whole.startup_page.load_id;
  const opened = await withEnv(env, () => withStore(store, () => dispatchTool(
    'emet_session_open',
    { slug, load_id: loadId, source: 'example-host' },
    { dbManager: store, logger: null }
  )));
  const data = toolData(opened);
  assert.ok(data.session_id, JSON.stringify(opened).slice(0, 400));
  return { loadId, sessionId: data.session_id, whole };
}

function appendArgs(sessionId, index, extra = {}) {
  return {
    session_id: sessionId,
    user_message: 'Who plays Drosselmeyer?',
    assistant_message: 'no local shell MCP. Checking EMET.',
    exchange_index: index,
    source: 'example-host',
    ...extra
  };
}

console.log('\n=== startup load id (board 139) ===');

testGroup('statechart', () => {
  test('the served diagram matches the document', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs', 'load-id-check-statechart.md'), 'utf8');
    const fenced = /```mermaid\n([\s\S]*?)\n```/.exec(doc);
    assert.ok(fenced);
    assert.strictEqual(fenced[1], LOAD_ID_CHECK_MERMAID);
    const html = statechartBody();
    assert.match(html, /Startup load id/);
    assert.match(html, /EMET-SESS-015/);
    assert.match(html, /FloorReceipt/);
  });

  test('each mode and status is the real handler, and the model invariant holds on that output', async () => {
    const cells = [
      { mode: 'off', status: 'missing', phase: 'CheckOff', blocks: false },
      { mode: 'warn', status: 'missing', phase: 'Missing', blocks: false },
      { mode: 'warn', status: 'unknown', phase: 'Unknown', blocks: false },
      { mode: 'warn', status: 'stale', phase: 'Stale', blocks: false },
      { mode: 'warn', status: 'valid', phase: 'Valid', blocks: false },
      { mode: 'warn', status: 'partial', phase: 'Unreadable', blocks: false },
      { mode: 'warn', status: 'unreadable', phase: 'Unreadable', blocks: false },
      { mode: 'enforce', status: 'missing', phase: 'Refused', blocks: true },
      { mode: 'enforce', status: 'unknown', phase: 'Refused', blocks: true },
      { mode: 'enforce', status: 'stale', phase: 'Refused', blocks: true },
      { mode: 'enforce', status: 'valid', phase: 'Valid', blocks: false },
      { mode: 'enforce', status: 'partial', phase: 'Unreadable', blocks: false },
      { mode: 'enforce', status: 'unreadable', phase: 'Unreadable', blocks: false }
    ];
    assert.strictEqual(cells.length, 13);
    for (const cell of cells) {
      const report = await realLoadReport(cell);
      const label = `${cell.mode} ${cell.status}`;
      if (cell.mode === 'off') {
        assert.strictEqual(report, null, label);
      } else {
        assert.strictEqual(report.status, cell.status, label);
        assert.strictEqual(report.does_not_block, !cell.blocks, label);
        assert.strictEqual(report.mode, cell.mode, label);
      }
      const state = modelState(report, cell.mode);
      assert.strictEqual(state.phase, cell.phase, label);
      assert.strictEqual(state.blocked, cell.blocks, label);
      assert.strictEqual(state.handoffMutated, false, label);
      assert.strictEqual(state.deleted, false, label);
      assert.strictEqual(loadIdCheckInvariant(state), true, label);
    }
  });
});

testGroup('fail-open branches', () => {
  test('an unreadable store does not refuse under enforce', async () => {
    const report = await withEnv({ EMET_LOAD_ID_CHECK: 'enforce' }, () => prepareLoadIdCheck(
      'emet_transcript_append',
      { session_id: 'sess-unreadable' },
      new Date('2026-12-12T15:00:00.000Z'),
      { collection() { throw new Error('db down'); } }
    ));
    assert.strictEqual(report.status, 'unreadable');
    assert.strictEqual(report.does_not_block, true);
    assert.strictEqual(report.mode, 'enforce');
    assert.strictEqual(report.block_enabled, true);
    assert.match(report.notice, /Nothing was blocked/);
  });

  test('an incomplete startup baseline reports partial and does not refuse', () => {
    clearPageCache();
    const now = new Date('2026-12-12T15:00:00.000Z');
    noteReloadBaseline('partialloadpartial', null, { complete: false, fresh: true, now: now.getTime() });
    const report = withEnv({ EMET_LOAD_ID_CHECK: 'enforce' }, () => startupLoadReport(
      { startup_page: { load_id: 'partialloadpartial', index: 1, of: 3 } },
      now
    ));
    assert.strictEqual(report.status, 'partial');
    assert.strictEqual(report.does_not_block, true);
    assert.strictEqual(report.mode, 'enforce');
    assert.match(report.notice, /not finished/);
  });
});

testGroup('the flag', () => {
  test('only warn and enforce turn the check on', () => {
    assert.strictEqual(loadIdCheckMode(), 'off');
    for (const value of ['', '0', '1', 'true', 'report', 'enforced', 'WARN ']) {
      assert.strictEqual(withEnv({ EMET_LOAD_ID_CHECK: value }, () => loadIdCheckMode()), value.trim().toLowerCase() === 'warn' ? 'warn' : 'off', value);
    }
    assert.strictEqual(withEnv({ EMET_LOAD_ID_CHECK: ' Enforce ' }, () => loadIdCheckMode()), 'enforce');
    assert.strictEqual(withEnv({ CASCADE_LOAD_ID_CHECK: 'warn' }, () => loadIdCheckMode()), 'warn');
    assert.strictEqual(withEnv({ EMET_LOAD_ID_CHECK: 'off', CASCADE_LOAD_ID_CHECK: 'enforce' }, () => loadIdCheckMode()), 'off');
  });
});

testGroup('classify a load id', () => {
  test('valid, missing, unknown, and stale', () => {
    const now = new Date('2026-12-12T15:00:00.000Z');
    const freshMs = 15 * 60 * 1000;
    const valid = assessLoadId({
      loadId: 'abc',
      baseline: { at: now.getTime() - 1000, complete: true },
      now,
      freshMs,
      mode: 'warn'
    });
    assert.strictEqual(valid.status, 'valid');
    assert.strictEqual(valid.notice, VALID_LOAD_NOTICE);
    assert.strictEqual(valid.does_not_block, true);
    const missing = assessLoadId({ now, freshMs, mode: 'warn' });
    assert.strictEqual(missing.status, 'missing');
    assert.strictEqual(missing.does_not_block, true);
    assert.match(missing.notice, /does not block/);
    const unknown = assessLoadId({ loadId: 'nope', baseline: null, now, freshMs, mode: 'enforce' });
    assert.strictEqual(unknown.status, 'unknown');
    assert.strictEqual(unknown.does_not_block, false);
    const stale = assessLoadId({
      loadId: 'old',
      baseline: { at: now.getTime() - freshMs - 1000, complete: true },
      now,
      freshMs,
      mode: 'warn'
    });
    assert.strictEqual(stale.status, 'stale');
    const incomplete = assessLoadId({
      loadId: 'part',
      baseline: { at: now.getTime(), complete: false },
      now,
      freshMs,
      mode: 'warn'
    });
    assert.strictEqual(incomplete.status, 'stale');
  });
});

testGroup('compact floor re-read', () => {
  test('issues a receipt, then refreshes that same id', async () => {
    clearPageCache();
    const first = attachFloorReceipt(await readFloor({ compact: true }));
    assert.strictEqual(first.form, 'compact');
    assert.match(first.load_id, /^floor-[0-9a-f]{16}$/);
    assert.strictEqual(first.load_id_check.action, 'issued');
    assert.strictEqual(first.load_id_check.status, 'valid');
    assert.match(first.note, /not a mechanism that enforces it/i);
    assert.match(first.note, /src\/floor\.js/);
    const again = attachFloorReceipt(await readFloor({ compact: true }), first.load_id);
    assert.strictEqual(again.load_id, first.load_id);
    assert.strictEqual(again.load_id_check.action, 'refreshed');
    const baseline = reloadBaseline(first.load_id);
    assert.strictEqual(baseline.complete, true);
  });

  test('refreshes a complete startup load and leaves an unknown id alone', () => {
    clearPageCache();
    noteReloadBaseline('abcdabcdabcdabcd', null, { complete: true, fresh: true, now: Date.now() - 40 * 60 * 1000 });
    const refreshed = issueFloorReload('abcdabcdabcdabcd');
    assert.strictEqual(refreshed.action, 'refreshed');
    assert.strictEqual(refreshed.load_id, 'abcdabcdabcdabcd');
    assert.ok(Date.now() - reloadBaseline('abcdabcdabcdabcd').at < 5000);
    const issued = issueFloorReload('not-on-record');
    assert.strictEqual(issued.action, 'issued');
    assert.match(issued.load_id, /^floor-/);
    assert.strictEqual(reloadBaseline('not-on-record'), null);
  });

  test('two thousand floor receipts leave a startup baseline in place', () => {
    clearPageCache();
    assert.strictEqual(FLOOR_RECEIPT_MAX, 2000);
    assert.strictEqual(SERVED_MAX, 2000);
    const startupId = 'abcdabcdabcdabcd';
    noteReloadBaseline(startupId, { handoff: 1 }, { complete: true, fresh: true, now: Date.now() - 1000 });
    for (let i = 0; i < SERVED_MAX; i++) issueFloorReload();
    const kept = reloadBaseline(startupId);
    assert.ok(kept, 'startup baseline evicted');
    assert.strictEqual(kept.complete, true);
    assert.strictEqual(kept.continuity.handoff, 1);
  });

  test('a GEM floor read does not issue a core receipt', async () => {
    const gem = attachFloorReceipt(await readFloor({ gem: 'neurendipity', compact: true }));
    assert.strictEqual(gem.gem, 'neurendipity');
    assert.ok(!('load_id' in gem));
  });
});

testGroup('warn, enforce, and the old clients', () => {
  test('a valid load_id is accepted and a missing one is only a warning', async () => {
    const env = { EMET_LOAD_ID_CHECK: 'warn', EMET_SOURCE_TAG: 'example-host' };
    const store = await readyStore();
    const { loadId, sessionId } = await openedSession(store, env, 'valid');
    const good = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 1, { load_id: loadId }),
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(toolData(good).load_id_check.status, 'valid');
    const row = store.collection('emet_sessions').docs.find((doc) => doc._id === sessionId || doc.reload_load_id === loadId);
    assert.ok(row, 'session row');
    delete row.reload_load_id;
    const missing = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 2),
      { dbManager: store, logger: null }
    )));
    const warned = toolData(missing);
    assert.strictEqual(warned.exchange_count, 2);
    assert.strictEqual(warned.load_id_check.status, 'missing');
    assert.strictEqual(warned.load_id_check.does_not_block, true);
  });

  test('an unknown load_id warns, and a stale one warns, and the append is kept', async () => {
    const env = { EMET_LOAD_ID_CHECK: 'warn', EMET_SOURCE_TAG: 'example-host' };
    const store = await readyStore();
    const { loadId, sessionId } = await openedSession(store, env, 'stale');
    const unknown = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 1, { load_id: 'not-a-real-load' }),
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(toolData(unknown).load_id_check.status, 'unknown');
    assert.strictEqual(toolData(unknown).exchange_index, 1);
    noteReloadBaseline(loadId, null, { complete: true, fresh: true, now: Date.now() - 40 * 60 * 1000 });
    const stale = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 2, { load_id: loadId }),
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(toolData(stale).load_id_check.status, 'stale');
    assert.strictEqual(toolData(stale).exchange_count, 2);
  });

  test('a compact floor re-read refreshes a stale startup load into a valid one', async () => {
    const env = { EMET_LOAD_ID_CHECK: 'warn', EMET_SOURCE_TAG: 'example-host' };
    const store = await readyStore();
    const { loadId, sessionId } = await openedSession(store, env, 'refresh');
    noteReloadBaseline(loadId, null, { complete: true, fresh: true, now: Date.now() - 40 * 60 * 1000 });
    const floor = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_floor',
      { compact: true, load_id: loadId },
      { dbManager: store, logger: null }
    )));
    const read = toolData(floor);
    assert.strictEqual(read.load_id, loadId);
    assert.strictEqual(read.load_id_check.action, 'refreshed');
    const covered = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 1, { load_id: loadId }),
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(toolData(covered).load_id_check.status, 'valid');
  });

  test('a new floor receipt is a valid load_id on the next write', async () => {
    const env = { EMET_LOAD_ID_CHECK: 'enforce', EMET_SOURCE_TAG: 'example-host' };
    const store = await readyStore();
    const { sessionId } = await openedSession(store, env, 'issued');
    const floor = attachFloorReceipt(await readFloor({ compact: true }));
    const covered = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 1, { load_id: floor.load_id }),
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(toolData(covered).load_id_check.status, 'valid');
    assert.strictEqual(toolData(covered).exchange_index, 1);
  });

  test('enforce refuses a missing, unknown, or stale load_id and writes nothing', async () => {
    const env = { EMET_LOAD_ID_CHECK: 'enforce', EMET_SOURCE_TAG: 'example-host' };
    const store = await readyStore();
    const { loadId, sessionId } = await openedSession(store, env, 'refuse');
    const docsBefore = JSON.stringify(store.collection('documents').docs);
    const row = store.collection('emet_sessions').docs.find((doc) => doc.reload_load_id === loadId);
    delete row.reload_load_id;
    const before = store.collection('transcripts').docs.length;
    const missing = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 1),
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(missing.isError, true);
    assert.strictEqual(toolBody(missing).error.emet_code, 'EMET-SESS-015');
    assert.match(toolBody(missing).error.message, /Nothing was written/);
    assert.strictEqual(store.collection('transcripts').docs.length, before);
    const unknown = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 1, { load_id: 'made-up-load' }),
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(toolBody(unknown).error.emet_code, 'EMET-SESS-015');
    noteReloadBaseline(loadId, null, { complete: true, fresh: true, now: Date.now() - 40 * 60 * 1000 });
    const stale = await withEnv(env, () => withStore(store, () => dispatchTool(
      'emet_transcript_append',
      appendArgs(sessionId, 1, { load_id: loadId }),
      { dbManager: store, logger: null }
    )));
    assert.strictEqual(toolBody(stale).error.emet_code, 'EMET-SESS-015');
    assert.strictEqual(store.collection('transcripts').docs.length, before);
    assert.strictEqual(JSON.stringify(store.collection('documents').docs), docsBefore);
  });

  test('with the flag off, a write that omits load_id still succeeds and carries no load_id_check', async () => {
    const store = await readyStore();
    for (const value of [undefined, '1', 'true', 'report', 'enforced']) {
      clearPageCache();
      const env = { EMET_SOURCE_TAG: 'example-host', EMET_LOAD_ID_CHECK: value };
      const { sessionId } = await openedSession(store, env, `old-${value || 'unset'}`);
      const result = await withEnv(env, () => withStore(store, () => dispatchTool(
        'emet_transcript_append',
        appendArgs(sessionId, 1),
        { dbManager: store, logger: null }
      )));
      const data = toolData(result);
      assert.strictEqual(data.exchange_index, 1, String(value));
      assert.ok(!('load_id_check' in data), String(value));
    }
  });

  test('initialize reports a valid load when the flag is on, and a rejected page does not block', async () => {
    clearPageCache();
    const store = await readyStore();
    const env = { EMET_LOAD_ID_CHECK: 'enforce', EMET_SOURCE_TAG: 'example-host' };
    const whole = await withEnv(env, () => withStore(store, () => initialize({ page: 'all' })));
    assert.strictEqual(whole.load_id_check.status, 'valid');
    assert.strictEqual(whole.load_id_check.action, 'issued');
    assert.strictEqual(whole.load_id_check.does_not_block, true);
    assert.strictEqual(whole.load_id_check.load_id, whole.startup_page.load_id);
    const off = await withEnv({ EMET_SOURCE_TAG: 'example-host' }, () => withStore(store, () => initialize({ page: 'all' })));
    assert.ok(!('load_id_check' in off));
    const restarted = await withEnv(env, () => withStore(store, () => initialize({ page: 2, load_id: 'not-this-load' })));
    assert.strictEqual(restarted.startup_page.restart, true);
    assert.strictEqual(restarted.load_id_check.status, 'unknown');
    assert.strictEqual(restarted.load_id_check.action, 'rejected');
    assert.strictEqual(restarted.load_id_check.does_not_block, true);
  });
});

testGroup('the rule is in the host text', () => {
  const files = [
    'docs/BOOTSTRAP.md',
    'host-integrations/README.md',
    'host-integrations/RELOAD.md',
    'host-integrations/claude.md',
    'host-integrations/agents.md',
    'host-integrations/cursor/emet-reload.mdc',
    'host-integrations/grok-bot-rule.md',
    'host-integrations/claude-code/settings.hooks.json',
    'skills/emet-memory/SKILL.md'
  ];
  for (const rel of files) {
    test(`${rel} names the reload and the compact floor`, () => {
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.match(text, new RegExp(RULE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(text, /emet_floor/);
      assert.match(text, /compact set to true|compact true/);
      assert.match(text, /src\/floor\.js/);
      assert.match(text, /FLOOR_REASSERTION/);
      assert.match(text, /not the controlled record/);
      assert.match(text, /core floor is not a GEM/);
    });
  }

  test('the Claude hook file uses only the verified events that inject context', () => {
    const text = fs.readFileSync(path.join(ROOT, 'host-integrations/claude-code/settings.hooks.json'), 'utf8');
    const json = JSON.parse(text);
    assert.deepStrictEqual(Object.keys(json.hooks).sort(), ['PreCompact', 'SessionStart']);
    assert.strictEqual(json.hooks.PreCompact[0].matcher, 'manual|auto');
    assert.strictEqual(json.hooks.SessionStart[0].matcher, 'compact');
    assert.ok(!text.includes('PostCompact'));
    const readme = fs.readFileSync(path.join(ROOT, 'host-integrations/README.md'), 'utf8');
    assert.match(readme, /PostCompact/);
    assert.match(readme, /not used/i);
    assert.match(readme, /do not call `emet_initialize`/i);
  });
});

summary();
