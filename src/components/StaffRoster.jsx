import { EmptyState } from "./Primitives.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { ROLE_LABEL_KEYS, PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { useWorkspace, workspaceHref } from "./WorkspacePages.jsx";
import "./StaffRoster.css";

export function StaffSetupLinks({ viewerRole, roles = [] }) {
  const { t } = useLang();
  const workspace = useWorkspace();
  const link = (path, label) => <a href={workspaceHref(path)} onClick={(event) => {
    if (!workspace || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    workspace.open(path);
  }}>{t(label)}</a>;
  if (roles.includes("admin")) {
    return <span className="ach-setup-links">{link("/m/admin/access", "admin.rolesTitle")} · {link("/m/admin/invitations", "admin.inviteTitle")}</span>;
  }
  if (viewerRole === "vp") {
    return <span className="ach-setup-links">{link("/m/vp/invitations", "admin.inviteTitle")} · {t("staffSetup.presidentStewardHelp")}</span>;
  }
  return <span className="ach-setup-links">{t("staffSetup.advisorStewardHelp")}</span>;
}

// The staff roster list shared by the VP, advisor and admin planes. All three
// carried the same rows byte-for-byte; the only real difference is that the
// admin plane hangs a revoke control off each role chip, which is what
// `renderRoleChip` is for. Everything else — the card surface, the avatar, the
// row rhythm — stays in one place so a plane cannot drift into looking like a
// different product.
//
// Wave 2e restyles the list to the prototype's roster grid: a flush card whose
// rows reflow at repeat(auto-fit, minmax(212px, 1fr)) instead of one row per
// line. The card header the prototype draws above the grid is NOT rendered
// here — each plane titles this list differently ("Leadership team" on the VP
// and advisor planes, "Staff roles" on the admin plane), so the header stays
// with the caller (the advisor plane wraps the card in .ach-roster-wrap to sit
// its header flush on top). Admin can also supply references for namesakes.
//
// `t` is read from the language context rather than passed in: the role labels
// must follow the reader's language like every other staff-plane string.
function defaultRoleChip(role, label) {
  return <span key={role} className="reward-chip reward-chip--tier" data-role={role}>{label}</span>;
}

// The avatar takes the colour of the person's senior desk from the role marker
// tokens the rail already uses, so the grid reads by role instead of twelve
// identical discs.
const ROLE_SENIORITY = ["vp", "admin", "coordinator", "advisor", "steward"];
function leadRole(roles = []) {
  return ROLE_SENIORITY.find((role) => roles.includes(role)) ?? null;
}

export function StaffRoster({ roster, renderRoleChip = defaultRoleChip, references }) {
  const { t } = useLang();
  const people = roster || [];
  return (
    <div className={PLANE_CARD_CLASS + " plane-card--flush ach-roster"}>
      {people.length === 0 && <EmptyState><p>{t("vp.rosterEmpty")}</p></EmptyState>}
      <div className="ach-roster__grid">
        {people.map((person) => (
          <div key={person.userId} className="ach-roster__row">
            <span className="ach-roster__avatar" data-role={leadRole(person.roles || []) ?? undefined} aria-hidden="true">{person.initials}</span>
            <div className="ach-roster__copy">
              <strong className="ach-roster__name">{person.fullName}</strong>
              {references?.has(person.userId) && <small className="ach-roster__role">
                {[person.chapterName, references.get(person.userId)].filter(Boolean).join(" · ")}
              </small>}
              {person.memberSince ? <small className="ach-roster__role">{t("today.memberSince", { year: person.memberSince })}</small> : null}
            </div>
            <span className="ach-roster__chips">
              {(person.roles || []).map((role) => renderRoleChip(role, ROLE_LABEL_KEYS[role] ? t(ROLE_LABEL_KEYS[role]) : role, person))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
