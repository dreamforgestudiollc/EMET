/**
 * Docs and specs name the admin-password gate, and they do not call key
 * sign-in EMET-AUTH-045. EMET-AUTH-045 is the previous bound-door spelling.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, summary } from './harness.js';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');

function filesUnder(dir, suffixes) {
  const out = [];
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) out.push(...filesUnder(full, suffixes));
    else if (suffixes.some((suffix) => name.name.endsWith(suffix))) out.push(full);
  }
  return out;
}

const KEY_SIGN_IN_IS_045 = /key sign-in[^.\n]{0,160}EMET-AUTH-045|EMET-AUTH-045[^.\n]{0,100}key sign-in|key session[^.\n]{0,120}EMET-AUTH-045|KeyAsksOwnerView[^\n]*EMET-AUTH-045/i;

console.log('\n=== Owner credential docs ===');

const GATE_FILES = [
  'README.md',
  'docs/DEPLOY.md',
  '.env.example',
  'CHANGELOG.md',
  'src/admin-password.js'
];

const STALE = [
  ['docs/DEPLOY.md', 'One-time token for the first admin password when no connect passphrase is set'],
  ['.env.example', 'One-time token for the first admin password when no connect passphrase is set'],
  ['src/admin-password.js', 'One-time operator token for the first admin password.']
];

test('the first admin password names the setup token and the other confirmations', () => {
  const misses = [];
  for (const rel of GATE_FILES) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    if (!/EMET_ADMIN_SETUP_TOKEN/.test(text)) misses.push(`${rel}: missing EMET_ADMIN_SETUP_TOKEN`);
    if (!/owner Authorize token|owner Authorize access token/.test(text)) misses.push(`${rel}: missing owner Authorize token`);
    if (!/owner session/.test(text)) misses.push(`${rel}: missing owner session`);
  }
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  if (!/401/.test(readme)) misses.push('README.md: missing 401');
  for (const [rel, phrase] of STALE) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    if (text.includes(phrase)) misses.push(`${rel}: stale: ${phrase}`);
  }
  assert.deepEqual(misses, []);
});

test('this tree has no /owner/register route, and no first-timer page teaches one', () => {
  const pages = ['README.md', 'docs/DEPLOY.md', 'docs/SETUP.md', 'docs/GUIDED-SETUP.md', '.env.example', 'site/index.html'];
  const hits = pages.filter((rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').includes('/owner/register'));
  assert.deepEqual(hits, []);
  const routes = fs.readFileSync(path.join(ROOT, 'src/http-remote.js'), 'utf8');
  assert.equal(routes.includes('/owner/register'), false);
});

test('no doc or spec says key sign-in is EMET-AUTH-045', () => {
  const files = [
    path.join(ROOT, 'README.md'),
    ...filesUnder(path.join(ROOT, 'docs'), ['.md']),
    ...filesUnder(path.join(ROOT, 'specs'), ['.tla', '.cfg'])
  ];
  const hits = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    if (KEY_SIGN_IN_IS_045.test(text)) hits.push(path.relative(ROOT, file));
  }
  assert.deepEqual(hits, []);
});

summary('Owner credential docs');
