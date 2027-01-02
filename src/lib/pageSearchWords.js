// The words an
// Admin types for a job, in English and Spanish, by the key of the page that
// does it. Command search reads them beside the page's own name in either
// language, so a page is found by what it is for ("export", "teléfono") and
// not only by its title. A page nobody may open is never offered by its words:
// they are added to entries the worn hat already has.
const WORDS = Object.freeze({
  "admin-member-directory": [
    "contacts", "contact details", "phone numbers", "export members", "download member list", "CSV",
    "contactos", "datos de contacto", "números de teléfono", "exportar miembros", "descargar lista de miembros",
  ],
  "admin-member-operations": [
    "import members", "upload CSV", "contact details", "phone numbers", "edit member record", "bulk update",
    "importar miembros", "subir CSV", "datos de contacto", "números de teléfono", "editar registro de miembro", "actualizar varios",
  ],
  "admin-access": [
    "roles", "permissions", "delegate", "add an admin", "give access", "remove access",
    "permisos", "delegar", "agregar administrador", "dar acceso", "quitar acceso",
  ],
  "admin-configuration": ["settings", "options", "turn on", "turn off", "ajustes", "configuración", "opciones", "activar", "desactivar"],
  "admin-invitations": ["add member", "new member", "agregar miembro", "nuevo miembro"],
  "admin-roster-import": ["bulk invite", "upload names", "invitar a varios", "subir nombres"],
  "admin-labels": ["rename", "wording", "cambiar nombre", "términos"],
  "admin-organization-audit": ["history", "log", "who changed", "historial", "registro", "quién cambió"],
  "admin-billing": ["invoice", "payment", "factura", "pago"],
});

/** @param {string} key @returns {readonly string[]} */
export function pageSearchWords(key) {
  return Object.hasOwn(WORDS, key) ? WORDS[/** @type {keyof typeof WORDS} */ (key)] : [];
}

/** A menu row with its own search words and those above.
 * @template {{ key: string, keywords?: readonly string[] }} Row @param {Row} row */
export function withPageSearchWords(row) {
  return { ...row, keywords: [...(row.keywords ?? []), ...pageSearchWords(row.key)] };
}

export const PAGE_SEARCH_WORD_KEYS = Object.freeze(Object.keys(WORDS));
