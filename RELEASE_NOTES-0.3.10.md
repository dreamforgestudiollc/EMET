# EMET 0.3.10

EMET is an MCP server for document control (ISO 9001 7.5.3 / ISO 13485 4.2.5): persistent shared memory for AI agents, bot teams, and chats. Version 0.3.10. EMET holds no certification and claims no conformity. The stored document shapes are not frozen. Pin a version if you depend on them. Stored rows are not rewritten. No new setting is required. This revision is not published from this file. See [CHANGELOG.md](CHANGELOG.md).

## What 0.3.10 changes

0.3.10 closes three gaps in HTTP sign-in and adds a readiness route and graceful shutdown.

- **The first admin password fails closed.** `POST /owner/admin-password` needs the connect passphrase, an owner Authorize token, an owner session, or the one-time `EMET_ADMIN_SETUP_TOKEN`. Without one of those, the server returns 401 and writes nothing. An unset `EMET_OAUTH_PASSPHRASE` is not permission. If the password is already set, the server returns 409.
- **Bots sign in with headers.** A bot sends its full `emk_` sub-key in `Authorization: Bearer` and its tag in `X-EMET-Source` on `POST /mcp`. The tag must be the tag on the key. The login is never the owner. The tags `owner` and `emet-console` are reserved: no sub-key is issued for them, a header login for them is refused, and a stored key for them cannot open a session. See `docs/DEPLOY.md`, Connecting clients, path B.
- **Scopes.** `scopes_supported` is `emet.read` and `emet.write`. A client that requests every advertised scope can finish sign-in. `emet.console` sent beside the MCP scopes is dropped. A token never carries the console scope with the MCP scopes. A console consent mixed with an invite is refused before the invite code is redeemed.
- **Readiness and shutdown.** `GET /ready` pings MongoDB and returns 503 when the database is down or the server is draining. `GET /health` stays a liveness check. SIGTERM lets in-flight requests finish within `EMET_SHUTDOWN_GRACE_MS` (default 8000), then closes MongoDB and exits 0. Point a host healthcheck at `/ready` only after this version is live.
- **Session close.** A session that wrote no working document can close by citing the HANDOFF and STATE tips an earlier session wrote, with `carry_forward`. The owner, or the key that opened it, can carry forward a live sub-key session without its handle. A bot cites `HANDOFF/<tag>.md`. Transcript parts are joined by the exchange each part opens at.
- **Setup.** A new store gets each IN FORCE shipped template whose id is absent. A different copy is not overwritten.

The connect passphrase stays on the connect page. The admin password opens the chooser, grants, break-glass, and settings. The new optional settings are `EMET_ADMIN_SETUP_TOKEN`, `EMET_READY_REQUIRES_DB`, `EMET_READY_TIMEOUT_MS`, and `EMET_SHUTDOWN_GRACE_MS`.

Report a problem with `emet_error_report`. The default address is `dreamforgestudio@mail.grokbot.com`.
