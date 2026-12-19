# Startup load id

`EMET_LOAD_ID_CHECK` is off unless the value is `warn` or `enforce`, after trim and lower case. `true`, `1`, `report`, and `enforced` stay off. `CASCADE_LOAD_ID_CHECK` is the fallback when the EMET name is unset.

Warn reports a missing, unknown, or stale `load_id` on a reload tool and does not block. Enforce refuses that call before the write. The code is `EMET-SESS-015`. Nothing is written. A fresh complete initialize, or a compact floor receipt inside `EMET_RELOAD_FRESH_MINUTES` (default 15), is valid and is not refused.

A call with no `load_id` uses the `reload_load_id` stored when the session opened. If that is also absent, the status is `missing`. An id this process has no baseline for is `unknown` (never served here, expired after 60 minutes, or the server restarted). A baseline that is incomplete, or older than the fresh window, is `stale`. A check that cannot read the session receipt is `unreadable` and does not refuse, including in enforce.

`emet_initialize` is not this refusal. With the flag on, a finished startup reports `load_id_check` status `valid` and action `issued`. A page of a load that is not finished yet reports `partial` and does not block. A page asked for under some other `load_id` reports `unknown`, action `rejected`, and tells the host to start again. That page does not block.

`emet_floor` with `compact` true, and no `gem`, is the compact floor re-read. The lines are `FLOOR_REASSERTION` in `src/floor.js`. Pass `load_id` and a complete baseline for that id is refreshed. Otherwise the call issues a `floor-` receipt. The result's `load_id` is that receipt. It is valid for a later write. It is not a startup page load. Floor receipts are kept in their own list, capped at 2,000, separate from the 2,000 startup-load baselines (`SERVED_MAX` in `src/startup-pages.js`). A run of compact floor reads cannot drop a startup load this process still holds. `emet_session_open` still needs the `load_id` from `emet_initialize`, and a missing or unknown startup id is still the `startup_pages` refusal. A GEM floor read does not issue a core receipt.

HANDOFF and STATE are not rewritten. Nothing is deleted. `EMET_CONTINUITY_CURRENCY_BLOCK` is not this door. The reload-after-compaction warnings stay on `EMET_CONTINUITY_CURRENCY` and still do not block. The diagram is served at `/statechart`. TLC 2.19 on `verification/load-id-check/LoadIdCheck.tla` found 14 distinct states, depth 3, no error. `OffStaysQuiet`, `WarnNeverBlocks`, `RefusedOnlyEnforce`, `ValidNeverRefused`, `BadWarns`, and `NoRewrite` hold. A stutter step keeps the picture from being a deadlock. It is not drawn.

```mermaid
stateDiagram-v2
  [*] --> CheckOff
  CheckOff --> CheckOff: flag stays off
  CheckOff --> Watching: warn or enforce
  CheckOff --> FloorReceipt: compact floor re-read while the check is off
  FloorReceipt --> CheckOff: the check stays off
  Watching --> Valid: fresh complete load_id
  Watching --> Missing: no load_id [warn]
  Watching --> Unknown: load_id not on record [warn]
  Watching --> Stale: load_id not fresh [warn]
  Watching --> Refused: missing, unknown, or stale [enforce]
  Watching --> Unreadable: the session receipt could not be read
  Watching --> FloorReceipt: compact floor re-read
  Missing --> Watching: the warning does not block
  Unknown --> Watching: the warning does not block
  Stale --> Watching: the warning does not block
  Valid --> Watching: the write continues
  Valid --> FloorReceipt: compact floor re-read
  FloorReceipt --> Valid: issued or refreshed load_id
  Refused --> FloorReceipt: compact floor re-read after the refusal
  Unreadable --> Watching: the next call reads again
```

The suite calls `assessLoadId`, `startupLoadReport`, and `prepareLoadIdCheck` for each mode and status and checks `loadIdCheckInvariant` on that output. `handoffMutated`, `stateMutated`, and `deleted` stay false. `blocked` is true only in `Refused`, and only when the mode is enforce. `loadIdCheckStep` in `src/load-id-check-statechart.js` is the diagram. Production does not call it.
