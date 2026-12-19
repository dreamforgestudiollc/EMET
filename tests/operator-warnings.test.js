/**
 * Operator warnings. Mojibake in src, and a failed optional log starter.
 * The scan reads UTF-8 text. It looks for the Latin-1 form of a broken
 * dash (\u00e2\u0080), the Windows-1252 form of that same dash (\u00e2\u20ac),
 * and the double-encoded marker \u00c3. Real em dashes and letters such as
 * e-acute are different characters and are not matches.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, summary } from './harness.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const MOJIBAKE = ['\u00e2\u0080', '\u00e2\u20ac', '\u00c3'];

function jsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...jsFiles(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out.sort();
}

function mojibakeHits() {
  const hits = [];
  for (const file of jsFiles(SRC)) {
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      for (const seq of MOJIBAKE) {
        if (lines[i].includes(seq)) hits.push(`${path.relative(ROOT, file)}:${i + 1}`);
      }
    }
  }
  return hits;
}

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

console.log('\n=== Operator warnings ===');

test('src JavaScript has no mojibake dash bytes', () => {
  assert.deepStrictEqual(mojibakeHits(), []);
});

const { startOptional } = await import('../src/optional-start.js');

test('a failed optional import warns once and startup continues', async () => {
  let settled = 'pending';
  const text = await takeStderr(() => startOptional(
    'error-log',
    () => import('./not-a-real-optional-module.js').then((m) => m.startErrorLogRotation())
  ).then(() => { settled = 'fulfilled'; }, () => { settled = 'rejected'; }));
  assert.equal(settled, 'fulfilled');
  const lines = text.split('\n').filter((line) => line !== '');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[emet\] WARNING: error-log failed to start: .+/);
  assert.match(lines[0], /not-a-real-optional-module/);
  assert.equal(lines[0].includes('    at '), false);
});

test('a thrown starter warns with the message only', async () => {
  const err = new Error('rotation unavailable');
  err.stack = 'STACKTRACE-TOKEN';
  err.env = 'MONGODB_URI=mongodb://user:password@localhost/db';
  const text = await takeStderr(() => startOptional('l1-entry-log', () => Promise.reject(err)));
  assert.equal(text, '[emet] WARNING: l1-entry-log failed to start: rotation unavailable\n');
  assert.equal(text.includes('STACKTRACE-TOKEN'), false);
  assert.equal(text.includes('MONGODB_URI'), false);
});

test('a rejection that is not an Error does not print the object', async () => {
  const text = await takeStderr(() => startOptional('error-log', () => Promise.reject({
    message: 'roll off down',
    stack: 'STACKTRACE-TOKEN',
    env: 'SECRET-OBJECT-VALUE'
  })));
  assert.equal(text, '[emet] WARNING: error-log failed to start: roll off down\n');
  assert.equal(text.includes('SECRET-OBJECT-VALUE'), false);
  assert.equal(text.includes('STACKTRACE-TOKEN'), false);
});

test('a secret in the starter message is masked', async () => {
  const secret = 'mongodb://user:password@localhost/db';
  const text = await takeStderr(() => startOptional('error-log', () => Promise.reject(new Error(secret))));
  assert.equal(text.includes('password'), false);
  assert.match(text, /^\[emet\] WARNING: error-log failed to start: mongodb:\/\/\*\*\*\*\*:\*\*\*\*\*@localhost\/db\n$/);
});

test('a starter that runs writes no warning', async () => {
  let ran = false;
  const text = await takeStderr(() => startOptional('error-log', () => { ran = true; }));
  assert.equal(ran, true);
  assert.equal(text, '');
});

test('stdio and http start the optional logs through the warning helper', () => {
  for (const rel of ['src/index.js', 'src/http-remote.js']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(text, /startOptional\('error-log', \(\) => import\('\.\/error-log\.js'\)\.then\(\(m\) => m\.startErrorLogRotation\(\)\)\)/);
    assert.equal(text.includes(".catch(() => {})"), false);
  }
});

summary('Operator warnings');
