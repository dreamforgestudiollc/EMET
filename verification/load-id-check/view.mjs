export const title = "Startup load id";

export const colors = {
  off: "tan",
  watch: "blue",
  good: "teal",
  due: "orange",
  stop: "pink",
  unread: "yellow"
};

export function state(v) {
  if (v.phase === "CheckOff") return "Check off";
  if (v.phase === "Watching") return "Watching";
  if (v.phase === "FloorReceipt" && v.mode === "off") return "Receipt while the check is off";
  if (v.phase === "Valid" || v.phase === "FloorReceipt") return "Valid receipt";
  if (v.phase === "Missing" || v.phase === "Unknown" || v.phase === "Stale") return "Reload due";
  if (v.phase === "Refused") return "Refused";
  if (v.phase === "Unreadable") return "Unreadable";
  return v.phase;
}

export function group(v) {
  if (v.mode === "off") return "off";
  if (v.phase === "Refused") return "stop";
  if (v.phase === "Missing" || v.phase === "Unknown" || v.phase === "Stale") return "due";
  if (v.phase === "Unreadable") return "unread";
  if (v.phase === "Valid" || v.phase === "FloorReceipt") return "good";
  return "watch";
}

export function step(action, from, to) {
  if (action === "Idle" || action === "FlagOff") return null;
  if (to.phase === "FloorReceipt") return "you re-read the compact floor";
  if (from.phase === "FloorReceipt" && to.phase === "CheckOff") return "the check stays off";
  if (from.phase === "FloorReceipt" && to.phase === "Valid") return "the receipt is valid";
  if (to.phase === "Watching" && from.phase === "CheckOff") return "the check turns on";
  if (to.phase === "Valid") return "a fresh load id is presented";
  if (to.phase === "Refused") return "the write is refused";
  if (to.phase === "Unreadable") return "the session receipt cannot be read";
  if (to.phase === "Missing" || to.phase === "Unknown" || to.phase === "Stale") return "the load id is not usable";
  if (to.phase === "Watching") return "the call continues";
  return null;
}
