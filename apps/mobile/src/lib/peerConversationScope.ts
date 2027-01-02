// Peer history belongs to its participants, including after a chapter ends.
// A null placement is usable only when the provider independently confirmed
// that this person's selected membership is the active organization alone.
// The caller still requires an unrestricted, same-user settled dashboard.
export function peerConversationScope(
  userID: string | null | undefined,
  organizationID: string | null | undefined,
  chapterID: string | null | undefined,
  confirmedMembershipScope: readonly { chapterID: string | null; organizationID: string | null }[] | null | undefined,
): string | null {
  if (!userID) return null;
  if (typeof chapterID === 'string' && chapterID.length > 0) return JSON.stringify([userID, organizationID ?? null, chapterID]);
  if (chapterID !== null || !organizationID || confirmedMembershipScope?.length !== 1) return null;
  const selected = confirmedMembershipScope[0];
  return selected?.chapterID === null && selected.organizationID === organizationID
    ? JSON.stringify([userID, organizationID, null]) : null;
}
