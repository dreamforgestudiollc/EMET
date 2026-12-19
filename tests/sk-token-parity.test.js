/**
 * sk- guards stay at least as strict as main. A short glued key stays a
 * token. A hyphenated slug glued onto sk-or-v1- or sk-ant-api03- is not.
 * Inventory still refuses an 8-character generic token.
 * ds-review still refuses a bare "sk-". A hyphenated word is not a token.
 */
import { test, testGroup, summary } from './harness.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactText } from '../src/redact.js';
import { hasSkToken, dsReviewHasSk } from '../src/sk-token.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAIL = 'a'.repeat(64);

function inventoryHit(text) {
  return hasSkToken(text);
}

console.log('\n=== sk- token parity ===');

testGroup('strings main refused stay refused', () => {
  const urlEncoded = `key%3Dsk-or-v1-${TAIL}`;
  const concatenated = `Bearersk-or-v1-${TAIL}`;
  const cases = [
    ['url-encoded provider key', urlEncoded],
    ['concatenated provider key', concatenated],
    ['short sk-or- token', 'sk-or-TESTSENTINEL'],
    ['8-character sk- token', 'note sk-12345678'],
    ['15-character sk- token', 'note sk-exampletoken123'],
    ['underscore-preceded generic token', 'note x_sk-abcdefghijklmnopqrstuvwxyz'],
    ['underscore-preceded provider token', 'note foo_sk-or-TESTSENTINEL0123456789']
  ];

  for (const [label, text] of cases) {
    test(`${label} is refused by the sk- token check`, () => {
      assert.equal(dsReviewHasSk(text), true, label);
      assert.equal(inventoryHit(text), true, label);
      assert.equal(hasSkToken(text), true, label);
    });
  }

  test('a glued provider prefix is a token only because of its key shape', () => {
    const rows = [
      'Bearersk-or-v1-short1234',
      'Bearersk-ant-api03-short-1234',
      'Bearersk-proj-abcd1234efghijklmnop'
    ];
    for (const text of rows) {
      assert.equal(dsReviewHasSk(text), true, text);
      assert.equal(hasSkToken(text), true, text);
      const masked = redactText(`note ${text} end`);
      assert.equal(masked.includes('short1234'), false, text);
      assert.equal(masked.includes('short-1234'), false, text);
      assert.equal(masked.includes('abcd1234efghijklmnop'), false, text);
    }
  });

  test('the shared sk- check still refuses a bare sk-', () => {
    assert.equal(dsReviewHasSk('the prefix sk-'), true);
  });

  test('redaction masks a jammed provider key and an underscore-preceded token', () => {
    for (const text of [urlEncoded, concatenated, 'sk-or-TESTSENTINEL', 'x_sk-abcdefghijklmnopqrstuvwxyz', 'foo_sk-or-TESTSENTINEL0123456789']) {
      const masked = redactText(`note ${text} end`);
      assert.equal(masked.includes(TAIL), false, text);
      assert.equal(masked.includes('TESTSENTINEL'), false, text);
      assert.equal(masked.includes('abcdefghijklmnopqrstuvwxyz'), false, text);
    }
  });

  test('a stored generic fragment shorter than 16 characters stays visible', () => {
    assert.equal(redactText('the prefix sk-'), 'the prefix sk-');
    assert.equal(redactText('note sk-12345678 end'), 'note sk-12345678 end');
  });
});

testGroup('a hyphenated word is not an sk- token', () => {
  const plain = [
    'tag risk-assessment',
    'tag desk-12345678',
    'tag flask-scheduler',
    'tag task-scheduler',
    'desk-booking-system-v2-final',
    'risk-or-reward tradeoff',
    'task-or-nothing',
    'disk-test-results',
    'task-live-demo',
    'task-test-plan',
    'flask-ant-farm',
    'task-live-demo-for-q4-planning-session',
    'disk-test-results-2026-12-audit-notes',
    'flask-proj-2026-migration-checklist-final',
    'task-live-abcdefghijklmnopqrstuvwx',
    'task-live-demo2026',
    'disk-or-v1-release-notes',
    'risk-or-v1-rollout-plan',
    'task-ant-api03-short-notes'
  ];
  const reviewStillRefuses = new Set([
    'risk-or-reward tradeoff',
    'task-or-nothing',
    'disk-or-v1-release-notes',
    'risk-or-v1-rollout-plan'
  ]);

  for (const text of plain) {
    test(`${text} is not masked or inventoried`, () => {
      assert.equal(redactText(text), text);
      assert.equal(hasSkToken(text), false);
      if (reviewStillRefuses.has(text)) {
        assert.equal(dsReviewHasSk(text), true);
      } else {
        assert.equal(dsReviewHasSk(text), false);
      }
    });
  }

  test('a string main refused is still refused', () => {
    // Frozen from the client-tag withdraw sync. Do not loosen these.
    const mainRedact = { source: String.raw`(?<![A-Za-z0-9_])sk-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])`, flags: 'g' };
    const mainInventory = { source: String.raw`(?<![A-Za-z0-9])sk-(?:[A-Za-z0-9]+-)*[A-Za-z0-9_]{8,}`, flags: 'i' };
    const mainReview = { source: String.raw`sk-or-|(?<![A-Za-z0-9_])sk-`, flags: 'i' };
    const hit = (pattern, text) => new RegExp(pattern.source, pattern.flags).test(text);
    const left = ['', 'note ', 'x_', 'key%3D', 'Bearer'];
    const mid = ['sk-', 'sk-or-', 'sk-or-v1-', 'sk-ant-api03-', 'sk-proj-', 'sk-live-', 'sk-test-'];
    const right = ['', 'abcdefgh', '12345678', 'abcdefghijklmnop', '1234567890abcdef', 'a'.repeat(16), '1'.repeat(24)];
    let checked = 0;
    for (const a of left) {
      for (const b of mid) {
        for (const c of right) {
          const text = `${a}${b}${c}`;
          checked++;
          if (hit(mainRedact, text)) {
            const matched = new RegExp(mainRedact.source, mainRedact.flags).exec(text)[0];
            assert.equal(redactText(text).includes(matched), false, text);
          }
          if (hit(mainInventory, text)) assert.equal(hasSkToken(text), true, text);
          if (hit(mainReview, text)) assert.equal(dsReviewHasSk(text), true, text);
        }
      }
    }
    assert.ok(checked >= 200);
  });

  test('a glued provider key of 20 or more letters and no digit is not a token', () => {
    const text = `Bearersk-test-${'a'.repeat(25)}`;
    assert.equal(redactText(text), text);
    assert.equal(hasSkToken(text), false);
    assert.equal(dsReviewHasSk(text), false);
  });

  test('redaction uses src/sk-token.js', () => {
    const redact = fs.readFileSync(path.join(ROOT, 'src/redact.js'), 'utf8');
    assert.match(redact, /skTokenPattern/);
  });
});

summary();
