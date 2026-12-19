/**
 * package.json and server.json are ready for a public npm release and the
 * Official MCP Registry. Nothing is published from this suite. The packed
 * file list is what `npm pack --dry-run` would ship.
 */
import { test, testGroup, summary } from './harness.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { digest, isPrivateTree, privateWordsIn } from './scrub-tokens.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const server = JSON.parse(fs.readFileSync(path.join(ROOT, 'server.json'), 'utf8'));
const FILES = [
  'src/',
  'verification/',
  'templates/',
  'areas/',
  'guides/',
  'gems/',
  'docs/*.md',
  'docs/features/**',
  'host-integrations/',
  'CHARTER.md',
  'CHANGELOG.md',
  'RELEASE_NOTES*.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'server.json',
  '.env.example',
  'README.md',
  'LICENSE',
];

function packDryRun() {
  const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  const start = r.stdout.indexOf('[');
  assert.ok(start >= 0, r.stdout);
  const parsed = JSON.parse(r.stdout.slice(start));
  assert.ok(Array.isArray(parsed) && parsed[0], 'npm pack --json did not return a pack result');
  return parsed[0];
}

function banned(rel) {
  if (rel === '.env' || (rel.startsWith('.env') && rel !== '.env.example')) return true;
  if (rel === 'REVIEW.md' || rel === 'package-lock.json') return true;
  return /^(?:tests|scripts|docs\/status|\.github|site|coverage|node_modules)\//.test(rel)
    || /(?:\.backup_|\.sqlite_backup|\.deleted_|_smoke_|_probe|_canary)/.test(rel);
}

const INSTALL_SOURCE_TAGS = ['desktop-cowork', 'cowork-cloud', 'grok' + '-project', 'bound-host'];

/** Why a packed example must not ship. Empty means the public example. */
export function envExampleFaults(text) {
  const faults = [];
  for (const line of String(text).split(/\r?\n/)) {
    const code = line.trim();
    if (!code || code.startsWith('#')) continue;
    if (/^EMET_OAUTH_PASSPHRASE\s*=/.test(code)) faults.push('passphrase');
    if (/^HOST\s*=\s*0\.0\.0\.0\b/.test(code)) faults.push('bind');
  }
  if (INSTALL_SOURCE_TAGS.some((tag) => text.includes(tag)) || text.includes('cli,mobile')) faults.push('source-tags');
  return faults;
}

function textPrivateHits(entries) {
  const bad = [];
  for (const entry of entries) {
    const words = privateWordsIn(entry.text, entry.digests);
    if (words.length) bad.push([entry.path, words]);
  }
  return bad;
}

function packedTree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emet-pack-'));
  const r = spawnSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', dir], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  const start = r.stdout.indexOf('[');
  assert.ok(start >= 0, r.stdout);
  const parsed = JSON.parse(r.stdout.slice(start));
  assert.ok(Array.isArray(parsed) && parsed[0], 'npm pack --json did not return a pack result');
  const entry = parsed[0];
  assert.strictEqual(entry.filename, 'dreamforgestudiollc-emet-0.5.0.tgz');
  const tgz = path.join(dir, entry.filename);
  const read = (rel) => {
    const ex = spawnSync('tar', ['-xOf', tgz, `package/${rel}`], { encoding: 'utf8' });
    assert.strictEqual(ex.status, 0, `${rel}\n${ex.stderr}`);
    return ex.stdout;
  };
  return { entry, read, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

testGroup('npm publish metadata', () => {
  test('the package name, version, and registry manifest agree', () => {
    assert.strictEqual(pkg.name, '@dreamforgestudiollc/emet');
    assert.strictEqual(pkg.version, '0.5.0');
    assert.strictEqual(pkg.mcpName, 'io.github.dreamforgestudiollc/emet');
    assert.strictEqual(server.name, pkg.mcpName);
    assert.strictEqual(server.version, pkg.version);
    assert.strictEqual(server.packages[0].identifier, pkg.name);
    assert.strictEqual(server.packages[0].version, pkg.version);
    assert.strictEqual(server.packages[0].registryType, 'npm');
    assert.strictEqual(server.packages[0].transport.type, 'stdio');
    const listingLead = 'ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control memory for AI agents. Nothing is deleted.';
    assert.strictEqual(server.description, 'ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control memory for AI agents. Persistent, never deleted.');
    assert.strictEqual(pkg.description, `${listingLead} EMET 0.5.0: Enduring Memory & Epistemic Tiers. An MCP memory server with persistent shared memory for AI agents, bot teams and chats: layered memory, verified writes, a verbatim transcript tier, per-client attribution and approvals, and client-side GEM execution. EMET verifies the record, not the computation. A GEM is seated only when its released flag is true. Every error carries a stable code; the owner-only emet_error_report returns a report and an email draft the user sends. npm run verify drives the registered tools from a checkout, and docs/features is the map of every feature.`);
    assert.strictEqual(pkg.license, 'MIT');
    assert.strictEqual(pkg.homepage, 'https://dreamforgestudiollc.github.io/EMET/');
    assert.strictEqual(pkg.bugs.url, 'https://github.com/dreamforgestudiollc/EMET/issues');
    assert.strictEqual(pkg.repository.url, 'git+https://github.com/dreamforgestudiollc/EMET.git');
    assert.strictEqual(pkg.main, 'src/index.js');
    assert.strictEqual(pkg.bin.emet, 'src/index.js');
    assert.strictEqual(pkg.engines.node, '>=22');
    assert.deepStrictEqual(pkg.publishConfig, { access: 'public' });
    assert.deepStrictEqual(pkg.files, FILES);
    for (const word of ['mcp', 'mcp-server', 'model-context-protocol', 'ai-memory', 'agent-memory', 'persistent-memory']) {
      assert.ok(pkg.keywords.includes(word), word);
    }
  });

  test('server.json description is 1 to 100 characters', () => {
    const length = server.description.length;
    assert.ok(length >= 1 && length <= 100, `description is ${length} characters: ${server.description}`);
  });

  test('npm pack --dry-run ships runtime files and docs, and leaves private paths out', () => {
    const packed = packDryRun();
    const paths = packed.files.map((f) => f.path);
    for (const rel of ['package.json', 'src/index.js', 'src/host-reach.js', 'verification/load-gate/load-gate.mjs', 'verification/load-gate/corpus.json', 'src/http-remote.js', 'templates/BOARD.md', 'templates/AREA.md', 'templates/SESSIONDISPOSITION.md', 'areas/emet.md', 'areas/garden.md', 'areas/home.md', 'areas/health.md', 'areas/learning.md', 'areas/state.md', 'gems/neurendipity/gem.json', 'gems/neurendipity/floor.json', 'gems/neurendipity/guides/NEURODIVERGENT_SUPPORT.md', 'gems/lean-six-sigma/gem.json', 'gems/lean-six-sigma/runes/lss_capability.js', 'gems/lean-six-sigma/guides/FORMULAS.md', 'guides/README.md', 'CHARTER.md', 'CHANGELOG.md', 'RELEASE_NOTES-0.5.0.md', 'RELEASE_NOTES-0.4.0.md', 'RELEASE_NOTES-0.3.9.md', 'RELEASE_NOTES-0.3.8.md', 'RELEASE_NOTES-0.3.7.md', 'RELEASE_NOTES-0.3.6.md', 'RELEASE_NOTES-0.2.6.md', 'SECURITY.md', 'CONTRIBUTING.md', 'server.json', 'docs/SETUP.md', 'docs/DEPLOY.md', 'docs/RELEASING.md', '.env.example', 'README.md', 'LICENSE']) {
      assert.ok(paths.includes(rel), rel);
    }
    for (const rel of [
      'docs/features/README.md', 'docs/features/access.md', 'docs/features/documents.md',
      'docs/features/errors.md', 'docs/features/gems.md', 'docs/features/memory.md',
      'docs/features/pages.md', 'docs/features/record.md', 'docs/features/search.md',
      'docs/features/startup.md', 'docs/features/subkeys.md', 'docs/features/transcripts.md'
    ]) {
      assert.ok(paths.includes(rel), rel);
    }
    assert.ok(!paths.includes('guides/NEURODIVERGENT_SUPPORT.md'), 'the guide text is not packed twice');
    const bad = paths.filter(banned);
    assert.deepStrictEqual(bad, []);
    assert.ok(!paths.some((rel) => rel.startsWith('docs/status/')));
  });

  test('the packed example does not assign a passphrase, bind every interface, or name this install', () => {
    const planted = [
      'EMET_OAUTH_PASSPHRASE=CHANGE_ME',
      'HOST=0.0.0.0',
      'EMET_SOURCE_TAGS=cli,mobile,desktop-cowork,cowork-cloud,' + INSTALL_SOURCE_TAGS[2] + ',bound-host',
    ].join('\n');
    assert.deepStrictEqual(envExampleFaults(planted), ['passphrase', 'bind', 'source-tags']);
    assert.deepStrictEqual(envExampleFaults('EMET_SOURCE_TAGS=bound-host\n'), ['source-tags']);
    assert.deepStrictEqual(envExampleFaults('# EMET_OAUTH_PASSPHRASE=\n# HOST=0.0.0.0\nEMET_SOURCE_TAGS=laptop,phone,cli\n'), []);
    const packed = packedTree();
    try {
      const text = packed.read('.env.example');
      assert.deepStrictEqual(envExampleFaults(text), []);
      assert.match(text, /^HOST=127\.0\.0\.1$/m);
      assert.match(text, /^# EMET_OAUTH_PASSPHRASE=$/m);
      assert.match(text, /^EMET_SOURCE_TAGS=laptop,phone,cli$/m);
    } finally {
      packed.cleanup();
    }
  });

  test('packed text has no install-specific names on the scrubbed tree', () => {
    const zebra = new Set([digest('zebra')]);
    assert.deepStrictEqual(textPrivateHits([{ path: 'x.txt', text: 'The Zebra said so', digests: zebra }]), [['x.txt', ['zebra']]]);
    // This private checkout still has install names in src and docs. The publish
    // scrub drops the private markers, and on that tree every packed text file is checked.
    if (isPrivateTree(ROOT)) return;
    const packed = packedTree();
    try {
      const entries = packed.entry.files.map((f) => ({ path: f.path, text: packed.read(f.path) }));
      assert.deepStrictEqual(textPrivateHits(entries), []);
    } finally {
      packed.cleanup();
    }
  });
});

summary('NPM PUBLISH TEST SUMMARY');
