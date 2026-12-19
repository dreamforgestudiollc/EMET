----------------------- MODULE ClientTagApprovalWithdrawMutant ----------------------
\* Client tag approval (MB-58).
\* A connection may deny only the unapproved pending tag it queued.
\* That withdraws the pending row and keeps the denial.
\* The same connection cannot approve its own tag.
\* Another client cannot approve or deny that pending tag.
\* The owner can approve or deny a pending tag.
\* Nothing is deleted: a denial and an approval are retained.
\* The same transitions are clientTagApprovalStep in
\* src/client-tag-approval-statechart.js.

EXTENDS FiniteSets

VARIABLES phase, pending, settled, retained, actor, refused
vars == <<phase, pending, settled, retained, actor, refused>>

Phase == {"Idle", "Pending", "Withdrawn", "Approved"}
Actor == {"none", "queuer", "other", "owner"}
Settled == {"none", "approved", "denied"}

TypeOK ==
  /\ phase \in Phase
  /\ pending \in BOOLEAN
  /\ settled \in Settled
  /\ retained \in BOOLEAN
  /\ actor \in Actor
  /\ refused \in BOOLEAN

Init ==
  /\ phase = "Idle"
  /\ pending = FALSE
  /\ settled = "none"
  /\ retained = FALSE
  /\ actor = "none"
  /\ refused = FALSE

Keep == retained' = TRUE

\* A tag already approved or denied is not queued.
Queue ==
  /\ phase = "Idle"
  /\ settled = "none"
  /\ phase' = "Pending"
  /\ pending' = TRUE
  /\ settled' = "none"
  /\ actor' = "queuer"
  /\ refused' = FALSE
  /\ Keep

SelfApprove ==
  /\ phase = "Pending"
  /\ pending = TRUE
  /\ phase' = "Pending"
  /\ pending' = TRUE
  /\ settled' = "none"
  /\ actor' = "queuer"
  /\ refused' = TRUE
  /\ Keep

\* Known-bad. Own deny from Approved is allowed. The real SelfDeny is
\* phase = "Pending" with pending and settled = "none".
SelfDeny ==
  /\ phase \in {"Pending", "Approved"}
  /\ phase' = "Withdrawn"
  /\ pending' = FALSE
  /\ settled' = "denied"
  /\ actor' = "queuer"
  /\ refused' = FALSE
  /\ Keep

OtherDecide ==
  /\ phase = "Pending"
  /\ pending = TRUE
  /\ phase' = "Pending"
  /\ pending' = TRUE
  /\ settled' = "none"
  /\ actor' = "other"
  /\ refused' = TRUE
  /\ Keep

OwnerApprove ==
  /\ phase \in {"Pending", "Withdrawn"}
  /\ phase' = "Approved"
  /\ pending' = FALSE
  /\ settled' = "approved"
  /\ actor' = "owner"
  /\ refused' = FALSE
  /\ Keep

OwnerDeny ==
  /\ phase \in {"Pending", "Approved"}
  /\ phase' = "Withdrawn"
  /\ pending' = FALSE
  /\ settled' = "denied"
  /\ actor' = "owner"
  /\ refused' = FALSE
  /\ Keep

\* Stutter so a finished picture is not a deadlock. The chart omits it.
Idle == UNCHANGED vars

Next ==
  \/ Queue
  \/ SelfApprove
  \/ SelfDeny
  \/ OtherDecide
  \/ OwnerApprove
  \/ OwnerDeny
  \/ Idle

Spec == Init /\ [][Next]_vars

\* An approval is the owner's. The queuer and another client never land there.
SelfNeverApproves ==
  phase # "Approved" \/ actor = "owner"

\* Another client does not clear a pending tag and does not approve it.
OtherNeverDecides ==
  actor # "other" \/ (phase = "Pending" /\ pending = TRUE /\ refused = TRUE)

\* A withdrawal is not still pending. The denial is retained.
OwnDenyClearsPending ==
  phase # "Withdrawn" \/ (pending = FALSE /\ retained = TRUE)

\* The owner is the only actor on an approval, and that row is not pending.
OwnerDecides ==
  phase # "Approved" \/ (actor = "owner" /\ pending = FALSE /\ refused = FALSE /\ retained = TRUE)

\* Idle has no record. Every later phase keeps one.
RecordKept ==
  (phase = "Idle" => (retained = FALSE /\ pending = FALSE))
  /\ (phase # "Idle" => retained = TRUE)

\* Pending is exactly the unapproved queued tag.
PendingOnlyWhileQueued ==
  pending = TRUE <=> phase = "Pending"

\* A pending row is not also approved or denied.
NoCoexistence ==
  pending = FALSE \/ settled = "none"

\* An approval and a denial are the settled record, and neither is still pending.
DecidedStays ==
  /\ (phase = "Approved" => settled = "approved" /\ pending = FALSE)
  /\ (phase = "Withdrawn" => settled = "denied" /\ pending = FALSE)
  /\ (phase = "Pending" => settled = "none")
  /\ (phase = "Idle" => settled = "none" /\ pending = FALSE)

\* A queuer withdraw is a step out of Pending. Own deny from Approved is not.
\* The guard is also on SelfDeny. This property is what TLC checks if that
\* guard is widened.
WithdrawOnlyFromPending ==
  [][(actor' = "queuer" /\ phase' = "Withdrawn") => phase = "Pending"]_vars

=============================================================================
