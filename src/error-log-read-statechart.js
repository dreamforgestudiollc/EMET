/**
 * EMET - Enduring Memory & Epistemic Tiers
 * Copyright (c) 2026 Dreamforge Studio LLC
 *
 * Licensed under the MIT License - see LICENSE
 *
 * Who may read which slice of the operational error log (board 141).
 * Served on /statechart. The picture is docs/error-log-read-statechart.md.
 * The model is verification/error-log-read/ErrorLogRead.tla.
 *
 * owner: the owner door, and the log would store a caller tag.
 * unattributed: the owner door, and the log would store caller as unregistered.
 * registered: an authenticated caller whose source tag is on that same registry.
 * unregistered: everyone else, including an unauthenticated caller.
 */

export const ERROR_LOG_READERS = Object.freeze(['owner', 'registered', 'unattributed', 'unregistered']);
export const ERROR_LOG_VIEWS = Object.freeze(['report', 'summary', 'own']);

export const ERROR_LOG_READ_MERMAID = `stateDiagram-v2
  [*] --> OwnerReport: owner asks for the report
  OwnerReport --> FullLog: raw log, same output as before
  [*] --> Summary: registered client, or owner, asks for the summary
  Summary --> Allowlist: code, count, tool, first seen, last seen, day
  [*] --> OwnRaw: registered client with a caller tag asks for own entries
  OwnRaw --> OwnOnly: rows for that caller tag
  [*] --> NoTag: own view with no caller tag
  NoTag --> Allowlist: summary only
  [*] --> Refused: unregistered or unauthenticated
  Refused --> Nothing: no rows
  [*] --> ClientReport: registered client asks for the report
  ClientReport --> Nothing: owner report stays closed`;

export const ERROR_LOG_READ_STEPS = Object.freeze([
  'The owner report is unchanged. Stdio is the owner. On HTTP the signed-in person must have the owner role. Anyone else receives EMET-AUTH-038. The report still lists caller tags, client ids, grant ids, doors, and session ids. It still sends nothing.',
  'A registered client is an authenticated caller whose source tag is on the same registry the error log stores as caller. view summary returns emet_code, count, tool, first_seen, last_seen, and day buckets. Those fields are an allowlist. tool is a registered tool name, including the sub-key tools, or unknown. A caller-chosen name is not copied. Free text, caller tags, document names, document content, key ids, session ids, and addresses are not copied.',
  'view own returns the operational fields of rows whose caller tag is that same stored tag. Another caller tag is not included. The fields are the ones the owner report shows for one row.',
  'A caller the log would store as unregistered has no attribution key. The owner door can still read the summary. On view own that caller receives the summary and not raw rows. An unregistered or unauthenticated caller receives nothing (EMET-AUTH-047).',
  'Rows older than 90 days are left out of the summary and of the own view. The write path, the 10,000 entry cap, and the daily summary rollup are unchanged.'
]);

/**
 * One cell of the read door. The TLA operator SliceOf matches this table.
 * report is the owner report. summary is the allowlist. own is raw rows
 * for the stored caller tag, or the summary when that tag is missing.
 */
function returnedOf(slice) {
  if (slice === 'own_raw') return Object.freeze(['self']);
  if (slice === 'full') return Object.freeze(['self', 'other']);
  return Object.freeze([]);
}

export function errorLogReadOutcome({ reader, view } = {}) {
  const none = { slice: 'none', foreign: false, allowlisted: true, callerField: false, returned: returnedOf('none') };
  if (!ERROR_LOG_READERS.includes(reader) || !ERROR_LOG_VIEWS.includes(view)) return none;
  let slice = 'none';
  if (reader !== 'unregistered') {
    if (view === 'report') slice = (reader === 'owner' || reader === 'unattributed') ? 'full' : 'none';
    else if (view === 'summary') slice = 'summary';
    else if (reader === 'unattributed') slice = 'summary';
    else slice = 'own_raw';
  }
  return {
    slice,
    foreign: slice === 'full',
    allowlisted: slice === 'summary' || slice === 'none',
    callerField: slice === 'full' || slice === 'own_raw',
    returned: returnedOf(slice)
  };
}
