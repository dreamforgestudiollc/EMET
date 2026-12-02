# Authorize scopes

Advertised scopes are `emet.read` and `emet.write`. A client that follows the MCP scope rules requests every scope in `scopes_supported`. `emet.console` is not in that list. The console puts `emet.console` on its own authorize URL. The same diagram is served at `/statechart`.

```mermaid
stateDiagram-v2
  [*] --> Requested
  Requested --> ConsoleOnly: scope is emet.console
  Requested --> Generic: emet.console beside emet.read or emet.write
  Requested --> Mcp: no emet.console
  Requested --> RejectMixed: emet.console beside another scope
  ConsoleOnly --> ConsoleOwner: owner door
  ConsoleOnly --> ConsoleKey: key door
  ConsoleOnly --> RejectInvite: invite
  Generic --> OwnerGrant: owner door, console dropped
  Generic --> KeyGrant: key door, console dropped
  Generic --> InviteGrant: invite, console dropped
  Mcp --> OwnerGrant: owner door
  Mcp --> KeyGrant: key door
  Mcp --> InviteGrant: invite
  RejectInvite --> [*]
  RejectMixed --> [*]
  ConsoleOwner --> [*]
  ConsoleKey --> [*]
  OwnerGrant --> [*]
  KeyGrant --> [*]
  InviteGrant --> [*]
```

`ConsoleOnly` is the scope `emet.console` and nothing else. The owner door asks for the admin password and grants `emet.console`. The key door grants `emet.console` bound to the key. An invite on that consent is refused. Nothing is granted.

`Generic` is `emet.console` beside `emet.read`, `emet.write`, or both, and no other scope. That is the request a client sends when it still has an old copy of the metadata. The consent is the owner door, the key door, or an invite. `emet.console` is dropped. The grant is the read and write scopes that remain. A key-door grant is bound to the tag on the key.

`Mcp` is a request with no `emet.console`. The owner door, the key door, and an invite grant the scopes the client asked for. An owner request with an empty scope list stays the owner alias `emet`.

`RejectMixed` is `emet.console` beside a scope that is not `emet.read` or `emet.write`, including the owner alias `emet`. Nothing is granted.

A granted token carries `emet.console` only on a console consent. It does not carry `emet.console` together with `emet.read` or `emet.write`.

The executable check is `authorizeScopeDecision` in `src/authorize-scope-statechart.js`. It walks five requests and three doors.
