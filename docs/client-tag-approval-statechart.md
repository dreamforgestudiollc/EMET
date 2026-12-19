# Client tag approval

A connection may deny the unapproved pending tag it queued. The call is `emet_client_approve` with `decision` `deny` and that tag. The pending row is removed from `client_approvals.pending` and the denial is kept, marked as a self-withdraw. That is not an approval. The same connection cannot pass `decision` `approve` for that tag. The code is `EMET-TOOL-007`. Another client cannot approve or deny it. The owner, on a connection that did not queue the tag, can still approve or deny it.

A shared grant is not enough. The pending row's `client_id` has to be this connection's `client_id`. A tag that is already approved or already denied is not a withdraw, even when a pending row names this connection. That call is `EMET-TOOL-007`. The decided row stays, and the result is not `withdrawn`. A rename does not queue a pending row on a tag that is already approved or denied, so those two do not sit together. The compare-and-set checks the same rule again. A rename onto a tag another client already has approved says that tag belongs to another client and that nothing was queued. A rename back onto this client's own still-approved tag says that tag is already approved and that nothing was queued. An approved tag with no recorded `client_id` uses that same sentence. Neither refusal says the rename waits for approval. A rename onto a denied tag is the denied refusal.

The approvals record is not deleted. A withdrawn tag stays denied until the owner approves it. Sub-key decisions are a different door and are unchanged. The diagram is served at `/statechart`. TLC 2.19 on `verification/client-tag-approval/ClientTagApproval.tla` found 7 distinct states, depth 3, no error. `SelfNeverApproves`, `OtherNeverDecides`, `OwnDenyClearsPending`, `OwnerDecides`, `RecordKept`, `PendingOnlyWhileQueued`, `NoCoexistence`, and `DecidedStays` hold. `WithdrawOnlyFromPending` holds: a queuer withdraw comes only from `Pending`. CI runs the real model from `scripts/tlc.sh`, then a known-bad mutant that allows own deny from `Approved`. That mutant run must exit non-zero and report that `WithdrawOnlyFromPending` is violated. A pending row is not also approved or denied. Own deny runs only while the tag is pending and unset. A stutter step keeps the picture from being a deadlock. It is not drawn. The hub login and the chief of staff approve a pending client tag only when the call is an owner session.

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Pending: the client queues a tag
  Pending --> Pending: own approve refused
  Pending --> Pending: another client approve or deny refused
  Pending --> Withdrawn: own deny withdraws the pending tag
  Pending --> Approved: owner approves
  Pending --> Withdrawn: owner denies
  Withdrawn --> Approved: owner approves the retained denial
  Approved --> Withdrawn: owner denies
```

The door is `clientApprove` in `src/attribution.js`. The diagram step is `clientTagApprovalStep` in `src/client-tag-approval-statechart.js`. `retained` stays true once a tag has been queued. `pending` is true only in `Pending`. `Approved` is only the owner.
