/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Licensed under the MIT License - see LICENSE
 *
 * Startup load_id check (board 139). Off unless EMET_LOAD_ID_CHECK is warn or
 * enforce. Warn reports a missing, unknown, or stale load_id and does not
 * block. Enforce refuses that call before the write. A compact floor re-read
 * issues or refreshes a receipt and does not rewrite HANDOFF or STATE.
 * Served on /statechart. The same picture is docs/load-id-check-statechart.md.
 * The reference model is verification/load-id-check/LoadIdCheck.tla.
 */

export const LOAD_ID_CHECK_MERMAID = `stateDiagram-v2
  [*] --> CheckOff
  CheckOff --> CheckOff: flag stays off
  CheckOff --> Watching: warn or enforce
  CheckOff --> FloorReceipt: compact floor re-read while the check is off
  FloorReceipt --> CheckOff: the check stays off
  Watching --> Valid: fresh complete load_id
  Watching --> Missing: no load_id [warn]
  Watching --> Unknown: load_id not on record [warn]
  Watching --> Stale: load_id not fresh [warn]
  Watching --> Refused: missing, unknown, or stale [enforce]
  Watching --> Unreadable: the session receipt could not be read
  Watching --> FloorReceipt: compact floor re-read
  Missing --> Watching: the warning does not block
  Unknown --> Watching: the warning does not block
  Stale --> Watching: the warning does not block
  Valid --> Watching: the write continues
  Valid --> FloorReceipt: compact floor re-read
  FloorReceipt --> Valid: issued or refreshed load_id
  Refused --> FloorReceipt: compact floor re-read after the refusal
  Unreadable --> Watching: the next call reads again`;

export const LOAD_ID_CHECK_STEPS = Object.freeze([
  'The load_id check starts off. Unset, blank, true, 1, report, and enforced stay off. A write with no load_id still returns. Initialize still carries its load_id.',
  'Warn or enforce turns the check on. A fresh complete initialize, or a compact floor receipt inside the fresh window, is valid. The call continues.',
  'Warn reports missing when the call and the session have no load_id, unknown when the id is not on record in this process, and stale when the baseline is incomplete or older than the fresh window. The call still returns. Nothing is rewritten.',
  'Enforce refuses those three before the write. The code is EMET-SESS-015. Nothing is written. Valid is not refused.',
  'A compact floor re-read (emet_floor with compact true, core floor, src/floor.js) refreshes a complete load_id it is given, or issues a floor- receipt when it has none. That receipt is valid for a later write. It is not a startup page load. emet_session_open still needs the load_id from emet_initialize.',
  'A check that could not read the session receipt is unreadable and does not refuse, including in enforce. Initialize is not this refusal. A startup that is still paging reports partial and does not refuse.',
  'HANDOFF and STATE are not rewritten. Nothing is deleted. The continuity-currency block flag is not this door.'
]);

const PHASES = new Set([
  'CheckOff', 'Watching', 'Valid', 'Missing', 'Unknown', 'Stale',
  'Refused', 'Unreadable', 'FloorReceipt'
]);
const WARN_PHASES = new Set(['Missing', 'Unknown', 'Stale']);

function blank(state, extra = {}) {
  return {
    phase: extra.phase || state.phase,
    mode: extra.mode !== undefined ? extra.mode : state.mode,
    warning: extra.warning === true,
    blocked: extra.blocked === true,
    handoffMutated: false,
    stateMutated: false,
    deleted: false
  };
}

/**
 * One step of the diagram. An event that cannot happen in this phase returns
 * null. HANDOFF and STATE stay unchanged on every step.
 */
export function loadIdCheckStep(state, event) {
  if (!state || !PHASES.has(state.phase)) return null;
  if (!event || typeof event.type !== 'string') return null;
  const mode = state.mode;
  if (event.type === 'flag_off') {
    if (mode !== 'off' || state.phase !== 'CheckOff') return null;
    return blank(state, { phase: 'CheckOff', mode: 'off' });
  }
  if (event.type === 'enable') {
    if (state.phase !== 'CheckOff' || mode !== 'off') return null;
    if (event.mode !== 'warn' && event.mode !== 'enforce') return null;
    return blank(state, { phase: 'Watching', mode: event.mode });
  }
  if (event.type === 'floor_issue' || event.type === 'floor_refresh') {
    return blank(state, { phase: 'FloorReceipt', mode });
  }
  if (event.type === 'continue' && state.phase === 'FloorReceipt' && mode === 'off') {
    return blank(state, { phase: 'CheckOff', mode: 'off' });
  }
  if (mode === 'off') return null;
  if (event.type === 'present_valid') {
    if (state.phase !== 'Watching') return null;
    return blank(state, { phase: 'Valid' });
  }
  if (event.type === 'present_missing' || event.type === 'present_unknown' || event.type === 'present_stale') {
    if (state.phase !== 'Watching') return null;
    if (mode === 'enforce') return blank(state, { phase: 'Refused', warning: true, blocked: true });
    const phase = event.type === 'present_missing' ? 'Missing'
      : event.type === 'present_unknown' ? 'Unknown' : 'Stale';
    return blank(state, { phase, warning: true });
  }
  if (event.type === 'unreadable') {
    if (state.phase !== 'Watching') return null;
    return blank(state, { phase: 'Unreadable' });
  }
  if (event.type === 'continue') {
    if (state.phase === 'FloorReceipt') return blank(state, { phase: 'Valid' });
    if (state.phase === 'Valid' || state.phase === 'Unreadable' || WARN_PHASES.has(state.phase)) {
      return blank(state, { phase: 'Watching' });
    }
    return null;
  }
  return null;
}

/** A rewrite, a delete, a warn that blocks, or a refusal of a valid id breaks the invariant. */
export function loadIdCheckInvariant(state) {
  if (!state) return false;
  if (state.handoffMutated !== false || state.stateMutated !== false || state.deleted !== false) return false;
  if (!PHASES.has(state.phase)) return false;
  if (state.mode !== 'off' && state.mode !== 'warn' && state.mode !== 'enforce') return false;
  if (state.mode === 'off' && state.phase !== 'CheckOff' && state.phase !== 'FloorReceipt') return false;
  if (state.mode === 'off' && (state.blocked !== false || state.warning !== false)) return false;
  if (state.blocked === true && (state.phase !== 'Refused' || state.mode !== 'enforce')) return false;
  if (state.phase === 'Refused' && (state.blocked !== true || state.mode !== 'enforce' || state.warning !== true)) return false;
  if (state.mode === 'warn' && state.blocked !== false) return false;
  if (state.warning === true && !WARN_PHASES.has(state.phase) && state.phase !== 'Refused') return false;
  if (WARN_PHASES.has(state.phase) && (state.warning !== true || state.blocked !== false || state.mode !== 'warn')) return false;
  if ((state.phase === 'Valid' || state.phase === 'Unreadable' || state.phase === 'Watching') && state.warning !== false) return false;
  if ((state.phase === 'Valid' || state.phase === 'Unreadable' || state.phase === 'FloorReceipt') && state.blocked !== false) return false;
  return true;
}
