/** Reader labels for the record-status chart. Ids and subjects are not drawn. */

export const title = "Record status";

export const state = (v) => {
  if (v.old === "superseded") return "Superseded";
  if (v.warning === true) return "Conflict warned";
  if (v.old === "current" && v.child === "current") return "Stale still current";
  if (v.old === "current") return "Current";
  if (v.mode === "warn") return "Warn on";
  return "Check off";
};

export const step = (action, _from, to) => {
  if (action === "Idle" || action === "Read") return null;
  if (action === "EnableWarn") return "the check is warn";
  if (action === "StoreFirst") return "a fact is saved";
  if (action === "SaveSupersede") return "the save names the old row";
  if (action === "SecondWriter") {
    if (_from && _from.old === "superseded") return "a second writer changes the link";
    if (_from && _from.child === "current") return "a later save names the old row";
    return "the save names the old row";
  }
  if (action === "SaveBeside") {
    return to && to.warning === true
      ? "a later save does not name the old row [warn]"
      : "a later save does not name the old row [check off]";
  }
  return null;
};

export const group = (v) => {
  if (v.old === "superseded") return "superseded";
  if (v.warning === true) return "warned";
  if (v.old === "current" && v.child === "current") return "stale";
  if (v.old === "current") return "current";
  return "idle";
};

export const colors = {
  superseded: "tan",
  warned: "orange",
  stale: "yellow",
  current: "blue",
  idle: "teal"
};
