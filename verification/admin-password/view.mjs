export const title = "Admin password";

export const state = (v) => {
  if (v.phase === "unset" && v.owner === "named") return "Owner named, password unset";
  if (v.phase === "unset" && v.last === "refused") return "Still unset";
  if (v.phase === "unset") return "Unset";
  if (v.last === "rotated") return "Changed";
  if (v.last === "recovered") return "Recovered";
  if (v.last === "refused") return "Still set";
  return "Set";
};

const cap = (from) => from.phase === "set" && from.version === 2;

export const step = (action, from, to) => {
  if (action === "Idle") return null;
  if (cap(from) && to.last === "refused") return "a further change is outside this picture";
  if (action === "AnonymousCreate") return "you post a password with no secret";
  if (action === "ConnectCreate") {
    return to.last === "created"
      ? "you post the connect passphrase and a new password"
      : "you post a connect passphrase that is not set";
  }
  if (action === "SetupCreate") {
    return to.last === "created"
      ? "you post the setup token and a new password"
      : "you post a setup token that is not set";
  }
  if (action === "RotateCurrent") {
    return to.last === "rotated"
      ? "you change it with the owner session and the current password"
      : "you try to change it before a password exists";
  }
  if (action === "RotateSessionOnly") return "you have the owner session and not the current password";
  if (action === "RecoverCode") {
    return to.last === "recovered"
      ? "you post a recovery code and a new password"
      : "you post a recovery code before a password exists";
  }
  if (action === "RecoverHost") {
    if (to.last === "created" || to.last === "recovered") return "you post the host recovery token";
    return "a further change is outside this picture";
  }
  if (action === "RecoverConnect") return "you post the connect passphrase on recovery";
  if (action === "AnonymousRegister") return "you register with no secret";
  if (action === "SetupRegister") return "you register with the setup token";
  if (action === "ConnectRegister") return "you register with the connect passphrase";
  if (action === "SessionRegister") return "you register with the owner session";
  return null;
};

export const group = (v) => {
  if (v.phase === "unset") return "unset";
  if (v.last === "refused") return "held";
  if (v.last === "recovered") return "recovery";
  if (v.last === "rotated") return "changed";
  return "set";
};

export const colors = {
  unset: "tan",
  set: "teal",
  changed: "blue",
  recovery: "purple",
  held: "yellow"
};
