/**
 * Transcript part order at append and at close.
 * Served on /statechart. The picture is docs/transcript-parts-statechart.md.
 *
 * The close check itself is inspectSession in session.js. This function is
 * the part-order rule that check walks: order by the opening exchange, then
 * require the next part to open on the following index.
 */

export const TRANSCRIPT_PARTS_MERMAID = `stateDiagram-v2
  [*] --> Named
  Named --> Latest: no row at that id, a part already exists
  Named --> ThisPart: that id already has a row
  Latest --> NextPart: that part holds 8 exchanges
  Latest --> Written: that part has room
  ThisPart --> NextPart: that part holds 8 exchanges
  ThisPart --> Written: that part has room
  Written --> CloseCheck
  NextPart --> CloseCheck
  CloseCheck --> Intact: openings join
  CloseCheck --> Gap: an opening is past the next index
  CloseCheck --> Overlap: an opening is before the next index`;

export const TRANSCRIPT_PARTS_STEPS = Object.freeze([
  'An append whose session_id has no saved row continues the live part whose exchanges end latest. A superseded part is not that part. If every minted part is superseded, the append inserts at the named id and leaves those rows unchanged. It does not open a base-id row beside a live _verbatim_partN.',
  'A part that already holds 8 exchanges still rolls to the next part number. A named id that already has a row is the row that is appended.',
  'At close, parts are ordered by the exchange each one opens at. The part name is only the tie break when two parts open at the same exchange.',
  'The next part must open at one past the previous part\'s last exchange. A later opening is a gap. An earlier opening is an overlap. Either one leaves the session incomplete.',
  'A single document stored under the base id, with no other part, is the whole session. It is not split.'
]);

/**
 * `parts` is `{ open, end, part }`. `part` is 0 for the base id and N for
 * `_verbatim_partN`. Returns `intact`, `gap`, or `overlap`.
 * An overlap is reported ahead of a gap when one set has both.
 */
export function transcriptPartsOutcome(parts) {
  const rows = [...parts].sort((a, b) => (a.open - b.open) || (a.part - b.part));
  let expected = 1;
  let gap = false;
  let overlap = false;
  for (const row of rows) {
    if (row.open > expected) gap = true;
    else if (row.open < expected) overlap = true;
    const end = typeof row.end === 'number' ? row.end : row.open;
    expected = Math.max(expected, end + 1);
  }
  if (overlap) return 'overlap';
  if (gap) return 'gap';
  return 'intact';
}
