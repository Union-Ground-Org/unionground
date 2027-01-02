// Chapters where a submitted form waits because no Steward can read it,
// for whoever can appoint one (public.get_forms_without_steward).
// The website and both phone apps read the same answer through this file.
import { readNoticeValues } from "./setbackNoticeCopy.js";

const SHOWS = new Set(["number", "some", "members"]);
const text = (value) => typeof value === "string" && value.trim() !== "";

// The database may be older than the app: then the call does not exist, and
// there is nothing to say. PostgREST answers PGRST202; a direct call 42883.
export const formsWithoutStewardUnavailable = (error) => ["PGRST202", "42883"].includes(error?.code);

// A number is shown only where the server gives one; it withholds it where it
// could point to whoever sent a form.
export function formsWithoutStewardRows(answer) {
  if (!Array.isArray(answer)) throw new Error("Forms without a Steward: unexpected answer");
  return answer.filter((row) => text(row?.chapterId) && text(row.chapterName) && SHOWS.has(row.shows)).map((row) => {
    const count = row.shows === "number" && Number.isInteger(row.forms) && row.forms > 0 ? row.forms : null;
    return {
      chapterId: row.chapterId,
      chapterName: row.chapterName,
      shows: row.shows === "number" && count === null ? "some" : row.shows,
      count,
      units: (Array.isArray(row.units) ? row.units : []).filter((unit) => text(unit?.name)).map((unit) => unit.name),
    };
  });
}

// The first units by name, and how many more there are.
const FORMS_WITHOUT_STEWARD_UNITS = 6;
export function formsWithoutStewardUnits(units) {
  return { names: units.slice(0, FORMS_WITHOUT_STEWARD_UNITS).join(", "), more: Math.max(0, units.length - FORMS_WITHOUT_STEWARD_UNITS) };
}

// The officers' two notices (private.notification_copy). The chapter's name is
// the only thing filled in, and it is shown exactly as stored.
export const formStewardNotices = new Map([
  ["form.steward.missing", {
    kind: "forms",
    en: ["A form is waiting and no committee member can read it", "This is in {value}. The form may have a deadline. Assign a committee member so that somebody can read it."],
    es: ["Hay un formulario en espera y nadie puede leerlo", "Es en {value}. El formulario puede tener un plazo. Asigna a alguien como miembro del comité para que pueda leerlo."],
  }],
  ["form.steward.members", {
    kind: "forms",
    en: ["Some workers have no committee member for their forms", "This is in {value}. Nobody can read what they send, not even a form with a deadline. Assign a committee member for them."],
    es: ["Algunos trabajadores no tienen miembro del comité para sus formularios", "Es en {value}. Nadie puede leer lo que envían, ni siquiera un formulario con plazo. Asigna a alguien como su miembro del comité."],
  }],
]);

/**
 * One of them in the reader's language, whichever language it was stored in.
 * @param {{kind: string, title: string, body: string}} row
 * @param {string | null | undefined} copyKey
 * @param {"en" | "es"} language
 * @returns {{title: string, body: string} | null}
 */
export function formStewardNotice(row, copyKey, language) {
  const notice = formStewardNotices.get(copyKey ?? "");
  if (!notice || row.kind !== notice.kind) return null;
  for (const [title, body] of [notice.en, notice.es]) {
    const values = row.title === title ? readNoticeValues(body, row.body) : null;
    if (values) return { title: notice[language][0], body: notice[language][1].replace("{value}", () => values[0]) };
  }
  return null;
}
