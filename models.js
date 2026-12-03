// Model helpers — accept both raw /api/model entries (modelID) and saved choices (id).
function modelId(m) {
  if (!m) return "";
  return String(m.id || m.modelID || "").trim();
}

function toModel(m, fallback) {
  const id = modelId(m);
  if (!id) return fallback;
  return { providerID: m.providerID || (fallback && fallback.providerID) || "", id };
}

function toChoice(m, fallback) {
  const id = modelId(m);
  if (!id) return null;
  const providerID = m.providerID || (fallback && fallback.providerID) || "";
  return { providerID, id, name: m.name || id };
}

module.exports = { modelId, toModel, toChoice };
