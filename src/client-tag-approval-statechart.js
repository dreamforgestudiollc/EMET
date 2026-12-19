/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Licensed under the MIT License - see LICENSE
 *
 * Client tag approval (MB-58). A connection may deny the unapproved pending
 * tag it queued. That withdraws the row and keeps the denial. The same
 * connection cannot approve it. Another client cannot decide it. The owner
 * can. Served on /statechart. The same picture is
 * docs/client-tag-approval-statechart.md. The reference model is
 * verification/client-tag-approval/ClientTagApproval.tla.
 * Production is clientApprove in src/attribution.js. This step is the diagram.
 */

export const CLIENT_TAG_APPROVAL_MERMAID = `stateDiagram-v2
  [*] --> Idle
  Idle --> Pending: the client queues a tag
  Pending --> Pending: own approve refused
  Pending --> Pending: another client approve or deny refused
  Pending --> Withdrawn: own deny withdraws the pending tag
  Pending --> Approved: owner approves
  Pending --> Withdrawn: owner denies
  Withdrawn --> Approved: owner approves the retained denial
  Approved --> Withdrawn: owner denies`;

export const CLIENT_TAG_APPROVAL_STEPS = Object.freeze([
  'A new tag, or a rename, is queued on the connection that wrote it. The row stays in client_approvals.pending until it is decided. Nothing is approved by the queue.',
  'That connection may call emet_client_approve with decision deny for its own pending tag only while that tag is not already approved or denied. The pending row is removed and the denial is kept, marked self-withdraw. That is not an approval. A tag already approved or denied is EMET-TOOL-007.',
  'decision approve from that same connection is refused. The code is EMET-TOOL-007. The pending row stays.',
  'Another client cannot approve or deny that pending tag. The code is EMET-TOOL-007. The pending row stays.',
  'The owner, on a connection that did not queue the tag, can approve or deny it. An approval is recorded. A denial is recorded. A later owner approval of a retained denial is still the owner.',
  'The approvals record is not deleted. A withdrawn tag stays denied until the owner approves it.'
]);

const PHASES = new Set(['Idle', 'Pending', 'Withdrawn', 'Approved']);
const ACTORS = new Set(['none', 'queuer', 'other', 'owner']);

function blank(extra = {}) {
  return {
    phase: extra.phase,
    pending: extra.pending === true,
    settled: extra.settled || 'none',
    retained: extra.retained === true,
    actor: extra.actor,
    refused: extra.refused === true
  };
}

/**
 * One step of the diagram. An event that cannot happen in this phase returns
 * null. The approvals record is retained once a tag has been queued.
 */
export function clientTagApprovalStep(state, event) {
  if (!state || !PHASES.has(state.phase) || !ACTORS.has(state.actor)) return null;
  if (!event || typeof event.type !== 'string') return null;
  if (event.type === 'queue') {
    if (state.phase !== 'Idle') return null;
    return blank({ phase: 'Pending', pending: true, retained: true, actor: 'queuer' });
  }
  if (event.type === 'self_approve' || event.type === 'other_decide') {
    if (state.phase !== 'Pending' || state.pending !== true) return null;
    return blank({
      phase: 'Pending',
      pending: true,
      retained: true,
      actor: event.type === 'self_approve' ? 'queuer' : 'other',
      refused: true
    });
  }
  if (event.type === 'self_deny') {
    if (state.phase !== 'Pending' || state.pending !== true) return null;
    return blank({ phase: 'Withdrawn', settled: 'denied', retained: true, actor: 'queuer' });
  }
  if (event.type === 'owner_approve') {
    if (state.phase !== 'Pending' && state.phase !== 'Withdrawn') return null;
    return blank({ phase: 'Approved', settled: 'approved', retained: true, actor: 'owner' });
  }
  if (event.type === 'owner_deny') {
    if (state.phase !== 'Pending' && state.phase !== 'Approved') return null;
    return blank({ phase: 'Withdrawn', settled: 'denied', retained: true, actor: 'owner' });
  }
  return null;
}

/** Self-approval, another client's decision, or a deleted record breaks the invariant. */
export function clientTagApprovalInvariant(state) {
  if (!state) return false;
  if (!PHASES.has(state.phase) || !ACTORS.has(state.actor)) return false;
  if (state.phase === 'Approved' && state.actor !== 'owner') return false;
  if (state.actor === 'other' && !(state.phase === 'Pending' && state.pending === true && state.refused === true)) return false;
  if (state.phase === 'Withdrawn' && (state.pending !== false || state.retained !== true)) return false;
  if (state.phase === 'Approved' && (state.pending !== false || state.refused !== false || state.retained !== true)) return false;
  if (state.phase === 'Idle' && (state.retained !== false || state.pending !== false)) return false;
  if (state.phase !== 'Idle' && state.retained !== true) return false;
  if ((state.pending === true) !== (state.phase === 'Pending')) return false;
  if (state.settled !== 'none' && state.settled !== 'approved' && state.settled !== 'denied') return false;
  if (state.pending === true && state.settled !== 'none') return false;
  if (state.phase === 'Approved' && state.settled !== 'approved') return false;
  if (state.phase === 'Withdrawn' && state.settled !== 'denied') return false;
  if ((state.phase === 'Pending' || state.phase === 'Idle') && state.settled !== 'none') return false;
  if (state.phase === 'Idle' && state.pending !== false) return false;
  return true;
}
