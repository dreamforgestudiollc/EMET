/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Licensed under the MIT License - see LICENSE
 *
 * Tool dispatch - ONE table, both transports.
 *
 * Until 2026-09-27 index.js (stdio) and http-remote.js (HTTP) each carried a
 * full switch mapping tool name to handler. dispatch.test.js compared the two
 * by case NAME and caught one class of drift (the session_id alias divergence,
 * thatcommit); it could not see argument drift, and the code audit of
 * 2026-09-27 found one - setupComplete received the logger on stdio and not on
 * HTTP. A rule stated twice drifts; this file is the one statement.
 *
 * Each transport keeps its own CallToolRequestSchema handler (rate limit,
 * actor, audit line) and routes here for the scope check and the call.
 */

import { EmetError, ErrorCodes, StatusCodes } from './database.js';
import { ValidationError } from './validation.js';
import { registeredSourceTags } from './setup.js';
import { sourceMembership } from './source-registration.js';
import { echoId, sessionOf } from './session-graph.js';
import { currentActor } from './persons.js';
import { recordError } from './error-log.js';
import {
  initialize, setupStatus, setupComplete, verifyConnection, sessionClose, findGaps, readFloor,
  handleError, createSuccessResponse,
  saveMemory, reviseMemory, recallMemories, semanticRecall, corpusRecall, queryLayer, getStatus,
  queryTranscripts, reviseTranscript, saveTranscript, sessionOpen, transcriptAppend,
  readDoc, READ_DOC_PAGE_DEFAULT, readDocHistory, writeDoc, validateDoc, acceptNonconformance,
  listDocs, retireDoc, renameDoc, restoreDoc, patchDoc, inviteCreate, memberAccessCreate,
  resolvedSourceTag,
  TOOLS
} from './tools.js';
import { refuseBoundHostDoor, boundHostActor } from './bound-door.js';
import { beginStagedDoc, appendStagedChunk, commitStagedDoc, abortStagedDoc } from './staged-write.js';
import { condenseToolFields } from './condense-approval.js';
import { reserveToolNames } from './rune-registry.js';
import { applyCheckpoint, checkpointOnError, checkpointStatus } from './checkpoint.js';

reserveToolNames([...TOOLS.map((tool) => tool.name), 'emet_subkey_request', 'emet_subkey_claim', 'emet_subkey_revoke', 'emet_subkey_end_session', 'emet_subkey_set_kind']);

/**
 * Route one tool call. `ctx` carries what the transport owns: dbManager, logger,
 * AuditOperation. Never throws: returns a success envelope or handleError's
 * isError envelope, so the transport's audit line always has an outcome.
 */
/**
 * The source tag under one name. `source` is the name on every write (the owner,
 * 2026-09-27, code audit 1.5c); the older per-tool names - updated_by,
 * retired_by, accepted_by on documents, channel on transcripts - are read as
 * aliases for one release and then dropped. metadata.source on the layers is
 * already `source`.
 */
export function sourceOf(args) {
  // Over HTTP a tag bound at approval wins, and a caller-supplied source is
  // never trusted. A token with no bound tag (issued before tags were stored)
  // may use the caller's tag only when it is an exact member of EMET_SOURCE_TAGS.
  // Stdio still reads the argument, and requireRegisteredSource checks the registry.
  const caller = args.source ?? args.updated_by ?? args.retired_by ?? args.accepted_by ?? args.channel ?? null;
  const decision = resolvedSourceTag(caller);
  if (decision.from === 'bound-door') refuseBoundHostDoor(boundHostActor());
  return decision.tag;
}

/**
 * A transcript write names a registered host or is refused (the owner, 2026-09-27,
 * code audit 1.5d: nine spellings for five hosts in the store). Registered =
 * EMET_SOURCE_TAGS, exact membership only. With no registry configured, any
 * non-empty tag passes. A refusal does not publish the registry.
 * Historical rows stand as written. `allowNull` is for revise_transcript,
 * where a missing tag means "the parent's".
 */
export const SOURCE_LIST_MAX = 8;      // registered tags named in a refusal at most; the rest as "+N more"
export const SOURCE_LIST_CHARS = 150;  // and no more characters of tags than this
export const LISTED_TAG_MAX = 24; // characters of each listed tag
// Cut on whole characters (code points), never inside a surrogate pair.
const capTo = (s, n) => { const cps = Array.from(String(s)); return cps.length > n ? `${cps.slice(0, n).join('')}\u2026` : String(s); };
/** The registered tags as a refusal names them: the first 8 (fewer if long), then "+N more", so it stays under the 500-character cap. */
export function sourceTagList(registry = registeredSourceTags()) {
  const shown = [];
  for (const t of registry.slice(0, SOURCE_LIST_MAX)) {
    const next = [...shown, capTo(t, LISTED_TAG_MAX)];
    if (shown.length && next.join(', ').length > SOURCE_LIST_CHARS) break;
    shown.push(next[next.length - 1]);
  }
  const more = registry.length - shown.length;
  return more > 0 ? `${shown.join(', ')} +${more} more` : shown.join(', ');
}

export function requireRegisteredSource(tag, tool, allowNull = false) {
  // Each refusal leads with what to pass. The registry is not published, and
  // the caller's tag is echoed capped (echoId), so the instruction fits the
  // 500-character error-message cap. Only an exact EMET_SOURCE_TAGS member counts.
  if (tag === null || tag === undefined || tag === '') {
    if (allowNull) return null;
    const reg = registeredSourceTags();
    if (reg.length) {
      throw new ValidationError('source', `${tool}: pass "source" set to the registered tag of the host this write comes from. A new host adopts one in bootstrap/INSTALL.md first. No source tag was given and one is required, so nothing was written.`, { code: 'EMET-TOOL-002' });
    }
    throw new ValidationError('source', `${tool}: pass "source" set to the tag of the host this write comes from. No tags are registered on this server, so any non-empty tag passes: use the one bootstrap/INSTALL.md gives this host. No source tag was given and one is required, so nothing was written.`, { code: 'EMET-TOOL-003' });
  }
  // Same membership as a layer or document save (sourceMembership). A transcript
  // write refuses immediately. A save warns until the cutoff, then refuses.
  if (sourceMembership(tag) === 'unregistered') {
    throw new ValidationError('source', `${tool}: pass "source" set to a registered tag. A new host adopts one in bootstrap/INSTALL.md first. Source tag "${echoId(tag)}" is not registered, so nothing was written.`, { code: 'EMET-TOOL-004' });
  }
  return tag;
}

const SILENT_GEM_LOG = Object.freeze({ warn() {}, info() {}, error() {} });
/**
 * Test seam: the suites swap in a seatGems stand-in to drive emet_status's
 * fail-closed branch. Never set outside tests; pass null to restore.
 */
let statusSeatForTests = null;
export function setStatusSeatForTests(fn) { statusSeatForTests = typeof fn === 'function' ? fn : null; }

export async function dispatchTool(name, args, ctx) {
  const { dbManager, logger, AuditOperation } = ctx;
  args = args || {};
  // The clock for the date-dependent rules (session ids, the closing-exchange
  // window). Transports never set it; the suites pin it. The source-save gate
  // receives only an explicit ctx.now. A synthesized wall-clock Date would hide
  // EMET_TEST_CLOCK, so a dispatch save with no pin follows that test clock.
  const gateNow = ctx.now instanceof Date && !Number.isNaN(ctx.now.getTime()) ? ctx.now : undefined;
  const now = gateNow || new Date();
  let grace = null; // a claimed closing exchange, released if the write then fails
  try {
    const actor = currentActor();
    const { scopesAllow, deniedMessage } = await import('./scopes.js');
    const { scopes } = actor;
    if (!scopesAllow(scopes, name, { http: actor.transport === 'http', authenticated: actor.authenticated === true, args })) {
      throw new EmetError(deniedMessage(name, scopes, args), ErrorCodes.VALIDATION_ERROR, StatusCodes.BAD_REQUEST, { code: 'EMET-TOOL-005' });
    }
    // The session graph (2026-09-29, board 120): the monorail (docs/GUARDRAILS-AND-MONORAILS.md). State is read BEFORE a
    // governed write; the write's result carries `session_graph` with the next
    // step; the step is recorded after it succeeds. Enforce only (2026-10-03):
    // a skipped step is refused before anything is written. A governed write
    // that names a session fails closed when the graph cannot be read.
    const sg = await import('./session-graph.js');
    // The exchange number, normalized ONCE, before the graph, the closed-session
    // guard and the tool all read it (2026-10-01, Tester's blocker on thatcommit: the
    // guard read "4" as 4, the tool did not, so a text "4" was a retry to one and
    // a new exchange to the other). A whole number, or its text, or absent.
    if (name === 'emet_transcript_append') {
      const { value, error } = sg.normalizeExchangeNumber(args.exchange_index);
      if (error) throw new ValidationError('exchange_index', `${error}. Nothing was written.`, { code: 'EMET-TOOL-006' });
      args = { ...args };
      if (value === null) delete args.exchange_index; else args.exchange_index = value;
    }
    let graph = null;
    // emet_session_open passes the startup_pages gate (2026-10-03).
    if (sg.GRAPH_WRITE_TOOLS.has(name) || name === sg.STARTUP_PAGES_TOOL) {
      try {
        graph = await sg.graphBefore(name, args, dbManager, now);
      } catch (e) {
        if (e instanceof ValidationError) { // a refusal: logged to the lab, then thrown
          sg.labRecord(name, args, e.graph || null, dbManager, logger);
          throw e;
        }
        // A governed write that names a session fails closed on any graph
        // error. An unreadable session is not a reason to edit the board.
        if (sg.GRAPH_WRITE_TOOLS.has(name) && sg.sessionOf(args)) {
          const closed = new ValidationError('session', `session graph unavailable: ${e && e.message}. Nothing was written.`, { code: 'EMET-SESS-005' });
          closed.graph = { mode: sg.graphMode(), decision: { verdict: 'refuse', gate: 'unavailable', reason: closed.message, next: null } };
          sg.labRecord(name, args, closed.graph, dbManager, logger);
          throw closed;
        }
        graph = { mode: sg.graphMode(), decision: { verdict: 'unknown', gate: null, reason: `session graph unavailable: ${e && e.message}`, next: null } };
      }
    }
    // A session recorded as closed takes no new exchanges, except its one
    // closing exchange inside the grace window; a correction keeps exactly the
    // exchange numbers its part holds (2026-10-01). Throws before the tool runs,
    // so nothing is written.
    try {
      grace = await sg.closedSessionGuard(name, args, dbManager, now, logger);
    } catch (e) {
      // The lab row says what really happened: refused by the closed guard.
      if (graph && graph.decision) {
        graph = { ...graph,
          decision: { ...graph.decision, verdict: 'refuse', gate: 'closed', reason: e && e.message ? e.message : graph.decision.reason } };
      }
      if (graph) sg.labRecord(name, args, graph, dbManager, logger);
      throw e;
    }
    // emet_session_open's lab row (verdict unknown only: a refusal was recorded
    // above) is written only after the open succeeds (in ok, below).
    if (graph && name !== sg.STARTUP_PAGES_TOOL) sg.labRecord(name, args, graph, dbManager, logger); // lab results: every check, timestamped, never awaited
    // The closing exchange: numbered highest+1 and written into the session's
    // last live part, exactly - never where the caller pointed.
    if (grace && grace.grace) args = { ...args, session_id: grace.part, exchange_index: grace.index };
    // A correction of a closed session: the exchanges with their numbers normalized.
    if (grace && grace.revise) { args = { ...args, exchanges: grace.exchanges }; grace = null; }
    // After the tool has written. An append that just saved moves session_end
    // to now, so this read sees the checkpoint it cleared. A read failure never
    // fails the call and never claims the save is current.
    const attachCheckpoint = async (data) => {
      try {
        const checkpoint = await checkpointStatus(dbManager, now);
        return applyCheckpoint(data, checkpoint, { always: name === 'emet_status', sessionId: sg.sessionOf(args) });
      } catch {
        const unread = checkpointOnError(name);
        if (unread && data && typeof data === 'object' && !Array.isArray(data)) {
          data.checkpoint = unread;
          return true;
        }
        return false;
      }
    };
    const finish = async (data) => {
      await attachCheckpoint(data);
      return createSuccessResponse(data, name);
    };
    // A retry of the saved closing exchange is answered here; the tool is NOT
    // called, so nothing can be written (Tester's blocker on thatcommit).
    if (grace && grace.retry) {
      const block = sg.graphBlock(graph);
      return finish({
        session_id: grace.base, exchange_index: grace.index, already_present: true, written: false,
        closing_exchange: { accepted: true, session: grace.base, exchange_index: grace.index, locked: true, already_saved: true, notice: grace.notice },
        ...(block ? { session_graph: block } : {})
      });
    }
    let loadIdReport = null;
    {
      const { prepareLoadIdCheck } = await import('./reload-after-compaction.js');
      loadIdReport = await prepareLoadIdCheck(name, args, now, dbManager);
    }
    const ok = async (data) => {
      if (loadIdReport && data && typeof data === 'object' && !Array.isArray(data)) {
        data.load_id_check = loadIdReport;
      }
      try {
        const { attachReloadReport } = await import('./reload-after-compaction.js');
        await attachReloadReport(name, args, data, now, dbManager);
      } catch { /* a reload report never fails the call and never rewrites a record */ }
      // A sub-key, claim nonce, or session handle is delivered once by the tool
      // that minted it. Later receipts do not repeat it.
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        if (name !== 'emet_subkey_claim') delete data.subkey;
        if (name !== 'emet_subkey_request') delete data.nonce;
        if (name !== 'emet_session_open') delete data.session_handle;
      }
      const block = sg.graphBlock(graph);
      if (block && data && typeof data === 'object' && !Array.isArray(data)) data.session_graph = block;
      if (name === sg.STARTUP_PAGES_TOOL && graph) sg.labRecord(name, args, graph, dbManager, logger); // the open succeeded
      if (name === 'emet_session_open' && data && typeof data === 'object') {
        data.session_graph = { mode: sg.graphMode(), verdict: 'ok', next: sg.nextStep({ opened: true }, 0) };
      }
      if (grace && data && typeof data === 'object' && !Array.isArray(data)) {
        if (grace.grace && data.already_present) {
          sg.markCloseGrace(grace.base, dbManager, { release: true }).catch(() => {}); // nothing was written: the window is not spent
        } else {
          data.closing_exchange = { accepted: true, session: grace.base, exchange_index: grace.index, locked: true, notice: grace.notice };
        }
      }
      if (name === 'emet_session_close' && graph) return recordClose(data);
      if (name === 'emet_session_open') {
        await sg.graphAfter(name, args, data, dbManager, logger, now);
      } else if (graph) {
        sg.graphAfter(name, args, data, dbManager, logger, now); // never throws; not awaited
      }
      return finish(data);
    };
    // The close's state write is awaited (Tester's nit 6), so an append sent after
    // the close returns already finds the session closed - when the write
    // succeeds. A failed write is retried once; if it still fails the reply
    // says so (closed_recorded: false, with a warning) instead of reading as a
    // locked session (2026-10-01, Tester's nit 2 on thatcommit, Reviewer's
    // condition 2). Every other step is recorded without holding up the reply.
    const recordClose = async (data) => {
      let rec = await sg.graphAfter(name, args, data, dbManager, logger, now);
      if (rec && rec.recorded === false) rec = await sg.graphAfter(name, args, data, dbManager, logger, now);
      if (rec && data && typeof data === 'object' && !Array.isArray(data)) {
        data.closed_recorded = rec.recorded;
        if (!rec.recorded) {
          const warning = `The close checked ${data.state}, but the server could not record session ${rec.base} as closed ` +
            `(tried twice: ${rec.error}). Until it is recorded the session is NOT locked: a later transcript write could still ` +
            'land in it, and emet_session_open could hand its id out again. Call emet_session_close again with the same ' +
            'receipts to record it, and tell the user the session lock was not recorded.';
          data.closed_record_warning = warning;
          data.warnings = [...(Array.isArray(data.warnings) ? data.warnings : []), warning];
          if (typeof data.instructions === 'string') data.instructions = `${data.instructions} ${warning}`;
        }
      }
      return finish(data);
    };
    switch (name) {
      case 'emet_initialize': {
        const started = await initialize(args, { onLate: (late) => sg.recordLatePages(late, dbManager, logger) });
        const whole = started && started.startup_page && started.startup_page.index === 'all';
        if (whole && !started.server_time) {
          const { serverNow, serverTime } = await import('./server-time.js');
          started.server_time = serverTime(serverNow());
        }
        return ok(started);
      }
      case 'emet_setup_complete':    return ok(await setupComplete(args.answers || {}, logger, { reissue: args.reissue === true, source: sourceOf(args) }));
      case 'emet_session_close': {
        const data = await sessionClose(args);
        // Blocked and escalated closes return a result, not a thrown error.
        // The log row still names the session. A thrown refusal is logged in
        // the catch below. A complete close is not an error.
        if (data && (data.state === 'blocked' || data.state === 'escalate')) {
          void recordError({
            emet_code: data.state === 'escalate' ? 'EMET-SESS-007' : 'EMET-SESS-006',
            class_code: ErrorCodes.VALIDATION_ERROR,
            tool: 'emet_session_close',
            session_id: sessionOf(args) || ''
          });
        }
        try {
          const { setting } = await import('./env.js');
          if (data && data.state === 'complete' && setting('SUBKEYS') === '1') {
            const sk = await import('./subkeys.js');
            const { approvalsDeps } = await import('./tools.js');
            const named = sk.sessionIdForClose(args);
            if (named.mismatch) {
              logger?.warn?.('sub-key session not released: session_id and receipts.transcript_session_id name different sessions');
            } else {
              const { actorIsOwner } = await import('./attribution.js');
              const { rawActor } = await import('./persons.js');
              const actor = rawActor() || currentActor();
              const keyDoor = actor && actor.door === 'key';
              const tag = actor && (actor.effectiveTag || actor.subkeyTag || actor.sourceTag);
              await sk.releaseClosedSession(approvalsDeps, named.base, now, {
                handle: args.session_handle,
                subkey: args.subkey,
                owner: actorIsOwner(actor, actor && actor.ownerId),
                opener: keyDoor ? { keyId: (actor && (actor.subkeyId || actor.keyId)) || null, tag: typeof tag === 'string' ? tag.trim() : null } : null
              });
            }
          }
        } catch (e) {
          logger?.warn?.('sub-key session not released on close', { error: e && e.message });
        }
        return await ok(data);
      }
      case 'emet_gaps':              return ok(await findGaps(args));
      case 'emet_page': {
        const { readPage } = await import('./pages.js');
        return ok(await readPage({ area: args.area, as_of: args.as_of ?? null, include_history: args.include_history === true }));
      }
      case 'emet_pages': {
        const { listPages } = await import('./pages.js');
        return ok(await listPages());
      }
      case 'emet_page_lint': {
        const { lintPages } = await import('./pages.js');
        return ok(await lintPages({ area: args.area || null }));
      }
      case 'emet_error_report': {
        const { runErrorReport } = await import('./error-report.js');
        return ok(await runErrorReport(args, dbManager));
      }
      case 'emet_client_approve': {
        const att = await import('./attribution.js');
        const { rawActor, resolveTokenSubject } = await import('./persons.js');
        const { approvalsDeps, sourceRegistry } = await import('./tools.js');
        const ownerId = await resolveTokenSubject(dbManager.db).catch(() => null);
        try {
          if (args && args.decision === 'prepare') {
            const { prepareWriterRequest } = await import('./writer-approval.js');
            const { COLLECTION_PREFIX } = await import('./database.js');
            const fields = { ...(args || {}) };
            if (!fields.claimed_tag && typeof args.tag === 'string') fields.claimed_tag = args.tag;
            return ok(await prepareWriterRequest(dbManager.db, COLLECTION_PREFIX, rawActor(), fields));
          }
          return ok(await att.clientApprove(approvalsDeps, rawActor(), ownerId, args, sourceRegistry()));
        } catch (e) {
          if (e && e.attributionRefusal) {
            if (args && args.decision === 'prepare') throw new ValidationError('tag', e.message, { code: 'EMET-AUTH-043' });
            throw new ValidationError('tag', e.message, { code: 'EMET-TOOL-007' });
          }
          throw e;
        }
      }
      case 'emet_floor': {
        const { attachFloorReceipt } = await import('./reload-after-compaction.js');
        return ok(attachFloorReceipt(await readFloor(args), args && args.load_id));
      }
      case 'recall':                 return ok(await recallMemories(dbManager, args.query, args.layer || null, args.limit || 10, logger, AuditOperation, { history: args.history === true, order: args.order }));
      case 'query_layer':            return ok(await queryLayer(dbManager, args.layer, args.options || {}, logger, AuditOperation));
      case 'emet_status': {
        // One diagnostic (2026-09-27, the owner: one tool with several functions over
        // several overlapping ones). setupStatus + the per-layer counts, and the
        // write-path probe on request.
        const status = await setupStatus();
        if (status.reachable) {
          const layers = await getStatus(dbManager, logger);
          status.layers = layers.layers; status.total_memories = layers.total_memories; status.health = layers.health;
        }
        if (args.probe === true) status.probe = await verifyConnection();
        {
          // Socket PR 4: each GEM's byte cost against the caps the socket enforces.
          // Read-only; a socket failure is reported here and never fails the status.
          try {
            const { seatGems, gemCost } = await import('./socket.js');
            const seat = statusSeatForTests || seatGems;
            // Silent logger, as floor.js does: a status read must not write
            // seating or refusal lines to stderr on every call.
            status.gems = gemCost(await seat({ log: SILENT_GEM_LOG }));
          } catch {
            status.gems = { error: 'GEM socket failed closed', emet_code: 'EMET-GEM-042' };
          }
        }
        {
          const att = await import('./attribution.js');
          const { rawActor } = await import('./persons.js');
          const { callerAttribution } = await import('./setup.js');
          const { setting } = await import('./env.js');
          Object.assign(status, callerAttribution());
          const v = att.approvalsView(att.cachedApprovals(), rawActor() || { transport: 'stdio' }, null);
          if (v) status.client_approvals = v;
          const { claimedTagTraffic } = await import('./claimed-tag.js');
          status.claimed_tag_traffic = claimedTagTraffic();
          const { breakGlassMetric } = await import('./deep-links.js');
          status.break_glass = breakGlassMetric();
          const { rotateMetric } = await import('./rotate.js');
          status.rotate_all = rotateMetric();
          const { writerApprovalMetric } = await import('./writer-approval.js');
          status.writer_approval = writerApprovalMetric();
          const { owlRetirementMetric } = await import('./owl.js');
          status.owl_retirement = owlRetirementMetric();
          const { proofRunMetric } = await import('./proof-run.js');
          status.proof_run = proofRunMetric();
          if (args.session_id !== undefined && args.session_id !== null && args.session_id !== '') {
            if (typeof args.session_id !== 'string') {
              throw new ValidationError('session_id', 'must be a string', { code: 'EMET-SESS-004' });
            }
            const asked = args.session_id.trim();
            if (asked) {
              try {
                const base = sg.baseOf(asked);
                const found = await sg.sessionStatus(base, dbManager);
                status.session = {
                  session_id: base,
                  state: !found.exists ? 'absent' : (found.closed ? 'closed' : 'open')
                };
              } catch {
                status.session = { state: 'unreadable', emet_code: 'EMET-SESS-005' };
              }
            }
          }
          if (setting('SUBKEYS') === '1') {
            const sk = await import('./subkeys.js');
            const { approvalsDeps } = await import('./tools.js');
            const records = await sk.loadSubkeyRecords(approvalsDeps);
            const keys = sk.subkeysView(records, rawActor() || { transport: 'stdio' }, null);
            if (keys) status.subkeys = keys;
          }
        }
        {
          const { serverNow, serverTime } = await import('./server-time.js');
          status.server_time = serverTime(serverNow());
        }
        return ok(status);
      }
      case 'save_to_layer':          return ok(await saveMemory(dbManager, args.content, args.layer, args.metadata || {}, logger, AuditOperation, { session_id: args.session_id, now: gateNow, supersedes: args.supersedes }));
      case 'revise_memory':          return ok(await reviseMemory(dbManager, args.layer, args.target_id, args.content, args.metadata || {}, logger, { now: gateNow }));
      case 'query_transcripts':      return ok(await queryTranscripts(args.timestamp_start, args.timestamp_end, args.session_id || null, args.limit || 50, logger));
      case 'revise_transcript':      return ok(await reviseTranscript(args.session_id, args.exchanges, args.reason, args.session_start || null, args.session_end || null, requireRegisteredSource(sourceOf(args), name, true), logger));
      case 'save_transcript':        return ok(await saveTranscript(args.session_id, args.session_start, args.session_end || null, args.exchanges || null, requireRegisteredSource(sourceOf(args), name), logger));
      case 'emet_session_open':      return ok(await sessionOpen(args, logger, dbManager, now));
      case 'emet_transcript_append': return ok(await transcriptAppend({ ...args, channel: requireRegisteredSource(sourceOf(args), name) }, logger));
      case 'read_doc':               return ok(await readDoc(args.doc_id, logger, { offset: args.offset ?? 0, limit: args.limit ?? READ_DOC_PAGE_DEFAULT, expected_version: args.expected_version, expected_sha256: args.expected_sha256 }));
      case 'read_doc_history':       return ok(await readDocHistory(args.doc_id, args.version ?? null, logger, { offset: args.offset, limit: args.limit ?? READ_DOC_PAGE_DEFAULT, after_version: args.after_version, expected_sha256: args.expected_sha256 }));
      case 'write_doc':              return ok(await writeDoc(args.doc_id, args.content, sourceOf(args), null, logger, { supersedes: args.supersedes ?? null, reason: args.reason || null, session_id: args.session_id || null, now: gateNow, ...condenseToolFields(args) }));
      case 'write_doc_begin':        return ok(await beginStagedDoc({ doc_id: args.doc_id, source: sourceOf(args), session_id: args.session_id || null, supersedes: args.supersedes ?? null, reason: args.reason || null }, logger, gateNow));
      case 'write_doc_append':       return ok(await appendStagedChunk({ stage_id: args.stage_id, part: args.part, chunk: args.chunk, source: sourceOf(args), session_id: args.session_id || null }, logger, now));
      case 'write_doc_commit':       return ok(await commitStagedDoc({ stage_id: args.stage_id, doc_id: args.doc_id, sha256: args.sha256, part_count: args.part_count, source: sourceOf(args), session_id: args.session_id || null, supersedes: args.supersedes ?? null, reason: args.reason || null, ...condenseToolFields(args) }, logger, gateNow));
      case 'write_doc_abort':        return ok(await abortStagedDoc({ stage_id: args.stage_id, source: sourceOf(args), session_id: args.session_id || null }, logger, now));
      case 'list_docs':              return ok(await listDocs(args.prefix || null, logger, args.include_retired === true));
      case 'retire_doc':             return ok(await retireDoc(args.doc_id, args.reason || null, sourceOf(args), logger, { session_id: args.session_id || null, now: gateNow }));
      case 'rename_doc':             return ok(await renameDoc(args.old_id, args.new_id, sourceOf(args), logger, args.reason || null, { session_id: args.session_id || null, now: gateNow }));
      case 'restore_doc':            return ok(await restoreDoc(args.doc_id, args.version, sourceOf(args), logger, args.reason || null, { session_id: args.session_id || null, now: gateNow }));
      case 'validate_doc':           return ok(await validateDoc({ doc_id: args.doc_id || null, content: args.content || null, template_id: args.template_id || null }, logger));
      case 'accept_nonconformance':  return ok(await acceptNonconformance(args.doc_id, args.reason, sourceOf(args), logger, { session_id: args.session_id || null, now: gateNow }));
      case 'patch_doc':              return ok(await patchDoc(args.doc_id, args.old_str, args.new_str, sourceOf(args), args.expected_version ?? null, logger, { reason: args.reason || null, origin: args.origin || null, edits: args.edits || null, session_id: args.session_id || null, now: gateNow, ...condenseToolFields(args) }));
      case 'corpus_recall':          return ok(await corpusRecall(args.query, args.corpus || null, args.limit || 5, logger));
      case 'semantic_recall':        return ok(await semanticRecall(args.query, args.layer || null, args.limit || 10, logger, { history: args.history === true }, dbManager));
      case 'emet_invite_create':     return ok(await inviteCreate(dbManager, args, logger));
      case 'emet_member_access_create': return ok(await memberAccessCreate(dbManager, args, logger));
      default: {
        // The four sub-key tools are not case labels. A case label would put
        // them in the dispatch table while EMET_SUBKEYS is off, and the host
        // list would no longer match that table. They dispatch from here only
        // while the flag is on; off, the name is an unknown tool.
        const { setting } = await import('./env.js');
        if (setting('SUBKEYS') === '1') {
          const sk = await import('./subkeys.js');
          if (sk.SUBKEY_TOOLS.includes(name)) {
            const { rawActor, resolveTokenSubject } = await import('./persons.js');
            const { approvalsDeps, sourceRegistry } = await import('./tools.js');
            const ownerId = dbManager && dbManager.db ? await resolveTokenSubject(dbManager.db).catch(() => null) : null;
            try {
              const { revokeTokensForKey } = await import('./oauth-provider.js');
              const prefix = process.env.EMET_COLLECTION_PREFIX || 'emet_';
              return ok(await sk.dispatchSubkey(name, {
                ...approvalsDeps,
                endConsents: (keyId) => revokeTokensForKey(dbManager && dbManager.db, prefix, keyId)
              }, rawActor(), ownerId, args, sourceRegistry(), now));
            } catch (e) {
              if (e && e.attributionRefusal) throw new ValidationError('subkey', e.message, { code: 'EMET-AUTH-028' });
              throw e;
            }
          }
        }
        const { serveRune } = await import('./rune-dispatch.js');
        const ran = await serveRune(name, args, { logger, AuditOperation, dbManager });
        if (ran) {
          // serveRune builds its own success envelope. Stamp the reminder on
          // that payload when the call names a due session. A failed read does
          // not fail the serve and does not claim the save is current.
          if (!ran.isError && ran.content && ran.content[0] && typeof ran.content[0].text === 'string') {
            try {
              const body = JSON.parse(ran.content[0].text);
              if (body && body.success === true && body.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
                if (await attachCheckpoint(body.data)) ran.content[0].text = JSON.stringify(body);
              }
            } catch { /* the reminder never fails the serve */ }
          }
          return ran;
        }
        throw new EmetError(`Unknown tool: ${name}`, ErrorCodes.UNKNOWN_TOOL, StatusCodes.BAD_REQUEST, { code: 'EMET-TOOL-008' });
      }
    }
  } catch (error) {
    if (grace && grace.grace) { // the claimed closing exchange was not written: give the window back
      try { const sg = await import('./session-graph.js'); await sg.markCloseGrace(grace.base, dbManager, { release: true }); }
      catch (e) { logger?.warn?.('closing exchange: claim not released', { error: e && e.message }); }
    }
    return handleError(error, name, logger, name === 'emet_session_close' ? { session_id: sessionOf(args || {}) } : null);
  }
}

export default { dispatchTool };
