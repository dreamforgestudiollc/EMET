# Transcript parts

A session transcript can be more than one document. The names are `<base>` and `<base>_verbatim_partN`. The close joins them by the exchange each part opens at. The part name does not set that order. The same diagram is served at `/statechart`.

```mermaid
stateDiagram-v2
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
  CloseCheck --> Overlap: an opening is before the next index
```

| Start | Event | Next |
| --- | --- | --- |
| Named | the named id has no row, and a part of this session already exists | Latest, the part whose exchanges end latest |
| Named | the named id already has a row | ThisPart |
| Latest or ThisPart | that part holds 8 exchanges | NextPart |
| Latest or ThisPart | that part has room | Written |
| Written or NextPart | close | CloseCheck |
| CloseCheck | each next part opens at one past the previous last exchange | Intact |
| CloseCheck | a part opens past that index | Gap, incomplete |
| CloseCheck | a part opens before that index | Overlap, incomplete |

An append does not open a base-id row beside a live `_verbatim_partN`. A superseded part is not a continuation target. If every minted part is superseded, the append inserts at the named id and leaves those rows unchanged. That is the same insert an append uses when the session has no part yet. The closing exchange after a complete close is written into the same latest live part, whatever session id the append names.

A single document stored under the base id, with no other part, is the whole session. It is not split.

The check is `inspectSession` in `src/session.js`. The part-order rule drawn here is `transcriptPartsOutcome` in `src/transcript-parts-statechart.js`. `SubkeySession.tla` models the sub-key slot. It does not model transcript part order, so that model is unchanged.
