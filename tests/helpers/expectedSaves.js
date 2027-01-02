// The check the save functions of #15730 make in the database, for the fake
// databases of the form tests: a save names the values the person saw
// (p_expected) and is refused, with nothing written, when one of them is not
// stored any more. The columns are the ones each function asks for; the test in
// expected-saves.test.js compares them with the migration.
import { isDeepStrictEqual } from "node:util";

export const EXPECTED_COLUMNS = Object.freeze({
  save_chapter_committee: ["name", "purpose", "starts_on", "ends_on", "grievance_access"],
  set_chapter_access_policy: ["steward_grievances", "steward_breadth"],
  update_chapter_document_content: ["title", "document_type", "summary", "body", "visibility", "status"],
  update_chapter_space_content: ["name", "description", "name_es", "description_es", "visibility", "archived_at"],
  save_minutes_pre_event_notice: ["event_id", "audience", "hours_before", "status"],
  save_chapter_contact_log: ["subject_user_id", "contact_kind", "channel", "purpose", "summary", "outcome", "occurred_at", "follow_up_at", "case_id", "task_id", "archived_at"],
  save_chapter_kb_article: ["version"],
  save_organization_onboarding_step: ["title", "description", "position", "active"],
  save_welcome_campaign_step: ["position", "delay_days", "locale", "subject", "body", "active"],
  save_welcome_campaign: ["name", "state"],
  transition_member_welcome_enrollment: ["state"],
});

const NAMES_ITS_SAVES = new Set(["save_chapter_committee", "set_chapter_access_policy", "save_welcome_campaign_step", "save_welcome_campaign", "transition_member_welcome_enrollment"]);

export const CHANGED_SINCE_OPENED = Object.freeze({ code: "PT409", details: "changed_since_opened", message: "changed since it was opened" });

// Refuses `args` as the database would, or gives null. `db.inGap` runs once, just
// before the save arrives: a colleague between the form's read and its write.
// `db.beforeMigration`: the function does not know p_expected yet.
export function refuseStaleSave(db, name, args, stored) {
  if (!("p_expected" in args)) return null;
  if (db.beforeMigration) return { code: "PGRST202", message: `Could not find the function public.${name}` };
  const colleague = db.inGap;
  db.inGap = null;
  colleague?.();
  const columns = EXPECTED_COLUMNS[name];
  if (!columns.every((column) => column in args.p_expected)) return { code: "22023", message: `expected values must name ${columns.join(", ")}` };
  const now = stored();
  // A save that asks for what is stored is the person's own save again.
  const asked = { ...args, p_archived_at: args.p_archive ? now?.archived_at ?? "now" : null,
    p_status: args.p_status ?? ({ archive: "archived", republish: "published" })[args.p_action] ?? now?.status };
  const written = name === "save_chapter_kb_article" ? ["kind", "title", "article_ref", "body", "keywords", "status"] : columns;
  if (now && written.every((column) => isDeepStrictEqual(asked[`p_${column}`] ?? null, now[column] ?? null))) return null;
  // Five of them know a save by its name: one without an answer that is stored
  // after all, while the item is not as asked.
  const arrived = (db.arrived ??= new Set());
  if (NAMES_ITS_SAVES.has(name) && args.p_expected.unanswered?.some((save) => arrived.has(save))) return { ...CHANGED_SINCE_OPENED, details: "changed_since_own_save" };
  return columns.every((column) => isDeepStrictEqual(args.p_expected[column], now?.[column] ?? null)) ? (arrived.add(args.p_expected.save), null) : CHANGED_SINCE_OPENED;
}
