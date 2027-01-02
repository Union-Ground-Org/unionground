// The one name of each role, in English and Spanish, by the role's stored key.
// The database writes the same names into notices (private.role_name, since
// 20261221067270). A third and fourth entry are the names it wrote before: a
// notice sent earlier keeps them, and is still recognised by them.
export const ROLE_NAMES = Object.freeze({
  steward: ["Committee member", "Miembro del comité", "Steward", "Delegado/a"],
  coordinator: ["Campaign lead", "Líder de campaña", "Grievance coordinator", "Coordinador/a de quejas"],
  regional_rep: ["Regional rep", "Representante regional"],
  advisor: ["Advisor", "Asesor/a"],
  admin: ["Admin", "Administrador/a"],
  vp: ["Campaign chair", "Presidencia de campaña", "President", "Presidente/a"],
  secretary: ["Secretary", "Secretario/a"],
  records: ["Records only", "Solo registros"],
  treasurer: ["Treasurer", "Tesorero/a"],
  organizer: ["Organizer", "Organizador/a"],
  roster: ["Roster officer", "Encargado/a de la lista"],
});

/** @param {string | null | undefined} role @param {string} lang @returns {string | null} */
export function roleName(role, lang) {
  return role && Object.hasOwn(ROLE_NAMES, role) ? ROLE_NAMES[role][lang === "es" ? 1 : 0] : null;
}
