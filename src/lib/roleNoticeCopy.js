import { ROLE_NAMES } from "./roleNames.js";
import { storedRoleWord } from "./storedNoticeWords.js";
import { readNoticeValues } from "./setbackNoticeCopy.js";

// A role or a region was given, changed or ended
// (private.notify_role_change). The website and the phones read the same texts.
// Each notice names who made the change first in its body. roleAt: which value
// of the title is a role's name. daysAt: which value of the body is a range of days.
export const roleNotices = new Map([
  ["role.given", {
    kind: "general",
    en: ["You now have the {value} role in {value}", "{value} gave you this role. Access history on the website shows every change to your roles."],
    es: ["Ahora tienes el rol de {value} en {value}", "{value} te dio este rol. El Historial de acceso del sitio web muestra cada cambio en tus roles."],
    roleAt: 0,
  }],
  ["role.given.regional_rep", {
    kind: "general",
    en: ["You now have the {value} role in {value}", "{value} gave you this role. An Advisor or an Admin assigns your region."],
    es: ["Ahora tienes el rol de {value} en {value}", "{value} te dio este rol. Quien tenga el rol de Asesor/a o Administrador/a asigna tu región."],
    roleAt: 0,
  }],
  ["role.changed", {
    kind: "general",
    en: ["Your {value} role in {value} changed", "{value} changed what it covers. It now covers {value}."],
    es: ["Cambió tu rol de {value} en {value}", "{value} cambió su alcance. Ahora cubre {value}."],
    roleAt: 0,
  }],
  ["role.ended", {
    kind: "general",
    en: ["Your {value} role in {value} has ended", "{value} ended it. You keep your own account and access as a worker. An Admin can tell you more."],
    es: ["Terminó tu rol de {value} en {value}", "{value} le puso fin. Conservas tu cuenta y tu acceso como trabajador. Quien tenga el rol de Administrador/a puede decirte más."],
    roleAt: 0,
  }],
  ["role.all_ended", {
    kind: "general",
    en: ["Your staff roles in {value} have ended", "{value} ended them. You keep your own account and access as a worker. An Admin can tell you more."],
    es: ["Terminaron tus roles de personal en {value}", "{value} les puso fin. Conservas tu cuenta y tu acceso como trabajador. Quien tenga el rol de Administrador/a puede decirte más."],
  }],
  ["role.several", {
    kind: "general",
    en: ["Several of your roles in {value} changed", "{value} changed them. Access history on the website shows each one."],
    es: ["Cambiaron varios de tus roles en {value}", "{value} los cambió. El Historial de acceso del sitio web muestra cada uno."],
  }],
  ["role.region_given", {
    kind: "general",
    en: ["You now cover {value} as {value}", "{value} gave you this region in {value}. Access history on the website shows every change to your roles."],
    es: ["Ahora cubres {value} como {value}", "{value} te asignó esta región en {value}. El Historial de acceso del sitio web muestra cada cambio en tus roles."],
    roleAt: 1,
  }],
  ["role.region_ended", {
    kind: "general",
    en: ["You no longer cover {value} as {value}", "{value} took this region in {value} from you. An Admin can tell you more."],
    es: ["Ya no cubres {value} como {value}", "{value} te quitó esta región en {value}. Quien tenga el rol de Administrador/a puede decirte más."],
    roleAt: 1,
  }],
  ["role.acting_given", {
    kind: "general",
    en: ["You are named acting {value} in {value}", "{value} named you. The days: {value}."],
    es: ["Tienes el cargo interino de {value} en {value}", "{value} te nombró. Los días: {value}."],
    roleAt: 0,
    daysAt: 1,
  }],
  ["role.acting_ended", {
    kind: "general",
    en: ["Your time as acting {value} in {value} has ended", "{value} ended it early. An Admin can tell you more."],
    es: ["Terminó tu cargo interino de {value} en {value}", "{value} le puso fin antes de la fecha. Quien tenga el rol de Administrador/a puede decirte más."],
    roleAt: 0,
  }],
  ["role.undone", {
    kind: "general",
    en: ["A change to your roles was undone", "{value} undid a practice change. Access history on the website shows the changes to your roles."],
    es: ["Se deshizo un cambio en tus roles", "{value} deshizo un cambio de práctica. El Historial de acceso del sitio web muestra los cambios en tus roles."],
  }],
]);

// The words the database writes into a notice in the language of delivery:
// private.role_name, and the name it gives to a person it cannot name.
const STORED_WORDS = [...Object.values(ROLE_NAMES), ["Someone in your union", "Una persona de tu sindicato"]];
const MONTHS = [["January", "enero"], ["February", "febrero"], ["March", "marzo"], ["April", "abril"], ["May", "mayo"],
  ["June", "junio"], ["July", "julio"], ["August", "agosto"], ["September", "septiembre"], ["October", "octubre"],
  ["November", "noviembre"], ["December", "diciembre"]];

const pick = (pairs, word, lang) => pairs.find((pair) => pair.includes(word))?.[lang === "es" ? 1 : 0];

/** @param {string} days @param {string} lang */
function daysIn(days, lang) {
  const read = days.split(/ through | al /).map((day) => {
    const en = /^([A-Z][a-z]+) (\d{1,2}), (\d{4})$/.exec(day);
    const es = /^(\d{1,2}) de ([a-z]+) de (\d{4})$/.exec(day);
    const [month, date, year] = en ? [en[1], en[2], en[3]] : es ? [es[2], es[1], es[3]] : [];
    const name = pick(MONTHS, month, lang);
    return name && (lang === "es" ? `${date} de ${name} de ${year}` : `${name} ${date}, ${year}`);
  });
  return read.length === 2 && read.every(Boolean) ? read.join(lang === "es" ? " al " : " through ") : days;
}

/**
 * The values of a role notice in the reader's language. Names of people,
 * places, units and regions stay as stored.
 * @param {{roleAt?: number, daysAt?: number}} notice
 * @param {{titleValues: string[], bodyValues: string[]}} values
 * @param {string} lang
 * @returns {{titleValues: string[], bodyValues: string[]}}
 */
export function roleNoticeValues(notice, values, lang) {
  const word = (value) => storedRoleWord(pick(STORED_WORDS, value, lang) ?? value);
  return {
    titleValues: values.titleValues.map((value, at) => (at === notice.roleAt ? word(value) : value)),
    bodyValues: values.bodyValues.map((value, at) => (at === 0 ? word(value) : at === notice.daysAt ? daysIn(value, lang) : value)),
  };
}

/**
 * A stored role notice in the reader's language, or null when the row is no
 * role notice or its text matches neither edition.
 * @param {{kind: string, title: string, body: string}} row
 * @param {string | null | undefined} copyKey
 * @param {"en" | "es"} language
 * @returns {{title: string, body: string} | null}
 */
export function presentRoleNotice(row, copyKey, language) {
  const notice = copyKey ? roleNotices.get(copyKey) : undefined;
  if (!notice || row.kind !== notice.kind) return null;
  for (const stored of [notice.en, notice.es]) {
    const titleValues = readNoticeValues(stored[0], row.title);
    const bodyValues = titleValues && readNoticeValues(stored[1], row.body);
    if (!bodyValues) continue;
    const values = roleNoticeValues(notice, { titleValues, bodyValues }, language);
    const fill = (text, list) => { let at = 0; return text.replace(/\{value\}/g, () => list[at++]); };
    return { title: fill(notice[language][0], values.titleValues), body: fill(notice[language][1], values.bodyValues) };
  }
  return null;
}
