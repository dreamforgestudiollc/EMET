/**
 * Stdio unhandled rejection. One stderr line, one error-log row, process
 * stays up. HTTP does not install the handler, so Node still exits 1.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, summary } from './harness.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHILD = path.join(ROOT, 'tests', 'stdio-rejection-child.mjs');

function takeStderr(fn) {
  const chunks = [];
  const orig = process.stderr.write;
  process.stderr.write = (chunk, enc, cb) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (typeof enc === 'function') enc();
    else if (typeof cb === 'function') cb();
    return true;
  };
  return Promise.resolve().then(fn).finally(() => {
    process.stderr.write = orig;
  }).then(() => chunks.join(''));
}

console.log('\n=== Stdio unhandled rejection ===');

const {
  logStdioUnhandledRejection,
  stdioRejectionLine,
  stdioRejectionWindowCount,
  resetStdioRejectionLimitForTests,
  flushStdioRejectionSuppressed,
  STDIO_UNHANDLED_REJECTION_CODE
} = await import('../src/stdio-rejection.js');
const { writeCrashLog } = await import('../src/crash-log.js');
const { useMemoryErrorLog, flushErrorLog, queryErrorLog, _resetErrorLogForTests } = await import('../src/error-log.js');
const { composeErrorReport } = await import('../src/error-report.js');
const { buildSummary, buildOwn, runClientErrorView } = await import('../src/error-summary.js');
const { registerSecretsFromEnv } = await import('../src/redact.js');
const { actorStore } = await import('../src/persons.js');

test('the stderr line is the message only', () => {
  const err = new Error('disk full');
  err.stack = 'Error: disk full\n    at secretFrame (src/index.js:1:1)';
  assert.equal(stdioRejectionLine(err), '[emet] WARNING: unhandled rejection: disk full');
  assert.equal(stdioRejectionLine(err).includes('secretFrame'), false);
  assert.equal(stdioRejectionLine({ stack: 'secretFrame', env: 'MONGODB_URI=x' }), '[emet] WARNING: unhandled rejection');
});

test('a registered env secret in the message is masked', () => {
  const secret = 'operator-test-secret-value';
  process.env.EMET_OPERATOR_TEST_TOKEN = secret;
  registerSecretsFromEnv();
  try {
    const line = stdioRejectionLine(new Error(`failed with ${secret}`));
    assert.equal(line.includes(secret), false);
    assert.equal(line, '[emet] WARNING: unhandled rejection: failed with *****');
  } finally {
    delete process.env.EMET_OPERATOR_TEST_TOKEN;
  }
});

test('the rejection is recorded and the report names the code', async () => {
  resetStdioRejectionLimitForTests();
  const store = useMemoryErrorLog();
  const err = new Error('kept running');
  err.stack = 'STACKTRACE-TOKEN';
  const text = await takeStderr(() => logStdioUnhandledRejection(err));
  await flushErrorLog();
  assert.equal(text, '[emet] WARNING: unhandled rejection: kept running\n');
  assert.equal(text.includes('STACKTRACE-TOKEN'), false);
  assert.equal(store.entries.length, 1);
  assert.equal(store.entries[0].emet_code, STDIO_UNHANDLED_REJECTION_CODE);
  assert.equal(store.entries[0].tool, 'unhandled_rejection');
  assert.equal(store.entries[0].role, 'owner');
  assert.equal(store.entries[0].door, 'stdio');
  assert.equal(store.entries[0].transport, 'stdio');
  assert.equal(store.entries[0].client_id, 'stdio');
  assert.equal(store.entries[0].caller, 'unregistered');
  const rows = await queryErrorLog({ codes: [STDIO_UNHANDLED_REJECTION_CODE] });
  const report = composeErrorReport(rows, { now: new Date('2026-12-10T00:00:00.000Z'), shortId: 'abc123' });
  assert.match(report.report, /EMET-INT-002  Unhandled rejection on the stdio server  1   unhandled_rejection/);
  assert.equal(report.report.includes('kept running'), false);
});

test('the summary counts the row as unknown and another caller does not receive it', async () => {
  resetStdioRejectionLimitForTests();
  const previous = process.env.EMET_SOURCE_TAGS;
  process.env.EMET_SOURCE_TAGS = 'client-alpha';
  try {
    const store = useMemoryErrorLog();
    await takeStderr(() => logStdioUnhandledRejection(new Error('kept running')));
    await flushErrorLog();
    const now = new Date();
    const summary = buildSummary(store.entries, now);
    const total = summary.totals.find((row) => row.emet_code === STDIO_UNHANDLED_REJECTION_CODE);
    assert.ok(total);
    assert.equal(total.tool, 'unknown');
    assert.equal(JSON.stringify(summary).includes('unhandled_rejection'), false);
    assert.equal(JSON.stringify(summary).includes('owner'), false);
    const foreign = buildOwn(store.entries, 'client-alpha', now);
    assert.equal(foreign.view, 'own');
    assert.equal(foreign.entries.length, 0);
    const alpha = {
      transport: 'http', authenticated: true, personId: 'p-a', clientId: 'a-id',
      sourceTag: 'client-alpha', scopes: ['emet.read']
    };
    const own = await actorStore.run(alpha, () => runClientErrorView({ view: 'own', now }));
    assert.equal(own.view, 'own');
    assert.equal(own.entries.length, 0);
    const seen = await actorStore.run(alpha, () => runClientErrorView({ view: 'summary', now }));
    assert.equal(seen.totals.find((row) => row.emet_code === STDIO_UNHANDLED_REJECTION_CODE).tool, 'unknown');
    const local = await actorStore.run({
      personId: null, clientId: 'stdio', scopes: [], transport: 'stdio', authenticated: false
    }, () => runClientErrorView({ view: 'own', now }));
    assert.equal(local.view, 'summary');
    assert.equal(local.totals.find((row) => row.emet_code === STDIO_UNHANDLED_REJECTION_CODE).tool, 'unknown');
  } finally {
    if (previous === undefined) delete process.env.EMET_SOURCE_TAGS;
    else process.env.EMET_SOURCE_TAGS = previous;
  }
});

test('one line and one row per code per minute, then the suppressed count', async () => {
  resetStdioRejectionLimitForTests();
  let calls = 0;
  const record = () => { calls += 1; return Promise.resolve(); };
  const text = await takeStderr(async () => {
    await logStdioUnhandledRejection(new Error('burst'), record, 0);
    await logStdioUnhandledRejection(new Error('burst'), record, 1000);
    await logStdioUnhandledRejection(new Error('burst'), record, 2000);
    await logStdioUnhandledRejection(new Error('other'), record, 3000);
    await logStdioUnhandledRejection(new Error('burst'), record, 60000);
  });
  assert.equal(calls, 2);
  assert.equal(stdioRejectionWindowCount(), 1);
  assert.deepStrictEqual(text.split('\n').filter((line) => line !== ''), [
    '[emet] WARNING: unhandled rejection: burst',
    '[emet] WARNING: unhandled rejection: burst (3 suppressed)'
  ]);
});

test('a trailing burst is printed without a later rejection', async () => {
  resetStdioRejectionLimitForTests();
  const text = await takeStderr(async () => {
    await logStdioUnhandledRejection(new Error('burst'), () => Promise.resolve(), 0);
    await logStdioUnhandledRejection(new Error('burst'), () => Promise.resolve(), 1000);
    await logStdioUnhandledRejection(new Error('burst'), () => Promise.resolve(), 2000);
    await logStdioUnhandledRejection(new Error('burst'), () => Promise.resolve(), 3000);
    flushStdioRejectionSuppressed();
    flushStdioRejectionSuppressed();
  });
  assert.deepStrictEqual(text.split('\n').filter((line) => line !== ''), [
    '[emet] WARNING: unhandled rejection: burst',
    '[emet] WARNING: unhandled rejection (3 suppressed)'
  ]);
});

test('a thousand distinct messages stay inside the per-minute cap', async () => {
  resetStdioRejectionLimitForTests();
  const store = useMemoryErrorLog();
  const text = await takeStderr(async () => {
    for (let i = 0; i < 1000; i++) {
      await logStdioUnhandledRejection(new Error(`distinct rejection ${i}`), undefined, i);
    }
  });
  await flushErrorLog();
  const lines = text.split('\n').filter((line) => line.includes('unhandled rejection'));
  const rows = store.entries.filter((row) => row.emet_code === STDIO_UNHANDLED_REJECTION_CODE);
  assert.equal(lines.length, 1);
  assert.equal(rows.length, 1);
  assert.equal(stdioRejectionWindowCount(), 1);
  assert.equal(text.includes('distinct rejection 1'), false);
  assert.match(lines[0], /distinct rejection 0/);
});

test('a failed store write prints once per minute and is not retried', async () => {
  resetStdioRejectionLimitForTests();
  _resetErrorLogForTests();
  const store = useMemoryErrorLog();
  store.fail = true;
  const text = await takeStderr(async () => {
    await logStdioUnhandledRejection(new Error('alpha'));
    await logStdioUnhandledRejection(new Error('beta'));
    await logStdioUnhandledRejection(new Error('alpha'));
  });
  assert.equal(store.entries.length, 0);
  assert.deepStrictEqual(text.split('\n').filter((line) => line === 'error log write failed'), ['error log write failed']);
  assert.equal(text.split('\n').filter((line) => line.includes('unhandled rejection')).length, 1);
});

test('a store that throws is skipped and is not recorded again', async () => {
  resetStdioRejectionLimitForTests();
  const leaks = [];
  const onLeak = (reason) => { leaks.push(reason); };
  process.on('unhandledRejection', onLeak);
  let calls = 0;
  try {
    const text = await takeStderr(() => logStdioUnhandledRejection(new Error('once'), () => {
      calls += 1;
      throw new Error('store down');
    }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(text, '[emet] WARNING: unhandled rejection: once\n');
    assert.equal(calls, 1);
    assert.equal(leaks.length, 0);
  } finally {
    process.removeListener('unhandledRejection', onLeak);
  }
});

test('a store that rejects is skipped and does not loop', async () => {
  resetStdioRejectionLimitForTests();
  const leaks = [];
  const onLeak = (reason) => { leaks.push(reason); };
  process.on('unhandledRejection', onLeak);
  let calls = 0;
  try {
    const text = await takeStderr(() => logStdioUnhandledRejection(new Error('once'), () => {
      calls += 1;
      return Promise.reject(new Error('store down'));
    }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(text, '[emet] WARNING: unhandled rejection: once\n');
    assert.equal(calls, 1);
    assert.equal(leaks.length, 0);
  } finally {
    process.removeListener('unhandledRejection', onLeak);
  }
});

test('the memory log swallows a failed write and the warning still lands', async () => {
  resetStdioRejectionLimitForTests();
  _resetErrorLogForTests();
  const store = useMemoryErrorLog();
  store.fail = true;
  const leaks = [];
  const onLeak = (reason) => { leaks.push(reason); };
  process.on('unhandledRejection', onLeak);
  try {
    const text = await takeStderr(() => logStdioUnhandledRejection(new Error('once')));
    await flushErrorLog();
    assert.match(text, /\[emet\] WARNING: unhandled rejection: once/);
    assert.equal(store.entries.length, 0);
    assert.equal(leaks.length, 0);
  } finally {
    process.removeListener('unhandledRejection', onLeak);
  }
});

test('stdio installs the handler and a rejection is logged, recorded, and does not exit', () => {
  const env = { ...process.env };
  delete env.EMET_CRASH_LOG;
  const child = spawnSync(process.execPath, [CHILD], { encoding: 'utf8', timeout: 5000, env });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, `status ${child.status}\nstdout ${child.stdout}\nstderr ${child.stderr}`);
  assert.match(child.stdout, /RECORDED 1/);
  assert.match(child.stderr, /\[emet\] WARNING: unhandled rejection: stdio probe kept running/);
  assert.match(child.stderr, /\[emet\] WARNING: unhandled rejection \(2 suppressed\)/);
  assert.equal(child.stderr.includes('    at '), false);
  assert.equal(child.stdout.includes('NO_HANDLER'), false);
});

test('index.js installs that handler and http mode does not', () => {
  const index = fs.readFileSync(path.join(ROOT, 'src', 'index.js'), 'utf8');
  const http = fs.readFileSync(path.join(ROOT, 'src', 'http-remote.js'), 'utf8');
  assert.match(index, /installStdioUnhandledRejection\(\{/);
  assert.match(index, /recordCrash\('UNHANDLED_REJECTION'/);
  assert.match(index, /from '\.\/crash-log\.js'/);
  assert.equal(http.includes('unhandledRejection'), false);
  assert.equal(http.includes('installStdioUnhandledRejection'), false);
});

test('EMET_CRASH_LOG does not keep a secret from the message or the stack', () => {
  const secret = 'sk-CRASHLOGSENTINEL99';
  const err = new Error(`boom ${secret}`);
  err.stack = `Error: boom ${secret}\n    at frame (${secret})`;
  const file = path.join(os.tmpdir(), `emet-crash-${process.pid}-${Date.now()}.log`);
  try {
    writeCrashLog('UNHANDLED_REJECTION', err, file);
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text.includes(secret), false);
    assert.match(text, /UNHANDLED_REJECTION/);
    assert.match(text, /\*\*\*\*\*/);
    assert.equal(text.includes('frame'), true);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('with no handler the process exits 1, which is the HTTP behavior', () => {
  const child = spawnSync(process.execPath, ['-e', `
    setTimeout(() => Promise.reject(new Error('http default')), 20);
    setTimeout(() => { process.stdout.write('STILL_RUNNING\\n'); process.exit(0); }, 200);
  `], { encoding: 'utf8', timeout: 5000 });
  assert.equal(child.status, 1);
  assert.equal(String(child.stdout).includes('STILL_RUNNING'), false);
});

summary('Stdio unhandled rejection');
