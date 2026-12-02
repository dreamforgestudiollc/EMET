# Admin password

Settings use an admin password that is separate from the connect passphrase. The same diagram is served at `/statechart`.

```mermaid
stateDiagram-v2
  state "Legend" as legend {
    lg0: unset
    lg1: set
    lg2: changed
    lg3: recovery
    lg4: held
  }
  class lg0 tan
  class lg1 teal
  class lg2 blue
  class lg3 purple
  class lg4 yellow
  s0: Unset
  s1: Set
  s2: Still unset
  s3: Owner named, password unset
  s4: Still set
  s5: Recovered
  s6: Changed
  [*] --> s0
  s0 --> s1: you post the host recovery token or you post the setup token and a new password or you post the connect passphrase and a new password
  s0 --> s2: you post a connect passphrase that is not set or you post the connect passphrase on recovery or you post a password with no secret or you register with no secret or you post a recovery code before a password exists or you try to change it before a password exists or you have the owner session and not the current password or you post a setup token that is not set
  s0 --> s3: you register with the setup token or you register with the connect passphrase
  s1 --> s4: you post a connect passphrase that is not set or you post the connect passphrase on recovery or you post a password with no secret or you register with no secret or you have the owner session and not the current password or you post a setup token that is not set or a further change is outside this picture
  s1 --> s5: you post the host recovery token or you post a recovery code and a new password
  s1 --> s6: you change it with the owner session and the current password
  s2 --> s1: you post the host recovery token or you post the setup token and a new password or you post the connect passphrase and a new password
  s2 --> s3: you register with the setup token or you register with the connect passphrase
  s3 --> s1: you post the connect passphrase and a new password or you post the host recovery token or you post the setup token and a new password
  s4 --> s1: you register with the owner session or you register with the setup token or you register with the connect passphrase
  s4 --> s5: you post the host recovery token or you post a recovery code and a new password
  s4 --> s6: you change it with the owner session and the current password
  s5 --> s4: a further change is outside this picture
  s5 --> s1: you register with the owner session or you register with the setup token or you register with the connect passphrase
  s6 --> s4: a further change is outside this picture
  s6 --> s1: you register with the owner session or you register with the setup token or you register with the connect passphrase
  class s0 tan
  class s1 teal
  class s2 tan
  class s3 tan
  class s4 yellow
  class s5 purple
  class s6 blue
```

Unset is no admin password and no owner. Register with no secret stays there and stores nothing. Register with the setup token names the owner and stores the connect passphrase. It does not mint recovery codes. A connect passphrase that is already configured can name the owner and is not replaced. An unset connect passphrase is not permission. An unset setup token is not permission.

Set is the first save. It takes a configured connect passphrase or an owner Authorize token, a configured `EMET_ADMIN_SETUP_TOKEN`, or the host recovery token `EMET_ADMIN_RECOVERY`. The page shows eight recovery codes once.

Still set is a later post that changes nothing. An anonymous create returns 409 and leaves the hash in place. The connect passphrase is refused on recovery. An owner session without the current password does not rotate the password.

Changed is the owner session plus the current password. Recovered is a recovery code, or the host recovery token, and a new password. Each shows a new set of recovery codes and ends owner console sessions.

The picture stops after one change so the model stays finite. A further change is outside this picture. The code allows another change with the new password or a new recovery code.

## Invariants

`verification/admin-password/AdminPassword.tla` checks these rules. TLC 2.19 found 147 distinct states. The depth is 5. No error. The run is `verification/admin-password/tlc-output.txt`.

| Rule | What the reader can check |
|---|---|
| UnsetHoldsNoCodes | While no password is set, nothing has been minted. |
| CreatedNamesASecret | A create names a connect passphrase, a setup token, or the host recovery token. |
| ConnectCreateUsesFlag | A connect create happens only when a connect passphrase is configured. |
| SetupCreateUsesFlag | A setup-token create happens only when that token is configured. |
| NoAnonymousCreate | A post with no secret does not create a password. |
| RotatedNamesSessionAndCurrent | A change names the owner session and the current password. |
| RecoveredNamesACodeOrHost | A recovery names a recovery code or the host recovery token. |
| RefusedMintsNothing | A refusal mints no codes. |
| SessionAloneDoesNotChange | The owner session without the current password changes nothing. |
| ConnectDoesNotRecover | The connect passphrase does not recover the admin password. |
| VersionTracksSet | A set password has a version. An unset password does not. |
| NoAnonymousRegister | A register that stores a name used a setup token, a connect passphrase that was already configured, or an owner session. |
| RegisterStoresPassphraseOnlyWithSetup | A register that stores the first connect passphrase used the setup token. |
| OwnerStaysNamed | After register, the owner stays named. |

The chart hides the idle step, and it does not draw a step that stays in one label. `setupOn` is chosen at the start and does not change. Register can turn the connect passphrase on. The model does not include the throttle, the form token, or the Argon2id hash.
