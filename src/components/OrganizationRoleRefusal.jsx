import { useLang } from "../lib/LanguageContext.jsx";
import { ROLE_LABEL_KEYS } from "../lib/staffPlaneStyles.js";

// REQ-UG-ROLE-WORKSPACE-REFUSALS-20261030: what an organization
// surface says instead of loading when the worn role cannot open it. It names
// the organization-wide role that does, offers to act in a role only when the
// account already holds one that opens the page, and offers no "Try again",
// because trying again cannot change a role. Role names come from the one
// shared map (staffPlaneStyles.js), so a new role is named everywhere at once;
// it carries the Regional rep, since the organization map and analytics open
// under every staff desk role.

function roleList(t, lang, roles) {
  const labels = roles.map((role) => t(ROLE_LABEL_KEYS[role]));
  try {
    return new Intl.ListFormat(lang, { style: "long", type: "disjunction" }).format(labels);
  } catch {
    return labels.join(" / ");
  }
}

// A Steward is appointed in a chapter, and the server refuses a new
// organization-wide Steward (set_member_organization_role), so the refusal
// names only the roles an organization Admin can still give, and never says a
// Steward role can be made organization-wide. A Steward who already holds one
// from before that rule opens the page and does not read this.
const givable = (roles = []) => roles.filter((role) => role !== "steward");

// `compact` is for a card that already shows the page's own heading: the
// sentence alone, as the card's note.
export function OrganizationRoleRefusal({ pageKey, access, onWear = null, compact = false }) {
  const { t, lang } = useLang();
  const page = t(pageKey);
  const needed = roleList(t, lang, givable(access.allowed));
  const extendable = givable(access.chapterOnly);
  const offered = access.status === "switch" && typeof onWear === "function" ? access.hats : [];
  const sentence = access.status === "switch"
    ? t("orgRoleRefusal.switch", { page, roles: roleList(t, lang, access.hats) })
    : access.status === "chapterOnly"
      ? (extendable.length
        ? t("orgRoleRefusal.chapterOnly", { page, roles: needed, held: roleList(t, lang, extendable) })
        : t("orgRoleRefusal.stewardOnly", { page, roles: needed }))
      : t("orgRoleRefusal.missing", { page, roles: needed });
  if (compact && offered.length === 0) {
    return <p className="xus-note" role="note" data-organization-role-refusal="">{sentence}</p>;
  }
  return (
    <section className="staff-authoring-hint" role="note" aria-label={t("orgRoleRefusal.label", { page })} data-organization-role-refusal="">
      <h2>{t("orgRoleRefusal.title", { page })}</h2>
      <p>{sentence}</p>
      {offered.length > 0 && <div className="staff-authoring-hint__actions" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        {offered.map((role) => <button key={role} type="button" onClick={() => onWear(role)}>
          {t("staffAuthoring.wearHat", { hat: t(ROLE_LABEL_KEYS[role]) })}
        </button>)}
      </div>}
    </section>
  );
}
