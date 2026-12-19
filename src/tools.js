/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Derived from CASCADE Memory System
 * Copyright (c) 2025-2026 CIPS Corp (C.I.P.S. LLC)
 * Licensed under the MIT License - see LICENSE
 *
 * https://github.com/For-Sunny/cascade-memory-enterprise
 *
 * Tools Module - MCP tool definitions and handlers
 */

import { connectMongo } from './mongo-connect.js';
import { newCorrelationId, EMET_INT_001, EMET_CODE_RE, lookupEmetCode } from './error-codes.js';
import { attachChooserLink } from './deep-links.js';
import { recordError } from './error-log.js';
import { resolveModulePath } from './module-path.js';
import { replacedByOf, registeredSourceTags } from './setup.js';
import { guardUnregisteredSourceSave } from './source-registration.js';
import { currentActor, rawActor, writerStamp, boundSourceTag, declaredAttribution, LOCAL_SUBJECT } from './persons.js';
import { AuditOperation } from './logger.js';
import {
  condenseActor, condenseGate, crossSessionPeak, assertRetainedPrior, condenseEpisodePayload, condenseRecordOf
} from './condense-approval.js';
import { guardClaimedTag } from './claimed-tag.js';
import {
  tagHandoffMode, guardTagHandoff, isTagHandoffDoc, boardWritePlan, hubTag, credentialForWrite, authorizeHandoffWrite, attachHandoffView, requireHubTag
} from './per-tag-handoff.js';
import { continuityCurrencyEnabled, loadContinuityCurrency, continuityCurrencyUnreadable } from './continuity-currency.js';
import { approvedTags, APPROVALS_DOC } from './attribution.js';
import { refuseBoundHostDoor, boundHostActor, boundHostCredentialOverrides, boundHostClaimOnSharedLogin, isBoundHostTag, isLegacyBoundHostSpelling, CLAIM_TAG } from './bound-door.js';
import { sealAttestation, frozenAttestation } from './rune-dispatch.js';
import { serverNow, serverTime } from './server-time.js';

function clockStamp(date = new Date()) {
  const stamped = serverTime(serverNow(date));
  return {
    server_time: stamped,
    server_written_local: stamped ? stamped.local : null
  };
}

/** Approvals record io for attribution.js (server-kept doc, written as emet-server). */
export const approvalsDeps = {
  readDoc: (id) => readDoc(id),
  // Compare-and-set on the stored version (Tester 3). mutateApprovals serializes
  // writers in this process; this check catches a writer elsewhere.
  writeDoc: async (id, content, expectedVersion) => {
    // Atomic across processes: writeDoc filters the update on { doc_id, version: expected }.
    return writeDoc(id, content, 'emet-server', null, null, { serverProvision: true, approvalsRecord: true, expectedVersion: expectedVersion ?? null });
  }
};
import {
  ValidationError,
  VALID_LAYERS,
  CONTENT_LIMITS,
  NUMERIC_LIMITS,
  validateLayer,
  validateContent,
  validateMetadata,
  relocatedFields,
  isPlainObject,
  validateLimit,
  validateQueryOptions,
  RECOGNISED_FILTER_KEYS,
  MARKER_FIELDS
} from './validation.js';
// The layer charter is the vocabulary home (2026-09-07): which layers may be
// revised, the importance band, and whether a provenance pointer is required
// are all read from it, not from constants here.
import { policyFor, bandFor, resolveImportance, FALLBACK_LAYER } from './layers.js';
import {
  supersedeCheckMode, supersedeCheckReport, parseSupersedeIds, supersededIdOf, subjectOf, claimOf,
  conflictCandidates, supersedeWarning, supersedeMismatch, markedParentContent
} from './supersede-save.js';
// The full routing decision (confidence, signals, emotional intensity) is kept
// on every write so the receipt can say how the entry was placed (B1/B2).
import { ContentAnalyzer } from './content_analyzer.js';
const ROUTER = new ContentAnalyzer();
// Template validation (STANDARD 9). Runs inside writeDoc() on every document
// write, with no argument that can switch it off (9a L2). It marks; it never
// rejects, alters, or blocks a write.
import {
  validateDocument, templateFor, isGovernedByShippedCopy, isDropDoc, buildAcceptance,
  loadShipped, parseTemplate, checkRecord, VERDICT as CONFORMANCE_VERDICT
} from './conformance.js';
// Shipped guides (2026-09-28): read on demand; the release copy governs.
import { readShippedGuide } from './guides.js';

import {
  EmetError,
  DatabaseError,
  ErrorCodes,
  StatusCodes,
  MEMORY_LAYERS,
  MONGODB_DB,
  COLLECTION_PREFIX,
  determineLayer,
  containsRegex,
  sortFor,
  buildRankPipeline,
  buildMemoryFilter,
  sanitizeErrorMessage,
  sanitizeDetails
} from './database.js';

// MongoDB for Tier 2 transcript storage
import { setting } from './env.js';
// The session graph's governed-tool list (2026-09-29): one list, used for the schemas below.
import { GRAPH_WRITE_TOOLS, isBotTag, mainRecordIds, botRecordDir } from './session-graph.js';
// Startup page completion (2026-10-03): which startup pages a host never fetched, read at session open.
import { pageCompletion, noteOpenMissing, cachedLoad } from './startup-pages.js';
// Secret redaction (2026-09-07). Every write path below passes its content
// through this before the digest is computed, so the stored sha256 is the
// digest of what was stored. The result of each write reports `redacted` -
// the count of masked spans - because a control that acts silently is a
// summary, and the record must show that something was removed.
import { redactWithReport, redactDeep } from './redact.js';
import { EMET_VERSION } from './version.js';

// MongoDB connection URI. Set MONGODB_URI in the environment (for example in .mcp.json).
const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
  console.error("[EMET] WARNING: MONGODB_URI not set. MongoDB tools will fail");
}

// ============================================
// RATE LIMITING
// ============================================

/**
 * Rate Limiter Configuration
 */
export const RATE_LIMIT_CONFIG = {
  GLOBAL_WINDOW_MS: 60000,
  GLOBAL_MAX_REQUESTS: 300,
  TOOL_WINDOW_MS: 60000,
  TOOL_MAX_REQUESTS: {
    recall: 120,
    semantic_recall: 120,
    query_layer: 100,
    emet_status: 30,
    save_to_layer: 60
  },
  DEFAULT_TOOL_MAX: 60,
  CLEANUP_INTERVAL_MS: 300000
};

/**
 * Rate Limit Error class
 */
export class RateLimitError extends Error {
  constructor(message, retryAfterMs = 60000) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
    this.statusCode = 429;
    this.emetCode = 'EMET-RATE-001';
  }
}

/**
 * In-Memory Rate Limiter
 */
export class RateLimiter {
  constructor(logger = null) {
    this.buckets = new Map();
    this.logger = logger;

    this.cleanupInterval = setInterval(() => this.cleanup(), RATE_LIMIT_CONFIG.CLEANUP_INTERVAL_MS);

    if (this.cleanupInterval.unref) {
      this.cleanupInterval.unref();
    }

    this.log('debug', 'Rate limiter initialized', {
      globalLimit: RATE_LIMIT_CONFIG.GLOBAL_MAX_REQUESTS,
      cleanupIntervalMs: RATE_LIMIT_CONFIG.CLEANUP_INTERVAL_MS
    });
  }

  log(level, message, context = {}) {
    if (this.logger) {
      this.logger[level](message, context);
    }
  }

  _bucket(key) {
    const k = key || 'stdio';
    let bucket = this.buckets.get(k);
    if (!bucket) {
      bucket = { global: [], tools: new Map() };
      this.buckets.set(k, bucket);
    }
    return bucket;
  }

  checkLimit(toolName, bucketKey = 'stdio') {
    const now = Date.now();
    this.pruneExpired(now);
    const bucket = this._bucket(bucketKey);

    const globalWindowStart = now - RATE_LIMIT_CONFIG.GLOBAL_WINDOW_MS;
    const globalCount = bucket.global.filter(ts => ts > globalWindowStart).length;

    if (globalCount >= RATE_LIMIT_CONFIG.GLOBAL_MAX_REQUESTS) {
      const oldestInWindow = Math.min(...bucket.global.filter(ts => ts > globalWindowStart));
      const retryAfterMs = (oldestInWindow + RATE_LIMIT_CONFIG.GLOBAL_WINDOW_MS) - now;

      return {
        allowed: false,
        reason: `Global rate limit exceeded: ${globalCount}/${RATE_LIMIT_CONFIG.GLOBAL_MAX_REQUESTS} requests per minute`,
        retryAfterMs: Math.max(retryAfterMs, 1000)
      };
    }

    const toolWindowStart = now - RATE_LIMIT_CONFIG.TOOL_WINDOW_MS;
    const toolTimestamps = bucket.tools.get(toolName) || [];
    const toolCount = toolTimestamps.filter(ts => ts > toolWindowStart).length;
    const toolMax = RATE_LIMIT_CONFIG.TOOL_MAX_REQUESTS[toolName] || RATE_LIMIT_CONFIG.DEFAULT_TOOL_MAX;

    if (toolCount >= toolMax) {
      const oldestToolInWindow = Math.min(...toolTimestamps.filter(ts => ts > toolWindowStart));
      const retryAfterMs = (oldestToolInWindow + RATE_LIMIT_CONFIG.TOOL_WINDOW_MS) - now;

      return {
        allowed: false,
        reason: `Tool '${toolName}' rate limit exceeded: ${toolCount}/${toolMax} requests per minute`,
        retryAfterMs: Math.max(retryAfterMs, 1000)
      };
    }

    return { allowed: true };
  }

  /** Forget tool-call counters in this process. Does not revoke a grant. */
  clearToolLockout() {
    const n = this.buckets.size;
    this.buckets.clear();
    return n;
  }

  recordRequest(toolName, bucketKey = 'stdio') {
    const now = Date.now();
    const bucket = this._bucket(bucketKey);
    bucket.global.push(now);

    if (!bucket.tools.has(toolName)) {
      bucket.tools.set(toolName, []);
    }
    bucket.tools.get(toolName).push(now);
  }

  pruneExpired(now = Date.now()) {
    const globalCutoff = now - RATE_LIMIT_CONFIG.GLOBAL_WINDOW_MS;
    const toolCutoff = now - RATE_LIMIT_CONFIG.TOOL_WINDOW_MS;

    for (const [key, bucket] of this.buckets) {
      bucket.global = bucket.global.filter(ts => ts > globalCutoff);
      for (const [toolName, timestamps] of bucket.tools.entries()) {
        const pruned = timestamps.filter(ts => ts > toolCutoff);
        if (pruned.length === 0) bucket.tools.delete(toolName);
        else bucket.tools.set(toolName, pruned);
      }
      if (bucket.global.length === 0 && bucket.tools.size === 0) this.buckets.delete(key);
    }
  }

  cleanup() {
    const count = (map) => {
      let n = 0;
      for (const bucket of map.values()) {
        n += bucket.global.length + Array.from(bucket.tools.values()).reduce((sum, arr) => sum + arr.length, 0);
      }
      return n;
    };
    const before = count(this.buckets);
    this.pruneExpired();
    const after = count(this.buckets);

    if (before !== after) {
      this.log('debug', 'Rate limiter cleanup completed', {
        entriesBefore: before,
        entriesAfter: after,
        entriesRemoved: before - after
      });
    }
  }

  getStatus(bucketKey = 'stdio') {
    const now = Date.now();
    const globalWindowStart = now - RATE_LIMIT_CONFIG.GLOBAL_WINDOW_MS;
    const bucket = this.buckets.get(bucketKey || 'stdio') || { global: [], tools: new Map() };

    const status = {
      bucket: bucketKey || 'stdio',
      global: {
        current: bucket.global.filter(ts => ts > globalWindowStart).length,
        limit: RATE_LIMIT_CONFIG.GLOBAL_MAX_REQUESTS,
        windowMs: RATE_LIMIT_CONFIG.GLOBAL_WINDOW_MS
      },
      tools: {}
    };

    const toolWindowStart = now - RATE_LIMIT_CONFIG.TOOL_WINDOW_MS;
    for (const [toolName, timestamps] of bucket.tools.entries()) {
      const count = timestamps.filter(ts => ts > toolWindowStart).length;
      const limit = RATE_LIMIT_CONFIG.TOOL_MAX_REQUESTS[toolName] || RATE_LIMIT_CONFIG.DEFAULT_TOOL_MAX;
      status.tools[toolName] = { current: count, limit };
    }

    return status;
  }

  stop() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }
}

/** Stdio shares one bucket per process. HTTP is per person and client id. */
export function rateBucket(actor) {
  if (!actor || actor.transport !== 'http') return 'stdio';
  return `${actor.personId || 'anonymous'}|${actor.clientId || 'anonymous'}`;
}

// ============================================
// ERROR HANDLING
// ============================================

/**
 * Wrap ValidationError to match EmetError interface
 */
function wrapValidationError(error) {
  return {
    success: false,
    error: {
      code: ErrorCodes.VALIDATION_ERROR,
      message: sanitizeErrorMessage(error.message),
      statusCode: StatusCodes.BAD_REQUEST,
      timestamp: Date.now(),
      field: error.field || 'unknown',
      validationMessage: sanitizeErrorMessage(error.validationMessage || error.message)
    }
  };
}

/**
 * Central error handler for all tool operations
 */
export function handleError(error, toolName, logger = null, logFields = null) {
  let errorResponse;

  if (error instanceof EmetError) {
    errorResponse = error.toSafeJSON();
  } else if (error instanceof ValidationError) {
    errorResponse = wrapValidationError(error);
  } else if (error instanceof RateLimitError) {
    errorResponse = {
      success: false,
      error: {
        code: ErrorCodes.RATE_LIMIT_EXCEEDED,
        message: sanitizeErrorMessage(error.message),
        statusCode: StatusCodes.RATE_LIMITED,
        timestamp: Date.now(),
        retryAfterMs: error.retryAfterMs,
        retryAfterSeconds: Math.ceil(error.retryAfterMs / 1000)
      }
    };
  } else if (error && error.code && error.code.startsWith('SQLITE')) {
    errorResponse = {
      success: false,
      error: {
        code: ErrorCodes.DATABASE_ERROR,
        message: 'Database operation failed',
        statusCode: StatusCodes.INTERNAL_ERROR,
        timestamp: Date.now(),
        details: {
          sqliteCode: error.code
        }
      }
    };
  } else {
    errorResponse = {
      success: false,
      error: {
        code: ErrorCodes.INTERNAL_ERROR,
        message: sanitizeErrorMessage(error?.message || 'Unknown error'),
        statusCode: StatusCodes.INTERNAL_ERROR,
        timestamp: Date.now()
      }
    };
  }

  errorResponse.error.tool = toolName;
  const stamped = error && typeof error.emetCode === 'string' && EMET_CODE_RE.test(error.emetCode) && lookupEmetCode(error.emetCode)
    ? error.emetCode
    : EMET_INT_001;
  const correlationId = newCorrelationId();
  errorResponse.error.emet_code = stamped;
  errorResponse.error.correlation_id = correlationId;
  attachChooserLink(errorResponse, error, correlationId);
  if (error && error.chooser) delete error.chooser;
  void recordError({
    emet_code: stamped,
    class_code: errorResponse.error.code,
    tool: toolName,
    correlation_id: correlationId,
    ...(toolName === 'emet_session_close' ? { session_id: logFields && logFields.session_id } : {})
  });

  // Read at call time. Never attach a stack on the HTTP server.
  if (process.env.DEBUG === 'true' && error?.stack && currentActor().transport !== 'http') {
    errorResponse.error._debug = {
      originalMessage: error.message,
      stack: error.stack.split('\n').slice(0, 5).join('\n')
    };
  }

  if (logger) {
    logger.error('Tool error occurred', {
      tool: toolName,
      errorName: error?.name || 'Error',
      errorCode: error?.code || 'UNKNOWN',
      error
    });
  }

  return {
    content: [{
      type: "text",
      text: JSON.stringify(errorResponse)
    }],
    isError: true
  };
}

/**
 * Create success response with consistent format
 */
export function createSuccessResponse(data, toolName) {
  // A LIST payload can carry an advisory the caller needs to SEE - an ignored
  // filter key, say - and an array has nowhere to put one: JSON.stringify drops
  // non-index properties, and wrapping the array in an object would break every
  // caller that reads `data` as a list. So a tool attaches advisories with
  // attachWarnings() and they are hoisted here, beside `data`.
  //
  // Restricted to arrays deliberately. Object payloads such as the write
  // receipt already carry their own `warnings` field INSIDE `data`; hoisting
  // that one would duplicate it and change a shape callers already read.
  const warnings = Array.isArray(data) && Array.isArray(data.warnings) && data.warnings.length > 0
    ? data.warnings
    : null;

  return {
    content: [{
      type: "text",
      text: JSON.stringify({
        success: true,
        tool: toolName,
        timestamp: Date.now(),
        ...(warnings ? { warnings } : {}),
        data
      })
      // Compact on purpose (code audit 2026-09-27, 2.6): the two-space indent was
      // ~12% of every response - 9,400 characters of the initialize payload -
      // and hosts parse JSON; nobody reads the whitespace.
    }]
  };
}

/**
 * Attach caller-facing advisories to an array payload without changing what the
 * array itself serialises to. Non-enumerable, so JSON.stringify(list) is
 * unaffected and any code iterating the list sees exactly what it saw before;
 * createSuccessResponse is what lifts them into the response envelope.
 * No-op unless both arguments are arrays and there is something to say.
 */
export function attachWarnings(list, warnings) {
  if (!Array.isArray(list) || !Array.isArray(warnings) || warnings.length === 0) {
    return list;
  }
  Object.defineProperty(list, 'warnings', {
    value: warnings,
    enumerable: false,
    configurable: true
  });
  return list;
}

// ============================================
// MEMORY OPERATIONS
// ============================================

/**
 * Save a memory record.
 */
export async function saveMemory(dbManager, content, layer = null, metadata = {}, logger = null, auditOperation = null, options = {}) {
  const startTime = Date.now();
  const requestId = logger?._generateRequestId?.() || `req-${Date.now()}`;

  try {
    // Redact BEFORE validation and BEFORE the digest: what is stored, hashed
    // and read back is the scrubbed text. The count travels to the result.
    const redaction = redactWithReport(content);
    const validatedContent = validateContent(redaction.text);
    const validatedLayer = layer ? validateLayer(layer) : null;

    // The tier-1 -> tier-2 pointer is pulled out BEFORE metadata validation and
    // stored as top-level columns, not inside metadata. When this was written
    // metadata was a JSON string the store could not filter into; it is a
    // subdocument now (EMET ref 6), but the pointer stays top-level because it is
    // indexed there and the reverse lookup depends on that index.
    const { derived_from: rawProvenance, ...restMetadata } = metadata || {};
    let provenance = validateProvenance(rawProvenance);
    const metaRedaction = redactDeep(restMetadata);
    redaction.hits += metaRedaction.hits;
    const incoming = { ...(metaRedaction.value || {}) };
    // The accountability markers are the door's verdict, not the caller's
    // claim: whatever the caller sent under these names is dropped and the
    // door writes what it actually found.
    for (const marker of MARKER_FIELDS) delete incoming[marker];
    // A null importance / emotional_intensity is "not supplied", not a value.
    // Left in place, the validator would turn a null importance into its own
    // fixed 0.7 and the charter band below would never be consulted.
    if (incoming.importance === null || incoming.importance === undefined) delete incoming.importance;
    if (incoming.emotional_intensity === null || incoming.emotional_intensity === undefined) delete incoming.emotional_intensity;
    // Bucket words are resolved after the layer is known. Pull them off so
    // validateMetadata does not reject a string on the numeric field.
    const rawImportance = incoming.importance;
    const rawBucket = incoming.importance_bucket;
    const rawDegree = incoming.importance_degree;
    delete incoming.importance;
    delete incoming.importance_bucket;
    delete incoming.importance_degree;
    // E3: absent (undefined) is the only condition that earns the marker. An
    // explicit null is the caller saying "unknown", which is an answer.
    const assertionOriginAbsent = incoming.assertion_origin === undefined;
    const validatedMetadata = validateMetadata(incoming);
    // A6: what the whitelist moved under metadata.custom is reported in the
    // receipt, so a field that landed somewhere other than where the caller put
    // it is visible at write time instead of discovered at read time.
    const relocatedToCustom = relocatedFields(validatedMetadata);
    const warnings = [];

    // B1: the full routing decision is computed on every write, whether or not
    // the caller named a layer, so the receipt can say how the entry was placed.
    // B5 (decided 2026-09-07): an unlabelled write is NOT placed by either
    // router. Both were measured against the record (keyword 41.4%, analyzer
    // 36.1%) and neither is fit to put material in a durable layer by guess.
    // It lands in the charter's fallback layer, flagged routing.method
    // 'fallback', and both routers' opinions are recorded beside it so the
    // decision is reviewable. Naming a layer is the norm; the receipt says so.
    const decision = ROUTER.analyze(validatedContent, {});
    const keywordLayer = determineLayer(validatedContent, validatedMetadata);
    const targetLayer = validatedLayer || FALLBACK_LAYER;
    // Lesson fields are refused at the door when the reader would never count
    // them (2026-09-29, procedural ref 397): a malformed key, a key off the meta
    // layer, or a disposition that settles nothing. Checked on the caller's
    // metadata as sent, before anything is written.
    {
      const { checkLessonFields } = await import('./lessons-to-checks.js');
      const lessonProblem = checkLessonFields(targetLayer, incoming);
      if (lessonProblem) throw new ValidationError('metadata.lesson', `${lessonProblem} Nothing was written.`, { code: 'EMET-MEM-005' });
    }
    if (!validatedLayer) {
      warnings.push(
        `no layer given: landed in ${FALLBACK_LAYER} (fallback). Name the layer - ` +
        `the routers are recorded in routing but do not place entries.`
      );
    }

    // A3: the source tag is decided HERE and nowhere else.
    // Stdio: the caller's tag wins; the configured default is used and marked;
    // nothing at all is marked too.
    // HTTP: the tag bound at approval wins. A token issued before tags were
    // stored (no bound tag) may use the caller's tag only when that tag is an
    // exact member of EMET_SOURCE_TAGS. The shared default is not applied there.
    const sourceDecision = resolvedSourceTag(validatedMetadata.source);
    if (sourceDecision.from === 'bound-door') refuseBoundHostDoor(boundHostActor());
    if (sourceDecision.from === 'caller') {
      const defaultTag = setting('SOURCE_TAG');
      if (sourceDecision.tag) {
        validatedMetadata.source = sourceDecision.tag;
      } else if (typeof defaultTag === 'string' && defaultTag.trim() !== '') {
        validatedMetadata.source = defaultTag;
        validatedMetadata.source_defaulted = true;
      } else {
        validatedMetadata.source = null;
        validatedMetadata.source_missing = true;
      }
    } else {
      validatedMetadata.source = sourceDecision.tag;
      if (sourceDecision.from === 'declared' || sourceDecision.from === 'auto' || sourceDecision.from === 'subkey' || sourceDecision.from === 'credential') {
        validatedMetadata.source_basis = sourceDecision.from;
        if (sourceDecision.login) validatedMetadata.source_login = sourceDecision.login;
        if (sourceDecision.from === 'subkey' && sourceDecision.key_id) validatedMetadata.key_id = sourceDecision.key_id;
      }
      delete validatedMetadata.source_defaulted;
      if (sourceDecision.tag) delete validatedMetadata.source_missing;
      else validatedMetadata.source_missing = true;
    }
    // Same membership as emet_transcript_append (registeredSourceTags). A
    // missing tag stays source_missing. An unregistered tag is kept and warned
    // until the cutoff, then refused here, before anything is written.
    const sourceGate = guardUnregisteredSourceSave({
      tag: validatedMetadata.source,
      tool: 'save_to_layer',
      now: options && options.now
    });
    if (sourceGate.unregistered) validatedMetadata.source_unregistered = true;
    if (sourceGate.warning) warnings.push(sourceGate.warning);
    // Person comes from the login, never from the caller's claim. Stdio is
    // one fixed local subject. A caller client_id never survives in custom.
    {
      const stamp = writerStamp();
      const claimed = guardClaimedTag({
        transport: currentActor().transport,
        grant_id: stamp.grant_id,
        sourceFrom: sourceDecision.from,
        caller: sourceDecision.tag,
        tool: 'save_to_layer'
      });
      if (claimed.warning) warnings.push(claimed.warning);
      validatedMetadata.person_id = stamp.person_id;
      delete validatedMetadata.client_id;
      delete validatedMetadata.grant_id;
      delete validatedMetadata.door;
      if (validatedMetadata.custom && typeof validatedMetadata.custom === 'object') {
        delete validatedMetadata.custom.client_id;
        delete validatedMetadata.custom.person_id;
        delete validatedMetadata.custom.grant_id;
        delete validatedMetadata.custom.door;
        if (Object.keys(validatedMetadata.custom).length === 0) delete validatedMetadata.custom;
      }
      validatedMetadata.client_id = stamp.client_id;
      validatedMetadata.grant_id = stamp.grant_id;
      validatedMetadata.door = stamp.door;
      if (claimed.claimed) validatedMetadata.claimed_tag = true;
    }
    await sealAttestation(validatedMetadata, {
      session_id: options && options.session_id,
      inherited: options && options.inheritedAttestation === true,
      db: dbManager && dbManager.db,
      dbManager
    });

    // A4: importance is a named bucket. The float is the bucket midpoint
    // unless the caller named a degree (low/mid/high) or still sent a number.
    const band = bandFor(targetLayer);
    const resolved = resolveImportance(targetLayer, rawImportance, {
      importance_bucket: rawBucket,
      importance_degree: rawDegree
    });
    validatedMetadata.importance = resolved.importance;
    if (resolved.bucket) validatedMetadata.importance_bucket = resolved.bucket;
    if (resolved.degree) validatedMetadata.importance_degree = resolved.degree;
    if (resolved.defaulted) validatedMetadata.importance_defaulted = true;
    if (resolved.importance < band.min || resolved.importance > band.max) {
      warnings.push(`importance ${resolved.importance} is outside the ${targetLayer} band ${band.min}–${band.max}`);
    }

    // A5: the charter says whether this layer wants a provenance pointer.
    // 2026-09-29 (procedural ref 398): the pointer is STAMPED when the caller names
    // its transcript session, and a layer whose charter REQUIRES provenance
    // (semantic, procedural) REFUSES a write that has no source at all. The
    // transport is stateless, so the server never guesses which host's session
    // a write belongs to - the caller names it (save_to_layer `session_id`),
    // and the server reads that session's own counter. The stamped exchange is
    // the one in progress: the highest stored index plus one, which the append
    // after the reply stores. Until it lands the pointer is pending, and
    // emet_gaps reports one that never does.
    let provenanceStamped = false;
    if (!provenance && options && options.session_id !== undefined && options.session_id !== null) {
      const sid = typeof options.session_id === 'string' ? options.session_id.trim() : '';
      if (!sid || sid.length > 200) throw new ValidationError('session_id', 'must be the non-empty transcript session id from emet_session_open. Nothing was written.', { code: 'EMET-MEM-006' });
      if (typeof dbManager.transcriptPosition !== 'function') throw new ValidationError('session_id', 'this store cannot read transcript positions, so the pointer cannot be stamped - pass derived_from instead. Nothing was written.', { code: 'EMET-MEM-007' });
      const pos = await dbManager.transcriptPosition(sid);
      const ex = pos.highest + 1;
      provenance = validateProvenance({ session_id: pos.base, exchange_start: ex, exchange_end: ex });
      provenanceStamped = true;
    }
    const provenancePolicy = policyFor(targetLayer).provenance;
    if (!provenance && provenancePolicy === 'required') {
      throw new ValidationError('derived_from',
        `${targetLayer} entries must carry their source. Pass session_id (your transcript session from ` +
        `emet_session_open - the server stamps the exchange), or derived_from {session_id, exchange_start, ` +
        `exchange_end}, or derived_from {entries: [ids]} for an entry consolidated from other entries. Nothing was written.`, { code: 'EMET-MEM-008' });
    }
    if (!provenance && provenancePolicy === 'encouraged') {
      validatedMetadata.provenance_missing = true;
    }

    // E3: the door never infers the origin; it only records that none was given.
    if (assertionOriginAbsent) {
      validatedMetadata.assertion_origin = null;
      validatedMetadata.assertion_origin_missing = true;
    }
    {
      const { CONTENT_ORIGINS } = await import('./validation.js');
      const given = validatedMetadata.content_origin;
      if (typeof given === 'string' && CONTENT_ORIGINS.includes(given)) {
        validatedMetadata.content_origin = given;
      } else if (validatedMetadata.assertion_origin === 'imported') {
        validatedMetadata.content_origin = 'external';
      } else if (validatedMetadata.assertion_origin === 'assistant') {
        validatedMetadata.content_origin = 'assistant';
      } else if (validatedMetadata.assertion_origin === 'user' || validatedMetadata.assertion_origin === 'consolidated') {
        validatedMetadata.content_origin = 'self';
      } else {
        validatedMetadata.content_origin = null;
      }
    }

    // E4: the redaction count lives in the stored metadata as well as the
    // receipt, so "which host keeps pasting secrets" is a query, not a memory.
    if (redaction.hits > 0) validatedMetadata.redacted_spans = redaction.hits;

    // B2: emotional intensity - caller, then analyzer, then the fixed baseline.
    let emotionalIntensity;
    let emotionalIntensitySource;
    if (validatedMetadata.emotional_intensity !== undefined) {
      emotionalIntensity = validatedMetadata.emotional_intensity;
      emotionalIntensitySource = 'caller';
    } else if (Number.isFinite(decision.emotional_intensity)) {
      emotionalIntensity = decision.emotional_intensity;
      emotionalIntensitySource = 'analyzer';
    } else {
      emotionalIntensity = 0.5;
      emotionalIntensitySource = 'default';
    }

    // B1: the routing record. A caller-supplied routing object is kept as-is.
    if (!isPlainObject(validatedMetadata.routing)) {
      validatedMetadata.routing = validatedLayer
        ? {
            method: 'explicit',
            layer: targetLayer,
            analyzer_layer: decision.layer,
            confidence: decision.confidence,
            emotional_intensity_source: emotionalIntensitySource
          }
        : {
            method: 'fallback',
            layer: targetLayer,
            keyword_layer: keywordLayer,
            analyzer_layer: decision.layer,
            confidence: decision.confidence,
            signals: Object.keys(decision.signals || {}).slice(0, 8),
            technical_density: decision.technical_density,
            emotional_intensity_source: emotionalIntensitySource
          };
    }

    logger?.debug('Saving memory', {
      requestId,
      layer: targetLayer,
      contentLength: validatedContent.length,
      hasMetadata: Object.keys(validatedMetadata).length > 0
    });

    await dbManager.getConnection(targetLayer);

    const timestamp = Date.now() / 1000;
    // Decided above (A4): the caller's value or the charter midpoint, marked.
    const importance = validatedMetadata.importance;

    const columns = provenanceColumns(provenance);
    // board 140: a save may name the current rows it replaces. Checked before the
    // digest, so the new row records supersedes, and before the insert, so a
    // missing or already-superseded id writes nothing. revise_memory marks the
    // parent itself and passes skipSupersedeMark.
    const namedSupersedes = (options && options.skipSupersedeMark === true)
      ? []
      : parseSupersedeIds(options, validatedMetadata);
    if (namedSupersedes.length) {
      if (policyFor(targetLayer).revisable === false) {
        throw new ValidationError('layer', 'Episodic revision is prohibited - events are immutable history. Save a new episodic entry instead. Nothing was written.', { code: 'EMET-MEM-010' });
      }
      const prior = dbManager.collectionFor(targetLayer);
      const mismatchNotes = [];
      for (const id of namedSupersedes) {
        const target = await prior.findOne({ id });
        if (!target) {
          throw new ValidationError('supersedes', `No entry with id ${id} in layer '${targetLayer}'. Nothing was written.`, { code: 'EMET-MEM-012' });
        }
        const replaced = supersededIdOf(target);
        if (replaced != null) {
          throw new ValidationError('supersedes', `Entry ${id} is already superseded by ${replaced} - revise the CURRENT entry, not the archived one. Nothing was written.`, { code: 'EMET-MEM-013' });
        }
        const mismatch = supersedeMismatch(target, validatedMetadata, targetLayer);
        if (mismatch) mismatchNotes.push(mismatch);
      }
      if (mismatchNotes.length) warnings.push(...mismatchNotes);
      validatedMetadata.supersedes = namedSupersedes[0];
      if (namedSupersedes.length > 1) validatedMetadata.supersedes_ids = namedSupersedes.slice();
    }
    // EMET ref 12 (2026-09-05): the digest is computed BEFORE the write and stored
    // as a column, not only compared in the read-back receipt. Without it the
    // aleph claim held for exactly one instant - verified at write, never again.
    const contentSha256 = digest(validatedContent);
    let prevSha256 = null;
    try {
      const head = await dbManager.collectionFor(targetLayer)
        .find({ sha256: { $exists: true, $nin: [null, ''] } })
        .sort({ id: -1 }).limit(1).toArray();
      prevSha256 = (head[0] && head[0].sha256) || null;
    } catch { prevSha256 = null; }
    const { chainDigest } = await import('./aleph.js');
    const chainSha256 = chainDigest(prevSha256, contentSha256);
    // C1 (2026-09-07): the metadata is attested too, in its own column, over
    // its canonical JSON - computed AFTER every marker above has been added,
    // so the digest covers the metadata as stored, not as received.
    const metadataSha256 = digestMetadata(validatedMetadata);
    const signingKey = setting('SIGNING_KEY') || null;
    const signature = signDigests(contentSha256, metadataSha256, signingKey);
    const clock = clockStamp();
    // The row as a document (stage 1 of the write-path rewrite, 2026-09-27).
    // `event` (a mirror of content) was retired with the SQL read path,
    // 2026-09-28; older rows keep theirs, untouched.
    const row = {
      timestamp,
      content: validatedContent,
      context: validatedMetadata.context || '',
      emotional_intensity: emotionalIntensity,
      importance,
      // EMET ref 6 (2026-09-05): stored as a real subdocument, not a JSON string.
      // The promoted columns below stay because they are indexed and the vector
      // filter reads them.
      metadata: validatedMetadata,
      // Promoted top-level columns (2026-08-24): what the liveness predicate reads.
      superseded_by: null,
      valid_until: _extractValidUntil(validatedMetadata),
      // is_live stays true when a row is superseded. The end of an entry is
      // superseded_at plus superseded_by (or valid_until when it expires).
      // A false value is a historical mark from before this rule; reads still
      // return that row and say it has ended. Nothing is hidden for age.
      is_live: true,
      // Provenance. Explicit nulls rather than absent fields: "no pointer" and
      // "this field was never part of the schema" must not look the same.
      source_session_id: columns.source_session_id,
      source_exchange_start: columns.source_exchange_start,
      source_exchange_end: columns.source_exchange_end,
      derived_from_ids: columns.derived_from_ids,
      sha256: contentSha256,
      metadata_sha256: metadataSha256,
      signature,
      prev_sha256: prevSha256,
      chain_sha256: chainSha256,
      server_written_local: clock.server_written_local
    };

    // Option A correction back-pointer (the owner, 2026-10-02, procedural ref 405 item 4): a new entry may name the
    // entry it partly corrects. The parent must exist in the same layer, and is checked BEFORE the insert so a
    // refused correction writes nothing.
    if (validatedMetadata.corrects !== undefined && validatedMetadata.corrects !== null) {
      const parent = await dbManager.readMemory(targetLayer, validatedMetadata.corrects);
      if (!parent) {
        throw new ValidationError('corrects', `No entry with id ${validatedMetadata.corrects} in layer '${targetLayer}' - a correction names an entry in its own layer. Nothing was written.`, { code: 'EMET-MEM-009' });
      }
    }

    const memoryId = await dbManager.insertMemory(targetLayer, row);

    // aleph: read the entry back and compare before reporting it saved.
    // Until this existed, save_to_layer returned an id the caller had no reason
    // to doubt and no way to check, while the README promised every write was
    // verified. The id is checked by CONTENT rather than existence because the
    // dangerous failure is an id collision - a counter read from the wrong
    // collection restarts at 1 and silently overwrites real entries.
    const stored = await dbManager.readMemory(targetLayer, memoryId);
    const receipt = verifyLayerEntry(stored, { id: memoryId, content: validatedContent, layer: targetLayer, metadata: validatedMetadata });
    const correction = (validatedMetadata.corrects !== undefined && validatedMetadata.corrects !== null)
      ? await markCorrectedBy(dbManager, targetLayer, validatedMetadata.corrects, memoryId)
      : null;
    // Tester N4: a correction whose parent could not be marked is still saved,
    // but the caller is told in words, not only by a boolean.
    if (correction && correction.marked !== true) {
      warnings.push(`corrects: ${correction.parent_id} - the parent entry was not marked corrected_by (missing in ${targetLayer}, or the mark did not hold); the correction is saved, the link is one-sided until the parent is marked`);
    }

    // Same call that stored the new row marks each named parent superseded.
    // A mark that does not hold leaves the new row in place. Nothing is deleted.
    let parentMarks = [];
    if (namedSupersedes.length) {
      const col = dbManager.collectionFor(targetLayer);
      for (const id of namedSupersedes) {
        const target = await col.findOne({ id });
        parentMarks.push(await markParentSuperseded(col, target, { id: memoryId, timestamp }));
      }
      const missed = parentMarks.filter((row) => row.marked !== true).map((row) => row.id);
      if (missed.length) {
        warnings.push(`supersedes: ${missed.join(', ')} - the parent entry was not marked superseded. The new entry is saved. Nothing was deleted.`);
      }
    }
    const supersedeCheck = await sameSubjectSupersedeCheck(dbManager, {
      layer: targetLayer,
      metadata: validatedMetadata,
      content: validatedContent,
      exclude: [...namedSupersedes, memoryId],
      nowTs: timestamp,
      warnings
    });

    const durationMs = Date.now() - startTime;

    if (logger && auditOperation) {
      logger.audit(auditOperation.MEMORY_SAVE, {
        requestId,
        layer: targetLayer,
        memoryId,
        contentLength: validatedContent.length,
        importance,
        emotionalIntensity,
        durationMs,
        success: true
      });
    }

    logger?.info('Memory saved successfully', {
      requestId,
      layer: targetLayer,
      memoryId,
      durationMs
    });

    // C3: the receipt is the fixture. One shape on both transports, keys in a
    // fixed order, and it says what happened to the write: every marker the
    // door set is echoed here, and `warnings` is always an array so a clean
    // write and a flagged write have the same shape.
    const md = validatedMetadata;
    return {
      layer: targetLayer,
      id: memoryId,
      timestamp,
      server_time: clock.server_time,
      verified: namedSupersedes.length === 0 ? true : parentMarks.every((row) => row.marked === true),
      sha256: receipt.sha256,
      // digest_stored: the read-back saw a sha256 COLUMN on the row and it agreed
      // with the content. false means the row has no column (pre-#12 build) - the
      // receipt above was computed, not read. The receipt is its own witness.
      digest_stored: receipt.digest_stored === true,
      // C1: the metadata digest, attested in its own column and read back.
      metadata_sha256: receipt.metadata_sha256,
      metadata_digest_stored: receipt.metadata_digest_stored === true,
      signed: signatureIntegrityOf(stored, signingKey),
      signature_stored: typeof stored?.signature === 'string' && stored.signature.length > 0,
      // Number of secret spans masked before storage. Zero is the normal case;
      // anything else is worth the caller's attention.
      redacted: redaction.hits,
      provenance: provenance || null,
      ...(provenanceStamped ? { provenance_stamped: 'from the named transcript session; the exchange is the one in progress, stored by the append after this reply' } : {}),
      ...(md.provenance_missing ? { provenance_missing: true } : {}),
      source: md.source,
      grant_id: md.grant_id,
      ...(md.source_defaulted ? { source_defaulted: true } : {}),
      ...(md.source_unregistered ? { source_unregistered: true } : {}),
      ...(md.source_missing ? { source_missing: true } : {}),
      assertion_origin: md.assertion_origin,
      ...(md.assertion_origin_missing ? { assertion_origin_missing: true } : {}),
      importance,
      ...(md.importance_defaulted ? { importance_defaulted: true } : {}),
      routing: md.routing,
      ...(correction ? { corrects: correction.parent_id, parent_marked: correction.marked } : {}),
      ...(namedSupersedes.length ? {
        supersedes: namedSupersedes.length === 1 ? namedSupersedes[0] : namedSupersedes.slice(),
        parents_marked: parentMarks,
        parent_marked_superseded: parentMarks.every((row) => row.marked === true)
      } : {}),
      ...(supersedeCheck ? { supersede_check: supersedeCheck } : {}),
      // Present only when the whitelist moved something: an absent key means
      // every field landed where the caller put it.
      ...(relocatedToCustom.length > 0 ? { relocated_to_custom: relocatedToCustom } : {}),
      warnings
    };
  } catch (error) {
    const durationMs = Date.now() - startTime;

    if (logger && auditOperation) {
      logger.audit(auditOperation.MEMORY_SAVE, {
        requestId,
        layer: layer || 'auto',
        contentLength: content ? content.length : 0,
        durationMs,
        success: false,
        errorCode: error.code || 'UNKNOWN',
        errorMessage: error.message
      });
    }

    logger?.error('Failed to save memory', {
      requestId,
      error,
      layer: layer || 'auto',
      durationMs
    });

    // AlephError is an EmetError, so it already propagates unchanged here - which
    // is deliberate. "The store does not contain what it should" must never be
    // flattened into "the save failed", because the two lead to opposite actions.
    if (error instanceof EmetError || error instanceof ValidationError) {
      throw error;
    }

    throw new DatabaseError(
      'Failed to save memory',
      'save_memory',
      { layer: layer || 'auto' }
    , { code: 'EMET-DB-013' });
  }
}

/**
 * Recall memories by keyword.
 */
// valid_until is an end date, not a hide. recall, query_layer and semantic_recall
// return an expired row marked ended, with valid_until as that date. The current
// entry is listed first. Nothing is dropped for age.
/** Pull valid_until out of metadata for promotion to a top-level column. */
function _extractValidUntil(metadata) {
  if (!metadata || typeof metadata !== 'object') return null;
  const vu = (metadata.valid_until !== undefined && metadata.valid_until !== null)
    ? metadata.valid_until
    : (metadata.custom && metadata.custom.valid_until !== undefined ? metadata.custom.valid_until : null);
  const n = Number(vu);
  return (vu === null || vu === undefined || Number.isNaN(n)) ? null : n;
}

function isMemoryExpired(metadata, nowSec = Date.now() / 1000) {
  const md = parseMetadata(metadata);
  const vu = (md.valid_until !== undefined && md.valid_until !== null) ? md.valid_until
           : (md.custom && md.custom.valid_until !== undefined ? md.custom.valid_until : null);
  if (vu === null || vu === undefined) return false;
  const n = Number(vu);
  if (!Number.isFinite(n) || n <= 0) return false;
  const expirySec = n > 1e12 ? n / 1000 : n;  // tolerate milliseconds
  return expirySec < nowSec;
}

// ============================================
// SUPERSESSION
// A revision is a NEW entry that declares what it replaces (metadata.supersedes = <id>);
// the parent entry is marked metadata.superseded_by = <new id>. Nothing is edited or
// deleted - retention plus obsolescence marking (ISO 7.5.3 pattern; write_doc
// versioning is the template).
//
// READ PATHS RETURN SUPERSEDED ENTRIES, MARKED. User's decision 2026-09-13:
// "a parent should still surface to give context to the revision". Retention plus
// obsolescence marking means the superseded record is IDENTIFIED, not hidden -
// hiding it by default meant a revision arrived with no sight of what it revised,
// and an entry that recorded a belief at a time stopped standing as the record of
// it. include_superseded: false does not hide the parent. The current entry is
// listed first; the parent stays, marked with its end date and what replaced it.
// Episodic revision is PROHIBITED - events are immutable.
// ============================================

/** The id of the entry that replaced this one, or null. */
function supersededByOf(memoryOrMetadata) {
  const row = memoryOrMetadata && memoryOrMetadata.metadata !== undefined ? memoryOrMetadata : null;
  const md = parseMetadata(row ? row.metadata : memoryOrMetadata);
  let sb = (md.superseded_by !== undefined && md.superseded_by !== null) ? md.superseded_by
         : (md.custom && md.custom.superseded_by !== undefined && md.custom.superseded_by !== null ? md.custom.superseded_by : null);
  // The promoted top-level column is authoritative where it is present: it is what
  // the store filters on, and a row can carry it without the metadata copy.
  if ((sb === null || sb === undefined) && row && row.superseded_by !== undefined && row.superseded_by !== null) {
    sb = row.superseded_by;
  }
  if (sb === null || sb === undefined) return null;
  const n = Number(sb);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function isMemorySuperseded(metadata) {
  return supersededByOf(metadata) !== null;
}

/**
 * Walk superseded_by from an entry to the live end of its chain.
 * Returns { live, ids } - ids is every id walked, starting with the entry
 * given, ending with the live one. Bounded so a cycle (a broken_supersession
 * gap) terminates instead of spinning; the walk stops at the first id that
 * cannot be read and reports what it reached.
 */
export async function resolveSupersessionChain(read, entry, maxHops = 50) {
  const ids = [entry.id];
  let current = entry;
  for (let hop = 0; hop < maxHops; hop++) {
    const next = supersededByOf(current);
    if (next === null || next === undefined) return { live: current, ids };
    if (ids.includes(Number(next))) return { live: null, ids, cycle: true };
    const row = await read(Number(next));
    if (!row) return { live: null, ids, missing: Number(next) };
    ids.push(row.id);
    current = row;
  }
  return { live: null, ids, truncated: true };
}

/**
 * Option A correction back-pointer (the owner, 2026-10-02, procedural ref 405 item 4; Reviewer's sketch in his
 * second read of episodic ref 604). Episodic entries are immutable events, so a PARTIAL correction cannot
 * supersede its parent: supersession would put an end date on the whole parent and present every item
 * in it as replaced. Instead the new entry carries metadata.corrects = <parent id>, and the parent is MARKED:
 * its corrected_by array gains the new id. The parent's content, digest and is_live are untouched; its
 * metadata is re-attested in the same write (as reviseMemory does for superseded_by), then read back.
 * Sanctioned in tests/write-path.test.js on the same grounds as reviseMemory and retireDoc: a mark on an
 * existing row, never a content write or a removal.
 */
/**
 * The re-attestation $set for a sanctioned metadata mark (supersession, a
 * corrected_by mark): the new metadata digest and, when a signing key is set
 * and the row's existing signature verifies against its metadata before the
 * marks (aleph.js signatureCoversPriorMetadata), a fresh signature over the
 * same content digest and the new metadata digest (2026-10-02, Reviewer's
 * finding: the marks left signed:false behind). With no key, or a signature
 * that does not verify, the signature is left exactly as it is: never re-signed
 * blindly, so a row changed outside the sanctioned path keeps reading
 * signed:false.
 */
export function resignedAttestation(row, newMetadata) {
  const metadataSha256 = digestMetadata(newMetadata);
  const set = { metadata_sha256: metadataSha256 };
  const key = setting('SIGNING_KEY') || null;
  if (key && signatureCoversPriorMetadata(row, key)) set.signature = signDigests(row.sha256, metadataSha256, key);
  return set;
}

export async function markCorrectedBy(dbManager, layer, parentId, childId) {
  await dbManager.getConnection(layer);
  const col = dbManager.collectionFor(layer);
  const parent = await col.findOne({ id: parentId });
  if (!parent) return { parent_id: parentId, marked: false };
  const cid = Number(childId);
  // Race-safe (Tester N3 / Reviewer, 2026-10-02): the id is ADDED atomically
  // ($addToSet on the column and on the metadata copy), never written back
  // from a stale read, so two simultaneous corrections of one parent both
  // land. A legacy string-metadata row falls back to read-modify-write.
  // corrected_grant_id is the latest door that marked this parent. corrected_by
  // keeps every child. A later correction by a different grant replaces the
  // grant value; it is not appended. The prior signature covered the previous
  // grant, so that row is not re-signed (aleph.js).
  const grant = writerStamp().grant_id;
  if (parent.metadata && typeof parent.metadata === 'object') {
    await col.updateOne({ id: parentId }, {
      $addToSet: { corrected_by: cid, 'metadata.corrected_by': cid },
      $set: { corrected_grant_id: grant, 'metadata.corrected_grant_id': grant }
    });
  } else {
    const md = parseMetadata(parent.metadata);
    const list = Array.isArray(md.corrected_by) ? md.corrected_by.map(Number) : [];
    if (!list.includes(cid)) list.push(cid);
    md.corrected_by = list;
    md.corrected_grant_id = grant;
    await col.updateOne({ id: parentId }, { $set: { metadata: md, corrected_by: list, corrected_grant_id: grant } });
  }
  // Re-attest from what is actually stored. The digest is set only if the
  // stored metadata is still exactly the metadata it was computed from: the
  // compare-and-set filter is the WHOLE metadata value, not only corrected_by
  // (Reviewer, 2026-10-02), so a concurrent change to any metadata field in
  // between (another mark, a superseded_by, anything) makes the filter miss,
  // and the loop re-reads and re-digests. The last re-attest therefore always
  // covers what is stored. The value compared is the one just read back, so
  // MongoDB's order-sensitive embedded-document equality matches it as stored.
  let back = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    back = await col.findOne({ id: parentId });
    if (!back) break;
    const md = parseMetadata(back.metadata);
    const filter = { id: parentId, metadata: back.metadata };
    const res = await col.updateOne(filter, { $set: resignedAttestation(back, md) });
    if (res && res.matchedCount === 0) continue;
    back = await col.findOne({ id: parentId });
    break;
  }
  const backMd = back ? parseMetadata(back.metadata) : {};
  const marked = !!(back && Array.isArray(backMd.corrected_by) && backMd.corrected_by.map(Number).includes(cid)
    && metadataIntegrityOf(back) === true && back.content === parent.content);
  return { parent_id: parentId, marked };
}

function escapeSubject(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Mark one current row superseded by the entry just saved. The row stays.
 * is_live is not cleared. Content is not rewritten. A compare-and-set on
 * superseded_by null refuses to overwrite a row that was already replaced.
 * Nothing is deleted. Same grounds as reviseMemory: a mark, not a second door
 * for content. The child was already written by saveMemory.
 */
async function markParentSuperseded(col, target, saved) {
  if (!target) return { id: null, marked: false, deleted: false, content: '' };
  const content = markedParentContent(target.content);
  const targetMd = parseMetadata(target.metadata);
  const grant = writerStamp().grant_id;
  targetMd.superseded_by = saved.id;
  targetMd.superseded_at = saved.timestamp;
  targetMd.superseded_grant_id = grant;
  const res = await col.updateOne({ id: target.id, superseded_by: null }, { $set: {
    metadata: targetMd,
    superseded_by: saved.id,
    superseded_at: saved.timestamp,
    superseded_grant_id: grant,
    ...resignedAttestation(target, targetMd)
  } });
  if (!res || res.matchedCount === 0) return { id: Number(target.id), marked: false, deleted: false, content };
  const parentDoc = await col.findOne({ id: target.id });
  const parentMd = parentDoc ? parseMetadata(parentDoc.metadata) : null;
  const topLevelOk = !!(parentDoc
    && Number(parentDoc.superseded_by) === Number(saved.id)
    && parentDoc.superseded_at === saved.timestamp
    && parentDoc.is_live !== false
    && parentDoc.content === target.content);
  const marked = !!(parentMd && Number(parentMd.superseded_by) === Number(saved.id) && topLevelOk && metadataIntegrityOf(parentDoc) === true);
  return { id: Number(target.id), marked, deleted: false, content };
}

/** Warn-only same-subject check. Off is quiet. A read failure does not block. */
async function sameSubjectSupersedeCheck(dbManager, spec) {
  if (supersedeCheckMode() !== 'warn') return null;
  const subject = subjectOf(spec.metadata);
  if (!subject) return null;
  if (!dbManager || typeof dbManager.findMemories !== 'function') {
    spec.warnings.push('Supersede check could not read current rows for this subject. The save is kept. Nothing was deleted. This warning does not block.');
    return { mode: 'warn', does_not_block: true, status: 'unreadable', subject };
  }
  const clause = { $regex: `^${escapeSubject(subject)}$`, $options: 'i' };
  let rows;
  try {
    rows = await dbManager.findMemories(spec.layer, {
      superseded_by: null,
      $or: [
        { 'metadata.subject': clause },
        { 'metadata.custom.subject': clause }
      ]
    }, { limit: 20, sort: { id: 1 } });
  } catch {
    spec.warnings.push('Supersede check could not read current rows for this subject. The save is kept. Nothing was deleted. This warning does not block.');
    return { mode: 'warn', does_not_block: true, status: 'unreadable', subject };
  }
  const candidates = conflictCandidates(rows, {
    subject,
    claim: claimOf(spec.metadata, spec.content),
    exclude: spec.exclude,
    nowTs: spec.nowTs
  });
  if (!candidates.length) return null;
  spec.warnings.push(supersedeWarning(spec.layer, subject, candidates));
  return { mode: 'warn', does_not_block: true, subject, candidates };
}

const correctedByOf = (row) => {
  const md = parseMetadata(row && row.metadata) || {};
  const v = Array.isArray(row && row.corrected_by) ? row.corrected_by : md.corrected_by;
  return Array.isArray(v) && v.length ? v.map(Number) : [];
};

export async function reviseMemory(dbManager, layer, target_id, content, metadata = {}, logger = null, options = {}) {
  try {
    const validatedLayer = validateLayer(layer, true);
    // Which layers may be revised is the charter's call (layers.js), not a
    // string comparison here. Today only episodic says false.
    if (policyFor(validatedLayer).revisable === false) {
      throw new ValidationError('layer', 'Episodic revision is prohibited - events are immutable history. Save a new episodic entry instead.', { code: 'EMET-MEM-010' });
    }
    const targetId = Number(target_id);
    if (!Number.isFinite(targetId) || !Number.isInteger(targetId) || targetId <= 0) {
      throw new ValidationError('target_id', 'target_id must be a positive integer', { code: 'EMET-MEM-011' });
    }
    const validatedContent = validateContent(content);
    // A7: metadata is validated exactly ONCE, inside saveMemory, with
    // `supersedes` already present as a first-class field. Validating here and
    // again there is what used to relocate it under custom on the second pass.
    if (metadata !== null && metadata !== undefined && !isPlainObject(metadata)) {
      throw new ValidationError('metadata', 'Metadata must be an object', typeof metadata, { code: 'EMET-VAL-018' });
    }
    await dbManager.getConnection(validatedLayer);
    const col = dbManager.collectionFor(validatedLayer);

    const target = await col.findOne({ id: targetId });
    if (!target) {
      throw new ValidationError('target_id', `No entry with id ${targetId} in layer '${validatedLayer}'`, { code: 'EMET-MEM-012' });
    }
    const targetMd = parseMetadata(target.metadata);
    if (isMemorySuperseded(targetMd)) {
      throw new ValidationError('target_id', `Entry ${targetId} is already superseded by ${targetMd.superseded_by} - revise the CURRENT entry, not the archived one`, { code: 'EMET-MEM-013' });
    }
    // 2026-09-29 (procedural ref 398): a revision with no source of its own cites
    // the entry it revises, so revising a semantic or procedural entry is never
    // refused for want of a pointer. A caller-supplied derived_from wins.
    // Attestation copied from the parent wins over a caller value. A different
    // value was already refused.
    const priorAttestation = frozenAttestation(targetMd, metadata);
    const revisionMetadata = {
      ...(metadata || {}),
      ...(priorAttestation || {}),
      supersedes: targetId,
      ...((metadata && metadata.derived_from) ? {} : { derived_from: { entries: [targetId] } })
    };

    const saved = await saveMemory(dbManager, validatedContent, validatedLayer, revisionMetadata, logger, null, {
      inheritedAttestation: Boolean(priorAttestation),
      now: options && options.now,
      skipSupersedeMark: true
    });

    targetMd.superseded_by = saved.id;
    targetMd.superseded_at = saved.timestamp;
    targetMd.superseded_grant_id = writerStamp().grant_id;
    // Write BOTH the metadata copy and the promoted top-level column. The
    // top-level one is what a reader follows (indexed); the metadata copy
    // stays for audit. Always written as a subdocument - a parent still
    // carrying the legacy string shape is converted by this touch (EMET ref 6).
    // is_live is left as it was. Supersession is the end date and the link
    // to the new entry, not a flag that hides the old one.
    // Only if not yet superseded. A concurrent revise that already set the
    // link does not overwrite it. The receipt then reports verified false.
    await col.updateOne({ id: targetId, superseded_by: null }, { $set: {
      metadata: targetMd,
      superseded_by: saved.id,
      superseded_at: saved.timestamp,
      superseded_grant_id: targetMd.superseded_grant_id,
      // C1: marking a parent is the ONE sanctioned mutation of stored metadata,
      // so the parent is re-attested in the same write. Without this every
      // superseded row would read as a metadata mismatch from then on. With a
      // signing key, a parent whose signature verified before the mark is
      // re-signed in the same write (resignedAttestation), so it does not read
      // signed:false; the check runs on the row as read, before targetMd's marks.
      ...resignedAttestation(target, targetMd)
    } });

    // Read-back verification, both sides (verification over performance)
    const newDoc = await col.findOne({ id: saved.id });
    const parentDoc = await col.findOne({ id: targetId });
    const parentMd = parentDoc ? parseMetadata(parentDoc.metadata) : null;
    const topLevelOk = !!(parentDoc
      && Number(parentDoc.superseded_by) === Number(saved.id)
      && parentDoc.superseded_at === saved.timestamp
      && parentDoc.is_live !== false);
    // C1: the parent's re-attestation must read back true, or the revision is
    // reported unverified - a parent that fails its own metadata digest after
    // being marked is exactly the inconsistency the column exists to expose.
    const parentMetaOk = metadataIntegrityOf(parentDoc) === true;
    const verified = !!(newDoc && parentMd && Number(parentMd.superseded_by) === Number(saved.id) && topLevelOk && parentMetaOk);

    logger?.info('Memory revised via supersession', { layer: validatedLayer, supersedes: targetId, newId: saved.id, verified });
    // C3: the same receipt saveMemory produced, plus what supersession added.
    // `verified` here covers both sides (child stored, parent marked).
    return {
      ...saved,
      verified,
      supersedes: targetId,
      parents_marked: [{
        id: targetId,
        marked: verified,
        deleted: false,
        content: markedParentContent(target.content)
      }],
      parent_marked_superseded: verified
    };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to revise memory: ${error.message}`, 'revise_memory', { code: 'EMET-DB-014' });
  }
}

/**
 * How many rows a recall or layer query keeps after the store has ranked them.
 * The store sorts by the same keys as the page (current before ended, then
 * keyword hits and importance, or time when the query asks for the latest),
 * and only then applies this bound. Same floor semantic recall uses for its
 * candidate set: 20 times the page, and at least 200.
 */
export const RECALL_CANDIDATE_FLOOR = 200;
export const RECALL_CANDIDATE_FACTOR = 20;
export function candidateBound(limit) {
  const page = Number(limit);
  const n = Number.isFinite(page) && page > 0 ? page : 10;
  return Math.max(n * RECALL_CANDIDATE_FACTOR, RECALL_CANDIDATE_FLOOR);
}

function queryTokens(query) {
  return String(query ?? '').trim().split(/\s+/).filter((k) => k.length > 0).slice(0, 20);
}

/** Whole-token latest / newest / most recent. latest-budget is one token, so it is not this. */
function latestPhraseSpan(parts) {
  for (let i = 0; i < parts.length; i++) {
    if (/^(latest|newest)$/i.test(parts[i])) return [i, i + 1];
    if (/^most$/i.test(parts[i]) && /^recent$/i.test(parts[i + 1] || '')) return [i, i + 2];
  }
  return null;
}

/** "not latest" and "not the latest" (and the newest / most recent forms). */
function phraseIsNegated(parts, start) {
  const prev = parts[start - 1];
  const before = parts[start - 2];
  if (prev && /^not$/i.test(prev)) return true;
  if (prev && /^the$/i.test(prev) && before && /^not$/i.test(before)) return true;
  return false;
}

/**
 * Natural-language time order. A standalone latest, newest, or most recent
 * reorders rows that already match the other words. It does not match inside
 * a hyphenated token, and "not the latest" does not ask for time order.
 * With no other words left, the word stays an ordinary keyword and this is false.
 * Pass order: 'latest' when time order should not depend on the wording.
 */
export function queryAsksForLatest(query) {
  const parts = queryTokens(query);
  const span = latestPhraseSpan(parts);
  if (!span || phraseIsNegated(parts, span[0])) return false;
  const rest = parts.filter((_, i) => i < span[0] || i >= span[1]);
  return rest.length > 0;
}

/** Words the match set is built from. A latest phrase is removed only when other words remain. */
export function recallKeywords(query) {
  const parts = queryTokens(query);
  const span = latestPhraseSpan(parts);
  if (!span || phraseIsNegated(parts, span[0])) return parts;
  const rest = parts.filter((_, i) => i < span[0] || i >= span[1]);
  return rest.length > 0 ? rest : parts;
}

function wantsTimeOrder(query, options) {
  return !!(options && options.order === 'latest') || queryAsksForLatest(query);
}

/** How many of the keywords appear in content or context. One count per keyword.
 * Used only when the store did not already compute `_hits`. The store path
 * keeps that count: JavaScript `RegExp` `i` does not fold ẞ and ß. */
export function keywordHitCount(memory, keywords) {
  const content = memory && memory.content ? String(memory.content) : '';
  const context = memory && memory.context ? String(memory.context) : '';
  let n = 0;
  for (const k of keywords) {
    const spec = containsRegex(k);
    const re = new RegExp(spec.$regex, spec.$options);
    if (re.test(content) || re.test(context)) n += 1;
  }
  return n;
}

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * End date and replacement, for a row that is still returned.
 * ended is true when a later entry replaced it, valid_until has passed,
 * or an older write set is_live false. The row is not dropped.
 */
function columnExpiry(value) {
  const n = Number(value);
  if (value == null || !Number.isFinite(n) || n <= 0) return { validUntil: null, expired: false };
  const expirySec = n > 1e12 ? n / 1000 : n;
  return { validUntil: n, expired: expirySec < Date.now() / 1000 };
}

export function endMarks(memory) {
  const md = parseMetadata(memory && memory.metadata) || {};
  const supersededBy = supersededByOf(memory);
  const supersededAt = finiteNumber(memory && memory.superseded_at != null ? memory.superseded_at : md.superseded_at);
  const fromMetadata = _extractValidUntil(md);
  const stamped = fromMetadata != null
    ? { validUntil: fromMetadata, expired: isMemoryExpired(md) }
    : columnExpiry(memory && memory.valid_until);
  const validUntil = stamped.validUntil;
  const expired = stamped.expired;
  const historicalHide = !!(memory && memory.is_live === false);
  const ended = supersededBy !== null || expired || historicalHide;
  let end_date = null;
  if (supersededBy !== null) end_date = supersededAt;
  else if (expired) end_date = validUntil;
  return {
    superseded_by: supersededBy,
    superseded_at: supersededBy !== null ? supersededAt : null,
    is_superseded: supersededBy !== null,
    valid_until: validUntil,
    is_expired: expired,
    ended,
    end_date,
    replaced_by: supersededBy,
    current: !ended
  };
}

function importanceRank(row) {
  const n = Number(row && row.importance);
  return Number.isFinite(n) ? n : 0;
}

/** Store `_ended` when the row came from the rank pipeline. Otherwise the marked flag. */
function endedRank(row) {
  if (row && row._endedRank != null) return row._endedRank;
  return row && row.ended ? 1 : 0;
}

/** Current entries first, then more keyword hits, then higher importance. Id breaks ties. Not time. */
export function compareByRelevance(a, b) {
  const ae = endedRank(a);
  const be = endedRank(b);
  if (ae !== be) return ae - be;
  const ah = a && a.hits ? a.hits : 0;
  const bh = b && b.hits ? b.hits : 0;
  if (ah !== bh) return bh - ah;
  const ai = importanceRank(a);
  const bi = importanceRank(b);
  if (ai !== bi) return bi - ai;
  return (Number(a && a.id) || 0) - (Number(b && b.id) || 0);
}

/** Current entries first, then newest timestamp. Used only for an explicit latest request. */
export function compareByRecency(a, b) {
  const ae = endedRank(a);
  const be = endedRank(b);
  if (ae !== be) return ae - be;
  const at = Number(a && a.timestamp) || 0;
  const bt = Number(b && b.timestamp) || 0;
  if (at !== bt) return bt - at;
  return (Number(a && a.id) || 0) - (Number(b && b.id) || 0);
}

/**
 * Default: the ranked list, cut at `limit` (current entries already sit first).
 * history: true returns ended rows only, up to the same limit, so a full page
 * of current matches cannot make the ended ones unreachable.
 */
export function applyReadLimit(rows, limit, history) {
  const cap = Number(limit);
  const n = Number.isFinite(cap) && cap > 0 ? cap : rows.length;
  const pool = history === true ? rows.filter((r) => endedRank(r) === 1) : rows;
  return pool.slice(0, n);
}

function recalledRow(memory, layer, extra = {}) {
  return {
    ...(layer ? { layer } : {}),
    id: memory.id,
    timestamp: memory.timestamp,
    server_written_local: memory.server_written_local ?? null,
    content: memory.content,
    context: memory.context,
    importance: memory.importance,
    emotional_intensity: memory.emotional_intensity,
    metadata: parseMetadata(memory.metadata),
    ...endMarks(memory),
    corrected_by: correctedByOf(memory),
    integrity: integrityOf(memory),
    metadata_integrity: metadataIntegrityOf(memory),
    signed: signatureIntegrityOf(memory, setting('SIGNING_KEY') || null),
    ...extra
  };
}

/** Layer query order. Current entries come first in every order, including timestamp. */
export function compareQueryRows(a, b, orderBy) {
  const spec = sortFor(orderBy);
  const column = Object.keys(spec)[0];
  const dir = spec[column];
  const ae = endedRank(a);
  const be = endedRank(b);
  if (ae !== be) return ae - be;
  const av = a ? a[column] : undefined;
  const bv = b ? b[column] : undefined;
  if (av !== bv) {
    const aNull = av == null;
    const bNull = bv == null;
    if (aNull || bNull) {
      if (!(aNull && bNull)) {
        const nullsLow = aNull ? -1 : 1;
        return dir === 1 ? nullsLow : -nullsLow;
      }
    } else if (av > bv) return dir === 1 ? 1 : -1;
    else return dir === 1 ? -1 : 1;
  }
  return (Number(a && a.id) || 0) - (Number(b && b.id) || 0);
}

export function collectSemanticHits(docs, layer) {
  const out = [];
  for (const d of docs || []) out.push(recalledRow(d, layer, { score: d.score }));
  return out;
}

/** Vector score is the relevance. Importance breaks a score tie. Time only if the query asks. */
export function rankSemanticHits(rows, query) {
  if (queryAsksForLatest(query)) return [...rows].sort(compareByRecency);
  return [...rows].sort((a, b) => {
    const ae = a && a.ended ? 1 : 0;
    const be = b && b.ended ? 1 : 0;
    if (ae !== be) return ae - be;
    const as = Number(a && a.score) || 0;
    const bs = Number(b && b.score) || 0;
    if (as !== bs) return bs - as;
    const ai = importanceRank(a);
    const bi = importanceRank(b);
    if (ai !== bi) return bi - ai;
    return (Number(a && a.id) || 0) - (Number(b && b.id) || 0);
  });
}

export async function recallMemories(dbManager, query, layer = null, limit = 10, logger = null, auditOperation = null, options = null) {
  const startTime = Date.now();
  const requestId = logger?._generateRequestId?.() || `req-${Date.now()}`;

  try {
    if (query === null || query === undefined || (typeof query === 'string' && query.trim() === '')) {
      throw new ValidationError('query', 'Query is required', { code: 'EMET-VAL-005' });
    }
    if (typeof query !== 'string') {
      throw new ValidationError('query', 'Query must be a string', { code: 'EMET-VAL-006' });
    }
    if (query.length > CONTENT_LIMITS.MAX_QUERY_LENGTH) {
      throw new ValidationError('query', `Query exceeds maximum length of ${CONTENT_LIMITS.MAX_QUERY_LENGTH} characters`, { code: 'EMET-VAL-008' });
    }
    const validatedQuery = query.trim();
    const validatedLayer = layer ? validateLayer(layer) : null;
    const validatedLimit = validateLimit(limit);
    if (options && options.order != null && options.order !== 'latest') {
      throw new ValidationError('order', "order must be 'latest' when it is set", { code: 'EMET-MEM-014' });
    }

    logger?.debug('Recalling memories', {
      requestId,
      queryLength: validatedQuery.length,
      layer: validatedLayer || 'all',
      limit: validatedLimit
    });

    const layers = validatedLayer ? [validatedLayer] : Object.keys(MEMORY_LAYERS);
    const results = [];

    // order: 'latest' is the explicit time order. A standalone latest phrase
    // only reorders rows that match the other words. It never widens the match
    // set, and a bare "latest" stays a keyword.
    const asksForLatest = wantsTimeOrder(validatedQuery, options);
    const keywords = recallKeywords(validatedQuery);
    const keywordFilter = keywords.length === 0
      ? null
      : { $or: keywords.flatMap((k) => [{ content: containsRegex(k) }, { context: containsRegex(k) }]) };
    // Rank in the store, then limit. A column sort before the limit would
    // drop a better keyword match, or a current row behind newer ended ones.
    const bound = candidateBound(validatedLimit);
    const history = !!(options && options.history === true);

    for (const currentLayer of layers) {
      await dbManager.getConnection(currentLayer);

      const memories = keywordFilter === null ? [] : await dbManager.aggregateMemories(
        currentLayer,
        buildRankPipeline({
          filter: keywordFilter,
          keywords,
          latest: asksForLatest,
          bound,
          history,
          kind: 'recall'
        })
      );

      for (const memory of memories) {
        // The pipeline's _hits is the count the window was ranked with.
        // A JavaScript recount folds a different set of letters and can drop
        // every row the store kept. keywordHitCount is only for a row that
        // did not come from that pipeline.
        const fromStore = memory._hits != null;
        const hits = fromStore
          ? (Number(memory._hits) || 0)
          : (keywords.length === 0 ? 0 : keywordHitCount(memory, keywords));
        if (!fromStore && keywords.length > 0 && hits === 0) continue;
        const row = recalledRow(memory, currentLayer);
        row.hits = hits;
        if (memory._ended != null) row._endedRank = Number(memory._ended) === 1 ? 1 : 0;
        results.push(row);
      }
    }

    results.sort(asksForLatest ? compareByRecency : compareByRelevance);
    const finalResults = applyReadLimit(results, validatedLimit, options && options.history === true);
    for (const row of finalResults) {
      delete row.hits;
      delete row._endedRank;
    }
    const durationMs = Date.now() - startTime;

    if (logger && auditOperation) {
      logger.audit(auditOperation.MEMORY_RECALL, {
        requestId,
        queryLength: validatedQuery.length,
        layer: validatedLayer || 'all',
        layersSearched: layers.length,
        limit: validatedLimit,
        resultsFound: finalResults.length,
        durationMs,
        success: true
      });
    }

    logger?.info('Memories recalled successfully', {
      requestId,
      resultsFound: finalResults.length,
      durationMs
    });

    return finalResults;
  } catch (error) {
    const durationMs = Date.now() - startTime;

    if (logger && auditOperation) {
      logger.audit(auditOperation.MEMORY_RECALL, {
        requestId,
        queryLength: query ? query.length : 0,
        layer: layer || 'all',
        durationMs,
        success: false,
        errorCode: error.code || 'UNKNOWN',
        errorMessage: error.message
      });
    }

    logger?.error('Failed to recall memories', {
      requestId,
      error,
      layer: layer || 'all',
      durationMs
    });

    if (error instanceof EmetError || error instanceof ValidationError) {
      throw error;
    }

    throw new DatabaseError(
      'Failed to recall memories',
      'recall_memories',
      { layer: layer || 'all' }
    , { code: 'EMET-DB-015' });
  }
}

/**
 * Query specific layer
 */
export async function queryLayer(dbManager, layer, options = {}, logger = null, auditOperation = null) {
  const startTime = Date.now();
  const requestId = logger?._generateRequestId?.() || `req-${Date.now()}`;

  try {
    const validatedLayer = validateLayer(layer, true);
    const validatedOptions = validateQueryOptions(options);
    // Superseded and expired rows are returned, marked. include_superseded: false
    // does not hide them. Current entries are ordered first in every order,
    // including timestamp. history: true returns the ended rows on their own.

    logger?.debug('Querying layer', {
      requestId,
      layer: validatedLayer,
      hasFilters: !!validatedOptions.filters,
      limit: validatedOptions.limit
    });

    await dbManager.getConnection(validatedLayer);
    const limit = validatedOptions.limit;
    let filter = {};

    if (validatedOptions._deprecated_where_used) {
      logger?.warn('Deprecated WHERE clause usage', {
        requestId,
        message: 'Arbitrary WHERE clauses are deprecated for security. Use structured filters instead.'
      });
    }

    // An unrecognised filter key is dropped by the whitelist in validateFilters,
    // leaving the query unfiltered - which reads to the caller as a broken
    // filter rather than a rejected argument. Say so instead of swallowing it.
    if (validatedOptions._unknown_filter_keys) {
      logger?.warn('Unrecognised filter keys ignored', {
        requestId,
        layer: validatedLayer,
        ignored: validatedOptions._unknown_filter_keys,
        recognised: RECOGNISED_FILTER_KEYS,
        message: 'These filter keys are not recognised and were ignored; the query did not filter on them.'
      });
    }

    filter = buildMemoryFilter(validatedOptions.filters);

    if (!validatedOptions.filters && validatedOptions.params && Array.isArray(validatedOptions.params) && validatedOptions.params.length > 0) {
      const searchTerm = validatedOptions.params[0];
      if (typeof searchTerm === 'string') {
        if (searchTerm.length > CONTENT_LIMITS.MAX_QUERY_LENGTH) {
          throw new ValidationError('params[0]', `Search term exceeds maximum length of ${CONTENT_LIMITS.MAX_QUERY_LENGTH}`, { code: 'EMET-MEM-015' });
        }
        filter = { $or: [{ content: containsRegex(searchTerm) }, { context: containsRegex(searchTerm) }] };
      }
    }


    // Rank in the store with the same keys as the page, then limit. Ended rows
    // stay in the window; they are not dropped for being expired.
    const memories = await dbManager.aggregateMemories(validatedLayer, buildRankPipeline({
      filter,
      orderBy: validatedOptions.order_by,
      bound: candidateBound(limit),
      history: !!(options && options.history === true),
      kind: 'query'
    }));

    // CHAIN RESOLUTION (2026-09-15, the consolidated revision). A lookup BY ID
    // that lands on a superseded entry also returns the live end of its chain,
    // marked, so a cross-reference written against any id in the chain keeps
    // resolving after every later revision. Before this, every revise_memory
    // minted a new id and a hand-kept name->id index had to be revised in the
    // same pass; the index was the reminder standing in for the control.
    const requestedId = validatedOptions.filters && validatedOptions.filters.id !== undefined ? Number(validatedOptions.filters.id) : null;
    if (requestedId !== null && memories.length === 1 && supersededByOf(memories[0]) !== null) {
      const chain = await resolveSupersessionChain((id) => dbManager.readMemory(validatedLayer, id), memories[0]);
      if (chain.live && !memories.some(m => m.id === chain.live.id)) {
        chain.live._resolved_via = { requested_id: requestedId, chain: chain.ids };
        memories.unshift(chain.live);
      }
    }

    const results = memories.map(m => {
      const row = recalledRow(m, null, {
        sha256: m.sha256 || null,
        prev_sha256: m.prev_sha256 || null,
        chain_sha256: m.chain_sha256 || null,
        chain: chainIntegrityOf(m),
        // Present only on the live entry a chain lookup resolved to: which id was
        // asked for and every id walked to get here, oldest first.
        ...(m._resolved_via ? { resolved_via: m._resolved_via } : {})
      });
      if (m._ended != null) row._endedRank = Number(m._ended) === 1 ? 1 : 0;
      return row;
    });
    results.sort((a, b) => compareQueryRows(a, b, validatedOptions.order_by));
    const via = results.findIndex((row) => row.resolved_via);
    if (via > 0) {
      const [resolved] = results.splice(via, 1);
      results.unshift(resolved);
    }
    const ranked = applyReadLimit(results, limit, options && options.history === true);
    for (const row of ranked) delete row._endedRank;
    // Keep the name `results` for the audit log and the warning attach below.
    results.length = 0;
    results.push(...ranked);

    const durationMs = Date.now() - startTime;

    if (logger && auditOperation) {
      logger.audit(auditOperation.MEMORY_QUERY, {
        requestId,
        layer: validatedLayer,
        filterCount: validatedOptions.filters ? Object.keys(validatedOptions.filters).length : 0,
        limit,
        orderBy: validatedOptions.order_by || 'importance DESC',
        resultsFound: results.length,
        durationMs,
        success: true
      });
    }

    logger?.info('Layer query completed', {
      requestId,
      layer: validatedLayer,
      resultsFound: results.length,
      durationMs
    });

    // The caller cannot read a server-side log line, and on the HTTP transport
    // there is not even one to read - that transport's logger discards warn().
    // So the ignored keys ride back in the response envelope, where the person
    // who wrote the bad filter will actually see them. This is the surface that
    // would have caught the 2026-09-08 phantom defect as it happened (ref 259).
    if (validatedOptions._unknown_filter_keys) {
      attachWarnings(results, [
        `Ignored unrecognised filter key(s): ${validatedOptions._unknown_filter_keys.join(', ')}. `
        + `The query did NOT filter on them. `
        + `Recognised filter keys: ${RECOGNISED_FILTER_KEYS.join(', ')}.`
      ]);
    }

    return results;
  } catch (error) {
    const durationMs = Date.now() - startTime;

    if (logger && auditOperation) {
      logger.audit(auditOperation.MEMORY_QUERY, {
        requestId,
        layer: layer || 'unknown',
        durationMs,
        success: false,
        errorCode: error.code || 'UNKNOWN',
        errorMessage: error.message
      });
    }

    logger?.error('Failed to query layer', {
      requestId,
      error,
      layer: layer || 'unknown',
      durationMs
    });

    if (error instanceof EmetError || error instanceof ValidationError) {
      throw error;
    }

    throw new DatabaseError(
      'Failed to query layer',
      'query_layer',
      { layer: layer || 'unknown' }
    , { code: 'EMET-DB-016' });
  }
}

/**
 * Get server status.
 */
export async function getStatus(dbManager, logger = null) {
  try {
    const supersedeFlag = supersedeCheckReport();
    const status = {
      database: `mongodb:${MONGODB_DB}`,
      storage_backend: 'mongodb',
      system: 'EMET',
      version: EMET_VERSION,
      ...(supersedeFlag ? { supersede_check: supersedeFlag } : {}),
      layers: {},
      total_memories: 0,
      health: 'healthy'
    };

    for (const layer of Object.keys(MEMORY_LAYERS)) {
      try {
        await dbManager.getConnection(layer);
        const count = (await dbManager.countMemories(layer)) || 0;

        status.layers[layer] = {
          status: 'connected',
          count,
          path: `mongodb:${MONGODB_DB}.${COLLECTION_PREFIX}${layer}`
        };
        status.total_memories += count;
      } catch (error) {
        status.layers[layer] = { status: 'error', error: error.message };
        status.health = 'degraded';
      }
    }

    logger?.info(`EMET status: ${status.total_memories} total memories, health: ${status.health}`);

    return status;
  } catch (error) {
    logger?.error('Error getting system status:', { error });

    if (error instanceof EmetError || error instanceof ValidationError) {
      throw error;
    }

    throw new DatabaseError(
      'Failed to get system status',
      'emet_status'
    , { code: 'EMET-DB-017' });
  }
}

/**
 * Query session transcripts - the live tier-2 store AND the legacy archive.
 *
 * Two collections hold word-for-word dialog. `transcripts` is the live store
 * written by save_transcript (one document per session). `exchanges` is an
 * archive that stopped receiving writes around June 2026 (one document per
 * exchange, imported from earlier hosts). Until 2026-09 the archive had its own
 * reader, query_exchanges; folding it in here means one reader for tier 2 and
 * lets the five overlapping tools go (the user's decision, 2026-09-14).
 *
 * Nothing is migrated. Archive rows are grouped by session_id into the same
 * session shape the live store returns, every result carries `source` naming
 * the collection it came from, and the two sets are merged in session_start
 * order. A session_id filter applies to both.
 */
export async function queryTranscripts(timestamp_start, timestamp_end, session_id = null, limit = 50, logger = null) {
  const startTime = Date.now();
  try {
    if (typeof timestamp_start !== 'number' || typeof timestamp_end !== 'number')
      throw new ValidationError('timestamp_start and timestamp_end must be numbers (Unix timestamps)', { code: 'EMET-SESS-002' });
    if (timestamp_start >= timestamp_end)
      throw new ValidationError('timestamp_start must be less than timestamp_end', { code: 'EMET-SESS-003' });
    // Security audit 2026-09-29: session_id reached the query unchecked, so an
    // object such as {"$ne": null} was an operator, not an id. Every other
    // doc_id / session_id door already refused a non-string.
    if (session_id !== null && session_id !== undefined && typeof session_id !== 'string')
      throw new ValidationError('session_id', 'must be a string', { code: 'EMET-SESS-004' });
    const effectiveLimit = Math.min(Math.max(1, limit || 50), 500);
    const client = await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 });
    const db = client.db(MONGODB_DB);
    const windowStart = new Date(timestamp_start * 1000);
    const windowEnd = new Date(timestamp_end * 1000);

    // Live store: one document per session, filtered by session_start.
    const liveQuery = { _type: { $ne: 'architecture_note' }, session_start: { $gte: windowStart, $lte: windowEnd } };
    if (session_id) liveQuery.session_id = session_id;
    const live = await db.collection('transcripts').find(liveQuery).sort({ session_start: 1 }).limit(effectiveLimit).toArray();
    for (const row of live) row.source = 'transcripts';

    // Archive: one document per exchange. A session is in the window if any of
    // its exchanges is (rows carry session_start, but the CLI-era rows have a
    // session_start a month before their timestamps, so the row time is the
    // honest key). Every row of a matched session is returned, so a session is
    // never returned with a hole in it.
    const archived = await archivedSessions(db, windowStart, windowEnd, session_id, effectiveLimit);

    await client.close();
    const merged = [...live, ...archived]
      .sort((a, b) => new Date(a.session_start) - new Date(b.session_start))
      .slice(0, effectiveLimit);
    const duration = Date.now() - startTime;
    return {
      count: merged.length,
      sessions: merged,
      sources: { transcripts: live.length, exchanges: archived.length },
      query: { timestamp_start, timestamp_end, session_id: session_id || 'all', limit: effectiveLimit },
      performance: { duration_ms: duration }
    };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to query transcripts: ${error.message}`, 'query_transcripts', { code: 'EMET-DB-018' });
  }
}

/**
 * Group archive exchanges into sessions. Exported for its test; not a tool.
 * Pure over its inputs apart from the two reads, so the grouping can be tested
 * against rows without a database - see groupArchivedExchanges.
 */
async function archivedSessions(db, windowStart, windowEnd, session_id, limit) {
  const col = db.collection('exchanges');
  const rowFilter = { timestamp: { $gte: windowStart, $lte: windowEnd } };
  if (session_id) rowFilter.session_id = session_id;
  const ids = await col.distinct('session_id', rowFilter);
  if (ids.length === 0) return [];
  const rows = await col.find({ session_id: { $in: ids } }).sort({ session_id: 1, exchange_index: 1, timestamp: 1 }).toArray();
  return groupArchivedExchanges(rows).slice(0, limit);
}

/**
 * The archive's rows, grouped by session_id into the live store's session
 * shape. Exchange indices are kept as stored (the archive counts from 0; the
 * live store from 1) - renumbering would be a rewrite of the record.
 */
export function groupArchivedExchanges(rows) {
  const bySession = new Map();
  for (const r of rows) {
    const key = r.session_id || `unkeyed_${r.conversation_uuid || r.channel || 'archive'}`;
    let s = bySession.get(key);
    if (!s) {
      s = {
        session_id: key,
        source: 'exchanges',
        channel: r.channel || null,
        conversation_name: r.conversation_name || null,
        conversation_uuid: r.conversation_uuid || null,
        session_start: r.session_start || r.timestamp,
        session_end: r.timestamp,
        exchange_count: 0,
        exchanges: []
      };
      bySession.set(key, s);
    }
    if (r.session_start && new Date(r.session_start) < new Date(s.session_start)) s.session_start = r.session_start;
    if (r.timestamp && new Date(r.timestamp) > new Date(s.session_end)) s.session_end = r.timestamp;
    s.exchanges.push({
      exchange_index: r.exchange_index,
      user_message: r.user_message,
      assistant_message: r.assistant_message,
      timestamp: r.timestamp
    });
    s.exchange_count = s.exchanges.length;
  }
  const out = [...bySession.values()];
  for (const s of out) s.exchanges.sort((a, b) => (a.exchange_index ?? 0) - (b.exchange_index ?? 0));
  return out.sort((a, b) => new Date(a.session_start) - new Date(b.session_start));
}

/** One message field, and the whole transcript request. */
export const EXCHANGE_FIELD_MAX = 32000;
export const EXCHANGE_REQUEST_MAX = 256000;

export function assertExchangeBudget(parts) {
  let total = 0;
  for (const part of parts) {
    const text = String(part ?? '');
    if (text.length > EXCHANGE_FIELD_MAX) {
      throw new ValidationError(`an exchange field exceeds ${EXCHANGE_FIELD_MAX} characters. Nothing was written.`, { code: 'EMET-TRN-001' });
    }
    total += text.length;
  }
  if (total > EXCHANGE_REQUEST_MAX) {
    throw new ValidationError(`this transcript request exceeds ${EXCHANGE_REQUEST_MAX} characters. Nothing was written.`, { code: 'EMET-TRN-002' });
  }
}

/**
 * Save a full session transcript to the transcripts collection.
 * Hardcoded rule: full word-for-word dialog only - no summaries.
 * The caller passes exchanges. The server does not read a file path.
 * Every host writes here, so continuity is shared.
 */
export async function saveTranscript(session_id, session_start, session_end, exchanges = null, channel = null, logger = null) {
  const startTime = Date.now();
  const requestId = logger?._generateRequestId?.() || `req-${Date.now()}`;

  try {
    if (!session_id || typeof session_id !== 'string') {
      throw new ValidationError('session_id must be a non-empty string', { code: 'EMET-TRN-003' });
    }
    if (typeof session_start !== 'number') {
      throw new ValidationError('session_start must be a Unix timestamp (number)', { code: 'EMET-TRN-004' });
    }

    const resolvedChannel = channel || 'claude_project';
    if (!Array.isArray(exchanges) || exchanges.length === 0) {
      throw new ValidationError('exchanges must be a non-empty array', { code: 'EMET-TRN-005' });
    }
    assertExchangeBudget(exchanges.flatMap((ex) => [ex && ex.user_message, ex && ex.assistant_message]));
    const resolvedExchanges = exchanges;
    const transcriptStamp = writerStamp();
    const transcriptDecision = resolvedSourceTag(resolvedChannel);
    const stampedChannel = stampedSource(transcriptDecision, resolvedChannel);
    const transcriptClaim = guardClaimedTag({
      transport: currentActor().transport,
      grant_id: transcriptStamp.grant_id,
      sourceFrom: transcriptDecision.from,
      caller: transcriptDecision.tag,
      tool: 'save_transcript'
    });

    const client = await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 });
    const db = client.db(MONGODB_DB);
    const col = db.collection('transcripts');
    try { await col.createIndex({ 'exchanges.client_id': 1 }, { sparse: true }); } catch { /* an index miss never blocks the write */ }

    const existingCount = await col.countDocuments();
    if (existingCount === 0) {
      await col.insertOne({
        _type: 'architecture_note',
        created_at: new Date(),
        note: 'Full session dialog, stored verbatim. Search by timestamp window.'
      });
    }

    // Verbatim means every word the user said, not every secret they
    // pasted. A masked span is visible in the record as '*****'; the rest of
    // the exchange is untouched. This is the one edit the verbatim rule allows.
    let redactedSpans = 0;
    const scrub = (s) => { const r = redactWithReport(s || ''); redactedSpans += r.hits; return r.text; };

    const sessionDoc = {
      session_id,
      channel: stampedChannel,
      session_start: new Date(session_start * 1000),
      session_end: session_end ? new Date(session_end * 1000) : new Date(),
      exchange_count: resolvedExchanges.length,
      exchanges: resolvedExchanges.map((ex, i) => stampExchange(storedExchange(ex, i, scrub), stampedChannel, transcriptStamp)),
      created_at: new Date()
    };
    if (redactedSpans > 0) sessionDoc.redacted_spans = redactedSpans;
    const timestampsDefaulted = sessionDoc.exchanges.filter(e => e.timestamp_defaulted).length;

    const result = await col.insertOne(sessionDoc);
    await client.close();

    const duration = Date.now() - startTime;
    return {
      success: true,
      session_id,
      channel: stampedChannel,
      inserted_id: result.insertedId.toString(),
      exchange_count: resolvedExchanges.length,
      redacted: redactedSpans,
      grant_id: transcriptStamp.grant_id,
      ...(transcriptClaim.warning ? { claimed_tag_warning: transcriptClaim.warning } : {}),
      ...(timestampsDefaulted > 0 ? { timestamps_defaulted: timestampsDefaulted } : {}),
      performance: { duration_ms: duration }
    };

  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to save session transcript: ${error.message}`, 'save_transcript', { code: 'EMET-DB-019' });
  }
}

/**
 * One exchange as stored, for both transcript doors (save and revise).
 *
 * A missing timestamp is still filled with the save time - the record needs a
 * Date - but it is now MARKED `timestamp_defaulted: true`, so the fill is
 * visible and queryable instead of indistinguishable from an observed time.
 * Found 2026-09-10: two exchanges saved without timestamps read back as if both
 * had happened at the save instant, with nothing to say otherwise. Same
 * principle as the layer door - a missing field is written as a marker, never
 * silently filled - applied to the one path that still filled silently.
 * Semantics otherwise unchanged: a falsy timestamp is treated as absent.
 */
export function storedExchange(ex, i, scrub, now = new Date()) {
  const observed = Boolean(ex.timestamp);
  return {
    exchange_index: ex.exchange_index !== undefined ? ex.exchange_index : i,
    user_message: scrub(ex.user_message),
    assistant_message: scrub(ex.assistant_message),
    timestamp: observed ? new Date(ex.timestamp * 1000) : now,
    ...(observed ? {} : { timestamp_defaulted: true })
  };
}

export function stampExchange(row, source, stamp = writerStamp()) {
  return {
    ...row,
    source: source || setting('SOURCE_TAG') || null,
    person_id: stamp.person_id,
    client_id: stamp.client_id,
    grant_id: stamp.grant_id,
    door: stamp.door
  };
}

/** Store wait for the boot drop list. Tests set EMET_DROP_LIST_TIMEOUT_MS short so a missing store does not stall the suite. */
function dropListTimeoutMs() {
  const n = Number(process.env.EMET_DROP_LIST_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 1500;
}

/** Unhandled drops from the store. Used when the startup cache has no list. */
async function unhandledDropIds() {
  const client = await Promise.race([
    connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: dropListTimeoutMs(), maxPoolSize: 10 }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('unhandled drop list timed out')), dropListTimeoutMs()))
  ]);
  try {
    const open = await client.db(MONGODB_DB).collection('documents')
      .find({ doc_id: { $regex: '^drops/' }, retired: { $ne: true } }, { projection: { doc_id: 1 } })
      .sort({ updated_at: -1 })
      .toArray();
    return open.map((d) => d.doc_id).filter((id) => typeof id === 'string');
  } finally { await client.close(); }
}

/** New York calendar day, the drop-cap boundary. */
function nyDay(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
/**
 * 20/day bucket. Stdio is one bucket for the process. HTTP with no OAuth
 * client stays http:visitor, and a caller-supplied source never moves it.
 * An approval-bound source is 20 per source per New York day. Any other
 * OAuth client is its own bucket.
 */
function dropBucket(clientId, _source) {
  const actor = currentActor();
  if (actor.transport === 'http' || clientId === 'http:visitor' || clientId === null) {
    if (!clientId || clientId === 'http:visitor') return 'http:visitor';
    const bound = boundSourceTag();
    if (bound) return `source:${bound}`;
    return `client:${clientId}`;
  }
  if (!clientId || clientId === 'stdio') return 'stdio';
  const bound = boundSourceTag();
  if (bound) return `source:${bound}`;
  return `client:${clientId}`;
}

/** Drops this open must stamp. Always from the store, so an expired or evicted startup cache cannot stamp an empty list. Never caller input. */
export async function dropsSeenForOpen(load_id) {
  try {
    return await unhandledDropIds();
  } catch (e) {
    const boot = cachedLoad(load_id);
    const cached = boot && Array.isArray(boot.unhandled_drops) ? boot.unhandled_drops.filter((id) => typeof id === 'string') : [];
    if (cached.length) return cached;
    throw new DatabaseError(
      `emet_session_open could not load unhandled drops from the store, so no session was opened: ${e && e.message}. Nothing was stamped.`,
      'emet_session_open'
    , { code: 'EMET-DB-020' });
  }
}

export async function sessionOpen({ slug, load_id } = {}, logger = null, dbManager = null, now = new Date()) {
  const { sessionBaseId, sessionTimeZone, partId, firstUnclosedBase } = await import('./transcript-session.js');
  const { sessionStatus } = await import('./session-graph.js');
  const tz = sessionTimeZone();
  const requested = sessionBaseId(now, slug || 'session', tz.zone);
  // A closed session is never reopened (2026-10-01): a closed id is replaced by
  // the next free <id>-2, -3, ... and the response says so. If the session
  // state cannot be read, nothing is opened - an unchecked id could be a
  // closed one.
  let resolved;
  try {
    resolved = await firstUnclosedBase(requested, (b) => sessionStatus(b, dbManager));
  } catch (e) {
    if (e && e.allClosed) throw new ValidationError('slug', `${e.message} Nothing was opened.`, { code: 'EMET-MEM-016' });
    throw new DatabaseError(`emet_session_open could not check whether ${requested} is already closed, so no session was opened: ${e && e.message}. ` +
      'Call emet_session_open again with the same slug and load_id.', 'emet_session_open', { code: 'EMET-DB-021' });
  }
  const base = resolved.base;
  const session_id = partId(base, 1);
  const suffixed = base !== requested;
  const phrase = (x) => (x.reason === 'closed' ? `${x.id} is already closed` : `${x.id} is ${x.reason}`);
  const notice = suffixed
    ? `${resolved.skipped.map(phrase).join('; ')}, so this session was opened as ${base} instead. ` +
      (resolved.closed.length
        ? 'A closed session is never reopened: nothing was written to it and nothing was merged into it.'
        : 'Nothing was merged into another session.')
    : null;
  logger?.info?.('transcript session open', { session_id, ...(suffixed ? { requested } : {}) });
  const opener = rawActor();
  const session_handle = await subkeyHandleForOpen(opener, base, now);
  let subkeyNotice = null;
  if (session_handle && setting('SUBKEYS') === '1') {
    const { takeOpenNotice } = await import('./subkeys.js');
    subkeyNotice = takeOpenNotice(opener);
  }
  // Startup page completion (2026-10-03). Through dispatch, an open with no
  // load_id or with pages missing is refused before this runs (the
  // startup_pages gate); a direct call is told what was checked.
  const pages = startupPagesCheck(load_id, logger, session_id);
  // Opened with pages missing: a page fetched from now on is recorded as late,
  // under the label the open's lab row carries (the id asked for).
  if (pages && pages.checked && pages.complete === false) {
    try { noteOpenMissing(pages.load_id, requested, pages.missing); } catch { /* never fails the open */ }
  }
  // Server-side, from the stored drop list the board session must see.
  // Never args.drops_seen. A cache miss loads the store. A failed load does
  // not stamp an empty seen-list (that would fail open): the open stands,
  // and a board edit is refused until the list is known.
  let drops_seen = [];
  let drops_unverified = false;
  try {
    drops_seen = await dropsSeenForOpen(load_id);
  } catch (e) {
    drops_seen = null;
    drops_unverified = true;
  }
  const opened = {
    session_id,
    base,
    ...(session_handle ? { session_handle } : {}),
    ...(subkeyNotice ? { session_renewal: subkeyNotice } : {}),
    ...(subkeyNotice && subkeyNotice.wrap_up_notice ? { wrap_up_notice: subkeyNotice.wrap_up_notice } : {}),
    drops_seen,
    ...(drops_unverified ? { drops_unverified: true } : {}),
    next_exchange_index: 1,
    time_zone: tz.zone,
    ...(tz.note ? { time_zone_note: tz.note } : {}),
    ...(suffixed ? {
      suffix_applied: { requested, closed: resolved.closed, skipped: resolved.skipped, opened_as: base, reason: 'closed sessions are never reopened, and a suffixed id is never shared' },
      notice
    } : {}),
    ...(pages ? { startup_pages: pages } : {}),
    instructions:
      (subkeyNotice && subkeyNotice.wrap_up_notice ? `Tell the user: ${subkeyNotice.wrap_up_notice} ` : '') +
      (suffixed ? `Tell the user, in one line: ${notice} ` : '') +
      (pages && pages.notice ? `${pages.notice} ` : '') +
      'After any compaction or summary, re-run emet_initialize for every page and work from HANDOFF and STATE, not from the summary. Before a factual who, what, or whose question, call emet_floor with compact true. The compact floor is FLOOR_REASSERTION in src/floor.js. ' +
      'After EVERY reply, call emet_transcript_append with this session_id, the user message, and your reply. One exchange per call. Do not wait until the session ends. Do not reconstruct earlier turns.'
  };
  if (continuityCurrencyEnabled() || tagHandoffMode() !== 'off') {
    let client;
    try {
      client = await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: 8000, maxPoolSize: 5 });
      const db = client.db(MONGODB_DB);
      if (continuityCurrencyEnabled()) opened.continuity_currency = await loadContinuityCurrency(db);
      if (tagHandoffMode() !== 'off') await attachHandoffView(db, opened, credentialForWrite(null).tag);
    } catch {
      if (continuityCurrencyEnabled()) opened.continuity_currency = continuityCurrencyUnreadable();
    } finally {
      if (client) await client.close();
    }
  }
  return opened;
}

/** Which pages of a startup load were never served (the session graph's startup_pages gate reads it here). */
export function startupPageCompletion(loadId = null) {
  return pageCompletion(loadId);
}

const LOAD_ID_ECHO_MAX = 64;
export const NO_LOAD_ID_NOTICE =
  'Startup pages not checked: no load_id. Pass load_id from your startup pages (startup_page.load_id on every ' +
  'emet_initialize page) to emet_session_open, so the check runs on your own startup.';
/** What emet_session_open says about the startup pages: null when there is nothing to say. Never throws. */
export function startupPagesCheck(loadId, logger = null, sessionId = null, now = Date.now()) {
  // No load_id (2026-10-03): the open is not tied to a startup, so nothing was
  // checked - say so, never stay silent, and never check the latest startup
  // this server built in its place (it may be another host's).
  if (!loadId || (typeof loadId === 'string' && !loadId.trim())) {
    return { load_id: null, checked: false, reason: 'no load_id', notice: NO_LOAD_ID_NOTICE };
  }
  let c;
  try { c = pageCompletion(loadId, now); } catch { return null; }
  if (!c) {
    // A host-supplied id is echoed back capped, so a bogus one cannot bloat the reply.
    let echoed;
    try { echoed = String(loadId); } catch { return null; }
    const cps = Array.from(echoed); // whole characters: never a lone surrogate in the echo
    if (cps.length > LOAD_ID_ECHO_MAX) echoed = `${cps.slice(0, LOAD_ID_ECHO_MAX).join('')}…`;
    return { load_id: echoed, checked: false, reason: 'no record of that startup load on this server in the last 60 minutes (it expired, or the server restarted)' };
  }
  if (c.complete) return { load_id: c.load_id, checked: true, complete: true };
  const list = c.missing.join(', ');
  const notice = `Startup pages ${list} of ${c.of} (load ${c.load_id}) were never fetched, so you are working from part of your memory. ` +
    `Fetch each now with emet_initialize {"page": N, "load_id": "${c.load_id}"} before you rely on memory; if the server says the startup changed, ` +
    'call emet_initialize {} and read every page. This session was opened; nothing was blocked.';
  try { logger?.warn?.('session opened with startup pages missing', { session_id: sessionId, load_id: c.load_id, missing: c.missing, of: c.of }); } catch { /* a failing logger never fails the open */ }
  return { load_id: c.load_id, checked: true, complete: false, of: c.of, served: c.served, missing: c.missing, notice };
}

/** The one-time session handle for a sub-key open. Null when this open did not present a key. Never logged. */
async function subkeyHandleForOpen(actor, base, now) {
  if (!actor || setting('SUBKEYS') !== '1') return null;
  const { takeOpenToken, commitLiveSession } = await import('./subkeys.js');
  if (!takeOpenToken(actor)) return null;
  try {
    return await commitLiveSession(approvalsDeps, actor, base, now);
  } catch (e) {
    if (e && e.attributionRefusal) throw new ValidationError('subkey', e.message, { code: 'EMET-AUTH-028' });
    throw e;
  }
}

function exchangeIndexes(exchanges) {
  if (!Array.isArray(exchanges)) return [];
  const out = [];
  for (const row of exchanges) {
    const n = Number(row && row.exchange_index);
    if (Number.isInteger(n) && n >= 1) out.push(n);
  }
  return out;
}

/** Indexes already stored under other ids of this session. The current part is not included. */
async function exchangeIndexesOnOtherParts(col, sessionId) {
  const { partId, partNumber, baseFromPart } = await import('./transcript-session.js');
  const base = baseFromPart(sessionId);
  const ids = [];
  if (sessionId !== base) ids.push(base);
  const n = partNumber(sessionId);
  for (let i = 1; i < n; i++) {
    const id = partId(base, i);
    if (id !== sessionId) ids.push(id);
  }
  const found = [];
  for (const id of ids) {
    const doc = await col.findOne({ session_id: id, superseded_by: { $in: [null, undefined] } })
      || await col.findOne({ session_id: id });
    found.push(...exchangeIndexes(doc && doc.exchanges));
  }
  return found;
}

function highestExchange(doc) {
  const exchanges = Array.isArray(doc && doc.exchanges) ? doc.exchanges : [];
  let end = null;
  for (const e of exchanges) {
    const n = Number(e && e.exchange_index);
    if (Number.isInteger(n) && n >= 1 && (end === null || n > end)) end = n;
  }
  return end;
}

function mintedPartNumber(id) {
  const m = /_verbatim_part(\d+)$/.exec(String(id || ''));
  return m ? Number(m[1]) : 0;
}

/**
 * The live minted part of `base` (`<base>` or `<base>_verbatim_partN`) whose
 * exchanges end latest. A higher part number breaks a tie. A superseded
 * part is not a candidate: revise_transcript keeps that row and does not
 * edit it. Null when no live minted part remains, or when the store cannot
 * list parts. The caller then inserts at the named id, the same as an
 * append into a session that has no part yet.
 */
async function latestMintedPart(col, base) {
  if (!base || typeof col.find !== 'function') return null;
  const escaped = String(base).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mintedRe = new RegExp(`^${escaped}(_verbatim_part\\d+)?$`);
  const cursor = col.find({ session_id: { $regex: `^${escaped}(_verbatim_part\\d+)?$` } });
  const found = cursor && typeof cursor.toArray === 'function' ? await cursor.toArray() : [];
  const rows = (Array.isArray(found) ? found : []).filter((d) => d && mintedRe.test(String(d.session_id || '')) && !d.superseded_by);
  if (!rows.length) return null;
  return rows.reduce((best, doc) => {
    const bb = highestExchange(best);
    const dd = highestExchange(doc);
    const bestEnd = bb === null ? -1 : bb;
    const docEnd = dd === null ? -1 : dd;
    if (docEnd !== bestEnd) return docEnd > bestEnd ? doc : best;
    return mintedPartNumber(doc.session_id) > mintedPartNumber(best.session_id) ? doc : best;
  });
}

export async function transcriptAppend(args = {}, logger = null) {
  const session_id = args.session_id;
  const user_message = args.user_message;
  const assistant_message = args.assistant_message;
  const exchange_index = args.exchange_index;
  const session_start = args.session_start;
  const channel = args.channel;
  redactWithReport(String(user_message || '') + String(assistant_message || ''));
  if (!session_id || typeof session_id !== 'string') {
    throw new ValidationError('session_id is required', { code: 'EMET-MEM-017' });
  }
  if (typeof user_message !== 'string' || typeof assistant_message !== 'string') {
    throw new ValidationError('user_message and assistant_message must be strings', { code: 'EMET-TRN-006' });
  }
  assertExchangeBudget([user_message, assistant_message]);
  const appendStamp = writerStamp();
  const appendDecision = resolvedSourceTag(channel);
  const stampedChannel = stampedSource(appendDecision, channel || setting('SOURCE_TAG') || null);
  const appendClaim = guardClaimedTag({
    transport: currentActor().transport,
    grant_id: appendStamp.grant_id,
    sourceFrom: appendDecision.from,
    caller: appendDecision.tag || channel,
    tool: 'emet_transcript_append'
  });
  const {
    partId, partNumber, baseFromPart, nextExchangeIndex, shouldStartNewPart, EXCHANGES_PER_PART
  } = await import('./transcript-session.js');

  const client = await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 });
  try {
    const col = client.db(MONGODB_DB).collection('transcripts');
    let part = session_id;
    let live = await col.findOne({ session_id: part, superseded_by: { $in: [null, undefined] } })
      || await col.findOne({ session_id: part });

    // A named id with no row must not open a second document. Continue the
    // part whose exchanges end latest (2026-12-01: exchange 5 named the base
    // id and landed there while exchanges 1-4 were already in _verbatim_part1).
    if (!live) {
      const continued = await latestMintedPart(col, baseFromPart(part));
      if (continued) {
        part = continued.session_id;
        live = continued;
      }
    }

    if (live && shouldStartNewPart(live.exchange_count || (live.exchanges || []).length)) {
      const n = partNumber(part) + 1;
      part = partId(baseFromPart(part), n);
      live = await col.findOne({ session_id: part, superseded_by: { $in: [null, undefined] } });
    }

    const exchanges = (live && live.exchanges) || [];
    const idx = Number.isFinite(exchange_index) ? exchange_index : nextExchangeIndex(exchanges);
    // The presence check and the push are not one write. Two concurrent
    // appends of a new index can both pass this read and both push. That
    // race is pre-existing. This change does not close it.
    if (exchanges.some((e) => Number(e.exchange_index) === idx)) {
      return { session_id: part, exchange_index: idx, already_present: true, exchange_count: exchanges.length };
    }

    const scrub = (s) => redactWithReport(s || '').text;
    const appendClock = clockStamp();
    const row = stampExchange(storedExchange({
      exchange_index: idx,
      user_message,
      assistant_message,
      timestamp: Date.now() / 1000
    }, idx - 1, scrub), stampedChannel, appendStamp);
    row.server_written_local = appendClock.server_written_local;
    const attr = declaredAttribution();
    if (attr && attr.basis === 'subkey' && attr.keyId) {
      row.key_id = attr.keyId;
      row.source_basis = 'subkey';
    }

    // Build 1 (2026-09-27): the first successful append of a session must carry
    // the measured machine line, or say there is no local shell. The rule lived
    // in host instructions and was skipped twice on 2026-09-26. On 2026-11-03
    // the door ran only when the index was 1, so a refused exchange 1 was
    // followed by an accepted exchange 2 and the transcript opened without the
    // line. The check now runs on any append that opens the transcript, and on
    // any append that would become the lowest stored index. Known names come
    // from the user's install notes; with none, the check is reported as not
    // enforced.
    let machineCheck = null;
    const here = exchangeIndexes(exchanges);
    const mightOpen = here.length === 0 || idx < Math.min(...here);
    if (mightOpen) {
      const { machineLineRequired, knownMachinesFromInstallNotes, machineLineCheck } = await import('./lessons-to-checks.js');
      const stored = here.concat(await exchangeIndexesOnOtherParts(col, part));
      if (machineLineRequired(stored, idx)) {
        const { installDoc } = await import('./setup.js');
        const notes = await client.db(MONGODB_DB).collection('documents')
          .findOne({ doc_id: installDoc(), retired: { $ne: true } }, { projection: { content: 1 } });
        machineCheck = machineLineCheck(assistant_message, knownMachinesFromInstallNotes(notes && notes.content));
        if (!machineCheck.ok) throw new ValidationError(machineCheck.reason, { code: 'EMET-MEM-018' });
      }
    }
    const machineLineField = () => (machineCheck
      ? { machine_line: machineCheck.enforced ? `checked: ${machineCheck.matched}` : machineCheck.reason }
      : {});

    if (!live) {
      const start = typeof session_start === 'number' ? session_start : Date.now() / 1000;
      await col.insertOne({
        session_id: part,
        channel: stampedChannel || 'mcp',
        session_start: new Date(start * 1000),
        session_end: new Date(),
        exchange_count: 1,
        exchanges: [row],
        created_at: new Date()
      });
      return {
        session_id: part, exchange_index: idx, exchange_count: 1, rolled: part !== session_id,
        server_time: appendClock.server_time,
        grant_id: appendStamp.grant_id,
        ...(appendClaim.warning ? { claimed_tag_warning: appendClaim.warning } : {}),
        ...machineLineField()
      };
    }

    await col.updateOne(
      { _id: live._id },
      { $push: { exchanges: row }, $inc: { exchange_count: 1 }, $set: { session_end: new Date() } }
    );
    logger?.info?.('transcript append', { session_id: part, exchange_index: idx });
    return {
      session_id: part,
      exchange_index: idx,
      exchange_count: (live.exchange_count || exchanges.length) + 1,
      server_time: appendClock.server_time,
      rolled: part !== session_id,
      next_part_after: EXCHANGES_PER_PART,
      grant_id: appendStamp.grant_id,
      ...(appendClaim.warning ? { claimed_tag_warning: appendClaim.warning } : {}),
      ...machineLineField()
    };
  } finally {
    await client.close();
  }
}

/**
 * Supersede a stored transcript part with a corrected one.
 *
 * Everything else in this store is non-destructive: layer entries supersede,
 * documents version with the prior copy archived. Transcripts had no such path,
 * so a part written with a mispaired or missing exchange could only be annotated
 * from the outside and left standing - which is how a record ends up complete in
 * shape and wrong in content.
 *
 * This does NOT edit or delete. It writes a NEW document under the same
 * session_id carrying an incremented revision and a pointer to its parent, and
 * marks the parent superseded. Both remain readable; readers take the live one.
 * The reason is REQUIRED - a correction with no stated cause is a silent rewrite
 * wearing a version number, and the point of keeping the parent is that someone
 * can see what changed and why.
 */
export async function reviseTranscript(session_id, exchanges, reason, session_start = null, session_end = null, channel = null, logger = null) {
  const startTime = Date.now();
  try {
    if (!session_id || typeof session_id !== 'string')
      throw new ValidationError('session_id must be a non-empty string', { code: 'EMET-TRN-003' });
    if (!Array.isArray(exchanges) || exchanges.length === 0)
      throw new ValidationError('exchanges must be a non-empty array - a revision replaces the whole part, not a field within it', { code: 'EMET-TRN-007' });
    if (!reason || typeof reason !== 'string' || reason.trim().length < 10)
      throw new ValidationError('reason is required and must describe what was wrong - at least 10 characters. An unexplained correction is a silent rewrite.', { code: 'EMET-TRN-008' });
    const reviseStamp = writerStamp();
    const reviseDecision = resolvedSourceTag(channel);
    const reviseClaim = guardClaimedTag({
      transport: currentActor().transport,
      grant_id: reviseStamp.grant_id,
      sourceFrom: reviseDecision.from,
      caller: reviseDecision.tag || channel,
      tool: 'revise_transcript'
    });

    const client = await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 });
    const db = client.db(MONGODB_DB);
    const col = db.collection('transcripts');

    // The live document is the one nothing supersedes.
    const parent = await col.findOne({ session_id, superseded_by: { $in: [null, undefined] } })
      || await col.findOne({ session_id });
    if (!parent) {
      await client.close();
      throw new ValidationError(`No transcript found under session_id "${session_id}". Use save_transcript to write a new part; revise_transcript only corrects one that exists.`, { code: 'EMET-TRN-009' });
    }

    const revision = (typeof parent.revision === 'number' ? parent.revision : 1) + 1;
    let redactedSpans = 0;
    const scrub = (s) => { const r = redactWithReport(s || ''); redactedSpans += r.hits; return r.text; };
    const revised = {
      session_id,
      channel: channel || parent.channel || null,
      session_start: session_start ? new Date(session_start * 1000) : parent.session_start,
      session_end: session_end ? new Date(session_end * 1000) : parent.session_end,
      exchange_count: exchanges.length,
      exchanges: exchanges.map((ex, i) => stampExchange(storedExchange(ex, i, scrub), channel || parent.channel, reviseStamp)),
      ...(redactedSpans > 0 ? { redacted_spans: redactedSpans } : {}),
      revision,
      supersedes: parent._id,
      superseded_by: null,
      revision_reason: reason.trim(),
      revised_at: new Date(),
      created_at: new Date()
    };

    const result = await col.insertOne(revised);
    const reviseGrant = reviseStamp.grant_id;
    await col.updateOne({ _id: parent._id }, { $set: { superseded_by: result.insertedId, superseded_grant_id: reviseGrant } });

    // Read back rather than trust the write, and confirm the parent survived -
    // a supersession that lost the original would be a deletion with extra steps.
    const stored = await col.findOne({ _id: result.insertedId });
    const parentAfter = await col.findOne({ _id: parent._id });
    await client.close();

    const verified = Boolean(stored)
      && stored.exchange_count === exchanges.length
      && Array.isArray(stored.exchanges)
      && stored.exchanges.length === exchanges.length
      && Boolean(parentAfter)
      && String(parentAfter.superseded_by) === String(result.insertedId);

    return {
      success: true,
      verified,
      session_id,
      revision,
      inserted_id: result.insertedId.toString(),
      supersedes_id: parent._id.toString(),
      parent_retained: Boolean(parentAfter),
      parent_marked_superseded: Boolean(parentAfter && parentAfter.superseded_by),
      exchange_count: exchanges.length,
      ...(revised.exchanges.some(e => e.timestamp_defaulted)
        ? { timestamps_defaulted: revised.exchanges.filter(e => e.timestamp_defaulted).length } : {}),
      previous_exchange_count: parent.exchange_count ?? null,
      redacted: redactedSpans,
      grant_id: reviseStamp.grant_id,
      ...(reviseClaim.warning ? { claimed_tag_warning: reviseClaim.warning } : {}),
      revision_reason: reason.trim(),
      note: verified
        ? 'The prior version is retained and marked superseded. Readers take the revision; the original stays auditable.'
        : 'Write completed but read-back did not confirm. Do not report this as corrected - check the collection.',
      performance: { duration_ms: Date.now() - startTime }
    };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to revise transcript: ${error.message}`, 'revise_transcript', { code: 'EMET-DB-022' });
  }
}

// ============================================
// DOCUMENT STORE - versioned continuity documents
// Added 2026-07-18: HANDOFF/STATE/threads/bootstrap served interface-independently
// ============================================

async function _docsClient() {
  const client = await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 });
  const db = client.db(MONGODB_DB);
  const col = db.collection('documents');
  const hist = db.collection('documents_history');
  if (!docIndexesReady) {
    try {
      await col.createIndex({ person_id: 1 }, { sparse: true });
      await col.createIndex({ client_id: 1 }, { sparse: true });
      await hist.createIndex({ person_id: 1 }, { sparse: true });
      await hist.createIndex({ client_id: 1 }, { sparse: true });
      docIndexesReady = true;
    } catch { /* an index miss never blocks the write */ }
  }
  return { client, col, hist };
}
let docIndexesReady = false;

/**
 * The default page for a read_doc TOOL call, in bytes (2026-09-26; bytes and
 * 18,000 since 2026-10-03). A host that caps tool output returned a
 * 69,000-character board as an overflow file rather than as the board, and a
 * host with no file fallback would simply lose it. Hosts cap the result they
 * RECEIVE (commonly 20,000 bytes), and that is the page as JSON text - every
 * newline, quote and backslash costs a byte more there - plus the envelope
 * (sha256, version, conformance, the page note). So a page is cut where its
 * JSON-escaped bytes plus READ_DOC_ENVELOPE_SPARE would pass the limit. The
 * tool pages at this size unless the caller asks otherwise; `limit: 0` returns
 * the whole document. Internal callers pass no page and always get the whole
 * document - patch_doc and friends must never operate on a slice.
 */
export const READ_DOC_PAGE_DEFAULT = Number(setting('READ_DOC_PAGE', 18000)) || 18000;

/** Bytes of a page's limit kept for the read_doc result's envelope (2026-10-03). */
export const READ_DOC_ENVELOPE_SPARE = 1500;

/** The bytes a string takes as JSON text, quotes included: what a host receives for it. */
export function jsonEscapedBytes(s) {
  return Buffer.byteLength(JSON.stringify(s), 'utf8');
}

/** UTF-8 length of one code point (a lone surrogate encodes as U+FFFD: 3 bytes). */
function utf8Length(cp) {
  return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
}

/** JSON-escaped length of one code point, as JSON.stringify writes it (a lone surrogate is \uXXXX: 6 bytes). */
function jsonLength(cp) {
  if (cp === 0x22 || cp === 0x5c || cp === 0x08 || cp === 0x09 || cp === 0x0a || cp === 0x0c || cp === 0x0d) return 2;
  if (cp < 0x20) return 6;
  if (cp >= 0xd800 && cp <= 0xdfff) return 6;
  return utf8Length(cp);
}

/**
 * Cut one page from a document's content. Returns the content and, when the
 * page is not the whole document, a `page` block saying where it sits.
 *
 * `offset`, `next_offset`, `returned` and `size` are UTF-8 BYTES of the whole
 * document. `limit` bounds what the host receives: a page ends before its
 * JSON-escaped bytes (jsonEscapedBytes, quotes included) plus
 * READ_DOC_ENVELOPE_SPARE would pass `limit`; `returned_escaped` is that
 * escaped size. A page never splits a character (a code point), and
 * `next_offset` is always the byte where the next character starts. An `offset` that falls inside a character is moved back to
 * that character's first byte, so nothing is skipped. A `limit` smaller than
 * the character at `offset` still returns that one character, so paging always
 * moves forward. Joining the pages in order gives back the document exactly.
 */
export function pageContent(full, offset = 0, limit = null) {
  const text = String(full ?? '');
  const n = text.length;
  const unitsAt = (i) => {
    const cp = text.codePointAt(i);
    return { bytes: utf8Length(cp), json: jsonLength(cp), units: cp > 0xffff ? 2 : 1 };
  };
  let size = 0;
  for (let i = 0; i < n;) { const c = unitsAt(i); size += c.bytes; i += c.units; }
  const want = Math.max(0, Math.min(Number(offset) || 0, size));
  const lim = limit === null || limit === undefined ? 0 : Math.max(0, Number(limit) || 0);
  // Start: the first byte of the character holding byte `want`.
  let i = 0; let start = 0;
  while (i < n) { const c = unitsAt(i); if (start + c.bytes > want) break; start += c.bytes; i += c.units; }
  // End: the last whole character whose JSON-escaped page, plus the envelope
  // spare, stays within `lim` (at least one character, so paging moves forward).
  let j = i; let end = start;
  if (lim === 0) { j = n; end = size; } else {
    let escaped = 2; // the quotes
    while (j < n) {
      const c = unitsAt(j);
      if (escaped + c.json + READ_DOC_ENVELOPE_SPARE > lim && j > i) break;
      escaped += c.json; end += c.bytes; j += c.units;
    }
  }
  const content = text.slice(i, j);
  if (start === 0 && end === size) return { content, page: null };
  return {
    content,
    page: {
      unit: 'bytes',
      size_unit: 'bytes',
      offset: start,
      returned: end - start,
      returned_escaped: jsonEscapedBytes(content),
      envelope_spare: READ_DOC_ENVELOPE_SPARE,
      size,
      size_bytes: size,
      next_offset: end < size ? end : null,
      note: end < size
        ? 'Partial: this is one page of the document. Call read_doc again with offset = next_offset for the rest, and pass expected_version (this result\'s version) so a change between pages is refused rather than mixed. sha256 is the WHOLE document\'s digest.'
        : 'Final page. sha256 is the WHOLE document\'s digest.'
    }
  };
}

/**
 * The version pin for a paged read (2026-10-03). A caller reading page 2 onward
 * passes the `version` (or `sha256`) its first page returned; if the document
 * was rewritten in between, the read is refused, so pages of two versions are
 * never joined. A shipped guide has no version: pin it by sha256. Throws a
 * ValidationError naming what changed; returns nothing when the pin holds.
 */
export function checkReadPin(doc_id, current, opts = {}) {
  const wantV = opts.expected_version;
  const wantS = opts.expected_sha256;
  const hasV = wantV !== undefined && wantV !== null && wantV !== '';
  const hasS = typeof wantS === 'string' && wantS.trim() !== '';
  if (!hasV && !hasS) return;
  if (hasV && !(Number.isInteger(Number(wantV)) && Number(wantV) >= 1)) {
    throw new ValidationError('expected_version', 'expected_version is the whole-number `version` an earlier page of this document returned.', { code: 'EMET-DOC-004' });
  }
  const vChanged = hasV && current.version !== undefined && current.version !== null && Number(wantV) !== Number(current.version);
  const sChanged = hasS && String(current.sha256 || '').toLowerCase() !== wantS.trim().toLowerCase();
  if (!vChanged && !sChanged) return;
  const was = [hasV ? `version ${Number(wantV)}` : null, hasS ? `sha256 ${wantS.trim().slice(0, 12)}...` : null].filter(Boolean).join(', ');
  const now = [current.version !== undefined && current.version !== null ? `version ${current.version}` : null,
    current.sha256 ? `sha256 ${String(current.sha256).slice(0, 12)}...` : null].filter(Boolean).join(', ');
  throw new ValidationError('expected_version',
    `${doc_id}: document changed - restart from offset 0. You read earlier pages of ${was}; it is now ${now}. ` +
    'Pages of two versions are never joined, so nothing was returned. Call read_doc again with offset 0 and no expected_version, ' +
    'discard the pages you already have, and read every page of the new version.', { code: 'EMET-DOC-005' });
}

/** On integrity false. The body stays in the result. */
const BODY_MISMATCH_NOTE = 'The stored sha256 does not match the document body. The body is returned and flagged.';

const RETIRED_DOC_NOTE = 'This document is marked OBSOLETE. It is retained in full and readable, but it is not current - do not act on it as live state.';

/** Page note for a stored document. integrity is of the whole body, not the page. Shipped guides keep pageContent's note. */
function stampReadDocIntegrityPage(page) {
  if (!page) return null;
  const clause = 'integrity is the whole body checked against that digest.';
  if (String(page.note || '').includes(clause)) return page;
  return { ...page, note: `${page.note} ${clause}` };
}

/**
 * A tool limit is a whole number of bytes, or omitted. Zero means the whole
 * result. A negative number, NaN, or a value that is not a number is refused.
 */
function readPageLimit(limit) {
  if (limit === undefined || limit === null) return null;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 0) {
    throw new ValidationError('limit',
      'limit is a whole number of bytes, zero or greater. Zero returns the whole result. A negative number, NaN, or a value that is not a number is refused, and nothing was returned.',
      { code: 'EMET-DOC-081' });
  }
  return limit;
}

/** A pin that is present and not text is not a pin. Refusing it is the only way it cannot be skipped. */
function refuseBadSha(value) {
  if (value === undefined || value === null) return;
  if (typeof value !== 'string') {
    throw new ValidationError('expected_sha256',
      'expected_sha256 is the hex digest an earlier page returned. A value that is not text is refused, and nothing was returned.',
      { code: 'EMET-DOC-082' });
  }
}

export async function readDoc(doc_id, logger = null, opts = {}) {
  try {
    if (!doc_id || typeof doc_id !== 'string') throw new ValidationError('doc_id must be a non-empty string', { code: 'EMET-DOC-001' });
    const limit = readPageLimit(opts.limit);
    refuseBadSha(opts.expected_sha256);
    const guide = readShippedGuide(doc_id);
    if (guide) {
      checkReadPin(doc_id, guide, opts);
      const { content, page } = pageContent(guide.content, opts.offset ?? 0, limit);
      return { ...guide, content, size_unit: 'characters', size_bytes: Buffer.byteLength(guide.content, 'utf8'), ...(page ? { page } : {}) };
    }
    const { client, col } = await _docsClient();
    try {
      const doc = await col.findOne({ doc_id });
      if (!doc) throw new ValidationError(`Document not found: ${doc_id}`, { code: 'EMET-DOC-002' });
      checkReadPin(doc_id, doc, opts);
      // Whole stored body, before the page is cut. integrityOf is the layer
      // check: true, false, or 'unattested'. A mismatch is returned and marked.
      const integrity = integrityOf(doc);
      const { content, page } = pageContent(doc.content, opts.offset ?? 0, limit);
      const stamped = stampReadDocIntegrityPage(page);
      // A retired document is still returned in full. A body that does not
      // match its digest is marked the same way, and still returned.
      const notes = [];
      if (doc.retired === true) notes.push(RETIRED_DOC_NOTE);
      if (integrity === false) notes.push(BODY_MISMATCH_NOTE);
      return { doc_id: doc.doc_id, content, sha256: doc.sha256, version: doc.version,
               server_written_local: doc.server_written_local ?? null,
               updated_at: doc.updated_at, updated_by: doc.updated_by || null,
               client_id: doc.client_id || null, grant_id: doc.grant_id || null, door: doc.door || null, session_id: doc.session_id || null,
               ...(doc.key_id ? { key_id: doc.key_id } : {}),
               ...(doc.source_basis ? { source_basis: doc.source_basis } : {}),
               path_hint: doc.path_hint || null, size: doc.content.length,
               size_unit: 'characters', size_bytes: Buffer.byteLength(doc.content, 'utf8'),
               ...(stamped ? { page: stamped } : {}),
               // The conformance verdict travels with the document the same way
               // `integrity` travels with a layer row: a reader is told what the
               // record knows about itself rather than having to ask separately.
               // null on documents written before validation existed - a dated
               // boundary, not a defect.
               conformance: doc.conformance || null,
               integrity,
               signed: signatureIntegrityOf(doc, setting('SIGNING_KEY') || null),
               ...(notes.length ? { note: notes.join(' ') } : {}),
               ...(doc.retired === true ? {
                 retired: true, retired_at: doc.retired_at || null,
                 retired_by: doc.retired_by || null,
                 retired_reason: doc.retired_reason || null
               } : {}) };
    } finally { await client.close(); }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to read document: ${error.message}`, 'read_doc', { code: 'EMET-DB-023' });
  }
}

/** JSON size of an array of plain rows, brackets and commas included. */
function jsonArrayBytes(items) {
  let n = 2;
  for (let i = 0; i < items.length; i++) {
    if (i) n += 1;
    n += Buffer.byteLength(JSON.stringify(items[i]), 'utf8');
  }
  return n;
}

/** The page note for a retained revision. sha256 and size describe the whole revision. */
function stampHistoryPage(page, hasIntegrity) {
  if (!page) return null;
  const whole = hasIntegrity
    ? 'sha256, size, and integrity describe the WHOLE revision.'
    : 'sha256 and size describe the WHOLE revision.';
  const note = page.next_offset != null
    ? 'Partial: this is one page of the retained revision. Call read_doc_history again with the same version and offset = next_offset, and pass expected_sha256 (this result\'s sha256) so a change between pages is refused rather than mixed. ' + whole
    : 'Final page. ' + whole;
  return { ...page, size_unit: 'bytes', note };
}

function checkHistoryPin(doc_id, version, sha256, opts) {
  const wantS = opts && opts.expected_sha256;
  const hasS = typeof wantS === 'string' && wantS.trim() !== '';
  if (!hasS) return;
  const stored = String(sha256 || '');
  if (stored.toLowerCase() === wantS.trim().toLowerCase()) return;
  const was = `sha256 ${wantS.trim().slice(0, 12)}...`;
  const now = stored ? `sha256 ${stored.slice(0, 12)}...` : 'unattested';
  throw new ValidationError('expected_sha256',
    `${doc_id} version ${version}: document changed - restart from offset 0. You read earlier pages of ${was}; this revision is now ${now}. ` +
    'Pages of two digests are never joined, so nothing was returned. Call read_doc_history again with this version, offset 0, and no expected_sha256, ' +
    'discard the pages you already have, and read every page of the revision now retained.',
    { code: 'EMET-DOC-005' });
}

/** Consecutive retained rows that share a version number. A group is never split across pages. */
function retainedGroups(rows) {
  const groups = [];
  let index = 0;
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.rows[0].version === row.version) last.rows.push(row);
    else groups.push({ start: index, rows: [row] });
    index++;
  }
  return groups;
}

/**
 * One page of a retained-revision list. `after` is the version the previous
 * page ended on. `offset` is a revision index when `after` is 0. An index
 * inside a version group moves back to that group's first row.
 */
function pageRetainedList(rows, after, limit, offset = 0) {
  const groups = retainedGroups(rows);
  let startIndex = 0;
  if (after > 0) {
    const hit = groups.find((group) => Number(group.rows[0].version) > after);
    startIndex = hit ? hit.start : rows.length;
  } else if (offset > 0) {
    const hit = groups.find((group) => offset >= group.start && offset < group.start + group.rows.length);
    startIndex = hit ? hit.start : offset;
  }
  const tail = groups.filter((group) => group.start >= startIndex);
  const lim = limit === null || limit === undefined ? 0 : Math.max(0, Number(limit) || 0);
  let chosen = [];
  if (lim === 0) {
    for (const group of tail) chosen.push(...group.rows);
  } else {
    for (const group of tail) {
      const trial = chosen.concat(group.rows);
      if (jsonArrayBytes(trial) + READ_DOC_ENVELOPE_SPARE > lim && chosen.length > 0) break;
      chosen = trial;
    }
  }
  const restCount = tail.reduce((n, group) => n + group.rows.length, 0);
  const more = chosen.length < restCount;
  if (!more && after === 0 && startIndex === 0) return { rows: chosen, page: null };
  const last = chosen.length ? Number(chosen[chosen.length - 1].version) : after;
  const escaped = jsonArrayBytes(chosen);
  const nextOffset = more ? startIndex + chosen.length : null;
  return {
    rows: chosen,
    page: {
      unit: 'bytes',
      offset: startIndex,
      after_version: after,
      returned: escaped,
      returned_rows: chosen.length,
      returned_escaped: escaped,
      envelope_spare: READ_DOC_ENVELOPE_SPARE,
      retained_count: rows.length,
      total_versions: rows.length,
      has_more: more,
      next_offset: nextOffset,
      next_after_version: more ? last : null,
      note: more
        ? 'Partial: this is one page of the retained list. Call read_doc_history again with offset = next_offset, or with after_version = next_after_version, and no version. offset is a revision index, in version order, not a byte offset. total_versions is the number of retained revision rows. Rows that share a version number stay on one page.'
        : 'Final page. total_versions is the number of retained revision rows.'
    }
  };
}

function afterVersionOf(opts) {
  const after = opts && opts.after_version;
  if (after === undefined || after === null || after === '') return 0;
  if (!Number.isInteger(after) || after < 0) {
    throw new ValidationError('after_version',
      'after_version is the whole-number version the previous page of this list ended on. Pass page.next_after_version, or omit it to start at the first retained revision.',
      { code: 'EMET-DOC-006' });
  }
  return after;
}

/** Revision index for a history list. A byte offset belongs to a versioned read. */
function listOffsetOf(opts) {
  const offset = opts && opts.offset;
  if (offset === undefined || offset === null || offset === '') return 0;
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) {
    throw new ValidationError('offset',
      'offset is a whole number of retained revisions, zero or greater, when no version is given. Zero starts at the first retained revision. A negative number, NaN, or a value that is not a number is refused, and nothing was returned.',
      { code: 'EMET-DOC-091' });
  }
  return offset;
}

/**
 * Read a retained revision of a document, or list the revisions retained.
 * A direct call that passes no page returns the whole revision and the whole
 * list. The tool pages a long list and a long revision. Read-only.
 */
export async function readDocHistory(doc_id, version = null, logger = null, opts = {}) {
  try {
    if (!doc_id || typeof doc_id !== 'string') throw new ValidationError('doc_id must be a non-empty string', { code: 'EMET-DOC-001' });
    if (version !== null && version !== undefined && (!Number.isInteger(version) || version < 1)) throw new ValidationError('version must be a positive integer', { code: 'EMET-DOC-006' });
    const limit = readPageLimit(opts.limit);
    refuseBadSha(opts.expected_sha256);
    const listing = version === null || version === undefined;
    const after = listing ? afterVersionOf(opts) : 0;
    const listOffset = listing ? listOffsetOf(opts) : 0;
    if (listing && after > 0 && listOffset > 0) {
      throw new ValidationError('offset',
        'Pass offset or after_version, not both. offset is a revision index into the retained list. after_version is the version the previous page ended on. Nothing was returned.',
        { code: 'EMET-DOC-091' });
    }
    const { client, col, hist } = await _docsClient();
    try {
      const current = await col.findOne({ doc_id });
      if (listing) {
        const retained = await hist.find({ doc_id }, { projection: { content: 0 } }).sort({ version: 1 }).toArray();
        const rows = retained.map(r => ({ version: r.version, sha256: r.sha256 || null, size: r.size ?? null,
          updated_at: r.updated_at || null, updated_by: r.updated_by || null,
          ...(typeof r.server_written_local === 'string' && r.server_written_local ? { server_written_local: r.server_written_local } : {}),
          client_id: r.client_id || null, grant_id: r.grant_id || null, door: r.door || null, session_id: r.session_id || null, archived_at: r.archived_at || null,
          ...(r.key_id ? { key_id: r.key_id } : {}),
          ...(r.source_basis ? { source_basis: r.source_basis } : {}),
          conformance: r.conformance ? r.conformance.verdict : null }));
        if (listOffset > 0 && listOffset >= rows.length) {
          const noun = rows.length === 1 ? 'revision' : 'revisions';
          throw new ValidationError('offset',
            `${doc_id}: offset ${listOffset} is past the retained list (${rows.length} ${noun}). Nothing was returned.`,
            { code: 'EMET-DOC-091' });
        }
        const paged = pageRetainedList(rows, after, limit, listOffset);
        return { doc_id, current_version: current ? current.version : null, retained_count: rows.length, retained: paged.rows,
                 ...(paged.page ? { page: paged.page } : {}),
                 note: current ? null : 'No current document by this id; only retained revisions, if any.' };
      }
      if (current && current.version === version) {
        const full = current.content;
        const integrity = integrityOf(current);
        checkHistoryPin(doc_id, version, current.sha256, opts);
        const paged = pageContent(full, opts.offset ?? 0, limit);
        const page = stampHistoryPage(paged.page, true);
        return { doc_id, version, is_current: true, content: paged.content, ...(page ? { page } : {}), sha256: current.sha256, size: full.length,
                 size_unit: 'characters', size_bytes: Buffer.byteLength(full, 'utf8'),
                 server_written_local: current.server_written_local ?? null,
                 updated_at: current.updated_at, updated_by: current.updated_by || null,
                 client_id: current.client_id || null, grant_id: current.grant_id || null, door: current.door || null, session_id: current.session_id || null,
                 ...(current.key_id ? { key_id: current.key_id } : {}),
                 ...(current.source_basis ? { source_basis: current.source_basis } : {}),
                 conformance: current.conformance || null,
                 integrity,
                 ...(integrity === false ? { note: BODY_MISMATCH_NOTE } : {}) };
      }
      const row = await hist.find({ doc_id, version }).sort({ archived_at: -1 }).limit(1).next();
      if (!row) throw new ValidationError(`No retained revision ${version} of ${doc_id}`, { code: 'EMET-DOC-003' });
      const full = row.content;
      const integrity = integrityOf(row);
      checkHistoryPin(doc_id, version, row.sha256 || null, opts);
      const paged = pageContent(full, opts.offset ?? 0, limit);
      const page = stampHistoryPage(paged.page, true);
      return { doc_id, version, is_current: false, content: paged.content, ...(page ? { page } : {}), sha256: row.sha256 || null, size: full.length,
               size_unit: 'characters', size_bytes: Buffer.byteLength(full, 'utf8'),
               server_written_local: row.server_written_local ?? null,
               updated_at: row.updated_at || null, updated_by: row.updated_by || null, archived_at: row.archived_at || null,
               client_id: row.client_id || null, grant_id: row.grant_id || null, door: row.door || null, session_id: row.session_id || null,
               ...(row.key_id ? { key_id: row.key_id } : {}),
               ...(row.source_basis ? { source_basis: row.source_basis } : {}),
               conformance: row.conformance || null,
               integrity,
               ...(integrity === false ? { note: BODY_MISMATCH_NOTE } : {}) };
    } finally { await client.close(); }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to read document history: ${error.message}`, 'read_doc_history', { code: 'EMET-DB-024' });
  }
}

/**
 * Records are superseded, never amended (2026-09-26, the owner: "enforce
 * supersession ISO practices"). ISO 9001 7.5.3 / ISO 13485 4.2.5 separate
 * DOCUMENTS, which are revised under control, from RECORDS, which are evidence
 * of what happened and are not altered. The handoff is a record: it attests to
 * one session's close. So:
 *   - patch_doc is refused on a record - no in-place amendment;
 *   - a new revision goes through write_doc WHOLE and must name the revision it
 *     supersedes (`supersedes`), which must be the one currently in force;
 *   - the prior revision is retained in documents_history and marked obsolete
 *     there (superseded_by_version), as it is for every document.
 * The record set is the handoff plus any ids in EMET_RECORD_DOCS (comma-list).
 */
export function recordDocIds() {
  const extra = String(setting('RECORD_DOCS', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
  return [setting('HANDOFF_DOC', 'HANDOFF.md'), ...extra];
}
export function isRecordDoc(doc_id) {
  return recordDocIds().includes(doc_id);
}
/** Every document that is not a record, a drop, or a shipped copy. */
export function isWorkingDoc(doc_id) {
  return !isRecordDoc(doc_id) && !isDropDoc(doc_id) && !isGovernedByShippedCopy(doc_id);
}
function stateDoc() {
  return setting('STATE_DOC', 'STATE.md');
}
function _refuseRecordAmendment(doc_id, tool) {
  if (isRecordDoc(doc_id) || (tagHandoffMode() !== 'off' && isTagHandoffDoc(doc_id))) {
    throw new ValidationError(
      `${tool}: ${doc_id} is a record. Records are superseded, not amended (ISO 9001 7.5.3 / 13485 4.2.5). ` +
      `Issue a new revision with write_doc - the whole record, with \`supersedes\` set to the version now in force. ` +
      `The prior revision is retained and marked obsolete. Nothing was changed.`
    , { code: 'EMET-DOC-007' });
  }
}

/**
 * The main records are the hub's (C1, 2026-10-01; review note section
 * 3.5). write_doc and patch_doc refuse the main HANDOFF.md or STATE.md when the
 * write's source is a bot tag (legacy-compat: bots/<tag>/HANDOFF.md listed in
 * EMET_RECORD_DOCS is the switch, not the handoff), and nothing is written. So do the other doors that can
 * change a main record (Reviewer's F1 on PR 2): retire_doc, rename_doc (from
 * or onto one) and accept_nonconformance - retire and rename set retired_by,
 * not updated_by, so the close alone could not see them. The source is the one the door
 * stamps as updated_by: the caller's, else EMET_SOURCE_TAG. A records rule like
 * the record-amendment refusal above, so it applies in every graph mode.
 *
 * Two further guards on the same doors (2026-10-01, the owner's 4:17 PM approval to
 * make the bot tags fully functional; Reviewer's review of PR 3):
 *   - REGISTERED HOSTS ONLY on the main records. With a source registry
 *     configured (EMET_SOURCE_TAGS, parsed as save_to_layer parses it), the
 *     main handoff and board take writes only from a registered tag. An
 *     unlisted or misspelled bot tag, a write naming no source (which falls
 *     back to EMET_SOURCE_TAG), and cloud-scheduled-* runs are refused - the
 *     transcript registry's cloud-scheduled exception is deliberately not
 *     copied: unattended runs do not write the hub's records. With no registry
 *     (a fresh install) nothing changes.
 *   - EACH BOT IN ITS OWN DIRECTORY. A bot tag writes under bots/ only inside
 *     bots/<its own tag>/: not another bot's handoff, not bots/ROSTER.md.
 *     Hosts (the hub) keep writing anywhere under bots/.
 */
export function sourceRegistry() {
  // The list requireRegisteredSource reads. Approved tags count once a
  // registry exists. A fresh install with no registry stays open.
  return registeredSourceTags();
}

/**
 * Attribution v2 (Tester A3): a declared tag never gains rights beyond the login's
 * tag. A guard is run for every tag returned here and the write must pass all.
 */
export function rightsTags(tag) {
  const d = declaredAttribution();
  if (d && d.basis === 'subkey' && d.effective && tag === d.effective && d.login && d.login !== tag) return [tag, d.login];
  if (d && d.declared && tag === d.declared && d.login && d.login !== tag) return [tag, d.login];
  return [tag];
}

/**
 * The tag a write is stamped with.
 * `from: 'bound'` — HTTP, the tag stored at approval. The caller's tag is ignored.
 * `from: 'legacy'` — HTTP, the token has no bound tag. The caller's tag is kept
 * only when it is an exact member of EMET_SOURCE_TAGS. An empty registry has no
 * members, so the tag stays unset.
 * `from: 'caller'` — stdio. The caller tag is returned as given; saveMemory may
 * still apply EMET_SOURCE_TAG when it is empty.
 */
export function resolvedSourceTag(caller) {
  const bound = boundSourceTag();
  const tag = typeof caller === 'string' ? caller.trim() : '';
  if (bound === undefined) return { tag: tag || null, from: 'caller' };
  const actor = boundHostActor();
  if (boundHostCredentialOverrides(actor, tag)) {
    const sub = actor.subkeySession === true && isBoundHostTag(actor.subkeyTag);
    return {
      tag: CLAIM_TAG,
      from: sub ? 'subkey' : 'credential',
      login: bound || null,
      ...(sub && actor.subkeyId ? { key_id: actor.subkeyId } : {})
    };
  }
  if (boundHostClaimOnSharedLogin(actor, tag)) return { tag: null, from: 'bound-door', login: bound || null };
  // Attribution v2: the per-request tag decided by attribution.preflight is the
  // stamp (declared, or generated for a login with none). Rights stay the
  // login's: see rightsTags().
  const d = declaredAttribution();
  if (d && d.basis === 'subkey' && d.effective) return { tag: d.effective, from: 'subkey', login: bound || null, key_id: d.keyId || null };
  if (d && d.declared && d.basis === 'declared' && tag === d.declared) return { tag, from: 'declared', login: bound || null };
  if (typeof bound === 'string' && bound) return { tag: bound, from: 'bound' };
  if (tag && sourceRegistry().includes(tag)) return { tag, from: 'legacy' };
  if (d && d.basis === 'auto' && d.declared) return { tag: d.declared, from: 'auto' };
  return { tag: null, from: 'legacy' };
}

/** A BOUND credential stamp replaces a forged hub-login string. A door claim throws. */
function stampedSource(decision, fallback) {
  if (decision && decision.from === 'bound-door') refuseBoundHostDoor(boundHostActor());
  if (decision && (decision.from === 'credential' || (decision.from === 'subkey' && isBoundHostTag(decision.tag)))) return decision.tag;
  return fallback;
}

/** The tag a write will store, and the basis that chose it. */
export function sourceStamp(caller, fallback) {
  const decision = resolvedSourceTag(caller);
  return { tag: stampedSource(decision, fallback), from: decision.from };
}

async function condenseMemoryDoor(options) {
  if (options && options.dbManager && typeof options.dbManager.insertMemory === 'function') return options.dbManager;
  const { EmetDatabase } = await import('./database.js');
  const manager = new EmetDatabase();
  await manager.ensureClient();
  return manager;
}

// Look-alike doc ids (Tester's recheck d1-d5, 2026-10-02): a `.` or `..` segment,
// a leading `/`, or a `bots/` prefix in the wrong case would let a write pass
// the prefix checks below while naming a record they are meant to fence (d1:
// bots/tester-bot/../intake-bot/HANDOFF.md passed the own-dir check). Doc
// ids are flat strings, never resolved as paths, so these shapes are refused
// outright, before any guard, on every door that calls this.
//
// Hardening (Reviewer's scope on the doc-id fix, 2026-10-02): also refused are
// control and invisible-format characters (\p{Cc}, \p{Cf}) anywhere; leading or
// trailing whitespace on the id or on any segment; a backslash; the `/`, `.`/`..`
// and `bots/` checks run on the NFKC form too (so full-width dots and slashes,
// the two-dot leader and full-width letters fold first); a first segment that
// folds to `bots` must be exactly the ASCII `bots`; and a case or Unicode variant
// of a main-record id (HANDOFF.md -> handoff.md). No confusables table: a
// Cyrillic look-alike is a different id and falls to the ordinary guards. `%2e`
// is not decoded: ids are never URL-decoded, so it is just three characters.
const FOLD = (s) => s.normalize('NFKC').toLowerCase();
export function lookalikeDocIdReason(doc_id) {
  if (typeof doc_id !== 'string') return null;
  if (/[\p{Cc}\p{Cf}]/u.test(doc_id)) return 'has a control or invisible formatting character';
  if (doc_id.includes('\\')) return 'has a backslash';
  if (doc_id !== doc_id.trim() || doc_id.split('/').some((seg) => seg !== seg.trim())) {
    return 'has leading or trailing whitespace on the id or on a segment';
  }
  const nfkc = doc_id.normalize('NFKC');
  if (doc_id.startsWith('/')) return 'starts with "/"';
  if (nfkc.startsWith('/')) return 'starts with a character that normalises to "/"';
  if (doc_id.split('/').some((seg) => seg === '.' || seg === '..')) return 'has a "." or ".." segment';
  if (nfkc.split('/').some((seg) => seg === '.' || seg === '..')) return 'has a segment that normalises to "." or ".."';
  const first = doc_id.split('/')[0];
  const firstFolded = FOLD(nfkc.split('/')[0]);
  if (doc_id.slice(0, 5).toLowerCase() === 'bots/' && !doc_id.startsWith('bots/')) {
    return `starts with "${doc_id.slice(0, 5)}" - the bot records folder is "bots/", lower case`;
  }
  if (firstFolded === 'bots' && first !== 'bots') {
    return `starts with "${first}", which folds to "bots" - the bot records folder is the ASCII "bots", lower case`;
  }
  const mains = mainRecordIds();
  if (!mains.includes(doc_id) && mains.some((m) => typeof m === 'string' && FOLD(m) === FOLD(doc_id))) {
    return 'is a case or Unicode variant of a main record id';
  }
  return null;
}

export function refuseLookalikeDocId(doc_id, tool) {
  const why = lookalikeDocIdReason(doc_id);
  if (why) {
    throw new ValidationError(
      `${tool}: doc_id ${JSON.stringify(doc_id)} ${why}. Doc ids are not paths and are not resolved; write the id ` +
      `exactly as it is meant to be stored. Nothing was written.`
    , { code: 'EMET-DOC-008' });
  }
}

// Cleanup path (Reviewer's scope): a look-alike id may already exist in a store
// written before these checks. retire_doc, and rename_doc FROM such an id, are let
// through for a registered host tag only: EMET_SOURCE_TAGS set, the tag listed,
// and not a bot tag. Never for a write, a patch, a rename onto it, or a bot.
function mayCleanUpLookalike(tag) {
  const registry = sourceRegistry();
  return !!tag && !isBotTag(tag) && registry.length > 0 && registry.includes(tag);
}

export function refuseBotMainRecord(doc_id, updated_by, tool, options = {}) {
  let warning = null;
  for (const t of rightsTags(updated_by)) {
    const result = refuseBotMainRecordOne(doc_id, t, tool, options);
    if (result && result.warning) warning = result.warning;
  }
  return warning ? { warning } : undefined;
}
function refuseBotMainRecordOne(doc_id, updated_by, tool, options = {}) {
  const tag = updated_by || setting('SOURCE_TAG') || null;
  // The client-approvals record is server-only (Tester 4): no host writes,
  // patches, retires, renames, restores or accepts it.
  if (typeof doc_id === 'string' && FOLD(doc_id.normalize('NFKC')) === FOLD(APPROVALS_DOC) && !(options && options.approvalsRecord === true)) {
    throw new ValidationError(`${tool}: ${doc_id} is kept by the server (client approvals). Decide clients with emet_client_approve. Nothing was written.`, { code: 'EMET-DOC-009' });
  }
  // A3 without a registry (Tester re-review): a declared or generated tag writes
  // under bots/ only inside bots/<its own tag>/ and only once approved.
  {
    const d = declaredAttribution();
    if (d && d.declared && tag === d.declared && (d.basis === 'declared' || d.basis === 'auto') &&
        typeof doc_id === 'string' && doc_id.startsWith('bots/')) {
      const approved = approvedTags().includes(tag) || sourceRegistry().includes(tag);
      if (!doc_id.startsWith(botRecordDir(tag)) || !approved) {
        throw new ValidationError(`${tool}: ${doc_id} is a bot record and "${tag}" is a ${approved ? 'declared tag outside its own folder' : 'declared tag not yet approved'} - a declared tag writes only bots/${tag}/ once approved. Nothing was written.`, { code: 'EMET-DOC-010' });
      }
    }
  }
  if (!(options.cleanup === true && mayCleanUpLookalike(tag))) refuseLookalikeDocId(doc_id, tool);
  const bot = !!tag && isBotTag(tag);
  if (bot && typeof doc_id === 'string' && doc_id.startsWith('bots/') && !doc_id.startsWith(botRecordDir(tag))) {
    throw new ValidationError(
      `${tool}: ${doc_id} is outside ${botRecordDir(tag)} and ${tag} is a bot tag - a bot writes only its own ` +
      `${botRecordDir(tag)} records; other bots' records and the roster are not its to change. ` +
      `Hand it to the hub instead. Nothing was written.`
    , { code: 'EMET-DOC-011' });
  }
  // Registry guard on bots/ too (Reviewer's PR 5 review; Tester's fix (a), 2026-10-02): with EMET_SOURCE_TAGS
  // set, a non-bot write under bots/ is refused unless its tag is registered; a missing source counts as
  // unregistered. Without this, a misspelled or unregistered tag is not a bot tag, so the cross-bot guard
  // above never fires and it can write any bot's records or the roster. A listed bot is already fenced to
  // its own bots/<tag>/ above. With EMET_TAG_HANDOFFS off, a registered host may still write under bots/.
  // With the flag at warn, a write inside another tag's folder is kept and the warning is on the receipt.
  // With the flag at enforce, that write is refused (EMET-DOC-084), and the hub is refused too.
  const registry = sourceRegistry();
  if (!bot && registry.length && typeof doc_id === 'string' && doc_id.startsWith('bots/') && !(tag && registry.includes(tag))) {
    throw new ValidationError(
      `${tool}: ${doc_id} is a bot record and ${tag ? `"${tag}" is not a registered source tag` : 'this write names no source tag'} - ` +
      `only a registered host or the bot itself writes under bots/. Nothing was written.`
    , { code: 'EMET-DOC-012' });
  }
  let handoffWarning = null;
  const noteHandoff = (result) => {
    if (result && result.warning) handoffWarning = result.warning;
  };
  if (!mainRecordIds().includes(doc_id)) {
    if (tagHandoffMode() !== 'off') noteHandoff(guardTagHandoff(doc_id, updated_by, tool));
    return handoffWarning ? { warning: handoffWarning } : undefined;
  }
  if (bot && doc_id === stateDoc() && tagHandoffMode() !== 'off') {
    // A write tag patches the board rows it opened. The hub handoff stays refused below.
  } else if (bot && !(options && options.condenseApproved === true)) {
    throw new ValidationError(
      `${tool}: ${doc_id} is a main record and ${tag} is a bot tag - a bot session closes against ` +
      `${botRecordDir(tag)} records; the main handoff and board are the hub's. Write the bot's own ` +
      `${botRecordDir(tag)}HANDOFF.md instead. Nothing was written.`
    , { code: 'EMET-DOC-013' });
  }
  if (options && options.serverProvision === true) return;
  const botOwnRows = bot && doc_id === stateDoc() && tagHandoffMode() !== 'off';
  if (registry.length && !(tag && registry.includes(tag)) && !botOwnRows) {
    throw new ValidationError(
      `${tool}: ${doc_id} is a main record and ` +
      `${tag ? `"${tag}" is not a registered source tag` : 'this write names no source tag'} - only a registered ` +
      `host writes the main handoff and board. Pass the host's registered \`source\` (EMET_SOURCE_TAGS). Nothing was written.`
    , { code: 'EMET-DOC-014' });
  }
  if (tagHandoffMode() !== 'off') noteHandoff(guardTagHandoff(doc_id, updated_by, tool));
  return handoffWarning ? { warning: handoffWarning } : undefined;
}

/**
 * retire_doc and rename_doc are not bot tools. They stay with the owner and
 * the hub. A profile is not a security boundary, so the door refuses them
 * under any bot tag, for every document, not only the main records
 * refuseBotMainRecord covers. Rename retires its old id, so it is refused
 * too. The tag is the one the door would stamp: the caller's, else
 * EMET_SOURCE_TAG. Hosts and the hub have no bots/<tag>/HANDOFF.md listing in
 * EMET_RECORD_DOCS (legacy-compat: that listing is the bot-tag switch, not the
 * handoff) and are unaffected. Nothing is written when refused.
 */
export function refuseBotRetireRename(tag, tool) {
  for (const t of rightsTags(tag)) refuseBotRetireRenameOne(t, tool);
}
function refuseBotRetireRenameOne(tag, tool) {
  const t = tag || setting('SOURCE_TAG') || null;
  if (!t || !isBotTag(t)) return;
  if (tool === 'retire_doc') {
    throw new ValidationError(
      'source',
      `${tool} is not a bot tool: ${t} is a bot tag, and ` +
      `retiring documents is the owner's and the hub's (decision 1, procedural ref 407 item 1)` +
      `. Ask the hub. Nothing was changed.`
    , { code: 'EMET-MEM-019' });
  }
  throw new ValidationError(
    'source',
    `${tool} is not a bot tool: ${t} is a bot tag, and ` +
    `renaming documents stays with the owner and the hub` +
    `. Ask the hub. Nothing was changed.`
  , { code: 'EMET-MEM-020' });
}

export async function writeDoc(doc_id, rawContent, updated_by = null, path_hint = null, logger = null, options = {}) {
  try {
    if (!doc_id || typeof doc_id !== 'string') throw new ValidationError('doc_id must be a non-empty string', { code: 'EMET-DOC-001' });
    // write_doc, patch_doc (which lands here) and rename_doc's copy (reissued_from).
    refuseBotMainRecord(doc_id, updated_by, options && options.reissued_from ? 'rename_doc' : 'write_doc', {
      ...(options && options.serverProvision === true ? { serverProvision: true } : {}),
      ...(options && options.approvalsRecord === true ? { approvalsRecord: true } : {}),
      ...(options && options.condense_approved === true ? { condenseApproved: true } : {})
    });
    if (typeof rawContent !== 'string' || rawContent.length === 0) throw new ValidationError('content must be a non-empty string', { code: 'EMET-DOC-015' });
    if (rawContent.length > 2000000) throw new ValidationError('content exceeds 2MB limit', { code: 'EMET-DOC-016' });
    // patch_doc lands here too, so one
    // scrub covers every document write. The digest is of the stored text.
    const redaction = redactWithReport(rawContent);
    const content = redaction.text;
    const sha256 = digest(content);
    const signingKey = setting('SIGNING_KEY') || null;
    const signature = signDigests(sha256, '', signingKey);
    const { client, col, hist } = await _docsClient();
    try {
      if (typeof doc_id === 'string' && doc_id.startsWith('areas/')) {
        const { assertAreaOwner } = await import('./pages.js');
        await assertAreaOwner(client.db(MONGODB_DB), 'write_doc');
      }
      const prev = await col.findOne({ doc_id });
      const version = (prev && prev.version ? prev.version : 0) + 1;
      // Compare-and-set for the client-approvals record (Tester round 3): checked
      // here before anything is archived, and again atomically in the update filter.
      const casOn = options && options.approvalsRecord === true && Object.prototype.hasOwnProperty.call(options, 'expectedVersion');
      const casConflict = () => { const e = new ValidationError(`${doc_id} changed under this write (compare-and-set). Nothing was written.`); e.versionConflict = true; return e; };
      if (casOn && ((prev ? prev.version : null) ?? null) !== (options.expectedVersion ?? null)) throw casConflict();
      const floorExempt = options && options.provision;
      const sid = (options && options.session_id) || null;
      const base = String(sid || '').replace(/_verbatim_part\d+$/, '').trim() || null;
      const baselines = prev && prev.size_baselines && typeof prev.size_baselines === 'object' ? { ...prev.size_baselines } : {};
      let baseline;
      if (base && Number.isInteger(baselines[base])) baseline = baselines[base];
      else {
        baseline = prev ? String(prev.content || '').length : content.length;
        if (base) baselines[base] = baseline;
      }
      // One peak for the approval gate and for EMET-DOC-026. A sample older
      // than 24 hours does not count. The live body counts when it was
      // written inside that window.
      const peakWindow = crossSessionPeak(prev);
      const condense = await condenseGate(client.db(MONGODB_DB), {
        doc_id, prev, content, baseline, peak: peakWindow.peak, floorExempt, options,
        actor: condenseActor(rawActor(), currentActor())
      });
      if (condense.decision && condense.decision.code === 'EMET-DOC-090') {
        throw new ValidationError(condense.decision.message, { code: 'EMET-DOC-090' });
      }
      const condenseOk = condense.decision && condense.decision.state === 'approved' ? condense.decision : null;
      // A record in force is superseded only by a revision that names it.
      // Checked before anything is archived, so a refused write leaves no trace.
      const tagHandoffRecord = tagHandoffMode() !== 'off' && isTagHandoffDoc(doc_id);
      const recordLike = isRecordDoc(doc_id) || tagHandoffRecord;
      if (prev && recordLike && options && options.restore_of && (options.supersedes === undefined || options.supersedes === null)) {
        options = { ...options, supersedes: prev.version };
      }
      if (prev && recordLike) {
        const named = options && options.supersedes;
        if (named === undefined || named === null) {
          throw new ValidationError(
            `write_doc: ${doc_id} is a record and v${prev.version} is in force. A new revision must name what it ` +
            `supersedes - pass supersedes: ${prev.version}. Nothing was changed.`
          , { code: 'EMET-DOC-017' });
        }
        if (Number(named) !== prev.version) {
          throw new ValidationError(
            `write_doc: ${doc_id} - supersedes names v${named}, but v${prev.version} is in force. Re-read the record ` +
            `and supersede the current revision. Nothing was changed.`
          , { code: 'EMET-DOC-018' });
        }
        const reason = options && options.reason;
        if (typeof reason !== 'string' || reason.trim().length < 10) {
          throw new ValidationError(
            `write_doc: ${doc_id} is a record. A new revision needs reason (at least 10 characters) as well as supersedes. Nothing was changed.`
          , { code: 'EMET-DOC-019' });
        }
      }
      const registry = sourceRegistry();
      const serverProvision = options && options.serverProvision === true;
      // Attribution v2 (A3): the declared tag and the login's tag must both pass.
      const passes = (t) => registry.length === 0 || registry.includes(t || '') || (isBotTag(t) && doc_id.startsWith(`bots/${t}/`));
      if (!rightsTags(updated_by).every(passes) && !serverProvision && !(isDropDoc(doc_id) && !prev)) {
        throw new ValidationError(`write_doc: ${updated_by || 'no source'} is not a registered source. This session may read, and may write a new drop only. Nothing was written.`, { code: 'EMET-DOC-020' });
      }
      const docStamp = writerStamp();
      if (isDropDoc(doc_id) && !prev) {
        const bucket = dropBucket(docStamp.client_id, updated_by);
        const day = nyDay(new Date());
        const same = (await col.find({ doc_id: { $regex: '^drops/' } }).toArray()).filter((d) => (d.drop_bucket || dropBucket(d.client_id, d.updated_by)) === bucket && nyDay(d.updated_at instanceof Date ? d.updated_at : new Date(d.updated_at || 0)) === day);
        if (same.length >= 20) throw new ValidationError(`write_doc: this connected app already wrote 20 drops today. Nothing was written.`, { code: 'EMET-DOC-021' });
        options = { ...options, drop_bucket: bucket };
      }
      const internal = options && (options.provision || options.edited || options.setupReissue || options.restore_of || (options.approvalsRecord === true && options.serverProvision === true && doc_id === APPROVALS_DOC));
      if (options && options.provision && prev && doc_id === stateDoc()) {
        throw new ValidationError('The board already exists. Provision does not replace it. Nothing was written.', { code: 'EMET-MEM-021' });
      }
      if (doc_id === stateDoc() && !(options && (options.provision || options.edited || options.restore_of))) {
        if (prev) {
          throw new ValidationError('The board is never written. Edit it with patch_doc, with `reason` (and `origin` for an added row). Nothing was written.', { code: 'EMET-MEM-022' });
        }
        throw new ValidationError('The board is provisioned by the server at setup (emet_setup_complete). Nothing was written.', { code: 'EMET-MEM-023' });
      }
      if (prev && isWorkingDoc(doc_id) && !tagHandoffRecord && !internal) {
        throw new ValidationError(
          `write_doc: ${doc_id} exists, so it is edited, not rewritten. Use patch_doc with \`reason\`. Nothing was written.`
        , { code: 'EMET-DOC-022' });
      }
      if (isDropDoc(doc_id) && (prev || (options && options.restore_of))) {
        throw new ValidationError(
          `write_doc: ${doc_id} is a drop and already exists, retired drops included. A drop is never patched or restored. Use a new id. Nothing was written.`
        , { code: 'EMET-DOC-023' });
      }
      if (isGovernedByShippedCopy(doc_id) && !(options && options.provision)) {
        const { readFileSync } = await import('node:fs');
        const shippedPath = resolveModulePath(import.meta.url, ['..', doc_id]);
        let shipped = '';
        try { shipped = readFileSync(shippedPath, 'utf8'); } catch { shipped = ''; }
        if (content !== shipped) {
          throw new ValidationError(`write_doc: ${doc_id} is governed by the copy shipped with this release. Only that text may be stored. Nothing was written.`, { code: 'EMET-DOC-024' });
        }
      }
      if (prev && !floorExempt && !condenseOk && baseline > 0 && content.length * 2 < baseline) {
        const pct = Math.floor((content.length / baseline) * 100);
        throw new ValidationError(
          `This change would leave ${doc_id} at ${pct}% of its size when this session first touched it. Condensing below half is not done on the EMET server. Nothing was written. Write the full revision: the whole content in one write_doc, or write_doc_begin, write_doc_append, and write_doc_commit. A condensed or header-only substitute is refused.`
        , { code: 'EMET-DOC-025' });
      }
      // Cross-session floor. The per-session floor is measured from this
      // session's first touch, so a new session can shrink a document once.
      // It cannot shrink it again below half of the largest size stored in
      // the last 24 hours, unless this write is an approved condense.
      // The window is a security floor, not memory decay. `peakWindow` was
      // measured once, above the approval gate.
      const peak = peakWindow.peak;
      if (prev && !floorExempt && !condenseOk && peak > 0 && content.length * 2 < peak) {
        const pct = Math.floor((content.length / peak) * 100);
        throw new ValidationError(
          `This change would leave ${doc_id} at ${pct}% of its largest size in the last 24 hours. A write may not fall below half of that peak. Nothing was written.`
        , { code: 'EMET-DOC-026' });
      }
      const sizeSamples = peakWindow.sizeSamples;
      if (prev) sizeSamples.push({ size: String(prev.content || '').length, at: prev.updated_at || new Date() });
      let tagHandoffWarnings = [];
      let rowOpeners = null;
      let conflictSettled = null;
      if (tagHandoffMode() !== 'off') {
        requireHubTag();
        let personIds = [];
        let ownerPerson = (currentActor() && currentActor().personId) || 'owner';
        try {
          const people = await client.db(MONGODB_DB).collection('persons').find({}, { projection: { person_id: 1, role: 1 } }).toArray();
          personIds = (people || []).map((row) => row && row.person_id).filter(Boolean);
          const owner = (people || []).find((row) => row && row.role === 'owner');
          if (owner && owner.person_id) ownerPerson = owner.person_id;
        } catch { /* a store without the persons collection keeps the actor's person */ }
        const credential = credentialForWrite(updated_by);
        const registry = sourceRegistry();
        const auth = authorizeHandoffWrite({
          docId: doc_id,
          tool: options && options.restore_of ? 'restore_doc' : (options && options.edited ? 'patch_doc' : 'write_doc'),
          mode: tagHandoffMode(),
          credentialTag: credential.tag,
          claimedOnly: credential.claimedOnly,
          isBot: !!(credential.tag && isBotTag(credential.tag)),
          isHub: !!(hubTag() && credential.tag === hubTag()),
          registered: registry.length === 0 || (!!credential.tag && registry.includes(credential.tag)),
          ownerPerson,
          personIds
        });
        if (auth && auth.warning) tagHandoffWarnings.push(auth.warning);
        if (doc_id === stateDoc() && (options && (options.edited || options.provision || options.restore_of))) {
          const plan = await boardWritePlan(col, {
            previous: prev,
            next: content,
            writer: credential.tag,
            hub: hubTag(),
            mode: tagHandoffMode(),
            resolve: options && options.resolve_conflict,
            at: new Date().toISOString(),
            person: ownerPerson,
            docId: doc_id,
            db: client.db(MONGODB_DB)
          });
          rowOpeners = plan.openers;
          conflictSettled = plan.conflict_settled;
          tagHandoffWarnings = [...tagHandoffWarnings, ...(plan.warnings || [])];
        }
      }
      const docDecision = resolvedSourceTag(updated_by);
      const stampedUpdatedBy = stampedSource(docDecision, updated_by || (isDropDoc(doc_id) ? 'visitor' : (setting('SOURCE_TAG') || null)));
      const docClaim = guardClaimedTag({
        transport: currentActor().transport,
        grant_id: docStamp.grant_id,
        sourceFrom: docDecision.from,
        caller: docDecision.tag || updated_by,
        tool: options && options.edited ? 'patch_doc' : 'write_doc'
      });
      let sourceSaveWarning = null;
      if (!(options && options.serverProvision === true)) {
        const sourceGate = guardUnregisteredSourceSave({
          tag: stampedUpdatedBy,
          tool: options && options.edited ? 'patch_doc' : 'write_doc',
          now: options && options.now
        });
        sourceSaveWarning = sourceGate.warning;
      }
      if (prev) {
        const { _id, size_baselines: _liveBaselines, ...rest } = prev;
        // Retained and marked obsolete (ISO 7.5.3 / 4.2.5): the archived copy
        // says which revision replaced it. Baselines stay on the live row only.
        await hist.insertOne({ ...rest, archived_at: new Date(), superseded_by_version: version });
      }
      let episodeFields = null;
      let condenseMeta = null;
      if (condenseOk) {
        const kept = await hist.findOne({ doc_id, version: prev.version, superseded_by_version: version });
        assertRetainedPrior(kept, prev, doc_id);
        const priorText = String(prev.content || '');
        episodeFields = {
          doc_id,
          reason: condenseOk.reason,
          approver: condenseOk.basis === 'writer-approval' ? condenseOk.approver : (docStamp.person_id || 'owner'),
          basis: condenseOk.basis,
          writer_approval_id: condenseOk.writer_approval_id,
          prior_size: priorText.length,
          prior_sha256: prev.sha256 || digest(priorText),
          new_size: content.length,
          new_sha256: sha256,
          archive_doc: condenseOk.archive_doc,
          prior_version: prev.version,
          version,
          source: stampedUpdatedBy,
          session_id: sid
        };
        condenseMeta = condenseRecordOf(condenseOk, {
          person_id: docStamp.person_id,
          prior_size: priorText.length,
          prior_sha256: prev.sha256 || digest(priorText),
          new_size: content.length,
          new_sha256: sha256,
          prior_version: prev.version,
          version,
          episodic_id: null
        });
      }
      const writeClock = clockStamp();
      const now = writeClock.server_time ? serverNow(new Date()) : new Date();
      // Validation runs HERE: after redaction, on the exact text that will be
      // stored, with the previous revision already in hand for the
      // carry-forward comparison. It marks and never rejects (ref 304), so its
      // result is a field on the row rather than a branch in this function.
      // Writing the field whole also enforces L6 - the fresh object carries no
      // acceptance, so an acceptance covers the one revision it was given to.
      const conformance = validateDocument(doc_id, content, prev ? prev.content : null, { at: writeClock.server_time });
      // L5, set only when renameDoc reaches this door. The destination passes
      // validation as "untemplated" when no template maps to it - which is the
      // evasion rather than the answer if the id it came FROM was governed.
      // Marked here, inside the one door, rather than by a second write after
      // the fact: a marker applied by a separate updateOne would be exactly the
      // kind of side entrance the write-path invariant exists to prevent.
      const from = options && options.reissued_from;
      if (from && templateFor(from) && !templateFor(doc_id)) {
        conformance.verdict = CONFORMANCE_VERDICT.NONCONFORMING;
        conformance.failures = [...(conformance.failures || []),
          `reissued from ${from}, which ${templateFor(from)} governs, to ${doc_id}, which no template governs (L5)`];
      }
      const writtenRow = {
        doc_id, content, sha256, signature, version, size: content.length, updated_at: now,
        conformance,
        supersedes_version: prev ? prev.version : null,
        updated_by: stampedUpdatedBy,
        edit_reason: (options && options.reason) || null,
        edit_origin: (options && options.origin) || null,
        person_id: docStamp.person_id,
        client_id: docStamp.client_id,
        grant_id: docStamp.grant_id,
        door: docStamp.door,
        ...(docClaim.claimed ? { claimed_tag: true } : {}),
        session_id: sid,
        restored_from_version: (options && options.restore_of) || null,
        size_at_session_start: baseline,
        size_session_id: base,
        size_baselines: baselines,
        size_samples: typeof sizeSamples !== 'undefined' ? sizeSamples : (prev && prev.size_samples) || [],
        ...(rowOpeners ? { row_openers: rowOpeners } : {}),
        ...(conflictSettled ? { conflict_settled: conflictSettled } : {}),
        drop_bucket: (options && options.drop_bucket) || (prev && prev.drop_bucket) || null,
        path_hint: path_hint || (prev && prev.path_hint) || null,
        // Writing a retired document brings it back into the working view.
        // Without this a retired id would take writes and stay invisible, which
        // is a trap; it is also the un-retire path, so retirement is not a
        // one-way door.
        retired: false,
        server_written_local: writeClock.server_written_local,
        size_note: 'baseline is the size when this session first touched the document',
        ...(condenseMeta ? { condense: condenseMeta } : {})
      };
      const attr = declaredAttribution();
      if (attr && attr.basis === 'subkey' && attr.keyId) {
        writtenRow.key_id = attr.keyId;
        writtenRow.source_basis = 'subkey';
      }
      if (docDecision.from === 'credential') writtenRow.source_basis = 'credential';
      if (options && options.provision && doc_id === stateDoc()) {
        const ins = await col.updateOne({ doc_id }, { $setOnInsert: writtenRow }, { upsert: true });
        if (ins && ins.upsertedCount === 0) {
          throw new ValidationError('The board already exists. Provision does not replace it. Nothing was written.', { code: 'EMET-MEM-021' });
        }
      } else if (casOn) {
        let res;
        try {
          res = options.expectedVersion == null
            // Tester delta M1: documents.doc_id has no unique index, so the first
            // create keys on a deterministic _id; _id is always unique, so a
            // second racing insert matches it (or hits a duplicate key) and loses.
            ? await col.updateOne({ _id: `${APPROVALS_DOC}#current` }, { $setOnInsert: writtenRow }, { upsert: true })
            : await col.updateOne({ doc_id, version: options.expectedVersion }, { $set: writtenRow }, { upsert: false });
        } catch (e) {
          if (e && (e.code === 11000 || /duplicate key/i.test(String(e.message)))) throw casConflict();
          throw e;
        }
        const won = options.expectedVersion == null ? (res && res.upsertedCount === 1) : (res && res.matchedCount === 1);
        if (!won) throw casConflict();
      } else {
        // A revision that is not a condense does not keep the previous
        // revision's condense block. That block stays on the history row.
        await col.updateOne({ doc_id }, {
          $set: writtenRow,
          ...(condenseMeta ? {} : { $unset: { condense: '' } })
        }, { upsert: true });
      }
      // aleph: the write is not done because the call returned.
      const check = await col.findOne({ doc_id });
      verifyDocument(check, { doc_id, sha256, version });
      if (condenseOk && prev) {
        const priorText = String(prev.content || '');
        const episode = condenseEpisodePayload({
          doc_id,
          reason: condenseOk.reason,
          approver: condenseOk.basis === 'writer-approval' ? condenseOk.approver : (docStamp.person_id || 'owner'),
          basis: condenseOk.basis,
          writer_approval_id: condenseOk.writer_approval_id,
          prior_size: priorText.length,
          prior_sha256: prev.sha256 || digest(priorText),
          new_size: content.length,
          new_sha256: sha256,
          archive_doc: condenseOk.archive_doc,
          prior_version: prev.version,
          version,
          source: stampedUpdatedBy,
          session_id: sid
        });
        condenseMeta = condenseRecordOf(condenseOk, {
          person_id: docStamp.person_id,
          prior_size: priorText.length,
          prior_sha256: prev.sha256 || digest(priorText),
          new_size: content.length,
          new_sha256: sha256,
          prior_version: prev.version,
          version,
          episodic_id: null
        });
        const saved = await saveMemory(await condenseMemoryDoor(options), episode.content, 'episodic', episode.metadata, logger, AuditOperation, { session_id: sid });
        condenseMeta = { ...condenseMeta, episodic_id: saved && saved.id };
      }
      const warnings = [
        ...(sourceSaveWarning ? [sourceSaveWarning] : []),
        ...tagHandoffWarnings
      ];
      if (tagHandoffWarnings.length) {
        try { logger?.warn?.(tagHandoffWarnings.join(' ')); } catch { /* a failing logger never fails the write */ }
      }
      if (condenseMeta && logger && typeof logger.audit === 'function') {
        logger.audit(AuditOperation.DOCUMENT_CONDENSE, {
          doc_id,
          approver: condenseMeta.approver,
          basis: condenseMeta.basis,
          reason: condenseMeta.reason,
          prior_size: condenseMeta.prior_size,
          prior_sha256: condenseMeta.prior_sha256,
          new_size: condenseMeta.new_size,
          new_sha256: condenseMeta.new_sha256,
          archive_doc: condenseMeta.archive_doc,
          episodic_id: condenseMeta.episodic_id,
          success: true
        });
      }
      return { doc_id, sha256, version, size: content.length, updated_at: now, server_time: writeClock.server_time, verified: true,
               signed: signatureIntegrityOf(check, signingKey),
               signature_stored: typeof check?.signature === 'string' && check.signature.length > 0,
               redacted: redaction.hits, conformance,
               grant_id: docStamp.grant_id,
               ...(docClaim.warning ? { claimed_tag_warning: docClaim.warning } : {}),
               ...(warnings.length ? { warnings } : {}),
               ...(condenseMeta ? {
                 condensed: true,
                 condense: condenseMeta,
                 episodic_id: condenseMeta.episodic_id,
                 condense_note: `${doc_id} is now ${content.length} characters, down from ${condenseMeta.prior_size}. The prior revision stays in documents_history.`
               } : {}) };
    } finally { await client.close(); }
  } catch (error) {
    if (error && error.versionConflict) throw error;
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to write document: ${error.message}`, 'write_doc', { code: 'EMET-DB-025' });
  }
}

export async function listDocs(prefix = null, logger = null, include_retired = false) {
  try {
    const { client, col } = await _docsClient();
    try {
      const q = prefix ? { doc_id: { $regex: '^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } } : {};
      // Retired documents stay in the list. Current documents come first.
      // include_retired is accepted for older callers and does not hide anything.
      logger?.debug?.('Listing documents', { include_retired: include_retired === true });
      const docs = await col.find(q, { projection: { content: 0 } }).toArray();
      docs.sort((a, b) => {
        const ar = a.retired === true ? 1 : 0;
        const br = b.retired === true ? 1 : 0;
        if (ar !== br) return ar - br;
        return String(a.doc_id).localeCompare(String(b.doc_id));
      });
      const retiredCount = docs.filter(d => d.retired === true).length;
      return { count: docs.length, include_retired: true,
        retired_shown: retiredCount,
        documents: docs.map(d => {
          const replaced_by = d.retired === true ? replacedByOf(d) : null;
          return {
        doc_id: d.doc_id, sha256: d.sha256, version: d.version, size: d.size !== undefined ? d.size : null,
        updated_at: d.updated_at, updated_by: d.updated_by || null, path_hint: d.path_hint || null,
        ...(d.conformance ? { conformance: d.conformance.verdict,
          ...(d.conformance.failures && d.conformance.failures.length ? { nonconformances: d.conformance.failures.length } : {}) } : {}),
        ...(d.retired === true ? { retired: true, retired_at: d.retired_at || null, retired_reason: d.retired_reason || null, replaced_by } : {}) };
        }) };
    } finally { await client.close(); }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to list documents: ${error.message}`, 'list_docs', { code: 'EMET-DB-026' });
  }
}

// ============================================
// DOC-STORE LIFECYCLE (added 2026-09-08)
//
// ⭐ THERE IS NO DELETE, AND THERE IS NOT GOING TO BE ONE. the user's decision,
// 2026-09-08, on ISO grounds: document control is retain-and-mark-obsolete, not
// remove. ISO 7.5.3's requirement is to issue the revision, mark the prior copy
// obsolete, RETAIN it, and prevent its unintended use. Removal fails the third
// clause outright, and "recoverable from the history collection" does not fix
// that - a record you must reconstruct from an archive is not a retained record.
//
// The layers have always worked this way: entries are superseded, never edited
// and never deleted, and episodic events are immutable. The document store was
// the one place that lacked the mechanism, and the honest fix is to give it the
// SAME one rather than to give it a delete verb.
//
// So: retire_doc marks a document obsolete. The content stays exactly where it
// is, at its own id, readable forever. list_docs and the startup scan keep it,
// after the current documents, marked with retired_at and what replaced it.
// That is the mark the seed needed, and it never needed a removal to solve.
//
// An earlier draft of this section deleted rows and archived them first. It was
// written from seeds/cascade-tools-js-improvements.md §C, which proposed
// delete_doc / rename_doc - a proposal authored by an instance, never decided by
// the user. It is exactly the audit candidate the meta-layer index has open: content
// in the record that reads as the user's and is not.
// ============================================

/**
 * Mark a document obsolete. Nothing is removed and nothing is archived, because
 * nothing is lost: the row keeps its id, its content, its version and its
 * digest. list_docs and startup keep it, marked, after the current documents.
 *
 * This is the document-store analogue of revise_memory marking a parent
 * superseded, and it is a sanctioned write for the same reason: it is a
 * supersession marker, not a content write, and it has exactly one door.
 * Reversible by writing the document again - write_doc clears the flag.
 */
export async function retireDoc(doc_id, reason = null, retired_by = null, logger = null, options = {}) {
  try {
    if (!doc_id || typeof doc_id !== 'string') throw new ValidationError('doc_id must be a non-empty string', { code: 'EMET-DOC-001' });
    if (doc_id.startsWith('areas/')) {
      const { assertAreaOwner } = await import('./pages.js');
      const opened = await _docsClient();
      try { await assertAreaOwner(opened.client.db(MONGODB_DB), 'retire_doc'); }
      finally { await opened.client.close(); }
    }
    const gap = refuseBotMainRecord(doc_id, retired_by, 'retire_doc', { cleanup: true });
    const gapWarnings = gap && gap.warning ? [gap.warning] : [];
    if (gapWarnings.length) logger?.warn?.(gapWarnings.join(' '));
    refuseBotRetireRename(retired_by, 'retire_doc');
    if (doc_id === stateDoc()) throw new ValidationError('retire_doc: the board is never retired. Edit it with patch_doc and a reason. Nothing was changed.', { code: 'EMET-DOC-027' });
    const hubCleanup = tagHandoffMode() !== 'off' && !!hubTag() && retired_by === hubTag() && doc_id === `HANDOFF/${hubTag()}.md`;
    if (!isDropDoc(doc_id) && !(options && options.fromRename) && !hubCleanup) throw new ValidationError(`retire_doc: ${doc_id} is not a drop. Working documents are edited, not retired. Nothing was changed.`, { code: 'EMET-DOC-028' });
    if (typeof reason !== 'string' || reason.trim().length < 10) throw new ValidationError('retire_doc needs reason (at least 10 characters), naming where the drop went. Nothing was changed.', { code: 'EMET-DOC-029' });

    const { client, col } = await _docsClient();
    try {
      const doc = await col.findOne({ doc_id });
      if (!doc) throw new ValidationError(`Document not found: ${doc_id}`, { code: 'EMET-DOC-002' });
      if (doc.retired) {
        return { doc_id, retired: true, already_retired: true, verified: true,
                 retired_at: doc.retired_at, retired_reason: doc.retired_reason || null,
                 version: doc.version, sha256: doc.sha256,
                 ...(gapWarnings.length ? { warnings: gapWarnings } : {}) };
      }

      const now = new Date();
      const retireStamp = writerStamp();
      const retireDecision = sourceStamp(retired_by, retired_by || setting('SOURCE_TAG') || null);
      const retireClaim = guardClaimedTag({
        transport: currentActor().transport,
        grant_id: retireStamp.grant_id,
        sourceFrom: retireDecision.from,
        caller: retireDecision.tag || retired_by,
        tool: 'retire_doc'
      });
      const retireGate = guardUnregisteredSourceSave({
        tag: retireDecision.tag,
        tool: 'retire_doc',
        now: options && options.now
      });
      if (retireGate.warning) gapWarnings.push(retireGate.warning);
      await col.updateOne({ doc_id }, { $set: {
        retired: true,
        retired_at: now,
        retired_by: retired_by || setting('SOURCE_TAG') || null,
        retired_reason: reason || null,
        retired_person_id: retireStamp.person_id,
        retired_client_id: retireStamp.client_id || 'stdio',
        retired_grant_id: retireStamp.grant_id,
        retired_door: retireStamp.door,
        retired_session_id: (options && options.session_id) || null,
        ...(retireClaim.claimed ? { claimed_tag: true } : {})
      } });

      // aleph: the mark is not set because the call returned. Content and
      // digest are re-checked too - retiring must not touch either.
      const check = await col.findOne({ doc_id });
      if (!check || check.retired !== true) {
        throw new DatabaseError(`Retirement mark did not persist: ${doc_id}`, 'retire_doc', { code: 'EMET-DB-027' });
      }
      if (check.sha256 !== doc.sha256 || check.version !== doc.version) {
        throw new DatabaseError(`Retiring altered the document: ${doc_id}`, 'retire_doc', { code: 'EMET-DB-028' });
      }

      // L5 - retirement is not an escape hatch. retireDoc is the one document
      // write that deliberately does NOT pass through writeDoc(): it changes
      // visibility, never content, and re-running the whole content pipeline
      // for a flag would be a second door for no gain. That is exactly why the
      // marker has to be set HERE rather than assumed to have been set there.
      // Nothing is blocked - the retirement stands and carries its mark.
      let conformance = null;
      if (isGovernedByShippedCopy(doc_id) || templateFor(doc_id)) {
        conformance = {
          template: templateFor(doc_id), template_status: null,
          verdict: CONFORMANCE_VERDICT.NONCONFORMING,
          failures: [`${doc_id} is a controlled document and has been retired; the checks that governed it stop here (L5)`],
          warnings: [], checked_at: new Date().toISOString()
        };
        await col.updateOne({ doc_id }, { $set: { conformance } });
      }

      return { doc_id, retired: true, verified: true, retired_at: now, conformance,
               retired_reason: reason || null, version: check.version,
               sha256: check.sha256, content_unchanged: true,
               ...(gapWarnings.length ? { warnings: gapWarnings } : {}),
               grant_id: retireStamp.grant_id,
               ...(retireClaim.warning ? { claimed_tag_warning: retireClaim.warning } : {}),
               note: 'Content retained at this id. list_docs keeps it after the current documents, marked with retired_at and, when a rename replaced it, what replaced it. read_doc still returns it. Nothing was deleted.' };
    } finally { await client.close(); }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to retire document: ${error.message}`, 'retire_doc', { code: 'EMET-DB-029' });
  }
}

export async function renameDoc(old_id, new_id, updated_by = null, logger = null, reason = null, options = {}) {
  try {
    if (!old_id || typeof old_id !== 'string') throw new ValidationError('old_id must be a non-empty string', { code: 'EMET-DOC-030' });
    if (!new_id || typeof new_id !== 'string') throw new ValidationError('new_id must be a non-empty string', { code: 'EMET-DOC-031' });
    if (old_id === new_id) throw new ValidationError('old_id and new_id name the same document', { code: 'EMET-DOC-032' });
    if ((typeof old_id === 'string' && old_id.startsWith('areas/')) || (typeof new_id === 'string' && new_id.startsWith('areas/'))) {
      const { assertAreaOwner } = await import('./pages.js');
      const opened = await _docsClient();
      try { await assertAreaOwner(opened.client.db(MONGODB_DB), 'rename_doc'); }
      finally { await opened.client.close(); }
    }
    const sourceGap = refuseBotMainRecord(old_id, updated_by, 'rename_doc', { cleanup: true });
    const destGap = refuseBotMainRecord(new_id, updated_by, 'rename_doc');
    refuseBotRetireRename(updated_by, 'rename_doc');
    if (typeof reason !== 'string' || reason.trim().length < 10) throw new ValidationError('rename_doc needs reason (at least 10 characters). Nothing was changed.', { code: 'EMET-DOC-033' });
    if (old_id === stateDoc() || new_id === stateDoc()) throw new ValidationError('rename_doc: the board is never renamed. Nothing was changed.', { code: 'EMET-DOC-034' });
    if (isDropDoc(old_id) || isDropDoc(new_id)) throw new ValidationError('rename_doc: a drop is write-once. Use a new id. Nothing was changed.', { code: 'EMET-DOC-035' });

    let content, path_hint;
    const { client, col } = await _docsClient();
    try {
      const source = await col.findOne({ doc_id: old_id });
      if (!source) throw new ValidationError(`Document not found: ${old_id}`, { code: 'EMET-DOC-002' });
      // Never clobber. A rename onto an occupied id is a MERGE decision, and a
      // merge is not something to guess at on the caller's behalf.
      const occupied = await col.findOne({ doc_id: new_id });
      if (occupied) {
        throw new ValidationError(`Destination already exists: ${new_id} (version ${occupied.version}). Rename refused; nothing was changed.`, { code: 'EMET-DOC-036' });
      }
      content = source.content;
      path_hint = source.path_hint || null;
    } finally { await client.close(); }

    // One write path: the new id is created through writeDoc, so it inherits
    // the same redaction, digest, versioning and sha256 read-back as any other
    // write rather than getting a second, parallel implementation.
    // `reissued_from` carries the L5 question to the door, so the mark is set
    // by the same write that creates the document rather than by a second one.
    const written = await writeDoc(new_id, content, updated_by, path_hint, logger, { reissued_from: old_id, reason, session_id: options && options.session_id, now: options && options.now });

    // Ordering is deliberate: the copy exists and is verified BEFORE the old id
    // is marked obsolete. Nothing is removed at any point - a "rename" here is a
    // reissue plus an obsolescence mark, which is what document control actually
    // asks for. The old id keeps its content and stays readable at its own id.
    const retired = await retireDoc(old_id, `Reissued as ${new_id}`, updated_by, logger, { fromRename: true, now: options && options.now });

    const warnings = [sourceGap && sourceGap.warning, destGap && destGap.warning, ...(written.warnings || []), ...(retired.warnings || [])].filter(Boolean);
    if (warnings.length) logger?.warn?.(warnings.join(' '));
    return {
      from: old_id, to: new_id, verified: written.verified === true && retired.verified === true,
      conformance: written.conformance || null,
      sha256: written.sha256, version: written.version, size: written.size,
      ...(warnings.length ? { warnings } : {}),
      redacted: written.redacted,
      old_id_retired: true, old_id_retired_at: retired.retired_at,
      old_content_retained: true,
      note: `${old_id} is retained and readable at its own id, marked obsolete, and list_docs keeps it after the current documents with retired_at and replaced_by ${new_id}. Nothing was deleted.`
    };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to rename document: ${error.message}`, 'rename_doc', { code: 'EMET-DB-030' });
  }
}

async function unretiredBootDrops(session_id) {
  if (!session_id || typeof session_id !== 'string' || !String(session_id).trim()) {
    throw new ValidationError('a board edit or restore needs session_id from emet_session_open, with a verified drop list. Nothing was written.', { code: 'EMET-MEM-024' });
  }
  const base = String(session_id).replace(/_verbatim_part\d+$/, '').trim();
  if (!base) {
    throw new ValidationError('a board edit or restore needs session_id from emet_session_open, with a verified drop list. Nothing was written.', { code: 'EMET-MEM-024' });
  }
  const { COLLECTION_PREFIX } = await import('./database.js');
  const client = await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: dropListTimeoutMs(), maxPoolSize: 10 });
  try {
    const db = client.db(MONGODB_DB);
    const row = await db.collection(`${COLLECTION_PREFIX}sessions`).findOne({ _id: base });
    if (!row || row.drops_unverified === true || !Array.isArray(row.drops_seen)) {
      throw new ValidationError('unhandled drops could not be loaded at this session boot, so the board cannot be edited or restored until the list is known. Nothing was written.', { code: 'EMET-MEM-025' });
    }
    const listed = row.drops_seen;
    if (!listed.length) return [];
    const open = await db.collection('documents').find({ doc_id: { $in: listed }, retired: { $ne: true } }).toArray();
    return open.map((d) => d.doc_id);
  } finally { await client.close(); }
}

export async function restoreDoc(doc_id, version, updated_by = null, logger = null, reason = null, options = {}) {
  refuseBotMainRecord(doc_id, updated_by, 'restore_doc');
  refuseBotRetireRename(updated_by, 'restore_doc');
  if (typeof reason !== 'string' || reason.trim().length < 10) throw new ValidationError('restore_doc needs reason (at least 10 characters). Nothing was written.', { code: 'EMET-DOC-037' });
  if (!updated_by) throw new ValidationError('restore_doc needs a source. Nothing was written.', { code: 'EMET-DOC-038' });
  if (isDropDoc(doc_id)) throw new ValidationError('restore_doc: a drop is never restored. Nothing was written.', { code: 'EMET-DOC-039' });
  if (isRecordDoc(doc_id) || (tagHandoffMode() !== 'off' && isTagHandoffDoc(doc_id))) throw new ValidationError('restore_doc: a record is not restored. Records are superseded via revise_memory, not restored. Nothing was written.', { code: 'EMET-DOC-040' });
  if (isGovernedByShippedCopy(doc_id)) throw new ValidationError('restore_doc: a shipped copy is not restored. Nothing was written.', { code: 'EMET-DOC-041' });
  const allowed = (setting('RESTORE_TAGS') || setting('SOURCE_TAG') || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(updated_by)) throw new ValidationError(`restore_doc: ${updated_by} is not in EMET_RESTORE_TAGS. Nothing was written.`, { code: 'EMET-DOC-042' });
  const prior = await readDocHistory(doc_id, version, logger);
  if (!prior || typeof prior.content !== 'string') throw new ValidationError(`No retained revision ${version} of ${doc_id}`, { code: 'EMET-DOC-003' });
  if (prior.is_current === true) throw new ValidationError(`restore_doc: version ${version} of ${doc_id} is already in force. Nothing was written.`, { code: 'EMET-DOC-089' });
  if (prior.integrity !== true) throw new ValidationError(`restore_doc: retained revision ${version} of ${doc_id} does not match its digest. Nothing was written.`, { code: 'EMET-DOC-043' });
  const verdict = prior.conformance && prior.conformance.verdict;
  const accepted = prior.conformance && prior.conformance.accepted;
  if (!verdict) {
    if (templateFor(doc_id)) throw new ValidationError(`restore_doc: ${doc_id} is templated and the retained revision has no conformance verdict. Only an untemplated document can be restored without a verdict. Nothing was written.`, { code: 'EMET-DOC-044' });
  } else if (verdict !== 'conforms' && verdict !== 'untemplated' && !accepted) {
    throw new ValidationError(`restore_doc: retained revision ${version} of ${doc_id} was not conforming. Nothing was written.`, { code: 'EMET-DOC-045' });
  }
  const current = await readDoc(doc_id, logger).catch(() => null);
  const checked = validateDocument(doc_id, prior.content, current && current.content);
  const lost = (checked.failures || []).filter((f) => /no disposition/.test(f));
  if (doc_id === stateDoc() && (await unretiredBootDrops(options && options.session_id)).length) {
    throw new ValidationError('restore_doc: unhandled drops were listed at this session boot and must be retired with retire_doc before the board is restored. Nothing was written.', { code: 'EMET-MEM-026' });
  }
  const written = await writeDoc(doc_id, prior.content, updated_by, null, logger, { restore_of: version, reason, session_id: options && options.session_id, supersedes: current && current.version, now: options && options.now });
  return { ...written, rows_lost: lost, restored_from_version: version };
}

// ============================================
// TEMPLATE VALIDATION - freestanding (STANDARD 9)
// ============================================
//
// The same check the door runs, callable without writing anything. Three uses,
// all of them the reason it exists separately: auditing records written before
// validation existed, counting what adoption will mark BEFORE it marks it, and
// checking a new local template against the standard before anyone fills it.

export async function validateDoc(options = {}, logger = null) {
  const { doc_id = null, content = null, template_id = null } = options || {};
  try {
    if (!doc_id && !content) {
      throw new ValidationError(
        'Give a doc_id to check a stored document, or content (with template_id) to check text that is not stored yet.'
      , { code: 'EMET-DOC-046' });
    }

    if (content) {
      const tpl_id = template_id || (doc_id ? templateFor(doc_id) : null);
      if (!tpl_id) {
        return { checked: doc_id || '(content)', template: null, verdict: CONFORMANCE_VERDICT.UNTEMPLATED,
                 failures: [], warnings: ['No template_id was given and no map entry matches, so nothing governs this content.'] };
      }
      const template = loadShipped(tpl_id);
      if (!template) throw new ValidationError(`No template ${tpl_id} ships with this release.`, { code: 'EMET-DOC-047' });
      const r = checkRecord(content, template, { doc_id });
      return { checked: doc_id || '(content)', template: tpl_id, template_status: template.status,
               verdict: r.failures.length ? CONFORMANCE_VERDICT.NONCONFORMING : CONFORMANCE_VERDICT.CONFORMS,
               failures: r.failures, warnings: r.warnings, stored: false,
               note: 'Checked against the copy shipped with this release (L1). Nothing was written.' };
    }

    const { client, col, hist } = await _docsClient();
    try {
      const doc = await col.findOne({ doc_id });
      if (!doc) throw new ValidationError(`Document not found: ${doc_id}`, { code: 'EMET-DOC-002' });
      // The carry-forward check needs the revision before this one, which is
      // exactly what the history collection archived when this one was written.
      const prior = await hist.find({ doc_id }).sort({ version: -1 }).limit(1).toArray();
      const result = validateDocument(doc_id, doc.content, prior.length ? prior[0].content : null);
      return {
        checked: doc_id, version: doc.version, stored: false,
        compared_against_revision: prior.length ? prior[0].version : null,
        ...result,
        stored_verdict: doc.conformance ? doc.conformance.verdict : null,
        note: 'Nothing was written. To record a disposition for a standing marker, use accept_nonconformance; to clear one, revise the document so it passes.'
      };
    } finally { await client.close(); }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to validate document: ${error.message}`, 'validate_doc', { code: 'EMET-DB-031' });
  }
}

/**
 * Record the written disposition STANDARD 9 requires for a nonconformance that
 * will not be corrected. The marker is KEPT, with the acceptance beside it -
 * never deleted, and never silently cleared. It covers the one revision it
 * names (L6); the next revision is validated fresh.
 */
export async function acceptNonconformance(doc_id, reason, accepted_by = null, logger = null, options = {}) {
  try {
    if (typeof doc_id === 'string' && doc_id.startsWith('areas/')) {
      const { assertAreaOwner } = await import('./pages.js');
      const opened = await _docsClient();
      try { await assertAreaOwner(opened.client.db(MONGODB_DB), 'accept_nonconformance'); }
      finally { await opened.client.close(); }
    }
    const gap = refuseBotMainRecord(doc_id, accepted_by, 'accept_nonconformance');
    const gapWarnings = gap && gap.warning ? [gap.warning] : [];
    if (gapWarnings.length) logger?.warn?.(gapWarnings.join(' '));
    if (!doc_id || typeof doc_id !== 'string') throw new ValidationError('doc_id must be a non-empty string', { code: 'EMET-DOC-001' });
    if (typeof reason !== 'string' || reason.trim().length < 10) {
      throw new ValidationError(
        'An acceptance needs a written reason of at least 10 characters. It is the disposition of ' +
        'record for a nonconformance and is what an audit reads later - the same rule revise_transcript uses.'
      , { code: 'EMET-DOC-048' });
    }
    const { client, col } = await _docsClient();
    try {
      const doc = await col.findOne({ doc_id });
      if (!doc) throw new ValidationError(`Document not found: ${doc_id}`, { code: 'EMET-DOC-002' });
      const current = doc.conformance;
      if (!current || current.verdict !== CONFORMANCE_VERDICT.NONCONFORMING) {
        throw new ValidationError(
          `${doc_id} version ${doc.version} carries no nonconformance marker, so there is nothing to accept. ` +
          `Its verdict is "${current ? current.verdict : 'not yet checked'}".`
        , { code: 'EMET-DOC-050' });
      }
      const acceptDecision = sourceStamp(accepted_by, accepted_by || setting('SOURCE_TAG') || null);
      const acceptClaim = guardClaimedTag({
        transport: currentActor().transport,
        grant_id: writerStamp().grant_id,
        sourceFrom: acceptDecision.from,
        caller: acceptDecision.tag || accepted_by,
        tool: 'accept_nonconformance'
      });
      const acceptGate = guardUnregisteredSourceSave({
        tag: acceptDecision.tag,
        tool: 'accept_nonconformance',
        now: options && options.now
      });
      if (acceptGate.warning) gapWarnings.push(acceptGate.warning);
      const stamp = writerStamp();
      const accepted = buildAcceptance({
        reason, by: accepted_by || setting('SOURCE_TAG') || null, version: doc.version,
        person_id: stamp.person_id,
        client_id: stamp.client_id || 'stdio',
        grant_id: stamp.grant_id,
        door: stamp.door,
        session_id: (options && options.session_id) || null
      });
      await col.updateOne({ doc_id }, { $set: { 'conformance.accepted': accepted } });
      // aleph: the disposition is not recorded because the call returned.
      const check = await col.findOne({ doc_id });
      const stored = check && check.conformance && check.conformance.accepted;
      if (!stored || stored.reason !== accepted.reason || Number(stored.covers_version) !== Number(doc.version)) {
        throw new DatabaseError(`The acceptance did not persist on ${doc_id}.`, 'accept_nonconformance', { code: 'EMET-DB-032' });
      }
      return {
        doc_id, verified: true, version: doc.version, covers_version: doc.version,
        accepted, failures_accepted: current.failures || [],
        ...(gapWarnings.length ? { warnings: gapWarnings } : {}),
        grant_id: stamp.grant_id,
        ...(acceptClaim.warning ? { claimed_tag_warning: acceptClaim.warning } : {}),
        note: 'The marker is retained with this acceptance beside it. It covers this revision only - the next write is validated fresh, and accepted markers stay counted at session start, separately from open ones.'
      };
    } finally { await client.close(); }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to accept nonconformance: ${error.message}`, 'accept_nonconformance', { code: 'EMET-DB-033' });
  }
}

// ============================================
// DOC-STORE PARTIAL UPDATES (added 2026-08-24)
// Server-side read-modify-write. The whole point: existing content never
// crosses the wire, so document size stops being bounded by an MCP client's
// context/output budget. All three delegate the actual write to writeDoc(),
// which owns archiving to documents_history, version increment, and the
// sha256 read-back -- one write path, not four.
// ============================================

function _assertStr(v, name) {
  if (typeof v !== 'string' || v.length === 0) {
    throw new ValidationError(`${name} must be a non-empty string`, { code: 'EMET-DOC-051' });
  }
}

function _assertVersion(cur, expected_version, tool) {
  if (expected_version === undefined || expected_version === null) return;
  if (cur.version !== expected_version) {
    throw new ValidationError(
      `${tool}: version conflict - document is at v${cur.version}, caller expected v${expected_version}. Re-read and retry.`
    , { code: 'EMET-DOC-052' });
  }
}

/** Find `needle` in `hay`; require exactly one occurrence. Returns [before, after]. */
function _splitUnique(hay, needle, tool, what, doc_id) {
  const parts = hay.split(needle);
  const n = parts.length - 1;
  if (n === 0) throw new ValidationError(`${tool}: ${what} not found in ${doc_id}`, { code: 'EMET-DOC-053' });
  if (n > 1) {
    throw new ValidationError(
      `${tool}: ${what} matches ${n} times in ${doc_id} - must match exactly once. Add surrounding context to disambiguate.`
    , { code: 'EMET-DOC-054' });
  }
  return [parts[0], parts[1]];
}

export async function patchDoc(doc_id, old_str, new_str, updated_by = null, expected_version = null, logger = null, options = {}) {
  try {
    _assertStr(doc_id, 'doc_id');
    refuseBotMainRecord(doc_id, updated_by, 'patch_doc', {
      ...(options && options.condense_approved === true ? { condenseApproved: true } : {})
    });
    _refuseRecordAmendment(doc_id, 'patch_doc');
    if (!(Array.isArray(options.edits) && options.edits.length)) _assertStr(old_str, 'old_str');
    const reason = options && options.reason;
    if (typeof reason !== 'string' || reason.trim().length < 10) {
      throw new ValidationError('patch_doc needs reason (at least 10 characters). Nothing was written.', { code: 'EMET-DOC-055' });
    }
    const cur = await readDoc(doc_id, logger);
    _assertVersion(cur, expected_version, 'patch_doc');
    if (isDropDoc(doc_id)) throw new ValidationError('patch_doc: a drop is write-once. Use a new id. Nothing was written.', { code: 'EMET-DOC-056' });
    const edits = Array.isArray(options.edits) && options.edits.length
      ? options.edits
      : [{ old_str, new_str }];
    for (const edit of edits) {
      if (typeof edit.old_str !== 'string' || edit.old_str.length === 0) throw new ValidationError('old_str must be a non-empty string', { code: 'EMET-DOC-057' });
      if (typeof edit.new_str !== 'string') throw new ValidationError('new_str must be a string (empty string allowed = delete)', { code: 'EMET-DOC-058' });
      _splitUnique(cur.content, edit.old_str, 'patch_doc', 'old_str', doc_id);
    }
    const spans = edits.map((edit) => {
      const at = cur.content.indexOf(edit.old_str);
      return { at, len: edit.old_str.length, new_str: edit.new_str };
    });
    const ordered = [...spans].sort((a, b) => a.at - b.at);
    for (let i = 1; i < ordered.length; i++) {
      if (ordered[i].at < ordered[i - 1].at + ordered[i - 1].len) throw new ValidationError('patch_doc: edits overlap. Nothing was written.', { code: 'EMET-DOC-059' });
    }
    let next = cur.content;
    for (const span of [...spans].sort((a, b) => b.at - a.at)) next = next.slice(0, span.at) + span.new_str + next.slice(span.at + span.len);
    if (doc_id === stateDoc()) {
      if ((await unretiredBootDrops(options && options.session_id)).length) throw new ValidationError('patch_doc: unhandled drops were listed at this session boot and must be retired with retire_doc before the board is edited. Nothing was written.', { code: 'EMET-MEM-027' });
      const ids = (text) => new Set([...String(text || '').matchAll(/\bB-\d+\b/g)].map((m) => m[0]));
      const added = [...ids(next)].filter((id) => !ids(cur.content).has(id));
      if (added.length && !(options && options.origin)) throw new ValidationError('patch_doc: an added board row needs origin. Nothing was written.', { code: 'EMET-MEM-028' });
      const checked = validateDocument(doc_id, next, cur.content);
      if (checked && checked.verdict === 'nonconforming') {
        throw new ValidationError(`patch_doc: the board edit is nonconforming. ${(checked.failures || []).join('; ')} Nothing was written.`, { code: 'EMET-MEM-029' });
      }
    }
    const res = await writeDoc(doc_id, next, updated_by, null, logger, {
      edited: true, reason, origin: options.origin || null, session_id: options.session_id || null,
      resolve_conflict: options && options.resolve_conflict,
      now: options && options.now,
      condense_approved: options && options.condense_approved === true,
      writer_approval_id: options && options.writer_approval_id,
      archive_doc: options && options.archive_doc
    });
    return { ...res, previous_version: cur.version, replaced: edits.length,
             size_delta: next.length - cur.content.length };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed to patch document: ${error.message}`, 'patch_doc', { code: 'EMET-DB-034' });
  }
}

// Restored 2026-09-19: both constants were dropped in thatcommit while the function
// kept referencing them, which made every semantic_recall call throw
// "SEMANTIC_RECALL_LAYERS is not defined".
const SEMANTIC_RECALL_LAYERS = ['episodic', 'semantic', 'procedural', 'meta', 'identity', 'working'];
const SEMANTIC_RECALL_INDEX = process.env.EMET_VECTOR_INDEX || 'emet_content_auto';

export async function semanticRecall(query, layer = null, limit = 10, logger = null, options = null, dbManager = null) {
  try {
    if (!query || typeof query !== 'string' || query.trim() === '') {
      throw new ValidationError('query', 'query must be a non-empty string', { code: 'EMET-MEM-030' });
    }
    if (query.length > CONTENT_LIMITS.MAX_QUERY_LENGTH) {
      throw new ValidationError('query', `query exceeds maximum length of ${CONTENT_LIMITS.MAX_QUERY_LENGTH}`, { code: 'EMET-VAL-008' });
    }
    const validatedLimit = validateLimit(limit);
    const layers = layer ? [validateLayer(layer)] : SEMANTIC_RECALL_LAYERS;
    // vectorRecall is the in-memory stand-in. Production has no such method
    // and uses Atlas. The stand-in lets a test see history and rank without a
    // vector index. It does not change what Atlas returns.
    const useStandIn = !!(dbManager && typeof dbManager.vectorRecall === 'function');

    const client = useStandIn ? null : await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 });
    try {
      const db = client ? client.db(MONGODB_DB) : null;
      const results = [];
      for (const l of layers) {
        if (useStandIn) {
          const docs = await dbManager.vectorRecall(l, query.trim(), validatedLimit);
          results.push(...collectSemanticHits(docs, l));
          continue;
        }
        const col = db.collection(`${COLLECTION_PREFIX}${l}`);
        const docs = await col.aggregate([
          { $vectorSearch: {
              index: SEMANTIC_RECALL_INDEX,
              path: 'content',
              query: query.trim(),
              numCandidates: candidateBound(validatedLimit),
              limit: validatedLimit,
              // THE INDEX-LEVEL PRE-FILTER ON is_live WAS REMOVED 2026-09-13.
              // It excluded superseded rows from Atlas before ranking, which is
              // exactly what the user's decision reverses: a parent surfaces so
              // a revision is read in the context of what it revised.
              //
              // THE COST, STATED RATHER THAN DISCOVERED LATER: this is a ranked
              // top-N path, so both halves of a supersession chain can now occupy
              // slots that previously held two distinct entries. That is the price
              // of the context, and it is a real one on this path in a way it is
              // not on the unranked paths. If it bites, the fix is to rank the
              // chain as one and return the live entry with its parent attached -
              // NOT to quietly re-hide the parent.
              //
              // is_live remains a `filter` field on the configured vector index on
              // all six layers; nothing was removed from the index. Retained note:
              // {superseded_by: {$eq: null}} returns ZERO rows here because vector
              // filters do not match null, which is why the boolean exists at all.
          } },
          { $project: { _id: 0, id: 1, timestamp: 1, content: 1, context: 1,
                        importance: 1, emotional_intensity: 1, metadata: 1, sha256: 1, metadata_sha256: 1,
                        superseded_by: 1, superseded_at: 1, valid_until: 1, is_live: 1,
                        score: { $meta: 'vectorSearchScore' } } }
        ]).toArray();
        // Expired and superseded hits stay. collectSemanticHits marks them;
        // it does not drop them. Current entries rank ahead of ended ones.
        results.push(...collectSemanticHits(docs, l));
      }
      const ranked = rankSemanticHits(results, query);
      const top = applyReadLimit(ranked, validatedLimit, options && options.history === true);
      logger?.info('Semantic recall completed', { layers: layers.length, resultsFound: top.length });
      return { count: top.length, query: query.trim(), layers_searched: layers, results: top };
    } finally { if (client) await client.close(); }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed semantic recall: ${error.message}`, 'semantic_recall', { code: 'EMET-DB-035' });
  }
}



// ============================================
// TOOL DEFINITIONS
// ============================================

/**
 * MCP tool definitions
 */

// ============================================
// CORPUS RECALL (Stage B, 2026-07-27)
// Semantic search over an optional corpus collection you populate yourself.
// ============================================

const CORPUS_RECALL_INDEX = process.env.EMET_CORPUS_INDEX || 'corpus_content_auto';
// Corpus names are whatever you populate. Empty by default - this tool returns
// nothing until you load documents into the corpus collection yourself.
const CORPUS_VALUES = (process.env.EMET_CORPORA || '').split(',').map(s => s.trim()).filter(Boolean);

export async function corpusRecall(query, corpus = null, limit = 5, logger = null) {
  try {
    if (!query || typeof query !== 'string' || query.trim() === '') {
      throw new ValidationError('query', 'query must be a non-empty string', { code: 'EMET-MEM-030' });
    }
    if (query.length > CONTENT_LIMITS.MAX_QUERY_LENGTH) {
      throw new ValidationError('query', `query exceeds maximum length of ${CONTENT_LIMITS.MAX_QUERY_LENGTH}`, { code: 'EMET-VAL-008' });
    }
    const validatedLimit = Math.min(Math.max(parseInt(limit) || 5, 1), 25);
    // An empty EMET_CORPORA means "unrestricted", not "nothing allowed".
    if (corpus && CORPUS_VALUES.length && !CORPUS_VALUES.includes(corpus)) {
      throw new ValidationError('corpus', `corpus must be one of: ${CORPUS_VALUES.join(', ')}`, { code: 'EMET-MEM-032' });
    }
    const client = await connectMongo(MONGODB_URI, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 });
    try {
      const db = client.db(MONGODB_DB);
      const col = db.collection(process.env.EMET_CORPUS_COLLECTION || 'corpus_chunks');
      // Native corpus filter on the index (filter field added 2026-07-27); dedupe post-search.
      const fetchN = validatedLimit * 3;
      const vs = {
        index: CORPUS_RECALL_INDEX,
        path: 'content',
        query: query.trim(),
        numCandidates: Math.max(fetchN * 20, 300),
        limit: fetchN
      };
      if (corpus) vs.filter = { corpus: { $eq: corpus } };
      const docs = await col.aggregate([
        { $vectorSearch: vs },
        { $project: { _id: 1, corpus: 1, video_id: 1, video_title: 1, url: 1, chunk_seq: 1,
                      start_sec: 1, content: 1, epistemic: 1, work: 1, story_num: 1, topic: 1,
                      score: { $meta: 'vectorSearchScore' } } }
      ]).toArray();
      const filtered = corpus ? docs.filter(d => d.corpus === corpus) : docs;
      const perKey = {}; const out = [];
      for (const d of filtered) {
        const key = `${d.corpus}:${d.video_id || d.work || d.video_title}`;
        perKey[key] = (perKey[key] || 0) + 1;
        if (perKey[key] <= 2) out.push(d);
        if (out.length >= validatedLimit) break;
      }
      const results = out.map(d => ({
        corpus: d.corpus,
        title: d.video_title,
        url: d.url ? (d.start_sec != null ? `${d.url}&t=${Math.floor(d.start_sec)}s` : d.url) : null,
        start_sec: d.start_sec != null ? d.start_sec : null,
        epistemic: d.epistemic || null,
        score: d.score,
        content: d.content,
        chunk_id: d._id
      }));
      logger?.info('Corpus recall completed', { corpus: corpus || 'all', resultsFound: results.length });
      return { count: results.length, query: query.trim(), corpus: corpus || 'all', results };
    } finally { await client.close(); }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof EmetError) throw error;
    throw new DatabaseError(`Failed corpus recall: ${error.message}`, 'corpus_recall', { code: 'EMET-DB-036' });
  }
}

import { digest, verifyDocument, verifyLayerEntry, integrityOf, digestMetadata, metadataIntegrityOf, signDigests, signatureIntegrityOf, signatureCoversPriorMetadata, chainIntegrityOf, AlephError } from './aleph.js';
import { parseMetadata } from './metadata.js';
export { parseMetadata, isLegacyMetadataString, isMetadataPath } from './metadata.js';
import { validateProvenance, provenanceColumns } from './provenance.js';
export { validateProvenance, provenanceColumns, resolveProvenance, crossCheckProvenance } from './provenance.js';
export { digest, verifyDocument, verifyLayerEntry, integrityOf, canonicalJson, digestMetadata, metadataIntegrityOf, signDigests, signatureIntegrityOf, signatureCoversPriorMetadata, AlephError } from './aleph.js';
import { annotate } from './annotations.js';
export { sessionClose, CLOSE_PROTOCOL } from './session.js';
export { findGaps, gapCounts, GAP_CLASSES } from './gaps.js';
export { TOOL_ANNOTATIONS } from './annotations.js';

export { DISCIPLINE_SUMMARY } from './disciplines.js';
export { FLOOR, FLOOR_REASSERTION, FLOOR_SECTIONS, PRECEDENCE, readFloor } from './floor.js';

export {
  initialize,
  setupStatus,
  setupComplete,
  verifyConnection,
  SETUP_INTERVIEW
} from './setup.js';

/**
 * Who may mint a guest or member code. The local stdio actor has no person id
 * and is the owner. HTTP still requires a loaded person whose role is owner.
 * An in-process actor that names a person is checked the same way.
 */
async function codeCreator(dbManager) {
  const { currentActor, getPerson } = await import('./persons.js');
  const actor = currentActor();
  if (actor.transport === 'stdio' || (actor.transport !== 'http' && !actor.personId)) {
    return actor.personId || LOCAL_SUBJECT;
  }
  if (!actor.personId) return null;
  const person = await getPerson(dbManager.db, actor.personId);
  if (!person || person.role !== 'owner') return null;
  return actor.personId;
}

export async function inviteCreate(dbManager, { display_name, scopes, days, source } = {}, logger = null) {
  const { currentActor: actorNow } = await import('./persons.js');
  const { refuseKeyOwnerTool } = await import('./key-door.js');
  refuseKeyOwnerTool(actorNow(), 'emet_invite_create');
  if (!display_name || !String(display_name).trim()) {
    throw new ValidationError('display_name is required — the name the guest will be known by', { code: 'EMET-AUTH-029' });
  }
  await dbManager.getConnection('working');
  const { createInvite, INVITES_FROZEN, INVITES_FROZEN_REASON } = await import('./invites.js');
  if (INVITES_FROZEN) throw new ValidationError(INVITES_FROZEN_REASON, { code: 'EMET-AUTH-030' });
  const { registeredSourceTags } = await import('./setup.js');
  const actor = await codeCreator(dbManager);
  if (!actor) throw new ValidationError('Only the owner can create invites', { code: 'EMET-AUTH-036' });
  const requested = Array.isArray(scopes) ? scopes : ['emet.read'];
  if (requested.length !== 1 || requested[0] !== 'emet.read') {
    throw new ValidationError('A guest invite accepts only emet.read', { code: 'EMET-AUTH-031' });
  }
  const registry = registeredSourceTags();
  const tag = typeof source === 'string' ? source.trim() : '';
  if (isLegacyBoundHostSpelling(tag)) {
    throw new ValidationError('source', 'use bound-host. Nothing was created.', { code: 'EMET-AUTH-045' });
  }
  if (registry.length && tag && !registry.includes(tag)) {
    throw new ValidationError('source', 'A guest invite source must be a registered tag. Nothing was created.', { code: 'EMET-AUTH-032' });
  }
  const out = await createInvite(dbManager.db, {
    created_by: actor,
    display_name,
    scopes: ['emet.read'],
    days: days || 14,
    source_tag: tag || null
  });
  logger?.info?.('Invite created', { display_name: out.display_name });
  return {
    ...out,
    note: 'Show the code once. It is not stored in the clear. The guest pastes it on the connect screen instead of the passphrase.'
  };
}

export async function memberAccessCreate(dbManager, { display_name, days, source } = {}, logger = null) {
  const { currentActor } = await import('./persons.js');
  const { refuseKeyOwnerTool } = await import('./key-door.js');
  refuseKeyOwnerTool(currentActor(), 'emet_member_access_create');
  if (!display_name || !String(display_name).trim()) {
    throw new ValidationError('display_name is required \u2014 the name the member will be known by', { code: 'EMET-AUTH-033' });
  }
  await dbManager.getConnection('working');
  const { createMemberAccess, MEMBER_ACCESS_FROZEN, MEMBER_ACCESS_FROZEN_REASON } = await import('./invites.js');
  if (MEMBER_ACCESS_FROZEN) throw new ValidationError(MEMBER_ACCESS_FROZEN_REASON, { code: 'EMET-AUTH-034' });
  const { actorIsCos } = await import('./attribution.js');
  const { isOwlIdentity } = await import('./owl.js');
  const { isMasterBlasterActor } = await import('./writer-approval.js');
  const who = currentActor();
  const aiWriter = isOwlIdentity(who) || (who.transport === 'http' && (isMasterBlasterActor(who) || actorIsCos(who) || (who.sourceTag && isBotTag(who.sourceTag))));
  if (aiWriter) {
    throw new ValidationError('An AI cannot grant a writer. The owner decides on /owner/chooser with an owner session. Nothing was created.', { code: 'EMET-AUTH-043' });
  }
  const { registeredSourceTags } = await import('./setup.js');
  const actor = await codeCreator(dbManager);
  if (!actor) throw new ValidationError('Only the owner can create EMET Member Access', { code: 'EMET-AUTH-037' });
  const registry = registeredSourceTags();
  const tag = typeof source === 'string' ? source.trim() : '';
  if (isLegacyBoundHostSpelling(tag)) {
    throw new ValidationError('source', 'use bound-host. Nothing was created.', { code: 'EMET-AUTH-045' });
  }
  if (registry.length && tag && !registry.includes(tag)) {
    throw new ValidationError('source', 'A member code source must be a registered tag. Nothing was created.', { code: 'EMET-AUTH-035' });
  }
  const out = await createMemberAccess(dbManager.db, { created_by: actor, display_name, days: days || 14, source_tag: tag || null });
  logger?.info?.('EMET Member Access created', { display_name: out.display_name });
  return {
    ...out,
    label: 'EMET Member Access',
    note: 'Show the code once. It is not stored in the clear. This is not EMET Guest Access. The person pastes it on the connect screen. They get a new person id with read and write access, never the owner identity.'
  };
}

// Raw tool definitions. Exported as TOOLS below, with annotations attached.
const TOOL_DEFINITIONS = [
  {
    name: "emet_initialize",
    description: "START HERE. Call this FIRST in every session, before answering anything that might have prior context, and always when the user opens with 'initialize', 'start', 'begin', 'hello' or similar. It is the only setup step a user should ever have to know about. A large startup comes in pages: read `page_notice` first and call again with the page it names until the last page, before replying. If this memory store is new it returns a short interview to run conversationally; if it is established it returns who you are, how you speak (`character`, when the store keeps one - authoritative on voice for the whole session), who you are serving, and where things were left. The user never needs to know which case applied. When EMET_TAG_HANDOFFS is warn or enforce, the startup also carries handoff_view, a stamp computed on read and not stored. A write tag also receives its own handoff section and any stale-open mark. A read-only tag receives the view only. Off, the default, adds none of that.",
    inputSchema: {
      type: "object",
      properties: {
        recent_limit: { type: "number", description: "How many recent context entries to return (default 5)." },
        page: { description: "The startup is served in pages when it is larger than one result (each page fits under 20,000 bytes). Omit for page 1; every page but the last says which page to ask for next - call again with that page, before replying, until a page says it is the last. \"all\" returns the whole startup in one result, for a host with no size limit." },
        load_id: { type: "string", description: "The load_id your startup returned in `startup_page.load_id`: every emet_initialize result carries one (each page of a paged startup, the whole startup with page \"all\" or when it fits one result, and a store that is not set up yet). Pass it with every later page so all pages come from the same startup, and pass the same load_id to emet_session_open so its startup page check runs on this startup." },
        source: { type: "string", description: "Your own source tag (the bot or host you are). The startup then reports the tag your writes will carry and its approval state." }
      }
    }
  },
  {
    name: "emet_status",
    description: "Diagnostic in one call (replaces emet_setup_status, get_status and emet_verify_connection, 2026-09-27). Reports environment, database, collections, vector index, whether identity and user documents exist, and per-layer counts and health. Pass probe: true to also prove the write path - connect, write a probe document, read the same value back, remove it; a read alone cannot reveal a broken write path. Pass session_id to read that session: `session.state` is open, closed, or absent, or unreadable when the session row cannot be read (the rest of the status still returns, and the asked id is not echoed). A part id is read as its base session. Prefer emet_initialize for a normal session start. Also reports checkpoint on every call: due when an open session's last verbatim save, or the open itself when no transcript is saved, is at least 24 hours old. A session covered by a current conforming records/ disposition (templates/SESSIONDISPOSITION.md) is not listed as checkpoint-due. A row that names an inserted_id dispositions that transcript only and does not close the session. The disposition is not a receipt. Save that verbatim text with emet_transcript_append or save_transcript, under the open session or the daily YYYY-MM-DD_chat-daily session. emet_session_close cites the saved parts. A store that cannot be read sets checkpoint.unread and does not claim the save is current.",
    inputSchema: {
      type: "object",
      properties: {
        probe: { type: "boolean", description: "Also write and read back a probe document (default false). Use after a deploy or a configuration change." },
        source: { type: "string", description: "Your own source tag. The status then reports the tag your writes will carry and its approval state." },
        session_id: { type: "string", description: "A transcript session id from emet_session_open, or one of its part ids. The result's session.state is open, closed, or absent, or unreadable when that session cannot be read." }
      }
    }
  },
  {
    name: "emet_setup_complete",
    description: "First-time setup, the owner's only: record the user's interview answers as bootstrap/IDENTITY.md, bootstrap/CHARACTER.md and bootstrap/USER.md and as an identity-layer entry, and create the owner person. Every write is read-back verified. Refused under a bot tag. On a store that is already set up it is refused unless reissue is true (the owner's explicit word): a re-run writes new versions of the user's identity documents; prior versions are archived, never destroyed. answers.more_than_one_bot is optional. Absent or no leaves sub-keys off. yes writes EMET_SUBKEYS=1, a generated pepper and EMET_SUBKEY_PEPPER_VERSION=1 into .env only when that file is the config source, after the store writes succeed, and does not turn the flag on in this process. A hosted server refuses yes and returns the three variables to set, then redeploy. See docs/SUBKEYS.md. answers.bot_team_backup is optional. Yes or no, in the user's words, the same way as more_than_one_bot. Yes and Yes. record the flag. yes is the recommended choice. Absent or no leaves bot-team backup off. Anything else, including a non-string, is refused before a write. Setup does not copy prompts or settings.",
    inputSchema: {
      type: "object",
      properties: {
        answers: {
          type: "object",
          description: "Answers keyed exactly as the interview questions returned by emet_initialize.",
          properties: {
            assistant_name: { type: "string" },
            assistant_character: { type: "string" },
            user_name: { type: "string" },
            user_context: { type: "string" },
            user_preferences: { type: "string" },
            source_tag: { type: "string" },
            more_than_one_bot: { type: "string", description: "Optional. yes or no, in the user's words. Absent or no leaves sub-keys off. yes turns them on only when this server reads .env. Do not invent this answer." },
            bot_team_backup: { type: "string", description: "Optional. Yes or no, in the user's words. Yes and Yes. count as yes. yes is the recommended choice and records bot-team backup as on. Absent or no leaves it off. A non-string is refused. Do not invent this answer." }
          },
          required: ["assistant_name", "assistant_character", "user_name", "user_context"]
        },
        reissue: { type: "boolean", description: "Only on the owner's explicit word: re-run setup on a store that is already set up. Without it, a re-run is refused and nothing is written." },
        source: { type: "string", description: "Your source tag. Setup is refused under a bot tag." }
      },
      required: ["answers"]
    }
  },
  {
    name: "corpus_recall",
    description: "Semantic search over an optional supplementary knowledge corpus that the user has loaded separately from memory. Returns nothing unless a corpus has been populated; this is not where session memory lives.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Natural-language query (raw text; concept match, phrased however the experience is phrased)"
        },
        corpus: {
          type: "string",
                    description: "Optional: restrict to one corpus name"
        },
        limit: {
          type: "number",
          description: "Max results (default 5, max 25)"
        }
      },
      required: ["query"]
    }
  },

  {
    name: "recall",
    description: "Search memories by keyword. Ranked by how many of your words match, then by importance. Current entries come first in every order. Pass order: 'latest' for time order. A standalone latest, newest, or most recent, together with other words, also asks for time order: it reorders those matches and does not change which rows match. A hyphenated word such as latest-budget, a negated 'not the latest', and a bare 'latest' are ordinary keywords. Expired and superseded entries stay in the result, marked with their end date and what replaced them. Pass history: true to read ended entries when current ones fill the limit.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query to match against memory content. order: 'latest' is how you ask for time order. A standalone latest, newest, or most recent reorders the other words' matches."
        },
        layer: {
          type: "string",
          enum: ["episodic", "semantic", "procedural", "meta", "identity", "working"],
          description: "Optional: Search only in specific layer"
        },
        limit: {
          type: "number",
          description: "Maximum number of results to return (default: 10)"
        },
        history: {
          type: "boolean",
          description: "Return ended entries (superseded or expired), marked, up to limit. Default false: ended entries are included after current ones until limit."
        },
        order: {
          type: "string",
          enum: ["latest"],
          description: "Pass 'latest' for time order: current matches first, then newer ones. This does not change which rows match the query."
        }
      },
      required: ["query"]
    }
  },
  {
    name: "query_layer",
    description: "Query a specific memory layer with structured filters",
    inputSchema: {
      type: "object",
      properties: {
        layer: {
          type: "string",
          enum: ["episodic", "semantic", "procedural", "meta", "identity", "working"],
          description: "Memory layer to query"
        },
        options: {
          type: "object",
          description: "Query options with structured filters",
          properties: {
            filters: {
              type: "object",
              description: "Structured filter conditions (safe parameterized queries)",
              properties: {
                importance_min: { type: "number", description: "Minimum importance (0-1)" },
                importance_max: { type: "number", description: "Maximum importance (0-1)" },
                importance_bucket: { type: "string", description: "Named bucket: constitutive, durable, binding, event, or scratch. Maps to that band's numeric range so older rows still match." },
                emotional_intensity_min: { type: "number", description: "Minimum emotional intensity (0-1)" },
                emotional_intensity_max: { type: "number", description: "Maximum emotional intensity (0-1)" },
                timestamp_after: { type: "number", description: "Unix timestamp - memories after this time" },
                timestamp_before: { type: "number", description: "Unix timestamp - memories before this time" },
                content_contains: { type: "string", description: "Text to search in content/event" },
                context_contains: { type: "string", description: "Text to search in context" },
                id: { type: "number", description: "Exact memory ID" }
              }
            },
            limit: { type: "number", description: "Max results (1-1000, default: 10)" },
            order_by: { type: "string", description: "Sort field and direction, e.g. 'importance DESC' or 'timestamp DESC'. Fields: id, timestamp, importance, emotional_intensity, content, context. Default is importance descending. Current entries come first in every order, including timestamp. Anything else falls back to importance descending." },
            include_superseded: { type: "boolean", description: "Accepted, and it does not hide anything. Superseded and expired entries are always returned, marked with their end date and what replaced them. Current entries are listed first." },
            history: { type: "boolean", description: "Return ended entries only, up to limit, so a page full of current entries cannot leave them out. Default false: ended entries follow the current ones until limit." }
          }
        }
      },
      required: ["layer"]
    }
  },
  {
    name: "save_to_layer",
    description: "Save memory to a specific layer with full control over metadata. PASS session_id - your transcript session from emet_session_open - on every save made inside a session: the server stamps derived_from with the exchange in progress. Semantic and procedural entries are REFUSED without a source (session_id, or metadata.derived_from); nothing is written when refused. When you learn a correction, pass supersedes in this same call: the old row is marked superseded and points at the new id. It stays stored. Nothing is deleted. EMET_SUPERSEDE_CHECK defaults to warn. The warn check needs metadata.subject and metadata.claim: a save with no metadata.subject is not checked. A same-subject disagreement this save does not name comes back on the receipt with the candidate ids and does not block. off, 0, false, and a blank value silence that check. enforce, true, 1, and any other value fall back to warn. stderr names each unrecognized value once per process. emet_status and startup include that value on every call. Blocking is not this revision. The parents_marked receipt includes the first 80 characters of each marked parent row's content.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: {
          type: "string",
          description: "Your transcript session id (from emet_session_open). The server reads that session's counter and stamps derived_from {session_id, exchange_start, exchange_end} with the exchange in progress. Ignored when metadata.derived_from is given. Required in practice for semantic and procedural saves made in a session."
        },
        layer: {
          type: "string",
          enum: ["episodic", "semantic", "procedural", "meta", "identity", "working"],
          description: "Target memory layer"
        },
        content: {
          type: "string",
          description: "Memory content to save"
        },
        supersedes: {
          description: "Positive integer id, or an array of them, of current rows in this same layer that this save replaces. Those rows are marked superseded in this call and point at the new id. They stay stored. Nothing is deleted. A missing id or a row that is already superseded refuses the save and writes nothing. Episodic refuses this. metadata.supersedes is the same single id when this argument is omitted. When you learn a correction, pass this in the same save."
        },
        metadata: {
          type: "object",
          description: "Full metadata control",
          properties: {
            importance: { description: "Bucket word (constitutive|durable|binding|event|scratch), optional :low|:mid|:high, or a number kept for compatibility." },
            importance_bucket: { type: "string", description: "constitutive|durable|binding|event|scratch" },
            importance_degree: { type: "string", description: "low|mid|high — only when degree inside the bucket matters" },
            emotional_intensity: { type: "number" },
            context: { type: "string" },
            source: { type: "string", description: "Which host produced this write. A shared default tag is ambiguity, not attribution. With EMET_TAG_HANDOFFS off, an HTTP caller may still name a tag here. With the flag at warn or enforce, HTTP uses the credential's tag, and a declared tag that differs is refused (EMET-DOC-088). Stdio keeps the declared tag." },
            tags: { type: "array", items: { type: "string" } },
            valid_until: { type: "number", description: "Unix seconds. After this the entry is marked ended and stays in recall and queries, with this date as its end date. It is not hidden and it is not deleted." },
            derived_from: {
              type: "object",
              description: "Where this entry came from, so the claim can be checked later. Either the transcript span it was drawn from - {session_id, exchange_start, exchange_end} - or, for an entry consolidated from other entries, {entries: [id, ...]}. One or the other, never both. REQUIRED on semantic and procedural entries unless session_id is passed (the server then stamps it): an assertion whose source cannot be reached is a claim the system merely happens to hold. Never guess - a nearest-timestamp guess recorded as a citation is worse than no citation."
            }
          }
        }
      },
      required: ["layer", "content"]
    }
  },
  {
    name: "revise_memory",
    description: "Supersede an existing entry with a revised one (supersession, not mutation). Creates a NEW entry carrying metadata.supersedes=<target_id> and marks the target with superseded_by and superseded_at. The old entry stays readable: it is not hidden and is_live is not cleared. Recall, query_layer and semantic_recall return it marked with that end date and the id of the new entry. The current entry is listed first. Episodic revision is prohibited - events are immutable. The parents_marked receipt includes the first 80 characters of each marked parent row's content.",
    inputSchema: {
      type: "object",
      properties: {
        layer: {
          type: "string",
          enum: ["semantic", "procedural", "meta", "identity", "working"],
          description: "Layer of the entry being revised (episodic is prohibited)"
        },
        target_id: {
          type: "number",
          description: "ID of the entry this revision supersedes"
        },
        content: {
          type: "string",
          description: "Full revised content - must stand alone without the superseded entry"
        },
        metadata: {
          type: "object",
          description: "Metadata for the new entry (supersedes is set automatically; include source tag)"
        }
      },
      required: ["layer", "target_id", "content"]
    }
  },
  {
    name: "revise_transcript",
    description: "Supersede a stored transcript part with a corrected one. Nothing is edited or deleted: a NEW document is written under the same session_id with an incremented revision and a pointer to its parent, and the parent is marked superseded. Use when a saved part has a mispaired, missing or wrong exchange. The reason parameter is required - an unexplained correction is a silent rewrite. To ADD a new part, use save_transcript instead. Allowed on a closed session (a correction deletes nothing), but there a revision may only correct the exchanges the part already holds - never add new ones - and must carry exactly the same exchange numbers (none dropped or repeated; numbers sent as text are stored as numbers).",
    inputSchema: {
      type: "object",
      properties: {
        session_id: {
          type: "string",
          description: "The session_id of the part to correct, e.g. '2026-09-04_x_verbatim_part14'. Must already exist."
        },
        exchanges: {
          type: "array",
          description: "The COMPLETE corrected exchange list for this part, verbatim. A revision replaces the whole part.",
          items: {
            type: "object",
            properties: {
              exchange_index: { type: "number" },
              user_message: { type: "string" },
              assistant_message: { type: "string" },
              timestamp: { type: "number" }
            }
          }
        },
        reason: {
          type: "string",
          description: "What was wrong and how this differs. Required, minimum 10 characters. This is the audit record of the correction."
        },
        session_start: { type: "number", description: "Optional. Defaults to the parent's." },
        session_end: { type: "number", description: "Optional. Defaults to the parent's." },
        source: { type: "string", description: "Source tag - which host produced this write. Defaults to the parent's." },
        channel: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." }
      },
      required: ["session_id", "exchanges", "reason"]
    }
  },
  {
    name: "query_transcripts",
    description: "Retrieve session transcripts - the second tier, word for word. Reads the live store written by save_transcript AND the legacy archive (exchanges written by earlier hosts, June 2025 to June 2026), grouped into the same session shape; every result carries `source` naming the collection it came from. Nothing is migrated between them. Use it when a layer entry is relevant but thin: the transcript around its timestamp holds the depth the layer compressed out.",
    inputSchema: {
      type: "object",
      properties: {
        timestamp_start: {
          type: "number",
          description: "Unix timestamp - start of time range (filters by session_start)"
        },
        timestamp_end: {
          type: "number",
          description: "Unix timestamp - end of time range (filters by session_start)"
        },
        session_id: {
          type: "string",
          description: "Optional: Filter by specific session ID (e.g. '2026-04-16_001')"
        },
        limit: {
          type: "number",
          description: "Maximum number of sessions to return (default: 50, max: 500)"
        }
      },
      required: ["timestamp_start", "timestamp_end"]
    }
  },
    {
    name: "save_transcript",
    description: "FALLBACK. The primary path is emet_session_open then emet_transcript_append after every reply; use this only where a host cannot append per reply. Saves the full word-for-word dialog of a session - full transcripts only, no summaries. Pass exchanges in the call. The server does not read a file. Refused for a session that was closed complete.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: {
          type: "string",
          description: "Unique session identifier, e.g. 'claude_project_2026-05-23_001'"
        },
        session_start: {
          type: "number",
          description: "Unix timestamp — session start"
        },
        session_end: {
          type: "number",
          description: "Unix timestamp — session end (optional, defaults to now)"
        },
        exchanges: {
          type: "array",
          description: "Claude.ai Project mode: full array of exchange objects for this session",
          items: {
            type: "object",
            properties: {
              exchange_index: { type: "number" },
              user_message: { type: "string" },
              assistant_message: { type: "string" },
              timestamp: { type: "number", description: "Optional Unix timestamp for this exchange" }
            },
            required: ["user_message", "assistant_message"]
          }
        },
        source: { type: "string", description: "Source tag - which host produced this write. One name on every write since 2026-09-27." },
        channel: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." }
      },
      required: ["session_id", "session_start", "exchanges"]
    }
  },
  {
    name: "emet_session_open",
    description: "Open a transcript session. Returns session_id, dated in the configured local time zone (EMET_TIMEZONE, default America/New_York). A slug that already begins with YYYY-MM-DD_ (month 01-12, day 01-31) is not dated again, even when that date is not the local day. A slug whose id is already CLOSED is never reopened: the session opens as <id>-2, -3, ... and the result's `notice` says so. Pass load_id from your startup pages (startup_page.load_id on every emet_initialize page) so the startup page check runs on your own startup; an open without load_id, or with a page of that startup never fetched, is refused (the refusal says how to pass). After every reply, call emet_transcript_append with that id and the one exchange that just happened. Do not dump the whole chat at close. When EMET_TAG_HANDOFFS is warn or enforce, the result also carries handoff_view (the stamp, including as_of), own_handoff, and stale_open. An open session with material work is an in-progress line. After EMET_STALE_OPEN_HOURS it is stale-open. Those fields are not part of load_id. With EMET_TAG_HANDOFFS at warn or enforce, HTTP uses the credential's tag, and a declared tag that differs is refused (EMET-DOC-088). With the flag off that check does not run.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Short name for the session, e.g. grok-init. A slug that already begins with YYYY-MM-DD_ (month 01-12, day 01-31) is the base and is not dated again, even when that date is not the local day. Any other slug receives the local day. A closed id still opens as -2, -3, .... Parts are still _verbatim_partN." },
        source: { type: "string", description: "The write tag opening this session. On stdio this declared tag is the session tag. With EMET_TAG_HANDOFFS at warn or enforce, HTTP uses the credential's tag, and a declared tag that differs is refused (EMET-DOC-088). With the flag off that check does not run. save_to_layer puts the same tag in metadata.source." },
        load_id: { type: "string", description: "Required for the startup page check (by policy; the schema leaves it optional so older hosts can still open): the load_id from `startup_page` on your emet_initialize pages - page 1 returns it, every page carries it, and the last page names it. An open without load_id, or with a page of that load known not fetched, is refused before anything is written (gate startup_pages); the refusal names the exact calls that pass." }
      }
    }
  },
  {
    name: "emet_transcript_append",
    description: "Append ONE exchange to the session transcript. Call after every reply. Idempotent on exchange_index. Rolls to a new part after 8 exchanges. After a complete close the session takes exactly ONE more append - its closing exchange, numbered next, within EMET_CLOSE_GRACE_MINUTES (default 5) of the close; it is written into the session's last part whatever session_id it names, and the result's `closing_exchange` says it was accepted and that the session is now locked. A retry of that exchange number is answered as already saved and writes nothing. exchange_index, when given, must be a whole number of 1 or more (a number or its text). Any other append to a closed session is refused and nothing is written; that exchange belongs in the next session you open the usual way. THE FIRST SUCCESSFUL APPEND OF A SESSION IS CHECKED, at whatever exchange_index opens the transcript or becomes the lowest stored index. A refused exchange 1 does not let a higher index start the transcript. Its assistant_message must carry the measured machine line - a machine name from the install notes plus the clock reading, as the shell returned them - or the words `no local shell MCP`. Without one of those the append is refused and nothing is written.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        user_message: { type: "string" },
        assistant_message: { type: "string" },
        exchange_index: { type: "number" },
        session_start: { type: "number" },
        source: { type: "string", description: "Source tag - which host produced this write. One name on every write since 2026-09-27." },
        channel: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." }
      },
      required: ["session_id", "user_message", "assistant_message"]
    }
  },
  {
    name: "read_doc",
    description: "Read a continuity document from the versioned document store. A document longer than one page (18,000 UTF-8 bytes by default) comes back in pages: the result then carries `page` with `next_offset` - call again with that offset (and `expected_version` set to the first page's `version`) until `next_offset` is null, and do not act on a document you have only part of. If the document changes between pages the read is refused: restart from offset 0. `sha256`, `size` (characters; `size_bytes` in UTF-8 bytes), and `integrity` always describe the WHOLE document, including on a page. `integrity` is true when the stored body matches `sha256`, false when it does not (the body is still returned, with a note), and `unattested` when the document has no `sha256`. A shipped guide is not re-hashed and has no `integrity` field.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string", description: "Document id, e.g. 'STATE.md', 'HANDOFF.md', 'threads/pcb-laser-board.md', 'bootstrap/IDENTITY.md'" },
      offset: { type: "number", description: "Optional: UTF-8 byte offset to start from (default 0). Use the previous page's `page.next_offset`." },
      limit: { type: "number", description: "Optional: page size in bytes as the host receives it (default 18,000): a page ends before its JSON-escaped text plus 1,500 bytes kept for the result envelope would pass it, and never splits a character. 0 returns the whole document in one result. limit: 0 can exceed the gateway size (about 20 KB). A negative number, NaN, or a value that is not a number is refused and nothing is returned." },
      expected_version: { type: "number", description: "Optional: the `version` your first page returned. Pass it with every later page; if the document changed in between, the read is refused (restart from offset 0) so pages of two versions are never joined." },
      expected_sha256: { type: "string", description: "Optional: the `sha256` your first page returned - the same pin as expected_version, and the only pin for a shipped guide (guides have no version)." }
    }, required: ["doc_id"] }
  },
  {
    name: "read_doc_history",
    description: "Read a RETAINED revision of a document, or list the revisions retained for it. Every write archives the prior copy (nothing is deleted); this is the reader for that archive. Without a version: the list of retained revisions with their digests and dates, in version order. A list longer than one page comes back in pages. page.next_offset is the next revision index, page.has_more is true until the last page, and page.total_versions is the number of retained revision rows. Call again with offset set to page.next_offset until has_more is false. after_version set to page.next_after_version walks the same list. A list that fits in one page has no page block. With a version: that revision, re-hashed against its stored digest. A revision longer than one page comes back in pages: call again with offset = page.next_offset and expected_sha256 set to the first page's sha256 until next_offset is null. If the revision's digest changes between pages the read is refused: restart from offset 0. sha256, size, and integrity always describe the WHOLE revision, including the revision now in force. A body that does not match its stored sha256 is returned with integrity false and a note. limit: 0 returns the whole revision in one result, and that result can exceed the gateway size (about 20 KB). limit must be a number, not a string: read_doc_history refuses a string limit such as \"18000\" (EMET-DOC-081), and read_doc refuses one too. Read-only. Use it for an audit question - what did this document say at version N - or to compare a document with what it replaced. A revision written with a server stamp includes server_written_local.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string", description: "Document id, e.g. 'CHARTER.md', 'STATE.md'" },
      version: { type: "number", description: "Optional: the revision to read. Omit to list what is retained." },
      offset: { type: "number", description: "With a version: UTF-8 byte offset into that revision (default 0). Use the previous page's page.next_offset. Without a version: a whole-number index into the retained list, in version order (default 0). Use page.next_offset. Zero starts at the first retained revision. A negative number, NaN, or a value that is not a number is refused and nothing is returned. An index past the retained list is refused (EMET-DOC-091). Pass offset or after_version, not both." },
      limit: { type: "number", description: "Optional: page size in bytes as the host receives it (default 18,000): a page ends before its JSON-escaped text plus 1,500 bytes kept for the result envelope would pass it, and never splits a character. 0 returns the whole revision, or the whole list, in one result. A negative number, NaN, or a value that is not a number is refused and nothing is returned." },
      expected_sha256: { type: "string", description: "Optional, with version: the sha256 your first page returned - the retained revision's own digest. Pass it with every later page; if that digest changed in between, the read is refused (restart from offset 0) so pages of two revisions are never joined. A value that is not text is refused and nothing is returned." },
      after_version: { type: "number", description: "Optional, when listing (no version): the version the previous page ended on. Pass page.next_after_version. Omit to start at the first retained revision. Do not pass it together with a non-zero offset." }
    }, required: ["doc_id"] }
  },
  {
    name: "write_doc",
    description: "Write or update a continuity document in the document store (versioned, prior copy archived to documents_history and marked obsolete, sha256 read-back verified). A clock that cannot be formatted stores server_written_local null and the write still succeeds. RECORDS - the handoff (HANDOFF.md) and any id in EMET_RECORD_DOCS - are superseded, never amended: patch_doc is refused on them, and a new revision is written here WHOLE with `supersedes` set to the version currently in force (ISO 9001 7.5.3 / 13485 4.2.5). When EMET_TAG_HANDOFFS is warn or enforce, a write tag's handoff is HANDOFF/<tag>.md and only that credential writes it. Only the hub tag writes HANDOFF.md. A claimed tag is refused on HANDOFF/ (EMET-DOC-087). A two-segment id and a tag equal to a person id are refused (EMET-DOC-086). Another tag's handoff is refused (EMET-DOC-084). In warn, those new-prefix refusals apply at once. A registered non-hub write of HANDOFF.md or another tag's bots/ folder warns and is kept; enforce refuses it.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string" },
      content: { type: "string" },
      supersedes: { type: "number", description: "Required when writing a new revision of a RECORD (the handoff): the version currently in force, which this revision supersedes. Ignored for ordinary documents." },
      reason: { type: "string", description: "Required on a record revision (at least 10 characters). Stored as edit_reason." },
      session_id: { type: "string", description: "Transcript session id. The floor is measured from the size when this session first touched the document." },
      condense_approved: { type: "boolean", description: "Pass true only to write a revision under half the size this session first saw, or under half its largest size in the last 24 hours. The owner door may do that, or a caller that presents writer_approval_id for an approval the owner already granted for this document. A bot or a sub-key without that approval is still refused (EMET-DOC-025 on the session floor, EMET-DOC-026 on the 24 hour peak). The owner password is not an approval for a bot. reason is required. The prior revision stays in documents_history." },
      writer_approval_id: { type: "string", description: "Optional. The writer approval the owner granted, when the caller is not the owner door." },
      archive_doc: { type: "string", description: "Optional. Recorded on the new revision." },
      source: { type: "string", description: "Source tag - which host produced this write. One name on every write since 2026-09-27. With EMET_TAG_HANDOFFS at warn or enforce, HTTP refuses a declared tag that is not the credential when session_id is set (EMET-DOC-088). A call that declares no tag is kept. With the flag off that check does not run." },
      updated_by: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." }
    }, required: ["doc_id", "content"] }
  },
  {
    name: "write_doc_begin",
    description: "Open a staged write when a document will not fit in one write_doc argument. The stage is not a document and does not change the current revision. Send each part with write_doc_append, then write_doc_commit. A record (HANDOFF.md and any id in EMET_RECORD_DOCS) still needs supersedes and reason; commit writes one whole revision through write_doc. Limits: 16000 characters per part, 128 parts, 2000000 characters total, 30 minutes from begin, 4 open stages per writer. When EMET_TAG_HANDOFFS is warn or enforce, HANDOFF/<tag>.md is that kind of record too, and the same credential check as write_doc runs at commit (EMET-DOC-088). Same source, session, and writer stamp as write_doc.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string" },
      supersedes: { type: "number", description: "Required when staging a new revision of a RECORD: the version currently in force. Stored on the stage and passed to write_doc at commit." },
      reason: { type: "string", description: "Required on a record revision (at least 10 characters). Stored on the stage and passed to write_doc at commit." },
      source: { type: "string", description: "Source tag - which host produced this write. One name on every write since 2026-09-27." },
      updated_by: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." }
    }, required: ["doc_id"] }
  },
  {
    name: "write_doc_append",
    description: "Append the next ordered chunk of an open stage. part starts at 1 and increases by one. The same part with the same bytes is a no-op. A different byte string, a skipped part, or a chunk over 16000 characters is refused and the current document is unchanged.",
    inputSchema: { type: "object", properties: {
      stage_id: { type: "string", description: "The stage_id write_doc_begin returned." },
      part: { type: "number", description: "The 1-based part index. The next part is next_part from the previous call. A whole number sent as text is accepted." },
      chunk: { type: "string", description: "The next slice of the document, at most 16000 characters. Chunks are concatenated in order at commit." },
      source: { type: "string", description: "Source tag. Must be the same source the stage was begun with." },
      updated_by: { type: "string", description: "Alias of `source`. Prefer `source`." }
    }, required: ["stage_id", "part", "chunk"] }
  },
  {
    name: "write_doc_commit",
    description: "Assemble an open stage, check part_count and the sha256 of the exact assembled text (the concatenation of the parts in order, before this server redacts it), then write one revision through write_doc. A mismatch or a write_doc refusal leaves the current document unchanged and the stage open. A second commit of the same sha256 returns the first receipt and does not write another revision. A record is still one whole revision: it is superseded, never patched or appended. Commit uses the same handoff credential check as write_doc when EMET_TAG_HANDOFFS is warn or enforce (EMET-DOC-088). A call that declares no tag is kept.",
    inputSchema: { type: "object", properties: {
      stage_id: { type: "string" },
      doc_id: { type: "string", description: "The same document id the stage was begun for." },
      sha256: { type: "string", description: "Lowercase hex sha256 of the exact assembled text." },
      part_count: { type: "number", description: "How many parts were appended. Commit is refused if the stage holds a different number." },
      supersedes: { type: "number", description: "Optional. When omitted, the value stored at begin is used. A different number is refused." },
      reason: { type: "string", description: "Optional. When omitted, the reason stored at begin is used. A different reason is refused." },
      source: { type: "string", description: "Source tag. Must match the stage." },
      updated_by: { type: "string", description: "Alias of `source`. Prefer `source`." }
    }, required: ["stage_id", "doc_id", "sha256", "part_count"] }
  },
  {
    name: "write_doc_abort",
    description: "Drop an open stage. The current document is unchanged. Aborting a stage that is already aborted reports that abort and writes nothing.",
    inputSchema: { type: "object", properties: {
      stage_id: { type: "string" },
      source: { type: "string", description: "Source tag. Must match the stage." },
      updated_by: { type: "string", description: "Alias of `source`. Prefer `source`." }
    }, required: ["stage_id"] }
  },
  {
    name: "list_docs",
    description: "List continuity documents (metadata only; optional doc_id prefix filter, e.g. 'threads/'). Current documents come first. Retired documents stay in the list, marked with retired_at and, when a rename replaced them, what replaced them.",
    inputSchema: { type: "object", properties: {
      prefix: { type: "string" },
      include_retired: { type: "boolean", description: "Accepted. Retired documents are always listed, after the current ones. This flag does not hide them." }
    } }
  },
  {
    name: "retire_doc",
    description: "Mark a continuity document OBSOLETE. Nothing is deleted: the document keeps its id, its full content, its version and its digest, and read_doc still returns it, flagged retired, with the reason. list_docs and the startup scan keep it too, after the current documents, with retired_at and what replaced it. A retired drop is not an unhandled drop. This is document control as ISO 7.5.3 describes it - issue the revision, mark the prior copy obsolete, retain it - and it is the document-store counterpart of revise_memory superseding a layer entry. THE STORE HAS NO DELETE, BY DESIGN. Use for genuine litter: tombstones, merged staging documents, test scratch. Reversible: write_doc on the same id brings it back into the working view.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string", description: "Document id to mark obsolete." },
      reason: { type: "string", description: "Why it is obsolete. Required, at least 10 characters. Drops only." },
      session_id: { type: "string", description: "Transcript session id." },
      source: { type: "string", description: "Source tag - which host produced this write. One name on every write since 2026-09-27." },
      retired_by: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." }
    }, required: ["doc_id", "reason"] }
  },
  {
    name: "rename_doc",
    description: "Reissue a continuity document under a new doc_id. The destination is written first through the normal write path (same redaction, digest, versioning and sha256 read-back), and only then is the old id marked obsolete with retire_doc. NOTHING IS DELETED: the old id keeps its content and stays readable at its own id, flagged retired with the reason 'Reissued as <new_id>'. list_docs keeps it after the current documents and names the new id in replaced_by. No tombstone document is needed, because the retired original IS the tombstone and it still carries the real content. Refuses if the destination already exists, because a rename onto an occupied id is a merge decision and merges are not guessed.",
    inputSchema: { type: "object", properties: {
      old_id: { type: "string", description: "Existing document id to reissue from. It is retired, not removed." },
      new_id: { type: "string", description: "Destination document id. Must not already exist." },
      reason: { type: "string", description: "Why the document is reissued. Required, at least 10 characters." },
      session_id: { type: "string", description: "Transcript session id." },
      source: { type: "string", description: "Source tag - which host produced this write. One name on every write since 2026-09-27." },
      updated_by: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." }
    }, required: ["old_id", "new_id", "reason"] }
  },
  {
    name: "restore_doc",
    description: "Write a retained revision back as the current document. The retained row is copied through the normal write path, with a reason. Nothing is deleted.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string", description: "Document id to restore." },
      version: { type: "integer", description: "Retained revision number to write back." },
      reason: { type: "string", description: "Why this revision is restored. At least 10 characters." },
      session_id: { type: "string", description: "Transcript session id. Required on Path 2." },
      source: { type: "string", description: "Source tag. Must be in EMET_RESTORE_TAGS. A missing source is refused." }
    }, required: ["doc_id", "version", "reason", "source"] }
  },
  {
    name: "validate_doc",
    description: "Check a controlled document against the template that governs it, WITHOUT writing anything. The same check the write path runs on every document write - this is the freestanding form, for auditing records written before validation existed, for counting what adoption will mark before it marks anything, and for checking new content before it is stored. Pass doc_id to check a stored document (the previous revision is pulled from the archive so the carry-forward check runs). Pass content, with template_id or a doc_id the map covers, to check text that is not stored. Checks FORM and CONTINUITY only: sections present, in order and filled; no placeholder left unfilled; NOT COMPLETED carrying a reason; a board's counts matching its rows; every row on the previous revision still present or dispositioned. It cannot check whether an answer is true, or whether a 'none' states its scope honestly - those stay with the author and the reader.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string", description: "Stored document to check. Alone, it is read from the store and compared against its own previous revision." },
      content: { type: "string", description: "Text to check instead of a stored document. Requires template_id, or a doc_id the map covers." },
      template_id: { type: "string", description: "Template to check against, e.g. 'templates/BOARD.md'. Read from the copy shipped with this release, never the store copy." }
    } }
  },
  {
    name: "accept_nonconformance",
    description: "Record the written disposition for a nonconformance that will not be corrected. A marker is never cleared silently: it leaves either because a later revision passes, or because someone accepts it in writing here. The marker is RETAINED with the acceptance beside it, and the acceptance covers only the revision it names - the next write is validated fresh, and accepted markers stay counted at session start, separately from open ones. The reason must be at least 10 characters: it is what an audit reads later.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string", description: "Document carrying the open marker." },
      reason: { type: "string", description: "Why this nonconformance is accepted rather than corrected. At least 10 characters." },
      source: { type: "string", description: "Source tag - which host produced this write. One name on every write since 2026-09-27." },
      session_id: { type: "string", description: "Transcript session id." },
      accepted_by: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." }
    }, required: ["doc_id", "reason"] }
  },
  {
    name: "patch_doc",
    description: "Replace one exact substring in a document (str_replace semantics) without resending the whole file. THE PREFERRED WAY TO MAKE SMALL EDITS to large docs like STATE.md. old_str must match EXACTLY ONCE - zero or multiple matches are rejected rather than guessed. Pass new_str as an empty string to delete. Same versioning, archiving, and sha256 read-back as write_doc. When EMET_TAG_HANDOFFS is warn or enforce, a tag patches only the STATE.md rows it opened. Rows already on the board when the flag turns on belong to the hub tag. The hub changes another tag's row only to resolve a marked conflict, and resolve_conflict names that row and the handoff_view stamp, including as_of. A foreign row is warned and kept in warn, and refused in enforce (EMET-DOC-085). A bot tag may patch its own rows and still cannot write HANDOFF.md. patch_doc stays refused on a handoff record. HTTP refuses a declared tag that is not the credential when session_id is set (EMET-DOC-088). A call that declares no tag is kept.",
    inputSchema: { type: "object", properties: {
      doc_id: { type: "string" },
      old_str: { type: "string", description: "Exact text to replace. Must occur exactly once in the current text. Omit when `edits` is set." },
      new_str: { type: "string", description: "Replacement text. Empty string deletes the matched text." },
      reason: { type: "string", description: "Required, at least 10 characters. A removed or closed board row says why." },
      origin: { type: "string", description: "Required when a board edit adds a row id. Names the session, chat or drop the row came from." },
      edits: { type: "array", description: "Several replacements in one revision. Each old_str must match the current text exactly once. Applied together, so a failed edit writes nothing.", items: { type: "object" } },
      session_id: { type: "string", description: "Transcript session id. The floor is measured from the size when this session first touched the document." },
      source: { type: "string", description: "Source tag - which host produced this write. One name on every write since 2026-09-27." },
      updated_by: { type: "string", description: "Alias of `source` (the older name, kept one release). Prefer `source`." },
      expected_version: { type: "number", description: "Optional optimistic-concurrency guard." }
    }, required: ["doc_id", "reason"] }
  },
  {
    name: "semantic_recall",
    description: "Semantic (meaning-based) memory search across all six memory layers via Atlas Vector Search autoEmbed. Finds conceptually related memories even without keyword overlap. Complements keyword-based recall/query_layer.",
    inputSchema: { type: "object", properties: {
      query: { type: "string", description: "Natural-language query - embedded automatically server-side (voyage-4)" },
      layer: { type: "string", enum: ["episodic", "semantic", "procedural", "meta", "identity", "working"], description: "Optional: restrict to one layer" },
      limit: { type: "number", description: "Max results (default 10)" },
      history: { type: "boolean", description: "Return ended entries only, up to limit. Default false: current matches come first and ended matches follow until limit, marked with their end date." }
    }, required: ["query"] }
  },
  {
    name: "emet_page",
    description: "Read one compiled topic page for an area slug (areas/<slug>.md). A page is a view of current records. It is not a record: this tool writes nothing, stores nothing, and the result is never written back and is not returned by recall. Every displayed line cites its source as [mem:<id> · <layer> · <client> · <YYYY-MM-DD>] or [doc:<doc_id>@v<version>]. A line with no source is dropped. Superseded and retired records stay out of the current sections; pass include_history true to show them under History only. A line is marked stale when its source has not been confirmed or revised within the area's staleness window (default 30 days; the area document may set its own). Owner only. Computed on every call, so cache_hit is false.",
    inputSchema: { type: "object", properties: {
      area: { type: "string", description: "Area slug, for example finances. The selector is the current areas/<slug>.md document." },
      as_of: { type: "string", description: "Optional ISO date or unix seconds. The page shows records that were current at that moment. A document line cites the revision in force then, from documents_history. A revision that was never archived is absent. A superseded or retired record with no end date is still shown in this past view, labelled \"end date unknown\", and is not a current line. The area selector is the current area document." },
      include_history: { type: "boolean", description: "When true, superseded and retired records appear under History, labelled as not current. Default false." }
    }, required: ["area"] }
  },
  {
    name: "emet_pages",
    description: "List current area documents. For each area: line count, stale count, and the time of the newest source the page read. Read-only. Owner only. Computed on every call. The page body is not stored.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "emet_error_report",
    description: "Read the operational error log. Read-only: it writes nothing and sends nothing. EMET has no mail sender and opens no network connection for this tool. With no view, or view report, the result is the owner report: the full report, then a mailto link, then a structured email {to, subject, body_text, short_id, version}. Owner only. The calling assistant may send this report only after showing the report to its user and getting their OK. view summary is the redacted summary for a registered client: emet_code, count, tool, first_seen, last_seen, and day buckets. tool is a registered tool name, including a sub-key tool, or unknown. A name the caller chose is not copied. view own returns that client's own entries, filtered by the caller tag the log already stores. A caller with no stored caller tag gets the summary only. An unregistered or unauthenticated caller is refused. The summary does not include caller tags, document names, document content, message text, key ids, session ids, or addresses.",
    inputSchema: { type: "object", properties: {
      since: { type: "string", description: "Owner report only. ISO date (YYYY-MM-DD) or UTC timestamp. Default is 7 days ago. Cannot be older than 90 days. The summary and own views always use the 90 day window." },
      codes: { type: "array", items: { type: "string" }, description: "Owner report only. Optional list of EMET codes to include." },
      correlation_id: { type: "string", description: "Owner report only. 16 hex characters from an error response. When set, since is ignored." },
      limit: { type: "number", description: "Owner report only. How many of the most recent entries to list. Default 50, maximum 200." },
      view: { type: "string", enum: ["report", "summary", "own"], description: "Omit or report for the owner report. summary is the redacted summary. own is this caller's entries. A caller with no stored caller tag gets the summary on own." }
    } }
  },
  {
    name: "emet_page_lint",
    description: "Flag problems in topic pages and the records they read. Read-only: it never edits a record. Findings cover contradictions (two current records that share a subject and disagree), superseded or retired records still claimed as current, lines with no source, duplicates, broken links, and statuses unconfirmed longer than the area's staleness window. When EMET_TAG_HANDOFFS is warn or enforce, a handoff_conflict finding names a board row whose current handoff lines disagree. The view does not pick a winner. It builds on the emet_gaps classifiers. A fix is a person's revise_memory, retire_doc, or accept_nonconformance. Owner only. Omit area to lint every area.",
    inputSchema: { type: "object", properties: {
      area: { type: "string", description: "Optional area slug. Omit to lint every current area." }
    } }
  },
  {
    name: "emet_gaps",
    description: "The record's honesty about its own holes, as a query. Read-only; identifies and never fills. Counts, with the ids behind them, for each gap class: unsourced assertions, unattributed inferences, ambiguous attribution (by tag and by session), uncertain routing, unattestable rows (pre-2026-09-05 boundary), digest mismatches (the alarm - expect zero), pointer disagreements against the transcript store, broken supersession, expired-but-live rows, consolidation candidates (tag families; a list for a person), and redacted spans by source. Call it when asked how trustworthy the record is, before a consolidation pass, or after any migration. Closing a gap is a person's decision: revise_memory with a real derived_from where the source is knowable; otherwise the gap stands as a fact.",
    inputSchema: {
      type: "object",
      properties: {
        layer: { type: "string", enum: ["episodic", "semantic", "procedural", "meta", "identity", "working"], description: "Restrict to one layer. Default: all six." },
        since: { type: "number", description: "Unix seconds; only entries with timestamp >= since. Default: the whole store." },
        limit: { type: "number", description: "Max ids returned per class (1-500, default 50). Counts are always complete." }
      }
    }
  },
  {
    name: "emet_floor",
    description: "Read the floor: the standing description of how this assistant engages with the person using it. It ships in the server code, so setup cannot overwrite it and no install can lose it - the character document holds the user's modifiers on top of it. emet_initialize already returns the whole floor at session start; call this to read it again without re-running initialize. Use `compact: true` for the short form partway through a long session, when the start of the conversation is far behind, and after any compaction or summary before a factual who, what, or whose answer. The compact form is FLOOR_REASSERTION in src/floor.js. Pass load_id to refresh a complete startup load. With no load_id, or one this process does not have, the compact form issues a reload receipt. That receipt is not a startup page load. emet_session_open still needs the load_id from emet_initialize. Pass `gem` to read one installed GEM's floor; reading does not turn that GEM on, and a GEM floor read does not issue a core receipt. Read-only, and re-reading is not the same as being bound by it.",
    inputSchema: {
      type: "object",
      properties: {
        compact: { type: "boolean", description: "Return the short re-assertion form instead of the whole floor. After a compaction or summary, and before a factual who, what, or whose answer, call it this way. The result carries load_id: a refreshed startup load, or a new floor receipt." },
        load_id: { type: "string", description: "Optional. A complete startup load_id to refresh. Omit it, or pass one this process does not have, and the compact form issues a floor- receipt. Ignored unless compact is true. A GEM floor read does not use it." },
        section: { type: "string", description: "Return one section only, e.g. 'voice'. Call with no arguments to see the section names." },
        gem: { type: "string", description: "Read one installed GEM's floor by id, for example 'neurendipity'. Reading does not turn the GEM on. Omit it to read the core floor." }
      }
    }
  },
  {
    name: "emet_client_approve",
    description: "Approve or deny a pending client tag, or prepare a new writer. decision prepare drafts a writer request: client, claimed tag, door (member or guest), reason, and correlation_id. Pass doc_id when the request is a condense grant. A condense grant must name the document. The owner approves that request on /owner/chooser. That approval does not mint an access code, and it allows a shorter write of that document only. The hub prepares the draft. The server validates it. Validation is a check and is not approval. No AI grants a writer, including the hub and the retired owl account. The owner login may still approve or deny a pending client tag. The connection that queued an unapproved pending tag may pass decision deny for that tag, and only while that tag is not already approved or denied. That withdraws the pending row and keeps the denial. It does not approve the tag. A tag that is already approved or already denied is refused. decision approve from that connection is refused (EMET-TOOL-007). Another client cannot approve or deny it. Pending client tags are listed in emet_initialize and emet_status as client_approvals.",
    inputSchema: {
      type: "object",
      properties: {
        tag: { type: "string", description: "The pending client's tag, as listed in client_approvals.pending. For decision prepare, this is the claimed tag when claimed_tag is omitted." },
        decision: { type: "string", enum: ["approve", "deny", "prepare"] },
        reason: { type: "string", description: "Note kept with the decision, or the reason on a prepared writer request." },
        as: { type: "string", enum: ["rename", "add"], description: "Required when the client_id already has approved tags: add keeps them all (several bots on one shared client); rename retires one" },
        from: { type: "string", description: "With as=rename on a client that has several approved tags: the tag being replaced" },
        client: { type: "string", description: "For decision prepare: the client id the writer request names." },
        claimed_tag: { type: "string", description: "For decision prepare: the tag the writer would be known by." },
        door: { type: "string", enum: ["member", "guest"], description: "For decision prepare: member is a writer. Guest is not a writer." },
        correlation_id: { type: "string", description: "For decision prepare: 16 lowercase hex characters. The same id again returns the retained request." },
        doc_id: { type: "string", description: "For decision prepare, when this request is a condense grant: the document the owner is allowing this writer to shorten, such as HANDOFF.md. Required for a condense grant. A grant with no doc_id does not permit a condense. A grant for one document does not permit another." }
      },
      required: ["tag", "decision"]
    }
  },
  {
    name: "emet_invite_create",
    description: "EMET Guest Access: create a one-time code for a guest. They paste it on the connect screen instead of the passphrase. Default access is read-only. Only the owner can create a guest code. EMET Member Access is a different door.",
    inputSchema: {
      type: "object",
      properties: {
        display_name: { type: "string", description: "Name the guest will be known by in this store" },
        scopes: { type: "array", items: { type: "string", enum: ["emet.read"] }, description: "Guest invites accept only emet.read." },
        days: { type: "number", description: "Days until the code expires. Default 14." },
        source: { type: "string", description: "Source tag bound to this guest at approval. Exact membership of EMET_SOURCE_TAGS when a registry is set." }
      },
      required: ["display_name"]
    }
  },
  {
    name: "emet_member_access_create",
    description: "EMET Member Access: create a one-time code for a new person with read and write access. They paste it on the connect screen instead of the passphrase. This is not EMET Guest Access, and it never makes them the owner. Only the owner can create it. Off unless EMET_MEMBER_ACCESS=1.",
    inputSchema: {
      type: "object",
      properties: {
        display_name: { type: "string", description: "Name this person will be known by in this store. A name never selects an existing person." },
        days: { type: "number", description: "Days until the code expires. Default 14." },
        source: { type: "string", description: "Source tag bound to this member at approval. Exact membership of EMET_SOURCE_TAGS when a registry is set. Required for this member to write documents over HTTP while a registry is set." }
      },
      required: ["display_name"]
    }
  },
  {
    name: "emet_session_close",
    description: "Call this when the session is ending - the user says goodbye, asks you to wrap up, mentions restarting or opening a new session, or you are about to run out of room. An acknowledgement of the turn just completed - thanks, great, perfect - is not a session end; if it is ambiguous, ask rather than close. Checks whether this session's work has actually been written to the store and reports exactly what is missing. It does not write anything itself. RECEIPTS ARE REQUIRED: pass `receipts` naming what you wrote and read back for each close step - working documents, the episodic session record id, the board and its version, the transcript part ids and highest exchange index as query_transcripts returned them, and the handoff version (written last). Each receipt is compared with the store; omitted or mismatched receipts, a handoff that was not the last write, or a transcript no layer entry cites (derived_from) return state 'blocked'. Each missing line carries a `scope`: touch only what it names. THREE blocked closes on one session return state 'escalate': stop retrying, say the `speak` lines, and hand the user the list - the counter does not reset on a changed receipt, only with a new session. Say every line of the returned `speak` to the user, in order - a wrap that leaves it out is a failed close. A records/ session disposition is not a receipt and does not make this call complete. Pass carry_forward when a later session already advanced this session's handoff and board, or when those versions in force were written before this session, are still the tips, and this session wrote no working document. The owner door, or the credential that wrote the session, cites the current conforming records/ disposition (CARRIED_FORWARD, SUPERSEDED_BY_LATER_SESSION, or ABANDONED_NO_TRANSCRIPT) and those versions. For a standing tip, carried_forward_to may contain only the version citations this close requires and the sentence \"nothing further needs carrying\", joined by a comma, a semicolon, or and. Any other text is refused. The close result shows one valid field for this caller. A bot's field names that bot's handoff only, not HANDOFF.md or STATE.md. A bot cites its own handoff and does not cite HANDOFF.md or STATE.md. A newer tip than the citation is refused. A session that wrote a working document the cited tip does not record is refused. RETAINED_OPEN_CRITICAL stays open. A declared source is not authority. Transcripts are not deleted. A refused carry_forward is not counted. A receipt close blocked only because a later session holds HANDOFF or STATE stays blocked and is not counted. A same-session close is unchanged. When EMET_TAG_HANDOFFS is warn or enforce, every tag uses one receipt set: handoff_doc, handoff_version, and handoff_view (the stamp from initialize, including as_of). A stamp without as_of blocks the close. A board receipt is required only when this credential patched the board. The result echoes handoff_view. The continuity-currency gate stays warn-only and does not refuse the close. Never tell the user their session is saved unless this returns state 'complete'.",
    inputSchema: {
      type: "object",
      properties: {
        receipts: {
          type: "object",
          description: "Required for state 'complete'. One entry per close step, taken from what the tools returned this session - not from recall.",
          properties: {
            working_docs: { type: "array", items: { type: "string" }, description: "Document ids updated this session before the handoff, e.g. ['threads/emet-publication.md']. [] if none." },
            episodic_id: { type: "number", description: "Id of the episodic session record, as save_to_layer returned it and query_layer read it back." },
            board_doc: { type: "string", description: "Board document id, usually 'STATE.md'." },
            board_version: { type: "number", description: "Board version after this session's update." },
            transcript_session_id: { type: "string", description: "Base transcript session id." },
            transcript_parts: { type: "array", items: { type: "string" }, description: "Part ids query_transcripts returned for this session." },
            transcript_exchanges: { type: "number", description: "Highest exchange index query_transcripts returned." },
            handoff_version: { type: "number", description: "Version of the handoff, written last." },
            handoff_doc: { type: "string", description: "The handoff this credential wrote last. The hub names HANDOFF.md. A bot names HANDOFF/<tag>.md. legacy-compat: bots/<tag>/HANDOFF.md only while that document is the copy in the store and HANDOFF/<tag>.md is not." },
            handoff_view: { type: "object", description: "When EMET_TAG_HANDOFFS is warn or enforce: the stamp from initialize, with as_of, person, inputs, board, and view_sha256. A stamp without as_of is refused." }
          }
        },
        session_id: { type: "string", description: "The session_id used (or to be used) for this session's transcript, e.g. '2026-09-03_short-description'. Without it the transcript cannot be checked; receipts.transcript_session_id is used when this is omitted." },
        session_start: { type: "number", description: "Unix seconds when the session began. Defaults to 12 hours ago, which makes the answer approximate." },
        thread_docs: { type: "array", items: { type: "string" }, description: "Additional document ids this session should have updated, e.g. ['threads/some-project.md']." },
        source: { type: "string", description: "Your host's source tag: the registered tag this session was written under. The close is never refused for it; an unregistered tag, one that did not write this session, or none (with no server default) gets a warning that the close is not attributed." },
        carry_forward: {
          type: "object",
          description: "Disposition-backed close for an old open session. Omit it for a normal receipt close. Not a receipt, and not authority by itself.",
          properties: {
            disposition_doc: { type: "string", description: "records/ document id of the current conforming session disposition." },
            disposition_version: { type: "number", description: "Version of that document now in force." },
            citations: {
              type: "array",
              description: "Continuity versions in force. A later session's handoff and board, or the current tips when this session wrote no working document and the disposition names those tips. A host session cites HANDOFF and STATE. A bot session cites its own handoff and does not cite the main records.",
              items: {
                type: "object",
                properties: {
                  doc_id: { type: "string" },
                  version: { type: "number" }
                }
              }
            }
          }
        }
      }
    }
  }
];

/** Registered only when EMET_SUBKEYS=1. Flag off, a host's tool list does not include them. */
const SUBKEY_TOOL_DEFINITIONS = [
  {
    name: "emet_subkey_request",
    description: "Request a delegated client sub-key for one registered source tag. Only an authenticated HTTP login of the owner may call it, and only when EMET_SUBKEYS=1. The result carries a one-time claim nonce. The server stores only its HMAC. Approve or deny the request with emet_client_approve from the owner's own login.",
    inputSchema: { type: "object", properties: {
      tag: { type: "string", description: "The source tag this key will stamp. An exact member of EMET_SOURCE_TAGS when a registry is set." }
    }, required: ["tag"] }
  },
  {
    name: "emet_subkey_claim",
    description: "Claim an approved sub-key with the key_id and the one-time nonce from emet_subkey_request. The result carries the emk_ key once. A second claim, a wrong nonce, or a missing pepper is refused. The bot keeps the key as a local secret; it is never written into EMET content.",
    inputSchema: { type: "object", properties: {
      key_id: { type: "string", description: "The key_id from emet_subkey_request." },
      nonce: { type: "string", description: "The one-time emn_ nonce from emet_subkey_request." }
    }, required: ["key_id", "nonce"] }
  },
  {
    name: "emet_subkey_revoke",
    description: "Revoke a client sub-key by tag or key_id. The owner's own login can always revoke. The key record is kept. A later write with its session handle is refused, and earlier writes stay as written.",
    inputSchema: { type: "object", properties: {
      tag: { type: "string", description: "Revoke the live key for this tag. Pass tag or key_id." },
      key_id: { type: "string", description: "Revoke this key. Pass tag or key_id." },
      reason: { type: "string", description: "Why it was revoked. Kept on the record." }
    } }
  },
  {
    name: "emet_subkey_end_session",
    description: "End a sub-key's live session without revoking the key. Owner only. Use it when the single live session is stuck and the key should stay usable. The old session handle stops working; the bot opens a new session with the same key.",
    inputSchema: { type: "object", properties: {
      tag: { type: "string", description: "The tag whose live session to end. Pass tag or key_id." },
      key_id: { type: "string", description: "The key whose live session to end. Pass tag or key_id." },
      reason: { type: "string", description: "Why the session was ended. Kept on the record." }
    } }
  },
  {
    name: "emet_subkey_set_kind",
    description: "Set the client kind stored on an approved sub-key. Owner only. bot keeps the one-live-session collision. chat is a client that wakes on a message. A key with no kind stored is a bot. The change is a history event. The key is not revoked.",
    inputSchema: { type: "object", properties: {
      tag: { type: "string", description: "The tag whose approved key to update. Pass tag or key_id." },
      key_id: { type: "string", description: "The key to update. Pass tag or key_id." },
      client_kind: { type: "string", description: "bot or chat. This is the kind the owner stores. A later call cannot set it." }
    }, required: ["client_kind"] }
  }
];

/**
 * The tool list as hosts receive it, with MCP annotations attached.
 *
 * annotate() throws if any tool is missing an entry, so a new tool cannot reach
 * a host unannotated - which would make it look, to any host that asks before
 * acting, exactly as risky as an arbitrary shell command.
 */
/**
 * The session graph's two inputs on every write tool (2026-09-29, board 120):
 * `session_id` names the session the write belongs to, `exchange` the turn.
 * Added here, once, rather than hand-copied into each schema; a schema that
 * already declares one keeps its own description.
 */
const GRAPH_INPUTS = {
  session_id: { type: 'string', description: 'Your transcript session id from emet_session_open. The session graph reads this session\'s state before the write and returns `session_graph.next` - the next step. A governed write with no session is refused (open one with emet_session_open and load_id).' },
  exchange: { type: 'number', description: 'The exchange (turn) this write belongs to, counting from 1. A write for exchange n while exchange n-1 was never appended is refused by the session graph until n-1 is appended.' },
  load_id: { type: 'string', description: 'Optional. The load_id from the emet_initialize you ran after a compaction or a long gap. With EMET_CONTINUITY_CURRENCY=1 a write against a HANDOFF or STATE version older than that initialize warns and does not block.' },
  compacted: { type: 'boolean', description: 'Optional. Pass true when this write follows a chat compaction or summary. after_compaction is the same flag. A warning does not block. Omit it on an ordinary write.' }
};
for (const t of TOOL_DEFINITIONS) {
  // One list of governed tools: session-graph.js. The append already carries
  // session_id and exchange_index, its own names for the same two inputs.
  if (!GRAPH_WRITE_TOOLS.has(t.name) || t.name === 'emet_transcript_append' || !t.inputSchema) continue;
  t.inputSchema.properties = t.inputSchema.properties || {};
  for (const [k, v] of Object.entries(GRAPH_INPUTS)) if (!t.inputSchema.properties[k]) t.inputSchema.properties[k] = v;
}
const SESSION_HANDLE_INPUT = {
  type: 'string',
  description: 'Required on every write in a session opened with a sub-key. The session_handle emet_session_open returned once. It is not repeated in receipts, logs, or session_graph. The owner door may carry_forward or close that session with a current conforming records/ disposition and no handle, including a live session. A guest, a declared source, and another key still pass the handle. The handle is still required for an ordinary write.'
};
const SUBKEY_OPEN_INPUT = {
  type: 'string',
  description: 'The bot\'s emk_ sub-key. Presented once here. The result\'s session_handle is what later writes in this session pass.'
};
const SUBKEY_CLOSE_INPUT = {
  type: 'string',
  description: 'The emk_ sub-key that opened this session. A close releases that sub-key session only when this and session_handle are the ones that opened it. The handle is checked against receipts.transcript_session_id.'
};

function cloneTool(t) {
  const schema = t.inputSchema ? {
    ...t.inputSchema,
    properties: { ...(t.inputSchema.properties || {}) },
    ...(Array.isArray(t.inputSchema.required) ? { required: [...t.inputSchema.required] } : {})
  } : t.inputSchema;
  return { ...t, inputSchema: schema };
}

let toolCache = { flag: null, tools: null };

/** The tool list a host receives. The sub-key tools and their schema fields exist only when EMET_SUBKEYS=1. */
export function hostTools() {
  const on = setting('SUBKEYS') === '1';
  if (toolCache.tools && toolCache.flag === on) return toolCache.tools;
  const defs = TOOL_DEFINITIONS.map(cloneTool);
  if (on) {
    const open = defs.find((t) => t.name === 'emet_session_open');
    if (open && open.inputSchema) open.inputSchema.properties.subkey = SUBKEY_OPEN_INPUT;
    const close = defs.find((t) => t.name === 'emet_session_close');
    if (close && close.inputSchema) close.inputSchema.properties.subkey = SUBKEY_CLOSE_INPUT;
    for (const t of defs) {
      const props = t.inputSchema && t.inputSchema.properties;
      if (!props || !props.session_id || props.session_handle) continue;
      props.session_handle = SESSION_HANDLE_INPUT;
    }
    defs.push(...SUBKEY_TOOL_DEFINITIONS.map(cloneTool));
  }
  const tools = annotate(defs);
  toolCache = { flag: on, tools };
  return tools;
}

/** Live view of hostTools(), so a test that flips EMET_SUBKEYS sees the list for that flag. */
export const TOOLS = new Proxy([], {
  get(_target, prop) {
    const list = hostTools();
    if (prop === Symbol.iterator) return list[Symbol.iterator].bind(list);
    const value = list[prop];
    return typeof value === 'function' ? value.bind(list) : value;
  }
});


// ============================================
// EXPORTS
// ============================================

export default {
  // Rate limiting
  RATE_LIMIT_CONFIG,
  RateLimitError,
  RateLimiter,

  // Error handling
  handleError,
  createSuccessResponse,

  // Memory operations
  saveMemory,
  recallMemories,
  semanticRecall,
  queryLayer,
  getStatus,
  queryTranscripts,
  reviseTranscript,
  saveTranscript,
  sessionOpen,
  transcriptAppend,

  // Tool definitions
  TOOLS
};
