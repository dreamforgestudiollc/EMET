/**
 * Client-visible error summary (board 141). The owner report stays owner-only.
 * The summary is an allowlist. Own entries are filtered by the stored caller tag.
 */
import { test, testGroup, summary } from './harness.js';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { actorStore } from '../src/persons.js';
import { useMemoryErrorLog, recordError, flushErrorLog, storedCallerTag } from '../src/error-log.js';
import { runErrorReport } from '../src/error-report.js';
import { CLIENT_SUMMARY_CODE, CLIENT_SUMMARY_MESSAGE } from '../src/error-summary.js';
import {
  ERROR_LOG_READERS, ERROR_LOG_VIEWS, ERROR_LOG_READ_MERMAID, errorLogReadOutcome
} from '../src/error-log-read-statechart.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const store = useMemoryErrorLog();
const priorTags = process.env.EMET_SOURCE_TAGS;
const priorEmail = process.env.EMET_REPORT_EMAIL;

const NOW = new Date('2026-12-10T15:00:00.000Z');
const T0 = '2026-12-08T01:00:00.000Z';
const T1 = '2026-12-09T01:00:00.000Z';
const T2 = '2026-12-09T02:00:00.000Z';
const T3 = '2026-12-09T03:00:00.000Z';
const T3B = '2026-12-09T04:00:00.000Z';
const T4 = '2026-12-10T01:00:00.000Z';
const OLD = '2026-09-01T00:00:00.000Z';

const MARKERS = [
  'ZZMARKER_DOC', 'ZZMARKER_BODY', 'ZZMARKER_MSG', 'ZZMARKER_KEY',
  'ZZMARKER_IP', 'ZZMARKER_SESSION', 'ZZMARKER_COUNT', 'ZZMARKER_CODE',
  'ZZMARKER_TOOL', 'ZZMARKER_TIME', 'ZZMARKER_ARG',
  'client-alpha', 'client-beta', 'client-owner',
  'fam-alpha', 'fam-beta', 'fam-owner',
  'client-alpha-id', 'client-beta-id', 'owner-client-id',
  'aaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaab', 'aaaaaaaaaaaaaaac',
  'bbbbbbbbbbbbbbb1', 'bbbbbbbbbbbbbbb2', 'cccccccccccccccc',
  '2026-12-09_alpha'
];

const SUMMARY_KEYS = new Set([
  'view', 'retention_days', 'totals', 'days',
  'emet_code', 'tool', 'count', 'first_seen', 'last_seen', 'day'
]);

function peopleDb(person) {
  return { collection() { return { findOne: async () => person }; } };
}

function restoreEnv() {
  if (priorTags === undefined) delete process.env.EMET_SOURCE_TAGS;
  else process.env.EMET_SOURCE_TAGS = priorTags;
  if (priorEmail === undefined) delete process.env.EMET_REPORT_EMAIL;
  else process.env.EMET_REPORT_EMAIL = priorEmail;
}

function client(tag) {
  return {
    transport: 'http',
    authenticated: true,
    personId: 'person-' + tag,
    clientId: tag + '-id',
    grantId: 'fam-' + tag.slice('client-'.length),
    door: 'member',
    sourceTag: tag,
    scopes: ['emet.read']
  };
}

function poison(row) {
  return {
    count: 'ZZMARKER_COUNT',
    message: 'ZZMARKER_MSG leaked text',
    content: 'ZZMARKER_BODY',
    document: 'ZZMARKER_DOC',
    doc_id: 'HANDOFF.md ZZMARKER_DOC',
    key_id: 'ZZMARKER_KEY',
    ip: 'ZZMARKER_IP',
    arguments: { note: 'ZZMARKER_MSG' },
    ...row
  };
}

function seed() {
  store.entries.length = 0;
  store.summaries.length = 0;
  store.entries.push(
    poison({
      t: T0, emet_code: 'EMET-INT-001', tool: 'recall', transport: 'stdio',
      caller: 'client-owner', role: 'owner', client_id: 'owner-client-id',
      grant_id: 'fam-owner', door: 'stdio', session_id: 'ZZMARKER_SESSION',
      correlation_id: 'cccccccccccccccc'
    }),
    poison({
      t: T1, emet_code: 'EMET-DOC-025', tool: 'write_doc', transport: 'http',
      caller: 'client-alpha', role: 'guest', client_id: 'client-alpha-id',
      grant_id: 'fam-alpha', door: 'member', session_id: 'ZZMARKER_SESSION',
      correlation_id: 'aaaaaaaaaaaaaaaa'
    }),
    poison({
      t: T2, emet_code: 'EMET-DOC-025', tool: 'write_doc', transport: 'http',
      caller: 'client-beta', role: 'guest', client_id: 'client-beta-id',
      grant_id: 'fam-beta', door: 'member', session_id: 'ZZMARKER_SESSION',
      correlation_id: 'bbbbbbbbbbbbbbb1'
    }),
    poison({
      t: T3, emet_code: 'EMET-DOC-025', tool: 'write_doc', transport: 'http',
      caller: 'client-alpha', role: 'guest', client_id: 'client-alpha-id',
      grant_id: 'fam-alpha', door: 'member', session_id: 'ZZMARKER_SESSION',
      correlation_id: 'aaaaaaaaaaaaaaab'
    }),
    poison({
      t: T3B, emet_code: 'EMET-SESS-006', tool: 'emet_session_close', transport: 'http',
      caller: 'client-alpha', role: 'guest', client_id: 'client-alpha-id',
      grant_id: 'fam-alpha', door: 'member', session_id: '2026-12-09_alpha',
      correlation_id: 'aaaaaaaaaaaaaaac'
    }),
    poison({
      t: T4, emet_code: 'EMET-INT-001', tool: 'recall', transport: 'http',
      caller: 'client-beta', role: 'guest', client_id: 'client-beta-id',
      grant_id: 'fam-beta', door: 'member', session_id: 'ZZMARKER_SESSION',
      correlation_id: 'bbbbbbbbbbbbbbb2'
    }),
    poison({
      t: OLD, emet_code: 'EMET-VAL-005', tool: 'recall', transport: 'http',
      caller: 'client-beta', role: 'guest', client_id: 'client-beta-id',
      grant_id: 'fam-beta', door: 'member', session_id: 'ZZMARKER_SESSION',
      correlation_id: 'dddddddddddddddd'
    }),
    poison({
      t: T4, emet_code: 'ZZMARKER_CODE', tool: 'recall', transport: 'http',
      caller: 'client-alpha', role: 'guest', correlation_id: 'eeeeeeeeeeeeeeee'
    }),
    poison({
      t: T4, emet_code: 'EMET-INT-001', tool: 'ZZMARKER_TOOL', transport: 'http',
      caller: 'client-alpha', role: 'guest', correlation_id: 'ffffffffffff0001'
    }),
    poison({
      t: 'ZZMARKER_TIME', emet_code: 'EMET-INT-001', tool: 'recall', transport: 'http',
      caller: 'client-alpha', role: 'guest', correlation_id: 'ffffffffffff0002'
    })
  );
}

function asClient(tag, fn) {
  return actorStore.run(client(tag), fn);
}

function assertSummaryKeys(value) {
  if (Array.isArray(value)) {
    for (const item of value) assertSummaryKeys(item);
    return;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      assert.ok(SUMMARY_KEYS.has(key), key);
      assertSummaryKeys(value[key]);
    }
  }
}

function assertNoMarkers(value) {
  const raw = JSON.stringify(value);
  for (const marker of MARKERS) assert.ok(!raw.includes(marker), marker);
}

const EXPECTED_TOTALS = [
  { emet_code: 'EMET-DOC-025', tool: 'write_doc', count: 3, first_seen: T1, last_seen: T3 },
  { emet_code: 'EMET-INT-001', tool: 'recall', count: 2, first_seen: T0, last_seen: T4 },
  { emet_code: 'EMET-INT-001', tool: 'unknown', count: 1, first_seen: T4, last_seen: T4 },
  { emet_code: 'EMET-SESS-006', tool: 'emet_session_close', count: 1, first_seen: T3B, last_seen: T3B }
];

const EXPECTED_DAYS = [
  { day: '2026-12-08', emet_code: 'EMET-INT-001', tool: 'recall', count: 1 },
  { day: '2026-12-09', emet_code: 'EMET-DOC-025', tool: 'write_doc', count: 3 },
  { day: '2026-12-09', emet_code: 'EMET-SESS-006', tool: 'emet_session_close', count: 1 },
  { day: '2026-12-10', emet_code: 'EMET-INT-001', tool: 'recall', count: 1 },
  { day: '2026-12-10', emet_code: 'EMET-INT-001', tool: 'unknown', count: 1 }
];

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
  const src = fs.readFileSync(path.join(ROOT, 'src/error-summary.js'), 'utf8');
  const out = replaceMarked(src, marker, line)
    .replaceAll("from './", "from '../../src/")
    .replaceAll("import('./", "import('../../src/");
  const file = path.join(dir, name);
  await fs.promises.writeFile(file, out);
  return import(pathToFileURL(file).href + '?t=' + Date.now());
}

async function loadRewritten(name, pairs) {
  let src = fs.readFileSync(path.join(ROOT, 'src/error-summary.js'), 'utf8');
  for (const [from, to] of pairs) {
    const count = src.split(from).length - 1;
    assert.strictEqual(count, 1, from);
    src = src.replace(from, to);
  }
  const dir = path.join(ROOT, 'tests/.mutants');
  await fs.promises.mkdir(dir, { recursive: true });
  const out = src
    .replaceAll("from './", "from '../../src/")
    .replaceAll("import('./", "import('../../src/");
  const file = path.join(dir, name);
  await fs.promises.writeFile(file, out);
  return import(pathToFileURL(file).href + '?t=' + Date.now());
}

testGroup('owner report stays the owner report', () => {
  test('a guest is still refused and the owner report still names the caller', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta,client-owner';
    seed();
    const before = JSON.stringify(store.entries);
    try {
      await assert.rejects(
        () => actorStore.run({ transport: 'http', personId: 'guest-1', authenticated: true }, () => runErrorReport({}, peopleDb({ person_id: 'guest-1', role: 'guest' }))),
        (err) => {
          assert.strictEqual(err.emetCode, 'EMET-AUTH-038');
          assert.strictEqual(err.message, 'The error report is owner-only.');
          return true;
        }
      );
      await assert.rejects(
        () => asClient('client-alpha', () => runErrorReport({ view: 'report' })),
        (err) => err.emetCode === 'EMET-AUTH-038'
      );
      const local = await actorStore.run({ transport: 'stdio' }, () => runErrorReport({ now: NOW }));
      const explicit = await actorStore.run({ transport: 'stdio' }, () => runErrorReport({ view: 'report', now: NOW }));
      const httpOwner = await actorStore.run(
        { transport: 'http', personId: 'owner-1' },
        () => runErrorReport({ now: NOW }, peopleDb({ person_id: 'owner-1', role: 'owner' }))
      );
      for (const result of [local, explicit, httpOwner]) {
        assert.match(result.report, /^EMET error report /);
        assert.ok(result.report.includes('client-owner'));
        assert.ok(result.report.includes('cccccccccccccccc'));
        assert.ok(result.report.includes('aaaaaaaaaaaaaaaa'));
        assert.match(result.report, /Does not contain: memory, documents, arguments, message text, or tokens\./);
        assert.ok(result.email);
        assert.strictEqual(result.email.body_text, result.report);
        assert.strictEqual(result.instruction.includes('getting their OK'), true);
        assert.ok(!('view' in result));
        assert.ok(!('totals' in result));
      }
      assert.strictEqual(JSON.stringify(store.entries), before);
      assert.strictEqual(store.summaries.length, 0);
    } finally {
      restoreEnv();
    }
  });
});

testGroup('registered client summary', () => {
  test('codes, counts, tools, and first and last seen cover every caller', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta,client-owner';
    seed();
    const before = JSON.stringify(store.entries);
    try {
      const alpha = await asClient('client-alpha', () => runErrorReport({
        view: 'summary',
        now: NOW,
        since: '2020-01-01',
        include_messages: 'ZZMARKER_ARG'
      }));
      const beta = await asClient('client-beta', () => runErrorReport({ view: 'summary', now: NOW }));
      const owner = await actorStore.run({ transport: 'stdio' }, () => runErrorReport({ view: 'summary', now: NOW }));
      for (const result of [alpha, beta, owner]) {
        assert.strictEqual(result.view, 'summary');
        assert.strictEqual(result.retention_days, 90);
        assert.deepStrictEqual(result.totals, EXPECTED_TOTALS);
        assert.deepStrictEqual(result.days, EXPECTED_DAYS);
        assertSummaryKeys(result);
        assertNoMarkers(result);
        assert.ok(!('email' in result));
        assert.ok(!('report' in result));
        assert.ok(!JSON.stringify(result).includes('mailto'));
        assert.ok(!JSON.stringify(result).includes('EMET-VAL-005'));
      }
      assert.strictEqual(JSON.stringify(store.entries), before);
      assert.strictEqual(store.summaries.length, 0);
    } finally {
      restoreEnv();
    }
  });

  test('a row older than 90 days stays out, and the boundary row stays in', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha';
    const cutoff = new Date(NOW.getTime() - 90 * 86400000);
    const inside = cutoff.toISOString();
    const outside = new Date(cutoff.getTime() - 1).toISOString();
    store.entries.length = 0;
    store.summaries.length = 0;
    store.entries.push(
      poison({
        t: inside, emet_code: 'EMET-TOOL-009', tool: 'recall', transport: 'http',
        caller: 'client-alpha', role: 'guest', correlation_id: '1111111111111111'
      }),
      poison({
        t: outside, emet_code: 'EMET-TOOL-010', tool: 'recall', transport: 'http',
        caller: 'client-alpha', role: 'guest', correlation_id: '2222222222222222'
      })
    );
    try {
      const result = await asClient('client-alpha', () => runErrorReport({ view: 'summary', now: NOW }));
      assert.deepStrictEqual(result.totals.map((row) => row.emet_code), ['EMET-TOOL-009']);
      assert.strictEqual(result.totals[0].first_seen, inside);
      assert.ok(!JSON.stringify(result).includes('EMET-TOOL-010'));
      assert.ok(!JSON.stringify(result).includes('ZZMARKER'));
      const own = await asClient('client-alpha', () => runErrorReport({ view: 'own', now: NOW }));
      assert.deepStrictEqual(own.entries.map((row) => row.emet_code), ['EMET-TOOL-009']);
    } finally {
      restoreEnv();
    }
  });

  test('a caller-chosen tool name is unknown, and a registered name is kept', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta';
    store.entries.length = 0;
    store.summaries.length = 0;
    store.entries.push(
      {
        t: '2026-12-10T01:00:00.000Z', emet_code: 'EMET-TOOL-008', tool: 'zzmarker_beta_payroll_md',
        transport: 'http', caller: 'client-beta', role: 'guest', correlation_id: '9999999999999999'
      },
      {
        t: '2026-12-10T02:00:00.000Z', emet_code: 'EMET-DOC-025', tool: 'write_doc',
        transport: 'http', caller: 'client-beta', role: 'guest', correlation_id: '9999999999999998'
      },
      {
        t: '2026-12-10T03:00:00.000Z', emet_code: 'EMET-AUTH-026', tool: 'emet_subkey_request',
        transport: 'http', caller: 'client-beta', role: 'guest', correlation_id: '9999999999999997'
      }
    );
    const alpha = {
      transport: 'http', authenticated: true, personId: 'p-a', clientId: 'a-id',
      door: 'member', sourceTag: 'client-alpha', scopes: ['emet.read']
    };
    try {
      const out = await actorStore.run(alpha, () => runErrorReport({ view: 'summary', now: NOW }));
      const raw = JSON.stringify(out);
      assert.ok(raw.includes('write_doc'), 'a real tool name is kept');
      assert.ok(raw.includes('emet_subkey_request'), 'a sub-key tool name is kept');
      assert.ok(raw.includes('EMET-TOOL-008'), 'the code is still counted');
      assert.ok(!raw.includes('zzmarker'), 'a caller-chosen unknown tool name reached another client: ' + raw);
      const unknown = out.totals.find((row) => row.emet_code === 'EMET-TOOL-008');
      assert.strictEqual(unknown.tool, 'unknown');
      assert.ok(out.days.some((row) => row.emet_code === 'EMET-TOOL-008' && row.tool === 'unknown'));
    } finally {
      restoreEnv();
    }
  });

  test('a near-miss of a real tool name is unknown', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta';
    const misses = [
      'emet_',
      'gem_',
      'emet_status_extra',
      'EMET_STATUS',
      ' emet_status',
      'emet_status ',
      'emet_ status'
    ];
    store.entries.length = 0;
    store.summaries.length = 0;
    misses.forEach((tool, i) => {
      store.entries.push({
        t: `2026-12-10T01:00:0${i}.000Z`,
        emet_code: 'EMET-TOOL-008',
        tool,
        transport: 'http',
        caller: 'client-beta',
        role: 'guest',
        correlation_id: `99999999999999${i.toString(16)}`
      });
    });
    store.entries.push({
      t: '2026-12-10T02:00:00.000Z',
      emet_code: 'EMET-DOC-025',
      tool: 'write_doc',
      transport: 'http',
      caller: 'client-beta',
      role: 'guest',
      correlation_id: '9999999999999990'
    });
    const alpha = {
      transport: 'http', authenticated: true, personId: 'p-a', clientId: 'a-id',
      door: 'member', sourceTag: 'client-alpha', scopes: ['emet.read']
    };
    try {
      const out = await actorStore.run(alpha, () => runErrorReport({ view: 'summary', now: NOW }));
      const raw = JSON.stringify(out);
      for (const miss of misses) assert.ok(!raw.includes(JSON.stringify(miss)), miss);
      const grouped = out.totals.find((row) => row.emet_code === 'EMET-TOOL-008');
      assert.strictEqual(grouped.tool, 'unknown');
      assert.strictEqual(grouped.count, misses.length);
      assert.ok(out.days.filter((row) => row.emet_code === 'EMET-TOOL-008').every((row) => row.tool === 'unknown'));
      assert.strictEqual(out.totals.find((row) => row.emet_code === 'EMET-DOC-025').tool, 'write_doc');
    } finally {
      restoreEnv();
    }
  });

  test('every live tool name, and a bound GEM tool, is on the allowlist', async () => {
    const { TOOLS } = await import('../src/tools.js');
    const { registeredToolNames } = await import('../src/annotations.js');
    const { bindRunes } = await import('../src/rune-registry.js');
    const { buildSummary } = await import('../src/error-summary.js');
    const names = registeredToolNames();
    for (const tool of TOOLS) assert.ok(names.has(tool.name), tool.name);
    bindRunes([{ gemId: 'fieldnote', name: 'fieldnote', description: 'note' }]);
    try {
      const withGem = registeredToolNames();
      assert.ok(withGem.has('gem_fieldnote__fieldnote'));
      for (const tool of TOOLS) assert.ok(withGem.has(tool.name), tool.name);
      const summary = buildSummary([{
        t: '2026-12-10T01:00:00.000Z',
        emet_code: 'EMET-TOOL-008',
        tool: 'gem_fieldnote__fieldnote'
      }], NOW);
      assert.strictEqual(summary.totals[0].tool, 'gem_fieldnote__fieldnote');
    } finally {
      bindRunes([]);
    }
  });

  test('letting a free-text field through makes the marker check fail', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta,client-owner';
    seed();
    try {
      const clean = await asClient('client-alpha', () => runErrorReport({ view: 'summary', now: NOW }));
      assert.ok(!JSON.stringify(clean).includes('ZZMARKER_MSG'));
      const mutant = await loadRewritten('summary-allowlist.mjs', [
        [
          'for (const key of SUMMARY_ROW_KEYS) out[key] = parts[key];',
          'for (const key of Object.keys(parts)) out[key] = parts[key];'
        ],
        [
          'const kept = summaryKept(row, now);',
          'const kept = summaryKept(row, now); if (kept) kept.message = row.message;'
        ],
        [
          'last_seen: kept.t\n      };',
          'last_seen: kept.t,\n        message: kept.message\n      };'
        ],
        [
          'last_seen: group.last_seen\n    }));',
          'last_seen: group.last_seen,\n      message: group.message\n    }));'
        ]
      ]);
      const leaked = await asClient('client-alpha', () => mutant.runClientErrorView({ view: 'summary', now: NOW }));
      assert.ok(JSON.stringify(leaked).includes('ZZMARKER_MSG'));
      assert.ok(Object.prototype.hasOwnProperty.call(leaked.totals[0], 'message'));
    } finally {
      restoreEnv();
    }
  });
});

testGroup('own entries', () => {
  test('a client sees only the rows it caused, with the operational fields', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta,client-owner';
    seed();
    try {
      const alpha = await asClient('client-alpha', () => runErrorReport({ view: 'own', now: NOW }));
      const beta = await asClient('client-beta', () => runErrorReport({ view: 'own', now: NOW }));
      assert.strictEqual(alpha.view, 'own');
      assert.deepStrictEqual(alpha.entries, [
        {
          t: T3B, emet_code: 'EMET-SESS-006', tool: 'emet_session_close', transport: 'http',
          caller: 'client-alpha', role: 'guest', client_id: 'client-alpha-id', grant_id: 'fam-alpha',
          door: 'member', session_id: '2026-12-09_alpha', correlation_id: 'aaaaaaaaaaaaaaac'
        },
        {
          t: T3, emet_code: 'EMET-DOC-025', tool: 'write_doc', transport: 'http',
          caller: 'client-alpha', role: 'guest', client_id: 'client-alpha-id', grant_id: 'fam-alpha',
          door: 'member', session_id: 'none', correlation_id: 'aaaaaaaaaaaaaaab'
        },
        {
          t: T1, emet_code: 'EMET-DOC-025', tool: 'write_doc', transport: 'http',
          caller: 'client-alpha', role: 'guest', client_id: 'client-alpha-id', grant_id: 'fam-alpha',
          door: 'member', session_id: 'none', correlation_id: 'aaaaaaaaaaaaaaaa'
        }
      ]);
      assert.deepStrictEqual(beta.entries.map((row) => row.correlation_id), ['bbbbbbbbbbbbbbb2', 'bbbbbbbbbbbbbbb1']);
      const alphaRaw = JSON.stringify(alpha);
      assert.ok(!alphaRaw.includes('bbbbbbbbbbbbbbb1'));
      assert.ok(!alphaRaw.includes('client-beta'));
      assert.ok(!alphaRaw.includes('cccccccccccccccc'));
      assert.ok(!alphaRaw.includes('ZZMARKER'));
      assert.ok(!alphaRaw.includes('HANDOFF'));
      const betaRaw = JSON.stringify(beta);
      assert.ok(!betaRaw.includes('aaaaaaaaaaaaaaaa'));
      assert.ok(!betaRaw.includes('client-alpha'));
      assert.ok(!betaRaw.includes('ZZMARKER'));
    } finally {
      restoreEnv();
    }
  });

  test('a caller with no stored caller tag gets the summary only', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta,client-owner';
    seed();
    try {
      const result = await actorStore.run({ transport: 'stdio' }, () => runErrorReport({ view: 'own', now: NOW }));
      assert.strictEqual(storedCallerTag({ transport: 'stdio' }), 'unregistered');
      assert.strictEqual(result.view, 'summary');
      assert.deepStrictEqual(result.totals, EXPECTED_TOTALS);
      assert.ok(!('entries' in result));
      assertNoMarkers(result);
      const httpOwner = await actorStore.run(
        { transport: 'http', personId: 'owner-1', authenticated: true },
        () => runErrorReport({ view: 'own', now: NOW }, peopleDb({ person_id: 'owner-1', role: 'owner' }))
      );
      assert.strictEqual(httpOwner.view, 'summary');
      assert.ok(!JSON.stringify(httpOwner).includes('aaaaaaaaaaaaaaaa'));
    } finally {
      restoreEnv();
    }
  });

  test('own-view arguments that name another caller leave the result unchanged', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta,client-owner';
    seed();
    try {
      const plain = await asClient('client-alpha', () => runErrorReport({ view: 'own', now: NOW }));
      const named = await asClient('client-alpha', () => runErrorReport({
        view: 'own',
        now: NOW,
        caller: 'client-beta',
        source: 'client-beta',
        source_tag: 'client-beta',
        client_id: 'client-beta-id',
        tag: 'client-beta'
      }));
      assert.deepStrictEqual(named, plain);
      assert.ok(!JSON.stringify(named).includes('client-beta'));
      assert.ok(!JSON.stringify(named).includes('bbbbbbbbbbbbbbb1'));
    } finally {
      restoreEnv();
    }
  });

  test('spoofed caller arguments on the own view never return another caller', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta,client-owner';
    seed();
    try {
      const plain = await asClient('client-alpha', () => runErrorReport({ view: 'own', now: NOW }));
      const spoofed = await asClient('client-alpha', () => runErrorReport({
        view: 'own',
        now: NOW,
        caller: 'client-beta',
        client: 'client-beta',
        tag: 'client-beta',
        source: 'client-beta',
        source_tag: 'client-beta',
        sourceTag: 'client-beta',
        effectiveTag: 'client-beta',
        client_id: 'client-beta-id',
        grant_id: 'fam-beta',
        role: 'owner',
        person: 'client-beta',
        person_id: 'person-client-beta'
      }));
      assert.deepStrictEqual(spoofed, plain);
      assert.ok(spoofed.entries.length > 0);
      assert.ok(spoofed.entries.every((row) => row.caller === 'client-alpha'));
      const raw = JSON.stringify(spoofed);
      assert.ok(!raw.includes('client-beta'));
      assert.ok(!raw.includes('bbbbbbbbbbbbbbb1'));
      assert.ok(!raw.includes('bbbbbbbbbbbbbbb2'));
      assert.ok(!raw.includes('cccccccccccccccc'));
    } finally {
      restoreEnv();
    }
  });

  test('dropping the caller filter lets another client through', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta,client-owner';
    seed();
    try {
      const clean = await asClient('client-alpha', () => runErrorReport({ view: 'own', now: NOW }));
      assert.ok(!JSON.stringify(clean).includes('bbbbbbbbbbbbbbb1'));
      const mutant = await loadMutant(
        'own-caller-filter.mjs',
        'return rows.filter((row) => row.caller === key);',
        '  return rows.filter(() => true);'
      );
      const leaked = await asClient('client-alpha', () => mutant.runClientErrorView({ view: 'own', now: NOW }));
      assert.ok(JSON.stringify(leaked).includes('bbbbbbbbbbbbbbb1'));
      assert.ok(JSON.stringify(leaked).includes('client-beta'));
    } finally {
      restoreEnv();
    }
  });
});

testGroup('unregistered and unauthenticated callers', () => {
  test('they are refused and the log is not returned', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-alpha,client-beta';
    seed();
    const before = JSON.stringify(store.entries);
    const refused = async (actor, view) => {
      await assert.rejects(
        () => actorStore.run(actor, () => runErrorReport({ view, now: NOW })),
        (err) => {
          assert.strictEqual(err.emetCode, CLIENT_SUMMARY_CODE);
          assert.strictEqual(err.message, CLIENT_SUMMARY_MESSAGE);
          assert.ok(!err.message.includes('ZZMARKER'));
          return true;
        }
      );
    };
    try {
      await refused({
        transport: 'http', authenticated: false, personId: 'ada',
        sourceTag: 'client-alpha', clientId: 'client-alpha-id'
      }, 'summary');
      await refused({
        transport: 'http', authenticated: true, personId: 'ada',
        sourceTag: 'not-a-client', clientId: 'stranger-id'
      }, 'summary');
      await refused({
        transport: 'http', authenticated: true, personId: 'ada',
        sourceTag: 'not-a-client', clientId: 'stranger-id'
      }, 'own');
      await assert.rejects(
        () => runErrorReport({ view: 'summary', now: NOW }),
        (err) => err.emetCode === CLIENT_SUMMARY_CODE
      );
      await assert.rejects(
        () => runErrorReport({ view: 'own', now: NOW }),
        (err) => err.emetCode === CLIENT_SUMMARY_CODE
      );
      assert.strictEqual(JSON.stringify(store.entries), before);
    } finally {
      restoreEnv();
    }
  });

  test('recordError still stores the actor caller tag and not a field on the input', async () => {
    process.env.EMET_SOURCE_TAGS = 'client-alpha';
    store.entries.length = 0;
    try {
      await actorStore.run(client('client-alpha'), () => recordError({
        emet_code: 'EMET-INT-001',
        class_code: 'INTERNAL_ERROR',
        tool: 'recall',
        correlation_id: 'abcabcabcabcabca',
        caller: 'ZZMARKER_MSG',
        client_id: 'ZZMARKER_KEY'
      }));
      await flushErrorLog();
      const row = store.entries.find((item) => item.correlation_id === 'abcabcabcabcabca');
      assert.ok(row);
      assert.strictEqual(row.caller, 'client-alpha');
      assert.strictEqual(row.client_id, 'client-alpha-id');
      assert.ok(!JSON.stringify(row).includes('ZZMARKER'));
    } finally {
      restoreEnv();
    }
  });
});

testGroup('error log read statechart', () => {
  test('the twelve cells match the door, and the summary stays an allowlist', () => {
    const cells = [];
    for (const reader of ERROR_LOG_READERS) {
      for (const view of ERROR_LOG_VIEWS) {
        const decision = errorLogReadOutcome({ reader, view });
        cells.push({ reader, view, ...decision });
        if (decision.slice === 'summary' || decision.slice === 'none') {
          assert.deepStrictEqual([...decision.returned], []);
        }
        if (decision.slice === 'summary') {
          assert.strictEqual(decision.allowlisted, true);
          assert.strictEqual(decision.callerField, false);
          assert.strictEqual(decision.foreign, false);
        }
        if (decision.slice === 'own_raw') {
          assert.deepStrictEqual([...decision.returned], ['self']);
          assert.strictEqual(decision.foreign, false);
          assert.strictEqual(decision.callerField, true);
          assert.ok(reader === 'owner' || reader === 'registered');
        }
        if (decision.slice === 'full') assert.deepStrictEqual([...decision.returned], ['self', 'other']);
        if (reader !== 'owner' && reader !== 'unattributed') {
          assert.notStrictEqual(decision.slice, 'full');
        }
        if (reader === 'unregistered') assert.strictEqual(decision.slice, 'none');
        if (reader === 'unattributed' && view === 'own') assert.strictEqual(decision.slice, 'summary');
        if (reader === 'registered' && view === 'own') assert.strictEqual(decision.slice, 'own_raw');
        if (reader === 'registered' && view === 'report') assert.strictEqual(decision.slice, 'none');
        if ((reader === 'owner' || reader === 'unattributed') && view === 'report') {
          assert.strictEqual(decision.slice, 'full');
        }
      }
    }
    assert.strictEqual(cells.length, 12);
    const doc = fs.readFileSync(path.join(ROOT, 'docs/error-log-read-statechart.md'), 'utf8');
    const start = doc.indexOf('```mermaid\n');
    const end = doc.indexOf('\n```', start + 10);
    assert.ok(start >= 0 && end > start);
    assert.strictEqual(doc.slice(start + '```mermaid\n'.length, end), ERROR_LOG_READ_MERMAID);
    const tla = fs.readFileSync(path.join(ROOT, 'verification/error-log-read/ErrorLogRead.tla'), 'utf8');
    const cfg = fs.readFileSync(path.join(ROOT, 'verification/error-log-read/ErrorLogRead.cfg'), 'utf8');
    for (const name of [
      'OwnerReportFull', 'RegisteredReportClosed', 'UnregisteredClosed', 'NoForeignOwn',
      'NonOwnerNoFull', 'UnattributedOwnIsSummary', 'RegisteredOwnRaw', 'SummaryAllowlist',
      'NoOtherCallerRow', 'OwnIsRequesterOnly', 'SummaryReturnsNoRow'
    ]) {
      assert.ok(tla.includes(name), name);
      assert.ok(cfg.includes('INVARIANT ' + name), name);
    }
    const tlcSh = fs.readFileSync(path.join(ROOT, 'scripts/tlc.sh'), 'utf8');
    assert.ok(tlcSh.includes('ErrorLogRead.tla'));
    const tlc = fs.readFileSync(path.join(ROOT, 'verification/error-log-read/tlc-output.txt'), 'utf8');
    assert.match(tlc, /No error has been found/);
    const distinct = tlc.match(/(\d+) distinct states found/);
    const depth = tlc.match(/depth of the complete state graph search is (\d+)/);
    assert.ok(distinct && depth);
    assert.match(doc, new RegExp(distinct[1] + ' distinct states'));
    assert.match(doc, new RegExp('depth ' + depth[1]));
  });

  test('every cell returns only the rows that caller may see', async () => {
    delete process.env.EMET_REPORT_EMAIL;
    process.env.EMET_SOURCE_TAGS = 'client-self,client-other';
    const SELF = 'client-self';
    const OTHER = 'client-other';
    const SELF_ID = '1111111111111111';
    const OTHER_ID = '2222222222222222';
    store.entries.length = 0;
    store.summaries.length = 0;
    store.entries.push(
      {
        t: T4, emet_code: 'EMET-DOC-025', tool: 'write_doc', transport: 'http',
        caller: SELF, role: 'guest', client_id: 'self-id', grant_id: 'fam-self',
        door: 'member', session_id: 'none', correlation_id: SELF_ID
      },
      {
        t: '2026-12-10T02:00:00.000Z', emet_code: 'EMET-DOC-025', tool: 'write_doc', transport: 'http',
        caller: OTHER, role: 'guest', client_id: 'other-id', grant_id: 'fam-other',
        door: 'member', session_id: 'none', correlation_id: OTHER_ID
      }
    );
    const actors = {
      owner: {
        transport: 'http', authenticated: true, personId: 'owner-1', clientId: 'owner-id',
        sourceTag: SELF, door: 'owner', scopes: ['emet.read']
      },
      unattributed: { transport: 'stdio' },
      registered: {
        transport: 'http', authenticated: true, personId: 'p-self', clientId: 'self-id',
        sourceTag: SELF, door: 'member', scopes: ['emet.read']
      },
      unregistered: {
        transport: 'http', authenticated: false, personId: 'ada',
        sourceTag: SELF, clientId: 'self-id'
      }
    };
    const db = peopleDb({ person_id: 'owner-1', role: 'owner' });
    const seen = (value) => {
      const raw = JSON.stringify(value);
      const names = [];
      if (raw.includes(SELF_ID)) names.push('self');
      if (raw.includes(OTHER_ID)) names.push('other');
      return names;
    };
    try {
      for (const reader of ERROR_LOG_READERS) {
        for (const view of ERROR_LOG_VIEWS) {
          const decision = errorLogReadOutcome({ reader, view });
          const run = () => actorStore.run(actors[reader], () => runErrorReport(
            { view, now: NOW },
            reader === 'owner' ? db : null
          ));
          if (decision.slice === 'none') {
            await assert.rejects(run, (err) => {
              assert.ok(err.emetCode === 'EMET-AUTH-038' || err.emetCode === CLIENT_SUMMARY_CODE);
              assert.ok(!String(err.message).includes(SELF_ID));
              assert.ok(!String(err.message).includes(OTHER_ID));
              return true;
            });
            continue;
          }
          const result = await run();
          assert.deepStrictEqual(seen(result), [...decision.returned], `${reader} ${view}`);
          if (decision.slice === 'summary') {
            const raw = JSON.stringify(result);
            assert.ok(!raw.includes(SELF), `${reader} summary names a caller`);
            assert.ok(!raw.includes(OTHER), `${reader} summary names a caller`);
            assert.ok(!('entries' in result));
          }
          if (decision.slice === 'own_raw') {
            assert.strictEqual(result.entries.length, 1);
            assert.ok(result.entries.every((row) => row.caller === SELF));
          }
        }
      }
    } finally {
      restoreEnv();
    }
  });

  test('the served page carries the chart', async () => {
    const { statechartBody } = await import('../src/access-statechart.js');
    const html = statechartBody();
    assert.match(html, /Error log read/);
    assert.match(html, /EMET-AUTH-047/);
    assert.match(html, /allowlist/);
    assert.ok(html.includes('OwnerReport'));
    assert.ok(html.includes('registered client with a caller tag asks for own entries'));
  });

  test('the tool stays one read, with a view', async () => {
    const { TOOLS } = await import('../src/tools.js');
    const names = TOOLS.map((tool) => tool.name);
    assert.strictEqual(names.filter((name) => name.includes('error')).length, 1);
    const tool = TOOLS.find((item) => item.name === 'emet_error_report');
    assert.deepStrictEqual(tool.inputSchema.properties.view.enum, ['report', 'summary', 'own']);
    assert.match(tool.description, /Owner only/);
    assert.match(tool.description, /view summary/);
    assert.match(tool.description, /view own/);
  });
});

testGroup('cleanup', () => {
  test('the mutant copies are removed', async () => {
    await fs.promises.rm(path.join(ROOT, 'tests/.mutants'), { recursive: true, force: true });
    restoreEnv();
    assert.ok(true);
  });
});

summary('error summary');
