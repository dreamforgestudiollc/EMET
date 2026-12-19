/**
 * read_doc_history paging (board 125(f)). A retained revision over the host
 * gateway (20,000 bytes) cannot be read whole in one result. Page it the way
 * read_doc pages: UTF-8 bytes, 18,000 default on the tool, limit 0 = whole,
 * expected_sha256 is the revision's own digest. sha256, size, and integrity
 * describe the WHOLE revision. A direct call with no page still returns the
 * whole revision, so restore_doc is unchanged. A list that fits is unchanged;
 * a list that does not fit pages with offset (next_offset, has_more,
 * total_versions) and with after_version. Both walks cover every revision.
 *
 * In-memory store, real readDocHistory through dispatchTool. No database.
 */
import { test, testGroup, summary } from './harness.js';
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import { makeStore, withStore } from './memstore.js';

process.env.MONGODB_URI = 'mongodb://in-memory.test/emet';

console.log('\n=== read_doc_history paging ===');

const { dispatchTool } = await import('../src/dispatch.js');
const { readDocHistory, READ_DOC_ENVELOPE_SPARE, TOOLS } = await import('../src/tools.js');

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const store = makeStore();
const history = (args) => withStore(store, () => dispatchTool('read_doc_history', args, { dbManager: null, logger: null }));
const read = (args) => withStore(store, () => dispatchTool('read_doc', args, { dbManager: null, logger: null }));
const data = (res) => { assert.ok(!res.isError, res.content[0].text.slice(0, 400)); return JSON.parse(res.content[0].text).data; };
const wireOf = (res) => Buffer.byteLength(res.content[0].text, 'utf8');

function wellFormed(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF) {
      const n = s.charCodeAt(i + 1);
      if (!(n >= 0xDC00 && n <= 0xDFFF)) return false;
      i++;
    } else if (c >= 0xDC00 && c <= 0xDFFF) return false;
  }
  return true;
}

const unit = '| café — 日本 😀 "quoted" |\n';
let handoffV3 = '';
while (Buffer.byteLength(handoffV3, 'utf8') <= 20000) handoffV3 += unit;
const stateCurrent = handoffV3 + '| state tail café |\n';
const small = 'v1 café\n';
const HANDOFF = 'HANDOFF.md';
const STATE = 'STATE.md';
const LIST = 'notes/list.md';
const SHORT = 'notes/short-list.md';
const DUPS = 'notes/dups.md';
const PIN = 'notes/pin.md';

function histRow(doc_id, version, content, extra = {}) {
  return {
    doc_id, version, content, sha256: sha(content), size: content.length,
    updated_at: '2026-11-01T00:00:00.000Z', updated_by: 'cursor-cloud-agent',
    archived_at: `2026-11-01T00:00:${String(version % 60).padStart(2, '0')}.000Z`,
    conformance: { verdict: 'conforms' },
    ...extra
  };
}
function currentRow(doc_id, version, content) {
  return { doc_id, version, content, sha256: sha(content), updated_at: '2026-11-02T00:00:00.000Z', updated_by: 'cursor-cloud-agent' };
}

const docs = store.collection('documents');
const hist = store.collection('documents_history');
docs.docs.push(currentRow(HANDOFF, 4, 'current handoff is short\n'));
docs.docs.push(currentRow(STATE, 8, stateCurrent));
hist.docs.push(histRow(HANDOFF, 1, small));
hist.docs.push(histRow(HANDOFF, 3, handoffV3));
const pinBody = ('pin café — row |\n').repeat(400);
hist.docs.push(histRow(PIN, 2, pinBody, { archived_at: '2026-11-01T00:00:00.000Z' }));
docs.docs.push(currentRow(PIN, 3, 'pin current\n'));

const listSession = 's'.repeat(180);
for (let v = 1; v <= 120; v++) {
  hist.docs.push(histRow(LIST, v, 'x', { session_id: listSession, updated_by: 'list-host' }));
}
docs.docs.push(currentRow(LIST, 121, 'list current\n'));
hist.docs.push(histRow(SHORT, 1, 'alpha'));
hist.docs.push(histRow(SHORT, 2, 'beta'));
docs.docs.push(currentRow(SHORT, 3, 'gamma'));

const dupSession = 'd'.repeat(400);
const dupSha = 'ab'.repeat(32);
function dupStored(version, by, archived_at) {
  return {
    doc_id: DUPS, version, content: 'dup', sha256: dupSha, size: 3,
    updated_at: '2026-11-01T00:00:00.000Z', updated_by: by,
    client_id: null, grant_id: null, door: null, session_id: dupSession,
    archived_at, conformance: null
  };
}
hist.docs.push(dupStored(1, 'row-a', '2026-11-01T00:00:01.000Z'));
hist.docs.push(dupStored(2, 'row-b', '2026-11-01T00:00:02.000Z'));
hist.docs.push(dupStored(4, 'dup-a', '2026-11-01T00:00:03.000Z'));
hist.docs.push(dupStored(4, 'dup-b', '2026-11-01T00:00:04.000Z'));
hist.docs.push(dupStored(5, 'row-e', '2026-11-01T00:00:05.000Z'));

function mappedDup(version, by, archived_at) {
  return {
    version, sha256: dupSha, size: 3,
    updated_at: '2026-11-01T00:00:00.000Z', updated_by: by,
    client_id: null, grant_id: null, door: null, session_id: dupSession,
    archived_at, conformance: null
  };
}
const oneDup = mappedDup(1, 'row-a', '2026-11-01T00:00:01.000Z');
const oneBytes = 2 + Buffer.byteLength(JSON.stringify(oneDup), 'utf8');
const twoBytes = oneBytes + 1 + Buffer.byteLength(JSON.stringify(mappedDup(4, 'dup-a', '2026-11-01T00:00:03.000Z')), 'utf8');
const dupLimit = oneBytes + READ_DOC_ENVELOPE_SPARE + 1;

testGroup('a retained revision over 20 KB pages and rejoins to the stored digest', () => {
  test('the tool default keeps each page within 20,000 bytes and the pages join byte-exactly', async () => {
    assert.ok(Buffer.byteLength(handoffV3, 'utf8') > 20000, `fixture is ${Buffer.byteLength(handoffV3, 'utf8')} bytes`);
    let res = await history({ doc_id: HANDOFF, version: 3 });
    let wire = wireOf(res);
    assert.ok(wire <= 20000, `first page is ${wire} bytes as received`);
    let r = data(res);
    const pin = r.sha256;
    assert.strictEqual(pin, sha(handoffV3));
    assert.strictEqual(r.integrity, true);
    assert.strictEqual(r.size, handoffV3.length);
    assert.strictEqual(r.is_current, false);
    assert.ok(r.page && r.page.next_offset !== null, 'a revision over one page carries next_offset');
    assert.notStrictEqual(sha(r.content), pin, 'sha256 is the whole revision, not the page');
    let out = '';
    let pages = 0;
    let guard = 0;
    while (guard++ < 40) {
      assert.ok(wire <= 20000, `page ${pages + 1} is ${wire} bytes`);
      assert.ok(wellFormed(r.content), 'a page split a character');
      assert.strictEqual(r.page.returned, Buffer.byteLength(r.content, 'utf8'));
      assert.strictEqual(r.page.returned_escaped + READ_DOC_ENVELOPE_SPARE <= 18000, true);
      assert.strictEqual(r.sha256, pin);
      assert.strictEqual(r.integrity, true);
      assert.strictEqual(r.size, handoffV3.length);
      out += r.content;
      pages++;
      if (r.page.next_offset === null) break;
      res = await history({ doc_id: HANDOFF, version: 3, offset: r.page.next_offset, expected_sha256: pin });
      wire = wireOf(res);
      r = data(res);
    }
    assert.ok(pages >= 2, `expected more than one page, got ${pages}`);
    assert.strictEqual(out, handoffV3);
    assert.strictEqual(sha(out), pin);
  });

  test('the current revision, asked for by its version, pages the same way', async () => {
    assert.ok(Buffer.byteLength(stateCurrent, 'utf8') > 20000);
    let res = await history({ doc_id: STATE, version: 8 });
    assert.ok(wireOf(res) <= 20000, `first page is ${wireOf(res)} bytes`);
    let r = data(res);
    assert.strictEqual(r.is_current, true);
    assert.strictEqual(r.sha256, sha(stateCurrent));
    assert.strictEqual(r.size, stateCurrent.length);
    let out = r.content;
    let pages = 1;
    let guard = 0;
    while (r.page && r.page.next_offset !== null && guard++ < 40) {
      res = await history({ doc_id: STATE, version: 8, offset: r.page.next_offset, expected_sha256: r.sha256 });
      assert.ok(wireOf(res) <= 20000);
      r = data(res);
      assert.strictEqual(r.is_current, true);
      assert.strictEqual(r.sha256, sha(stateCurrent));
      out += r.content;
      pages++;
    }
    assert.ok(pages >= 2);
    assert.strictEqual(out, stateCurrent);
    assert.strictEqual(sha(out), sha(stateCurrent));
  });

  test('an offset inside a multibyte character moves back to that character', async () => {
    // 'v1 café\n' — é starts at byte 6 (v,1,space,c,a,f) and occupies bytes 6 and 7.
    // limit 80 is smaller than the envelope spare, so the page is that one
    // character (paging still moves forward) and the next page is the newline.
    const res = await history({ doc_id: HANDOFF, version: 1, offset: 7, limit: 80 });
    const r = data(res);
    assert.ok(r.page, 'the offset is inside a character, so the read is a page');
    assert.strictEqual(r.page.offset, 6);
    assert.strictEqual(r.content, 'é');
    assert.strictEqual(r.page.returned, Buffer.byteLength('é', 'utf8'));
    assert.strictEqual(r.page.next_offset, 8);
    assert.ok(wellFormed(r.content));
    const rest = data(await history({ doc_id: HANDOFF, version: 1, offset: r.page.next_offset, limit: 80, expected_sha256: r.sha256 }));
    assert.strictEqual(r.content + rest.content, 'é\n');
    assert.ok(wellFormed(rest.content));
  });

  test('limit 0 returns the whole revision and no page block', async () => {
    const r = data(await history({ doc_id: HANDOFF, version: 3, limit: 0 }));
    assert.strictEqual(r.content, handoffV3);
    assert.ok(!('page' in r));
    assert.strictEqual(r.sha256, sha(handoffV3));
    assert.strictEqual(r.integrity, true);
  });
});

testGroup('the pin is the revision digest, and a small revision is unchanged', () => {
  test('a small revision comes back whole, with no page block', async () => {
    const r = data(await history({ doc_id: HANDOFF, version: 1 }));
    assert.strictEqual(r.content, small);
    assert.ok(!('page' in r));
    assert.strictEqual(r.sha256, sha(small));
    assert.strictEqual(r.size, small.length);
    assert.strictEqual(r.integrity, true);
    assert.strictEqual(r.is_current, false);
    assert.strictEqual(r.version, 1);
  });

  test('a direct call with no page returns a large revision whole', async () => {
    const whole = await withStore(store, () => readDocHistory(HANDOFF, 3, null));
    assert.strictEqual(whole.content, handoffV3);
    assert.ok(!('page' in whole));
    assert.strictEqual(whole.sha256, sha(handoffV3));
    assert.strictEqual(whole.integrity, true);
    assert.strictEqual(whole.size, handoffV3.length);
  });

  test('a newer archive of the same version fails the pin and returns no content', async () => {
    const tamper = 'TAMPERED-REVISION-NOT-RETURNED café\n'.repeat(80);
    const p1 = data(await history({ doc_id: PIN, version: 2, limit: 4000 }));
    assert.ok(p1.page && p1.page.next_offset !== null);
    assert.strictEqual(p1.sha256, sha(pinBody));
    hist.docs.push(histRow(PIN, 2, tamper, { archived_at: '2026-11-09T00:00:00.000Z' }));
    const res = await history({ doc_id: PIN, version: 2, offset: p1.page.next_offset, limit: 4000, expected_sha256: p1.sha256 });
    assert.ok(res.isError, 'a digest change between pages is refused');
    const text = res.content[0].text;
    assert.match(text, /document changed - restart from offset 0/);
    assert.match(text, /EMET-DOC-005/);
    assert.match(text, /read_doc_history/);
    assert.ok(!text.includes('TAMPERED-REVISION-NOT-RETURNED'), 'the new revision is not returned');
  });

  test('a wrong expected_sha256 on the first page is refused too', async () => {
    const res = await history({ doc_id: HANDOFF, version: 1, expected_sha256: sha('nope') });
    assert.ok(res.isError);
    assert.match(res.content[0].text, /document changed - restart from offset 0/);
    assert.ok(!res.content[0].text.includes('v1 café'));
  });

  test('a wrong expected_sha256 on the current revision is EMET-DOC-005 and returns no content', async () => {
    const res = await history({ doc_id: STATE, version: 8, expected_sha256: sha('not-this-revision') });
    assert.ok(res.isError, 'the current revision is pinned too');
    const text = res.content[0].text;
    assert.match(text, /EMET-DOC-005/);
    assert.match(text, /document changed - restart from offset 0/);
    assert.ok(!text.includes('state tail'), 'no content of the current revision is returned');
    assert.ok(!text.includes(stateCurrent.slice(0, 24)));
    assert.ok(wireOf(res) < 4000, `the refusal is ${wireOf(res)} bytes`);
  });
});

testGroup('a retained list pages only when it does not fit', () => {
  test('a short list is the whole list and has no page block', async () => {
    const r = data(await history({ doc_id: SHORT }));
    assert.strictEqual(r.retained_count, 2);
    assert.deepStrictEqual(r.retained.map((row) => row.version), [1, 2]);
    assert.ok(!('page' in r));
    assert.strictEqual(r.current_version, 3);
    assert.strictEqual(r.note, null);
  });

  test('a list over one page rejoins by after_version, and each page stays within 20,000 bytes', async () => {
    let res = await history({ doc_id: LIST });
    assert.ok(wireOf(res) <= 20000, `first list page is ${wireOf(res)} bytes`);
    let r = data(res);
    assert.strictEqual(r.retained_count, 120);
    assert.ok(r.page && r.page.next_after_version, 'a long list carries next_after_version');
    assert.ok(r.retained.length < 120);
    const versions = [];
    let guard = 0;
    while (guard++ < 30) {
      assert.ok(wireOf(res) <= 20000, `list page is ${wireOf(res)} bytes`);
      assert.strictEqual(r.retained_count, 120);
      for (const row of r.retained) versions.push(row.version);
      if (!r.page || r.page.next_after_version == null) break;
      res = await history({ doc_id: LIST, after_version: r.page.next_after_version });
      r = data(res);
    }
    assert.deepStrictEqual(versions, Array.from({ length: 120 }, (_, i) => i + 1));
  });

  test('limit 0 and a direct call return the whole long list', async () => {
    const viaTool = data(await history({ doc_id: LIST, limit: 0 }));
    assert.strictEqual(viaTool.retained.length, 120);
    assert.ok(!('page' in viaTool));
    const direct = await withStore(store, () => readDocHistory(LIST, null, null));
    assert.strictEqual(direct.retained.length, 120);
    assert.ok(!('page' in direct));
    assert.deepStrictEqual(direct.retained.map((row) => row.version), Array.from({ length: 120 }, (_, i) => i + 1));
  });

  test('two retained rows of one version stay on the same page', async () => {
    assert.ok(oneBytes + READ_DOC_ENVELOPE_SPARE <= dupLimit);
    assert.ok(twoBytes + READ_DOC_ENVELOPE_SPARE > dupLimit);
    const versions = [];
    let res = await history({ doc_id: DUPS, limit: dupLimit });
    let r = data(res);
    let guard = 0;
    while (guard++ < 10) {
      const fours = r.retained.filter((row) => row.version === 4);
      assert.ok(fours.length === 0 || fours.length === 2, 'version 4 was split across pages');
      if (fours.length === 2) {
        assert.deepStrictEqual(fours.map((row) => row.updated_by), ['dup-a', 'dup-b']);
      } else {
        assert.ok(r.page.returned_escaped + READ_DOC_ENVELOPE_SPARE <= dupLimit);
      }
      for (const row of r.retained) versions.push(row.version);
      if (!r.page || r.page.next_after_version == null) break;
      res = await history({ doc_id: DUPS, limit: dupLimit, after_version: r.page.next_after_version });
      r = data(res);
    }
    assert.deepStrictEqual(versions, [1, 2, 4, 4, 5]);
  });

  test('a bad after_version is refused', async () => {
    const res = await history({ doc_id: SHORT, after_version: -1 });
    assert.ok(res.isError);
    assert.match(res.content[0].text, /after_version/);
  });

  test('a long list walks by offset with no gaps or duplicates, and each page stays within 20,000 bytes', async () => {
    let res = await history({ doc_id: LIST });
    assert.ok(wireOf(res) <= 20000, `first list page is ${wireOf(res)} bytes`);
    let r = data(res);
    assert.strictEqual(r.page.total_versions, 120);
    assert.strictEqual(r.page.has_more, true);
    assert.strictEqual(r.page.offset, 0);
    assert.strictEqual(typeof r.page.next_offset, 'number');
    const versions = [];
    let guard = 0;
    let prev = 0;
    while (guard++ < 40) {
      assert.ok(wireOf(res) <= 20000, `list page is ${wireOf(res)} bytes`);
      assert.strictEqual(r.retained_count, 120);
      assert.strictEqual(r.page.total_versions, 120);
      for (const row of r.retained) {
        assert.ok(row.version > prev, `version ${row.version} is not after ${prev}`);
        versions.push(row.version);
        prev = row.version;
      }
      if (!r.page.has_more) {
        assert.strictEqual(r.page.next_offset, null);
        break;
      }
      const next = r.page.next_offset;
      assert.ok(next > r.page.offset);
      res = await history({ doc_id: LIST, offset: next });
      r = data(res);
      assert.strictEqual(r.page.offset, next);
    }
    assert.deepStrictEqual(versions, Array.from({ length: 120 }, (_, i) => i + 1));
  });

  test('version order is the same on two whole-list reads', async () => {
    const a = data(await history({ doc_id: LIST, limit: 0 }));
    const b = data(await history({ doc_id: LIST, limit: 0 }));
    assert.deepStrictEqual(a.retained.map((row) => row.version), b.retained.map((row) => row.version));
    assert.deepStrictEqual(a.retained.map((row) => row.version), Array.from({ length: 120 }, (_, i) => i + 1));
    assert.ok(!('page' in a));
  });

  test('an explicit offset returns that revision and names the whole list', async () => {
    const mid = data(await history({ doc_id: SHORT, offset: 1 }));
    assert.deepStrictEqual(mid.retained.map((row) => row.version), [2]);
    assert.strictEqual(mid.page.offset, 1);
    assert.strictEqual(mid.page.has_more, false);
    assert.strictEqual(mid.page.next_offset, null);
    assert.strictEqual(mid.page.total_versions, 2);
    assert.strictEqual(mid.retained_count, 2);
  });

  test('two retained rows of one version stay together on an offset walk', async () => {
    const versions = [];
    let res = await history({ doc_id: DUPS, limit: dupLimit, offset: 0 });
    let r = data(res);
    let guard = 0;
    while (guard++ < 10) {
      const fours = r.retained.filter((row) => row.version === 4);
      assert.ok(fours.length === 0 || fours.length === 2, 'version 4 was split across pages');
      if (fours.length === 2) assert.deepStrictEqual(fours.map((row) => row.updated_by), ['dup-a', 'dup-b']);
      for (const row of r.retained) versions.push(row.version);
      if (!r.page || !r.page.has_more) break;
      res = await history({ doc_id: DUPS, limit: dupLimit, offset: r.page.next_offset });
      r = data(res);
    }
    assert.deepStrictEqual(versions, [1, 2, 4, 4, 5]);
  });

  test('an offset inside a version group snaps back to that group\'s first row', async () => {
    // Rows are version 1, 2, 4, 4, 5. Index 3 is the second version-4 row.
    const snapped = data(await history({ doc_id: DUPS, offset: 3, limit: 0 }));
    assert.strictEqual(snapped.page.offset, 2);
    assert.deepStrictEqual(snapped.retained.map((row) => row.version), [4, 4, 5]);
    assert.deepStrictEqual(snapped.retained.filter((row) => row.version === 4).map((row) => row.updated_by), ['dup-a', 'dup-b']);
    assert.strictEqual(snapped.page.has_more, false);
    assert.strictEqual(snapped.page.total_versions, 5);
  });

  test('a bad or out-of-range list offset is refused and returns no rows', async () => {
    for (const offset of [-1, 1.5, Number.NaN, '3', { n: 1 }]) {
      const res = await history({ doc_id: SHORT, offset });
      assert.ok(res.isError, `offset ${JSON.stringify(offset)} was accepted`);
      const text = res.content[0].text;
      assert.match(text, /EMET-DOC-091/);
      assert.match(text, /offset/);
      assert.ok(!text.includes('alpha') && !text.includes('beta'), 'the list is not returned');
    }
    const past = await history({ doc_id: SHORT, offset: 2 });
    assert.ok(past.isError, 'an offset past the list was accepted');
    assert.match(past.content[0].text, /EMET-DOC-091/);
    assert.match(past.content[0].text, /past the retained list/);
    assert.ok(!past.content[0].text.includes('alpha'));
    const both = await history({ doc_id: SHORT, offset: 1, after_version: 1 });
    assert.ok(both.isError, 'offset and after_version together were accepted');
    assert.match(both.content[0].text, /not both/);
    assert.match(both.content[0].text, /EMET-DOC-091/);
  });

  test('after_version 1.5, the string "3", and an object are refused', async () => {
    for (const after_version of [1.5, '3', { version: 3 }]) {
      const res = await history({ doc_id: SHORT, after_version });
      assert.ok(res.isError, `after_version ${JSON.stringify(after_version)} was accepted`);
      const text = res.content[0].text;
      assert.match(text, /after_version/);
      assert.ok(!text.includes('"alpha"'), 'the list is not returned');
    }
  });
});

testGroup('a bad limit or pin type is refused on history and on read_doc', () => {
  const badLimits = [['negative', -1], ['NaN', Number.NaN], ['fraction', 1.5], ['string', '18000'], ['object', { n: 18000 }]];
  for (const [label, limit] of badLimits) {
    test(`read_doc_history refuses a ${label} limit and returns no content`, async () => {
      const res = await history({ doc_id: HANDOFF, version: 1, limit });
      assert.ok(res.isError, `${label} limit was accepted`);
      const text = res.content[0].text;
      assert.match(text, /EMET-DOC-081/);
      assert.ok(!text.includes('v1 café'));
    });
  }

  test('a non-string expected_sha256 is refused on a retained revision', async () => {
    for (const expected_sha256 of [123, { sha: 'abc' }]) {
      const histRes = await history({ doc_id: HANDOFF, version: 1, expected_sha256 });
      assert.ok(histRes.isError, `history accepted ${JSON.stringify(expected_sha256)}`);
      assert.match(histRes.content[0].text, /EMET-DOC-082/);
      assert.ok(!histRes.content[0].text.includes('v1 café'));
    }
  });

  test('read_doc refuses the same bad limit and pin, and a page names size_unit', async () => {
    const stringLimit = await read({ doc_id: STATE, limit: '18000' });
    assert.ok(stringLimit.isError, 'a string limit was accepted');
    assert.match(stringLimit.content[0].text, /EMET-DOC-081/);
    assert.ok(!stringLimit.content[0].text.includes(stateCurrent.slice(0, 12)));
    const negative = await read({ doc_id: STATE, limit: -1 });
    assert.ok(negative.isError, 'a negative limit was accepted');
    assert.match(negative.content[0].text, /EMET-DOC-081/);
    const pin = await read({ doc_id: HANDOFF, expected_sha256: 123 });
    assert.ok(pin.isError, 'a non-text pin was accepted');
    assert.match(pin.content[0].text, /EMET-DOC-082/);
    assert.ok(!pin.content[0].text.includes('current handoff is short'));
    const paged = data(await read({ doc_id: STATE, limit: 4000 }));
    assert.ok(paged.page && paged.page.next_offset !== null);
    assert.strictEqual(paged.page.size_unit, 'bytes');
    assert.strictEqual(paged.size_unit, 'characters');
    assert.strictEqual(paged.size_bytes, Buffer.byteLength(stateCurrent, 'utf8'));
    const whole = data(await read({ doc_id: STATE, limit: 0 }));
    assert.strictEqual(whole.content, stateCurrent);
    assert.ok(!('page' in whole));
    const tool = TOOLS.find((t) => t.name === 'read_doc');
    assert.match(tool.inputSchema.properties.limit.description, /refused/);
    assert.match(tool.inputSchema.properties.limit.description, /limit: 0 can exceed the gateway size/);
    assert.match(tool.inputSchema.properties.limit.description, /0 returns the whole document in one result/);
  });

  test('a history page names size_unit and size_bytes for the whole revision', async () => {
    const histPage = data(await history({ doc_id: HANDOFF, version: 3, limit: 4000 }));
    assert.strictEqual(histPage.size, handoffV3.length);
    assert.strictEqual(histPage.size_unit, 'characters');
    assert.strictEqual(histPage.size_bytes, Buffer.byteLength(handoffV3, 'utf8'));
    assert.strictEqual(histPage.page.size_unit, 'bytes');
    assert.strictEqual(histPage.page.size_bytes, histPage.size_bytes);
  });
});

testGroup('the reader stays read-only', () => {
  test('a paged read writes nothing to the document store', async () => {
    const before = store.writes.length;
    const res = await history({ doc_id: HANDOFF, version: 3, limit: 4000 });
    assert.ok(!res.isError);
    const extra = store.writes.slice(before).filter((line) => /documents/.test(line));
    assert.deepStrictEqual(extra, []);
  });

  test('readDocHistory has no write verb, and the annotation stays read-only', async () => {
    const src = fs.readFileSync(new URL('../src/tools.js', import.meta.url), 'utf8');
    const start = src.indexOf('export async function readDocHistory');
    const end = src.indexOf('\nexport ', start + 10);
    const body = src.slice(start, end);
    assert.ok(start > 0 && body.includes('pageContent'));
    assert.ok(!/\.(insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|bulkWrite|findOneAndUpdate|findOneAndDelete)\s*\(/.test(body));
    const { TOOL_ANNOTATIONS } = await import('../src/annotations.js');
    assert.strictEqual(TOOL_ANNOTATIONS.read_doc_history.readOnlyHint, true);
    const tool = TOOLS.find((t) => t.name === 'read_doc_history');
    assert.ok(tool.inputSchema.properties.offset);
    assert.ok(tool.inputSchema.properties.limit);
    assert.ok(tool.inputSchema.properties.expected_sha256);
    assert.ok(tool.inputSchema.properties.after_version);
    assert.match(tool.description, /next_offset/);
    assert.match(tool.description, /expected_sha256/);
    assert.match(tool.description, /WHOLE revision/);
    assert.match(tool.description, /after_version/);
    assert.match(tool.description, /has_more/);
    assert.match(tool.description, /total_versions/);
    assert.match(tool.inputSchema.properties.offset.description, /EMET-DOC-091/);
    assert.match(tool.inputSchema.properties.limit.description, /18,000/);
    assert.match(tool.inputSchema.properties.limit.description, /0 returns the whole/);
  });

});

// Both tools refuse a string limit with EMET-DOC-081. The 081 sentence names
// both, and each clause refuses. A clause that accepts fails this check.
function historyLimitSentences(text) {
  return String(text).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

function assertHistoryLimitNote(text) {
  const sentences = historyLimitSentences(text);
  const zero = sentences.find((s) => /limit[^.\n]{0,40}\b0\b/i.test(s));
  if (!zero) throw new Error('no sentence names limit 0');
  if (!/\b(whole|entire|full)\b/i.test(zero)) throw new Error('the limit 0 sentence does not say whole, entire, or full');
  if (!/gateway/i.test(zero)) throw new Error('the limit 0 sentence does not mention the gateway');
  if (!/20\s*kb|20,000|20000/i.test(zero)) throw new Error('the limit 0 sentence does not mention 20 KB');
  const pin = sentences.find((s) => /EMET-DOC-081/.test(s));
  if (!pin) throw new Error('no sentence carries EMET-DOC-081');
  if (!/18000/.test(pin)) throw new Error('the 081 sentence does not mention a string limit like 18000');
  const chunks = pin.replace(/read_doc_history/g, '\nHISTORY').replace(/read_doc/g, '\nREADDOC').split('\n');
  const history = chunks.find((c) => c.startsWith('HISTORY'));
  const readDoc = chunks.find((c) => c.startsWith('READDOC'));
  if (!history || !readDoc) throw new Error('the 081 sentence must name both tools');
  const refuses = (clause) => /\b(refus\w*|reject\w*)\b/i.test(clause);
  const accepts = (clause) => /\baccept\w*\b/i.test(clause);
  if (!refuses(history) || accepts(history)) throw new Error('the 081 sentence must say read_doc_history refuses, not accepts');
  if (!refuses(readDoc) || accepts(readDoc)) throw new Error('the 081 sentence must say read_doc refuses, not accepts');
}

testGroup('the limit notes are each checked inside their own sentence', () => {
  const live = TOOLS.find((t) => t.name === 'read_doc_history').description;
  const zeroSentence = 'limit: 0 returns the whole revision in one result, and that result can exceed the gateway size (about 20 KB). ';
  const pinSentence = 'limit must be a number, not a string: read_doc_history refuses a string limit such as "18000" (EMET-DOC-081), and read_doc refuses one too. ';
  test('the shipped description passes, and entire or rejects still pass', () => {
    assert.doesNotThrow(() => assertHistoryLimitNote(live));
    const reworded = live
      .replace('returns the whole revision', 'returns the entire revision')
      .replace('read_doc_history refuses', 'read_doc_history rejects');
    assert.notStrictEqual(reworded, live);
    assert.doesNotThrow(() => assertHistoryLimitNote(reworded));
    const full = live.replace('returns the whole revision', 'returns the full revision');
    assert.doesNotThrow(() => assertHistoryLimitNote(full));
  });
  test('saying either tool accepts a string limit is rejected', () => {
    const historyAccepts = live.replace('read_doc_history refuses', 'read_doc_history accepts');
    assert.notStrictEqual(historyAccepts, live);
    assert.throws(() => assertHistoryLimitNote(historyAccepts), /read_doc_history refuses/);
    const readDocAccepts = live.replace('and read_doc refuses', 'and read_doc accepts');
    assert.notStrictEqual(readDocAccepts, live);
    assert.throws(() => assertHistoryLimitNote(readDocAccepts), /read_doc refuses/);
  });
  test('saying limit 0 returns only the first page is rejected', () => {
    const firstPage = live.replace('returns the whole revision', 'returns only the first page');
    assert.notStrictEqual(firstPage, live);
    assert.throws(() => assertHistoryLimitNote(firstPage), /whole, entire, or full/);
  });
  test('removing either sentence, dropping 081, or flipping a verb is rejected', () => {
    assert.throws(() => assertHistoryLimitNote(live.replace(zeroSentence, '')), /limit 0/);
    assert.throws(() => assertHistoryLimitNote(live.replace(pinSentence, '')), /EMET-DOC-081/);
    assert.throws(() => assertHistoryLimitNote(live.replace('(EMET-DOC-081)', '')), /EMET-DOC-081/);
    assert.throws(() => assertHistoryLimitNote(live.replace('read_doc_history refuses', 'read_doc_history accepts')), /read_doc_history refuses/);
    assert.throws(() => assertHistoryLimitNote(live.replace('and read_doc refuses', 'and read_doc accepts')), /read_doc refuses/);
  });
});

await summary();
