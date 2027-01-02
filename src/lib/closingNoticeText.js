// What a page says after staff close or reopen a case, from the server's
// own answer (private.tell_case_status_change): for each case what happened to the
// member's and the Steward's notice. "told" is a stored notice, "self" is the person
// saving, "member" a Steward whose own case it is, "none" a case without a Steward.
// A database without these notices answers nothing (null): then this page does not
// know who was told and never says that anybody was. Shared by the website and the
// phone apps.

/**
 * @typedef {{ caseId?: string, change?: string, member?: string | null, steward?: string | null }} ClosingNotice
 * @typedef {ClosingNotice[] | null | undefined} ClosingNotices
 */

const COPY = {
  en: {
    member: "the worker",
    steward: "the committee member",
    both: "the worker and the committee member",
    told: "Told in Union Ground: {people}.",
    notTold: "Not told: {people}. Tell them yourself.",
    none: "No committee member is assigned to this issue.",
    unknown: "This page can’t say who was told. Tell the worker and the committee member yourself.",
    members: "the workers",
    stewards: "the committee members",
    boths: "the workers and the committee members",
    bulkTold: "Told in Union Ground about these issues: {people}.",
    bulkToldSome: "Told in Union Ground about these issues, except where a line below says otherwise: {people}.",
    bulkUnknown: "This page can’t say who was told about these issues. Tell the workers and the committee members yourself.",
  },
  es: {
    member: "trabajador",
    steward: "miembro del comité",
    both: "trabajador y miembro del comité",
    told: "Recibieron un aviso en Union Ground: {people}.",
    notTold: "No recibieron aviso: {people}. Avísales tú.",
    none: "Este asunto no tiene miembro del comité.",
    unknown: "Esta página no puede decir quién recibió un aviso. Avisa tú al trabajador y a su miembro del comité.",
    members: "trabajadores",
    stewards: "miembros del comité",
    boths: "trabajadores y miembros del comité",
    bulkTold: "Recibieron un aviso en Union Ground sobre estos asuntos: {people}.",
    bulkToldSome: "Recibieron un aviso en Union Ground sobre estos asuntos, salvo donde una línea de abajo diga otra cosa: {people}.",
    bulkUnknown: "Esta página no puede decir quién recibió un aviso sobre estos asuntos. Avisa tú a los trabajadores y a sus miembros del comité.",
  },
};
const words = (/** @type {string} */ lang) => COPY[lang === "es" ? "es" : "en"];

const parts = (/** @type {ClosingNotice} */ notice, /** @type {string} */ state) => ({ member: notice.member === state, steward: notice.steward === state });

function named(/** @type {string} */ template, /** @type {{ member: boolean, steward: boolean }} */ who, /** @type {[string, string, string]} */ [member, steward, both]) {
  if (!who.member && !who.steward) return "";
  return template.replace("{people}", () => (who.member && who.steward ? both : who.member ? member : steward));
}

/**
 * One case. Empty when the save closed or reopened nothing.
 * @param {string} lang
 * @param {ClosingNotices} told
 */
export function closingNoticeText(lang, told) {
  const copy = words(lang);
  if (!Array.isArray(told)) return copy.unknown;
  const [notice] = told;
  if (!notice) return "";
  /** @type {[string, string, string]} */
  const names = [copy.member, copy.steward, copy.both];
  return [named(copy.told, parts(notice, "told"), names), named(copy.notTold, parts(notice, "not_told"), names),
    notice.steward === "none" ? copy.none : ""].filter(Boolean).join(" ");
}

/**
 * The line for one case of several: only what still has to be done by hand.
 * @param {string} lang
 * @param {ClosingNotice | undefined} notice
 */
export function closingNotToldText(lang, notice) {
  const copy = words(lang);
  if (!notice) return "";
  return [named(copy.notTold, parts(notice, "not_told"), [copy.member, copy.steward, copy.both]), notice.steward === "none" ? copy.none : ""].filter(Boolean).join(" ");
}

/**
 * The line above several cases that were saved together.
 * @param {string} lang
 * @param {ClosingNotices} told
 */
export function bulkClosingNoticeText(lang, told) {
  const copy = words(lang);
  if (!Array.isArray(told)) return copy.bulkUnknown;
  const some = told.some((notice) => closingNotToldText(lang, notice));
  return named(some ? copy.bulkToldSome : copy.bulkTold,
    { member: told.some((notice) => notice.member === "told"), steward: told.some((notice) => notice.steward === "told") }, [copy.members, copy.stewards, copy.boths]);
}
