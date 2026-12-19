/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Licensed under the MIT License - see LICENSE
 *
 * Same-step supersede on a save (board 140).
 *
 * A save may name the current row or rows it replaces. Those rows are marked
 * superseded in that same call and point at the new id. Nothing is deleted.
 * A superseded row does not go back to current.
 *
 * EMET_SUPERSEDE_CHECK defaults to warn. Warn names other current rows that
 * share metadata.subject and disagree on metadata.claim, and does not block.
 * A save with no metadata.subject is not checked. off, 0, false, and a blank
 * value are quiet. Any other value, including enforce, true, and 1, falls
 * back to warn. stderr names each unrecognized value once per process.
 * emet_status and startup include that value on every call. Blocking needs a
 * separate owner yes.
 */

import { setting } from './env.js';
import { ValidationError } from './validation.js';

export const SUPERSEDE_CHECK_FLAG = 'EMET_SUPERSEDE_CHECK';

const QUIET = new Set(['', 'off', '0', 'false']);
const loggedInvalid = new Set();

function classifySupersedeCheck(raw) {
  if (raw == null) return { mode: 'warn', invalid: null };
  const value = String(raw).trim().toLowerCase();
  if (QUIET.has(value)) return { mode: 'off', invalid: null };
  if (value === 'warn') return { mode: 'warn', invalid: null };
  return { mode: 'warn', invalid: String(raw).trim() };
}

/**
 * Unset defaults to warn. off, 0, false, and a blank value are quiet.
 * enforce, true, 1, report, and any typo fall back to warn.
 * CASCADE_SUPERSEDE_CHECK is the fallback when the EMET name is unset.
 */
export function supersedeCheckMode(raw = setting('SUPERSEDE_CHECK', 'warn')) {
  return classifySupersedeCheck(raw).mode;
}

/**
 * The unrecognized flag value. emet_status and startup include it on every
 * call while the value is set. stderr names each distinct bad value once
 * per process. A known value returns null.
 */
export function supersedeCheckReport(raw = setting('SUPERSEDE_CHECK', 'warn')) {
  const found = classifySupersedeCheck(raw);
  if (!found.invalid) return null;
  if (!loggedInvalid.has(found.invalid)) {
    loggedInvalid.add(found.invalid);
    console.error(`EMET_SUPERSEDE_CHECK ${JSON.stringify(found.invalid)} is not warn or off. The check stays warn.`);
  }
  return {
    flag: SUPERSEDE_CHECK_FLAG,
    value: found.invalid,
    mode: 'warn',
    fallback: 'warn',
    does_not_block: true
  };
}

function positiveId(value) {
  if (typeof value === 'boolean' || value == null) return null;
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/**
 * Ids a save names as the rows it replaces. A number or an array, plus
 * metadata.supersedes when that single id agrees. Empty means this save
 * replaces nothing. A bad id throws and the caller writes nothing.
 */
export function parseSupersedeIds(options, metadata) {
  const raw = options && Object.prototype.hasOwnProperty.call(options, 'supersedes')
    ? options.supersedes
    : undefined;
  const ids = [];
  const push = (value, label) => {
    if (value == null || value === '') return;
    const id = positiveId(value);
    if (id == null) {
      throw new ValidationError(
        'supersedes',
        `${label} must be a positive integer. Nothing was written.`,
        { code: 'EMET-MEM-036' }
      );
    }
    if (!ids.includes(id)) ids.push(id);
  };
  if (Array.isArray(raw)) {
    raw.forEach((item, i) => push(item, `supersedes[${i}]`));
  } else if (raw != null && raw !== '') {
    push(raw, 'supersedes');
  }
  const fromMeta = metadata && metadata.supersedes;
  if (fromMeta != null && fromMeta !== '') {
    const metaId = positiveId(fromMeta);
    if (metaId == null) {
      throw new ValidationError(
        'supersedes',
        'metadata.supersedes must be a positive integer. Nothing was written.',
        { code: 'EMET-MEM-036' }
      );
    }
    if (ids.length === 0) ids.push(metaId);
    else if (!ids.includes(metaId)) {
      throw new ValidationError(
        'supersedes',
        `metadata.supersedes is ${metaId} and supersedes does not name it. Nothing was written.`,
        { code: 'EMET-MEM-036' }
      );
    }
  }
  return ids;
}

/** The id that replaced this row, or null when the row is still current. */
export function supersededIdOf(row) {
  if (!row || typeof row !== 'object') return null;
  const top = positiveId(row.superseded_by);
  if (top != null) return top;
  const md = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
    ? row.metadata
    : {};
  const nested = positiveId(md.superseded_by);
  if (nested != null) return nested;
  const custom = md.custom && typeof md.custom === 'object' ? positiveId(md.custom.superseded_by) : null;
  return custom;
}

/** A read presents the row as current only while nothing has replaced it. */
export function shownAsCurrent(row) {
  return supersededIdOf(row) == null;
}

function normText(value) {
  return String(value == null ? '' : value).trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Subject the page lint already uses. Top level, or under custom when the whitelist moved it. */
export function subjectOf(metadata) {
  const md = metadata && typeof metadata === 'object' ? metadata : {};
  const raw = md.subject != null ? md.subject : (md.custom && md.custom.subject);
  return normText(raw);
}

/** Claim text. A missing claim is the row content, the same fallback the page lint uses. */
export function claimOf(metadata, content) {
  const md = metadata && typeof metadata === 'object' ? metadata : {};
  const raw = md.claim != null ? md.claim : (md.custom && md.custom.claim);
  const text = raw != null && String(raw).trim() !== '' ? raw : content;
  return normText(text);
}

/**
 * Other current rows on the same subject whose claim disagrees.
 * `exclude` is the ids this save is already superseding. `nowTs` splits
 * older from newer. The save is not blocked.
 */
export function conflictCandidates(rows, { subject, claim, exclude, nowTs } = {}) {
  const skip = new Set((exclude || []).map((id) => Number(id)));
  const out = [];
  for (const row of rows || []) {
    if (!row || skip.has(Number(row.id))) continue;
    if (supersededIdOf(row) != null) continue;
    if (subjectOf(row.metadata) !== subject || subject === '') continue;
    if (claimOf(row.metadata, row.content) === claim) continue;
    const ts = Number(row.timestamp);
    out.push({
      id: Number(row.id),
      older: Number.isFinite(ts) && Number.isFinite(Number(nowTs)) ? ts <= Number(nowTs) : null
    });
  }
  return out;
}

function tagOf(metadata, name) {
  const md = metadata && typeof metadata === 'object' ? metadata : {};
  const top = md[name];
  if (top != null && String(top).trim() !== '') return String(top).trim();
  const custom = md.custom && md.custom[name];
  if (custom != null && String(custom).trim() !== '') return String(custom).trim();
  return '';
}

/** How many characters of a marked parent row the parents_marked receipt shows. */
export const MARKED_PARENT_EXCERPT = 80;

/** The first 80 characters of a marked parent's content, by Unicode code point. Shorter rows are whole. */
export function markedParentContent(content) {
  return Array.from(String(content == null ? '' : content)).slice(0, MARKED_PARENT_EXCERPT).join('');
}

/**
 * A named id might be the wrong row: ids repeat across layers. When both rows
 * carry a source tag, or both carry a client tag, a difference is a different
 * writer. Person id is not that comparison: two bots can share one person.
 * A subject difference counts only when the old row has a subject. A legacy
 * row with no subject is not a conflict. The mark still applies.
 */
export function supersedeMismatch(target, incoming, layer) {
  if (!target) return null;
  const reasons = [];
  const targetSource = tagOf(target.metadata, 'source');
  const incomingSource = tagOf(incoming, 'source');
  const targetClient = tagOf(target.metadata, 'client_id');
  const incomingClient = tagOf(incoming, 'client_id');
  if ((targetSource && incomingSource && targetSource !== incomingSource)
      || (targetClient && incomingClient && targetClient !== incomingClient)) {
    reasons.push('a different writer');
  }
  const targetSubject = subjectOf(target.metadata);
  if (targetSubject && targetSubject !== subjectOf(incoming)) reasons.push('a different subject');
  if (!reasons.length) return null;
  const id = target.id;
  return `supersedes: ${id} on ${layer} has ${reasons.join(' and ')}. ` +
    'Ids repeat across layers, so check this is the row you mean. The mark still applies. This warning does not block.';
}

export function supersedeWarning(layer, subject, candidates) {
  const shown = candidates.slice(0, 8);
  const names = shown.map((row) => `${row.id} (${row.older === false ? 'newer' : 'older'})`).join(', ');
  const more = candidates.length > shown.length ? `, and ${candidates.length - shown.length} more` : '';
  const ids = shown.map((row) => row.id).join(', ');
  return `Same subject "${subject}" is already current on ${layer} ${names}${more}. ` +
    `Pass supersedes: [${ids}] on this save to mark the old row superseded in the same step. ` +
    'Nothing was deleted. This warning does not block.';
}
