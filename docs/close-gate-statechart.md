# Session close gate

`emet_session_close` compares this session's receipts with the handoff and the board now in force. A receipt close completes when this session wrote those versions and the handoff was last. When another session already holds them, the receipt close stays open and names `carry_forward`.

`carry_forward` accepts two citations. A later version, written after this session opened, is the record a later session already advanced. That citation does not need a standing-tip sentence. The current tip is the other citation, and only when all of these hold: the cited version is the version in force, no newer version exists, this session wrote no working document, and `carried_forward_to` contains only those version citations and the sentence nothing further needs carrying. A comma, a semicolon, or and may separate those parts. The field is the only authority for that sentence. The close does not read it from the reason or the evidence. Any other text is refused. A document this session retired still counts as a fact that tip does not record. A retired records/ row does not. The episodic entry and the transcript are the session record. They are not a working document.

A citation of an older version, once a newer tip exists, is refused. A session that wrote a working document is refused on an earlier tip, because that tip does not record the document. The receipt close then says to write the handoff and the board and to use a receipt close. It does not say to cite the earlier tip.

A bot cites its own handoff. Citing `HANDOFF.md` or `STATE.md` is refused, on a standing tip and on a later tip. The hub cites those main records. That split is `EMET-DOC-084`.

The check that a citation must be later than the session stays for every other case. It is what stops a close from treating a stale handoff as if this session's documents had been carried. When the versions match and the only failure is the standing-tip sentence, the refusal names that sentence.

The same diagram is served at `/statechart`. The model is `verification/close-gate/CloseGate.tla`. TLC 2.19 found 336 distinct states. The depth is 3. No error. `StandingOnlyWhenNamed`, `StaleNeverCloses`, `UnrecordedNeverCloses`, `BotMainNeverCloses`, and `BotNeverClosesOnMain` hold. `SubkeySession.tla` does not model this gate and is unchanged at 4,074 states.

```mermaid
stateDiagram-v2
  state "Legend" as legend {
    lg0: Open
    lg1: Guided
    lg2: Closed
    lg3: Refused
  }
  class lg0 blue
  class lg1 yellow
  class lg2 teal
  class lg3 orange
  s0: Open
  s1: Closed by receipt
  s2: Told to cite the later record
  s3: Told to cite the standing tip
  s4: Told to write the handoff
  s5: Refused, bot cited the main handoff
  s6: Closed on a later record
  s7: Closed on the standing tip
  s9: Refused, disposition does not name the tip
  s10: Refused, the field is not only the citations and the sentence
  s11: Refused, facts not recorded
  [*] --> s0
  s0 --> s2: the close says cite the later record
  s0 --> s5: a bot cites the main handoff
  s0 --> s3: the close says cite the standing tip
  s0 --> s4: the close says write the handoff
  s0 --> s1: the receipt close matches
  s2 --> s5: a bot cites the main handoff
  s2 --> s6: cite the later record
  s3 --> s5: a bot cites the main handoff
  s3 --> s9: disposition does not name the tip
  s3 --> s10: the field has other words
  s3 --> s7: cite the standing tip
  s4 --> s5: a bot cites the main handoff
  s4 --> s11: cite the earlier tip
  class s0 blue
  class s1 teal
  class s2 yellow
  class s3 yellow
  class s4 yellow
  class s5 orange
  class s6 teal
  class s7 teal
  class s9 orange
  class s10 orange
  class s11 orange
```

The model leaves out document bytes, version numbers, and clock values. `Done` is hidden. Citing an older version is still refused, and those arrows are not drawn. The chart has no broken rule. The view is `verification/close-gate/view.mjs`.
