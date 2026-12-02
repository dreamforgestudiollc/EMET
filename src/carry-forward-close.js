/**
 * Carry-forward close.
 *
 * emet_session_close still compares this session's receipts with the store.
 * A later session advances HANDOFF and STATE, so those receipts no longer
 * match, the close stays blocked, and retries used to count toward the
 * three-close cap.
 *
 * A records/ session disposition (templates/SESSIONDISPOSITION.md)
 * documents that fact. The row does not close the graph and it is not a
 * receipt. This path closes the graph when the owner door, or the credential
 * that wrote the session, cites that current row and continuity versions that
 * cover the session. A later session's versions do. So does the current tip
 * of this session's own handoff and board, when that tip is still the version
 * in force, the disposition names it, and this session wrote no working
 * document. A citation of an older version, or of a tip that does not record
 * a document this session wrote, is refused. A bot cites its own handoff and
 * does not cite the main records. Transcripts stay. A declared source is not
 * authority. A refused call is not a blocked close and is not counted.
 */

import { COLLECTION_PREFIX } from './database.js';
import { actorIsOwner } from './attribution.js';
import { rawActor, resolveTokenSubject } from './persons.js';
import {
  parseDispositionRows,
  SESSION_DISPOSITION_TEMPLATE
} from './conformance.js';
import { readDispositionCoverage } from './checkpoint.js';
import { isBotTag, botHandoffDoc, mainRecordIds } from './session-graph.js';

export const CARRY_FORWARD_DISPOSITIONS = Object.freeze([
  'CARRIED_FORWARD',
  'SUPERSEDED_BY_LATER_SESSION',
  'ABANDONED_NO_TRANSCRIPT'
]);
const CLOSABLE = new Set(CARRY_FORWARD_DISPOSITIONS);
const PART_SUFFIX = /_(?:verbatim_)?part\d+$/i;

export function closeBaseId(sessionId) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!id) return null;
  return id.replace(PART_SUFFIX, '') || null;
}

function toMillis(value) {
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e11 ? value : value * 1000;
  if (typeof value === 'string') {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

export function hasCarryForward(options) {
  return !!options && Object.prototype.hasOwnProperty.call(options, 'carry_forward') && options.carry_forward != null;
}

export function parseCarryForward(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return { value, problem: null };
  if (typeof value === 'string' && value.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { value: parsed, problem: null };
    } catch { /* text that does not parse is not a citation */ }
  }
  return { value: null, problem: 'carry_forward must be an object with disposition_doc, disposition_version, and citations' };
}

/**
 * Owner door, or the credential that wrote the session. A declared source,
 * a guest door, and a source named only on the call are not authority.
 * No HTTP actor is the local stdio owner, the same rule as actorIsOwner.
 */
function credentialTag(actor) {
  if (!actor || actor.sourceBasis === 'declared') return null;
  if (actor.sourceBasis === 'subkey' || actor.sourceBasis === 'credential') {
    const tag = typeof actor.effectiveTag === 'string' ? actor.effectiveTag.trim() : '';
    return tag || null;
  }
  if (actor.sourceBasis === 'login') {
    const tag = typeof actor.sourceTag === 'string' ? actor.sourceTag.trim() : '';
    return tag || null;
  }
  return null;
}

export function carryForwardAuthority(actor, evidence = {}) {
  const a = actor && typeof actor === 'object' ? actor : null;
  if (!a || a.transport !== 'http') return { ok: true, basis: 'owner' };
  if (a.door === 'guest') {
    return { ok: false, basis: null, reason: 'a guest door cannot carry-forward close a session' };
  }
  if (a.sourceBasis === 'declared') {
    return { ok: false, basis: null, reason: 'a declared source is not authority for a carry-forward close' };
  }
  if (actorIsOwner(a, a.ownerId) && (a.door === 'owner' || a.door == null)) {
    return { ok: true, basis: 'owner' };
  }
  const opened = evidence.openedBy && typeof evidence.openedBy === 'object' ? evidence.openedBy : null;
  if (opened && opened.person_id && a.personId && opened.person_id !== a.personId) {
    return { ok: false, basis: null, reason: 'carry-forward close needs the owner door, or the credential that opened this session' };
  }
  const credTag = credentialTag(a);
  const sameTag = !!credTag && !!evidence.sessionTag && credTag === evidence.sessionTag;
  const sameClient = !!(opened && a.clientId && opened.client_id === a.clientId && a.personId && opened.person_id === a.personId);
  const callerKey = a.subkeyId || a.keyId || null;
  const sameKey = !!(callerKey && opened && opened.key_id && callerKey === opened.key_id);
  const keyOpener = a.door === 'key' && (sameTag || sameKey);
  const doorOk = a.door === 'member' || a.door === 'owner' || a.door == null || keyOpener;
  if (doorOk && (sameClient || sameTag || (a.door === 'key' && sameKey))) return { ok: true, basis: 'writer' };
  return { ok: false, basis: null, reason: 'carry-forward close needs the owner door, or the credential that opened this session' };
}

function writerBase(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) return null;
  return sessionId.trim().replace(PART_SUFFIX, '');
}

function laterWriter(writers, docId, sessionBase) {
  if (!writers || typeof writers.get !== 'function' || !sessionBase) return false;
  const wrote = writerBase(writers.get(docId));
  return !!wrote && wrote !== sessionBase;
}

const TIP_CITE = /([A-Za-z0-9_./-]+\.md)\s+v(\d+)/g;

export const CLOSE_ATTESTATION = 'nothing further needs carrying';

const CONTRADICTIONS = [
  'still needs carrying',
  'still need carrying',
  'everything still needs carrying',
  'facts remain',
  'facts still remain',
  'needs to be carried',
];

/** The standing-tip sentence in carried_forward_to. A contradiction refuses even when the sentence is also present. */
export function continuityAttestation(text) {
  if (typeof text !== 'string') return { present: false, contradicted: false };
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  return {
    present: t.includes(CLOSE_ATTESTATION),
    contradicted: CONTRADICTIONS.some((p) => t.includes(p)),
  };
}

/** Versions named in a disposition's carried_forward_to cell. */
export function carriedForwardTipVersions(text) {
  const named = new Map();
  if (typeof text !== 'string' || !text.trim()) return named;
  const re = new RegExp(TIP_CITE.source, 'g');
  let match;
  while ((match = re.exec(text))) named.set(match[1], Number(match[2]));
  return named;
}

export const STANDING_FIELD_FORM =
  'carried_forward_to must contain only the required version citations and the sentence "nothing further needs carrying", separated by a comma, a semicolon, or and. Each citation appears once. Any other citation is refused.';

/**
 * Receipt text for this caller. The example names only the citations this
 * close requires, at the versions in force. A bot's list is its own handoff.
 */
export function standingReceiptGuidance(citations) {
  const rows = [];
  const seen = new Set();
  for (const cite of citations || []) {
    const id = cite && typeof cite.doc_id === 'string' ? cite.doc_id.trim() : '';
    const version = cite && Number.isInteger(cite.version) ? cite.version : null;
    if (!id || version == null || seen.has(id)) continue;
    seen.add(id);
    rows.push(`${id} v${version}`);
  }
  const example = rows.length ? `${rows.join(' and ')}; ${CLOSE_ATTESTATION}` : CLOSE_ATTESTATION;
  const which = rows.length > 1
    ? 'the required HANDOFF and STATE version citations'
    : 'the required handoff version citation';
  return `carried_forward_to may contain only ${which} and the sentence "${CLOSE_ATTESTATION}", joined by a comma, a semicolon, or and. Any other text is refused. One valid field is: ${example}.`;
}

/**
 * The standing-tip cell is only version citations and the attestation sentence.
 * Separators are a comma, a semicolon, or and. The sentence may end with one period.
 * The field is the only authority for that sentence.
 */
export function standingTipField(text) {
  if (typeof text !== 'string') return { ok: false, sentenceOnly: false, ids: [] };
  const collapsed = text.trim().replace(/\s+/g, ' ');
  const re = new RegExp(TIP_CITE.source, 'g');
  const spans = [];
  const ids = [];
  const seen = new Set();
  let duplicate = false;
  let match;
  while ((match = re.exec(collapsed))) {
    if (seen.has(match[1])) duplicate = true;
    seen.add(match[1]);
    ids.push(match[1]);
    spans.push([match.index, match.index + match[0].length]);
  }
  const lower = collapsed.toLowerCase();
  const at = lower.indexOf(CLOSE_ATTESTATION);
  let sentence = null;
  if (at !== -1) {
    const before = at === 0 || /[\s,;]/.test(lower[at - 1]);
    let end = at + CLOSE_ATTESTATION.length;
    const after = lower[end];
    const bounded = end === lower.length || /[\s,;.]/.test(after);
    if (before && bounded && lower.indexOf(CLOSE_ATTESTATION, end) === -1) {
      if (after === '.') end += 1;
      sentence = [at, end];
    }
  }
  if (!sentence || duplicate || seen.size === 0) {
    return { ok: false, sentenceOnly: !!sentence && seen.size === 0 && !duplicate, ids };
  }
  spans.push(sentence);
  spans.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++) {
    if (spans[i][0] < spans[i - 1][1]) return { ok: false, sentenceOnly: false, ids };
  }
  let rest = '';
  let cursor = 0;
  for (const [start, end] of spans) {
    rest += collapsed.slice(cursor, start);
    cursor = end;
  }
  rest += collapsed.slice(cursor);
  const stripped = rest.replace(/\band\b/gi, ' ').replace(/[,;]+/g, ' ').replace(/\s+/g, '');
  return { ok: stripped === '', sentenceOnly: false, ids };
}

/**
 * Documents this session wrote, other than a records/ disposition.
 * A retired row this session wrote still counts. An episodic entry and the
 * transcript are the session record, not a continuity fact the handoff has
 * to absorb.
 */
export async function sessionContinuityFacts(db, sessionBase) {
  if (!db || !sessionBase) return [];
  const pattern = `^${String(sessionBase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:_(?:verbatim_)?part\\d+)?$`;
  const rows = await db.collection('documents').find(
    { session_id: { $regex: pattern } },
    { projection: { doc_id: 1, session_id: 1 } }
  ).toArray();
  const facts = [];
  for (const row of rows || []) {
    const id = row && typeof row.doc_id === 'string' ? row.doc_id.trim() : '';
    if (!id || id.startsWith('records/')) continue;
    if (writerBase(row.session_id) !== sessionBase) continue;
    facts.push(id);
  }
  return [...new Set(facts)].sort();
}

function predatesSession(doc, anchorMs) {
  const ms = toMillis(doc && doc.updated_at);
  return anchorMs != null && ms != null && ms <= anchorMs;
}

function foreignLine(label, id, version, wrote, sessionBase, { standing, factIds }) {
  const facts = Array.isArray(factIds) ? factIds : [];
  if (standing && facts.length) {
    return `${label} v${version} predates this session (written by session ${wrote}), and this session wrote ${facts.join(', ')}; that version does not record it. Write the handoff and the board this credential cites, then use a normal receipt close. Do not cite it with carry_forward.`;
  }
  if (standing) {
    return `${label} v${version} is still the tip and was written by session ${wrote} before this session. No newer version exists. Cite it with carry_forward. The disposition must name ${id} v${version} and say nothing further needs carrying.`;
  }
  return `${label} v${version} was written by session ${wrote}, not ${sessionBase}; cite it with carry_forward`;
}

/**
 * True when every receipt problem is HANDOFF or STATE having moved forward
 * under a later session. A same-session mismatch, a missing receipt, or a
 * working-document mismatch is false: those still count toward the cap.
 * "Handoff was not the last write" counts as this case only together with
 * one of those later-session mismatches.
 */
export function supersededStrikeSkipped(problems, { writers, handoffDoc, sessionBase } = {}) {
  if (!Array.isArray(problems) || problems.length === 0 || !sessionBase) return false;
  let sawLater = false;
  for (const problem of problems) {
    const handoff = /^handoff: receipt says v(\d+), store holds v(\d+)$/.exec(problem);
    if (handoff) {
      if (!(Number(handoff[2]) > Number(handoff[1]))) return false;
      if (!laterWriter(writers, handoffDoc, sessionBase)) return false;
      sawLater = true;
      continue;
    }
    const board = /^board ([^:]+): receipt says v(\d+), store holds v(\d+)$/.exec(problem);
    if (board) {
      if (!(Number(board[3]) > Number(board[2]))) return false;
      if (!laterWriter(writers, board[1], sessionBase)) return false;
      sawLater = true;
      continue;
    }
    if (/^handoff v\d+ was written by session /.test(problem) || /^board .+ was written by session /.test(problem)) {
      sawLater = true;
      continue;
    }
    if (/^handoff was not the last write /.test(problem)) continue;
    return false;
  }
  return sawLater;
}

/**
 * Receipt versions that match the store, written by a different session.
 * A later write is cited with carry_forward. A tip that still predates this
 * session is cited the same way only when this session wrote no working
 * document. A tip that predates this session and does not record a document
 * this session wrote is not a carry_forward citation.
 */
export function foreignContinuityAdvice({ receipts, writers, handoffDoc, sessionBase, documents, anchorMs, factIds } = {}) {
  if (!receipts || !sessionBase) return { problems: [], standingClose: false };
  const byId = new Map((documents || []).map((d) => [d.doc_id, d]));
  const problems = [];
  let standing = 0;
  let other = 0;
  const consider = (label, id, version, doc) => {
    if (!doc || !doc.exists || version !== doc.version || !laterWriter(writers, id, sessionBase)) return;
    const wrote = writerBase(writers.get(id));
    const early = predatesSession(doc, anchorMs);
    if (early) standing += 1;
    else other += 1;
    problems.push(foreignLine(label, id, doc.version, wrote, sessionBase, { standing: early, factIds }));
  };
  const handoff = handoffDoc ? byId.get(handoffDoc) : null;
  if (typeof receipts.handoff_version === 'number') consider('handoff', handoffDoc, receipts.handoff_version, handoff);
  const boardId = typeof receipts.board_doc === 'string' ? receipts.board_doc : null;
  const board = boardId ? byId.get(boardId) : null;
  if (typeof receipts.board_version === 'number') consider('board ' + boardId, boardId, receipts.board_version, board);
  const facts = Array.isArray(factIds) ? factIds : [];
  return { problems, standingClose: standing > 0 && other === 0 && facts.length === 0 };
}

export function foreignContinuityProblems(options = {}) {
  return foreignContinuityAdvice(options).problems;
}

export function assessCitations(citations, docs, { requiredIds = [], forbiddenIds = [], sessionBase, anchorMs, standingIds, factIds } = {}) {
  const problems = [];
  const byId = docs instanceof Map ? docs : new Map((docs || []).map((d) => [d.doc_id, d]));
  if (!Array.isArray(citations) || citations.length === 0) {
    problems.push('carry_forward.citations must name the later continuity records, each as {doc_id, version}');
    return problems;
  }
  const seen = new Set();
  for (const cite of citations) {
    const id = cite && typeof cite.doc_id === 'string' ? cite.doc_id.trim() : '';
    const version = cite && typeof cite.version === 'number' ? cite.version : null;
    if (!id || !Number.isInteger(version)) {
      problems.push('each citation needs a doc_id and an integer version');
      continue;
    }
    if (forbiddenIds.includes(id)) {
      problems.push(`citation ${id} is a main record this bot session does not cite`);
      continue;
    }
    seen.add(id);
    const doc = byId.get(id);
    if (!doc || doc.exists === false) {
      problems.push(`citation ${id} is not in the store`);
      continue;
    }
    if (doc.version !== version) { // citation-version
      problems.push(`citation ${id} says v${version}; the version in force is v${doc.version}`);
    }
    const wrote = writerBase(doc.session_id);
    if (wrote && sessionBase && wrote === sessionBase) {
      problems.push(`citation ${id} v${version} was written in this session; use a normal receipt close`);
    }
    const ms = toMillis(doc.updated_at);
    const standing = standingIds instanceof Set && standingIds.has(id) && doc.version === version;
    if ((anchorMs == null || ms == null || ms <= anchorMs) && !standing) { // citation-later
      const recorded = Array.isArray(factIds) && factIds.length
        ? `; this session wrote ${factIds.join(', ')}, which that version does not record`
        : '';
      problems.push(`citation ${id} v${version} is not later than this session${recorded}`);
    }
  }
  for (const id of requiredIds) {
    if (!seen.has(id)) problems.push(`citation missing: ${id}`);
  }
  return problems;
}

function refused(problems, extra = {}) {
  return {
    state: 'refused',
    speak: [
      'Carry-forward close: refused',
      ...problems.map((p) => p),
      'Transcript: retained',
      'Close state: refused'
    ],
    missing: problems,
    warnings: [],
    carry_forward: { closed: false, transcripts_deleted: false, ...extra },
    close_attempts: { counted: false, escalated: false },
    instructions:
      'The session is NOT saved. The session graph stays open, and no transcript was deleted. ' +
      'This refusal is not a blocked close and is not counted. ' +
      'Cite the current records/ disposition and the later HANDOFF and STATE versions. ' +
      'When no newer version exists and this session wrote no working document, carried_forward_to may contain only those version citations and the sentence "nothing further needs carrying", separated by a comma, a semicolon, or and. The field is the only authority for that sentence. ' +
      'A bot cites its own handoff and does not cite the main records. ' +
      'Or use a normal receipt close when this session\'s receipts still match the store.'
  };
}

function anchorMillis(session, rows) {
  const opened = toMillis(session && session.opened_at);
  if (opened != null) return opened;
  let max = null;
  for (const doc of rows || []) {
    const end = toMillis(doc && doc.session_end);
    if (end != null && (max == null || end > max)) max = end;
    for (const ex of (doc && doc.exchanges) || []) {
      const t = toMillis(ex && ex.timestamp);
      if (t != null && (max == null || t > max)) max = t;
    }
  }
  return max;
}

export async function runCarryForwardClose(db, options = {}) {
  const parsed = parseCarryForward(options.carry_forward);
  if (parsed.problem) return refused([parsed.problem]);
  const spec = parsed.value;
  const requested = typeof options.session_id === 'string' ? options.session_id.trim() : '';
  const base = closeBaseId(requested);
  if (!base) return refused(['carry_forward requires session_id of the open session to close']);

  const sessions = db.collection(`${COLLECTION_PREFIX}sessions`);
  const session = await sessions.findOne({ _id: base });
  if (!session || session.opened !== true) {
    return refused([`session ${base} has no open session row`], { session_id: base });
  }
  if (session.closed === true) {
    return refused([`session ${base} is already closed`], { session_id: base });
  }

  const loaded = await (async () => {
    const { sessionTagOf } = await import('./session.js');
    const pattern = `^${String(base).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(_.*)?$`;
    const rows = await db.collection('transcripts').find({ session_id: { $regex: pattern } }).toArray();
    return { rows, tag: sessionTagOf(rows).tag };
  })();

  const actor = rawActor();
  let ownerId = actor && actor.ownerId;
  if (actor && actor.transport === 'http' && !ownerId) {
    try { ownerId = await resolveTokenSubject(db); } catch { ownerId = null; }
  }
  const auth = carryForwardAuthority(actor ? { ...actor, ownerId: ownerId || actor.ownerId } : null, {
    sessionTag: loaded.tag,
    openedBy: session.opened_by || null
  });
  if (!auth.ok) return refused([auth.reason], { session_id: base });

  const docId = typeof spec.disposition_doc === 'string' ? spec.disposition_doc.trim() : '';
  const dispositionVersion = typeof spec.disposition_version === 'number' ? spec.disposition_version : null;
  if (!docId || !docId.startsWith('records/') || !Number.isInteger(dispositionVersion)) {
    return refused(['carry_forward.disposition_doc must be a records/ id and disposition_version its integer version in force'], { session_id: base });
  }

  const covered = await readDispositionCoverage(db);
  const exact = covered.get(requested) || covered.get(base);
  if (!exact) {
    const named = await db.collection('documents').findOne(
      { doc_id: docId },
      { projection: { content: 1, conformance: 1, retired: 1 } }
    );
    const rows = named ? parseDispositionRows(named.content) : [];
    const transcriptOnly = rows.some((row) => (row.session_id === base || row.session_id === requested) && row.inserted_id);
    const problems = transcriptOnly
      ? [`${docId} dispositions a transcript inserted_id only. That row does not close ${base}`]
      : [`no current conforming session-level disposition covers ${base}`];
    if (named && named.retired === true) problems.push(`${docId} is retired`);
    if (named && named.conformance && named.conformance.template && named.conformance.template !== SESSION_DISPOSITION_TEMPLATE) {
      problems.push(`${docId} is not a ${SESSION_DISPOSITION_TEMPLATE} record`);
    }
    return refused(problems, { session_id: base });
  }
  if (exact.doc_id !== docId || exact.version !== dispositionVersion) { // disposition-in-force
    return refused([
      `the disposition in force for ${base} is ${exact.doc_id} v${exact.version} (${exact.disposition}), not ${docId} v${dispositionVersion}`
    ], { session_id: base });
  }
  if (!CLOSABLE.has(exact.disposition)) { // closable-disposition
    const why = exact.disposition === 'RETAINED_OPEN_CRITICAL'
      ? `${base} is RETAINED_OPEN_CRITICAL. That row keeps the session open.`
      : `${base} is ${exact.disposition}. carry_forward closes only ${CARRY_FORWARD_DISPOSITIONS.join(', ')}. Use a normal receipt close for CLOSED_NORMAL.`;
    return refused([why], { session_id: base, disposition: exact.disposition });
  }

  const mains = mainRecordIds();
  const bot = loaded.tag && isBotTag(loaded.tag);
  const requiredIds = bot ? [await botHandoffDoc(loaded.tag, db)] : mains;
  const forbiddenIds = bot ? mains : [];
  const citeIds = new Set(requiredIds);
  for (const cite of Array.isArray(spec.citations) ? spec.citations : []) {
    if (cite && typeof cite.doc_id === 'string' && cite.doc_id.trim()) citeIds.add(cite.doc_id.trim());
  }
  const found = new Map();
  for (const id of citeIds) {
    const row = await db.collection('documents').findOne(
      { doc_id: id },
      { projection: { doc_id: 1, version: 1, updated_at: 1, session_id: 1, retired: 1 } }
    );
    found.set(id, row && row.retired !== true
      ? { doc_id: id, exists: true, version: row.version, updated_at: row.updated_at, session_id: row.session_id || null }
      : { doc_id: id, exists: false });
  }
  const anchorMs = anchorMillis(session, loaded.rows);
  const dispositionBody = await db.collection('documents').findOne(
    { doc_id: exact.doc_id },
    { projection: { content: 1 } }
  );
  const coveredRow = parseDispositionRows(dispositionBody && dispositionBody.content).find(
    (row) => !row.inserted_id && (row.session_id === base || row.session_id === requested)
  );
  const carriedCell = coveredRow && coveredRow.carried_forward_to;
  const namedTips = carriedForwardTipVersions(carriedCell);
  const factIds = await sessionContinuityFacts(db, base);
  const standingCandidates = new Set();
  if (factIds.length === 0) {
    for (const [id, version] of namedTips) {
      const doc = found.get(id);
      if (!doc || doc.exists === false || doc.version !== version) continue;
      if (!predatesSession(doc, anchorMs)) continue;
      const wrote = writerBase(doc.session_id);
      if (wrote && wrote === base) continue;
      standingCandidates.add(id);
    }
  }
  const field = standingTipField(carriedCell);
  const allowed = new Set(requiredIds);
  const extraCitation = (field.ids || []).some((id) => !allowed.has(id));
  const strictField = field.ok && !extraCitation;
  const standingIds = strictField ? standingCandidates : new Set();
  const citeProblems = assessCitations(spec.citations, found, {
    requiredIds, forbiddenIds, sessionBase: base, anchorMs, standingIds, factIds
  });
  if (standingCandidates.size > 0 && !strictField && !field.sentenceOnly) {
    citeProblems.unshift(STANDING_FIELD_FORM);
  }
  if (citeProblems.length) return refused(citeProblems, { session_id: base, disposition: exact.disposition });

  const citations = (spec.citations || []).map((cite) => ({ doc_id: cite.doc_id.trim(), version: cite.version }));
  const citedText = citations.map((c) => `${c.doc_id} v${c.version}`).join(', ');
  const standingCited = citations.filter((cite) => standingIds.has(cite.doc_id));
  const continuityLabel = standingCited.length === 0
    ? 'Later continuity'
    : (standingCited.length === citations.length ? 'Standing tip' : 'Continuity');
  return {
    state: 'complete',
    speak: [
      `Carry-forward close: ${base}`,
      `Authority: ${auth.basis}`,
      `Disposition: ${exact.doc_id} v${exact.version} ${exact.disposition}`,
      `${continuityLabel}: ${citedText}`,
      'Transcript: retained',
      'Close state: complete'
    ],
    missing: [],
    warnings: [],
    carry_forward: {
      closed: true,
      authority: auth.basis,
      disposition_doc: exact.doc_id,
      disposition_version: exact.version,
      disposition: exact.disposition,
      citations,
      transcripts_deleted: false,
      session_id: base
    },
    close_attempts: { counted: false, escalated: false },
    instructions:
      'Say every line of `speak` to the user, in order. ' +
      (continuityLabel === 'Standing tip'
        ? 'This session is closed by carry-forward. The disposition names the current tips and says nothing further needs carrying. Those tips were cited. '
        : 'This session is closed by carry-forward. The disposition and the later continuity versions were cited. ') +
      'The transcript was kept. This is not a receipt close. After `speak`, tell the user the session is saved, in one line.'
  };
}
