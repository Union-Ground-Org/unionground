// The messages a Steward
// sends from a case or a repeat problem. The server names who can receive each
// (list_steward_message_recipients) and decides it again as it sends
// (send_steward_message, migration 20261221067015); nothing here widens that.
// Shared by the website and the phone apps; `client` is the caller's own
// database client.
import { createOperationKeys } from "./operationKey.js";

export const STEWARD_MESSAGE_LIMIT = 4000;

// The tries of a Steward's messages. They live longer than the part on the
// screen, which a session check or a closed window takes away. The same words
// to the same person are one message, with one key, until its fate is known:
// answered, or every try refused and none lost. An answer that came while no
// part showed it is kept for a day and said once.
const KEY_AGE_MS = 24 * 60 * 60_000;
export function createStewardMessageKeys(randomUUID, now = Date.now) {
  const keys = createOperationKeys(randomUUID, { maxAgeMs: KEY_AGE_MS, now });
  const open = new Map();
  let late = [];
  const topicOf = (senderId, { purpose, caseId = null, body }) => JSON.stringify([senderId ?? null, purpose, caseId, text(body)]);
  const said = (operationId) => { late = late.filter((row) => row.operationId !== operationId); };
  return Object.freeze({
    /** One try. Tell it how it ended, and whether the part was there to show it. */
    start(senderId, message) {
      const topic = topicOf(senderId, message);
      const intent = JSON.stringify([topic, message.recipientId]);
      const operationId = keys.keyFor(intent);
      const shared = open.get(intent)?.operationId === operationId ? open.get(intent) : { operationId, running: 0, lost: false, answer: null, said: false };
      open.set(intent, shared);
      shared.running += 1;
      const close = () => { if (open.get(intent) === shared) { open.delete(intent); keys.settle(intent); } };
      const show = () => { shared.said = true; said(operationId); };
      return Object.freeze({
        operationId,
        answered(answer, seen) {
          shared.running -= 1;
          shared.answer = { ...answer, name: message.name };
          close();
          if (seen) show();
          else if (!shared.said) { said(operationId); late.push({ operationId, topic, at: now(), shared }); }
        },
        // A refused try proves nothing about another one with its key: that one
        // may be running, lost, or answered.
        failed(error, seen) {
          shared.running -= 1;
          if (shared.answer) { if (seen) show(); return { answer: shared.answer, reason: null }; }
          const reason = stewardMessageRefusal(error);
          if (reason === "unconfirmed") shared.lost = true;
          else if (shared.lost || shared.running > 0) return { answer: null, reason: reason === "stepUp" ? "unsureStepUp" : "unsure" };
          else close();
          return { answer: null, reason };
        },
      });
    },
    /** An answer nobody has seen for these words, whoever they were sent to. */
    takeLate(senderId, message) {
      const topic = topicOf(senderId, message);
      late = late.filter((row) => now() - row.at < KEY_AGE_MS);
      const row = late.find((kept) => kept.topic === topic);
      if (!row) return null;
      row.shared.said = true;
      said(row.operationId);
      return row.shared.answer;
    },
  });
}

// Whether this page or app has had one answer from the function. Until then a
// failed read cannot be told from a function that does not exist yet.
let answered = false;

const code = (error) => String(error?.code ?? "");
const detail = (error) => String(error?.details ?? error?.detail ?? "");
// The website deploys before the migration is applied: until then there is no
// such function, and the screen shows what it showed before.
const missing = (error) => ["PGRST202", "42883"].includes(code(error));
const text = (value) => (typeof value === "string" ? value.trim() : "");

export class StewardMessageNotSent extends Error {
  constructor(reason, cause = null) {
    super(`Steward message not sent: ${reason}`);
    this.name = "StewardMessageNotSent";
    this.reason = reason; // recipient | limit | words | stepUp | practice | unconfirmed
    this.cause = cause;
  }
}

/**
 * Who can receive this message: a list (empty when nobody can), or null when
 * this person has no such message to send here, or the server has no such
 * function yet. Any other failure throws; `offered` on it says whether the
 * function has answered before, so a screen that never had it stays as it was.
 */
export async function loadStewardMessageRecipients(client, purpose, caseId = null) {
  const unread = (cause) => Object.assign(new Error("Steward message recipients not read"), { code: code(cause), cause, offered: answered });
  let answer;
  try {
    answer = await client.rpc("list_steward_message_recipients", { p_purpose: purpose, p_case_id: caseId });
  } catch (cause) {
    throw unread(cause);
  }
  const { data, error } = answer ?? {};
  if (error) {
    if (missing(error)) return null;
    if (detail(error) !== "steward_message_unavailable") throw unread(error);
    answered = true;
    return null;
  }
  answered = true;
  return (Array.isArray(data?.recipients) ? data.recipients : [])
    .filter((row) => text(row?.userId) && text(row?.name))
    .map((row) => ({ id: row.userId, name: row.name.trim(), initials: text(row.initials), named: row.named === true }));
}

/** One message. The same operation id sends it once, however often it is tried. */
export async function sendStewardMessage(client, { purpose, caseId = null, recipientId, body, operationId }) {
  const words = text(body);
  if (!words || Array.from(words).length > STEWARD_MESSAGE_LIMIT) throw new StewardMessageNotSent("words");
  if (!recipientId || !operationId) throw new TypeError("A Steward message needs a recipient and an operation key");
  let answer;
  try {
    answer = await client.rpc("send_steward_message", {
      p_purpose: purpose, p_case_id: caseId, p_recipient_user_id: recipientId, p_body: words, p_operation_id: operationId,
    });
  } catch (cause) {
    throw new StewardMessageNotSent("unconfirmed", cause);
  }
  const { data, error } = answer ?? {};
  if (error) {
    const why = detail(error);
    if (error.hint === "shared-demo-practice-only") throw new StewardMessageNotSent("practice", error);
    // A restricted sign-in: the password fixes it, and nothing was sent.
    if (code(error) === "42501" && String(error.message ?? "").includes("step-up required")) throw new StewardMessageNotSent("stepUp", error);
    if (missing(error) || why === "steward_message_recipient_unavailable" || why === "steward_message_unavailable") throw new StewardMessageNotSent("recipient", error);
    if (why === "steward_message_contact_limit") throw new StewardMessageNotSent("limit", error);
    throw new StewardMessageNotSent("unconfirmed", error);
  }
  if (!text(data?.conversationId)) throw new StewardMessageNotSent("unconfirmed");
  return { via: data.via === "steward" ? "steward" : "peer", conversationId: data.conversationId, messageId: text(data.messageId) || null };
}

const WORDS = Object.freeze({
  en: Object.freeze({
    to: "To",
    coordinator: "Campaign lead",
    member: "The worker of this issue",
    standIn: "The campaign lead of this issue cannot receive it, or none is named. It goes to one who covers this worker.",
    readers: "Only you and {name} can read it.",
    memberReaders: "{name} reads it in Messages. Your campaign's committee members who can read {name}'s messages can read it too.",
    what: "What is sent",
    edit: "Your message",
    send: "Send to {name}",
    sending: "Sending…",
    sent: "Sent to {name}.",
    open: "Open the conversation",
    another: "Write another",
    nobody: "No campaign lead can receive a message about this right now. Ask an Admin of your campaign who takes over.",
    nobodyMember: "This worker cannot receive messages right now.",
    unread: "Who can receive this could not be read.",
    retry: "Try again",
    recipient: "{name} cannot receive it any more, so nothing was sent. Your words are still here.",
    unsure: "We could not confirm whether your first try reached {name}, and it cannot be sent again now. It may have arrived.",
    unsureStepUp: "We could not confirm your first try. Sign in with your password, then send it again: {name} will not get it twice.",
    limit: "You have started ten new conversations in the last 24 hours, so this was not sent. Try again later, or write to someone you already have a conversation with.",
    words: "Write between 1 and 4,000 characters.",
    stepUp: "Not sent. Sign in with your password, then send it again. Your words are still here.",
    practice: "Practice only: in the demo nothing is sent.",
    unconfirmed: "We could not confirm that it was sent. Your words are still here. Sending again will not send it twice.",
  }),
  es: Object.freeze({
    to: "Para",
    coordinator: "Líder de campaña",
    member: "El trabajador de este asunto",
    standIn: "El líder de campaña de este asunto no puede recibirlo, o no hay ninguno asignado. Va a quien cubre a este trabajador.",
    readers: "Solo tú y {name} pueden leerlo.",
    memberReaders: "{name} lo lee en Mensajes. También pueden leerlo los miembros del comité de tu campaña que pueden leer los mensajes de {name}.",
    what: "Qué se envía",
    edit: "Tu mensaje",
    send: "Enviar a {name}",
    sending: "Enviando…",
    sent: "Enviado a {name}.",
    open: "Abrir la conversación",
    another: "Escribir otro",
    nobody: "Ahora mismo ningún líder de campaña puede recibir un mensaje sobre esto. Pregunta a un/a Administrador/a de tu campaña quién se encarga.",
    nobodyMember: "Este trabajador no puede recibir mensajes ahora mismo.",
    unread: "No se pudo consultar quién puede recibirlo.",
    retry: "Intentar de nuevo",
    recipient: "{name} ya no puede recibirlo, así que no se envió nada. Tu texto sigue aquí.",
    unsure: "No pudimos confirmar si tu primer intento llegó a {name}, y ahora no se puede enviar otra vez. Puede que haya llegado.",
    unsureStepUp: "No pudimos confirmar tu primer intento. Inicia sesión con tu contraseña y envíalo otra vez: a {name} no le llegará dos veces.",
    limit: "Ya empezaste diez conversaciones nuevas en las últimas 24 horas, así que esto no se envió. Inténtalo más tarde o escribe a alguien con quien ya tengas una conversación.",
    words: "Escribe entre 1 y 4.000 caracteres.",
    stepUp: "No se envió. Inicia sesión con tu contraseña y envíalo otra vez. Tu texto sigue aquí.",
    practice: "Solo práctica: en la demostración no se envía nada.",
    unconfirmed: "No pudimos confirmar que se envió. Tu texto sigue aquí. Si lo envías otra vez, no llegará dos veces.",
  }),
});

/** Why a send failed, whatever refused it: the server, the demo's practice wall or the network. */
export function stewardMessageRefusal(error) {
  if (error instanceof StewardMessageNotSent) return error.reason;
  return error?.hint === "shared-demo-practice-only" ? "practice" : "unconfirmed";
}

export function stewardMessageWords(lang, name = "") {
  const words = lang === "es" ? WORDS.es : WORDS.en;
  return Object.fromEntries(Object.entries(words).map(([key, value]) => [key, value.split("{name}").join(name)]));
}
export { WORDS as STEWARD_MESSAGE_WORDS };
