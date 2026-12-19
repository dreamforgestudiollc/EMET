# Error log read

The raw error log stays on the owner report. A registered client can read a redacted summary of every caller, and the raw entries it caused. The same diagram is served at `/statechart`.

```mermaid
stateDiagram-v2
  [*] --> OwnerReport: owner asks for the report
  OwnerReport --> FullLog: raw log, same output as before
  [*] --> Summary: registered client, or owner, asks for the summary
  Summary --> Allowlist: code, count, tool, first seen, last seen, day
  [*] --> OwnRaw: registered client with a caller tag asks for own entries
  OwnRaw --> OwnOnly: rows for that caller tag
  [*] --> NoTag: own view with no caller tag
  NoTag --> Allowlist: summary only
  [*] --> Refused: unregistered or unauthenticated
  Refused --> Nothing: no rows
  [*] --> ClientReport: registered client asks for the report
  ClientReport --> Nothing: owner report stays closed
```

`emet_error_report` with no `view`, or with `view` `report`, is the owner report. Stdio is the owner. On HTTP the signed-in person must have the owner role. Anyone else receives `EMET-AUTH-038`. That output still lists caller tags, client ids, grant ids, doors, and session ids. It still sends nothing.

`view` `summary` is for a registered client, and for the owner. The result is built from `emet_code`, `count`, `tool`, `first_seen`, `last_seen`, and day buckets. `tool` is a registered tool name, including the sub-key tools, or `unknown`. A caller-chosen name is not copied. A field that is not on that list is dropped.

`view` `own` returns raw operational fields only for rows whose `caller` is the tag `recordError` would store for this caller. Another tag is not returned. When that tag would be `unregistered`, the own view returns the summary and not raw rows. The owner door without a source tag is that case. An unregistered or unauthenticated caller receives `EMET-AUTH-047`.

Rows older than 90 days are left out of both client views. The write path, the 10,000 entry cap, and the daily summary rollup are unchanged.

## State table

`reader` is who is asking. `unattributed` is the owner door when the log would store `caller` as `unregistered`. `registered` is an authenticated caller whose source tag is on that registry. `unregistered` includes a caller who is not authenticated.

| reader | view | slice |
|---|---|---|
| owner | report | full raw log |
| owner | summary | allowlist |
| owner | own | that caller's raw rows |
| unattributed | report | full raw log |
| unattributed | summary | allowlist |
| unattributed | own | allowlist, no raw rows |
| registered | report | nothing (`EMET-AUTH-038`) |
| registered | summary | allowlist |
| registered | own | that caller's raw rows |
| unregistered | report | nothing (`EMET-AUTH-038`) |
| unregistered | summary | nothing (`EMET-AUTH-047`) |
| unregistered | own | nothing (`EMET-AUTH-047`) |

The executable check is `errorLogReadOutcome` in `src/error-log-read-statechart.js`. It walks the same twelve rows. `returned` is the raw rows that cell hands back: `own_raw` is the requester's row only, `full` is the requester's row and the other caller's row, and `summary` or a refusal is none. `slice` `full` is the only result that includes another caller's raw entry, and only the owner door reaches it. The suite runs each cell and checks those rows, not only `slice`.

The model is `verification/error-log-read/ErrorLogRead.tla`. TLC 2.19 on this revision found 13 distinct states, depth 2. The depth of the complete state graph search is 2. No error. `TypeOK`, `OwnerReportFull`, `RegisteredReportClosed`, `UnregisteredClosed`, `NoForeignOwn`, `NonOwnerNoFull`, `UnattributedOwnIsSummary`, `RegisteredOwnRaw`, `SummaryAllowlist`, `OwnNamesCaller`, `NoOtherCallerRow`, `OwnIsRequesterOnly`, and `SummaryReturnsNoRow` hold. No non-owner reads another caller's raw entry. The own view returns the requester's row only. The summary returns no raw row. The summary has no caller field. The run is `verification/error-log-read/tlc-output.txt`. CI runs this model from `scripts/tlc.sh`.
