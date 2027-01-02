// The notice a Steward and the leaders of a chapter get when a member
// deletes their account, as the database wrote it (private.notification_copy,
// chapter.member_account_deleted), in the reader's language. After 30 days the
// title no longer holds the name. Shared by the website and the phone apps.
export const ACCOUNT_DELETED_NOTICE_KEY = "chapter.member_account_deleted";

const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  es: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
};
const NAMELESS = { en: "A worker", es: "Un trabajador" };
// The database writes member, this edition shows worker; both are read.
const STORED_NAMELESS = { en: ["A member", "A worker"], es: ["Un miembro", "Un trabajador"] };
const TITLE_END = { en: " deleted their account", es: " eliminó su cuenta" };
const BODY = {
  en: /^They deleted their Union Ground account on ([A-Z][a-z]+) (\d{1,2}), (\d{4}) and are no longer in the (?:member|worker) list\.$/,
  es: /^Eliminó su cuenta de Union Ground el (\d{1,2}) de ([a-z]+) de (\d{4}) y ya no aparece en la lista de (?:miembros|trabajadores)\.$/,
};

function readDate(text, lang) {
  const match = BODY[lang].exec(text);
  if (!match) return null;
  const [day, word, year] = lang === "es" ? [match[1], match[2], match[3]] : [match[2], match[1], match[3]];
  const month = MONTHS[lang].indexOf(word);
  return month < 0 ? null : { day, month, year };
}

/** The title and body for the reader, or null when this is not that notice as the database writes it. */
export function accountDeletedNotice(title, body, lang) {
  const stored = ["en", "es"].find((language) => String(title).endsWith(TITLE_END[language]));
  const date = stored ? readDate(String(body), stored) : null;
  const name = stored ? title.slice(0, -TITLE_END[stored].length) : "";
  if (!date || !name) return null;
  const show = lang === "es" ? "es" : "en";
  return {
    title: `${STORED_NAMELESS[stored].includes(name) ? NAMELESS[show] : name}${TITLE_END[show]}`,
    body: show === "es"
      ? `Eliminó su cuenta de Union Ground el ${date.day} de ${MONTHS.es[date.month]} de ${date.year} y ya no aparece en la lista de trabajadores.`
      : `They deleted their Union Ground account on ${MONTHS.en[date.month]} ${date.day}, ${date.year} and are no longer in the worker list.`,
  };
}
