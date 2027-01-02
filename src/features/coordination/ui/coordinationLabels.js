// The
// Coordination desk reads record kinds and statuses from the catalogue. A
// saved value the catalogue does not name gets a readable "unavailable" label
// instead of its machine token or a missing translation key.
function catalogueLabel(t, key, fallbackKey) {
  const label = t(key);
  return label === key ? t(fallbackKey) : label;
}

export function coordinationKindLabel(t, kind) {
  return catalogueLabel(t, `coordination.kind.${kind}`, "coordination.kindUnavailable");
}

export function coordinationStatusLabel(t, status) {
  return catalogueLabel(t, `coordination.recordStatus.${status}`, "coordination.recordStatusUnavailable");
}

// A coordination status is a toned chip, so it no longer looks like
// the kind badge beside it, and active work no longer looks like finished
// work. Under way is blue, done green, waiting on someone amber, failed red;
// declined, revoked, withdrawn, rejected and closed are neutral.
const COORDINATION_TONES = new Map([
  ["active", "info"], ["open", "info"], ["available", "info"],
  ["completed", "ok"], ["executed", "ok"], ["approved", "ok"], ["accepted", "ok"],
  ["paused", "due"], ["requested", "due"], ["invited", "due"], ["pending_operator", "due"],
  ["failed", "danger"],
]);

export function coordinationTone(status) {
  return COORDINATION_TONES.get(status) ?? "neutral";
}
