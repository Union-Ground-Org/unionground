// #14087: newest-first synthetic rows. The caller may see both chapters.
export const north = { id: "chapter-fixture", name: "North Clinic" };
export const south = { id: "chapter-transport", name: "South Clinic" };
/** @param {string | null} [replacesId] */
export function invite(id, status, rank, address = id, replacesId = null, chapter = north) {
  return {
    id, status, chapterId: chapter.id, chapterName: chapter.name, replacesId,
    normalizedEmail: address + "@example.test", fullName: "Person " + id,
    createdAt: new Date(Date.UTC(2026, 8, 1, 12, 0, -rank)).toISOString(),
    expiresAt: status === "pending" ? "2099-05-01T00:00:00Z" : "2026-09-08T00:00:00Z",
    acceptedAt: null, revokedAt: null,
  };
}

// The first window contains the current row, an unlinked matching address,
// 48 unrelated rows, and a failed delivery outside the 50. The missing
// link at rank 51 connects that extra row to the current person at 100.
export function chain() {
  return [
    invite("current", "pending", 1, "new", "bridge"),
    { ...invite("prior", "revoked", 2), normalizedEmail: " NEW@EXAMPLE.TEST " },
    ...Array.from({ length: 48 }, (_, i) => invite("pad" + i, "accepted", i + 3)),
    invite("bridge", "revoked", 51, "middle", "old"),
    invite("old", "delivery_failed", 52, "original"),
    invite("foreign", "pending", 53, "new", null, south),
  ];
}
