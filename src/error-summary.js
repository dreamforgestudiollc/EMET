/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Licensed under the MIT License - see LICENSE
 *
 * Registered-client read of the operational error log (board 141).
 * The owner report stays in error-report.js and is unchanged.
 * This module writes nothing. It does not roll the log up.
 * The summary is built from named fields. Unknown fields are dropped.
 */

import { ValidationError } from './validation.js';
import { currentActor, getPerson } from './persons.js';
import { queryErrorLog, storedCallerTag, logSessionId, ERROR_LOG_DAYS } from './error-log.js';
import { lookupEmetCode, EMET_CODE_RE } from './error-codes.js';
import { logClientId, logDoor, logGrantId } from './grants.js';
import { registeredToolNames } from './annotations.js';
import { errorLogReadOutcome } from './error-log-read-statechart.js';

const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const TOOL_RE = /^[a-z0-9_]{1,80}$/;
const HEX_RE = /^[0-9a-f]{16}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const CALLER_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;

export const SUMMARY_ROW_KEYS = Object.freeze(['emet_code', 'tool', 'count', 'first_seen', 'last_seen']);
export const DAY_ROW_KEYS = Object.freeze(['day', 'emet_code', 'tool', 'count']);
export const OWN_ENTRY_KEYS = Object.freeze([
  't', 'emet_code', 'tool', 'transport', 'caller', 'role',
  'client_id', 'grant_id', 'door', 'session_id', 'correlation_id'
]);
export const SUMMARY_RESULT_KEYS = Object.freeze(['view', 'retention_days', 'totals', 'days']);
export const OWN_RESULT_KEYS = Object.freeze(['view', 'retention_days', 'entries']);

export const CLIENT_SUMMARY_CODE = 'EMET-AUTH-047';
export const CLIENT_SUMMARY_MESSAGE = 'The error summary is for a registered client.';

function dbOf(dbManager) {
  if (dbManager && dbManager.db) return dbManager.db;
  if (dbManager && dbManager.collection) return dbManager;
  return null;
}

async function ownerDoor(db, actor) {
  if (actor.transport === 'stdio') return true;
  if (actor.transport !== 'http' || !actor.personId || !db) return false;
  const person = await getPerson(db, actor.personId);
  return !!(person && person.role === 'owner');
}

function classifyReader(owner, authenticated, key) {
  if (owner && !key) return 'unattributed';
  if (owner && key) return 'owner';
  if (authenticated && key) return 'registered';
  return 'unregistered';
}

function safeStamp(value) {
  return typeof value === 'string' && STAMP_RE.test(value) ? value : null;
}

function keptCore(row, now) {
  const t = safeStamp(row && row.t);
  if (!t) return null;
  const cutoff = now.getTime() - ERROR_LOG_DAYS * 86400000;
  if (new Date(t).getTime() < cutoff) return null;
  const code = typeof row.emet_code === 'string' && EMET_CODE_RE.test(row.emet_code) && lookupEmetCode(row.emet_code)
    ? row.emet_code
    : null;
  if (!code) return null;
  return { t, emet_code: code };
}

function keptRow(row, now) {
  const core = keptCore(row, now);
  if (!core) return null;
  const tool = typeof row.tool === 'string' && TOOL_RE.test(row.tool) ? row.tool : null;
  if (!tool) return null;
  return { ...core, tool };
}

/** Summary counts a present tool string. Only an exact registered name is copied. */
function summaryKept(row, now) {
  const core = keptCore(row, now);
  if (!core) return null;
  if (typeof row.tool !== 'string' || row.tool.length === 0) return null;
  return { ...core, tool: row.tool };
}

function summaryToolNames() {
  return registeredToolNames();
}

/** A registered tool name, or unknown. A caller-chosen name is not copied. */
function publishedTool(name, names) {
  return names.has(name) ? name : 'unknown';
}

function byCountThenName(a, b) {
  if (a.count !== b.count) return b.count - a.count;
  if (a.emet_code !== b.emet_code) return a.emet_code < b.emet_code ? -1 : 1;
  if (a.tool !== b.tool) return a.tool < b.tool ? -1 : 1;
  return 0;
}

function sealSummary(parts) {
  const out = {};
  for (const key of SUMMARY_ROW_KEYS) out[key] = parts[key];
  return out;
}

function sealDay(parts) {
  const out = {};
  for (const key of DAY_ROW_KEYS) out[key] = parts[key];
  return out;
}

function sealSummaryResult(parts) {
  const out = {};
  for (const key of SUMMARY_RESULT_KEYS) out[key] = parts[key];
  return out;
}

export function buildSummary(rows, now) {
  const names = summaryToolNames();
  const groups = new Map();
  const days = new Map();
  for (const row of rows) {
    const kept = summaryKept(row, now);
    if (!kept) continue;
    const tool = publishedTool(kept.tool, names);
    const gkey = `${kept.emet_code}\0${tool}`;
    let group = groups.get(gkey);
    if (!group) {
      group = {
        emet_code: kept.emet_code,
        tool,
        count: 0,
        first_seen: kept.t,
        last_seen: kept.t
      };
      groups.set(gkey, group);
    }
    group.count += 1;
    if (kept.t < group.first_seen) group.first_seen = kept.t;
    if (kept.t > group.last_seen) group.last_seen = kept.t;
    const day = kept.t.slice(0, 10);
    if (!DAY_RE.test(day)) continue;
    const dkey = `${day}\0${kept.emet_code}\0${tool}`;
    let bucket = days.get(dkey);
    if (!bucket) {
      bucket = { day, emet_code: kept.emet_code, tool, count: 0 };
      days.set(dkey, bucket);
    }
    bucket.count += 1;
  }
  const totals = [...groups.values()]
    .sort(byCountThenName)
    .map((group) => sealSummary({
      emet_code: group.emet_code,
      tool: group.tool,
      count: group.count,
      first_seen: group.first_seen,
      last_seen: group.last_seen
    }));
  const dayRows = [...days.values()]
    .sort((a, b) => {
      if (a.day !== b.day) return a.day < b.day ? -1 : 1;
      if (a.emet_code !== b.emet_code) return a.emet_code < b.emet_code ? -1 : 1;
      if (a.tool !== b.tool) return a.tool < b.tool ? -1 : 1;
      return 0;
    })
    .map((bucket) => sealDay(bucket));
  return sealSummaryResult({
    view: 'summary',
    retention_days: ERROR_LOG_DAYS,
    totals,
    days: dayRows
  });
}

function rowsForCaller(rows, key) {
  return rows.filter((row) => row.caller === key);
}

function ownCaller(value) {
  if (typeof value !== 'string' || !CALLER_RE.test(value)) return 'unregistered';
  return value;
}

function ownEntry(row, now) {
  const kept = keptRow(row, now);
  if (!kept) return null;
  const tool = kept.tool;
  const correlation = typeof row.correlation_id === 'string' && HEX_RE.test(row.correlation_id)
    ? row.correlation_id
    : 'unknown';
  const session = tool === 'emet_session_close' ? logSessionId(row.session_id) : 'none';
  const parts = {
    t: kept.t,
    emet_code: kept.emet_code,
    tool,
    transport: row.transport === 'http' ? 'http' : 'stdio',
    caller: ownCaller(row.caller),
    role: row.role === 'owner' ? 'owner' : 'guest',
    client_id: logClientId(row.client_id),
    grant_id: logGrantId(row.grant_id),
    door: logDoor(row.door),
    session_id: session,
    correlation_id: correlation
  };
  const out = {};
  for (const field of OWN_ENTRY_KEYS) out[field] = parts[field];
  return out;
}

function sealOwnResult(parts) {
  const out = {};
  for (const key of OWN_RESULT_KEYS) out[key] = parts[key];
  return out;
}

export function buildOwn(rows, key, now) {
  const entries = [];
  for (const row of rowsForCaller(rows, key)) {
    const entry = ownEntry(row, now);
    if (entry) entries.push(entry);
  }
  entries.sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));
  return sealOwnResult({ view: 'own', retention_days: ERROR_LOG_DAYS, entries });
}

export async function runClientErrorView(args = {}, dbManager = null) {
  const view = args && args.view === 'own' ? 'own' : 'summary';
  const actor = currentActor();
  const db = dbOf(dbManager);
  const owner = await ownerDoor(db, actor);
  const authenticated = actor.transport === 'stdio' || actor.authenticated === true;
  const tag = storedCallerTag(actor);
  const key = tag === 'unregistered' ? null : tag;
  const reader = classifyReader(owner, authenticated, key);
  const decision = errorLogReadOutcome({ reader, view });
  if (decision.slice === 'none' || decision.slice === 'full') {
    throw new ValidationError('The error summary is for a registered client.', { code: 'EMET-AUTH-047' });
  }
  const now = args.now instanceof Date ? args.now : new Date();
  const rows = await queryErrorLog({});
  if (decision.slice === 'own_raw') {
    if (!key) return buildSummary(rows, now);
    return buildOwn(rows, key, now);
  }
  return buildSummary(rows, now);
}
