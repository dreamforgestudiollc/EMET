# EMET 0.5.0

EMET is an MCP server for document control (ISO 9001:2015 clause 7.5.3 / ISO 13485:2016 clause 4.2.5): persistent shared memory for AI agents, bot teams, and chats. Version 0.5.0. EMET holds no certification and claims no conformity. The stored document shapes are not frozen. Pin a version if you depend on them. Stored rows are not rewritten. No new setting is required. This revision is not published from this file. See [CHANGELOG.md](CHANGELOG.md).

## What 0.5.0 changes

0.5.0 lets a save mark the rows it replaces, lets a client read a redacted error summary, and lets a client withdraw its own pending tag.

- **Same-step supersede.** `save_to_layer` accepts `supersedes`. The old row points at the new id and stays stored. Nothing is deleted. `EMET_SUPERSEDE_CHECK` defaults to warn and needs `metadata.subject` and `metadata.claim`. The `parents_marked` receipt includes the first 80 characters of each marked parent row.
- **Startup load id.** `EMET_LOAD_ID_CHECK` is off unless it is `warn` or `enforce`. Enforce refuses a missing, unknown, or stale `load_id` (`EMET-SESS-015`) and writes nothing. A compact `emet_floor` refreshes a complete load or issues a `floor-` receipt. Paste-in host text is in `host-integrations/`.
- **Error summary.** `emet_error_report` with `view` `summary` returns a redacted summary to a registered client. `view` `own` returns that client's own entries. The owner report is unchanged when `view` is omitted.
- **Withdraw a pending tag.** The connection that queued an unapproved pending tag may deny it. That clears the pending row and keeps the denial. It does not approve the tag.
- **History lists.** `read_doc_history` pages a long retained list. `page.next_offset` is the next revision index. Rows that share a version stay together.
- **Approved condense.** A granted approval also passes the 24 hour peak floor (`EMET-DOC-026`), not only the session floor (`EMET-DOC-025`).
- **Stdio.** An unhandled rejection stays in the process, throttled as `EMET-INT-002`. `EMET_CRASH_LOG` is opt-in and the stack is redacted.

The charter names ISO 9001:2015 clause 7.5.3 and ISO 13485:2016 clause 4.2.5. Stored memory rows are not rewritten. No new required setting.

Report a problem with `emet_error_report`. The default address is `dreamforgestudio@mail.grokbot.com`.
