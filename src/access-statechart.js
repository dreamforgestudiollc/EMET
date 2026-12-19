/**
 * Authorize doors and the diagrams served at /statechart.
 *
 * Each picture is the same text as its module and its doc. The page is
 * computed on read. It is not a record.
 */

import { CONTINUITY_CURRENCY_MERMAID, CONTINUITY_CURRENCY_STEPS } from './continuity-currency-statechart.js';
import { TRANSCRIPT_PARTS_MERMAID, TRANSCRIPT_PARTS_STEPS } from './transcript-parts-statechart.js';
import { CLOSE_GATE_MERMAID, CLOSE_GATE_STEPS } from './close-gate-statechart.js';
import { PER_TAG_HANDOFF_MERMAID, PER_TAG_TIME_MERMAID, PER_TAG_HANDOFF_STEPS } from './per-tag-handoff-statechart.js';
import { SUBKEY_SESSION_MERMAID, SUBKEY_SESSION_STEPS } from './subkey-session-statechart.js';
import { RELOAD_AFTER_COMPACTION_MERMAID, RELOAD_AFTER_COMPACTION_STEPS } from './reload-after-compaction-statechart.js';
import { LOAD_ID_CHECK_MERMAID, LOAD_ID_CHECK_STEPS } from './load-id-check-statechart.js';
import { CLIENT_TAG_APPROVAL_MERMAID, CLIENT_TAG_APPROVAL_STEPS } from './client-tag-approval-statechart.js';
import { SOURCE_SAVE_MERMAID, SOURCE_SAVE_STEPS } from './source-save-statechart.js';
import { KEY_DOOR_MERMAID, KEY_DOOR_STEPS } from './key-door-statechart.js';
import { CONSOLE_MERMAID, CONSOLE_STEPS } from './console-statechart.js';
import { ADMIN_PASSWORD_MERMAID, ADMIN_PASSWORD_STEPS } from './admin-password-statechart.js';
import { CONDENSE_MERMAID, CONDENSE_STEPS } from './condense-statechart.js';
import { ERROR_LOG_READ_MERMAID, ERROR_LOG_READ_STEPS } from './error-log-read-statechart.js';
import { AUTHORIZE_SCOPE_MERMAID, AUTHORIZE_SCOPE_STEPS } from './authorize-scope-statechart.js';
import { SUPERSEDE_STATUS_MERMAID, SUPERSEDE_STATUS_STEPS } from './supersede-status-statechart.js';

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function section(title, prose, steps, charts) {
  const items = (steps || []).map((line) => `<li>${esc(line)}</li>`).join('\n');
  const pictures = (charts || []).map((chart) => `<pre>${esc(chart)}</pre>`).join('\n');
  return `<h2>${esc(title)}</h2>
<p>${prose}</p>
<ol>
${items}
</ol>
${pictures}`;
}

export function statechartBody() {
  return [
    section(
      'Continuity currency',
      'This is the tip-lag gate on emet_initialize. It compares the served handoff with the material episodic tip. A lag returns a warning. The call is not blocked. The handoff and the board are not rewritten.',
      CONTINUITY_CURRENCY_STEPS,
      [CONTINUITY_CURRENCY_MERMAID]
    ),
    section(
      'Transcript parts',
      'An append whose session id has no row continues the live part whose exchanges end latest. A part that already holds 8 exchanges rolls to the next part number. At close, parts are ordered by the exchange each one opens at. A later opening is a gap. An earlier opening is an overlap. A single base-id document is the whole session.',
      TRANSCRIPT_PARTS_STEPS,
      [TRANSCRIPT_PARTS_MERMAID]
    ),
    section(
      'Session close gate',
      'A receipt close completes when this session wrote the handoff it cites. When the tip already in force was written before this session and this session wrote no working document, the receipt close and carry_forward both cite that standing tip. carried_forward_to may contain only the version citations and the sentence nothing further needs carrying. The field is the only authority for that sentence. A document this session wrote still counts after it is retired. A retired records/ row does not. A newer tip than the citation is refused. A working document this session wrote is refused on an earlier tip. A bot cites its own handoff and does not cite the main records.',
      CLOSE_GATE_STEPS,
      [CLOSE_GATE_MERMAID]
    ),
    section(
      'Per-tag handoffs',
      'Off unless EMET_TAG_HANDOFFS is warn or enforce. The shared view is computed on read and is not stored.',
      PER_TAG_HANDOFF_STEPS,
      [PER_TAG_HANDOFF_MERMAID, PER_TAG_TIME_MERMAID]
    ),
    section(
      'Sub-key sessions',
      'One live session per key. Inside the last hour, and for one grace window after the handle expires, a renewal presents the sub-key and the current handle. The old session closes into the new one. Past the grace window the sweep records auto_closed. The row stays.',
      SUBKEY_SESSION_STEPS,
      [SUBKEY_SESSION_MERMAID]
    ),
    section(
      'Unregistered source saves',
      'A save whose source is an exact member of the transcript registry is stored. An unregistered source is stored until the cutoff and the receipt names that date. On the cutoff date, America/New_York, the save is refused with EMET-MEM-035 and nothing is written. A row already stored, including a pre-attribution row, stays readable.',
      SOURCE_SAVE_STEPS,
      [SOURCE_SAVE_MERMAID]
    ),
    section(
      'Reload after compaction',
      'After any compaction or summary, the host re-runs emet_initialize for every page and works from HANDOFF and STATE. The rule is on every initialize. The checks run when EMET_CONTINUITY_CURRENCY is 1. A skipped reload warns and does not block. HANDOFF and STATE are not rewritten. Nothing is deleted. EMET_CONTINUITY_CURRENCY_BLOCK stays inert.',
      RELOAD_AFTER_COMPACTION_STEPS,
      [RELOAD_AFTER_COMPACTION_MERMAID]
    ),
    section(
      'Startup load id',
      'EMET_LOAD_ID_CHECK is off unless it is warn or enforce. Warn reports a missing, unknown, or stale load_id and does not block. Enforce refuses that call before the write (EMET-SESS-015). A compact floor re-read issues or refreshes a receipt. HANDOFF and STATE are not rewritten. A session open with no load_id stays the startup_pages refusal.',
      LOAD_ID_CHECK_STEPS,
      [LOAD_ID_CHECK_MERMAID]
    ),
    section(
      'Client tag approval',
      'A connection may deny the unapproved pending tag it queued. That withdraws the pending row and keeps the denial. It does not approve the tag. decision approve from that connection is EMET-TOOL-007. Another client cannot approve or deny that tag. The owner can. The approvals record is not deleted.',
      CLIENT_TAG_APPROVAL_STEPS,
      [CLIENT_TAG_APPROVAL_MERMAID]
    ),
    section(
      'Authorize scopes',
      'Advertised scopes are emet.read and emet.write. emet.console is not advertised. The console requests that scope by itself. A request that carries emet.console beside emet.read or emet.write drops emet.console. A console consent mixed with an invite is refused. A grant does not carry emet.console together with emet.read or emet.write.',
      AUTHORIZE_SCOPE_STEPS,
      [AUTHORIZE_SCOPE_MERMAID]
    ),
    section(
      'Key sign-in',
      'The primary owner signs in with the connect passphrase. A secondary owner signs in with that passphrase and a sub-key. A bot, a member, or a guest signs in with the sub-key and the source tag on that key. A key session writes as that tag. It does not receive owner rights.',
      KEY_DOOR_STEPS,
      [KEY_DOOR_MERMAID]
    ),
    section(
      'EMET Console',
      'The console is a separate app. The owner signs in with the admin password. A key signs in through the key door and is refused on every owner view with EMET-AUTH-046. Remember this phone is a tick box on this server\'s sign-in page, unticked unless the person ticks it. A note is saved through the same dispatch path as the tools, tagged emet-console. The console mints no key and no invite.',
      CONSOLE_STEPS,
      [CONSOLE_MERMAID]
    ),
    section(
      'Admin password',
      'The admin password is separate from the connect passphrase. An unset variable does not create it. Once it is set, a later create leaves the hash in place. A change takes the owner session and the current password, or a recovery code, or the host recovery token.',
      ADMIN_PASSWORD_STEPS,
      [ADMIN_PASSWORD_MERMAID]
    ),
    section(
      'Condensing a document',
      'A write under half the size this session first saw, or under half its largest size in the last 24 hours, enters this chart. The owner door, or a writer approval the owner has granted for this document, can write that revision when the call passes condense_approved and a reason. A bot or a sub-key without that approval is still refused. The owner password is not that approval. The prior revision stays in documents_history.',
      CONDENSE_STEPS,
      [CONDENSE_MERMAID]
    ),
    section(
      'Error log read',
      'The owner report stays owner-only. A registered client can read a redacted summary, and the raw entries whose stored caller tag is that client\'s tag. A caller with no stored caller tag gets the summary and not raw rows. An unregistered or unauthenticated caller gets nothing from those views. The summary is an allowlist.',
      ERROR_LOG_READ_STEPS,
      [ERROR_LOG_READ_MERMAID]
    ),
    section(
      'Record status',
      'A current row becomes superseded in the same save that names it. The old row points at the new id and stays stored. It does not become current again. Nothing is deleted. EMET_SUPERSEDE_CHECK defaults to warn. The check needs metadata.subject and metadata.claim. A same-subject disagreement this save does not name is kept, and the receipt names the candidate ids. The warning does not block.',
      SUPERSEDE_STATUS_STEPS,
      [SUPERSEDE_STATUS_MERMAID]
    )
  ].join('\n');
}
