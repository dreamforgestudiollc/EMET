# CondenseApproval

The model starts on a write under the session floor or the 24 hour peak floor. A write under neither floor is outside the model. That entry condition adds no state.

TLC reached 115 states and 228 steps. The chart draws 4 states and 3 arrows.
The view hides 114 steps, so the chart does not draw them.

## Rules that hold
TypeOK, NoWriteWithoutFlag, NoWriteWithoutReason, HistoryKept, PriorStays, PendingWritesNothing, RefusedWritesNothing, ApprovedIsWritten, StartUnwritten, OwnerOrThisDoc, BotNeedsThisDoc, BotPasswordIsNotEnough, MemberNeedsThisDoc, OtherDocWritesNothing, NoWriteForOtherDoc, FlagOffIsRefusal, NoDeadlock
