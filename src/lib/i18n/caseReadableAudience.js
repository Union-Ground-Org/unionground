import { languageFromTag } from "../languages.js";
import { lookup } from "./runtime.js";

// Exact reader classes admitted by the four disjunctive arms of
// private.chapter_case_readable (20261102005607_unit_committee_scoped_access.sql)
// together with the latest definitions of private.chapter_grievance_steward_scope
// (20261126133821), private.member_has_chapter_role (20261113115000), and
// private.actor_role_covers_member (20261202154322).
// Wording matches Union Ground's settled case-reader copy.
// Note: private.member_case_row_visible is AND-ed with these four arms, so its
// advisor/admin/vp/casework-grant clauses only lift is_restricted for a caller
// who already passes one of these four arms — they add no new readers to
// attached entries.
// Both web and native attach-to-case copy derive their audience list from here.
export const CASE_READABLE_AUDIENCE_ROLES = Object.freeze([
  Object.freeze({
    id: "member",
    en: "you",
    es: "tú",
  }),
  Object.freeze({
    id: "assigned_steward",
    en: "the committee member assigned to your issue",
    es: "quien tiene tu asunto asignado como miembro del comité",
  }),
  Object.freeze({
    id: "coordinator",
    en: "Campaign leads who cover you",
    es: "cada líder de campaña que te cubre",
  }),
  Object.freeze({
    id: "covering_steward",
    en: "unless campaign leadership turns off committee member access to issues, committee members who cover you: Committee members who cover your whole campaign, committee members of your unit or campaign committee, and committee members in other campaigns of your organization whose campaign lets them see issues across the organization",
    es: "salvo que la dirección de la campaña desactive el acceso de miembros del comité a los asuntos, quienes te cubren como miembros del comité: quienes cubren toda tu campaña, quienes lo son de tu unidad o comité de campaña y quienes lo son en otras campañas de tu organización que les permiten ver los asuntos de toda la organización",
  }),
]);

const catalogue = {
  en: { audience: "{member}, {assigned_steward} and {coordinator}; and {covering_steward}" },
  es: { audience: "{member}, {assigned_steward} y {coordinator}; y {covering_steward}" },
};

export function formatCaseReadableAudienceList(lang) {
  const language = languageFromTag(lang);
  const labels = Object.fromEntries(CASE_READABLE_AUDIENCE_ROLES.map((role) => [role.id, role[language] ?? role.en]));
  return lookup(catalogue, language, "audience", labels);
}
