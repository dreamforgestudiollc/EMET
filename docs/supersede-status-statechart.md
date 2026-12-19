# Record status

A current row stays current until a save names it. That same call marks the old row superseded and points it at the new id. The old content stays. A superseded row does not become current again. Nothing is deleted.

`EMET_SUPERSEDE_CHECK` defaults to warn. `CASCADE_SUPERSEDE_CHECK` is the fallback when the EMET name is unset. The warn check needs `metadata.subject` and `metadata.claim`. A save with no `metadata.subject` is not checked. Warn names other current rows that share a subject and disagree, and does not block. `off`, `0`, `false`, and a blank value are quiet. `enforce`, `true`, `1`, and any other value fall back to warn. stderr names each unrecognized value once per process. `emet_status` and startup include that value on every call. Blocking is not this revision.

A second writer writes the link only when the row is not yet superseded. The compare-and-set is `superseded_by` null. The loser's receipt has `verified` false. The first link stays. `linkSet` records the first writer only: the link value is set once from that writer. `LinkNeverChanges` is that rule. CI runs a known-bad mutant that drops only the not-yet-superseded guard (`old # "superseded" /\ link = "none"`). That run must report that `LinkNeverChanges` is violated.

A named id that was written by a different writer, or that has a different subject, is still marked. The receipt warns and does not block. A different writer means a different source or client tag. Rows with no tags are not compared: a source tag is compared only when both rows have one, and a client tag is compared only when both rows have one. `parents_marked` on a save or a revise includes the first 80 characters of each marked parent row's content. Ids repeat across layers.

Recall, `query_layer`, and `semantic_recall` return a superseded row with `current` false, `ended` true, and `replaced_by` set to the new id. Current rows are listed first. Startup `recent_context` leaves a superseded row out. The row is still in the store.

The same diagram is served at `/statechart`. TLC 2.19 on `verification/supersede-status/SupersedeStatus.tla` found 10 distinct states, depth 4, no error. `TypeOK`, `NeverDeleted`, `NeverBlocked`, `SupersededNotCurrent`, `SupersededPoints`, `CurrentIsShown`, `OffIsQuiet`, `WarnDoesNotHide`, `NoWayBack`, and `LinkNeverChanges` hold. The run is `verification/supersede-status/tlc-output.txt`. A read of a superseded row stays superseded and is not drawn. Writer b's write runs when a row exists and is not yet superseded. From Current it shares the arrow for the save that names the old row. From a stale or warned row the arrow is a later save that names the old row. It does not leave Superseded. A stutter step keeps the picture from being a deadlock. It is not drawn. CI runs this model from `scripts/tlc.sh`, then the known-bad mutant.

```mermaid
stateDiagram-v2
  [*] --> CheckOff
  CheckOff --> WarnOn: the check is warn
  CheckOff --> Current: a fact is saved
  WarnOn --> Current: a fact is saved
  Current --> StaleStillCurrent: a later save does not name the old row [check off]
  Current --> Superseded: the save names the old row
  Current --> ConflictWarned: a later save does not name the old row [warn]
  StaleStillCurrent --> Superseded: a later save names the old row
  ConflictWarned --> Superseded: a later save names the old row
```

`supersedeStatusStep` in `src/supersede-status-statechart.js` walks the same steps. `saveMemory` marks the named rows. Production does not call the step function. The suite checks `supersedeStatusInvariant` on that output. `deleted` and `blocked` stay false. `shown` is false only once the row is superseded.
