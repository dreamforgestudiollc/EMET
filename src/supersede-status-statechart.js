/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Licensed under the MIT License - see LICENSE
 *
 * Record status (board 140). Current becomes superseded in the same save that
 * names the replacement. It does not become current again. Nothing is deleted.
 * Served on /statechart. The same picture is docs/supersede-status-statechart.md.
 * The reference model is verification/supersede-status/SupersedeStatus.tla.
 */

export const SUPERSEDE_STATUS_MERMAID = `stateDiagram-v2
  [*] --> CheckOff
  CheckOff --> WarnOn: the check is warn
  CheckOff --> Current: a fact is saved
  WarnOn --> Current: a fact is saved
  Current --> StaleStillCurrent: a later save does not name the old row [check off]
  Current --> Superseded: the save names the old row
  Current --> ConflictWarned: a later save does not name the old row [warn]
  StaleStillCurrent --> Superseded: a later save names the old row
  ConflictWarned --> Superseded: a later save names the old row`;

export const SUPERSEDE_STATUS_STEPS = Object.freeze([
  'A row is current until a save names it in supersedes. That same call marks it superseded and points it at the new id. The old content stays. Nothing is deleted.',
  'A superseded row does not become current again. Recall, query_layer, and semantic_recall return it with current false. Startup recent context leaves it out.',
  'EMET_SUPERSEDE_CHECK defaults to warn. The check needs metadata.subject and metadata.claim. A later save that does not name the old row, and disagrees on that subject, is kept. The receipt names the candidate ids. The old row stays current. The warning does not block. A save with no metadata.subject is not checked.',
  'off, 0, false, and a blank value are quiet. The old row stays current when the save does not name it. enforce, true, 1, and any other value fall back to warn. stderr names each unrecognized value once per process. emet_status and startup include that value on every call. Blocking needs a separate owner yes.',
  'A different writer means a different source or client tag. Rows with no tags are not compared. The parents_marked receipt includes the first 80 characters of each marked parent row.',
  'Episodic is not superseded. A partial correction uses metadata.corrects. A missing id or a row that is already superseded refuses the save and writes nothing.'
]);

const PHASES = new Set([
  'CheckOff', 'WarnOn', 'Current', 'StaleStillCurrent', 'ConflictWarned', 'Superseded'
]);

function picture(extra) {
  return {
    phase: extra.phase,
    mode: extra.mode,
    old: extra.old,
    child: extra.child,
    replacement: extra.replacement || 'none',
    warning: extra.warning === true,
    blocked: false,
    deleted: false,
    shown: extra.shown === true,
    ever: extra.ever === true || extra.old === 'superseded'
  };
}

export function supersedeStatusStart() {
  return picture({ phase: 'CheckOff', mode: 'off', old: 'none', child: 'none', shown: false, ever: false });
}

/**
 * One step of the diagram. An event that cannot happen in this phase returns
 * null. deleted and blocked stay false on every step.
 */
export function supersedeStatusStep(state, event) {
  if (!state || !PHASES.has(state.phase)) return null;
  if (!event || typeof event.type !== 'string') return null;
  const mode = state.mode;
  if (event.type === 'enable') {
    if (state.phase !== 'CheckOff' || mode !== 'off') return null;
    return picture({ phase: 'WarnOn', mode: 'warn', old: 'none', child: 'none', shown: false });
  }
  if (event.type === 'store_first') {
    if (state.old !== 'none' || state.child !== 'none') return null;
    if (state.phase !== 'CheckOff' && state.phase !== 'WarnOn') return null;
    return picture({ phase: 'Current', mode, old: 'current', child: 'none', shown: true });
  }
  if (event.type === 'save_beside') {
    if (state.phase !== 'Current' || state.old !== 'current' || state.child !== 'none') return null;
    if (mode === 'warn') {
      return picture({
        phase: 'ConflictWarned', mode, old: 'current', child: 'current', warning: true, shown: true
      });
    }
    return picture({
      phase: 'StaleStillCurrent', mode: 'off', old: 'current', child: 'current', shown: true
    });
  }
  if (event.type === 'save_supersede') {
    const fromCurrent = state.phase === 'Current' && state.child === 'none';
    const fromStale = (state.phase === 'StaleStillCurrent' || state.phase === 'ConflictWarned') && state.child === 'current';
    if (state.old !== 'current' || (!fromCurrent && !fromStale)) return null;
    return picture({
      phase: 'Superseded', mode, old: 'superseded', child: 'current',
      replacement: 'child', shown: false, ever: true
    });
  }
  if (event.type === 'read') {
    if (state.phase !== 'Superseded') return null;
    return picture({
      phase: 'Superseded', mode, old: 'superseded', child: 'current',
      replacement: 'child', shown: false, ever: true
    });
  }
  return null;
}

/** A delete, a block, a way back from superseded, or a warn that hides the old row breaks the invariant. */
export function supersedeStatusInvariant(state) {
  if (!state || !PHASES.has(state.phase)) return false;
  if (state.deleted !== false || state.blocked !== false) return false;
  if (state.mode !== 'off' && state.mode !== 'warn') return false;
  if (state.old !== 'none' && state.old !== 'current' && state.old !== 'superseded') return false;
  if (state.child !== 'none' && state.child !== 'current') return false;
  if (state.old === 'superseded' && state.shown !== false) return false;
  if (state.old === 'superseded' && (state.replacement !== 'child' || state.child !== 'current')) return false;
  if (state.old === 'current' && state.shown !== true) return false;
  if (state.mode === 'off' && state.warning !== false) return false;
  if (state.warning === true && !(state.mode === 'warn' && state.old === 'current' && state.shown === true)) return false;
  if (state.ever === true && state.old !== 'superseded') return false;
  if (state.phase === 'Superseded' && state.old !== 'superseded') return false;
  if (state.phase === 'ConflictWarned' && state.warning !== true) return false;
  if (state.phase === 'StaleStillCurrent' && (state.mode !== 'off' || state.warning !== false || state.old !== 'current')) return false;
  if ((state.phase === 'CheckOff' || state.phase === 'WarnOn') && state.old !== 'none') return false;
  return true;
}
