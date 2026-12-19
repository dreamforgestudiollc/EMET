---- MODULE ErrorLogRead ----
\* Who may read which slice of the operational error log (board 141).
\* The owner report stays the raw log.
\* A registered client may read the allowlisted summary, and raw rows
\* only for the caller tag the log already stores.
\* A reader with no caller tag gets the summary on the own view.
\* An unregistered or unauthenticated reader gets nothing.
\* The summary carries no caller field.
\* No non-owner reads another caller's raw entry.
\* returned is the set of raw rows this read hands back.
\* self is the requester's row. other is a different caller's row.
\* SliceOf matches errorLogReadOutcome in src/error-log-read-statechart.js.

VARIABLES reader, view, slice, foreign, allowlisted, callerField, returned, phase
vars == <<reader, view, slice, foreign, allowlisted, callerField, returned, phase>>

Reader == {"owner", "registered", "unattributed", "unregistered"}
View == {"report", "summary", "own"}
Slice == {"full", "own_raw", "summary", "none"}
Phase == {"start", "decided"}

SliceOf(r, v) ==
  IF r = "unregistered" THEN "none"
  ELSE IF v = "report" THEN
    IF r \in {"owner", "unattributed"} THEN "full" ELSE "none"
  ELSE IF v = "summary" THEN "summary"
  ELSE IF r = "unattributed" THEN "summary"
  ELSE "own_raw"

\* Raw rows actually returned. The summary and a refusal return none.
\* own_raw returns the requester's row only. The owner report returns both.
ReturnedOf(r, v) ==
  LET s == SliceOf(r, v) IN
    IF s = "own_raw" THEN {"self"}
    ELSE IF s = "full" THEN {"self", "other"}
    ELSE {}

TypeOK ==
  /\ reader \in Reader
  /\ view \in View
  /\ slice \in Slice
  /\ foreign \in BOOLEAN
  /\ allowlisted \in BOOLEAN
  /\ callerField \in BOOLEAN
  /\ returned \in { {}, {"self"}, {"other"}, {"self", "other"} }
  /\ phase \in Phase

Init ==
  /\ reader = "unregistered"
  /\ view = "report"
  /\ slice = "none"
  /\ foreign = FALSE
  /\ allowlisted = TRUE
  /\ callerField = FALSE
  /\ returned = {}
  /\ phase = "start"

Read ==
  /\ phase = "start"
  /\ \E r \in Reader, v \in View:
       /\ reader' = r
       /\ view' = v
       /\ slice' = SliceOf(r, v)
       /\ foreign' = (SliceOf(r, v) = "full")
       /\ allowlisted' = (SliceOf(r, v) \in {"summary", "none"})
       /\ callerField' = (SliceOf(r, v) \in {"full", "own_raw"})
       /\ returned' = ReturnedOf(r, v)
       /\ phase' = "decided"

Done ==
  /\ phase = "decided"
  /\ UNCHANGED vars

Next == Read \/ Done

Spec == Init /\ [][Next]_vars

\* The owner report is the raw log, including other callers.
OwnerReportFull ==
  reader \notin {"owner", "unattributed"} \/ view # "report" \/ slice = "full"

\* A registered client does not receive the owner report.
RegisteredReportClosed ==
  reader # "registered" \/ view # "report" \/ slice = "none"

\* An unregistered or unauthenticated reader receives nothing.
UnregisteredClosed ==
  reader # "unregistered" \/ slice = "none"

\* Own raw rows never include another caller.
NoForeignOwn ==
  slice # "own_raw" \/ foreign = FALSE

\* A non-owner never receives the raw report.
NonOwnerNoFull ==
  reader \in {"owner", "unattributed"} \/ slice # "full"

\* No caller tag: the own view is the summary, not raw rows.
UnattributedOwnIsSummary ==
  reader # "unattributed" \/ view # "own" \/ slice = "summary"

\* A registered client with a caller tag sees only that tag's raw rows.
RegisteredOwnRaw ==
  reader # "registered" \/ view # "own" \/ (slice = "own_raw" /\ foreign = FALSE)

\* The summary is the allowlist. It has no caller field and no foreign raw row.
SummaryAllowlist ==
  slice # "summary" \/ (allowlisted = TRUE /\ callerField = FALSE /\ foreign = FALSE)

\* A raw own row names the caller. The summary does not.
OwnNamesCaller ==
  slice # "own_raw" \/ callerField = TRUE

\* The other caller's raw row is returned only on the owner report.
NoOtherCallerRow ==
  "other" \notin returned \/ (reader \in {"owner", "unattributed"} /\ slice = "full")

\* The own view returns the requester's row and not the other caller's.
OwnIsRequesterOnly ==
  slice # "own_raw" \/ returned = {"self"}

\* The summary returns no raw row, so it cannot name a caller.
SummaryReturnsNoRow ==
  slice # "summary" \/ returned = {}

====
