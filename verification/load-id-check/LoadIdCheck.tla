------------------------------ MODULE LoadIdCheck ------------------------------
\* Startup load_id check (board 139).
\* Off unless the flag is warn or enforce.
\* Warn reports a missing, unknown, or stale load_id and does not block.
\* Enforce refuses that call before the write.
\* A compact floor re-read issues or refreshes a receipt.
\* HANDOFF and STATE are not rewritten. Nothing is deleted.
\* The same transitions are loadIdCheckStep in src/load-id-check-statechart.js.

EXTENDS FiniteSets

VARIABLES mode, phase, warning, blocked, rewritten, deleted
vars == <<mode, phase, warning, blocked, rewritten, deleted>>

Mode == {"off", "warn", "enforce"}
Phase == {"CheckOff", "Watching", "Valid", "Missing", "Unknown", "Stale",
          "Refused", "Unreadable", "FloorReceipt"}
Bad == {"Missing", "Unknown", "Stale"}

TypeOK ==
  /\ mode \in Mode
  /\ phase \in Phase
  /\ warning \in BOOLEAN
  /\ blocked \in BOOLEAN
  /\ rewritten \in BOOLEAN
  /\ deleted \in BOOLEAN

Init ==
  /\ mode = "off"
  /\ phase = "CheckOff"
  /\ warning = FALSE
  /\ blocked = FALSE
  /\ rewritten = FALSE
  /\ deleted = FALSE

Keep == rewritten' = FALSE /\ deleted' = FALSE

FlagOff ==
  /\ mode = "off"
  /\ phase = "CheckOff"
  /\ mode' = "off"
  /\ phase' = "CheckOff"
  /\ warning' = FALSE
  /\ blocked' = FALSE
  /\ Keep

Enable(m) ==
  /\ mode = "off"
  /\ phase = "CheckOff"
  /\ m \in {"warn", "enforce"}
  /\ mode' = m
  /\ phase' = "Watching"
  /\ warning' = FALSE
  /\ blocked' = FALSE
  /\ Keep

FloorRead ==
  /\ mode' = mode
  /\ phase' = "FloorReceipt"
  /\ warning' = FALSE
  /\ blocked' = FALSE
  /\ Keep

ReceiptDone ==
  /\ phase = "FloorReceipt"
  /\ warning' = FALSE
  /\ blocked' = FALSE
  /\ Keep
  /\ IF mode = "off"
     THEN /\ mode' = "off"
          /\ phase' = "CheckOff"
     ELSE /\ mode' = mode
          /\ phase' = "Valid"

PresentValid ==
  /\ mode \in {"warn", "enforce"}
  /\ phase = "Watching"
  /\ mode' = mode
  /\ phase' = "Valid"
  /\ warning' = FALSE
  /\ blocked' = FALSE
  /\ Keep

PresentBad(p) ==
  /\ mode \in {"warn", "enforce"}
  /\ phase = "Watching"
  /\ p \in Bad
  /\ mode' = mode
  /\ IF mode = "enforce"
     THEN /\ phase' = "Refused"
          /\ warning' = TRUE
          /\ blocked' = TRUE
     ELSE /\ phase' = p
          /\ warning' = TRUE
          /\ blocked' = FALSE
  /\ Keep

UnreadableRead ==
  /\ mode \in {"warn", "enforce"}
  /\ phase = "Watching"
  /\ mode' = mode
  /\ phase' = "Unreadable"
  /\ warning' = FALSE
  /\ blocked' = FALSE
  /\ Keep

Continue ==
  /\ mode \in {"warn", "enforce"}
  /\ phase \in {"Valid", "Unreadable", "Missing", "Unknown", "Stale"}
  /\ mode' = mode
  /\ phase' = "Watching"
  /\ warning' = FALSE
  /\ blocked' = FALSE
  /\ Keep

\* Stutter so a finished picture is not a deadlock. The chart omits it.
Idle == UNCHANGED vars

Next ==
  \/ FlagOff
  \/ Enable("warn")
  \/ Enable("enforce")
  \/ FloorRead
  \/ ReceiptDone
  \/ PresentValid
  \/ \E p \in Bad: PresentBad(p)
  \/ UnreadableRead
  \/ Continue
  \/ Idle

Spec == Init /\ [][Next]_vars

\* Off never blocks and never warns. The only off phases are the check and a
\* floor receipt taken while the check is off.
OffStaysQuiet ==
  mode # "off" \/ (blocked = FALSE /\ warning = FALSE /\ phase \in {"CheckOff", "FloorReceipt"})

\* Warn never refuses a call.
WarnNeverBlocks ==
  mode # "warn" \/ blocked = FALSE

\* A refusal is enforce, and it is the only blocked phase.
RefusedOnlyEnforce ==
  (phase # "Refused" \/ (mode = "enforce" /\ blocked = TRUE /\ warning = TRUE))
  /\ (blocked = FALSE \/ phase = "Refused")

\* A valid receipt, a floor receipt, an unreadable check, and the watching
\* state are not refusals.
ValidNeverRefused ==
  phase \notin {"Valid", "FloorReceipt", "Unreadable", "Watching"} \/ blocked = FALSE

\* A missing, unknown, or stale id warns and does not block, and only in warn.
\* Enforce moves those straight to Refused and never stops in these phases.
BadWarns ==
  phase \notin Bad \/ (warning = TRUE /\ blocked = FALSE /\ mode = "warn")

\* HANDOFF and STATE are not rewritten. Nothing is deleted.
NoRewrite ==
  rewritten = FALSE /\ deleted = FALSE

=============================================================================
