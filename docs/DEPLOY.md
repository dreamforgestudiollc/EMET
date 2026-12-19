# Deploying EMET as a remote MCP server

This deploys `src/http-remote.js` as an OAuth-protected HTTPS endpoint, so hosts that cannot
run a local process — phones, tablets, web clients, third-party agents — reach the same
memory store as your desktop.

The memory logic is identical to the local server. Only the transport differs.

## Prerequisites

Finish **Stage 1** of [SETUP.md](SETUP.md) first. You need a `mongodb+srv://` URI with a
scoped user, and Atlas Network Access set to `0.0.0.0/0` — a hosted platform's egress IP is
dynamic, so it cannot be allowlisted. Security rests on the scoped user plus the OAuth
passphrase; both are required.

## Upgrading to 0.5.0

0.5.0 adds same-step supersede, an opt-in startup load id check, a redacted error summary, and a client withdraw of its own pending tag. No stored-data migration. No new required setting. `save_to_layer` accepts `supersedes`. `EMET_SUPERSEDE_CHECK` defaults to warn. `EMET_LOAD_ID_CHECK` stays off unless it is `warn` or `enforce`. `emet_error_report` accepts `view` `summary` or `own`. A connection may deny the unapproved pending tag it queued. An approved condense also passes the 24 hour peak floor (`EMET-DOC-026`). Charter text names ISO 9001:2015 clause 7.5.3 and ISO 13485:2016 clause 4.2.5.

ISO 9001:2015 clause 7.5.3 / ISO 13485:2016 clause 4.2.5 document-control wording names the edition years. Stored memory rows are not rewritten.

## Upgrading to 0.4.0

0.4.0 is a security and operations release. No stored-data migration. No new required setting. The first admin password at `/owner/admin-password` now needs the connect passphrase, an owner Authorize token, an owner session, or the one-time `EMET_ADMIN_SETUP_TOKEN`. A bot can sign in with `Authorization: Bearer` and its full `emk_` key plus `X-EMET-Source`. The tags `owner` and `emet-console` are reserved for sub-keys. `GET /ready` checks MongoDB. Point a host healthcheck at `/ready` only after this version is live. `EMET_READY_REQUIRES_DB`, `EMET_READY_TIMEOUT_MS`, and `EMET_SHUTDOWN_GRACE_MS` are optional.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.9

0.3.9 is a docs and release-checklist revision. First-timer pages and the public site now describe the current behavior. `docs/RELEASING.md` and `tests/release-content-audit.test.js` are the content-audit checklist and its automated check. Stored memory rows are not rewritten. No new setting is required.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.8

0.3.8 adds an admin password for the chooser, grants, break-glass, and settings. The connect passphrase stays on the connect page. Set the admin password at `/owner/admin-password` with an owner session, the connect passphrase, or an owner Authorize token. Without one of those, create returns 401 and writes nothing. If the password is already set, the server returns 409 and writes nothing. An unset `EMET_OAUTH_PASSPHRASE` does not create the password and does not mint recovery codes. `EMET_ADMIN_PEPPER` is mixed into the hash when it is set and it is not the connect passphrase. `EMET_ADMIN_RECOVERY` is a one-time host token for `/owner/admin-password/recover`. `EMET_CONSOLE_ORIGINS` lists the browser origins allowed to call the console. A bot, a member, or a guest signs in with an issued key and source tag; a refused key sign-in is `EMET-AUTH-046`. `EMET-AUTH-045` stays the refusal for the previous bound-door spelling. `read_doc` reports body integrity. `restore_doc` refuses the revision already in force (`EMET-DOC-089`). An owner-approved shorter revision needs `condense_approved` and a reason, or a writer approval that names that document (`EMET-DOC-025`, `EMET-DOC-090`). Stored memory rows are not rewritten.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.7

0.3.7 adds per-tag handoffs, off unless the owner sets `EMET_TAG_HANDOFFS` to `warn` or `enforce`, and sub-key session renewal. Stored rows are not rewritten. No new setting is required. A bot on the shared owner login needs its own sub-key before that flag leaves off. With the flag at `warn` or `enforce`, a declared session tag that is not the credential is refused (`EMET-DOC-088`). A call that declares no tag is kept. With the flag off that check does not run. `EMET_SUBKEY_RENEWAL_MINUTES`, `EMET_SUBKEY_HANDLE_GRACE_MINUTES`, and `EMET_SUBKEY_SWEEP_MINUTES` default to 60, 60, and 15. The handle length stays 12 hours. Listings gain `emet_subkey_set_kind`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.6

0.3.6 is a docs and wording release. Stored data shapes are unchanged. No new setting. Deploy over 0.3.5 as is. The public roadmap's Upcoming work section is not built unless it says so.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.5

0.3.5 brings the public docs current. Stored data shapes are unchanged. The bound door's tag is `bound-host`. Writes from a stored legacy token or sub-key are stamped `bound-host`. The alias covers stored data only. The previous spelling is refused for a new consent, a new sub-key request, a new writer request, a new member or guest code, a new setup source, a chooser decision, and a break-glass reissue.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.4

0.3.3 and 0.3.4 leave stored data shapes as they were in 0.3.2. Deploy over 0.3.2 or 0.3.3 as is. From 0.3.4, `EMET-MEM-018` is checked on the append that opens a transcript, and on an append that would become the lowest stored index. Send the measured machine line on that first append, or the words `no local shell MCP`. A refused exchange 1 does not let a higher index start the transcript. With no machine table in the install notes, the check stays not enforced.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.2

0.3.2 adds door grants, the owner chooser, household rotation, and writer approval. Records already stored stay. After the deploy, reconnect each host so it loads the staged-write tools. The owner approves a new writer on `/owner/chooser`. An AI does not grant a writer. When `EMET_SUBKEYS=1`, a bot that shares the owner login uses its own key, `emet_session_open` returns `session_handle` once, and every later write in that session passes `session_handle`. A missing or different handle is refused, and nothing is written.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.0

Error-log rotation deletes from `error_log` (10,000 entries or 90 days; daily summaries are
kept in `error_log_summary`). An existing custom role needs `REMOVE` on that collection only.
Save the role, then append the privilege. The full note
is [SETUP.md](SETUP.md#upgrading-to-030).

```
atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json > role-before.json
atlas customDbRoles update emetRecordKeeper --privilege REMOVE@<db>.error_log --append --projectId <id>
atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json
```

`<db>` is `MONGODB_DB`. `<id>` is the project id from `atlas projects list`. In the JSON after
the change, a `REMOVE` resource has `"collection": "error_log"`. No `REMOVE` resource has an
empty collection, and this upgrade adds no other collection.

### Clear a stray DROP_COLLECTION

`DROP_COLLECTION` must not appear anywhere in that output.
An older stray `DROP_COLLECTION` on `_emet_verify` is not cleared by that append command. That append command cannot remove a privilege. Dry run first, then apply. The dry run calls the read-only `atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json`. It needs Atlas auth and changes nothing. `--prefix <prefix>` is `EMET_COLLECTION_PREFIX` (default `emet_`). `--prefix` overrides `EMET_COLLECTION_PREFIX`. The effective prefix is `--prefix`, or else the env. Re-applying replaces prefixed privilege names if the effective prefix doesn't match the install.

```
node scripts/atlas-role.mjs --project <id> --db <db> --user <dbUsername> --prefix <prefix>
node scripts/atlas-role.mjs --project <id> --db <db> --user <dbUsername> --prefix <prefix> --apply
```

Or in the Atlas UI: Database Access → Custom Roles → edit the role and clear `DROP_COLLECTION`.
Atlas UI for the new privilege: Database Access → Custom Roles → edit the role → collection
`error_log`, action `REMOVE`. Leave `REMOVE` off every other collection and off the database-wide row.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | yes | Atlas connection string, scoped user. |
| `MONGODB_DB` | yes | Database name. Must match your other hosts, or they will not see each other's writes. |
| `PUBLIC_URL` | yes | The public **https** base URL. This is the OAuth issuer and must match the deployed URL exactly. |
| `EMET_OAUTH_PASSPHRASE` | yes | Typed once per device to authorize it. Make it strong — it is the only thing between the internet and your memory. |
| `EMET_SOURCE_TAG` | optional | Default tag for a write that passes no `source`. Leave it unset on a server several hosts share (see below); set it only when one host uses this deployment. |
| `EMET_SUBKEYS` | when more than one bot shares the owner login | `1` turns on delegated client sub-keys. On this kind of host, set it in the platform's variables. Setup refuses to write a pepper into the container `.env`. Restart or redeploy so the tools and `/owner/chooser` appear together. See [SUBKEYS.md](SUBKEYS.md). |
| `EMET_SUBKEY_PEPPER` | with that flag | Server secret, at least 32 bytes, generated by the owner on a hosted deploy (`openssl rand -hex 32`). Not stored in the database. |
| `EMET_SUBKEY_PEPPER_VERSION` | with that flag | `1` until the pepper is rotated. Set it with the other two, then redeploy. |
| `EMET_TIMEZONE` | optional | IANA time zone that session ids are dated in, e.g. `America/Chicago`. Default `America/New_York`. An unknown name falls back to the default and `emet_session_open` says so. |
| `EMET_CLOSE_GRACE_MINUTES` | optional | Minutes after a complete close in which a session still takes its one closing exchange (the reply sent after the close). Default `5`; `0` turns the window off; at most `60` (a larger value is capped at 60). A negative or non-numeric value is not used: the server logs a warning and uses `5`. |
| `EMET_GAP_BASELINE` | optional | ISO date (or Unix seconds) from which the record is held to the current rules. The startup line then reports gaps since that date beside the lifetime figure. |
| `EMET_SOURCE_TAGS` | optional | Comma-separated registered tags. Unset accepts any tag and turns the bot guards off. |
| `EMET_SIGNING_KEY` | optional | HMAC key for signed digests. Unset saves entries unsigned. |
| `EMET_INVITES` | optional | `1` turns guest codes on. Unset leaves that door shut. |
| `EMET_MEMBER_ACCESS` | optional | `1` turns member codes on. Unset leaves that door shut. |
| `EMET_STRICT_LOGIN_TAG` | optional | `1` makes a login's bound tag final. Off unless set to `1`. |
| `EMET_CIMD` | optional | Client ID Metadata Documents stay on unless this is `0`. |
| `EMET_CLAIMED_TAG_KILL_DATE` | optional | `YYYY-MM-DD` in UTC. Unset, or a value that is not that shape, uses `2026-12-15`. On that day and after, an HTTP write whose source is only a caller claim and whose door has no grant is refused (`EMET-AUTH-040`). Before that day the write is kept and the receipt warns. |
| `EMET_DEEP_LINK_TTL_MINUTES` | optional | Lifetime of a refusal link, in minutes. Default 15. A whole number from 1 to 60 replaces it. Any other value leaves 15. Opening the link grants nothing. |
| `EMET_RESTORE_TAGS` | optional | Comma-separated tags allowed to `restore_doc`. Unset uses `EMET_SOURCE_TAG`. If both are unset, no tag can restore. |
| `EMET_COS_TAG` | optional | Chief-of-staff tag that may review new clients. Unset: the owner reviews them. |
| `EMET_ACTIVE_GEMS` | optional | Comma-separated GEM ids to turn on. Unset leaves a bundled GEM off unless its manifest says `defaultOn`. |
| `EMET_SUBKEY_PEPPER_PREV` | optional | Previous pepper, still accepted during rotation. |
| `EMET_SUBKEY_PEPPER_PREV_VERSION` | optional | Version number of that previous pepper. |
| `EMET_SUBKEY_TTL_DAYS` | optional | Key lifetime in days. Default 30, at most 90. |
| `EMET_SUBKEY_GRACE_MINUTES` | optional | How long a replaced key stays valid. Default 10. `0` revokes it at once. |
| `EMET_SUBKEY_FAIL_MAX` | optional | Failed presentations before lockout. Default 5. |
| `EMET_SUBKEY_FAIL_WINDOW_MS` | optional | How long a failed presentation counts, in milliseconds. Default 900000. A value below 1000 is ignored. |
| `EMET_AUDIT_LOG` | optional | Path for the audit log. Unset leaves it off. |
| `EMET_REPORT_EMAIL` | optional | Address for the error-report draft. Unset uses `dreamforgestudio@mail.grokbot.com`. An empty string returns the report and no email. |
| `EMET_HANDOFF_DOC` | optional | Handoff document id. Default `HANDOFF.md`. |
| `EMET_STATE_DOC` | optional | Board document id. Default `STATE.md`. |
| `EMET_SUBKEY_RENEWAL_MINUTES` | optional | Last stretch of a 12-hour sub-key handle, in minutes, during which an open with the key and the current handle renews. Default 60. |
| `EMET_SUBKEY_HANDLE_GRACE_MINUTES` | optional | Minutes after handle expiry during which the key and the current handle still renew. Default 60. After that, the sweep may mark the session `auto_closed`. The row and the transcript stay. |
| `EMET_SUBKEY_SWEEP_MINUTES` | optional | How often the server looks for stranded sub-key sessions. Default 15. |
| `EMET_CONTINUITY_CURRENCY` | optional | `1` adds a warn-only continuity reading on initialize and session open. Unset is off. A lag does not block, and the server does not rewrite HANDOFF or STATE. |
| `EMET_SOURCE_SAVE_CUTOFF` | optional | `YYYY-MM-DD` in America/New_York. Unset uses `2026-12-15`. On that day and after, an unregistered source save is refused (`EMET-MEM-035`). |
| `EMET_ADMIN_PEPPER` | optional | Pepper for the admin password hash. A value equal to the connect passphrase is ignored. |
| `EMET_ADMIN_RECOVERY` | optional | One-time host recovery token for the admin password. A value equal to the connect passphrase is ignored. |
| `EMET_HOST_TIME_SKEW_MIN` | optional | Minutes a host-written clock may differ from the server before a warning. Default 90. The write is not refused. |
| `EMET_RELOAD_FRESH_MINUTES` | optional | Minutes after initialize during which a reload counts as fresh. Default 15. Used when continuity currency is on. A lag warns and does not block. |
| `EMET_RELOAD_GAP_HOURS` | optional | Hours without a transcript append before a reload warning. Default 6. |
| `EMET_LOAD_ID_CHECK` | optional | Off unless the value is `warn` or `enforce`, after trim and lower case. `true`, `1`, `report`, and `enforced` stay off. `CASCADE_LOAD_ID_CHECK` is the fallback when the EMET name is unset. Warn reports a missing, unknown, or stale `load_id` on a reload tool and does not block. Enforce refuses that call before the write (`EMET-SESS-015`) and nothing is written. A fresh complete initialize, or a compact floor receipt inside `EMET_RELOAD_FRESH_MINUTES`, is valid. A read that cannot finish is `unreadable` and does not refuse. `emet_initialize` is not refused. `emet_floor` with `compact` true refreshes a complete `load_id` or issues a `floor-` receipt. That receipt is not a startup page load. HANDOFF and STATE are not rewritten. |
| `EMET_SUPERSEDE_CHECK` | optional | Defaults to warn when unset. The check needs `metadata.subject` and `metadata.claim`. A save with no `metadata.subject` is not checked. A `save_to_layer` that passes `supersedes` marks those current rows in the same call. They point at the new id and stay stored. Nothing is deleted. Warn names other current rows on the same subject that disagree and does not block. `off`, `0`, `false`, and a blank value are quiet. `enforce`, `true`, `1`, and any other value fall back to warn. stderr names each unrecognized value once per process. `emet_status` and startup include that value on every call. `CASCADE_SUPERSEDE_CHECK` is the fallback when the EMET name is unset. |
| `EMET_CONTINUITY_CURRENCY_BLOCK` | optional | Reserved. It is not applied. The reading stays warn-only. |
| `EMET_TAG_HANDOFFS` | optional | Off unless the value is `warn` or `enforce`. Off is the default. A bot on the shared owner login needs its own sub-key before the flag leaves off. With the flag at `warn` or `enforce`, a declared session tag that is not the credential is refused (`EMET-DOC-088`). A call that declares no tag is kept. With the flag off that check does not run. |
| `EMET_HUB_TAG` | optional | The only tag that writes `HANDOFF.md` when per-tag handoffs are on. Unset while the flag is `warn` or `enforce` refuses every write (`EMET-CFG-015`). |
| `EMET_HANDOFF_AGING_DAYS` | optional | Days before a handoff line in the computed view is aging. Default 7. |
| `EMET_STALE_OPEN_HOURS` | optional | Hours before an open session with material work is marked stale-open. Default 24. |
| `EMET_INSTALL_DOC` | optional | Install-notes document id. Default `bootstrap/INSTALL.md`. |
| `EMET_CHARACTER_DOC` | optional | Character document. Unset tries `bootstrap/CHARACTER.md`, then `bootstrap/SOUL.md`, then `bootstrap/PERSONALITY.md`. |
| `EMET_RECORD_DOCS` | optional | Extra record document ids, comma-separated. |
| `EMET_TEMPLATE_MAP` | optional | Extra `id=template` pairs for `validate_doc`. An entry that would change a built-in mapping is ignored. |
| `EMET_READ_DOC_PAGE` | optional | `read_doc` page limit in bytes as the host receives it. Default 18000. |
| `EMET_SHUTDOWN_GRACE_MS` | optional | Milliseconds the HTTP server waits for in-flight requests after SIGTERM or SIGINT. A finite number is clamped to 1000 through 10000. Anything else stays 8000. Read once before the Mongo connect. The ceiling keeps grace plus the 4 second backstop under the 15 second service drain. Read from `process.env` only. |
| `EMET_READY_TIMEOUT_MS` | optional | Milliseconds `GET /ready` waits for a Mongo ping. A finite number is clamped to 500 through 8000. Anything else stays 3000. Read per check. Read from `process.env` only. |
| `EMET_READY_REQUIRES_DB` | emergency | `0` makes `GET /ready` return 200 with `db` skipped and skip the ping, so an emergency deploy can go live while the database is down. Any other value, including unset, requires the ping. Read per request. Read from `process.env` only. |
| `EMET_ADMIN_SETUP_TOKEN` | optional | One-time token that confirms the first admin password save at `/owner/admin-password`. The connect passphrase, an owner Authorize token, or an owner session is the same confirmation. With none of them, that first save is refused. It is not permission. Remove it after use and restart. |
| `PORT` | auto | Injected by the platform. |
| `TRUST_PROXY` | not read | The server trusts exactly one proxy hop (Railway's edge). TRUST_PROXY is not read. The `/mcp` body limit is 256kb. |

## Checklist before 0.2.3

Read this before you deploy the release that follows 0.2.2. It does not change a version number. It is the list of settings and client habits that will start failing if you leave them as they were.

- **`EMET_SOURCE_TAGS` must list every real host tag**, as an exact member. Tags named in this repository's example env, docs, and live-tag checks are: `cli`, `mobile`, `desktop-cowork`, `cowork-cloud`, `hub-bot` (the hub; do not also list it in `EMET_RECORD_DOCS`), `reviewer-bot`, `tester-bot`, `memory-bot`, `intake-bot`, and `research-bot`. Your install may use a shorter list. A tag that is not an exact member is refused, and the refusal does not print the list.
- When a new bot joins the roster, append its tag to the end of `EMET_SOURCE_TAGS` and keep every existing tag in order, before its first write. The standing rule, including `EMET_RECORD_DOCS` and the `/health` and `emet_status` check after the redeploy, is [BOTS.md](BOTS.md) §4.
- **`EMET_STRICT_LOGIN_TAG=1`** (off by default) makes a login's bound tag final: a write that declares a different `source` is refused, and so are `emet_setup_complete` and `emet_initialize` with a mismatched tag. Leave it off while bots share one login, because with it on every bot except the login's own would be refused. Turn it on only once each bot has its own login, for example a Member Access code bound to its tag.
- **A scheduled job that still sends a `cloud-scheduled-` prefix must switch to an exact registered tag.** A prefix is not a tag. Only an exact tag in `EMET_SOURCE_TAGS` is accepted.
- **An HTTP client whose stored token has no source tag must sign in again.** Refresh of that token is refused. The new consent binds a registered tag. An empty registry has no members.
- **Caps already in force.** A client that used to send more is refused, and nothing is written:
  - 20 new drops per New York day, in one bucket: the whole local process on stdio, one shared visitor bucket for HTTP with no signed-in client, the source tag bound at approval when there is one, or that OAuth client otherwise. A source the caller types does not move the bucket.
  - HTTP request body: 256 KB.
  - A transcript field: 32,000 characters. The whole transcript request: 256,000 characters.
  - Tool calls: 300 per minute for that person and client, and a per-tool cap (120 for `recall` and `semantic_recall`, 100 for `query_layer`, 30 for `emet_status`, 60 for `save_to_layer`, 60 for every other tool).
  - Client-metadata fetches: 60 per host per minute, 120 in total, 64 KB, 5 second timeout. The connection uses the public address already checked. A redirect is refused.
  - A document edit may not leave it under half the size this session first saw, and not under half of its largest size in the last 24 hours. The owner door, or a writer approval the owner has already granted, may pass `condense_approved` true and a reason. A bot or a sub-key without that approval is still refused. The prior revision stays in `documents_history`.
  - Recall ranks in the store before it keeps a window of at least 200 rows, or 20 times the page.
  - The window for one closing exchange after a complete close is at most 60 minutes.

## Before you touch anything

**Set the environment variables BEFORE the first deploy, not after.** A server that boots once
with the wrong configuration creates collections, mints OAuth tokens, and generally leaves
residue you then have to reason about. Variables first, deploy second.

**Write down the current deployment id** if you are replacing a running service:
`railway status` prints it. Rolling back is Dashboard → Deployments → that entry → Redeploy.

**⚠ `railway variables` prints values in plaintext**, including your connection string and your
passphrase. Use `railway variables --kv` and read only the key names unless you specifically
need a value. Do not paste that output into a chat, an issue, or a screenshot. Redacting it
afterwards does not work reliably - table output wraps long values across lines, and a
credential split over two rows defeats the pattern you were counting on.

## Railway

```
npm i -g @railway/cli
railway login
railway init                     # from the repo root
railway up
railway variables --set MONGODB_URI=... --set MONGODB_DB=emet \
  --set EMET_OAUTH_PASSPHRASE=... --set EMET_SOURCE_TAGS=mobile,desktop,cli
railway domain                   # get the public URL
railway variables --set PUBLIC_URL=https://<public-host>
railway up                       # redeploy so PUBLIC_URL matches the live URL
```

One service serves every host, so register the hosts' tags with `EMET_SOURCE_TAGS` and leave
`EMET_SOURCE_TAG` unset: a default tag makes every host look the same (see `.env.example`).
Over HTTP, document, transcript, and memory writes use the tag bound when that host was
approved. A local stdio host still passes an exact registered tag as `source`.

**Tokens issued before source tags were bound.** An access token whose row has no `source_tag`
can still write when the caller names a tag that is an exact member of `EMET_SOURCE_TAGS`.
That is no wider than the registry: an empty registry has no members, and a tag that is only
a prefix match does not count. Refreshing such a token is refused with `invalid_grant` and a
message to sign in again, so the new consent binds a registered tag. The empty tag is not
copied onto the replacement. Those logins age out on their own as each access token expires
and the refresh is refused. After this deploy, a host whose writes are refused for a missing
source tag signs in once. A member code can carry a registered tag: the owner sets `source`
when creating the code, and redeem binds that tag.

**The monorail runs in enforce only** (2026-10-03). There is no mode setting: every gate refuses a
skipped step before anything is written, and the reply says how to pass. `EMET_SESSION_GRAPH` is
no longer read; remove it from the service's variables in the Railway dashboard. If the session
store cannot be read, a governed write that names a session is refused and nothing is written.
Transcript writes and `emet_session_open` fail the same way
([GUARDRAILS-AND-MONORAILS.md](GUARDRAILS-AND-MONORAILS.md)). The record of which startup
pages each host fetched is kept in the server's memory for 60 minutes after its last page, so
after every deploy or restart, or a longer pause, an open with an older `load_id` is refused once
and told to call `emet_initialize {}` again.

There is no setting to turn the monorail's refusals off. In an emergency, redeploy private main
as it stood before this release (commit-9bf9096) and check EMET_SESSION_GRAPH first: unset or report flags
skipped steps without blocking them (a closed session still takes no new exchanges, and a
session-store outage still blocks transcript writes and `emet_session_open`); enforce keeps
refusing; off stops consulting the graph, including the closed-session lock, so a closed session
takes new exchanges again, a session-store outage blocks nothing, and closes are not recorded. That also rolls back every other change in this release, including
byte-paged read_doc.

When a close returns `complete`, the server records the session as closed before it sends the
close's reply, **when that write succeeds**. A failed write is retried once; if it still fails, the
reply says `closed_recorded: false` with a warning (the session is not locked yet; calling the close
again records it).

**Per-bot close records.** To run a bot in its own session, add `bots/<source tag>/HANDOFF.md` (legacy-compat: the bot-tag switch, not the handoff to write) to
`EMET_RECORD_DOCS` (comma list), e.g. `bots/intake-bot/HANDOFF.md`. That one id makes the tag a
bot tag: its sessions close against `HANDOFF/<tag>.md` (legacy-compat: `bots/<tag>/HANDOFF.md` only while that is the only copy in the store) with seven receipts and no board, only its
own revisions count, and `write_doc`, `patch_doc`, `retire_doc`, `rename_doc` and
`accept_nonconformance` refuse it the main handoff and board.
`retire_doc` and `rename_doc` are refused to a bot tag for every document, not only the main
records (retiring and renaming are the owner's and the hub's), and `emet_setup_complete` is refused
to a bot tag.
Do not map a bot's handoff to `templates/HANDOFF.md`: that template asks for a board a bot does
not keep, so every bot close would be marked nonconforming. The handoff is `HANDOFF/<tag>.md`,
filled from `templates/TAGHANDOFF.md`. Map it with `HANDOFF/<tag>.md=templates/TAGHANDOFF.md`
in `EMET_TEMPLATE_MAP` (it marks conformance and never rejects a write). legacy-compat: `bots/<tag>/HANDOFF.md`
is accepted only while that document is in the store and `HANDOFF/<tag>.md` is not. Setting `EMET_RECORD_DOCS` replaces its value: keep every entry already
there and append. Nothing else is set, and no data changes shape. To undo it for one bot, remove
its id from `EMET_RECORD_DOCS`: that tag goes back to the host rules (it cannot close without the
main records) and the write refusal lifts. The id must match exactly (no leading `./`, the tag's
exact case); a typo silently leaves the tag on the host rules and lifts the write refusal. Register
the tag in `EMET_SOURCE_TAGS` as well, or its transcript appends are refused. Never list the hub's
own tag (e.g. `hub-bot`): a listed tag can no longer write the main records.
The full procedure — tag naming, the roster (`templates/ROSTER.md`), the session loop and
corrections — is [BOTS.md](BOTS.md).

**Write guards on records (both always on).** `write_doc`, `patch_doc`,
`retire_doc`, `rename_doc` and `accept_nonconformance` apply two more refusals, and nothing is written
when either fires:
- *Registered hosts only on the main records.* When `EMET_SOURCE_TAGS` is set, a write to the main
  handoff or board (`EMET_HANDOFF_DOC`, `EMET_STATE_DOC`) is refused unless its `source` is one of the
  listed tags. A write with no `source` is refused too, and so is a misspelled or unlisted tag
  (scheduled runs such as `cloud-scheduled-*` included). Before turning this on, make sure every tag
  that writes the main records - the hub's own tag in particular - is in `EMET_SOURCE_TAGS`. With
  `EMET_SOURCE_TAGS` unset nothing changes.
- *A bot writes only its own folder; registered tags only under `bots/`.* A bot tag (one whose
  `bots/<tag>/HANDOFF.md` is in `EMET_RECORD_DOCS`; legacy-compat: that listing is the switch, not the handoff) is refused any write under `bots/` outside
  `bots/<tag>/`: other bots' records and `bots/ROSTER.md` belong to the hub. With `EMET_SOURCE_TAGS`
  set, a write under `bots/` by anything other than a listed bot also needs a registered tag: an
  unregistered or misspelled tag, a write with no `source` (it falls back to `EMET_SOURCE_TAG`), and
  `cloud-scheduled-*` runs are refused. Registered host tags still write anywhere under `bots/`.

**Known gap (F-2, later).** A tag that is registered but not listed as a bot is a host for both
guards, so it can still write the main records and any bot's folder. To fence a bot, set both
variables in one change. **With `EMET_SOURCE_TAGS` unset, both guards are opt-in and off:** any
caller can write the main records and every bot folder, so set the registry on any shared install.

**Legacy `CASCADE_` names.** A setting read through `setting()` also accepts the legacy `CASCADE_` name. The `EMET_` name wins when both are set. The complete list is:
`EMET_ACTIVE_GEMS`, `EMET_AUDIT_LOG`, `EMET_CHARACTER_DOC`, `EMET_CIMD`, `EMET_CLAIMED_TAG_KILL_DATE`, `EMET_CLOSE_GRACE_MINUTES`, `EMET_CONTINUITY_CURRENCY`, `EMET_CONTINUITY_CURRENCY_BLOCK`, `EMET_COS_TAG`, `EMET_DEEP_LINK_TTL_MINUTES`, `EMET_GAP_BASELINE`, `EMET_HANDOFF_AGING_DAYS`, `EMET_HANDOFF_DOC`, `EMET_HUB_TAG`, `EMET_INSTALL_DOC`, `EMET_INVITES`, `EMET_LOAD_ID_CHECK`, `EMET_MEMBER_ACCESS`, `EMET_OAUTH_PASSPHRASE`, `EMET_READ_DOC_PAGE`, `EMET_RECORD_DOCS`, `EMET_RESTORE_TAGS`, `EMET_SIGNING_KEY`, `EMET_SOURCE_TAG`, `EMET_SOURCE_TAGS`, `EMET_STALE_OPEN_HOURS`, `EMET_STATE_DOC`, `EMET_STRICT_LOGIN_TAG`, `EMET_SUBKEY_FAIL_MAX`, `EMET_SUBKEY_FAIL_WINDOW_MS`, `EMET_SUBKEY_GRACE_MINUTES`, `EMET_SUBKEY_HANDLE_GRACE_MINUTES`, `EMET_SUBKEY_PEPPER`, `EMET_SUBKEY_PEPPER_PREV`, `EMET_SUBKEY_PEPPER_PREV_VERSION`, `EMET_SUBKEY_PEPPER_VERSION`, `EMET_SUBKEY_RENEWAL_MINUTES`, `EMET_SUBKEY_SWEEP_MINUTES`, `EMET_SUBKEY_TTL_DAYS`, `EMET_SUBKEYS`, `EMET_SUPERSEDE_CHECK`, `EMET_TAG_HANDOFFS`, `EMET_TEMPLATE_MAP`, `EMET_TIMEZONE`, `EMET_ADMIN_PEPPER`, `EMET_ADMIN_RECOVERY`, `EMET_ADMIN_SETUP_TOKEN`, `EMET_HOST_TIME_SKEW_MIN`, `EMET_RELOAD_FRESH_MINUTES`, `EMET_RELOAD_GAP_HOURS`, `EMET_SOURCE_SAVE_CUTOFF`.
These read `process.env` directly, so a `CASCADE_` name is ignored. The complete list is:
`EMET_COLLECTION_PREFIX`, `EMET_CORPORA`, `EMET_CORPUS_COLLECTION`, `EMET_CORPUS_INDEX`, `EMET_CRASH_LOG`, `EMET_DROP_LIST_TIMEOUT_MS`, `EMET_HTTP_LISTEN`, `EMET_INIT_PAGE_BYTES`, `EMET_READY_REQUIRES_DB`, `EMET_READY_TIMEOUT_MS`, `EMET_REPORT_EMAIL`, `EMET_REQUEST_LOG`, `EMET_SHUTDOWN_GRACE_MS`, `EMET_TEST_CLOCK`, `EMET_UNDER_TEST`, `EMET_VECTOR_INDEX`.
(`MONGODB_URI`, `MONGODB_DB`, `PUBLIC_URL`, `PORT`, `HOST`, `LOG_LEVEL`, `LOG_FORMAT` and `DEBUG` have no prefix. `TRUST_PROXY` is not read: the server trusts exactly one proxy hop (Railway's edge).) Use the `EMET_` names.

**The two-pass deploy is not optional.** `PUBLIC_URL` is the OAuth issuer; until it matches
the real URL, authorization fails in ways that look like a client problem.

The repository's `Dockerfile` starts the HTTP transport (`node src/http-remote.js`), and Railway
builds from it — there is no start command to set. (If you deploy without the Dockerfile, the
start command is `npm run start:http`.)

### Railway healthcheck and graceful shutdown

The repository does not carry a root `railway.json`. Config as Code is deprecated. Existing files keep working for legacy services until 2027-01-01, and new services cannot opt into it. This repo does not ship a file that stops being read on that date. Source: [config as code reference](https://docs.railway.com/reference/config-as-code). Checked 2026-12-02.

The service settings are the source of truth. Set them only after a deployment that serves `GET /ready` is already live. The deployment running before that code does not have `/ready`. A healthcheck pointed at `/ready` would fail that deployment, and it would fail a rollback to it. Deploy this code first, with the healthcheck still unset, confirm `GET /ready`, then set:

- Healthcheck path: `/ready`.
- Healthcheck timeout: 120 seconds.
- Restart policy: On failure. Maximum retries: 10.
- Builder: Dockerfile.
- `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15`.

The start command stays unset, so `node` stays process 1 and receives SIGTERM. Replicas, region, overlap, cron, pre-deploy command, and watch patterns stay unset. One server stays one server. The console service is set the same way, in its service settings. See `docs/CONSOLE.md`.

`GET /health` reports that the process is up, including when the database is down.

`GET /ready` reports a Mongo ping. `200` with `"db":"up"` means the ping succeeded. `503` with `"db":"down"` means the ping failed or timed out. `503` with `"db":"draining"` means the process is shutting down. The check is a ping, not a write, so it cannot prove the write path. `emet_status` with `probe: true` stays that check.

`EMET_SHUTDOWN_GRACE_MS` waits for in-flight requests. Default 8000. A finite number is clamped to 1000 through 10000. Anything else stays 8000. Read once before the Mongo connect. The ceiling is 10000 so the longest backstop, 14 seconds, still ends before the 15 second service drain.

`EMET_READY_TIMEOUT_MS` is the ping budget. Default 3000. A finite number is clamped to 500 through 8000. Anything else stays 3000. Read per check.

`EMET_READY_REQUIRES_DB=0` is emergency only. `/ready` then returns 200 with `"db":"skipped"` and does not ping, so a deploy can go live while the database is unreachable. Any other value, including unset, requires the ping. Read per request. Leave it unset in normal operation.

`RAILWAY_DEPLOYMENT_DRAINING_SECONDS` is 15. The process backstop is the default grace, 8 seconds, plus 4 seconds, which is 12 seconds. Railway sends SIGKILL after 15 seconds. The backstop exits before that kill. `tests/http-shutdown.test.js` reads the 15 from this file and checks that it is strictly above 8000 plus the backstop extra.

Rollback. Railway's deployment actions page says a rollback restores the Docker image and the custom variables of the earlier deployment. It does not say whether the healthcheck path in the current service settings is applied to that older image. A deployment built before this change serves `/health` and has no `/ready`. The first rollback after this change is the one to watch: if the platform probes `/ready` on that older image, the probe fails and that rollback does not take traffic. A rollback target built after this change includes `/ready` and is not that case.

Overlap. A deploy already starts the new container before it stops the old one. During that overlap the two processes share the database and both run the in-process sweeps. That overlap exists today. The service settings do not add a replica.

**Would rather have your assistant run all of this?** [GUIDED-SETUP.md](GUIDED-SETUP.md).

### If the CLI misbehaves on Windows

Two things cost real time and neither is obvious:

- **The npm `.cmd` shim fails with `'"node"' is not recognized`** if node is not on PATH in the
  shell that launches it. The package ships a native binary - call it directly:
  `%APPDATA%\npm\node_modules\@railway\cli\bin\railway.exe`
- **`railway login --browserless` only works if you approve on the SAME machine.** The flow
  redirects to `127.0.0.1`, so approving the code on your phone or another computer completes
  nothing and the CLI waits forever. Plain `railway login` opens the right browser locally and
  is more reliable.

Non-interactive linking needs explicit flags:
`railway link --project <name> --service <name> --environment production`

## Fly.io (alternative)

```
fly launch --no-deploy
fly secrets set MONGODB_URI=... MONGODB_DB=emet PUBLIC_URL=https://<app>.fly.dev \
  EMET_OAUTH_PASSPHRASE=... EMET_SOURCE_TAGS=mobile,desktop,cli
fly deploy
```

`GET /health` still reports that the process is up on Fly. `GET /ready` is optional there. Railway is the host that uses `/ready` as its healthcheck.

## Smoke test before connecting anything

```
curl https://<host>/health
curl https://<host>/ready
curl https://<host>/.well-known/oauth-authorization-server
```

The first should report ok and a tool count. `curl https://<host>/ready` returns `"ok": true` when the database ping succeeded. The well-known URL should return OAuth metadata, not a
404 — if it 404s, `PUBLIC_URL` is wrong.

## Connecting clients

Two ways to connect. A person, a desktop, a phone, or any MCP client that opens a browser uses OAuth. A bot that stores HTTP headers and must not ask a person to type its key uses its own sub-key in a header (path B below). A bot team gives each bot its own path B connection. Do not put one bot's key on another bot's connection.

The connector URL is `https://<host>/mcp` on both paths. The `/mcp` suffix is required.

Before you add a connector, set the admin password at `/owner/admin-password`. Creating it requires the connect passphrase, an owner Authorize token, an owner session, or `EMET_ADMIN_SETUP_TOKEN`. Without one of those, the server returns 401 and writes nothing. An unset variable is not that confirmation. If the password is already set, the server returns 409 and writes nothing. The chooser, grants, break-glass, and settings then ask for that admin password. The diagram is `GET /statechart` and [admin-password-statechart.md](admin-password-statechart.md).

`curl https://<host>/.well-known/oauth-authorization-server` returns JSON. `scopes_supported` is `emet.read` and `emet.write`. `emet.console` is not in that list. The console app requests `emet.console` on its own. A client that still sends `emet.console` beside `emet.read` or `emet.write` signs in normally, and `emet.console` is dropped from the grant. A console scope mixed with an invite code is refused.

### Path A. OAuth

**Claude (all interfaces, including phone):** Settings, Connectors, Add custom connector,
URL `https://<host>/mcp`, connect. You are sent to the connect page. Enter
`EMET_OAUTH_PASSPHRASE`. Enable it per conversation from the "+" menu.

**Any other MCP client:** point it at `https://<host>/mcp` and complete the OAuth flow. A client that can complete this browser step and can store a sub-key may instead choose **I have a key** on the connect page, then enter that key and the source tag on the key.

Then verify from that device: `emet_status` with `probe: true`, followed by a `recall` of something
you saved elsewhere. If the remote host sees what the laptop wrote, the deployment is real.

### Path B. Bot sub-key header

Use this when the connector stores headers and must not open the authorize page. The server accepts the bot's sub-key as the bearer on `POST /mcp`. The login tag is the tag on that key. The login is not the owner. `EMET_SUBKEYS` must be `1`, and `EMET_SUBKEY_PEPPER` must be set, before you request a key. Restart after those variables change. [SUBKEYS.md](SUBKEYS.md) is the turn-on procedure.

Give each bot its own tag and its own key. One tag, one key, one connector. Do not reuse a tag. Do not copy one bot's key into another bot's headers.

1. Register the bot. Append its tag to `EMET_SOURCE_TAGS`. Use a tag of the form `<prefix>-<bot>`, lower case, letters, digits, and hyphens, for example `bot-reviewer`. Append `bots/<tag>/HANDOFF.md` to `EMET_RECORD_DOCS` in the same change (legacy-compat: that listing is the switch, not the handoff to write). The handoff the bot writes is `HANDOFF/<tag>.md`. Redeploy. `GET /health` returns ok. The tag must be in `EMET_SOURCE_TAGS` before the request in the next step. [BOTS.md](BOTS.md) §4 is the roster and the record-doc list.
2. Connect yourself through OAuth, on a client you control. That owner connection is how you request and claim keys. It is not the bot's connection.
3. From the owner connection, call `emet_subkey_request` with `{"tag": "<bot-tag>"}`. The result has `key_id` and `nonce`. Keep both until you claim. The nonce is shown once.
4. In your browser, open `https://<host>/owner/chooser`. Sign in with the admin password. Under **Pending sub-keys**, find that tag. Leave **Client** on **Bot** unless this key is a chat. Click **Approve**. Approve here, in the browser. The connection that requested the key cannot approve it.
5. From the owner connection, call `emet_subkey_claim` with `{"key_id": "<key_id>", "nonce": "<nonce>"}`. The result field `subkey` is the `emk_` key. It is shown once. Copy it into the bot's connector secret store. Do not write it into an EMET document, a handoff, a chat instruction, or a second bot's config.
6. Create a connector for this bot only. Set the URL to `https://<host>/mcp`. Set two headers, and do not run the OAuth consent on this connector:
   - `Authorization`: `Bearer <the emk_ key from subkey>`
   - `X-EMET-Source`: `<bot-tag>`
   The source value is the tag you requested, with the same spelling. Header names are case-insensitive. One source value. Do not send a list.
7. Repeat steps 3 through 6 for the next bot. A new tag, a new request, a new approval, a new claim, and a new connector. `X-EMET-Source` on that connector is that bot's tag, and `Authorization` is that bot's key.
8. From the bot's connector, call `emet_status`. The result `source_tag` is the bot's tag, `door` is `key`, and `source_basis` and `approval_state` are `subkey`. A later write stores that key's `key_id` and `source_basis: subkey`. The secret is not stored. No session handle is issued for this login. `emet_client_approve` is refused. The bot does not send the `emk_` key as a tool argument. The header is the sign-in. `emet_session_open` on this connection does not take the key again.

A missing `X-EMET-Source`, a tag that is not the tag on the key, an unknown key, a revoked key, an expired key, and a tag that is not in `EMET_SOURCE_TAGS` are refused. Nothing is granted. The refusal does not contain the key. The server compares the key in constant time. The key is not written to the request log. The bearer has to be a full `emk_` key. The owner login tag `owner` and the console tag `emet-console` are reserved. Do not request a sub-key for either tag. A header login for either tag is refused, including a key that is already stored. `emet_session_open` with that key as a tool argument is refused the same way. Nothing is opened.

A key lasts 30 days. To renew, request the same tag again, approve it on the chooser, claim the new key, and replace the `Authorization` value on that bot's connector. Do not change `X-EMET-Source` unless the tag itself changed.

### Existing store: IN FORCE templates

A new store's setup writes each IN FORCE shipped template into `documents` when that id is absent. The bytes are the file that ships with the release. A second setup leaves a matching copy alone. A store copy that already differs is not overwritten. The shipped file stays the authority.

This deploy does not write an existing store. After the release is running, the owner backfills a missing template with `write_doc` of the exact shipped text, including `templates/TAGHANDOFF.md`, `templates/SESSIONDISPOSITION.md`, `templates/INDEX.md`, and any other IN FORCE template the store does not hold. `write_doc` refuses any other text (`EMET-DOC-024`). DRAFT templates are not written by this step. The same fill is `seedInForceTemplates` in an approved upgrade against that store. Do not point that helper at a store you have not chosen.

### Every session

Paste the block from [BOOTSTRAP.md](BOOTSTRAP.md) into the project instructions before the first real session. The server enforces this order. There is no off switch.

1. `emet_initialize`, then every startup page, keeping `startup_page.load_id`.
2. `emet_session_open` with that `load_id`.
3. `emet_transcript_append` after every reply. The first successful append carries the measured machine line, or the words `no local shell MCP`. A higher index does not open the transcript without that line.
4. `session_close_protocol`, then `emet_session_close`. Say the session is saved only when the state is `complete`.

A skipped step is refused and nothing is written. The next session cannot see work that never landed. After a deploy or a restart, fetch the startup again. The page record lives in this one process for 60 minutes. See [GUARDRAILS-AND-MONORAILS.md](GUARDRAILS-AND-MONORAILS.md).

One project is one instance. A second project is a new database, a new deploy, and a new passphrase. See [SECURITY-AT-SCALE.md](SECURITY-AT-SCALE.md).

## Notes

- **Release note: startup stage 1 (the ref 358 amendment).** Three behaviour changes take effect
  live on deploy:
  - **Re-running setup is refused.** `emet_setup_complete` on a store where both
    `bootstrap/IDENTITY.md` and `bootstrap/USER.md` already exist is refused unless the call passes
    `reissue: true` (a top-level boolean) on the owner's explicit word; nothing is written. A host
    flow that re-runs setup at startup now gets a refusal. That is intended: tell the owner.
  - **Bots lose `retire_doc` and `rename_doc` everywhere,** their own `bots/<tag>/` folder
    included. Retiring and renaming are the owner's and the hub's. `emet_setup_complete` is also
    refused to a bot tag.
  - **`emet_initialize` no longer creates the owner person.** Only `emet_setup_complete` does. An
    older install that was set up before the owner row existed, and never had one created, keeps
    resolving its owner as the legacy subject `owner` until the owner runs `emet_setup_complete`
    once with `reissue: true` (which also writes new versions of the identity documents; prior
    versions are archived). There is no separate tool for this.
- **Clients cache tool lists, and this WILL catch you.** After any deploy that changes the
  tool surface, every host keeps offering the old set until you reconnect the connector there.
  Nothing breaks - existing tools keep working - but new tools stay invisible. Reconnect each
  host: phone, desktop, CLI, anything else. This is the last-mile step people forget.
- **Costs.** A small Atlas cluster plus a hobby-tier host runs in the low tens of dollars a
  month. Both have free tiers adequate for a single user.
- **The connect passphrase is only for the connect page.** It is not the whole perimeter.
  The admin password opens `/owner/chooser`, grants, break-glass, and settings. Set a new
  `EMET_OAUTH_PASSPHRASE` and redeploy to stop new owner sign-ins that use the old one.
  Tokens already issued keep working until you revoke them. End every grant and every
  sub-key from `/owner/break-glass` with the exact confirm `rotate-all`, after signing
  in with the admin password. Rows are superseded, retired, and retained. See
  [SECURITY-AT-SCALE.md](SECURITY-AT-SCALE.md).
