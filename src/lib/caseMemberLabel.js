const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Variation_Selector}]/gu;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const distinguishingFields = ["unitName", "worksite", "email", "memberCode"];
const trimmed = (value) => typeof value === "string" ? value.trim() : "";

// list_case_member_candidates stops at 20 without reporting a total.
const CANDIDATE_CAP = 20;
export const isCaseMemberSearchCapped = (rows) => rows.length >= CANDIDATE_CAP;

export function normalizeCaseMemberLabel(value) {
  return typeof value === "string"
    ? value.replace(INVISIBLE, "").normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, " ").trim().toLowerCase()
    : "";
}

const candidateLabel = (row) => [trimmed(row.fullName), trimmed(row.chapterName)].filter(Boolean).join(" · ");

export function labelCaseMemberCandidates(rows, fieldLabel) {
  const entries = rows.map((row) => ({ row, label: candidateLabel(row), key: normalizeCaseMemberLabel(candidateLabel(row)) }));
  const labeled = entries.map(({ row, label, key }) => {
    const peers = entries.filter((peer) => peer.row.userId !== row.userId && peer.key === key);
    // Only use a human-readable field delivered by the authorized search.
    // The current RPC supplies none, so same-name rows are blocked by default.
    const distinction = fieldLabel && (peers.length > 0 || row.is_ambiguous === false) && distinguishingFields.find((field) => {
      const value = trimmed(row[field]);
      const normalized = normalizeCaseMemberLabel(value);
      return normalized && !uuid.test(normalized) && peers.every((peer) => normalizeCaseMemberLabel(peer.row[field]) !== normalized);
    });
    const labelSuffix = distinction ? ` · ${fieldLabel(distinction)}: ${trimmed(row[distinction])}` : "";
    return { ...row, label: label + labelSuffix, labelSuffix, distinction, ambiguous: row.is_ambiguous === true || (peers.length > 0 && !distinction) };
  });
  const keys = labeled.map((row) => normalizeCaseMemberLabel(row.label));
  return labeled.map((row, index) => ({ ...row, ambiguous: row.ambiguous || labeled.some(
    (peer, peerIndex) => peer.userId !== row.userId && keys[peerIndex] === keys[index],
  ) }));
}
