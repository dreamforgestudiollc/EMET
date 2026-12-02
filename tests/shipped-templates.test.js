/**
 * IN FORCE shipped templates are seeded into a new store.
 * The list is read from the shipped files, not a hand-kept subset.
 * This suite uses a test store. It does not write the live store.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, testGroup, summary } from './harness.js';
import { makeStore, withStore } from './memstore.js';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = path.join(ROOT, 'templates');

function statusOf(raw) {
  if (!raw) return null;
  const s = raw.toUpperCase();
  if (s.includes('RETIRED')) return 'RETIRED';
  if (s.includes('DRAFT')) return 'DRAFT';
  if (/\bNOT IN FORCE\b/.test(s)) return 'DRAFT';
  if (s.includes('IN FORCE')) return 'IN FORCE';
  return null;
}

function controlStatus(text) {
  const line = (text.match(/^\*\*(?:Template|Record) control:\*\*(.*)$/m) || [])[1] || '';
  const field = (line.match(/status\s*:\s*([^·|\n]+)/i) || [])[1] || '';
  return statusOf(field);
}

/** The IN FORCE set, read here from the shipped files. */
function enumeratedInForce() {
  const ids = [];
  for (const name of fs.readdirSync(DIR).filter((n) => /^[A-Z]+\.md$/.test(n)).sort()) {
    const text = fs.readFileSync(path.join(DIR, name), 'utf8');
    const control = controlStatus(text);
    if (control === 'IN FORCE') {
      ids.push(`templates/${name}`);
      continue;
    }
    if (control == null) {
      const statusLine = (text.match(/^\*\*Status:\*\*[ \t]*(.*)$/m) || [])[1] || '';
      if (statusOf(statusLine) === 'IN FORCE') ids.push(`templates/${name}`);
    }
  }
  return ids;
}

console.log('\n=== shipped templates ===');

testGroup('the seed list is the shipped IN FORCE set', () => {
  test('TAGHANDOFF and SESSIONDISPOSITION are included, and DRAFT stays out', async () => {
    const { inForceShippedTemplateIds } = await import('../src/conformance.js');
    const expected = enumeratedInForce();
    assert.deepEqual(inForceShippedTemplateIds(), expected);
    for (const id of [
      'templates/TAGHANDOFF.md',
      'templates/SESSIONDISPOSITION.md',
      'templates/IDENTITY.md',
      'templates/CHARACTER.md',
      'templates/USER.md',
      'templates/INSTALL.md',
      'templates/AREA.md',
      'templates/INDEX.md'
    ]) {
      assert.equal(expected.includes(id), true, id);
    }
    for (const id of ['templates/GRANT.md', 'templates/ROSTER.md', 'templates/BOTHANDOFF.md']) {
      assert.equal(expected.includes(id), false, id);
    }
  });
});

testGroup('a test store receives the shipped bytes', () => {
  test('absent copies are written, a second run is a no-op, and a different copy stays', async () => {
    const { seedInForceTemplates } = await import('../src/setup.js');
    const { inForceShippedTemplateIds, shippedTemplateBytes } = await import('../src/conformance.js');
    const { writeDoc } = await import('../src/tools.js');
    const ids = inForceShippedTemplateIds();
    const store = makeStore();
    await withStore(store, async () => {
      const first = await seedInForceTemplates(store);
      assert.deepEqual([...first.written].sort(), [...ids].sort());
      assert.deepEqual(first.unchanged, []);
      assert.deepEqual(first.drifted, []);
      for (const id of ids) {
        const row = store.doc(id);
        assert.ok(row, id);
        assert.equal(row.content, shippedTemplateBytes(id), id);
        assert.equal(row.content, fs.readFileSync(path.join(ROOT, id), 'utf8'));
      }
      const second = await seedInForceTemplates(store);
      assert.deepEqual(second.written, []);
      assert.deepEqual([...second.unchanged].sort(), [...ids].sort());
      assert.deepEqual(second.drifted, []);
      const driftedId = 'templates/TAGHANDOFF.md';
      const before = store.doc(driftedId).content;
      store.doc(driftedId).content = `${before}\nstore drift\n`;
      const third = await seedInForceTemplates(store);
      assert.equal(third.written.includes(driftedId), false);
      assert.deepEqual(third.drifted, [driftedId]);
      assert.equal(store.doc(driftedId).content, `${before}\nstore drift\n`);
      assert.equal(store.doc('templates/SESSIONDISPOSITION.md').content, shippedTemplateBytes('templates/SESSIONDISPOSITION.md'));
      await assert.rejects(
        () => writeDoc(driftedId, 'not the shipped template\n', 'emet-server'),
        (err) => err.emetCode === 'EMET-DOC-024'
      );
      assert.equal(store.doc(driftedId).content, `${before}\nstore drift\n`);
    });
  });
});

summary('shipped templates');
