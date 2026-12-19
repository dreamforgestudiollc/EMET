After any context summary or compaction, reload EMET before you answer. Call `emet_initialize` for every page and work from HANDOFF and STATE. Before a factual who, what, or whose question, call `emet_floor` with compact set to true. The compact floor is `FLOOR_REASSERTION` in `src/floor.js`. A chat summary is not the controlled record. EMET keeps that record under ISO 9001:2015 clause 7.5.3 and ISO 13485:2016 clause 4.2.5. The core floor is not a GEM.

Pass the `load_id` from `emet_initialize` to `emet_session_open`. Pass `load_id` to `emet_floor` when you have one. The compact result's `load_id` is the reload receipt for the next write. A floor receipt is not a startup page load. Session open still needs the `load_id` from `emet_initialize`.

When you learn a correction, supersede the old record in the same step. Pass `supersedes` on that `save_to_layer` call, with `metadata.subject` and `metadata.claim`. The warn check needs those two fields. A save with no `metadata.subject` is not checked. The old row is marked superseded and points at the new id. Nothing is deleted.

Paste this into a Grok bot rule or a Grok project instruction. Grok does not document a compaction hook here. This is an instruction. It is not a hook.
