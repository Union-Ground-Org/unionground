// The parts of a meeting's
// preparation a Steward may send to the case's own member, and the message they
// make. The website and both phone apps share these words. Nothing is chosen
// for the Steward, the preview is the message itself, and only these parts can
// be in it: a private reminder, a staff file or anything being typed cannot.
// The one text a person wrote is a saved case note, which the member can read.
const MEMBER_SHARE_MAX = 4000;
export const MEMBER_SHARE_PARTS = Object.freeze(["questions", "member", "clause", "next", "guide", "agreed"]);

export const STEWARD_MEMBER_SHARE = Object.freeze({
  en: Object.freeze({
    open: "Share with {name}",
    title: "Share with {name}",
    intro: "Choose what to send. It goes as a private message from you, and nothing you have not chosen goes with it.",
    readers: "In Messages, you and {name} can read it. If the campaign allows it, its other committee members can too. The employer cannot.",
    language: "Language of the message",
    languageFailed: "That language could not be loaded. Try again.",
    choose: "What to send",
    parts: Object.freeze({
      questions: "What you plan to ask",
      member: "What the worker can do at the meeting",
      clause: "The contract articles on the issue",
      next: "Where the issue is, and the next deadline",
      guide: "Where to read about retaliation",
      agreed: "What was agreed, from the issue note of {date}",
    }),
    agreedFirst: "To send what was agreed at the meeting, save it as an issue note first.",
    preview: "What {name} will read",
    previewEmpty: "Nothing yet. Choose at least one part.",
    agreedUnread: "The issue notes could not be read, so what was agreed cannot be sent from here now.",
    agreedOlder: "Only the latest {shown} of {all} issue notes are read here, and none of them holds what was agreed. If an older note does, it is in the issue history. If none does, save it as an issue note first.",
    tooLongNote: "The issue note is too long to send in one message. Save a shorter one first.",
    tooLong: "This is {count} characters over the limit of {max}. Choose fewer parts.",
    send: "Send to {name}",
    sending: "Sending…",
    close: "Do not send",
    closeUnconfirmed: "Close without sending again",
    sent: "Sent to {name}, word for word as shown here. It is in your conversation with them in Messages, with the date and time.",
    another: "Share something else",
    unconfirmed: "We could not confirm that this was sent. Send it again: {name} will not get it twice.",
    refused: "Not sent. This issue may no longer be yours, or {name} cannot receive messages right now.",
    limit: "Not sent. You have reached the limit on new messages for now. Try again later.",
    stepUp: "Not sent. Sign in with your password, then send it again.",
    unsent: "Not sent. Check your connection and try again.",
    practice: "Practice only: nothing was sent.",
    again: "Send again",
    nobody: "The worker of this issue cannot receive a message here right now.",
    loadFailed: "We could not check whether you can share this with the worker.",
    retry: "Try again",
    message: Object.freeze({
      opening: "About your issue {reference}",
      questions: "What I plan to ask at the meeting:",
      member: "What you can do at the meeting:",
      memberItems: Object.freeze([
        "Tell what happened in your own words, and take your time.",
        "Ask for a break to talk with me alone.",
        "Write down who was there and what was said.",
        "Ask for a copy of anything you are asked to sign.",
      ]),
      clause: "Contract articles on your issue: {articles}",
      step: "Where your issue is now: {step}",
      deadline: "Next deadline: {deadline}",
      deadlinePassed: "The deadline on record has passed: {deadline}",
      noDeadline: "No deadline is recorded on your issue right now.",
      guide: "To read about retaliation, open Organizing rights and choose “If you are punished for speaking up”. It is general information, not legal advice.",
      closing: "Write to me here if something is missing or not right.",
    }),
  }),
  es: Object.freeze({
    open: "Compartir con {name}",
    title: "Compartir con {name}",
    intro: "Elige qué enviar. Sale como mensaje privado tuyo, y no se envía nada que no hayas elegido.",
    readers: "En Mensajes, tú y {name} pueden leerlo. Si la campaña lo permite, también sus otros miembros del comité. El empleador no puede.",
    language: "Idioma del mensaje",
    languageFailed: "No se pudo cargar ese idioma. Inténtalo de nuevo.",
    choose: "Qué enviar",
    parts: Object.freeze({
      questions: "Lo que piensas preguntar",
      member: "Qué puede hacer el trabajador en la reunión",
      clause: "Los artículos del contrato en el asunto",
      next: "En qué paso está el asunto y el próximo plazo",
      guide: "Dónde leer sobre las represalias",
      agreed: "Lo que se acordó, de la nota del asunto del {date}",
    }),
    agreedFirst: "Para enviar lo que se acordó en la reunión, guárdalo primero como nota del asunto.",
    preview: "Lo que leerá {name}",
    previewEmpty: "Todavía nada. Elige al menos una parte.",
    agreedUnread: "No se pudieron leer las notas del asunto, así que ahora no se puede enviar desde aquí lo que se acordó.",
    agreedOlder: "Aquí solo se leen las últimas {shown} de {all} notas del asunto, y ninguna contiene lo que se acordó. Si una anterior lo contiene, está en el historial del asunto. Si ninguna lo contiene, guárdalo primero como nota del asunto.",
    tooLongNote: "La nota del asunto es demasiado larga para un solo mensaje. Guarda primero una más corta.",
    tooLong: "Tiene {count} caracteres más que el límite de {max}. Elige menos partes.",
    send: "Enviar a {name}",
    sending: "Enviando…",
    close: "No enviar",
    closeUnconfirmed: "Cerrar sin enviar otra vez",
    sent: "Enviado a {name}, palabra por palabra como se ve aquí. Está en tu conversación con esa persona en Mensajes, con la fecha y la hora.",
    another: "Compartir algo más",
    unconfirmed: "No pudimos confirmar que se envió. Envíalo otra vez: {name} no lo recibirá dos veces.",
    refused: "No se envió. Puede que este asunto ya no sea tuyo o que {name} no pueda recibir mensajes ahora.",
    limit: "No se envió. Llegaste al límite de mensajes nuevos por ahora. Inténtalo más tarde.",
    stepUp: "No se envió. Inicia sesión con tu contraseña y envíalo otra vez.",
    unsent: "No se envió. Comprueba tu conexión e inténtalo de nuevo.",
    practice: "Solo es una práctica: no se envió nada.",
    again: "Enviar otra vez",
    nobody: "El trabajador de este asunto no puede recibir un mensaje aquí en este momento.",
    loadFailed: "No pudimos comprobar si puedes compartir esto con el trabajador.",
    retry: "Intentar de nuevo",
    message: Object.freeze({
      opening: "Sobre tu asunto {reference}",
      questions: "Lo que pienso preguntar en la reunión:",
      member: "Lo que puedes hacer en la reunión:",
      memberItems: Object.freeze([
        "Contar lo que pasó con tus propias palabras y sin prisa.",
        "Pedir una pausa para hablar conmigo a solas.",
        "Anotar quién estaba y qué se dijo.",
        "Pedir una copia de todo lo que te pidan firmar.",
      ]),
      clause: "Artículos del contrato en tu asunto: {articles}",
      step: "En qué paso está tu asunto ahora: {step}",
      deadline: "Próximo plazo: {deadline}",
      deadlinePassed: "El plazo registrado ya pasó: {deadline}",
      noDeadline: "Tu asunto no tiene ningún plazo registrado en este momento.",
      guide: "Para leer sobre las represalias, abre Conoce tus derechos y elige “Si te castigan por defender tus derechos”. Es información general, no asesoría legal.",
      closing: "Escríbeme aquí si falta algo o si algo no está bien.",
    }),
  }),
});

/** @param {string | null | undefined} lang */
export function stewardMemberShare(lang) {
  return STEWARD_MEMBER_SHARE[lang === "es" ? "es" : "en"];
}

// Values come from people and records, so they are never read as a pattern.
/**
 * @param {string} text
 * @param {Record<string, string | number>} values
 * @returns {string}
 */
export function fillShareWords(text, values) {
  return Object.entries(values).reduce((line, [key, value]) => line.split(`{${key}}`).join(String(value)), text);
}

/**
 * What a case offers to share, in the message's own language. A part with
 * nothing recorded is null and is never offered.
 * @typedef {object} MemberShareFacts
 * @property {string} [reference]
 * @property {string | null} [articles]
 * @property {string | null} [step]
 * @property {{ day: string, step?: string | null, passed: boolean } | null} [deadline] a
 *   calendar date with its year, never "in 5 days": the member may read it later
 * @property {boolean} [deadlineUnread] the step deadlines were not read, so the message says nothing about one
 * @property {boolean} [closed] a closed case has no next deadline to speak of
 * @property {boolean} [guide] the member organization's guides hold the retaliation guide
 * @property {string | null} [agreed] the saved case note on what was agreed
 * @property {readonly string[]} [questions] the meeting guide's own questions
 */

/**
 * @param {MemberShareFacts} facts
 * @returns {string[]}
 */
export function memberShareParts(facts) {
  const has = {
    questions: Boolean(facts.questions?.length),
    member: true,
    clause: Boolean(facts.articles?.trim()),
    next: Boolean(facts.step?.trim() || (facts.deadline && !facts.deadlineUnread)) && !facts.closed,
    guide: facts.guide === true,
    agreed: Boolean(facts.agreed?.trim()),
  };
  return MEMBER_SHARE_PARTS.filter((part) => Reflect.get(has, part) === true);
}

/**
 * Why a message is too long, in words the Steward can act on, or "".
 * @param {ReturnType<typeof stewardMemberShare>} words
 * @param {string} body
 * @param {readonly string[]} chosen
 */
export function shareTooLong(words, body, chosen) {
  const count = body.length - MEMBER_SHARE_MAX;
  if (count <= 0) return "";
  return chosen.length === 1 && chosen[0] === "agreed" ? words.tooLongNote : fillShareWords(words.tooLong, { count, max: MEMBER_SHARE_MAX });
}

/**
 * The exact message for the parts chosen, "" when none is.
 * @param {string | null | undefined} lang
 * @param {readonly string[]} chosen
 * @param {MemberShareFacts} facts
 * @returns {string}
 */
export function memberShareMessage(lang, chosen, facts) {
  const { message } = stewardMemberShare(lang);
  const picked = memberShareParts(facts).filter((part) => chosen.includes(part));
  if (!picked.length) return "";
  /** @param {readonly string[]} items */
  const list = (items) => items.map((item) => `- ${item}`).join("\n");
  /** @param {string} part */
  const text = (part) => {
    if (part === "questions") return `${message.questions}\n${list(facts.questions ?? [])}`;
    if (part === "member") return `${message.member}\n${list(message.memberItems)}`;
    if (part === "clause") return fillShareWords(message.clause, { articles: facts.articles?.trim() ?? "" });
    if (part === "next") {
      const step = facts.step?.trim() ?? "";
      const due = facts.deadline;
      return [
        step && fillShareWords(message.step, { step }),
        facts.deadlineUnread ? "" : due
          ? fillShareWords(due.passed ? message.deadlinePassed : message.deadline, { deadline: due.step ? `${due.day} (${due.step})` : due.day })
          : message.noDeadline,
      ].filter(Boolean).join("\n");
    }
    return part === "guide" ? message.guide : facts.agreed?.trim() ?? "";
  };
  const opening = fillShareWords(message.opening, { reference: facts.reference?.trim() ?? "" }).trim();
  return [opening, ...picked.map(text), message.closing].join("\n\n");
}
