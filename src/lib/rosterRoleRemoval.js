// The old roster write must never handle these grants. Region delegation
// names its groups separately and uses the organization setter directly.
export function requiresRosterPreview(role) {
  return role === "steward";
}

// Start with the usual six characters, extending only for a collision.
// Compare names as Region delegation does, including case and whitespace.
export function rosterReferences(roster, t) {
  const groups = new Map();
  for (const person of roster) {
    if (!person.fullName || !person.userId) continue;
    const key = person.fullName.trim().toLocaleLowerCase();
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(person.userId);
  }
  const references = new Map();
  for (const ids of groups.values()) {
    if (ids.size < 2) continue;
    let length = 6;
    while (new Set([...ids].map(id => id.slice(-length))).size < ids.size) length++;
    for (const id of ids) references.set(id, t("admin.memberReference", { suffix: id.slice(-length).toUpperCase() }));
  }
  return references;
}
