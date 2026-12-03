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

// True when a model error means quota/plan exhaustion (HTTP 429/402 or matching text).
function isQuotaError(e) {
  if (!e || typeof e !== "object") return false;
  if (e.status === 429 || e.status === 402) return true;
  const text = String(e.type || "") + " " + String(e.message || "");
  return /quota|rate.?limit|no active plan|balance/i.test(text);
}

module.exports = { modelId, toModel, toChoice, isQuotaError };
