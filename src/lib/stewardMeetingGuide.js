// A short guide a Steward
// reads before a meeting with management, inside the member's case. The website
// and both phone apps share these words. "What to ask" shows first; the rest
// opens under Show everything. Nothing is typed or saved here, and nothing is
// sent unless the Steward shares chosen parts with the member
// (stewardMemberShare.js). "On this case" says what the record already holds
// and what is still missing before the meeting. The sentences
// under "What you may hear" are examples, not quotations, and none of this says
// what the law is: for that it links to the rights guides' own words.
export const STEWARD_MEETING_GUIDE = Object.freeze({
  en: Object.freeze({
    title: "Prepare for a meeting with management",
    intro: "Only you see this. Nothing here is saved or sent.",
    introShare: "Only you see this. Nothing here is saved, and nothing is sent unless you share it with the worker below.",
    onCase: "On this issue",
    notes: "What happened",
    notesOne: "1 issue note, from {date}.",
    notesMany: "{count} issue notes, the latest from {date}.",
    notesNone: "No issue note yet. Ask the worker who, what, when and where, and write it down.",
    notesUnread: "The issue notes could not be read. Check the issue history.",
    documents: "Documents",
    documentsNone: "None yet. Ask what there is in writing, and add it under Documents.",
    documentsNoneFiles: "None yet. Ask what there is in writing, and add it under Files.",
    documentsLoading: "Checking…",
    documentsUnread: "Could not be read. Look under Documents.",
    documentsUnreadFiles: "Not read yet. Look under Files.",
    articles: "Contract articles",
    deadline: "Next deadline",
    noDeadline: "No deadline is recorded on this issue.",
    deadlineUnread: "The step deadlines were not read here. Check them in the issue tools.",
    after: "After the meeting",
    afterNote: "Write down what was agreed, who does what, and by when. Saved as an issue note, it stays with the issue, and the worker can read it.",
    afterStart: "Start a note on what was agreed",
    ask: "What to ask",
    askItems: Object.freeze([
      "What is the concern, and when did it happen?",
      "Who raised it, and what is there in writing that we can see?",
      "Which rule or contract article does it rest on?",
      "How was the same thing handled for others?",
      "What happens next, and by what date?",
    ]),
    noClause: "No contract article is recorded on this issue. Look for the one that applies before you go in.",
    clauseInTools: "To change the contract articles, open Tools, then More issue tools, then Contract articles.",
    more: "Show everything",
    less: "Show less",
    hear: "What you may hear",
    hearNote: "Examples, and a calm way to answer each one.",
    hearItems: Object.freeze([
      Object.freeze({ said: "“This is just a conversation.”", answer: "Ask if it could lead to discipline, and write down the answer." }),
      Object.freeze({ said: "“We can't share that.”", answer: "Ask for the reason, and ask to have it in writing." }),
      Object.freeze({ said: "“Everyone follows this rule.”", answer: "Ask to see the rule and how it was used before." }),
      Object.freeze({ said: "“We need an answer today.”", answer: "Ask for time to check the facts and the contract." }),
    ]),
    member: "What the worker can do",
    memberItems: Object.freeze([
      "Tell what happened in their own words, and take their time.",
      "Ask for a break to talk with you alone.",
      "Write down who was there and what was said.",
      "Ask for a copy of anything they are asked to sign.",
    ]),
  }),
  es: Object.freeze({
    title: "Prepárate para una reunión con la gerencia",
    intro: "Solo tú ves esto. Nada de esto se guarda ni se envía.",
    introShare: "Solo tú ves esto. Nada de esto se guarda, y no se envía nada si no lo compartes con el trabajador más abajo.",
    onCase: "En este caso",
    notes: "Qué pasó",
    notesOne: "1 nota del asunto, del {date}.",
    notesMany: "{count} notas del asunto, la última del {date}.",
    notesNone: "Todavía no hay ninguna nota del asunto. Pregunta al trabajador quién, qué, cuándo y dónde, y anótalo.",
    notesUnread: "No se pudieron leer las notas del asunto. Consulta el historial del asunto.",
    documents: "Documentos",
    documentsNone: "Todavía ninguno. Pregunta qué hay por escrito y añádelo en Documentos.",
    documentsNoneFiles: "Todavía ninguno. Pregunta qué hay por escrito y añádelo en Archivos.",
    documentsLoading: "Comprobando…",
    documentsUnread: "No se pudieron leer. Mira en Documentos.",
    documentsUnreadFiles: "Todavía no se leyeron. Mira en Archivos.",
    articles: "Artículos del contrato",
    deadline: "Próximo plazo",
    noDeadline: "Este asunto no tiene ningún plazo registrado.",
    deadlineUnread: "Los plazos de los pasos no se leyeron aquí. Compruébalos en las herramientas del asunto.",
    after: "Después de la reunión",
    afterNote: "Anota lo que se acordó, quién hace qué y para cuándo. Guardado como nota del asunto, queda con el asunto y el trabajador puede leerlo.",
    afterStart: "Empezar una nota sobre lo acordado",
    ask: "Qué preguntar",
    askItems: Object.freeze([
      "¿Cuál es el problema y cuándo pasó?",
      "¿Quién lo planteó y qué hay por escrito que podamos ver?",
      "¿En qué regla o artículo del contrato se basa?",
      "¿Cómo se trató lo mismo con otras personas?",
      "¿Qué sigue y para qué fecha?",
    ]),
    noClause: "Este asunto no tiene ningún artículo del contrato registrado. Busca el que corresponda antes de entrar.",
    clauseInTools: "Para cambiar los artículos del contrato, abre Herramientas, luego Más herramientas del asunto y después Artículos del contrato.",
    more: "Mostrar todo",
    less: "Mostrar menos",
    hear: "Qué puedes oír",
    hearNote: "Ejemplos, y una forma tranquila de responder a cada uno.",
    hearItems: Object.freeze([
      Object.freeze({ said: "“Esto es solo una conversación.”", answer: "Pregunta si podría llevar a una sanción y anota la respuesta." }),
      Object.freeze({ said: "“No podemos compartir eso.”", answer: "Pregunta el motivo y pídelo por escrito." }),
      Object.freeze({ said: "“Todos siguen esta regla.”", answer: "Pide ver la regla y cómo se aplicó antes." }),
      Object.freeze({ said: "“Necesitamos una respuesta hoy.”", answer: "Pide tiempo para revisar los hechos y el contrato." }),
    ]),
    member: "Qué puede hacer el trabajador",
    memberItems: Object.freeze([
      "Contar lo que pasó con sus propias palabras y sin prisa.",
      "Pedir una pausa para hablar contigo a solas.",
      "Anotar quién estaba y qué se dijo.",
      "Pedir una copia de todo lo que le pidan firmar.",
    ]),
  }),
});

/** @param {string | null | undefined} lang */
export function stewardMeetingGuide(lang) {
  return STEWARD_MEETING_GUIDE[lang === "es" ? "es" : "en"];
}

// What was agreed at a meeting is an ordinary case note that starts with this
// line, in either language. The outline is a start to write on; the note's own
// audience line says who can read it.
const AGREED_OUTLINE = Object.freeze({
  en: Object.freeze(["What was agreed at the meeting", "Date of the meeting: ", "Who was there: ", "What was agreed: ", "Who does what, and by when: ", "Still open: "]),
  es: Object.freeze(["Lo que se acordó en la reunión", "Fecha de la reunión: ", "Quién estuvo: ", "Qué se acordó: ", "Quién hace qué y para cuándo: ", "Qué queda pendiente: "]),
});

/** @param {string | null | undefined} lang */
export function agreedNoteOutline(lang) {
  return AGREED_OUTLINE[lang === "es" ? "es" : "en"].join("\n");
}

/**
 * What was agreed, from the newest saved case note that holds the outline: the
 * text from the outline's first line on, so words typed above it stay out.
 * @param {readonly { body?: string | null, createdAt?: string | null }[] | null | undefined} updates
 * @returns {{ body: string, createdAt: string } | null}
 */
export function latestAgreedNote(updates) {
  const titles = [AGREED_OUTLINE.en[0], AGREED_OUTLINE.es[0]];
  const found = (updates ?? []).flatMap((row) => {
    const lines = String(row.body ?? "").split("\n");
    const start = lines.findIndex((line) => titles.includes(line.trim()));
    return start < 0 ? [] : [{ body: lines.slice(start).join("\n").trim(), createdAt: row.createdAt ?? "" }];
  });
  return found.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
}
