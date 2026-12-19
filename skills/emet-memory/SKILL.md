---
name: emet-memory
description: Use EMET as controlled, shared memory. Use at the start of a session, before answering anything that may depend on earlier work, and whenever a decision, fact or handoff should be kept for other agents or devices.
---

# EMET memory

EMET is an MCP memory server built for document control (ISO 9001 7.5.3 / ISO 13485 4.2.5): persistent, shared memory for AI agents and bot teams. It holds no certification and claims no conformity. Nothing is deleted; records are superseded, retired and retained. Every write is attributed to the client that made it. A GEM tool runs on the client: EMET verifies the record, not the computation. A GEM is seated only when its released flag is true.

## Start of session

1. Call `emet_status` once. On a new deployment, call it with `{"probe": true}` to prove the write path (it writes, reads back and removes a row from `_emet_verify` only).
2. If setup has not been completed, follow `emet_initialize`.
3. Read the standing rules with `emet_floor` and follow them.
4. Before writing, open a session with `emet_session_open`.

## After a summary

After any context summary or compaction, reload EMET before you answer. Call `emet_initialize` for every page and work from HANDOFF and STATE. Before a factual who, what, or whose question, call `emet_floor` with compact set to true. The compact floor is `FLOOR_REASSERTION` in `src/floor.js`. A chat summary is not the controlled record. The core floor is not a GEM.

## While working

- Recall before you answer: `recall` (keyword), `semantic_recall` (meaning, Atlas only), `query_layer`.
- Save a durable fact or decision with `save_to_layer`. When you learn a correction, supersede the old record in the same step: pass `supersedes` (the current id, or a list of ids) on that `save_to_layer` call, with `metadata.subject` and `metadata.claim`. The warn check needs those two fields. A save with no `metadata.subject` is not checked. The old row is marked superseded and points at the new id. It stays stored. Nothing is deleted. `revise_memory` is the same mark for one entry. A same-subject disagreement you do not name comes back as a warning with the candidate ids. That warning does not block. Never try to delete.
- Controlled documents: `read_doc`, `write_doc`, `patch_doc`, `validate_doc`. Use the templates the server offers. `read_doc_history` lists retained revisions. A list longer than one page carries `page.next_offset`, `page.has_more`, and `page.total_versions`. Call again with `offset` set to `next_offset` until `has_more` is false. `offset` together with `after_version` is refused (`EMET-DOC-091`). A revision longer than one page uses the same byte `offset` as `read_doc`. Do not act on a list or a revision you have only part of.
- Do not type another client's source tag. Attribution comes from the signed-in client.
- If this connection queued a pending tag it no longer wants, deny that tag with `emet_client_approve` and decision `deny`. That removes the pending row and keeps the denial. Do not approve your own tag. Do not approve or deny another client's pending tag.

## End of session

Close with `emet_session_close`, updating the board and the handoff as the server asks, so the next
agent or device starts where you stopped.