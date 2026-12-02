/**
 * Session close gate. A receipt close and carry_forward name the same path.
 * Served on /statechart. The picture is docs/close-gate-statechart.md.
 * The model is verification/close-gate/CloseGate.tla.
 */

export const CLOSE_GATE_MERMAID = `stateDiagram-v2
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
  s4 --> s11: cite the earlier tip`;

export const CLOSE_GATE_STEPS = Object.freeze([
  'A receipt close completes when this session wrote the handoff and the board it cites. That path is unchanged.',
  'When another session already wrote a later tip, the receipt close says to cite that tip with carry_forward. Citing an older version is refused.',
  'When the tip was written before this session, no newer version exists, and this session wrote no working document, the receipt close says to cite that standing tip. carry_forward accepts the citation only when carried_forward_to contains the version citations and the sentence nothing further needs carrying, and nothing else. The field is the only authority for that sentence.',
  'A field with other words, including an except clause or a negation, is refused. A disposition that does not name the standing tip is refused. The session stays open.',
  'A session that wrote a working document is told to write its handoff and board, then use a receipt close. A document this session retired still counts. A retired records/ row does not. Citing the earlier tip is refused, because that tip does not record the document.',
  'A bot cites its own handoff. Citing HANDOFF.md or STATE.md is refused. The hub cites those main records.'
]);
