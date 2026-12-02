# HTTP lifecycle

Boot connects to Mongo and seats GEMs, then the process listens. `/ready` reports the database. The first signal drains in-flight work, then closes the database.

```mermaid
stateDiagram-v2
  [*] --> booting
  booting --> listening: server listens
  listening --> ready: ping up
  listening --> not_ready: ping down or timeout
  ready --> not_ready: cache expires and ping fails
  not_ready --> ready: cache expires and ping succeeds
  ready --> draining: first signal
  not_ready --> draining: first signal
  listening --> draining: first signal
  booting --> draining: first signal during boot
  booting --> exited: stop during boot
  draining --> closing_db: requests finished or grace deadline
  closing_db --> exited: database close finished or timed out
  draining --> exited: second signal
  closing_db --> exited: backstop timer
  exited --> [*]
```

Key: `ready` and `not_ready` are the 5 second cache of the database ping. `draining` starts on the first SIGTERM or SIGINT.

A stop during boot exits 0 with a single Mongo close.

`/ready` is 200 only in `ready`. It is 503 in `not_ready` (`db` down) and in `draining` (`db` draining).

`/ready` is never 200 once draining starts. `closeAll` is never called while a request that started before the signal is still being served, except when the grace deadline force-closes those sockets. Exit happens exactly once.

This picture is documentation only. It is not a TLC model, and it is not wired into the request path.
