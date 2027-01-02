// BUG-UNIONGROUND-COMPASS-MIXES-SPANISH-AND-MISSES-UNION-FACTS-20261224
// (#16169). Compass answers in one language: the question's. Which one is
// decided here, in code, from the words of the question, and an answer that a
// model wrote is held to it before anyone sees it.
//
// Only everyday words that belong to one of the two languages count. A word
// that both have ("no", "a", "me", "has", "son", "union") is on neither list.
// A capitalized word after the first is a name or a title and is not counted,
// so "Las Vegas" or a cited English title does not decide anything.
const ENGLISH = new Set(`
the of to and is are was were be been i my we our you your they their he she his her it its this that these those there here
what which who whose when where why how many much does do did can could should would will must may have had not don't isn't can't
in on at for from with without about by as or but if than then any some all each every between under within before after during
tell ask check find get need want say says explain help please thanks hello contact speak talk
members forms available contract agreement grievance steward rights deadline source answer question days hours leave pay overtime vacation
`.trim().split(/\s+/));
const SPANISH = new Set(`
el la los las del al de que en un una unos unas y con para por su sus mi mis tu tus te se lo le les es esta estan ser fue hay
este esto estos estas ese esa eso como cual cuales cuando cuanto cuanta cuantos cuantas donde quien quienes porque si mas pero sobre segun
entre desde hasta sin tiene tienen tienes tengo tenemos puede pueden puedes puedo podemos debe deben debes debo tambien ya muy todo todos toda todas
todavia cada nuestro nuestra nuestros nuestras dice dicen pide pidele consulta pregunta preguntale busca dime ayude ayuda verificarlo
contacta contacte habla hable llama llame comunicate acude
gracias hola miembros formularios disponibles convenio contrato sindicato sindical delegado delegada queja quejas derecho derechos plazo
fuente verificada respuesta dias horas licencia licencias pago pagos salario salarios sueldo aumento vacaciones feriado feriados
descanso descansos almuerzo comida trabajo turno turnos horario antiguedad permiso permisos enfermedad despido despidos disciplina seguro
seguridad arbitraje evaluacion cuotas acoso represalias
`.trim().split(/\s+/));

const plain = (text) => String(text ?? "").normalize("NFD").replace(/\p{M}+/gu, "").normalize("NFC");

// How many words of a passage belong to each language alone.
function languageWords(text) {
  const original = String(text ?? "").normalize("NFKC").replace(/[’]/gu, "'");
  const shouting = original === original.toUpperCase();
  let en = 0;
  let es = /[¿¡ñÑ]/u.test(original) ? 1 : 0;
  for (const [index, token] of (original.match(/\p{L}+(?:'\p{L}+)?/gu) ?? []).entries()) {
    const lower = token.toLowerCase();
    if (index > 0 && !shouting && token !== lower) continue;
    const word = plain(lower);
    if (SPANISH.has(word)) es += 1;
    // "How's" and "what's" count as their first word.
    else if (ENGLISH.has(lower) || ENGLISH.has(lower.split("'")[0])) en += 1;
  }
  return { en, es };
}

/**
 * The language a question is asked in: "en", "es", or null when its words do
 * not say ("Weingarten?"). The request carries no app language, so a null is
 * left to the client, which puts the fixed replies in the reader's own.
 */
export function questionLanguage(question) {
  const { en, es } = languageWords(question);
  return en === es ? null : es > en ? "es" : "en";
}

// Sentences and clauses, and what stands between quotation marks or brackets
// on its own: "To check it, “Pide a tu Delegado/a ...”" is one of each language.
const CLAUSES = /[.!?;:\n"“”«»()[\]]+/u;
const QUOTED = /"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/gu;
// A sentence that speaks to the reader ("Pide a tu Delegado/a", "ask your
// Steward") is advice, whatever its capitals or its length.
const TO_THE_READER = /(?<!\p{L})(?:tu|tus|te|you|your)(?!\p{L})|^\P{L}*(?:ask|contact|speak|talk|pide|consulta|contacta|habla|llama|acude)(?!\p{L})/iu;
// A contract term given in English after the Spanish words for it:
// "la lista de horas extra (the list of overtime hours)".
const shortTerm = (bracketed) => (bracketed.match(/\p{L}+/gu) ?? []).length <= 6 && !TO_THE_READER.test(bracketed);
const withoutQuotes = (text) => text.replace(QUOTED, " ").replace(/\([^()\n]*\)/gu, (part) => (shortTerm(part) ? " " : part));

// "Hours of Work and Mandatory Overtime": a title, whose longer words are all
// capitalized, is a name in any language and not a sentence of the answer.
function isTitle(clause) {
  const long = clause.match(/\p{L}{4,}/gu) ?? [];
  return long.length >= 2 && !TO_THE_READER.test(clause) && clause !== clause.toUpperCase() && long.every((word) => /^\p{Lu}/u.test(word));
}

// The names an answer may cite as they are written: each source's title and
// reference line, whole or by the parts of the line ("Know your rights").
function withoutNames(text, names) {
  const parts = names.flatMap((name) => (typeof name === "string" ? [name, ...name.split("·")] : []))
    .map((name) => name.trim()).filter((name) => /\p{L}\P{L}+\p{L}/u.test(name)).sort((a, b) => b.length - a.length);
  return parts.reduce((rest, name) => rest.replaceAll(name, " "), text);
}

// The language a clause is plainly written in: two words of it at least, and
// more than of the other one. A shorter clause says nothing.
function clauseLanguage(clause) {
  if (isTitle(clause)) return null;
  const { en, es } = languageWords(clause);
  if (es >= 2 && es > en) return "es";
  if (en >= 2 && en > es) return "en";
  return null;
}

/**
 * Whether an answer is written in one language throughout, and in the
 * question's when that is known. The contracts are in English, so a Spanish
 * answer may quote their words between quotation marks, or give a short term
 * in brackets. `names` are the titles
 * and references of the sources the answer was given: it may cite them as
 * written, in either language.
 */
export function answerKeepsLanguage(answer, language = null, names = []) {
  const text = withoutNames(String(answer ?? ""), names);
  const languages = (passage) => new Set(passage.split(CLAUSES).map(clauseLanguage).filter(Boolean));
  const unquoted = languages(withoutQuotes(text));
  // After a question that says neither, an answer that is Spanish around its
  // quotations is a Spanish answer.
  const found = language === "es" || !language && unquoted.size === 1 && unquoted.has("es") ? unquoted : languages(text);
  if (language) found.add(language);
  return found.size <= 1;
}
