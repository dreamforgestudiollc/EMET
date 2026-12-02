---- MODULE AdminPassword ----
\* Admin password. Unset, set, and a later change.
\* An unset variable is not permission.
\* A create mints codes only with a configured connect proof, a setup token, or the host recovery token.
\* Once set, a create leaves the hash alone.
\* A change takes the owner session and the current password, or a recovery code, or the host token.
\* The connect passphrase does not recover.
\* Register stores a connect passphrase only with a setup token, or records a
\* display name when a passphrase is already configured. An anonymous register
\* stores nothing.

EXTENDS Integers

VARIABLES phase, version, last, proof, minted, connectOn, setupOn, owner
vars == <<phase, version, last, proof, minted, connectOn, setupOn, owner>>

Phase == {"unset", "set"}
Proof == {"none", "connect", "setup", "session", "session_current", "session_only", "recovery", "host"}
Last == {"start", "refused", "created", "rotated", "recovered", "registered"}
Owner == {"absent", "named"}

TypeOK ==
  /\ phase \in Phase
  /\ version \in 0..2
  /\ last \in Last
  /\ proof \in Proof
  /\ minted \in BOOLEAN
  /\ connectOn \in BOOLEAN
  /\ setupOn \in BOOLEAN
  /\ owner \in Owner

Init ==
  /\ phase = "unset"
  /\ version = 0
  /\ last = "start"
  /\ proof = "none"
  /\ minted = FALSE
  /\ connectOn \in BOOLEAN
  /\ setupOn \in BOOLEAN
  /\ owner = "absent"

AnonymousCreate ==
  /\ phase' = phase
  /\ version' = version
  /\ last' = "refused"
  /\ minted' = FALSE
  /\ proof' = "none"
  /\ UNCHANGED <<connectOn, setupOn, owner>>

ConnectCreate ==
  /\ IF phase = "unset" /\ connectOn /\ version < 2
     THEN /\ phase' = "set"
          /\ version' = version + 1
          /\ last' = "created"
          /\ minted' = TRUE
     ELSE /\ phase' = phase
          /\ version' = version
          /\ last' = "refused"
          /\ minted' = FALSE
  /\ proof' = "connect"
  /\ UNCHANGED <<connectOn, setupOn, owner>>

SetupCreate ==
  /\ IF phase = "unset" /\ setupOn /\ version < 2
     THEN /\ phase' = "set"
          /\ version' = version + 1
          /\ last' = "created"
          /\ minted' = TRUE
     ELSE /\ phase' = phase
          /\ version' = version
          /\ last' = "refused"
          /\ minted' = FALSE
  /\ proof' = "setup"
  /\ UNCHANGED <<connectOn, setupOn, owner>>

RotateCurrent ==
  /\ IF phase = "set" /\ version < 2
     THEN /\ phase' = "set"
          /\ version' = version + 1
          /\ last' = "rotated"
          /\ minted' = TRUE
     ELSE /\ phase' = phase
          /\ version' = version
          /\ last' = "refused"
          /\ minted' = FALSE
  /\ proof' = "session_current"
  /\ UNCHANGED <<connectOn, setupOn, owner>>

RotateSessionOnly ==
  /\ phase' = phase
  /\ version' = version
  /\ last' = "refused"
  /\ minted' = FALSE
  /\ proof' = "session_only"
  /\ UNCHANGED <<connectOn, setupOn, owner>>

RecoverCode ==
  /\ IF phase = "set" /\ version < 2
     THEN /\ phase' = "set"
          /\ version' = version + 1
          /\ last' = "recovered"
          /\ minted' = TRUE
     ELSE /\ phase' = phase
          /\ version' = version
          /\ last' = "refused"
          /\ minted' = FALSE
  /\ proof' = "recovery"
  /\ UNCHANGED <<connectOn, setupOn, owner>>

RecoverHost ==
  /\ IF version < 2
     THEN /\ phase' = "set"
          /\ version' = version + 1
          /\ last' = IF phase = "unset" THEN "created" ELSE "recovered"
          /\ minted' = TRUE
     ELSE /\ phase' = phase
          /\ version' = version
          /\ last' = "refused"
          /\ minted' = FALSE
  /\ proof' = "host"
  /\ UNCHANGED <<connectOn, setupOn, owner>>

RecoverConnect ==
  /\ phase' = phase
  /\ version' = version
  /\ last' = "refused"
  /\ minted' = FALSE
  /\ proof' = "connect"
  /\ UNCHANGED <<connectOn, setupOn, owner>>

\* No secret, no stored passphrase, no setup token. Nothing is stored.
AnonymousRegister ==
  /\ owner = "absent"
  /\ ~connectOn
  /\ ~setupOn
  /\ phase' = phase
  /\ version' = version
  /\ last' = "refused"
  /\ minted' = FALSE
  /\ proof' = "none"
  /\ owner' = owner
  /\ connectOn' = connectOn
  /\ UNCHANGED <<setupOn>>

\* The setup token stores the first connect passphrase. It does not mint admin codes.
SetupRegister ==
  /\ owner = "absent"
  /\ ~connectOn
  /\ setupOn
  /\ phase' = phase
  /\ version' = version
  /\ last' = "registered"
  /\ minted' = FALSE
  /\ proof' = "setup"
  /\ owner' = "named"
  /\ connectOn' = TRUE
  /\ UNCHANGED <<setupOn>>

\* A passphrase that is already configured records the display name and is not replaced.
ConnectRegister ==
  /\ owner = "absent"
  /\ connectOn
  /\ phase' = phase
  /\ version' = version
  /\ last' = "registered"
  /\ minted' = FALSE
  /\ proof' = "connect"
  /\ owner' = "named"
  /\ UNCHANGED <<connectOn, setupOn>>

\* An owner session exists only after the admin password is set.
SessionRegister ==
  /\ owner = "absent"
  /\ phase = "set"
  /\ phase' = phase
  /\ version' = version
  /\ last' = "registered"
  /\ minted' = FALSE
  /\ proof' = "session"
  /\ owner' = "named"
  /\ connectOn' = TRUE
  /\ UNCHANGED <<setupOn>>

Idle == UNCHANGED vars

Next ==
  \/ AnonymousCreate
  \/ ConnectCreate
  \/ SetupCreate
  \/ RotateCurrent
  \/ RotateSessionOnly
  \/ RecoverCode
  \/ RecoverHost
  \/ RecoverConnect
  \/ AnonymousRegister
  \/ SetupRegister
  \/ ConnectRegister
  \/ SessionRegister
  \/ Idle

Spec == Init /\ [][Next]_vars

UnsetHoldsNoCodes == phase = "unset" => minted = FALSE /\ version = 0 /\ last \in {"start", "refused", "registered"}
CreatedNamesASecret == last = "created" => phase = "set" /\ minted = TRUE /\ proof \in {"connect", "setup", "host"}
ConnectCreateUsesFlag == (last = "created" /\ proof = "connect") => connectOn
SetupCreateUsesFlag == (last = "created" /\ proof = "setup") => setupOn
RotatedNamesSessionAndCurrent == last = "rotated" => phase = "set" /\ minted = TRUE /\ proof = "session_current" /\ version = 2
RecoveredNamesACodeOrHost == last = "recovered" => phase = "set" /\ minted = TRUE /\ proof \in {"recovery", "host"} /\ version = 2
RefusedMintsNothing == last = "refused" => minted = FALSE
NoAnonymousCreate == last = "created" => proof # "none"
SessionAloneDoesNotChange == proof = "session_only" => last = "refused" /\ minted = FALSE
ConnectDoesNotRecover == proof = "connect" => last \in {"created", "refused", "registered"}
VersionTracksSet == (phase = "unset" => version = 0) /\ (phase = "set" => version >= 1)
NoAnonymousRegister == last = "registered" => proof \in {"setup", "connect", "session"} /\ owner = "named" /\ minted = FALSE
RegisterStoresPassphraseOnlyWithSetup == (last = "registered" /\ proof = "setup") => connectOn
OwnerStaysNamed == owner = "named" => last \in {"registered", "refused", "created", "rotated", "recovered"} \/ phase = "set"

====
