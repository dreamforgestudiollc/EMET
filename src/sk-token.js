/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Licensed under the MIT License - see LICENSE
 *
 * One sk- token source. Each caller is at least as strict as it was on main.
 * A guard here never drops a string that caller's previous pattern refused.
 *
 * A provider prefix (sk-or-, sk-ant-, sk-proj-, sk-live-, sk-test-) needs the
 * same left boundary as a generic token: a letter or digit immediately before
 * sk- is not this token, so risk-or-reward and disk-test-results stay.
 * An underscore is not that letter or digit.
 * No left boundary for the OpenRouter form sk-or-v1-, the Anthropic form
 * sk-ant-api03-, and one long key shape. Those two forms match any tail when
 * a letter is not glued to the prefix. Glued to a letter, the tail is an
 * unbroken run of letters, digits, or underscores, or a run that contains a
 * digit, so a short glued key stays a token. A hyphenated tail with no digit
 * glued onto a word stays plain: disk-or-v1-release-notes,
 * risk-or-v1-rollout-plan, task-ant-api03-short-notes.
 * The long shape is a provider prefix plus 20 or more contiguous letters,
 * digits, or underscores, with no hyphen in that run and at least one digit.
 * A glued body of 20 or more letters and no digit is outside that shape.
 * Bearersk-test- plus 25 letters stays plain. That limit is unchanged.
 * ds-review also refuses sk-or- anywhere, and a bare "sk-", as main did.
 * Inventory keeps its 8-character floor. Redaction keeps a 16-character
 * floor for a generic token.
 */

/** Provider prefix at a token boundary. The tail is consumed so redaction masks the whole key. */
export const SK_PROVIDER_BOUNDED = String.raw`(?<![A-Za-z0-9])sk-(?:or|ant|proj|live|test)-[A-Za-z0-9_-]*`;

/**
 * A provider key with no left boundary.
 * sk-or-v1- and sk-ant-api03- match any tail at a non-letter boundary.
 * Glued to a letter, the same forms match an unbroken tail or a tail that
 * contains a digit. A hyphenated tail with no digit glued onto a word does
 * not match. The long alternative needs 20 or more [A-Za-z0-9_] characters,
 * no hyphen in that run, and at least one digit. Twenty or more letters and
 * no digit do not match.
 */
const SK_LONG_DIGIT_BODY = String.raw`sk-(?:or|ant|proj|live|test)-(?=[A-Za-z0-9_]{20,})(?=[A-Za-z0-9_]*\d)[A-Za-z0-9_]+`;

function literalKeyShape(prefix) {
  const atBoundary = String.raw`(?<![A-Za-z])${prefix}[A-Za-z0-9_-]*`;
  const glued = String.raw`${prefix}(?:[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*|[A-Za-z0-9_]*)(?![A-Za-z0-9_-])`;
  return `${atBoundary}|${glued}`;
}

export const SK_PROVIDER_SHAPE = `${literalKeyShape('sk-or-v1-')}|${literalKeyShape('sk-ant-api03-')}|${SK_LONG_DIGIT_BODY}`;

/** Inventory's generic token. Eight characters after the prefix. An underscore before sk- does not hide it. */
export const SK_GENERIC_8_BODY = String.raw`(?<![A-Za-z0-9])sk-(?:[A-Za-z0-9]+-)*[A-Za-z0-9_]{8,}`;

/** Redaction's generic token. Same boundary, 16 characters, so a shorter fragment stays in the stored text. */
export const SK_GENERIC_16_BODY = String.raw`(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])`;

/** What redaction masks. */
export const SK_REDACT_BODY = `${SK_PROVIDER_SHAPE}|${SK_PROVIDER_BOUNDED}|${SK_GENERIC_16_BODY}`;

/** What instance inventory refuses. */
export const SK_INVENTORY_BODY = `${SK_PROVIDER_SHAPE}|${SK_PROVIDER_BOUNDED}|${SK_GENERIC_8_BODY}`;

/**
 * What ds-review refuses. Main refused sk-or- anywhere and any sk- that is
 * not preceded by a letter, digit, or underscore, including a bare "sk-".
 */
export const SK_REVIEW_BODY = String.raw`sk-or-|(?<![A-Za-z0-9_])sk-|${SK_INVENTORY_BODY}`;

/** A fresh RegExp for the redaction rule. Do not reuse a global one: lastIndex would stick. */
export function skTokenPattern(flags = 'i') {
  return new RegExp(SK_REDACT_BODY, flags);
}

/** True when instance inventory must refuse the text. */
export function hasSkToken(text) {
  return new RegExp(SK_INVENTORY_BODY, 'i').test(String(text ?? ''));
}

/** True when ds-review must refuse the text for an sk- token. */
export function dsReviewHasSk(text) {
  return new RegExp(SK_REVIEW_BODY, 'i').test(String(text ?? ''));
}
