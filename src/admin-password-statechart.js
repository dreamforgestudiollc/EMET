/**
 * Admin password. Unset, set, and a later change.
 *
 * An unset variable is not permission. A create mints codes only with a
 * configured connect proof, a setup token, or the host recovery token.
 * Once set, a create leaves the hash alone. A change takes the owner session
 * and the current password, or a recovery code, or the host token.
 * The connect passphrase does not recover.
 * Served on /statechart. The picture is docs/admin-password-statechart.md.
 * The model is verification/admin-password/AdminPassword.tla.
 */

export const ADMIN_PASSWORD_MERMAID = `stateDiagram-v2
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
  class s6 blue`;

export const ADMIN_PASSWORD_STEPS = Object.freeze([
  'Unset is no admin password and no owner. A post with no secret, including register, stays unset and stores nothing.',
  'Owner named, password unset is a register that had a setup token, or a connect passphrase that was already configured. Register does not mint recovery codes.',
  'Set is the first admin password. It takes a configured connect passphrase, a configured setup token, or the host recovery token. That save shows recovery codes once.',
  'Still set is a later post that changes nothing. An anonymous create, a connect passphrase used as recovery, and an owner session without the current password leave the hash in place.',
  'Changed is the owner session plus the current password. Recovered is a recovery code, or the host recovery token, and a new password. Each shows a new set of recovery codes.',
  'The picture stops after one change. A further change is outside this picture. The code allows another change with the new password or a new recovery code.'
]);

export const ADMIN_PASSWORD_RULES = Object.freeze([
  'UnsetHoldsNoCodes: while no password is set, nothing has been minted.',
  'CreatedNamesASecret: a create names a connect passphrase, a setup token, or the host recovery token.',
  'NoAnonymousCreate: a post with no secret does not create a password.',
  'NoAnonymousRegister: a register that stores a name used a setup token, a configured connect passphrase, or an owner session.',
  'RegisterStoresPassphraseOnlyWithSetup: the first connect passphrase is stored only with the setup token.',
  'RotatedNamesSessionAndCurrent: a change names the owner session and the current password.',
  'RecoveredNamesACodeOrHost: a recovery names a recovery code or the host recovery token.',
  'RefusedMintsNothing: a refusal mints no codes.',
  'SessionAloneDoesNotChange: the owner session without the current password changes nothing.',
  'ConnectDoesNotRecover: the connect passphrase does not recover the admin password.'
]);
