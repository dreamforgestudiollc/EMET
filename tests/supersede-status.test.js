/**
 * Same-step supersede (board 140).
 * A save can mark the rows it replaces. Nothing is deleted.
 * A superseded row is not shown as current.
 * EMET_SUPERSEDE_CHECK defaults to warn and does not block.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test, testGroup, summary } from './harness.js';
import { layerHonouringDb, makeStore, withStore, withEnv } from './memstore.js';
import {
  supersedeCheckMode, supersedeCheckReport, shownAsCurrent, supersededIdOf, subjectOf
} from '../src/supersede-save.js';
import { actorStore } from '../src/persons.js';

process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://in-memory.test/emet';
const { saveMemory, reviseMemory, queryLayer, recallMemories, getStatus, TOOLS } = await import('../src/tools.js');
const { initialize, setupComplete } = await import('../src/setup.js');
const {
  SUPERSEDE_STATUS_MERMAID, supersedeStatusStart, supersedeStatusStep, supersedeStatusInvariant
} = await import('../src/supersede-status-statechart.js');
const { statechartBody } = await import('../src/access-statechart.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = { source: 'example-host', derived_from: { entries: [1] }, assertion_origin: 'user' };

for (const key of ['EMET_SUPERSEDE_CHECK', 'CASCADE_SUPERSEDE_CHECK', 'EMET_SOURCE_TAGS', 'CASCADE_SOURCE_TAGS']) {
  delete process.env[key];
}

function fact(text, extra = {}) {
  return { ...SRC, subject: 'rehearsal time', claim: text, ...extra };
}

console.log('\n=== supersede and replace (board 140) ===');

testGroup('flag', () => {
  test('unset defaults to warn, and only off, 0, false, and blank are quiet', () => {
    assert.strictEqual(withEnv({ EMET_SUPERSEDE_CHECK: undefined, CASCADE_SUPERSEDE_CHECK: undefined }, () => supersedeCheckMode()), 'warn');
    assert.strictEqual(withEnv({ EMET_SUPERSEDE_CHECK: 'warn' }, () => supersedeCheckMode()), 'warn');
    assert.strictEqual(withEnv({ EMET_SUPERSEDE_CHECK: ' Warn ' }, () => supersedeCheckMode()), 'warn');
    for (const value of ['off', '0', 'false', '']) {
      assert.strictEqual(withEnv({ EMET_SUPERSEDE_CHECK: value }, () => supersedeCheckMode()), 'off', value);
      assert.strictEqual(withEnv({ EMET_SUPERSEDE_CHECK: value }, () => supersedeCheckReport()), null, value);
    }
    for (const value of ['enforce', 'true', '1', 'report']) {
      assert.strictEqual(withEnv({ EMET_SUPERSEDE_CHECK: value }, () => supersedeCheckMode()), 'warn', value);
    }
    assert.strictEqual(withEnv({
      EMET_SUPERSEDE_CHECK: undefined,
      CASCADE_SUPERSEDE_CHECK: 'off'
    }, () => supersedeCheckMode()), 'off');
    assert.strictEqual(withEnv({
      EMET_SUPERSEDE_CHECK: 'warn',
      CASCADE_SUPERSEDE_CHECK: 'off'
    }, () => supersedeCheckMode()), 'warn');
  });

  test('enforce falls back to warn: stderr once, status on every call', async () => {
    const lines = [];
    const orig = console.error;
    console.error = (...args) => { lines.push(args.join(' ')); };
    try {
      const db = { async getConnection() {}, async countMemories() { return 0; } };
      const first = await withEnv({ EMET_SUPERSEDE_CHECK: 'enforce' }, () => getStatus(db));
      const second = await withEnv({ EMET_SUPERSEDE_CHECK: 'enforce' }, () => getStatus(db));
      assert.strictEqual(first.supersede_check.value, 'enforce');
      assert.strictEqual(first.supersede_check.fallback, 'warn');
      assert.strictEqual(first.supersede_check.mode, 'warn');
      assert.strictEqual(first.supersede_check.does_not_block, true);
      assert.strictEqual(second.supersede_check.value, 'enforce');
      const notes = lines.filter((line) => line.includes('EMET_SUPERSEDE_CHECK'));
      assert.strictEqual(notes.length, 1);
      assert.match(notes[0], /enforce/);
      assert.match(notes[0], /stays warn/);
    } finally {
      console.error = orig;
    }
  });

  test('a typo falls back to warn: stderr once, startup on every call', async () => {
    const lines = [];
    const orig = console.error;
    console.error = (...args) => { lines.push(args.join(' ')); };
    try {
      const store = makeStore();
      await withStore(store, () => setupComplete({
        assistant_name: 'Ada',
        assistant_character: 'Plain and careful.',
        user_name: 'Sam Example',
        user_context: 'Testing an unrecognized supersede flag.',
        more_than_one_bot: 'no',
        source_tag: 'example-host'
      }));
      const ready = await withEnv({ EMET_SUPERSEDE_CHECK: 'warnn' }, () => withStore(store, () => initialize({ page: 'all' })));
      const again = await withEnv({ EMET_SUPERSEDE_CHECK: 'warnn' }, () => withStore(store, () => initialize({ page: 'all' })));
      assert.strictEqual(ready.supersede_check.value, 'warnn');
      assert.strictEqual(again.supersede_check.value, 'warnn');
      assert.strictEqual(ready.supersede_check.fallback, 'warn');
      assert.strictEqual(ready.supersede_check.does_not_block, true);
      assert.strictEqual(lines.filter((line) => line.includes('EMET_SUPERSEDE_CHECK')).length, 1);
    } finally {
      console.error = orig;
    }
  });
});

testGroup('statechart', () => {
  test('the served diagram matches the document', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs', 'supersede-status-statechart.md'), 'utf8');
    const fenced = /```mermaid\n([\s\S]*?)\n```/.exec(doc);
    assert.ok(fenced);
    assert.strictEqual(fenced[1], SUPERSEDE_STATUS_MERMAID);
    const html = statechartBody();
    assert.match(html, /Record status/);
    assert.match(html, /EMET_SUPERSEDE_CHECK/);
    assert.match(html, /Superseded/);
  });

  test('the diagram steps hold the invariant, and superseded does not step backward', () => {
    let state = supersedeStatusStart();
    assert.strictEqual(supersedeStatusInvariant(state), true);
    state = supersedeStatusStep(state, { type: 'enable' });
    assert.strictEqual(state.phase, 'WarnOn');
    state = supersedeStatusStep(state, { type: 'store_first' });
    assert.strictEqual(state.phase, 'Current');
    const warned = supersedeStatusStep(state, { type: 'save_beside' });
    assert.strictEqual(warned.phase, 'ConflictWarned');
    assert.strictEqual(warned.blocked, false);
    assert.strictEqual(warned.deleted, false);
    assert.strictEqual(supersedeStatusInvariant(warned), true);
    const replaced = supersedeStatusStep(state, { type: 'save_supersede' });
    assert.strictEqual(replaced.phase, 'Superseded');
    assert.strictEqual(replaced.shown, false);
    assert.strictEqual(replaced.deleted, false);
    const read = supersedeStatusStep(replaced, { type: 'read' });
    assert.strictEqual(read.phase, 'Superseded');
    assert.strictEqual(read.shown, false);
    assert.strictEqual(supersedeStatusStep(read, { type: 'store_first' }), null);
    assert.strictEqual(supersedeStatusStep(read, { type: 'save_beside' }), null);
    assert.strictEqual(supersedeStatusInvariant(read), true);

    let off = supersedeStatusStart();
    off = supersedeStatusStep(off, { type: 'store_first' });
    const stale = supersedeStatusStep(off, { type: 'save_beside' });
    assert.strictEqual(stale.phase, 'StaleStillCurrent');
    assert.strictEqual(stale.warning, false);
    assert.strictEqual(stale.shown, true);
    assert.strictEqual(supersedeStatusInvariant(stale), true);
    const namedLater = supersedeStatusStep(stale, { type: 'save_supersede' });
    assert.strictEqual(namedLater.phase, 'Superseded');
    assert.strictEqual(namedLater.shown, false);
    assert.strictEqual(supersedeStatusInvariant(namedLater), true);
    const namedFromWarn = supersedeStatusStep(warned, { type: 'save_supersede' });
    assert.strictEqual(namedFromWarn.phase, 'Superseded');
    assert.strictEqual(namedFromWarn.shown, false);
    assert.strictEqual(supersedeStatusStep(namedFromWarn, { type: 'save_supersede' }), null);
  });

  test('the link mutant differs from the model only by its name, comments, and the guard', () => {
    const real = fs.readFileSync(path.join(ROOT, 'verification', 'supersede-status', 'SupersedeStatus.tla'), 'utf8');
    const mutant = fs.readFileSync(path.join(ROOT, 'verification', 'supersede-status', 'SupersedeStatusLinkMutant.tla'), 'utf8');
    assert.strictEqual(tlaAsideFromGuard(mutant), tlaAsideFromGuard(real));
  });
});

/** Model text with the module name, comments, and the not-yet-superseded guard removed. */
function tlaAsideFromGuard(text) {
  const lines = text.split('\n').filter((line) => !line.trim().startsWith('\\*')).map((line) => (
    /^-+\s*MODULE\s+\S+\s*-+$/.test(line.trim()) ? 'MODULE' : line
  ));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '/\\ old # "superseded"' && lines[i + 1] && lines[i + 1].trim() === '/\\ link = "none"') {
      i += 1;
      continue;
    }
    out.push(lines[i]);
  }
  return out.join('\n');
}

testGroup('a save marks the rows it replaces', () => {
  test('one id in the same call, and the old row is not deleted or shown as current', async () => {
    const db = layerHonouringDb();
    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    const before = db.writes.length;
    const saved = await saveMemory(db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.'), null, null, { supersedes: old.id });
    assert.strictEqual(db.writes.length, before + 1);
    const parent = db.row('semantic', old.id);
    const child = db.row('semantic', saved.id);
    assert.strictEqual(parent.content, 'Rehearsal is at 7.');
    assert.strictEqual(parent.is_live, true);
    assert.strictEqual(Number(parent.superseded_by), saved.id);
    assert.strictEqual(Number(parent.metadata.superseded_by), saved.id);
    assert.ok(parent.superseded_at);
    assert.strictEqual(child.content, 'Rehearsal is at 8.');
    assert.strictEqual(Number(child.metadata.supersedes), old.id);
    assert.strictEqual(saved.parent_marked_superseded, true);
    assert.strictEqual(saved.verified, true);
    assert.strictEqual(shownAsCurrent(parent), false);
    assert.strictEqual(supersededIdOf(child), null);

    const queried = await queryLayer(db, 'semantic', { include_superseded: false });
    const oldRow = queried.find((row) => row.id === old.id);
    const newRow = queried.find((row) => row.id === saved.id);
    assert.ok(oldRow, 'superseded row missing from the query');
    assert.strictEqual(oldRow.current, false);
    assert.strictEqual(oldRow.is_superseded, true);
    assert.strictEqual(oldRow.ended, true);
    assert.strictEqual(oldRow.replaced_by, saved.id);
    assert.strictEqual(oldRow.content, 'Rehearsal is at 7.');
    assert.strictEqual(newRow.current, true);
    assert.ok(queried.findIndex((row) => row.id === saved.id) < queried.findIndex((row) => row.id === old.id));

    const recalled = await recallMemories(db, 'Rehearsal', 'semantic', 10);
    const recalledOld = recalled.find((row) => row.id === old.id);
    assert.ok(recalledOld);
    assert.strictEqual(recalledOld.current, false);
    assert.strictEqual(recalledOld.content, 'Rehearsal is at 7.');
    assert.strictEqual(supersedeStatusInvariant({
      phase: 'Superseded', mode: 'warn', old: 'superseded', child: 'current',
      replacement: 'child', warning: false, blocked: false, deleted: false,
      shown: oldRow.current, ever: true
    }), true);
  });

  test('several ids, and metadata.supersedes alone, mark in the same call', async () => {
    const db = layerHonouringDb();
    const first = await saveMemory(db, 'Call is at noon.', 'semantic', fact('Call is at noon.', { subject: 'call time' }));
    const second = await saveMemory(db, 'Call is at 1.', 'semantic', fact('Call is at 1.', { subject: 'call time' }));
    const saved = await saveMemory(db, 'Call is at 3.', 'semantic', fact('Call is at 3.', { subject: 'call time' }), null, null, {
      supersedes: [first.id, second.id, second.id]
    });
    assert.strictEqual(db.row('semantic', first.id).content, 'Call is at noon.');
    assert.strictEqual(db.row('semantic', second.id).content, 'Call is at 1.');
    assert.strictEqual(Number(db.row('semantic', first.id).superseded_by), saved.id);
    assert.strictEqual(Number(db.row('semantic', second.id).superseded_by), saved.id);
    assert.deepStrictEqual(db.row('semantic', saved.id).metadata.supersedes_ids, [first.id, second.id]);
    assert.strictEqual(saved.parents_marked.every((row) => row.marked === true && row.deleted === false), true);

    const viaMeta = layerHonouringDb();
    const prior = await saveMemory(viaMeta, 'Due Thursday.', 'semantic', fact('Due Thursday.', { subject: 'assignment' }));
    const next = await saveMemory(viaMeta, 'Due Friday.', 'semantic', fact('Due Friday.', { subject: 'assignment', supersedes: prior.id }));
    assert.strictEqual(Number(viaMeta.row('semantic', prior.id).superseded_by), next.id);
    assert.strictEqual(viaMeta.row('semantic', prior.id).content, 'Due Thursday.');
  });

  test('a later save does not clear superseded_by', async () => {
    const db = layerHonouringDb();
    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    const saved = await saveMemory(db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.'), null, null, { supersedes: old.id });
    await saveMemory(db, 'Bring the score.', 'semantic', fact('Bring the score.', { subject: 'score', claim: 'Bring the score.' }));
    assert.strictEqual(Number(db.row('semantic', old.id).superseded_by), saved.id);
    assert.strictEqual(db.row('semantic', old.id).content, 'Rehearsal is at 7.');
  });
});

testGroup('refusals write nothing', () => {
  test('episodic, a missing id, an already superseded id, and a disagreeing list', async () => {
    const db = layerHonouringDb();
    const episode = await saveMemory(db, 'Rehearsal happened at 7.', 'episodic', { source: 'example-host', assertion_origin: 'user' });
    const writes = db.writes.length;
    await assert.rejects(
      () => saveMemory(db, 'Rehearsal happened at 8.', 'episodic', { source: 'example-host' }, null, null, { supersedes: episode.id }),
      (err) => err.emetCode === 'EMET-MEM-010' && /Nothing was written/.test(err.message)
    );
    assert.strictEqual(db.writes.length, writes);
    assert.strictEqual(db.row('episodic', episode.id).content, 'Rehearsal happened at 7.');
    assert.strictEqual(db.row('episodic', episode.id).superseded_by, null);

    await assert.rejects(
      () => saveMemory(db, 'Nope.', 'semantic', fact('Nope.'), null, null, { supersedes: 99999 }),
      (err) => err.emetCode === 'EMET-MEM-012'
    );
    await assert.rejects(
      () => saveMemory(db, 'Nope.', 'semantic', fact('Nope.'), null, null, { supersedes: 0 }),
      (err) => err.emetCode === 'EMET-MEM-036'
    );
    assert.strictEqual(db.writes.length, writes);

    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    const saved = await saveMemory(db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.'), null, null, { supersedes: old.id });
    const after = db.writes.length;
    await assert.rejects(
      () => saveMemory(db, 'Rehearsal is at 9.', 'semantic', fact('Rehearsal is at 9.'), null, null, { supersedes: old.id }),
      (err) => err.emetCode === 'EMET-MEM-013' && /Nothing was written/.test(err.message)
    );
    assert.strictEqual(db.writes.length, after);
    assert.strictEqual(Number(db.row('semantic', old.id).superseded_by), saved.id);
    assert.strictEqual(db.row('semantic', old.id).content, 'Rehearsal is at 7.');

    await assert.rejects(
      () => saveMemory(db, 'Other.', 'semantic', { ...fact('Other.'), supersedes: old.id }, null, null, { supersedes: [saved.id] }),
      (err) => err.emetCode === 'EMET-MEM-036'
    );
    assert.strictEqual(db.writes.length, after);
  });
});

testGroup('warn names a same-subject conflict and does not block', () => {
  test('warn returns the candidate id and leaves the old row current', async () => {
    const db = layerHonouringDb();
    const old = await withEnv({ EMET_SUPERSEDE_CHECK: 'warn' }, () => saveMemory(
      db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.')
    ));
    const saved = await withEnv({ EMET_SUPERSEDE_CHECK: 'warn' }, () => saveMemory(
      db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.')
    ));
    assert.strictEqual(saved.supersede_check.does_not_block, true);
    assert.strictEqual(saved.supersede_check.mode, 'warn');
    assert.deepStrictEqual(saved.supersede_check.candidates.map((row) => row.id), [old.id]);
    assert.ok(saved.warnings.some((line) => line.includes(String(old.id)) && /does not block/.test(line)));
    assert.strictEqual(db.row('semantic', old.id).superseded_by, null);
    assert.strictEqual(db.row('semantic', old.id).content, 'Rehearsal is at 7.');
    assert.strictEqual(shownAsCurrent(db.row('semantic', old.id)), true);
    assert.strictEqual(supersedeStatusInvariant({
      phase: 'ConflictWarned', mode: 'warn', old: 'current', child: 'current',
      replacement: 'none', warning: true, blocked: false, deleted: false, shown: true, ever: false
    }), true);
  });

  test('the same claim is not a conflict, off is quiet, and enforce still warns', async () => {
    const db = layerHonouringDb();
    await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    const same = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    assert.strictEqual(same.supersede_check, undefined);

    const quiet = layerHonouringDb();
    await withEnv({ EMET_SUPERSEDE_CHECK: 'off' }, () => saveMemory(quiet, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.')));
    const off = await withEnv({ EMET_SUPERSEDE_CHECK: 'off' }, () => saveMemory(quiet, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.')));
    assert.strictEqual(off.supersede_check, undefined);
    assert.strictEqual(off.warnings.some((line) => /supersede/i.test(line)), false);

    const forced = layerHonouringDb();
    const prior = await withEnv({ EMET_SUPERSEDE_CHECK: 'enforce' }, () => saveMemory(forced, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.')));
    const kept = await withEnv({ EMET_SUPERSEDE_CHECK: 'enforce' }, () => saveMemory(forced, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.')));
    assert.strictEqual(kept.supersede_check.mode, 'warn');
    assert.strictEqual(kept.supersede_check.does_not_block, true);
    assert.deepStrictEqual(kept.supersede_check.candidates.map((row) => row.id), [prior.id]);
    assert.strictEqual(forced.row('semantic', prior.id).superseded_by, null);
    assert.strictEqual(forced.row('semantic', kept.id).content, 'Rehearsal is at 8.');
  });

  test('a newer candidate is named newer', async () => {
    const db = layerHonouringDb();
    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    db.row('semantic', old.id).timestamp = (Date.now() / 1000) + 3600;
    const saved = await saveMemory(db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.'));
    assert.strictEqual(saved.supersede_check.candidates[0].older, false);
    assert.match(saved.warnings.join(' '), new RegExp(`${old.id} \\(newer\\)`));
  });
});

testGroup('startup', () => {
  test('recent context leaves a superseded row out', async () => {
    const store = makeStore();
    await withStore(store, () => setupComplete({
      assistant_name: 'Ada',
      assistant_character: 'Plain and careful.',
      user_name: 'Sam Example',
      user_context: 'Testing supersede at startup.',
      more_than_one_bot: 'no',
      source_tag: 'example-host'
    }));
    const now = Date.now() / 1000;
    store.collection('emet_episodic').docs.push(
      { _id: 'stale', id: 1, content: 'Rehearsal at 7', timestamp: now - 20, importance: 0.5, superseded_by: 2 },
      { _id: 'meta-only', id: 3, content: 'Assignment due Thursday', timestamp: now - 10, importance: 0.5, superseded_by: null, metadata: { superseded_by: 4 } },
      { _id: 'current', id: 2, content: 'Rehearsal at 8', timestamp: now, importance: 0.5, superseded_by: null }
    );
    const ready = await withStore(store, () => initialize({ page: 'all' }));
    const text = JSON.stringify(ready.recent_context);
    assert.equal(text.includes('Rehearsal at 7'), false);
    assert.equal(text.includes('Assignment due Thursday'), false);
    assert.equal(text.includes('Rehearsal at 8'), true);
    assert.equal(store.collection('emet_episodic').docs.some((row) => row.content === 'Rehearsal at 7'), true);
  });
});

function raceOn(db, parentId) {
  const realFor = db.collectionFor.bind(db);
  const wrapped = {};
  const updates = [];
  let pre = 0;
  let release;
  const both = new Promise((resolve) => { release = resolve; });
  db.collectionFor = (layer) => {
    if (wrapped[layer]) return wrapped[layer];
    const col = realFor(layer);
    wrapped[layer] = {
      async findOne(q) {
        const row = await col.findOne(q);
        if (q && Object.keys(q).length === 1 && Number(q.id) === Number(parentId) && pre < 2) {
          pre += 1;
          if (pre === 2) release();
          await both;
        }
        return row;
      },
      async updateOne(q, u) {
        const res = await col.updateOne(q, u);
        const child = u && u.$set && u.$set.superseded_by;
        if (q && Number(q.id) === Number(parentId) && child != null) {
          updates.push({ matched: res && res.matchedCount, child: Number(child) });
        }
        return res;
      }
    };
    return wrapped[layer];
  };
  return updates;
}

function assertFirstLink(parent, updates) {
  const matched = updates.filter((row) => row.matched === 1);
  assert.strictEqual(matched.length, 1);
  assert.strictEqual(updates[0].matched, 1);
  assert.strictEqual(Number(parent.superseded_by), updates[0].child);
  assert.strictEqual(parent.content, 'Rehearsal is at 7.');
  assert.strictEqual(parent.is_live, true);
}

testGroup('a second writer does not change the link', () => {
  test('two saves that both pass the current check: the first link stays and the loser is not verified', async () => {
    const db = layerHonouringDb();
    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    const updates = raceOn(db, old.id);
    const [first, second] = await Promise.all([
      saveMemory(db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.'), null, null, { supersedes: old.id }),
      saveMemory(db, 'Rehearsal is at 9.', 'semantic', fact('Rehearsal is at 9.'), null, null, { supersedes: old.id })
    ]);
    const parent = db.row('semantic', old.id);
    assertFirstLink(parent, updates);
    const loser = [first, second].find((row) => row.id !== updates[0].child);
    assert.ok(loser);
    assert.strictEqual(loser.verified, false);
    assert.ok(loser.warnings.some((line) => /not marked superseded/.test(line)));
  });

  test('revise_memory uses the same guard', async () => {
    const db = layerHonouringDb();
    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    const updates = raceOn(db, old.id);
    const [first, second] = await Promise.all([
      reviseMemory(db, 'semantic', old.id, 'Rehearsal is at 8.', fact('Rehearsal is at 8.')),
      reviseMemory(db, 'semantic', old.id, 'Rehearsal is at 9.', fact('Rehearsal is at 9.'))
    ]);
    const parent = db.row('semantic', old.id);
    assertFirstLink(parent, updates);
    const loser = [first, second].find((row) => row.id !== updates[0].child);
    assert.ok(loser);
    assert.strictEqual(loser.verified, false);
  });
});

testGroup('a named id that does not match still marks', () => {
  test('the same person with different source tags warns', async () => {
    const db = layerHonouringDb();
    const owner = { personId: 'owner', transport: 'stdio', clientId: 'stdio' };
    const old = await actorStore.run(owner, () => saveMemory(
      db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.', { source: 'hub-bot' })
    ));
    const parent = db.row('semantic', old.id);
    assert.strictEqual(parent.metadata.person_id, 'owner');
    assert.ok(parent.metadata.grant_id == null);
    const saved = await actorStore.run(owner, () => saveMemory(
      db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.', { source: 'project-host' }), null, null, { supersedes: old.id }
    ));
    assert.strictEqual(saved.verified, true);
    assert.strictEqual(Number(parent.superseded_by), saved.id);
    assert.ok(saved.warnings.some((line) => /different writer/.test(line) && /does not block/.test(line)));
  });

  test('the same person with no source tags and different client ids warns', async () => {
    const db = layerHonouringDb();
    const bare = { derived_from: { entries: [1] }, assertion_origin: 'user', subject: 'rehearsal time' };
    const ownerA = { personId: 'owner', transport: 'stdio', clientId: 'client-a' };
    const ownerB = { personId: 'owner', transport: 'stdio', clientId: 'client-b' };
    const quiet = { EMET_SOURCE_TAG: undefined, CASCADE_SOURCE_TAG: undefined };
    const old = await withEnv(quiet, () => actorStore.run(ownerA, () => saveMemory(
      db, 'Rehearsal is at 7.', 'semantic', { ...bare, claim: 'Rehearsal is at 7.' }
    )));
    const parent = db.row('semantic', old.id);
    assert.strictEqual(parent.metadata.person_id, 'owner');
    assert.ok(parent.metadata.source == null);
    assert.strictEqual(parent.metadata.client_id, 'client-a');
    const saved = await withEnv(quiet, () => actorStore.run(ownerB, () => saveMemory(
      db, 'Rehearsal is at 8.', 'semantic', { ...bare, claim: 'Rehearsal is at 8.' }, null, null, { supersedes: old.id }
    )));
    const child = db.row('semantic', saved.id);
    assert.strictEqual(child.metadata.person_id, 'owner');
    assert.ok(child.metadata.source == null);
    assert.strictEqual(child.metadata.client_id, 'client-b');
    assert.strictEqual(saved.verified, true);
    assert.strictEqual(Number(parent.superseded_by), saved.id);
    assert.ok(saved.warnings.some((line) => /different writer/.test(line) && /does not block/.test(line)));
  });

  test('the same writer and the same subject stay quiet', async () => {
    const db = layerHonouringDb();
    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.'));
    const saved = await saveMemory(db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.'), null, null, { supersedes: old.id });
    assert.strictEqual(saved.verified, true);
    assert.ok(!saved.warnings.some((line) => /different writer|different subject/.test(line)));
  });

  test('an old row with no subject does not warn', async () => {
    const db = layerHonouringDb();
    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', {
      source: 'example-host', derived_from: { entries: [1] }, assertion_origin: 'user'
    });
    assert.strictEqual(subjectOf(db.row('semantic', old.id).metadata), '');
    const saved = await saveMemory(db, 'Rehearsal is at 8.', 'semantic', fact('Rehearsal is at 8.'), null, null, { supersedes: old.id });
    assert.strictEqual(saved.verified, true);
    assert.strictEqual(Number(db.row('semantic', old.id).superseded_by), saved.id);
    assert.ok(!saved.warnings.some((line) => /different subject/.test(line)));
  });

  test('parents_marked includes the first 80 characters of each marked row', async () => {
    const db = layerHonouringDb();
    const long = `Call time changed. ${'abcdefghi '.repeat(12)}`;
    const short = 'Due Thursday.';
    assert.ok(long.trim().length > 80);
    assert.ok(short.length < 80);
    const first = await saveMemory(db, long, 'semantic', fact(long, { subject: 'call time' }));
    const second = await saveMemory(db, short, 'semantic', fact(short, { subject: 'assignment' }));
    const firstText = db.row('semantic', first.id).content;
    const secondText = db.row('semantic', second.id).content;
    assert.strictEqual(firstText, long.trim());
    assert.ok(firstText.length > 80);
    const saved = await saveMemory(db, 'Call is at 3.', 'semantic', fact('Call is at 3.', { subject: 'call time' }), null, null, {
      supersedes: [first.id, second.id]
    });
    assert.deepStrictEqual(saved.parents_marked.map((row) => ({ id: row.id, content: row.content })), [
      { id: first.id, content: firstText.slice(0, 80) },
      { id: second.id, content: secondText }
    ]);
    assert.strictEqual(saved.parents_marked[0].content, firstText.slice(0, 80));
    assert.strictEqual(saved.parents_marked[0].content.length, 80);
    assert.strictEqual(firstText.startsWith(saved.parents_marked[0].content), true);
    assert.strictEqual(saved.parents_marked.every((row) => row.marked === true && row.deleted === false), true);
    assert.strictEqual(db.row('semantic', first.id).content, firstText);

    const again = layerHonouringDb();
    const prior = await saveMemory(again, long, 'semantic', fact(long));
    const priorText = again.row('semantic', prior.id).content;
    const revised = await reviseMemory(again, 'semantic', prior.id, 'Call is at 4.', fact('Call is at 4.'));
    assert.deepStrictEqual(revised.parents_marked, [{
      id: prior.id,
      marked: true,
      deleted: false,
      content: priorText.slice(0, 80)
    }]);
    assert.strictEqual(revised.parents_marked[0].content.length, 80);
    assert.strictEqual(again.row('semantic', prior.id).content, priorText);
  });

  test('an emoji on the 80-character boundary stays whole', async () => {
    const db = layerHonouringDb();
    const body = `${'a'.repeat(79)}😀`;
    assert.strictEqual(Array.from(body).length, 80);
    const old = await saveMemory(db, body, 'semantic', fact(body));
    const saved = await saveMemory(db, 'Call is at 3.', 'semantic', fact('Call is at 3.'), null, null, { supersedes: old.id });
    const excerpt = saved.parents_marked[0].content;
    assert.strictEqual(excerpt, body);
    assert.strictEqual(Array.from(excerpt).length, 80);
    assert.strictEqual(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(excerpt), false);
    assert.strictEqual(db.row('semantic', old.id).content, body);
  });

  test('a different subject warns and does not block', async () => {
    const db = layerHonouringDb();
    const old = await saveMemory(db, 'Rehearsal is at 7.', 'semantic', fact('Rehearsal is at 7.', { subject: 'rehearsal time' }));
    const saved = await saveMemory(db, 'Call is at 3.', 'semantic', fact('Call is at 3.', { subject: 'call time' }), null, null, { supersedes: old.id });
    assert.strictEqual(saved.verified, true);
    assert.strictEqual(saved.parent_marked_superseded, true);
    assert.strictEqual(Number(db.row('semantic', old.id).superseded_by), saved.id);
    assert.strictEqual(db.row('semantic', old.id).content, 'Rehearsal is at 7.');
    assert.ok(saved.warnings.some((line) => /different subject/.test(line) && /Ids repeat across layers/.test(line) && /does not block/.test(line)));
  });
});

testGroup('the warn check is documented', () => {
  test('save_to_layer and the host guidance name metadata.subject and metadata.claim', () => {
    const tool = TOOLS.find((item) => item.name === 'save_to_layer');
    assert.match(tool.description, /metadata\.subject/);
    assert.match(tool.description, /metadata\.claim/);
    assert.match(tool.description, /no metadata\.subject is not checked/);
    const revise = TOOLS.find((item) => item.name === 'revise_memory');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    for (const text of [tool.description, revise.description, readme]) {
      assert.match(text, /parents_marked/);
      assert.match(text, /first 80 characters of each marked parent row's content/);
    }
    for (const rel of [
      'host-integrations/README.md',
      'host-integrations/agents.md',
      'host-integrations/claude.md',
      'host-integrations/grok-bot-rule.md',
      'docs/BOOTSTRAP.md',
      'skills/emet-memory/SKILL.md'
    ]) {
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.match(text, /metadata\.subject/, rel);
      assert.match(text, /metadata\.claim/, rel);
    }
  });
});

summary('Supersede Status Test Summary');
