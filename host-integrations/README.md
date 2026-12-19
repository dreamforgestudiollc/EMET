# Host integrations

After any context summary or compaction, reload EMET before you answer. Call `emet_initialize` for every page and work from HANDOFF and STATE. Before a factual who, what, or whose question, call `emet_floor` with compact set to true. The compact floor is `FLOOR_REASSERTION` in `src/floor.js`. A chat summary is not the controlled record. EMET keeps that record under ISO 9001:2015 clause 7.5.3 and ISO 13485:2016 clause 4.2.5. The core floor is not a GEM.

Drop-in text for that rule.

EMET keeps the controlled record under ISO 9001:2015 clause 7.5.3 and ISO 13485:2016 clause 4.2.5. A chat summary is not that record. The core floor is not a GEM. The compact floor is `FLOOR_REASSERTION` in `src/floor.js`, read with the MCP tool `emet_floor` and `compact` set to true.

The same sentences are in [RELOAD.md](RELOAD.md). Paste that file, or the section that matches the host.

## What is verified

Checked against the Claude Code hooks reference at `https://code.claude.com/docs/en/hooks` on 2026-12-12.

| Event | Matcher | What the reference says | Used here |
|---|---|---|---|
| `PreCompact` | `manual`, `auto` | Runs before compaction. Stdout is instructions for the compaction summary. Exit 0 does not block compaction. | Yes. The command prints the reload rule into the summary. |
| `SessionStart` | `compact` | Runs after compaction. Plain-text stdout is context the model can see. This matcher does not fire at launch. | Yes. The command prints the reload rule as context. |
| `PostCompact` | `manual`, `auto` | Runs after compaction. No decision control. The reference does not list this event among those whose stdout is added to the model's context. | Not used. Using it as a reload injection would claim behavior the reference does not describe. |

The snippet is [claude-code/settings.hooks.json](claude-code/settings.hooks.json). Merge the `hooks` object into `.claude/settings.json`. Both entries are `type: "command"`. They print text. They do not call `emet_initialize` or `emet_floor`. The model has to make those calls. At launch, `SessionStart` runs before MCP servers are available to hooks. This snippet does not use an `mcp_tool` hook, and its `SessionStart` matcher is `compact` only.

No other hook event is claimed.

## What is an instruction

These are paste-in text. None of them is a hook.

| File | Where it goes |
|---|---|
| [claude.md](claude.md) | A section of `CLAUDE.md` |
| [agents.md](agents.md) | A section of `AGENTS.md` |
| [cursor/emet-reload.mdc](cursor/emet-reload.mdc) | `.cursor/rules/emet-reload.mdc` |
| [grok-bot-rule.md](grok-bot-rule.md) | A Grok bot rule, or a Grok project instruction |
| [RELOAD.md](RELOAD.md) | A chat or project instruction field (Grok Projects, Claude Projects, ChatGPT) |

Cursor, Grok, and the chat instruction fields have no compaction hook in this directory. Do not add one.

## Corrections

When you learn a correction, supersede the old record in the same step. Pass `supersedes` on that `save_to_layer` call, with `metadata.subject` and `metadata.claim`. The warn check needs those two fields. A save with no `metadata.subject` is not checked. The old row is marked superseded and points at the new id. It stays stored. Nothing is deleted. `EMET_SUPERSEDE_CHECK` defaults to warn. A same-subject disagreement the save does not name is returned with the candidate ids and does not block. `off`, `0`, `false`, and a blank value are quiet. Any other value falls back to warn. See [docs/supersede-status-statechart.md](../docs/supersede-status-statechart.md).

## The server check

`EMET_LOAD_ID_CHECK` is off unless the value is `warn` or `enforce`. Warn reports a missing, unknown, or stale `load_id` and does not block. Enforce refuses that write (`EMET-SESS-015`) and nothing is written. Unset stays off. The compact floor re-read still issues or refreshes a `load_id` when the flag is off. See [docs/load-id-check-statechart.md](../docs/load-id-check-statechart.md).
