# Setting up EMET

From nothing to a working memory your assistant can use, on every device you own.

There are three stages and they must happen in order: **a database**, **a server**, **an
identity**. The first two are plumbing. The third is the one people skip, and it is the one
that decides whether the thing is useful.

**If you would rather not do the plumbing yourself,** [GUIDED-SETUP.md](GUIDED-SETUP.md) is
the same three stages carried out by your assistant, with you signing in when asked. This
page is the manual walkthrough and the reference the guided path points back to.

---

## Stage 1 — MongoDB Atlas

EMET stores everything in MongoDB. The Atlas free tier is enough to start.

**Trying it on one machine first?** A local MongoDB (version 6 or later) works for everything
except `semantic_recall`, which needs an Atlas vector index (step 7). Set
`MONGODB_URI=mongodb://127.0.0.1:27017/`, skip steps 1–4 and 7, and go to Stage 2. The
`emetRecordKeeper` role (step 2) is still worth creating on a local server that has users
enabled, by hand with `db.createRole`; `scripts/atlas-role.mjs` is for Atlas only. Use Atlas
when you want a second device to reach the same memory.

1. **Create a cluster.** <https://cloud.mongodb.com> → new project → **Create** a cluster.
   Any region near you. Note the cluster name.

2. **Create a database user for EMET, and give it EMET's own role.** Database Access →
   Add New Database User. Authentication: password. Username e.g. `emet_app`.

   EMET keeps its record — it never deletes a memory, a document or a transcript. Give the
   server a login that *cannot* delete them either, so the rule holds at the database and
   not only in the code. The role is **`emetRecordKeeper`**, defined once in
   `src/atlas-role.js`:

   | On | Allowed |
   |---|---|
   | your whole EMET database | find, insert, update, create collection, create index, list collections, list indexes, list search indexes, collection and database stats. Not `REMOVE`. |
   | `<prefix>oauth_tokens` | remove — revoking a sign-in token |
   | `<prefix>console_refresh` | remove — ending a remembered console phone. The row is a credential hash, not the record. |
   | `_emet_verify` | remove — the status check deletes its probe document and does not drop the collection |
   | `error_log` | `REMOVE` — rotation deletes old rows (10,000 entries or 90 days) after a daily summary is kept in `error_log_summary`. The name is not prefixed. It is not the record. |

   `REMOVE` on `error_log` is the rotation privilege. Do not grant `REMOVE` on the database.
   Do not grant `REMOVE` on any other collection. `error_log_summary` is insert and update only.
   A document-controlled collection cannot be deleted. Nothing else may be removed or
   dropped. `tests/atlas-role.test.js` fails if the code ever starts deleting from a
   collection this role does not allow.

   **The quick way (Atlas CLI).** Install it (`winget install MongoDB.MongoDBAtlasCLI`, or
   see mongodb.com/docs/atlas/cli), sign in with `atlas auth login` in your own terminal —
   it asks you to pick options, so it needs a real keyboard — then from the EMET folder:

   ```
   node scripts/atlas-role.mjs --project <projectId> --db <database> --user emet_app --prefix <prefix>
   node scripts/atlas-role.mjs --project <projectId> --db <database> --user emet_app --prefix <prefix> --apply
   ```

   The first command is a dry run. `scripts/atlas-role.mjs` prints the create it will run.
   The dry run calls the read-only `atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json`. It needs Atlas auth and changes nothing.
   The `--privilege` value is the full list from `src/atlas-role.js`, which includes `REMOVE@<db>.error_log`.
   It does not grant `REMOVE` on any other collection. The second command creates the role
   and moves the user onto it. `--rollback` puts the user back on `readWrite@<database>`.
   Find the project id with `atlas projects list`. `<db>` is the `MONGODB_DB` you pass as `--db`.
   `--prefix <prefix>` is `EMET_COLLECTION_PREFIX` (default `emet_`). Pass it for a prefixed install.
   `--prefix` overrides `EMET_COLLECTION_PREFIX`. The effective prefix is `--prefix`, or else the env. Re-applying replaces prefixed privilege names if the effective prefix doesn't match the install.
   Do not pass `--privilege` to `customDbRoles update` on its own.
   That replaces the whole role and drops find, insert, and update.

   **Atlas UI.** Database Access → Custom Roles → Add New Custom Role, name
   `emetRecordKeeper`. Add the actions in the table. For `error_log`, set the database to
   `<db>`, the collection to `error_log` (not blank, not every collection), and enable the
   action `REMOVE` only. That is `REMOVE@<db>.error_log`. Leave `REMOVE` off the
   database-wide row. Leave `REMOVE` off every other collection. Then edit the user and
   set its role to `emetRecordKeeper`.

   **Local MongoDB.** `scripts/atlas-role.mjs` is Atlas only. On a server with users, in the
   EMET database, `db.createRole` with the same rows. The shell action is lowercase. The
   log privilege is the resource below, which is the Atlas privilege `REMOVE@<db>.error_log`.
   Do not grant that action on any other collection.

   ```javascript
   { resource: { db: "<db>", collection: "error_log" }, actions: ["remove"] }
   ```

   **Prove it.** From any EMET host, run `emet_status` with `probe: true`. It writes, reads
   back and removes a test document, so a role missing something fails there, loudly, instead
   of in the middle of a session.

   - Do *not* grant cluster-wide admin, and do not use this login for maintenance. A one-off
     job that must delete (a migration, a corpus rebuild) gets its own login, used and then
     removed.

3. **Network access.** Network Access → Add IP Address.
   - Local use only: add your own IP.
   - Deploying to Railway or similar: the egress IP is dynamic, so `0.0.0.0/0` is the
     practical option. Security then rests on the scoped user and the OAuth passphrase —
     both are required, and neither is optional.

4. **Get the connection string.** Connect → Drivers → copy the `mongodb+srv://...` URI and
   substitute your user and password. This goes in `MONGODB_URI` and **never** into git.

5. **Pick a database name** and set `MONGODB_DB`. It defaults to `emet`. Collections (`emet_episodic`, `emet_semantic`, …) are
   created on first write — there is nothing to pre-create.

6. **One database per EMET instance.** These collections are not prefixed:
   `documents`, `documents_history`, `transcripts`, `exchanges`, `persons`, `invites`,
   `close_attempts`, `error_log`, `error_log_summary`, `owner_credentials`, and `_emet_verify`. Two instances
   pointed at the same database share all of them, even when their memory collections use
   different prefixes. If you want two separate memories, give them separate databases -
   not just separate prefixes.

7. **Vector index — only if you want `semantic_recall`.** Keyword search works without it.
   For meaning-based search, create an Atlas Vector Search index named
   `emet_content_auto` on the `emet_semantic` collection, path `content`, using
   Atlas Automated Embedding. Repeat per layer collection you want searchable.
   ⚠ **Atlas tier migrations can silently drop search indexes created mid-migration.**
   After any tier change, re-check that the index still exists.

---

## Stage 2 — run the server

EMET runs two ways from one codebase. Most people want both eventually: local for speed,
remote so the phone can reach it.

### Local (stdio) — desktop and CLI

```
npm install
npm test                    # optional: no database or credentials needed
cp .env.example .env        # fill in MONGODB_URI at minimum
npm start
```

`.env` is read automatically from the repo root. Real environment variables win over it,
so a hosted deployment that sets them directly is unaffected by a stray local file.

`npm start` prints its startup log and then waits, silently, for an MCP client on standard
input; that is normal. Stop it with Ctrl-C. Day to day you do not run it by hand: your MCP
client starts it from the entry below.

Then point your MCP client at it:

```json
{ "mcpServers": { "emet": {
    "command": "node",
    "args": ["/absolute/path/to/emet/src/index.js"],
    "env": { "MONGODB_URI": "mongodb+srv://...", "MONGODB_DB": "emet", "EMET_SOURCE_TAG": "laptop" }
} } }
```

### Remote (HTTP + OAuth) — phone, tablet, anything else

See **[DEPLOY.md](DEPLOY.md)** for the Railway walkthrough. Short version: deploy
`src/http-remote.js`, set `PORT`, `PUBLIC_URL`, and `EMET_OAUTH_PASSPHRASE`, then
set the admin password at `/owner/admin-password`. Creating it requires the connect
passphrase, an owner Authorize token, an owner session, or the one-time
`EMET_ADMIN_SETUP_TOKEN`. Without one of those, the server returns 401 and writes nothing. If the password is already set, the server
returns 409 and writes nothing. An unset `EMET_OAUTH_PASSPHRASE` is not proof and
does not mint recovery codes. Add the resulting `https://<host>/mcp` URL as a custom
connector and enter the connect passphrase on the connect page. The chooser, grants,
break-glass, and settings ask for the admin password, not that passphrase. A bot, a
member, or a guest signs in with an issued key and the source tag on that key, never
the owner password or the admin password (`EMET-AUTH-046`).

### Set a distinct source tag on every host

Every write records which host produced it. A local entry, which serves one host, sets that
host's tag with `EMET_SOURCE_TAG`, as in the example above. A remote server several hosts
share leaves `EMET_SOURCE_TAG` unset, and each host passes its own tag as `source` on its
writes: a shared default makes every host look the same, and you will have entries you cannot
attribute. `laptop`, `phone`, `cli`, `work-desktop`. One each.

---

## Stage 3 — the setup interview

This is the part that turns a database into a memory.

On HTTP, the admin password and the connector (see Stage 2) come first. Then
**say "initialize".** There is no setup command to memorize.

Your assistant calls `emet_initialize`, which branches on the state of the store so you do not
have to. A new store returns a short interview; an established one returns the assistant's
identity, your profile, and recent context. Requiring a command would have been backwards —
the one session you would need it is the first one, before you have read any of this.

The interview asks eight things, four required and four optional:

- **What the assistant should be called**, and **how it should carry itself.** This becomes
  the identity it speaks from in every session on every host.
- **Your name**, in the form you actually want used.
- **What you are using this memory for**, which shapes what gets treated as worth saving.
- Optionally: how you want to be worked with, this host's source tag, and whether more than
  one bot or AI will use this memory. Leaving that one out leaves sub-keys off. The
  walkthrough is [SUBKEYS.md](SUBKEYS.md).
- Optionally: whether to turn on bot-team backup. **Yes is the recommended choice.** Yes and
  Yes. count as yes, the same way as the multi-bot question. No, or leaving it out, leaves it
  off. The answer is recorded. EMET does not copy prompts or
  settings itself, and secret values are never stored. The recipe is `gems/bot-team-backup/guides/BOT_TEAM_BACKUP.md`.

Your assistant asks these conversationally, one at a time — not as a form — then calls
`emet_setup_complete`.

Three behaviours worth knowing:

- **It refuses to finish on partial answers** rather than filling in the gaps itself. An
  invented identity is worse than no identity.
- **Re-running is safe.** Documents are versioned and the previous copy is archived to
  `documents_history`. Nothing is overwritten in place, ever.
- **If the store is unreachable, initialize says so** instead of continuing as though memory
  were available. A confident assistant with no memory and no warning is the worst outcome.

What gets written: `bootstrap/IDENTITY.md` and `bootstrap/USER.md` in the document store, plus
an entry in the `identity` layer, plus each IN FORCE shipped template that the store does not
already hold (`templates/TAGHANDOFF.md`, `templates/SESSIONDISPOSITION.md`, and the rest of
that set, including `templates/INDEX.md`). The template bytes are the shipped file. A copy
that already matches is left alone. A copy that differs is not overwritten. All of these are
read-back verified before setup reports success. Edit the identity and user documents later
with `write_doc`. The same versioning applies. An existing store is not filled by a deploy. The
owner writes each missing template with `write_doc` of the exact shipped text, or an approved
upgrade runs `seedInForceTemplates` on that store. DRAFT templates are not part of that fill.

**The supporting tools**, which you should not normally need:

| Tool | What it does |
|---|---|
| `emet_status` | Diagnostic: environment, database, collections, vector index, whether identity and user documents exist, per-layer counts and health. With `probe: true` it also connects, pings, **writes a probe and reads the same value back**, then removes it — a read alone will not reveal a broken write path. |
| `emet_setup_complete` | Records the answers, read-back verified, and creates the owner person. The owner's only: refused under a bot tag, and refused on a store that is already set up unless `reissue: true` is passed. |

## Migrating an existing CASCADE deployment

If you are already running upstream CASCADE against a MongoDB store, EMET reads it in
place. **Nothing needs to be renamed, copied, or migrated** - point the new build at your
existing names and every memory, document, transcript and OAuth token stays exactly where
it is.

| Variable | Set it to | Why |
|---|---|---|
| `MONGODB_DB` | your existing database | EMET defaults to `emet`; yours is probably something else |
| `EMET_COLLECTION_PREFIX` | `cascade_` | your layer collections are `cascade_episodic`, etc. |
| `EMET_VECTOR_INDEX` | `cascade_content_auto` | the Atlas Vector Search index `semantic_recall` uses |
| `EMET_CORPORA` | your corpus names, comma-separated | only if you use `corpus_recall`; leave unset otherwise |

`EMET_COLLECTION_PREFIX` also governs the counters collection, the three OAuth
collections (`oauth_clients`, `oauth_codes`, `oauth_tokens`), and `sessions`,
`subkeys`, `subkeys_history`, `rotations`, `meta`, `doc_stages`, `gem_serves`,
`writer_approvals`, `owl_retirement`, and `graph_lab`, so **devices you have already authorized stay authorized** - there is no
re-consent step.

Your old `CASCADE_SOURCE_TAG` and `CASCADE_OAUTH_PASSPHRASE` continue to work; the `EMET_`
forms take precedence if both are set. New installs should use the `EMET_` names only.

**The server guards against getting this wrong.** If it is configured for a prefix that sees
zero memories while the same database holds populated collections under a different one,
`emet_initialize` returns `state: "misconfigured"` instead of `ready` or `setup_required`, and
refuses to offer the setup interview. This matters because the failure is otherwise silent:
the document store is unprefixed, so a mismatched server still finds your identity and comes
up looking healthy - correct name, correct profile, and an empty memory. It reports the
prefixes it found and how many entries are under them.

**Verify before trusting it.** Run `emet_status` and confirm the layer counts match
what you had, and that `vector_index` reports the index you expect. Then `emet_initialize` -
it should come back `ready` with your existing identity, not `setup_required`. If it says
`setup_required`, one of the four variables above is wrong; **do not run the setup interview,
which would write a new identity over your existing one.**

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

0.3.7 adds per-tag handoffs, off unless the owner sets `EMET_TAG_HANDOFFS` to `warn` or `enforce`, and sub-key session renewal. Stored rows are not rewritten. No new setting is required. The handle length stays 12 hours. A stranded session is marked `auto_closed` by the sweep. The row and the transcript stay. ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.6

0.3.6 is a docs and wording release. Stored data shapes are unchanged. No new setting. Deploy over 0.3.5 as is. The public roadmap's Upcoming work section is not built unless it says so.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.5

0.3.5 brings the public docs current. Stored data shapes are unchanged. The bound door's tag is `bound-host`. Writes from a stored legacy token or sub-key are stamped `bound-host`. The alias covers stored data only. The previous spelling is refused for a new consent, a new sub-key request, a new writer request, a new member or guest code, a new setup source, a chooser decision, and a break-glass reissue.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.4

0.3.3 and 0.3.4 leave stored data shapes as they were in 0.3.2. Deploy over 0.3.2 or 0.3.3 as is.

From 0.3.4, `EMET-MEM-018` is checked on the append that opens a transcript, and on an append that would become the lowest stored index. Send the measured machine line on that first append, or the words `no local shell MCP`. A refused exchange 1 does not let a higher index start the transcript. With no machine table in the install notes, the check stays not enforced.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

## Upgrading to 0.3.2

0.3.2 adds door grants, the owner chooser, household rotation, and writer approval. An existing store keeps its records. After you deploy:

- Reconnect each host so it sees `write_doc_begin`, `write_doc_append`, `write_doc_commit`, and `write_doc_abort`.
- The owner approves a new writer on `/owner/chooser`. An AI does not grant a writer.
- When `EMET_SUBKEYS=1`, a bot that shares the owner login uses its own key. `emet_session_open` returns `session_handle` once, and every later write in that session passes `session_handle`.

ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged. The 0.3.0 error-log role note below is unchanged.

## Upgrading to 0.3.0

0.3.0 rotates `error_log`. The log is capped at 10,000 entries or 90 days, and the daily summaries are kept in `error_log_summary`. Rotation deletes from `error_log`, so an existing `emetRecordKeeper`
role — or whatever custom role you created at setup — needs the `REMOVE` action on
`<db>.error_log`. Without it, rotation fails. Add `REMOVE` on `error_log` only. Do not add
`REMOVE` on the database. Do not add `REMOVE` on any other collection. Memories, controlled
documents, and transcripts stay non-deletable.
ISO 9001 7.5.3 / ISO 13485 4.2.5 document-control wording is unchanged.

`<db>` is your `MONGODB_DB`. `<id>` is the project id from `atlas projects list`. If the role is
not named `emetRecordKeeper`, use the name you created.

**Save the role first.**

```
atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json > role-before.json
```

Keep `role-before.json`. It is the copy you can read if the next command is wrong.

**Atlas CLI.** This command adds `REMOVE` on `error_log` and leaves the rest of the role in place.
Passing `--privilege` to `customDbRoles update` on its own replaces the role's privileges, including find, insert, and update.

```
atlas customDbRoles update emetRecordKeeper --privilege REMOVE@<db>.error_log --append --projectId <id>
```

**Atlas UI.** Database Access → Custom Roles → edit `emetRecordKeeper` → add a privilege.
Database `<db>`, collection `error_log`, action `REMOVE`. Do not enable `REMOVE` on the
database-wide row. Do not enable `REMOVE` on any other collection. Save. Then confirm the
database user still has that custom role and no broader built-in role.

**Local MongoDB.** In the database where you created the role:

```javascript
db.grantPrivilegesToRole("emetRecordKeeper", [
  { resource: { db: "<db>", collection: "error_log" }, actions: ["remove"] }
])
```

That shell action is the Atlas privilege `REMOVE@<db>.error_log`.

### Clear a stray DROP_COLLECTION

**Confirm `DROP_COLLECTION` is gone.** Describe the role again:

```
atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json
```

`DROP_COLLECTION` must not appear anywhere in that output. An older stray `DROP_COLLECTION` on `_emet_verify` is not cleared by that append command. That append command cannot remove a privilege. Remove it by re-applying the definition, which has no `DROP_COLLECTION`. Dry run first, then apply. The dry run calls the read-only `atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json`. It needs Atlas auth and changes nothing. `--prefix <prefix>` is `EMET_COLLECTION_PREFIX` (default `emet_`). `--prefix` overrides `EMET_COLLECTION_PREFIX`. The effective prefix is `--prefix`, or else the env. Re-applying replaces prefixed privilege names if the effective prefix doesn't match the install.

```
node scripts/atlas-role.mjs --project <id> --db <db> --user <dbUsername> --prefix <prefix>
node scripts/atlas-role.mjs --project <id> --db <db> --user <dbUsername> --prefix <prefix> --apply
```

Or in the Atlas UI: Database Access → Custom Roles → edit `emetRecordKeeper` and clear `DROP_COLLECTION` from `_emet_verify` and from every other resource. Then describe the role again and confirm `DROP_COLLECTION` is still absent.

**Verify `REMOVE`.** The same describe output is the check:

```
atlas customDbRoles describe emetRecordKeeper --projectId <id> --output json
```

Pass when all of these are true:

- An `actions` entry has `"action": "REMOVE"` and a resource with `"db"` equal to `<db>` and `"collection": "error_log"`.
- No `REMOVE` resource has an empty collection. An empty collection is the whole database.
- Every collection on a `REMOVE` action is either `error_log` or one of the two rows above it in the Stage 1 table. This upgrade adds `error_log` and no other collection.

From a machine that has the server's `MONGODB_URI`, `node scripts/db-privileges.mjs` prints
`<db>.error_log` with `remove`, and `<db>.*` does not include `remove`. Then, from any EMET
host, `emet_status` with `probe: true` still passes.

## Stage 4 — tell your assistant to use it

Setup gives the store an identity. It does not tell your assistant to consult it. Paste the block from **[BOOTSTRAP.md](BOOTSTRAP.md)** into the project instructions. On a host with no instructions field, paste that block as the first message.

The path the server enforces, on every host:

1. Call `emet_initialize` and fetch every startup page. Keep `startup_page.load_id`.
2. Call `emet_session_open` with that `load_id`.
3. After every reply, call `emet_transcript_append` for that one exchange. The first successful append must carry the measured machine line, or the words `no local shell MCP`. A refused exchange 1 does not let a higher index open the transcript.
4. At the end, follow `session_close_protocol`, then call `emet_session_close`. Tell the user the session is saved only when the state is `complete`.

The monorail is enforce only. A skipped step is refused and nothing is written. There is no off switch. The cost of each skip is in [BOOTSTRAP.md](BOOTSTRAP.md). The gates are in [GUARDRAILS-AND-MONORAILS.md](GUARDRAILS-AND-MONORAILS.md).

One project is one instance: one database, one deploy, and one passphrase. See [SECURITY-AT-SCALE.md](SECURITY-AT-SCALE.md).

## Verifying it worked

```
emet_initialize           → fetch every page, keep startup_page.load_id
emet_status               → initialized: true (false until the setup interview is done)
emet_status probe:true    → every probe check passed
emet_session_open         → pass that load_id, get a session_id
emet_transcript_append    → exchange 1 carries the machine line, or the words no local shell MCP
save_to_layer             → with that session_id, then recall it from a different device
emet_session_close        → state "complete" only after the close steps landed
```

Ask your assistant to remember something and it makes these calls. A `semantic` or
`procedural` save without a `session_id` (or a `derived_from`) is refused by design: those
layers must name the conversation they came from.

That last one is the real test. Write from your laptop, read from your phone. If both see it,
the thing is doing its job.

---

## When it does not work

| Symptom | Cause |
|---|---|
| `MONGODB_URI is not set` | No `.env`, or the process was started without it. |
| `source tag "..." is not registered` | The tag is missing from `EMET_SOURCE_TAGS`. Add it, then restart. |
| `a source tag is required` on `emet_transcript_append` | Transcript appends always name their host: pass `source` (a registered tag) on the call. |
| `semantic entries must carry their source` | Open a session with `emet_session_open` and pass its `session_id` on the save. |
| `vector_index: not queryable on this deployment tier` | Normal on a local MongoDB or before the Atlas index exists; only `semantic_recall` needs it. |
| Connect times out | Your IP is not in Atlas Network Access, or the cluster is paused. |
| Error-log rotation fails, unauthorized to remove | The role has no `REMOVE` on `error_log`. Follow [Upgrading to 0.3.0](#upgrading-to-030) and append `REMOVE@<db>.error_log`. |
| Auth fails | The password in the URI needs percent-encoding if it contains `@ : / ?` etc. |
| `semantic_recall` returns nothing, keyword search works | The vector index is missing or was dropped by a tier migration. |
| Writes land but another device cannot see them | The two hosts point at different `MONGODB_DB` values. |
| Entries all carry the same source | A server several hosts share has `EMET_SOURCE_TAG` set, so every write that passes no `source` gets that default, or two local entries use the same tag. Unset it on the shared server and have each host pass its own `source`. |
