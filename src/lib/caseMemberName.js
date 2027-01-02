// The word that stands where a case has no member name to show. The Steward's desk is
// read once for both languages, and the coordinator's keeps its rows when it cannot be
// read again in the new one, so the page puts the word in as it draws them. The rows, their search and their export then
// speak the reader's language.
export function withMemberWords(rows, t) {
  if (!rows.some((row) => row.memberNameUnavailable || row.memberNameMissing)) return rows;
  return rows.map((row) => (row.memberNameUnavailable ? { ...row, memberName: t("caseList.memberNameUnavailable") }
    : row.memberNameMissing ? { ...row, memberName: t("caseList.member") } : row));
}
