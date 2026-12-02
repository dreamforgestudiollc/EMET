---- MODULE CloseGate ----
\* Session close gate for continuity citations.
\* A receipt close completes only when this session wrote the tip.
\* carry_forward closes on a later tip.
\* It also closes on the standing tip when this session wrote no working
\* document, the disposition names that tip, and carried_forward_to is only
\* those citations and the standing sentence.
\* A newer tip than the citation is refused.
\* A working document this session wrote is refused on an earlier tip.
\* A bot does not cite the main handoff, on a standing tip or a later tip.
\* The hub cites that handoff. cite = "tag" is the bot's own handoff.

EXTENDS Integers

VARIABLES phase, role, tip, facts, names, target, guidance, cite, field
vars == <<phase, role, tip, facts, names, target, guidance, cite, field>>

Phase == {"open", "guided", "closed", "refused"}
Role == {"hub", "bot"}
Tip == {"standing", "later", "own"}
Facts == {"none", "wrote"}
Names == {"tips", "other"}
Target == {"current", "stale", "main"}
Guidance == {"none", "cite_standing", "cite_later", "write", "receipt"}
Cite == {"tag", "main"}
Field == {"strict", "other"}

TypeOK ==
  /\ phase \in Phase
  /\ role \in Role
  /\ tip \in Tip
  /\ facts \in Facts
  /\ names \in Names
  /\ target \in Target
  /\ guidance \in Guidance
  /\ cite \in Cite
  /\ field \in Field

Advice ==
  IF tip = "own" THEN "receipt"
  ELSE IF tip = "later" THEN "cite_later"
  ELSE IF facts = "none" THEN "cite_standing"
  ELSE "write"

Init ==
  /\ phase = "open"
  /\ role \in Role
  /\ tip \in Tip
  /\ facts \in Facts
  /\ names \in Names
  /\ target = "current"
  /\ guidance = "none"
  /\ cite \in Cite
  /\ field \in Field

ReceiptClose ==
  /\ phase = "open"
  /\ guidance' = Advice
  /\ IF tip = "own" /\ role = "bot" /\ cite = "main"
     THEN phase' = "refused"
     ELSE phase' = IF tip = "own" THEN "closed" ELSE "guided"
  /\ UNCHANGED <<role, tip, facts, names, target, cite, field>>

CarryCurrent ==
  /\ phase = "guided"
  /\ guidance = Advice
  /\ \/ /\ role = "bot"
        /\ cite = "main"
        /\ tip \in {"standing", "later"}
        /\ target' = "main"
        /\ phase' = "refused"
     \/ /\ (role = "hub" \/ cite = "tag")
        /\ tip = "later"
        /\ target' = "current"
        /\ phase' = "closed"
     \/ /\ (role = "hub" \/ cite = "tag")
        /\ tip = "standing"
        /\ facts = "none"
        /\ names = "tips"
        /\ field = "strict"
        /\ target' = "current"
        /\ phase' = "closed"
     \/ /\ (role = "hub" \/ cite = "tag")
        /\ tip = "standing"
        /\ facts = "none"
        /\ names = "tips"
        /\ field = "other"
        /\ target' = "current"
        /\ phase' = "refused"
     \/ /\ (role = "hub" \/ cite = "tag")
        /\ tip = "standing"
        /\ (facts = "wrote" \/ names = "other")
        /\ target' = "current"
        /\ phase' = "refused"
     \/ /\ tip = "own"
        /\ target' = "current"
        /\ phase' = "refused"
  /\ UNCHANGED <<role, tip, facts, names, guidance, cite, field>>

CarryStale ==
  /\ phase = "guided"
  /\ target' = "stale"
  /\ phase' = "refused"
  /\ UNCHANGED <<role, tip, facts, names, guidance, cite, field>>

CarryMain ==
  /\ phase = "guided"
  /\ role = "bot"
  /\ target' = "main"
  /\ phase' = "refused"
  /\ UNCHANGED <<role, tip, facts, names, guidance, cite, field>>

Done ==
  /\ phase \in {"closed", "refused"}
  /\ UNCHANGED vars

Next == ReceiptClose \/ CarryCurrent \/ CarryStale \/ CarryMain \/ Done

Spec == Init /\ [][Next]_vars

StandingOnlyWhenNamed ==
  phase = "closed" /\ tip = "standing" =>
    facts = "none" /\ names = "tips" /\ field = "strict" /\ target = "current" /\ guidance = "cite_standing"
    /\ (role = "hub" \/ cite = "tag")

StaleNeverCloses ==
  target = "stale" => phase # "closed"

UnrecordedNeverCloses ==
  tip = "standing" /\ facts = "wrote" => phase # "closed"

BotMainNeverCloses ==
  role = "bot" /\ target = "main" => phase # "closed"

BotNeverClosesOnMain ==
  role = "bot" /\ cite = "main" => phase # "closed"

OwnReceiptCloses ==
  phase = "closed" /\ tip = "own" => guidance = "receipt"

LaterCitesCurrent ==
  phase = "closed" /\ tip = "later" => guidance = "cite_later" /\ target = "current"

GuidanceAgrees ==
  /\ (guidance = "cite_standing" => tip = "standing" /\ facts = "none")
  /\ (guidance = "cite_later" => tip = "later")
  /\ (guidance = "write" => tip = "standing" /\ facts = "wrote")
  /\ (guidance = "receipt" => tip = "own")
  /\ (phase = "closed" => guidance # "write")
  /\ (phase = "closed" => target # "stale")
  /\ (phase = "closed" => target # "main")

====
