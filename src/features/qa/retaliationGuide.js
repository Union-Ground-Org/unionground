// Before a member
// posts a question or a follow-up, Member questions links to the rights
// guide's own words on retaliation. That guide (id "retaliation") is one of
// the built-in rights guides, which exist only for organizations in the
// United States, so the link is offered only when the member's loaded rights
// guide holds it. Anywhere else this returns null and nothing shows.
export const QA_RETALIATION_GUIDE_ID = "retaliation";

// The phone apps open the same guide through their rights reader.
export const QA_RETALIATION_GUIDE_NATIVE_ROUTE = `/feature/rights?source=${encodeURIComponent(`rights:${QA_RETALIATION_GUIDE_ID}`)}`;

// The guide itself, or null where the member's rights guides do not hold it.
export function qaRetaliationGuide(rights) {
  if (!rights || rights.bundledLessonsUnavailable) return null;
  return (Array.isArray(rights.lessonRecords) ? rights.lessonRecords : [])
    .find((item) => item?.id === QA_RETALIATION_GUIDE_ID) ?? null;
}

// rights: the member data's rights block; openRights(focus) navigates to the
// rights page with a search-style focus, which opens the guide by its label.
export function qaRetaliationGuideOpener(rights, openRights) {
  if (typeof openRights !== "function") return null;
  const lesson = qaRetaliationGuide(rights);
  if (!lesson?.label) return null;
  return () => openRights({ view: "rights", path: "/m/rights", lessonLabel: lesson.label });
}
