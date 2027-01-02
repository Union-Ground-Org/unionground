// #16112 and #16153 (20261221067202): the Coordinator desk reads judge a case by its own
// chapter (private.coordinator_covers_case) instead of by its member, a shared
// case included, so they no longer read the coordinator's members. Proofs
// that compare one of those reads with an older body apply the same edit to
// the older body first, so each comparison still isolates its own change.
import { fnBody, loadMigrationSql, stripComments } from "./migration.js";

const squash = (text) => text.replace(/\s+/g, " ").trim();
const between = (text, start, end) => {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  if (from === -1 || to === -1) throw new Error("the desk read no longer has the rule #16112 replaces; update this helper");
  return text.slice(from, to);
};
const SCOPE = "private.organization_steward_unassigned(caller, chapters.chapter_id) as unassigned_steward, ";
const PERSON = "or t.user_id in (select id from coordinator_members) or organization_scope.oversight)";

const MEMBERS = "with coordinator_members as materialized ( select private.staff_visible_member_ids('coordinator') as id ), active_grants as";
const SHARED = "and c.user_id in (select id from coordinator_members))";
const UNIT_COVER = "(private.actor_role_covers_member(caller, t.chapter_id, 'coordinator', t.user_id, true)";

// Both sides without comments and with single spaces.
export function withCaseOwnChapter(squashed, name) {
  const now = squash(stripComments(fnBody(loadMigrationSql("moved_member_case_counted_shared_and_restricted"), name)));
  if ([SCOPE, PERSON, MEMBERS, SHARED, UNIT_COVER].some((text) => squashed.split(text).length !== 2)) {
    throw new Error("the desk read no longer has the rule #16112 replaces; update this helper");
  }
  return squashed
    .replace(MEMBERS, "with active_grants as")
    .replace(SHARED, "and private.coordinator_covers_case(c))")
    .replace(SCOPE, () => SCOPE + between(now, "private.actor_role_covers_member(caller, chapters.chapter_id", "coalesce((select p.steward_grievances"))
    .replace(PERSON, () => between(now, "or organization_scope.oversight or case when", " and (not t.is_restricted or t.steward_user_id"))
    .replace(UNIT_COVER, "(private.role_covers_case(caller, 'coordinator', t.chapter_id, t.user_id)");
}
