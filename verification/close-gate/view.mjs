export const title = "Session close gate";

export const colors = {
  Open: "blue",
  Guided: "yellow",
  Closed: "teal",
  Refused: "orange"
};

export const group = (v) => {
  if (v.phase === "closed") return "Closed";
  if (v.phase === "refused") return "Refused";
  if (v.phase === "guided") return "Guided";
  return "Open";
};

export const state = (v) => {
  if (v.phase === "closed" && v.tip === "own") return "Closed by receipt";
  if (v.phase === "closed" && v.tip === "standing") return "Closed on the standing tip";
  if (v.phase === "closed") return "Closed on a later record";
  if (v.phase === "refused" && v.role === "bot" && v.cite === "main") return "Refused, bot cited the main handoff";
  if (v.phase === "refused" && v.target === "stale") return "Refused, newer tip exists";
  if (v.phase === "refused" && v.target === "main") return "Refused, bot cited the main handoff";
  if (v.phase === "refused" && v.facts === "wrote") return "Refused, facts not recorded";
  if (v.phase === "refused" && v.field === "other" && v.tip === "standing" && v.facts === "none" && v.names === "tips") return "Refused, the field is not only the citations and the sentence";
  if (v.phase === "refused") return "Refused, disposition does not name the tip";
  if (v.guidance === "cite_standing") return "Told to cite the standing tip";
  if (v.guidance === "cite_later") return "Told to cite the later record";
  if (v.guidance === "write") return "Told to write the handoff";
  if (v.phase === "open") return "Open";
  return "Receipt close matches";
};

export const step = (action, from, to) => {
  if (action === "Done") return null;
  if (action === "ReceiptClose" && to.phase === "refused" && to.role === "bot" && to.cite === "main") return "a bot cites the main handoff";
  if (action === "ReceiptClose" && to.tip === "own") return "the receipt close matches";
  if (action === "ReceiptClose" && to.guidance === "cite_standing") return "the close says cite the standing tip";
  if (action === "ReceiptClose" && to.guidance === "cite_later") return "the close says cite the later record";
  if (action === "ReceiptClose" && to.guidance === "write") return "the close says write the handoff";
  if (action === "CarryCurrent" && to.phase === "refused" && to.role === "bot" && to.cite === "main") return "a bot cites the main handoff";
  if (action === "CarryCurrent" && to.phase === "refused" && to.field === "other" && to.tip === "standing" && to.facts === "none" && to.names === "tips") return "the field has other words";
  if (action === "CarryCurrent" && to.phase === "closed" && to.tip === "standing") return "cite the standing tip";
  if (action === "CarryCurrent" && to.phase === "closed" && to.tip === "later") return "cite the later record";
  if (action === "CarryCurrent" && to.phase === "refused" && to.facts === "wrote") return "cite the earlier tip";
  if (action === "CarryCurrent" && to.phase === "refused") return "disposition does not name the tip";
  if (action === "CarryStale") return null;
  if (action === "CarryMain") return "a bot cites the main handoff";
  return null;
};
