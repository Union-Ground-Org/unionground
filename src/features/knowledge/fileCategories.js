// The Library's file categories, as the panel and the Steward's card name them.
const CATEGORY_KEYS = new Map([
  ["general", "knowledge.fileCategory.general"],
  ["contract", "knowledge.fileCategory.contract"],
  ["forms", "knowledge.fileCategory.forms"],
  ["guides", "knowledge.fileCategory.guides"],
  ["health_safety", "knowledge.fileCategory.healthSafety"],
  ["meetings", "knowledge.fileCategory.meetings"],
  ["steward_tools", "knowledge.fileCategory.stewardTools"],
  ["training", "knowledge.fileCategory.training"],
]);

// What a new file can be filed under: no contract ingest is offered here.
export const UPLOAD_CATEGORY_KEYS = new Map([...CATEGORY_KEYS].filter(([category]) => category !== "contract"));

export function fileCategoryLabel(t, category) {
  const key = CATEGORY_KEYS.get(category);
  return key ? t(key) : category;
}
