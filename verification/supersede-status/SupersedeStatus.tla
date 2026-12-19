------------------------------ MODULE SupersedeStatus ------------------------------
\* Record status (board 140). A current row becomes superseded in the same save
\* that names its replacement. It points at that replacement. A second writer
\* does not change that link. The row does not become current again.
\* Nothing is deleted.
\* EMET_SUPERSEDE_CHECK defaults to warn. Warn names a same-subject conflict
\* and does not block. off is quiet. Any other flag value falls back to warn.
\* The same transitions are supersedeStatusStep in
\* src/supersede-status-statechart.js.

EXTENDS FiniteSets

VARIABLES mode, old, child, link, linkSet, writer, warning, blocked, deleted, shown, ever
vars == <<mode, old, child, link, linkSet, writer, warning, blocked, deleted, shown, ever>>

Mode == {"off", "warn"}
Status == {"none", "current", "superseded"}
Child == {"none", "current"}
Link == {"none", "a", "b"}
Who == {"none", "a", "b"}

TypeOK ==
  /\ mode \in Mode
  /\ old \in Status
  /\ child \in Child
  /\ link \in Link
  /\ linkSet \in Link
  /\ writer \in Who
  /\ warning \in BOOLEAN
  /\ blocked \in BOOLEAN
  /\ deleted \in BOOLEAN
  /\ shown \in BOOLEAN
  /\ ever \in BOOLEAN

Init ==
  /\ mode = "off"
  /\ old = "none"
  /\ child = "none"
  /\ link = "none"
  /\ linkSet = "none"
  /\ writer = "none"
  /\ warning = FALSE
  /\ blocked = FALSE
  /\ deleted = FALSE
  /\ shown = FALSE
  /\ ever = FALSE

Stamp == ever' = (ever \/ old' = "superseded")
Keep == deleted' = FALSE /\ blocked' = FALSE
SameLink == link' = link /\ linkSet' = linkSet /\ writer' = writer

EnableWarn ==
  /\ mode = "off"
  /\ old = "none"
  /\ child = "none"
  /\ mode' = "warn"
  /\ old' = old
  /\ child' = child
  /\ warning' = FALSE
  /\ shown' = shown
  /\ SameLink
  /\ Stamp
  /\ Keep

\* The first fact. It is current. Nothing is deleted.
StoreFirst ==
  /\ old = "none"
  /\ child = "none"
  /\ mode' = mode
  /\ old' = "current"
  /\ child' = "none"
  /\ warning' = FALSE
  /\ shown' = TRUE
  /\ SameLink
  /\ Stamp
  /\ Keep

\* A later save does not name the old row.
\* Off stays quiet. Warn names the old row and still stores the new one.
\* The old row stays current.
SaveBeside ==
  /\ old = "current"
  /\ child = "none"
  /\ link = "none"
  /\ mode' = mode
  /\ old' = "current"
  /\ child' = "current"
  /\ shown' = TRUE
  /\ warning' = (mode = "warn")
  /\ SameLink
  /\ Stamp
  /\ Keep

\* Writer a names the old row. Same step: the new row is current and the
\* old row is superseded, pointing at a. linkSet records that first writer
\* and is not written again.
SaveSupersede ==
  /\ old = "current"
  /\ child = "none"
  /\ link = "none"
  /\ mode' = mode
  /\ old' = "superseded"
  /\ child' = "current"
  /\ link' = "a"
  /\ linkSet' = IF linkSet = "none" THEN "a" ELSE linkSet
  /\ writer' = "a"
  /\ shown' = FALSE
  /\ warning' = FALSE
  /\ Stamp
  /\ Keep

\* Writer b writes the link only when a row exists and is not yet superseded.
\* old # "superseded" /\ link = "none" is that guard. linkSet records the
\* first writer only: it is set from the writer who sets the link, and only
\* while it is still none. Dropping only that guard lets writer b change
\* link and leave linkSet on the first writer. LinkNeverChanges then fails.
SecondWriter ==
  /\ old # "none"
  /\ old # "superseded"
  /\ link = "none"
  /\ writer # "b"
  /\ mode' = mode
  /\ link' = "b"
  /\ linkSet' = IF linkSet = "none" THEN "b" ELSE linkSet
  /\ writer' = "b"
  /\ old' = "superseded"
  /\ child' = "current"
  /\ shown' = FALSE
  /\ warning' = FALSE
  /\ Stamp
  /\ Keep

\* A read of a superseded row does not present it as current.
Read ==
  /\ old = "superseded"
  /\ mode' = mode
  /\ old' = old
  /\ child' = child
  /\ link' = link
  /\ linkSet' = linkSet
  /\ writer' = writer
  /\ warning' = FALSE
  /\ shown' = FALSE
  /\ Stamp
  /\ Keep

\* Stutter so a finished picture is not a deadlock. The chart omits it.
Idle == UNCHANGED vars

Next ==
  \/ EnableWarn
  \/ StoreFirst
  \/ SaveBeside
  \/ SaveSupersede
  \/ SecondWriter
  \/ Read
  \/ Idle

Spec == Init /\ [][Next]_vars

NeverDeleted == deleted = FALSE

NeverBlocked == blocked = FALSE

\* A superseded row is not presented as current.
SupersededNotCurrent ==
  old # "superseded" \/ shown = FALSE

\* A superseded row points at a replacement, and that replacement is current.
\* Which writer owns the link is LinkNeverChanges.
SupersededPoints ==
  old # "superseded" \/ (link # "none" /\ child = "current")

\* A current row is presented as current.
CurrentIsShown ==
  old # "current" \/ shown = TRUE

\* Off never warns.
OffIsQuiet ==
  mode # "off" \/ warning = FALSE

\* A warning names a conflict and does not hide the old row or block the save.
WarnDoesNotHide ==
  warning = FALSE \/ (mode = "warn" /\ old = "current" /\ shown = TRUE /\ blocked = FALSE)

\* Superseded does not become current again.
NoWayBack ==
  ever = FALSE \/ old = "superseded"

\* Once a supersede link is set, it does not change. Writer b does not
\* replace writer a's link.
LinkNeverChanges ==
  linkSet = "none" \/ link = linkSet

=============================================================================
