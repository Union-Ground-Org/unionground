// What a page says after a case assignment, from the server's own
// answer (public.assign_member_case). Each part of the change answers "told",
// "not_told" or "self" (the person saving, who gets no notice). A database
// without the notices answers nothing at all (null): then the people on the case
// were not told. The member may have been, so no sentence denies that.
// Shared by the website and the phone apps.
const PARTS = ["steward", "coordinator", "formerSteward", "formerCoordinator", "member"];

const COPY = {
  en: {
    and: "and",
    steward: "the committee member",
    coordinator: "the campaign lead",
    formerSteward: "the committee member who had the issue",
    formerCoordinator: "the campaign lead who had the issue",
    member: "the worker",
    told: "Told in Union Ground: {people}.",
    notTold: "Not told: {people}. Tell them yourself.",
    unknown: "The answer to your earlier save was lost, so it is not known who was told. Check with them yourself.",
    nobody: "The people on this issue were not told automatically. Tell them, and the worker, yourself.",
    bulkTold: "Told in Union Ground about these issues: {people}.",
    bulkNobody: "The people on these issues were not told automatically. Tell them, and the workers, yourself.",
  },
  es: {
    and: "y",
    steward: "miembro del comité",
    coordinator: "líder de campaña",
    formerSteward: "miembro del comité que tenía el asunto",
    formerCoordinator: "líder de campaña que tenía el asunto",
    member: "trabajador",
    told: "Recibieron un aviso en Union Ground: {people}.",
    notTold: "No recibieron aviso: {people}. Avísales tú.",
    unknown: "Se perdió la respuesta a lo que guardaste antes, así que no se sabe quién recibió un aviso. Compruébalo tú con esas personas.",
    nobody: "Las personas a cargo del asunto no recibieron un aviso automático. Avísales tú, y también al trabajador.",
    bulkTold: "Recibieron un aviso en Union Ground sobre estos asuntos: {people}.",
    bulkNobody: "Las personas a cargo de estos asuntos no recibieron un aviso automático. Avísales tú, y también a sus trabajadores.",
  },
};

const words = (lang) => COPY[lang === "es" ? "es" : "en"];
const isAnswer = (answer) => answer !== null && typeof answer === "object";
const partsWith = (answer, state) => (isAnswer(answer) ? PARTS.filter((part) => answer[part] === state) : []);

// Joined here: the phones' engine has no Intl.ListFormat. No Spanish name above
// starts with an "i" sound, so "y" never has to become "e".
function listed(copy, names) {
  if (names.length < 2) return names.join("");
  const comma = copy === COPY.en && names.length > 2 ? "," : "";
  return `${names.slice(0, -1).join(", ")}${comma} ${copy.and} ${names.at(-1)}`;
}

function named(lang, key, parts) {
  if (parts.length === 0) return "";
  const copy = words(lang);
  const people = listed(copy, parts.map((part) => copy[part]));
  return copy[key].replace("{people}", () => people);
}

/** One saved assignment. Empty when the save changed nobody's assignment. */
export function assignmentNoticeText(lang, answer) {
  if (!isAnswer(answer)) return words(lang).nobody;
  return [named(lang, "told", partsWith(answer, "told")), named(lang, "notTold", partsWith(answer, "not_told"))].filter(Boolean).join(" ");
}

/** A save sent again after a lost answer: it is stored, and only the lost answer said who was told. */
export function assignmentUnknownText(lang) {
  return words(lang).unknown;
}

/** The line for one case of a batch: only who was not told. */
export function assignmentNotToldText(lang, answer) {
  return named(lang, "notTold", partsWith(answer, "not_told"));
}

/** The line above a batch, over the answers of the cases that were saved: only the parts that somebody was told in. */
export function bulkAssignmentNoticeText(lang, answers) {
  if (answers.length === 0) return "";
  if (!answers.every(isAnswer)) return words(lang).bulkNobody;
  return named(lang, "bulkTold", PARTS.filter((part) => answers.some((answer) => answer[part] === "told")));
}
