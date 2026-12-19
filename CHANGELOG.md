# Changelog

All notable changes to EMET are listed here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version numbers follow
[Semantic Versioning](https://semver.org/). EMET is still 0.x: the stored data shapes may
change before 1.0.

## Unreleased

Nothing is waiting above 0.5.0.

## 0.5.0 - 2026-12-19

Same-step supersede, an opt-in startup load id check, a redacted error summary, and a client withdraw of its own pending tag. The version is 0.5.0. Stored memory rows are not rewritten. No new required setting. The declared version is 0.5.0. This revision is not published from this change. Charter text names ISO 9001:2015 clause 7.5.3 and ISO 13485:2016 clause 4.2.5.

### Added

- `save_to_layer` accepts `supersedes` (one id, or a list). Those current rows are marked superseded in the same call. Each old row points at the new id, keeps its content, and stays stored. Nothing is deleted. A missing id, a row that is already superseded, or a bad id refuses the save and writes nothing (`EMET-MEM-012`, `EMET-MEM-013`, `EMET-MEM-036`). Episodic refuses `supersedes` (`EMET-MEM-010`). `EMET_SUPERSEDE_CHECK` defaults to warn. The check needs `metadata.subject` and `metadata.claim`. A save with no `metadata.subject` is not checked. `off`, `0`, `false`, and a blank value are quiet. Other values fall back to warn. The `parents_marked` receipt includes the first 80 characters of each marked parent row's content. Recall and `query_layer` return a superseded row with `current` false. The diagram is on `/statechart` and in `docs/supersede-status-statechart.md`.
- `EMET_LOAD_ID_CHECK` is off unless it is `warn` or `enforce`. Warn reports a missing, unknown, or stale `load_id` and does not block. Enforce refuses that call before the write (`EMET-SESS-015`) and nothing is written. A compact `emet_floor` refreshes a complete `load_id` or issues a `floor-` receipt. That receipt is not a startup page load. `emet_session_open` still needs the `load_id` from `emet_initialize`. HANDOFF and STATE are not rewritten. Host paste-ins are in `host-integrations/`. The diagram is in `docs/load-id-check-statechart.md`.
- `emet_error_report` stays one read-only tool. With no `view`, or `view` `report`, the owner report is unchanged. `view` `summary` returns a redacted summary to every registered client: `emet_code`, `count`, `tool`, `first_seen`, `last_seen`, and day buckets. `view` `own` returns that client's own entries. An unregistered caller receives `EMET-AUTH-047`. The diagram is in `docs/error-log-read-statechart.md`.
- A connection may deny the unapproved pending tag it queued (MB-58). That withdraws the pending row and keeps the denial. It does not approve the tag. A tag that is already approved or denied is refused (`EMET-TOOL-007`). A second deny of a tag this connection already withdrew is refused (`EMET-TOOL-007`). The diagram is in `docs/client-tag-approval-statechart.md`.
- `read_doc_history` lists page in revision order. `page.next_offset` is the next revision index. `page.has_more` is false on the last page. `page.total_versions` is the number of retained rows. Rows that share a version stay on one page. A bad offset is `EMET-DOC-091`.

### Fixed

- An approved condense also passes the 24 hour peak floor. The same grant covers `EMET-DOC-025` and `EMET-DOC-026`. A missing or other-document approval is still `EMET-DOC-090`. A bot or a sub-key without that approval is still refused.
- A stdio unhandled rejection stays in the process. One stderr line and one error-log row per minute, code `EMET-INT-002`. Opt-in `EMET_CRASH_LOG` writes the stack only after secret redaction. HTTP mode still exits 1 on an unhandled rejection.
- `sk-` redaction uses one token check. A hyphenated word stays as written. A key of at least 16 characters after the prefix is masked.

### Upgrade

- No stored-data migration. No new required setting. The new optional settings are `EMET_LOAD_ID_CHECK` (default off) and `EMET_SUPERSEDE_CHECK` (default warn). ISO 9001:2015 clause 7.5.3 / ISO 13485:2016 clause 4.2.5 document-control wording now names the edition years in the charter.

## 0.4.0 - 2026-12-02

Security fixes for HTTP sign-in, a database readiness route, graceful shutdown, and session-close fixes. The version is 0.4.0 because three of those changes alter HTTP sign-in. Stored memory rows are not rewritten. The declared version is 0.4.0. This revision is not published from this change. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Security

- The first admin password fails closed. `POST /owner/admin-password` with no connect passphrase, no owner Authorize token, no owner session, and no `EMET_ADMIN_SETUP_TOKEN` returns 401 and writes nothing. An unset `EMET_OAUTH_PASSPHRASE` is not permission. `EMET_ADMIN_SETUP_TOKEN` is a one-time confirmation for that first save. A value that matches the connect passphrase or `EMET_ADMIN_RECOVERY` is ignored. Once a password exists, that POST returns 409 and leaves the hash in place. The diagram is on `/statechart` and in `docs/admin-password-statechart.md`.
- `POST /mcp` accepts a sub-key as `Authorization: Bearer` with a full `emk_` key, and the tag as `X-EMET-Source`. A bearer that only starts with `emk_` stays on the OAuth check. The tag must be the tag on the key, and the login is not the owner. An unknown, expired, or revoked key, a missing header, and a mismatched tag are refused. The compare is constant time. The key is not logged, and the secret is not stored. Each bot uses its own key and its own connector. The steps are in `docs/DEPLOY.md` under Connecting clients, path B.
- The tags `owner` and `emet-console` are reserved. `emet_subkey_request` refuses them. A header login for either tag is refused, even when a key for that tag is already stored. `emet_session_open` refuses a stored key for either tag and opens nothing.
- A header login is stamped as a sub-key: `door` is `key`, `source_basis` and `approval_state` are `subkey`, and a write stores that key's `key_id`. Owner OAuth login stays `login`.
- MCP clients that request every advertised scope can finish owner and key-door sign-in. `scopes_supported` is `emet.read` and `emet.write`. `emet.console` is not advertised. A request that sends `emet.console` beside `emet.read` or `emet.write` drops `emet.console` and grants the read and write scopes. A token never carries `emet.console` together with `emet.read` or `emet.write`. The diagram is on `/statechart` and in `docs/authorize-scope-statechart.md`.
- A console consent mixed with an invite is refused before the invite code is redeemed, so that refusal no longer spends the code.

### Added

- `GET /ready` pings MongoDB. It returns 200 with `"db":"up"`, or 503 when the database is down, when the ping times out, or while the process is draining. `GET /health` stays a static liveness response. `EMET_READY_TIMEOUT_MS` is the ping budget, default 3000. `EMET_READY_REQUIRES_DB=0` is the emergency switch that reports the database check as skipped. The ping is not a write. `emet_status` with `probe: true` stays the write-path check.
- Graceful shutdown of the HTTP server. The first SIGTERM or SIGINT stops new work, lets in-flight requests finish, closes idle connections, closes MongoDB, and exits 0. The grace deadline closes leftover sockets. A second signal during the wait exits 1. `EMET_SHUTDOWN_GRACE_MS` defaults to 8000. The diagram is in `docs/http-lifecycle-statechart.md`. `docs/DEPLOY.md` lists the host healthcheck settings.
- A new store's setup writes each IN FORCE shipped template whose id is absent, including `templates/TAGHANDOFF.md` and `templates/SESSIONDISPOSITION.md`. A matching copy is left alone. A different copy is not overwritten.

### Fixed

- A session that wrote no working document can close when HANDOFF and STATE were written by an earlier session and are still the tips. The receipt close says to cite those tips with `carry_forward`, and names one valid field for this caller. The `carried_forward_to` field must contain only the version citations and the sentence that nothing further needs carrying. A citation other than the required tips, a citation of an older version once a newer tip exists, and a session that wrote a working document the tip does not record are refused. A bot cites its own handoff and does not cite the main records (`EMET-DOC-084`). The diagram is on `/statechart` and in `docs/close-gate-statechart.md`.
- The owner can `carry_forward` a live sub-key session with a current conforming session disposition and no `session_handle`. The key that opened the session can do the same. That close releases the sub-key slot, so the same key can open again. A guest, a declared source, and a different key cannot. An ordinary write still needs the handle. A carry-forward close records `closed_via: carry_forward` and the cited disposition on the session row.
- A bot `carry_forward` cites that tag's handoff, `HANDOFF/<tag>.md`. legacy-compat: `bots/<tag>/HANDOFF.md` is accepted only while it is the copy in the store and the current id is not. If neither copy is in the store, the close is refused and the refusal names `HANDOFF/<tag>.md`. Listing `bots/<tag>/HANDOFF.md` in `EMET_RECORD_DOCS` still makes the tag a bot. The handoff to fill is `templates/TAGHANDOFF.md`.
- Transcript parts are joined by the exchange each part opens at. A base-id row that continues `_verbatim_part1` closes. A hole or an overlap still fails. An append whose `session_id` has no row continues the live part whose exchanges end latest, so a base row is not opened beside an existing part. The diagram is on `/statechart` and in `docs/transcript-parts-statechart.md`.
- First-timer pages, the GitHub Pages site, and `.env.example` name `EMET_ADMIN_SETUP_TOKEN`, `GET /ready`, and the header sign-in for bots. `docs/SUBKEYS.md` says the chooser asks for the admin password. The legacy dash baseline only shrinks, and every remaining baseline line must hash into `tests/fixtures/legacy-dash-line-hashes.json`. `console/railway.json` is removed: Railway config as code is deprecated, and `docs/CONSOLE.md` lists the console service settings instead.

### Upgrade

- No stored-data migration. No new required setting. The new optional settings are `EMET_ADMIN_SETUP_TOKEN`, `EMET_READY_REQUIRES_DB`, `EMET_READY_TIMEOUT_MS`, and `EMET_SHUTDOWN_GRACE_MS`. Point a host healthcheck at `/ready` only after this version is live. An MCP client that cached `scopes_supported` sees `emet.read` and `emet.write`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## 0.3.9 - 2026-11-27

Docs and the release content-audit checklist. Stored memory rows are not rewritten. The declared version is 0.3.9. This revision is not published from this change. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Fixed

- Public first-timer docs, the GitHub Pages site, and the release checklist now describe the current behavior: the admin password versus the connect passphrase, key sign-in (`EMET-AUTH-046`), read integrity (`EMET-DOC-089`), owner-approved condense (`EMET-DOC-025`, `EMET-DOC-090`), staged writes, the machine-line gate (`EMET-MEM-018`), `carry_forward`, and continuity. See [docs/RELEASING.md](docs/RELEASING.md).

### Upgrade

- No stored-data migration. No new required setting. Deploy over 0.3.8 as is. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## 0.3.8 - 2026-11-27

Key sign-in, EMET Console, a source-save cutoff, a reload warning, document integrity on read, and an owner-approved shorter revision. Stored memory rows are not rewritten. The declared version is 0.3.8. This revision is not published from this change. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Added
- An unregistered source can still save until 2026-12-15 in America/New_York. The receipt names that date. On that date, and after it, `save_to_layer`, `revise_memory`, and a document write that would store the tag throw `EMET-MEM-035` and write nothing. `EMET_SOURCE_SAVE_CUTOFF` moves the date. A missing source stays a missing source. A row already stored stays readable.
- After a chat summary, run `emet_initialize` again before the next multi-step reply. With `EMET_CONTINUITY_CURRENCY=1`, a skipped reload warns and does not block. HANDOFF and STATE are not rewritten.
- A bot, a member, or a guest can sign in with its sub-key and the source tag on that key. A secondary owner also enters the connect passphrase. That consent is not the primary owner. One key has one live consent. Revoke or expiry ends it. The refusal is `EMET-AUTH-046`. `EMET-AUTH-045` stays the refusal for the previous bound-door spelling.
- A clock that cannot be formatted stores `server_written_local` null. The write still succeeds.
- EMET Console is a separate app in `console/`. It calls this server at `/console/api` with scope `emet.console` when `EMET_CONSOLE_ORIGINS` lists the app origin. The owner signs in with the admin password. The connect passphrase does not open the console. Remember this phone is off until the person ticks it. Ending that phone deletes the `console_refresh` row. A key session is refused on an owner route.
- The owner can write a revision under half the size this session first saw when the call passes `condense_approved` and a reason. Anyone else needs a writer approval that names that document. A bot or a sub-key without that approval is still `EMET-DOC-025`. A missing reason, or an approval for another document, is `EMET-DOC-090` and writes nothing. The prior revision stays in `documents_history`.
- [RELEASE_NOTES-0.3.8.md](RELEASE_NOTES-0.3.8.md).

### Fixed
- `read_doc` checks the stored body against `sha256` and returns `integrity`: true, false, or `unattested`. A mismatch is returned with a note. `restore_doc` refuses the version already in force (`EMET-DOC-089`) and writes nothing.

### Upgrade
- No stored-data migration. No new required setting. Deploy over 0.3.7 as is. Optional settings keep their defaults. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## 0.3.7 - 2026-11-21

Per-tag handoffs and sub-key session renewal. Stored data shapes are unchanged. Stored rows are not rewritten. The declared version is 0.3.7. This revision is not published from this change. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Added
- Per-tag handoffs ship off by default. `EMET_TAG_HANDOFFS` stays off unless the owner sets `warn` or `enforce`. Each write tag's handoff is `HANDOFF/<tag>.md`. The hub tag keeps `HANDOFF.md`. The shared view is computed on read and is not a record. `EMET-DOC-088` runs only while `EMET_TAG_HANDOFFS` is `warn` or `enforce`. A call that declares no tag is kept. A bot on the shared owner login needs its own sub-key before the flag leaves off.
- When per-tag handoffs are on, material episodic rows written before `2026-09-27T00:00:00.000Z` with no registered source are listed as legacy (`legacy_pre_attribution`, cutoff basis `after_last_unsourced_episodic`). Those rows do not make the overall check warn. A row at or after the cutoff with no registered source still warns.
- Continuity currency (`EMET_CONTINUITY_CURRENCY`) compares the served handoff with the live material episodic tip on `emet_initialize` and `emet_session_open`. It defaults off. Set it to `1` to turn it on. A lag warns and does not block. The server does not rewrite HANDOFF or STATE. `EMET_CONTINUITY_CURRENCY_BLOCK` is reserved and is not applied.
- Sub-key sessions renew in the handle's last hour (`EMET_SUBKEY_RENEWAL_MINUTES`, default 60) and for up to one hour after expiry (`EMET_SUBKEY_HANDLE_GRACE_MINUTES`, default 60). An open that presents the key and the current handle closes the old session into the new one. The old row stays. The default handle length stays 12 hours.
- A server sweep (`EMET_SUBKEY_SWEEP_MINUTES`, default 15) marks a stranded session `auto_closed` after the grace window. Nothing is deleted. The row and the transcript stay.
- `emet_subkey_set_kind` sets `client_kind` to `bot` or `chat` on an approved key. A key with no kind stored is a bot. A chat key whose previous turn left no wrap-up is reported unwrapped on the next open.
- The npm package includes `docs/features/`.
- [RELEASE_NOTES-0.3.7.md](RELEASE_NOTES-0.3.7.md).

### Changed
- `emet_status` does not write. A status read of a stranded session is not refused and does not record `handle_expired`.
- Listings gain `emet_subkey_set_kind`. With `EMET_SUBKEYS=1` the server registers 43 tools. With sub-keys off the list stays 38.

### Fixed
- `docs/features/` is part of the published package. A relative link from the README to that directory is in the tarball.

### Upgrade
- No stored-data migration. No new required setting. Deploy over 0.3.6 as is. Optional settings keep their defaults. Listings gain `emet_subkey_set_kind`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## 0.3.6 - 2026-11-11

Docs and a public-wording scrub. Stored data shapes are unchanged. Tool behavior is unchanged. The declared version is 0.3.6. This revision is not published from this change. The 0.3.5 package on npm was published before this cleanup, so that tarball still predates it.

### Added
- [docs/ROADMAP.md](docs/ROADMAP.md) has an Upcoming work section. Workshop Village MCP and shared project drawers are Proposed and not built. Per-source-tag handoffs are Planned and are not in this public release. Fuller multi-person use of the one server is a later phase and is not built. Continuity-currency enforcement on initialize is Planned. Backup and restore verification is Planned. The clone-instance recipe is already documented in [docs/SECURITY-AT-SCALE.md](docs/SECURITY-AT-SCALE.md). Stronger source-tag onboarding and further per-door extensions are Planned. The extension socket itself is built. Topic-page currency and lock levels are Planned. Topic views already shipped in 0.3.0. Transcript query improvements and stricter read-tool input validation are Planned. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- [RELEASE_NOTES-0.3.6.md](RELEASE_NOTES-0.3.6.md).

### Changed
- Public wording no longer names an install-specific retired account in source comments, log lines, or the test that carried a live host. The retirement check still matches that account by digest. The GEM schema id is an in-repo identifier, `emet:gem-library/gem.schema.json`, the same string the checker expects. The extension socket is described as built, matching `CHARTER.md` and `src/socket.js`. Historical release notes for 0.2.6 are marked historical. The 0.3.5 sentence that said comments had already dropped the retired account is corrected below. `EMET-AUTH-045` is refused at a new consent, a sub-key request, a writer request, a member or guest code, a setup source, a chooser decision, and a break-glass reissue. The npm package also ships `RELEASE_NOTES*.md`, `SECURITY.md`, and `CONTRIBUTING.md`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Upgrade
- No stored-data migration. No new setting. Deploy over 0.3.5 as is. The retirement marker on a new database stores a public label. An existing marker is left as it was. Matching still uses the digest of the retired account id.

## 0.3.5 - 2026-11-10

This release brings the public docs current with the code. Stored data shapes are unchanged. The declared version is 0.3.5.

### Upgrade
- The bound door's tag is `bound-host`. Writes from a stored legacy token or sub-key are stamped `bound-host`. The alias covers stored data only. The previous spelling is refused for a new consent, a new sub-key request, a new writer request, a new member or guest code, a new setup source, a chooser decision, and a break-glass reissue. The alias is a digest, so this package does not spell the old tag.

### Changed
- `CHARTER.md` §4 says the extension socket is built. It is `src/socket.js`. Its note is `docs/gem/README.md`. Public text no longer names an install-specific hub or host tag. Writer-approval text says the hub login. The tag that login matches is still `hub-bot`. The bound-door tag the server matches is `bound-host`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- The site tool table counts 38 tools with sub-keys off: 15 read-only, 13 additive, and 8 that replace or hand out access, plus `retire_doc` and `emet_status`. The public site says 0.3.2 was published to npm on 2026-10-28. Owner instructions name `/owner/chooser`. `docs/ROADMAP.md` is dated 2026-11-10, marks the site and the npm package live, and names the 0.3.0 topic-page tools `emet_page`, `emet_pages`, and `emet_page_lint`. `.env.example` and `docs/DEPLOY.md` document `EMET_CLAIMED_TAG_KILL_DATE` (unset uses `2026-12-15`, then `EMET-AUTH-040`), `EMET_DEEP_LINK_TTL_MINUTES` (default 15), and `EMET_RESTORE_TAGS`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- The README counts 38 tools with sub-keys off, 15 of them read-only, and 42 with `EMET_SUBKEYS=1`. `docs/ROADMAP.md` names the same live count, and the GEM socket's fourth phase is shipped in 0.2.6. `docs/SETUP.md` and `docs/DEPLOY.md` carry upgrading notes through 0.3.5. The public site has What-changed sections for 0.3.1, 0.3.2, 0.3.3, and 0.3.4. Source comments in the published 0.3.5 package still named a retired account. That scrub is recorded under 0.3.6. The 0.3.5 npm tarball predates it. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Version 0.3.5. `package.json`, `package-lock.json`, `server.json`, `glama.json`, `.cursor-plugin/plugin.json`, and `src/version.js` agree. The README and the public site name the same version. `mcp.json` has no version. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- The default `EMET_REPORT_EMAIL` is `dreamforgestudio@mail.grokbot.com` again. The default in 0.3.2, 0.3.3, and 0.3.4, `dreamforgestudio@mail.hubbot.com`, was wrong. The 0.3.1 line below records the address that release shipped.

## 0.3.4 - 2026-11-10

Public pull request #26, the changes since 0.3.3. Stored data shapes are unchanged. 0.3.4 was published to npm and the MCP Registry on 2026-11-10. The declared version is 0.3.4.

### Added
- One instance per project. [docs/SECURITY-AT-SCALE.md](docs/SECURITY-AT-SCALE.md) is the public ladder. Rung A hardens one project (`EMET_SOURCE_TAGS` before a second writer, a unique `EMET_OAUTH_PASSPHRASE`, guest, member, and sub-keys off until needed, optional `EMET_SIGNING_KEY`, `PUBLIC_URL` exact, `/health` then `emet_status` probe after an environment change). Rung B is the clone recipe, including per-instance `EMET_ACTIVE_GEMS`, bot-team backup as the recommended interview answer, and Neurendipity and Lean Six Sigma as opt-in. Rung C is the inventory and the offboarding steps (a new passphrase, `rotate-all`, `revoke-member`, `emet_subkey_revoke`). Rung D, a control plane that only provisions isolated instances, stays a seed in [docs/ROADMAP.md](docs/ROADMAP.md). [SECURITY.md](SECURITY.md) points at that ladder. `CHARTER.md` is unchanged. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Changed
- Version 0.3.4. `package.json`, `package-lock.json`, `server.json`, `glama.json`, `.cursor-plugin/plugin.json`, and `src/version.js` agree. The README and the public site name the same version. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Fixed
- `EMET-MEM-018` runs on the append that opens the transcript, and on an append that would become the lowest stored index, whatever `exchange_index` that is. A refused exchange 1 no longer lets a higher index start the transcript. Nothing is written. With no machine table in the install notes, the check stays not enforced. [docs/BOOTSTRAP.md](docs/BOOTSTRAP.md), [docs/SETUP.md](docs/SETUP.md), [docs/GUIDED-SETUP.md](docs/GUIDED-SETUP.md), [docs/DEPLOY.md](docs/DEPLOY.md), [docs/GUARDRAILS-AND-MONORAILS.md](docs/GUARDRAILS-AND-MONORAILS.md), and [docs/features/transcripts.md](docs/features/transcripts.md) state that order and the cost of skipping it. The monorail stays enforce only. The README no longer says that npm lags the repository. That note said `npx -y @dreamforgestudiollc/emet` installed 0.3.2 until 0.3.3 was published. 0.3.3 was already the release on npm. Changing `EMET_OAUTH_PASSPHRASE` stops new owner sign-ins that use the old value. It does not, by itself, revoke tokens already issued. `rotate-all` does that. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## 0.3.3 - 2026-11-03

Listing text from public pull request #24, plus internal changes that landed in this public release. Session disposition and the 0.3.2 public sync are already in 0.3.2. Stored data shapes are unchanged. 0.3.3 was published to npm on 2026-11-03. Filled disposition inventories stay out of this public listing.

### Added
- Carry-forward close. `emet_session_close` takes `carry_forward` with `disposition_doc`, `disposition_version`, and `citations` when a later session already advanced HANDOFF or STATE. The owner door, or the credential that wrote the session, cites a current conforming session disposition (`CARRIED_FORWARD`, `SUPERSEDED_BY_LATER_SESSION`, or `ABANDONED_NO_TRANSCRIPT`) and those later versions. `RETAINED_OPEN_CRITICAL` stays open. A declared source is not authority. Transcripts stay. A refused call is not counted. A receipt close blocked only because a later session holds HANDOFF or STATE stays blocked and is not counted. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Owner page portrait. `/owner/chooser` and `/owner/break-glass` use `site/assets/portrait.webp` as the page background, served at `/owner/assets/portrait.webp`. The sheet is a scrim. A missing file leaves the page without a portrait and does not stop startup. The npm package does not ship `site/`. The deploy image copies the portrait. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Fixed
- Version 0.3.3. `server.json`, `package.json`, and `glama.json` descriptions lead with ISO 9001 7.5.3 / ISO 13485 4.2.5 document control. The registry description stays within 100 characters. It says "Nothing is deleted.", which is `CHARTER.md` §3 commitment 2. `.cursor-plugin/plugin.json` leads with the same line. The wording landed in public pull request #24 at version 0.3.2 and was not published. `CHARTER.md` §7, `templates/STANDARD.md`, and the README document-control section are unchanged. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## 0.3.2 - 2026-10-28

Release notes for the access ladder and the work after 0.3.1. This section was written before 0.3.2 was published. 0.3.2 later shipped to npm on 2026-10-28. Older release sections below are historical and are not rewritten. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Added
- Door grants. The grant id is the OAuth token family minted at consent. `verifyAccessToken` returns that id and the door (`owner`, `member`, or `guest`). A new passphrase consent stores `issued_via: owner`. A legacy token with no marker stays unmarked, and its door on the stamp is null, not a guessed owner. A legacy member token stays a member for freeze checks, and that stamp still records door null. New writes stamp `grant_id` and `door` from the login. A caller-supplied grant id or door is not stored. Stdio stamps `grant_id: null` and `door: stdio`. An error with no transport stores door `unknown`. `emet_initialize` and `emet_status` return `grant_id` and `door` beside the effective tag and basis. Tag memory stays keyed by `client_id`. The error log, the owner error report, and the tool-call audit store `client_id`, `grant_id`, and `door`. A grant id longer than a family, including a bearer, is stored as `none`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Claimed-tag close date. `EMET_CLAIMED_TAG_KILL_DATE` is `YYYY-MM-DD` in UTC. Unset, or a value that is not that shape, uses `2026-12-15`. Before that day, an HTTP write whose source is only a caller claim and whose door has no grant is kept, and the receipt warns. On that day and after, the write is refused (`EMET-AUTH-040`), nothing is written, and the refusal carries a one-time link to `/owner/chooser`. Opening the link grants nothing. Stdio, a tag bound at approval, a sub-key, and any write that already has a grant stay open. `emet_status` reports `claimed_tag_traffic` for this process.
- Owner chooser and break-glass. `/owner/chooser` is where the owner sets a door. Guest is the least-privilege default. Only the owner session can grant owner or member. A refusal can include `chooser_url`. `/owner/approvals` answers with a pointer to the chooser. Sub-key requests are listed on the chooser. `/owner/break-glass` is the recovery page, with no AI client. The owner passphrase session lasts 15 minutes. A wrong passphrase counts toward the same lockout as the OAuth consent page. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Household rotate-all and one-member revoke. The owner confirms from `/owner/chooser` or `/owner/break-glass`. Confirm is exactly `rotate-all`. There is no MCP tool and no grace window. Access tokens, refresh tokens, authorization codes, sub-keys, live session handles, and unused invites are superseded, retired, and retained. Rows are not deleted. One new single-use invite is issued per known bot or member. Revoking one member (`revoke-member`) does not rotate the household. A refused call after commit is `EMET-AUTH-041` and names the chooser. `emet_status` reports `rotate_all`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Writer approval. A new writer is prepared, checked by the server, and decided by the owner on `/owner/chooser`. An AI cannot grant a writer (`EMET-AUTH-043`). The earlier second-client approval account is retired and retained. Its tokens and new issues are refused (`EMET-AUTH-042`). Nothing on that account is deleted. The owner non-AI login can still approve a pending client tag and a sub-key. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Staged document write. `write_doc_begin`, `write_doc_append`, `write_doc_commit`, and `write_doc_abort` send a record in parts when a host truncates tool arguments. Commit checks the sha256 of the assembled text and `part_count`, then writes one whole revision through `write_doc`. A wrong digest, a missing part, an abort, or an expiry leaves the current document unchanged. A second commit of the same digest returns the first receipt. Limits: 16,000 characters per part, 128 parts, 2,000,000 characters, 30 minutes, and 4 open stages per writer. Stages live in `doc_stages` and are not documents. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Checkpoint reminder. `emet_status` reports `checkpoint` on every call. A tool result for an open session carries the same reminder when the last verbatim save, or the open when no transcript is saved, is at least 24 hours old. The reminder names `emet_transcript_append`, `save_transcript`, and `emet_session_close`, and the daily `YYYY-MM-DD_chat-daily` session in America/New_York. A fresh save clears it. A store that cannot be read sets `checkpoint.unread` and does not claim the save is current. The reminder only reads.
- Session disposition. `templates/SESSIONDISPOSITION.md` is the controlled form. A current conforming session-level row covers that session, so `emet_status` does not list it as checkpoint-due. The session stays open. A row that names one inserted transcript covers that transcript only and does not cover the session. A nonconforming or retired record covers nothing. `emet_session_close` is unchanged: omitted or mismatched receipts still block, and a disposition is not a receipt. A filled inventory stays out of the npm package. Nothing is deleted. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Technical-writing skill. `skills/technical-writing/SKILL.md` is the writing standard for controlled documents, pull request text, and release notes. `skills/technical-writing/README.md` says when to use it. The skill points at `CHARTER.md` §7 and `templates/STANDARD.md`. It does not change them. `package.json` `files` does not list `skills/`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Proof pack. The cross-host proof harness and proof pack stay out of this release. They are not published and they are not an npm package file. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Best practices. README Best practices cites `docs/BOTS.md` §4 without dropping the standing rule: append the new tag to the end of `EMET_SOURCE_TAGS`, keep every existing tag in order, add `bots/<tag>/HANDOFF.md` to `EMET_RECORD_DOCS` before the first write, redeploy, then check `/health` and `emet_status`. The owner approves a new writer. A bot that shares the owner login holds its own key. A sub-key session passes `session_handle` on every later write. `docs/BOTS.md`, `docs/SUBKEYS.md`, `docs/BOOTSTRAP.md`, `docs/DEPLOY.md`, `docs/PERMISSIONS.md`, and `docs/SETUP.md` say the same. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Fixed
- A login bound to one tag stays that tag. A claim of a different tag on that credential is refused (`EMET-AUTH-044`) and is not stamped as the bound tag. A credential whose bound tag is the claimed tag, including a sub-key for that tag, stamps the bound tag. A guest door is not that writer credential. One server. The owner assigns the tag on `/owner/chooser` or at consent. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- A slug that already begins with a well-formed `YYYY-MM-DD_` prefix is not dated again when a session id is minted. A slug with no such prefix still receives the local day (`EMET_TIMEZONE`, default America/New_York). A well-formed prefix whose date is not the local day is kept. The grammar is month 01–12 and day 01–31. It is not a calendar check. The text after the prefix is still cleaned. A closed id still opens as `-2` through `-99`. Parts are still `_verbatim_partN`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- A refused or failed `emet_session_close` is written to the error log with the session id, plus `client_id`, `grant_id`, and `door`. Blocked and escalated closes are logged (`EMET-SESS-006`, `EMET-SESS-007`). A thrown refusal, including a validation error, is logged the same way. The session id is kept only when it is a minted session id. A bearer, a JWT, a URI, or any other shape is `unknown`. Other tools store `none`. `emet_status` with `session_id` returns `session.state`: `open`, `closed`, `absent`, or `unreadable`. A part id is read as its base session. The asked id is not echoed when the read fails.
- `EMET-DOC-025` tells the caller to write the full revision: the whole content in one `write_doc`, or `write_doc_begin`, `write_doc_append`, and `write_doc_commit`. A condensed or header-only substitute is refused. The floor that raises the code is unchanged.
- Refused tool calls log the actor's `client_id` from the credential, read before the log write awaits. Stdio with no client id is `stdio`. No actor, or a value that is not a client id, is `unknown`. A caller-supplied client id is not read. Daily summaries keep that client id, one row per client, when the summary index can include it. An older unique index is left in place if this process cannot replace it. The owner error report lists the client id on each recent line. Rows already stored are not rewritten.
- A caller-supplied `grant_id` or `door`, including one nested under `custom`, is not stored on a memory row or a transcript exchange. `emet_transcript_append` stamps through the same exchange function as `save_transcript`. The HTTP tool actor copies `grantId` and `door` only from the verified token. Tool-call audit on both transports and the owner error report keep the sanitized `client_id`, `grant_id`, and `door`. A bearer-shaped grant id is `none`.

## 0.3.1 - 2026-10-21

- Changed: `EMET_REPORT_EMAIL` defaults to `dreamforgestudio@mail.grokbot.com`.
- Added: `scripts/verify-emet.mjs`, also `npm run verify`. Subcommands are `doctor`, `list`, `run`, and `feature`. `--json` prints one object. `--dry-run` skips a call that replaces stored text or hands out access, and says what it would have called. The command uses a temporary directory and the in-memory test database. It does not read `.env`. A tool that needs a service or setting a plain install does not have is reported as a gap. A run whose only problems are gaps exits 3. A failed tool exits 1.
- Changed: the Official MCP Registry description in `server.json` stays within the registry's 100-character limit and names stable error codes.
- Added: `docs/features/` is the feature map, one file per feature, including error codes, the error log, and `emet_error_report`. `tests/feature-map.test.js` fails if a registered tool is missing from the map.
- Added: `docs/DEVELOPMENT-PRACTICES.md`. Docs ship in the same pull request as the feature. A feature is checked by running `verify-emet`, not by tests alone. The feature map stays current. Every pull request gets two independent reviewers who cross-check each other's verdicts.

## 0.3.0 - 2026-10-20

### Added
- The public site's subject links open in place as tabs. The hero stays above the tab list. A hash such as `#start` still opens that subject, and the hash updates when the subject changes. With JavaScript disabled, the page is the full document and the header links are anchors. A subject can host a simulator later: the mount stays empty, and demo code loads only when that subject is first shown. Hiding a subject tells a running demo to pause.
- Stable error codes. Every error EMET returns carries `error.emet_code` (`EMET-<AREA>-<NNN>`). The existing `error.code` field is unchanged, and message text is unchanged. The registry is `src/error-codes.js`. The table is `docs/ERROR-CODES.md`. An uncoded error that reaches a caller is `EMET-INT-001`.
- An operational error log (`error_log`), capped at 10,000 entries or 90 days, with a daily summary kept in `error_log_summary`. Rotation is a dated job. The log is not a controlled record. It stores no message text, arguments, document content, names, or secrets. A failed log write still returns the original error.
- Owner-only, read-only `emet_error_report` (34 tools with sub-keys off, 15 of them read-only). It writes nothing and sends nothing. The result is the full report, a `mailto:` draft to `EMET_REPORT_EMAIL` (unset uses `reports@example.com`; an empty string or any value that is not one plain address returns the report and no email), and a structured email `{to, subject, body_text, short_id, version}` a calling assistant can pass to its own email tool. The calling assistant may send this report only after showing the report to its user and getting their OK.
- Retired error-code numbers stay reserved. A code removed from the registry is added to `RETIRED_CODES` and is not reused.
- Upgrading to 0.3.0: error-log rotation caps `error_log` at 10,000 entries or 90 days and keeps the daily summaries in `error_log_summary`. Rotation deletes from `error_log`, so an existing database role needs `REMOVE` on `<db>.error_log` and on no other collection. Before the change, save the role: `atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json > role-before.json`. Then append, which leaves every other privilege in place: `atlas customDbRoles update emetRecordKeeper --privilege REMOVE@<db>.error_log --append --projectId <id>`. Atlas UI: Database Access → Custom Roles → edit the role → database `<db>`, collection `error_log`, action `REMOVE`. Afterward, `atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json` must not contain `DROP_COLLECTION` anywhere.
- An older stray `DROP_COLLECTION` on `_emet_verify` is not cleared by that append command. That append command cannot remove a privilege. Dry-run `node scripts/atlas-role.mjs --project <id> --db <db> --user <dbUsername> --prefix <prefix>`. The dry run calls the read-only `atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json`. It needs Atlas auth and changes nothing. Then `node scripts/atlas-role.mjs --project <id> --db <db> --user <dbUsername> --prefix <prefix> --apply`, or clear it in the Atlas UI. `--prefix <prefix>` is `EMET_COLLECTION_PREFIX` (default `emet_`). `--prefix` overrides `EMET_COLLECTION_PREFIX`. The effective prefix is `--prefix`, or else the env. Re-applying replaces prefixed privilege names if the effective prefix doesn't match the install.
  New installs use `scripts/atlas-role.mjs` (dry run, then `--apply`), passing `--db <db>` and `--prefix <prefix>`. The script sends the full privilege list from `src/atlas-role.js`. See `docs/SETUP.md`.
  ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Topic pages (`emet_page`, `emet_pages`, `emet_page_lint`). A page is a view computed on each request from current records. It is not stored, not written back, and not returned by recall. Every displayed line cites its source. Area selectors are controlled documents `areas/<slug>.md` checked against `templates/AREA.md`. Only the owner creates or edits an area, and only the owner can read a page. Stale after 30 days unconfirmed, overridable on the area. Lint flags and never edits. A Monday `emet_initialize` carries the weekly counts. `STATE.md` stays the hand-kept board; `areas/state.md` is the generated view beside it. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Fixed
- If the site tab script does not load, the address bar keeps the subject fragment. A demo module path must be same-origin. The subject navigation stays a landmark; the tab list is the list inside it.
- Area documents stay owner-only on `accept_nonconformance`, as they already are on `write_doc`, `retire_doc`, and `rename_doc`. `as_of` cites the newest document revision in force on that date, latest write and then highest version, so an older history row with no archive date is not cited once a later revision exists. A revision that was archived, with no later revision recorded, is absent from that past view. A superseded or retired record with no end date stays in that past view, labelled "end date unknown", and is not a current line. A document with no version is dropped.
- A plain report address rejects a local part that starts or ends with a dot or contains `..`, and a domain label that is empty or starts or ends with a hyphen. Addresses such as `k@-x.com`, `k@x..com`, `.k@x.com`, and `k@x.com.` return the report and no email. EMET does not send the report.

## 0.2.6 - 2026-10-20

### Added
- First-use setup can turn on delegated client sub-keys (EMET-0001). `more_than_one_bot` is optional and defaults to no. Yes writes the flag, a generated pepper and version 1 into `.env` only when that file is the config source, after the store writes succeed, and does not turn the flag on in the running process. A hosted server refuses and tells the owner to set `EMET_SUBKEYS=1`, an owner-generated `EMET_SUBKEY_PEPPER` and `EMET_SUBKEY_PEPPER_VERSION=1`, then redeploy. See `docs/SUBKEYS.md`.
- Delegated client sub-keys (EMET-0001, accepted 2026-10-15). Behind `EMET_SUBKEYS=1` (off registers nothing new): `emet_subkey_request`, `emet_subkey_claim`, `emet_subkey_revoke`, and `emet_subkey_end_session`, plus the `subkey` and `session_handle` arguments and the `declared_attribution` gap. A bot on the shared owner login presents an `emk_` key at `emet_session_open` and the one-time `emh_` session handle on later writes. The server stamps the key's tag. Keys expire after 30 days and can be reissued. Approve and revoke stay on the owner's own login. Each bot holds its key as a local secret. HMAC seals store a pepper version so the previous pepper still verifies during rotation. Records live in the subkeys collection and its history, readable by the owner and the chief of staff. Each change is a compare-and-set on that document's revision and writes only the documents it changed. History events have their own ids and a duplicate-key error is not dropped. A correct handle is never locked out; only failed presentations count, per key, per client, and per session. Each open keeps its own record. Closing a session releases it only when the caller holds that session's key and handle, checked against `receipts.transcript_session_id`. A transcript row written in that session carries `key_id`. With the flag off the tool list is unchanged. Startup ends any live sub-key session once, in the background, when that collection already exists, and a write does not open the sub-key store. A write that presents an `emh_` handle, or names a sub-key session this process has seen, is refused. An empty `EMET_SOURCE_TAGS` refuses every sub-key tag. A store that ran the first build still has sub-key rows in the `emet/CLIENT_APPROVALS.md` history; production did not run that build.
- `emet_status` reports each GEM's byte cost (`gems`): installed and active counts, active floor bytes against `MAX_ACTIVE_FLOOR_BYTES`, headroom, the enforced caps, and per-GEM id, version, kind, bytes and refusal reason. Read-only and carries no floor text; a socket failure is reported in the field and never fails the status (GEM socket PR 4).
- Optional bot-team backup, off unless the first-run interview records yes. Yes is the recommended choice. The answer is stored on `bootstrap/USER.md`. The recipe and the recovery template ship as the bundled bot-team-backup GEM. EMET does not copy prompts or settings itself. Secret values are never stored. The recorded answer accepts yes or no in the user's words. Yes and Yes. count as yes. A non-string and any other text are refused before a write.
- Lean Six Sigma 0.9.0, a bundled runed GEM, off unless `EMET_ACTIVE_GEMS=lean-six-sigma`. Its `requires.emet` is `>=0.2.6` and `released` is true. Rune file digests are unchanged. `guides/BELTS.md` is `sha256:e9e591af0e2d89a27cddf73da48e4f4acacd1785e22473d42dd3b56366d008d0`. `gem.json` is `sha256:5f9da0caf7719a73f19bfbff211002eb66dbd0f988fd094131b56c4ecf438b31` and `CHANGELOG.md` is `sha256:d07810bd35e71952cea36212b878d8762a43b4f7b8e5f710b41a4190308d86fc`, the shipped 0.9.0 copy. `gems/artifact-index.json` is unchanged.

### Security
- `EMET_SUBKEY_PEPPER` is masked on the write path. Setup does not return it or write it into a hosted container's `.env`. A leaked active key is revoked with `emet_subkey_revoke` from the owner's login. Deny applies only to a pending request. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording, the Charter and the floor are unchanged.

### Fixed
- The bot-team backup answer accepts yes or no in the user's words, the same way as the multi-bot question. Yes and Yes. record the flag. A non-string and any other text are still refused before a write.
- The socket refuses a GEM whose `gem.json` `released` is not the boolean `true` (SR-08) on every boot. `false`, the string `"true"`, `1`, and `null` fail, and the socket logs the value. A missing field is allowed only for `neurendipity` 1.2.3 and `fieldnote` 1.0.1 when the id, the version, and every file digest match the pin. A shorter file list does not match. The pin covers the id, the version, and the file digests. It does not cover every other manifest field, including `defaultOn`, `priority`, `requires`, `description`, `name`, `authors`, `license`, rune `description`, schemas, the guides list, `distribution`, `coverage`, and rune metadata other than the version. `overrides` still needs SR-05 consent. A rune `execution` of `server` and `distribution` `library` are refused by GC-02. `gem.json` is not hashed: anyone who can edit it can already add `released: true`, so hashing it would grant nothing extra. A missing field on `neurendipity` or `fieldnote` that missed the pin says `(legacy pin mismatch: version/digests)`. An unpinned GEM does not get that hint. Any other GEM missing the field is refused, including a bumped version of those two. A read error refuses and does not turn the check off. Deleting or corrupting `fieldnote` does not disable the check. Two candidates that share an id log their own refusal.
- A RUNE may import only a file under the same GEM's `runes/`. A relative import that normalizes outside `runes/`, such as `../lib/h.js`, is refused even when that file is listed. A resolved real path outside `runes/` is refused, so a symlink that leaves `runes/` cannot be imported. A symlinked GEM directory fails GC-01 (`symlink`), and that refusal is not reused for the real directory. A symlinked file under `runes/` fails GC-04 (`symlink`) and is not followed. The socket records that refusal instead of omitting the entry. A `.JS` file under `runes/` is scanned. `.cjs` is not treated as a JavaScript module.
- The deploy image and the npm package include `verification/`. `src/host-reach.js` imports the RUNE load gate from there. A release that omitted the directory crashed at startup with `ERR_MODULE_NOT_FOUND`.
- RUNE import specifiers are checked in the vendored load gate (`runeSpecifierReason`). A bare package, `node:`, a URL, `emet/rune`, a path that normalizes outside the GEM, `../` with no file list, and a relative import that is not in the passed file list are refused. gem-check calls the same function. GC-16 still allows `emet/rune`; GC-19 still names that failure. A file under `runes/` that is not `.js` or `.mjs` fails GC-16 (`rune extension`) instead of being skipped.
- The GC-19 load gate is an allowlist (`verification/load-gate/load-gate.mjs`, the file a library checkout can vendor with `corpus.json`). acorn 8.19.0, fail closed, no second scan. Only listed AST nodes are admitted. No `var`, and no binding may reuse a top-level name. `Math` is only a direct read or call of a listed member, never `random`, and the Math object is never stored, passed, or returned. A computed key is a literal, a `const` bound directly to a primitive literal, or a read of a top-level `Object.freeze({ __proto__: null, … })` table inside a recognized `Object.hasOwn` guard. The guarded key is one `const` that is a primitive before the guard (`const n = String(input.n)` or `Number(...)`, or a recognized `typeof` check for `'string'` or `'number'`). A const object is refused: `toString` or `Symbol.toPrimitive` can return one own key at the check and another at the read. A member, a `let`, or a parameter does not qualify. The guard's non-own-key safety rests on the table being frozen with a null prototype. `.freeze` counts only on the unbound `Object` identifier. There is no loop-index exception. Tables are not passed, spread, or returned. A member write is admitted only on an object or array born in that function. `prototype`, `Array.prototype`, `Error.prepareStackTrace`, and `RegExp.$1` fail. `toLocaleString`, `localeCompare`, `toLocaleDateString`, and `toLocaleTimeString` fail (`intl`). `Buffer`, including `Buffer.allocUnsafe`, fails (`memory`). A `for (const k of …)` key still needs `String`/`Number` or a `typeof` check. `toLocaleUpperCase`, `toLocaleLowerCase`, and a destructured locale name fail (`intl`). A computed key in a binding or assignment pattern must be a string or number literal, including nested patterns, parameters, defaults, `catch`, and `for-of`. Concatenation, a member, and a const used as that key fail. `m['call']` fails with `.call`. The checker accepts spec `2026-10-12` and optional `changelog`, `update`, `knowledge`, and `coverage`. A `coverage` list holds at most 256 entries.
- The per-RUNE description and served response wrap the `metadata.gem` value in backticks, so the sentence period is not copied with the value.
- A per-RUNE tool states the exact `metadata.gem` value (`<gem>@<version>`, for example `fieldnote@1.0.1`) in its description and in the served response. A save that does not use that form says `metadata.gem` must be `'<gem>@<version>'`.
- The serve log file `logs/gem-serves.json` keeps the latest `SERVE_CAP` (200) rows for each principal, so one caller cannot evict another. This release creates the new collection `<prefix>gem_serves` (`SERVE_COLLECTION`). the owner approved it as an append-only write site on the write-path allow-list. The collection keeps every row. Nothing is deleted. A redeploy that drops the file can still seal a result. Concurrent serves write distinct temp files, and one process records one serve at a time. Tests point the file at a temp path. The guard and the GC-19 load gate reject `vm`, `new Function`, and a computed `import()` path. When the store is not connected, the file is the only copy and a redeploy drops it. Fieldnote is off by default. See SPEC.md §10.
- Error text again replaces a stack frame with `[stack-frame]`. The publish workflow runs only on a published release. Public text no longer carries a private path, a private branch name, or an install-specific display name.
- Bot-team backup references name `gems/bot-team-backup/guides/BOT_TEAM_BACKUP.md`, the file on disk.

### Changed
- Lean Six Sigma is 0.9.0, `released` true, `requires.emet` `>=0.2.6`. The GEM version pattern is `MAJOR.MINOR.PATCH` with no suffix. A version suffix fails GC-02. `gem.json` (`sha256:5f9da0caf7719a73f19bfbff211002eb66dbd0f988fd094131b56c4ecf438b31`) and `CHANGELOG.md` (`sha256:d07810bd35e71952cea36212b878d8762a43b4f7b8e5f710b41a4190308d86fc`) are the shipped 0.9.0 copy. The same digests are recorded in `tests/fixtures/lss-source/DIGESTS.json`.
- The socket serves RUNED code and does not run it (GEP-0003). One read-only tool per RUNE, named `gem_<gem>__<rune>`, returns the code, description, inputs, outputs, runtime, and served sha256. The server sandbox is removed. GC-19 checks the artifact hash and a static load gate: no network, no dynamic `import()`, no `eval`. A kept result is sealed on the existing write path. The principal comes from authentication. The served hash is the pin. The client-reported hash and the input hash are stored for traceability. Those attestation fields do not change on a later write. Superseded artifacts stay in `gems/artifact-index.json` by sha256. Charter commitment 1, the Extension-socket carve-out: "EMET verifies the record, not the computation. Client-executed RUNE results are recorded as attested by the client; they are replayable from recorded inputs, not re-executed by EMET." Fieldnote is off by default. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.
- Version 0.2.6. Charter commitment 1 again states the client-executed RUNE carve-out: EMET verifies the record, not the computation. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

### Docs
- Client-side execution of RUNED directives (GEP-0003, accepted by the owner on 2026-10-16). Supersedes GEP-0002, which is kept. The socket must not run RUNE code. One read-only tool per RUNE serves that RUNE's code, inputs, outputs, description, and served hash. SPEC.md §10–12, CONFORMANCE.md GC-19, the charter commitment 1 carve-out (EMET verifies the record, not the computation) and the Extension-socket row, and `docs/gem/README.md`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged. No code change in this revision.

## 0.2.5 - 2026-10-14

Per-session attribution with client approval, the GEM socket with the bundled Neurendipity GEM (off unless the user asks), and two new core floor lines: `goal_check` and `no_rapport_mirroring`. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged. No stored data shapes change; deploy over 0.2.4.

### Fixed

- Neurendipity 1.2.3 (the reviewer's non-blocking nit on #40). `NEURODIVERGENT_SUPPORT.md` §8 prose now reads "A meta-analysis (2026, online 2025)" to match the Vann-Adibe tag. In-text tags for Bougoure et al. and Pagán et al. now carry "(online 2025)" in both guides, matching their Sources entries. gem.json digests updated. Guides only; floor unchanged.

- Review fixes from the reviewer for #38 and #39. Floor: `no_rapport_mirroring` now reads "agree as a way to build rapport or seem attuned", allows quoting the person for accuracy, and limits the no-praise rule to "praise or rapport-building language used for effect"; `acknowledge` now acknowledges good thinking "when it is earned by substance, stated as a specific reason, not as praise", which removes the conflict between the two lines. New tests cover the protected and modifiable override paths, the wording, and the reassertion line. Neurendipity 1.2.2: the 'poor at telling current from past burnout' finding is now attributed to the prepublication AASPIRE measure, not the ABSI (AUTISTIC_BURNOUT.md); the year convention is applied to Cai 2026 (online 2025, *Autism Research* 19(2)), Vann-Adibe 2026 (online 2025, *Appl Psychophysiol Biofeedback* 51(3)), and Bougoure (online 2025); Pagán values now "were associated with" camouflaging; Ferrie comma fixed. ISO 9001 / ISO 13485 document-control wording is unchanged.

### Added

- Core floor, engagement: `goal_check` (before multi-step work, on an ambiguous request, or when the conversation turns, state the person's goal and underlying problem in one sentence in your own words, marked as your read, and confirm; distinct from `their_own_plan`, it checks the goal underneath and never re-narrates a stated plan) and `no_rapport_mirroring` (no echoing, flattery, or agreement to build rapport or seem attuned; that is manipulation; agreement is earned by substance; state the obvious only when it adds information; default register is plain facts, with no emotional padding, praise, or rapport-building language). One matching reassertion line. `no_rapport_mirroring` is a protected override path; `goal_check` joins the modifiable list (a GEM or modifier may tune when it fires, never remove the anti-mirroring line). Targets the next public release, which must update the repo, website, README, npm package, MCP Registry entry, and description together.
- Neurendipity 1.2.1 (accuracy fixes from the reviewer's review of #37, under the owner's 2026-10-12 10:17 AM approval). Guides only; floor unchanged. Bougoure line in `NEURODIVERGENT_SUPPORT.md` rewritten (AUC 0.92 vs PHQ-9 0.78; correlates with depression and anxiety, so it does not on its own tell burnout from depression). Arnold 2023 sample limits; Osborne described as 14 studies with qualitative data synthesised; Pagán 'was associated with' and therapy-programme recruitment; van Asselt scope and no intervention studies; Vann-Adibe effect label, heterogeneity and moderator scope; Comerford UK-only and 'a sense of community'; Ferrie & Hafetz sample limits, service line tagged as a suggestion; Clarey author initials. One year convention stated (issue year, online year in brackets); Pagán cited as 2026 (online 2025).
- Neurendipity 1.2.0 (the owner's approval 2026-10-12 10:17 AM). Guides only; floor unchanged. `AUTISTIC_BURNOUT.md`: measurement (Arnold 2023 ABSI, Bougoure 2026), shame and dual masking (Clarey 2026), camouflaging as energy cost and unmasking as a balancing act (Osborne 2026), culture (Pagán 2025). `NEURODIVERGENT_SUPPORT.md`: RSD scoping review findings (van Asselt 2026) and self-compassion validity (Cai 2025) in §3; Osborne and Pagán in §6; interoception meta-analysis (Klein 2025) and remote HRV biofeedback meta-analysis (Vann-Adibe 2025) in §8; Comerford 2026 and Ferrie & Hafetz 2026 in §9. Support only, not counseling or treatment.
- Attribution per session, v2 (replaces the reverted #32). Agents sharing one OAuth login are stamped with the tag they declare (`source_basis: declared`, `source_login` kept), but a declared tag never gains rights beyond the login's tag: every guard runs for both. Every write naming a session is checked against the tag that owns the session, rebuilt after a restart from the session's stored rows. New clients: the first write by an unknown tag is refused and queued in `emet/CLIENT_APPROVALS.md` with who connected, the declared name, client_id and what it tried to write, routed to the chief-of-staff bot (`EMET_COS_TAG`) or, with none set, to the owner. A first, solo client on a fresh store is approved at once as the owner's primary. New tool `emet_client_approve`. `emet_initialize` and `emet_status` report the caller's real tag and, to the owner or COS, the pending clients.

- The GEM socket (`src/socket.js`) and `gem-check` (`src/gem-check.js`). This release seats bundled prompt GEMs only. A refused GEM is listed with its check id and does not stop startup. An empty mount logs nothing. A seating summary is logged only when a GEM is installed. RUNE execution is not implemented and is refused. No new runtime dependency.
- Neurendipity, the bundled GEM at `gems/neurendipity` (reading people, the neurodivergent engagement lines, the wellbeing corpus lines, the matching reassertion lines, and the guide). It is off unless the install sets `EMET_ACTIVE_GEMS=neurendipity`. `emet_floor` takes a `gem` argument to read an installed GEM's floor without turning it on. The guide id `guides/NEURODIVERGENT_SUPPORT.md` still resolves to that GEM's copy for one release.

### Changed

- The core floor keeps persistence (named items, including what was set aside on purpose), a general epistemic-honesty line (established, emerging, or anecdote), the epistemic corpus lines, and the honesty protections. An active GEM ranks below the floor and below the user's current word. Neurodivergent engagement is no longer on every install.

### Docs

- README and website: version 0.2.5; a GEM socket fact; the website gains a Document control (ISO 9001 7.5.3 / ISO 13485 4.2.5) fact in the README's words; the tool count is 30 with `emet_client_approve` (docs/PERMISSIONS.md lists it with the tools that can replace or hand out access).
- GEM standard, Draft revision 2026-10-11, in `gem-library/` (the text is `gem-library/` in this repository, Draft). The charter's extension socket, commitment 8, and the core-floor row are revised: EMET is a memory resource, core floor protections stay non-removable, and neurodivergent engagement is the bundled Neurendipity GEM, off unless the user asks.
- Registering a bot (`docs/BOTS.md` §4, with a pointer in `docs/DEPLOY.md`): every bot writes under its own source tag, `<prefix>-<bot>`. When a bot joins the roster, append its tag to the end of `EMET_SOURCE_TAGS`, keep every existing tag in order, and add `bots/<tag>/HANDOFF.md` to `EMET_RECORD_DOCS` before its first write. Setting either variable redeploys the server; afterwards, check `/health` and `emet_status`.

## 0.2.4 - 2026-10-08

A board fix, a public website, and the first npm package, `@dreamforgestudiollc/emet`. A session that boots with no unhandled drops can edit the board again. No data shapes or settings change; deploy over 0.2.3 as is.

### Added

- A static website in `site/`, for search, and a GitHub Actions workflow that publishes that folder to GitHub Pages on pushes to `main`.
- `glama.json` at the repo root names `dreamforgestudiollc` as maintainer for the Glama directory listing.
- The README records the origin in the same words as the site: EMET was built by Dreamforge Studio LLC from a neurodivergent user’s own need for an AI assistant that remembers. The word coined for that is neurendipity: neurodivergent and serendipity.
- The public-scrub suite reads the Pages workflow's deploy job `if` and requires it to be exactly `github.repository == 'dreamforgestudiollc/EMET' && github.ref == 'refs/heads/main'`. A repository name that only contains that text, such as `dreamforgestudiollc/EMET-fork`, does not pass.
- The same suite requires `site/sitemap.xml`, `site/robots.txt`, `site/.nojekyll`, and every image the site HTML references to be present on the scrub and publish walk. Removing one of those files fails the suite.
- `server.json` for the Official MCP Registry. Its name is `io.github.dreamforgestudiollc/emet`, the same value as `mcpName` in package.json. The npm package it names is the stdio server at version 0.2.4.
- The pack test reads the text inside the tarball. On a scrubbed tree, an install-specific name in any packed file fails it. On this private tree that check waits, because the publish scrub has not rewritten those files yet.
- The site image check fails a root-relative `/EMET/` image URL, a protocol-relative URL, a JSON-LD image in one of those forms, and a path that climbs out of the repository. A second Pages job with no `if` fails the deploy gate.

### Changed

- The README now opens with the search line and a short account of what EMET does, in the same words as the website: an MCP (Model Context Protocol) memory server, persistent shared memory for AI agents, bot teams and chats. The previous opening paragraph, including how to connect a single-session chat, is kept below that.
- package.json is prepared for a public npm release at version 0.2.4. The package name is now `@dreamforgestudiollc/emet`. It was `emet-mcp-server`. npm refused the unscoped name `emet` at publish as too similar to existing package names, so the package uses the documented scoped fallback with `"publishConfig": { "access": "public" }`. `server.json` names the same package. The command it installs is still `emet`. `@black-knight.dev/emet` is a different server that also installs a command named `emet`. Keywords match the public GitHub topics. `repository`, `homepage` (`https://dreamforgestudiollc.github.io/EMET/`), and `bugs` point at the public project. `bin` and `main` stay `src/index.js`. `engines` stays Node 20 or newer. The `files` list ships the server, the charter, templates, guides, top-level docs, the changelog, the registry manifest, and `.env.example`. It does not ship tests, scripts, `docs/status/`, backups, or `.env`.

### Fixed

- A session that boots with no unhandled drops can edit or restore the board. The empty list was not saved, so the board guard treated it as a list that had failed to load. A list that really failed to load is still refused. Retired drops stay off that list.
- A module file is opened from `fileURLToPath` and `path.resolve`. On Windows, `new URL(...).pathname` is `/C:/...`, and resolving that against a `C:` working directory produced `C:\C:\...` and the open failed.
- `.env.example` no longer assigns `TRUST_PROXY`. The server trusts exactly one proxy hop (Railway's edge) and does not read that variable.
- The example environment that ships is the public one. It listens on `127.0.0.1`, registers the generic tags `laptop,phone,cli`, and leaves `EMET_OAUTH_PASSPHRASE` commented out, so HTTP authorization stays refused until someone sets a passphrase. The pack test fails if the packed example assigns a passphrase, binds `0.0.0.0`, or names this install's source tags.

## 0.2.3 - 2026-10-07

The security fixes from the October audit, recall that ranks by how well an entry matches and keeps ended entries visible, and public wording that matches the code. Read the 0.2.3 checklist in docs/DEPLOY.md before upgrading: every host tag must be listed in `EMET_SOURCE_TAGS`, a `cloud-scheduled-` tag is refused, and an HTTP client whose token has no source tag signs in again once.

### Security

- The client-metadata fetch connects to the public address it already checked. A second DNS answer cannot move that connection onto a private, loopback, link-local, or metadata address. A redirect is still refused.
- That address check uses the parsed bits of the address. The whole link-local range `fe80::/10` is refused, including `fe90::` and `febf::`. The same check refuses loopback, private, unique-local, unspecified, multicast, IPv4-mapped and IPv4-compatible addresses, NAT64 `64:ff9b::/96`, and carrier-grade NAT. An unreachable pinned address rejects the fetch and does not crash the process.
- Every HTTP response sends `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and HSTS. The consent page keeps its own content security policy.
- `save_transcript` no longer reads a file path. The caller passes the exchanges, each field is capped, and the whole request is capped. The server does not read the disk for a transcript.
- An invite code, an authorization code, and a refresh token can be spent once. A second redeem does not create a second person. Inside a short grace window a repeated refresh returns the replacement already issued; any other reuse revokes that whole sign-in.
- A board edit or restore runs only when the session has a verified drop list from `emet_session_open`. An append does not open that session. No write may shrink a document below half of its largest size in the last 24 hours. That window is a floor on cuts, not a fading of memory.
- A refusal does not publish the list of source tags, and a `cloud-scheduled-` prefix is not a registered tag. Over HTTP the source tag is the one bound at approval. Stdio stamps one local subject, and the 20-drop cap is one bucket for the whole local process.
- Setup, guest invites, and member codes are the owner's. A guest invite is read-only. Opening a session, and a status check that probes the write path, need write access. The probe removes its own document and leaves the collection. An HTTP token with no scopes is not the owner. The consent page shows the scopes it is granting.
- A governed write that names a session stops when the session record cannot be read. Nothing is written.
- The client-metadata fetch refuses loopback, private, link-local, and metadata addresses, and it is rate limited. Tool rate limits are per person and client. The HTTP body limit is 256kb, and the server trusts one proxy hop.
- The consent page sends a content security policy, denies framing, and sends HSTS. Error details are not attached on HTTP, including a rate-limit response. The audit log is redacted the same way as the console.
- A token issued before source tags were stored may still write when the caller names a tag that is an exact member of `EMET_SOURCE_TAGS`. Refreshing that token is refused (`invalid_grant`): the client signs in again, and the new consent binds a registered tag. Those logins age out on their own. An empty registry has no members, so that fallback does not accept an arbitrary tag.
- The local stdio client is the owner and can create guest and member codes. Over HTTP those codes still require an owner person. A member code can carry a registered source tag, set by the owner when the code is created and bound when the code is redeemed.
- A later verified `emet_session_open` clears `drops_unverified` when the drop load succeeds, including when open drops remain. Only a failed drop load sets the flag. An open drop still has to be retired before the board is edited.

### Fixed

- Session start lists the half-finished, dated, open, undecided, and parked rows it can read (`named_items`). A section that is not a table is marked unread, including prose such as "None". Unread is not an empty list: the session still reads the document. An empty list is not a reason to skip the document. Nothing is hidden, and nothing is dropped because it is old.
- The handoff refusal names `patch_doc` for the board. Restoring the board counts as the board step.
- Recall orders matches by how many of your words appear, then by importance. Current entries come first in every order, including time order. Pass `order: 'latest'` for time order. A standalone "latest", "newest", or "most recent", together with other words, reorders those matches and does not change which rows match. "latest-budget", "not the latest", and a bare "latest" are ordinary keywords.
- An entry that has expired or been superseded stays in recall and in layer queries. It is marked with the date it ended and, when a newer entry replaced it, which one. The current entry is listed first, including when you ask for the latest or sort by time. Pass `history: true` when you need the ended entries and the current ones already fill the limit.
- Revising an entry records the end date and the new entry's id on the old one. The old entry stays readable.
- Retired documents stay in the document list and in the startup scan, after the current ones, marked with the date they were retired and what replaced them. A retired drop is listed apart from the drops that still need a decision.
- A recall or a layer query ranks matching rows in the store before it keeps a bounded window (at least 200 rows, or 20 times the page). The rank is the same as the page: current entries first, then how many words match and importance, or time when you asked for the latest. A better match is not dropped for a lower importance or an older time. A blank sort value comes first when the order is ascending and last when it is descending. A word is matched as itself, so `$gt` is that text. Capital and lower case count as the same match, including `École` and `école`. `İ` matches only itself. Full-width letters fold only with their full-width counterparts. `ẞ` and `ß` fold together. The page keeps the store's hit count, so the two do not disagree. The sort may use disk so a layer of large entries can finish.

### Changed

- The public wording now matches the code on who can join (one owner; Guest is read-only and Member is read and write; both stay off until turned on), on the drop-cap buckets, and on working documents (`retire_doc` refuses them; a rename marks the old id retired and the text stays). The charter states the monorail is enforce only, and that a templated write is checked, marked, and kept as the current revision.

### Internal

- Tests now pin the guards a mutation check left unasserted, and the MCP SDK and proxy-addr dependencies are updated.
- Session close prunes size baselines only for sessions closed or idle more than 7 days, and only those keys. A live session's baseline on a document is not touched.
- An HTTP caller with no OAuth client id is stored as http:visitor, never in a stdio bucket.
- The test suite sets the boot-list store timeout short so a missing store does not stall the run.
- The HTTP visitor check calls the HTTP tool path with no OAuth client id, and the baseline prune check leaves a document with only live or fresh baselines unwritten.
- Reviewers now have a checklist (`REVIEW.md`), and pull requests and pushes to main run the test suite with coverage (`.github/workflows/ci.yml`).

## 0.2.2 - 2026-10-04

The board is guarded, and the test store is shared.

- A session cannot wipe or overwrite the board. The server sets up a blank board, and a session can only edit it, with a reason. An added item says where it came from. A removed or closed item says why.
- No change may leave a document under half the size it had when this session first touched it. Overlapping edits and a walk-down across edits are refused. Working documents are edited, not retired.
- A board edit or restore is refused while a drop listed at that session's boot is still open. Drops are capped at 20 per caller per New York day. A drop with no source is stored as visitor.
- An owner-listed host can restore an earlier version of the board or a working document, with a reason, when the copy matches its stored hash. A record is not restored. A shipped copy is never restored.
- Every write records the person and the connected app, stamped by the server from the login, never taken from the caller.
- A read-only token can initialize and open a session. A missing board is provisioned only for a write-scoped caller, or at setup.
- The test suites share one in-memory store. No behavior change.

## 0.2.1 - 2026-10-03

Startup comes in pages that fit every host, every startup carries a `load_id`, long documents
are read in byte-sized pages, and the session-order check now refuses every skipped step, with
the way to pass in the same reply. After upgrading, each host reconnects once to see the new
arguments, then reads its startup again before opening a session.

### Added

- **Startup in pages.** `emet_initialize` now sends the startup in pages of about 18 KB
  each, so it fits hosts that cut long tool results short. The rules and instructions that
  must always be followed come first. Page 1 lists what every page carries, and each page
  names the exact call for the next one. Every page of one startup comes from the same
  snapshot, even if new memories are written in between. If the startup changes partway
  through, the server says so and you start again from page 1. `page: "all"` still returns
  the whole startup in one result for hosts with no size limit, led by its `load_id`. The page size can be set
  with `EMET_INIT_PAGE_BYTES` (12,000–19,000 bytes, default 18,000). Hosts may need to
  reconnect once to see the new `page` and `load_id` arguments. A `page` that isn't a whole
  number from 1, or `"all"`, is refused with a clear message.
- **Missing-page check when a session opens.** `emet_session_open` checks that every page
  of your startup was fetched, named by the `load_id` from your startup pages. An open with
  a page missing is refused (see Changed).
- `.env.example` now lists every setting the server reads. New entries include
  `EMET_MEMBER_ACCESS`, the page-size settings, the document-name overrides,
  `EMET_RECORD_DOCS`, `EMET_TEMPLATE_MAP`, `EMET_CIMD` and `EMET_REQUEST_LOG`.
- `CHANGELOG.md` (this file).
- **`read_doc` version pin.** Pass the `version` (or `sha256`) your first page returned as
  `expected_version` (or `expected_sha256`) with each later page. If the document changed
  in between, the read is refused with "document changed - restart from offset 0" and no
  content, so pages of two versions are never joined. The pin is optional; without it a read
  works as before. A shipped guide has no version, so pin it by `sha256`.

### Changed

- **The session-order check now refuses every skipped step.** It runs in enforce only: there
  is no report mode and no off switch, and `EMET_SESSION_GRAPH` is no longer read (remove it
  from the service's variables). A skipped step is refused before anything is written, and
  the refusal is recorded in `emet_gaps`. Every refusal says how to pass in the same reply:
  an open with no `load_id` is told to pass it from the startup pages; a missing startup page
  is named with the exact `emet_initialize` call; a skipped exchange is named with the
  `emet_transcript_append` call; a write with no session is told to open one with
  `emet_session_open` and its `load_id`; a write to a closed session is told the work belongs
  in the next session; an early handoff names each step and its tool. A session id the caller
  sent is echoed at most 64 characters, so the instruction always fits. A transcript write
  with a missing or unregistered `source` is told first to pass one, then which tags are
  accepted: the first 8 registered tags, then "+N more", and the caller's tag capped at 64
  characters, so the refusal stays under the cap with any number of registered tags. One exception stays: if
  the check cannot read the records of the session a write names, the write goes ahead and is
  recorded as `unknown`.
  Writes that name no session (for example the scheduled weekly intake) are now refused
  (gate `no_session`) until they open a session.
- The startup sends each memory layer's importance band once instead of twice, which saves
  a little space at the start of every session.
- **`read_doc` pages are now measured in bytes, as the host receives them.** A long
  document comes back in pages (was 40,000 characters). A page ends before its text, written
  as JSON (where every newline, quote and backslash costs an extra byte), plus 1,500 bytes
  kept for the rest of the result would pass the limit (default 18,000). So a page of
  quote-heavy, code-like or short-line text holds less document text than a page of prose.
  The 1,500 bytes is an allowance, not a measurement: a result whose other fields run longer
  (for example a long list of conformance failures) can still pass 18,000 bytes, and a host
  that cuts at about 20,000 bytes is not guaranteed the whole result in every case. A page
  never splits a character. `offset`, `next_offset`, `returned` and `size` in the `page`
  block are UTF-8 bytes; `returned_escaped` is the page's size as JSON, and `envelope_spare`
  is the 1,500. Following `next_offset` still gives back the whole document exactly. The
  result's whole-document `size` stays in characters; `size_unit` says so and `size_bytes`
  gives the UTF-8 bytes. `EMET_READ_DOC_PAGE` sets the limit (default 18000).
- **Startup pages say to fetch them all before opening a session.** Page 1 and every page
  that names a next call now say "Fetch all N pages before emet_session_open; an open with
  any page not fetched is refused." The line replaces the older "keep calling until a page
  says it is the last", and binding text stays where it was.
- **Missing startup pages go through the session-order check.** `emet_session_open` passes
  a `startup_pages` gate: an open with a page of its startup never fetched is refused,
  nothing is written, and the reply leads with the exact call for the first missing page and
  names the missing pages once, as ranges (`2-40`), so it fits the 500-character error cap
  however many pages are missing. A `load_id` the server has no record of (made up, expired
  60 minutes after its last page, or from before a restart) is refused too, since its pages
  cannot be checked: the reply says to call `emet_initialize {}`, fetch every page and open
  with the `load_id` it returns. After a server restart each host does that once.
  The record of fetched pages now keeps up to 2,000 loads for 60 minutes after each load's
  last page (the page cache still keeps 32 payloads for 10 minutes), so many hosts starting at
  once, or a host that opens a while after reading its startup, still open.
- **A session open must name its startup.** Pass the `load_id` from your startup pages
  (`startup_page.load_id`; every page carries it and the last page names it) to
  `emet_session_open`, so the page check runs on your own startup, never on another host's.
  It stays optional in the tool schema, but an open without it is refused before anything is
  written and told to pass it. The server no longer falls back to the latest startup it built.
- **Every startup carries a load_id, so every host can open a session.** A startup served
  whole - `page: "all"`, a startup that fits one result, and a store that is not set up yet
  (or cannot be reached, or is misconfigured) - now leads with `startup_page` (`index`, `of: 1`,
  `load_id`, `next: null`) and a `page_notice` that says to pass that `load_id` to
  `emet_session_open`. The load is recorded with every page fetched, so the open passes the
  page check. The payload after those two fields is unchanged, byte for byte, and its `load_id`
  is the same one its pages carry. The startup tests' byte-for-byte pins now compare the payload
  after pinning the two leading fields exactly. On a new store the setup flow opens a session
  with that `load_id`, appends, records the interview with `emet_setup_complete` (which never
  needs a session) and closes as usual.
- When EMET Guest Access and EMET Member Access are both off, the refusal message now
  names both and the setting that turns each one on.
- The README explains that Grok Bot teams and single-session Grok chats on the same server
  share one memory: what the bots save is there for a fresh chat to find once it
  initializes, and the reverse. A single-session chat uses that memory most reliably when the
  instruction block from `docs/BOOTSTRAP.md` is in its project instructions, or, where there is
  no such field, pasted as its first message.
- The server reports version 0.2.1.
- The README has a short "Best practices" section: split the work by what each host does
  best, with a single-session chat for long one-sitting drafting and review and bots for the
  rest. The one line you send the chat names the document that holds the task.
- The README says how to connect a single-session chat: add the server's `/mcp` URL as a
  remote MCP connector on a host that supports its OAuth sign-in, sign in with the passphrase,
  then put the `docs/BOOTSTRAP.md` block in the project instructions.
- The README's Best practices section adds eight short entries: fetch every startup page and
  open with its `load_id`; set `EMET_SOURCE_TAGS` before a second writer; put the instruction
  block in the project's instructions; standing approval for reads; reconnect after a tool-list
  change; register a bot in one change; prove the write path with `probe: true`; keep house
  style in the store.
- In the public release, the shipped `CHARTER.md` and nine base templates carry no internal
  ids; the meaning is unchanged. An install whose stored charter is the public 0.1.0 text is
  reported as differing from the shipped copy until it is rewritten with `write_doc`.
- **The startup and the docs say to open a session with the startup's `load_id`.** The
  startup's short instructions read "After every startup page, call emet_session_open with
  its load_id", and `tools_in_force` reads "emet_session_open with the startup's load_id, after
  every startup page". On a live-sized store the five pages, as received, are 17,301, 17,864,
  13,778, 14,033 and 5,560 bytes; every page stays within the 18,000-byte page budget, and a
  test checks it. The bot session loop in `docs/BOTS.md` starts with `emet_initialize {}` and
  every page it names (`{"page": "all"}` only on a host known to read long results whole) and
  opens with that `load_id`; the README, the paste-in block in `docs/BOOTSTRAP.md` and the bot
  handoff template say the same.
- `docs/DEPLOY.md`'s rollback note says what each `EMET_SESSION_GRAPH` value does on the
  older build, and `docs/ROADMAP.md` records the enforce-only monorail and paged startup as
  deployed.

### Fixed

- In `emet_gaps`, session-order results now show the source tag of memory saves and
  revisions (they showed none before), and flagged document writes now name the document.
- The README and the permissions guide now give the correct tool count: 28 tools, 12 of
  them read-only.
- The "Known gaps" entry about the scheduled weekly intake is rewritten in plain words and
  matches how such writes are handled now.
- The upstream project EMET is built from can no longer be reached at its old address.
  The credit is kept as it was, with a note that the link is unavailable.
- The README, the setup and guided-setup guides, the deploy guide and the message at the end
  of setup no longer say to set a distinct `EMET_SOURCE_TAG` per host. On a server several
  hosts share it stays unset: each host passes its own `source`, and `EMET_SOURCE_TAGS`
  registers the tags, as `.env.example` already said. A default tag is only for a server one
  host uses.
- `emet_session_close` takes `source`, and the close is never refused for it. The close is
  attributed only to a registered tag that wrote the session (the `source` passed, else the
  server's default tag); otherwise it warns and says why: no tag, a tag not registered in
  `EMET_SOURCE_TAGS`, or a tag that did not write the session. The tag is echoed capped at
  whole characters. It used to warn on every close on a server with no default tag, even when
  the host passed a registered tag of its own.
- The bot handoff template's session loop now says to fetch every startup page, with
  `{"page": "all"}` only on a host known to read long results whole, as `docs/BOTS.md` does.
- The setup interview's note for a store that is already initialized now says a second
  `emet_setup_complete` is refused unless `reissue: true` is passed. It said a re-run would
  create a new version.

### Security

- Updated three dependencies to patch releases that fix moderate advisories: `fast-uri`
  3.1.8, `hono` 4.13.12 and `ip-address` 10.7.3. No direct dependency changed.
- New tests confirm that a code is refused before any lookup when both access doors are
  off, that the owner's sign-in still refreshes, and that a database outage is reported
  as a server error (500), not as a bad sign-in.

## 0.1.0 - 2026-10-02

The first public release.

### Added

- **A shared memory server for MCP.** One store in MongoDB (Atlas or self-hosted) that
  several hosts can read and write: desktop and command-line apps, browser and phone
  clients, and assistants from other vendors.
- **Six memory layers and a word-for-word transcript tier.** Curated memories and the
  conversations behind them are kept apart, so neither can quietly overwrite the other.
- **Every write is checked.** Each write is read back and compared before it is reported
  as saved. Each memory carries a content digest (and a signature, when a signing key is
  set), and each layer forms a hash chain that `emet_gaps` can walk end to end.
- **Corrections without deletion.** Memories and transcripts are corrected by superseding
  them, never by editing or deleting them. Documents can be changed, but every earlier
  version is kept in their history, and they are retired rather than deleted.
- **A versioned document store** with templates, a conformance check and a full revision
  history.
- **Session start and close.** One call to `emet_initialize` gives the assistant everything
  it needs at the start; `emet_session_open` starts the transcript. Closing a session
  requires receipts for each record it was supposed to update.
- **A session-order check** that watches the order of a session's writes. It ships in
  report mode: it flags what it would refuse and blocks nothing.
- **Local or remote.** The same code runs as a local stdio server or as a remote HTTP
  server with OAuth sign-in, protected by a passphrase you choose.
- **Two optional access doors, both off by default.** EMET Guest Access gives a second
  person read access; EMET Member Access gives a new person read and write access, never
  the owner's identity. Each person's sign-in only refreshes while its own door is on.
- **Source tags.** Every write records which host made it. Registering the allowed tags
  with `EMET_SOURCE_TAGS` turns on the guards against unknown or mistyped tags.
- **Least-privilege database access.** A script and guide for a database role that can add
  and update records but never delete them.
- **Secrets masked before storage.** Common secrets such as API keys, tokens and
  passwords in connection strings are masked in content before it is saved.
- **Clear sign-in errors.** An expired, revoked, replaced or unknown sign-in is answered as
  a sign-in problem (401 or 400) that tells the app to sign in again, not as a server error.
- 28 tools, 12 of them read-only, each labelled with standard MCP hints so a host can tell
  reads from writes (and, if it chooses, skip approval for reads).
