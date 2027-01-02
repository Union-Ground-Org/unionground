import { brandText } from "./brand.js";

// BUG-UNIONGROUND-COMPASS-INTRODUCTION-NO-VERIFIED-ANSWER-20261230 (#16899).
// "Who are you?" has no document to match, and without a source no model is
// asked, so Compass used to answer that it had no verified answer; other
// wordings ("What's your name?", "quien eres") were refused by the filter on
// what a model may be sent. Code answers these with one fixed introduction.
//
// Nothing is searched and nothing leaves for a model, so everyday spellings are
// accepted: no accents, "what's", a greeting or a thank-you in front. Every
// sentence of the message must be one of the forms below. Another question, a
// name or a detail beside it leaves the whole message to the ordinary path, and
// so do questions about the AI model, memory, privacy or a case.
export const COMPASS_INTRODUCTION = Object.freeze({
  en: "I'm Union Ground Guide, an AI assistant made by Union Ground. Ask me about organizing, your rights at work or how to use the member portal, and I'll answer from verified sources and name them. I'm not a person, an organizer or a lawyer, and I don't work for or speak for any union or employer.",
  es: "Soy Union Ground Guide, un asistente de IA creado por Union Ground. Pregúntame sobre cómo organizarse, tus derechos en el trabajo o cómo usar el portal de miembros, y te responderé con fuentes verificadas y te diré cuáles son. No soy una persona, alguien del comité ni un abogado, y no trabajo para ningún sindicato ni empleador, ni hablo en su nombre.",
});

const BEING = "(?:a |an )?(?:real )?(?:bot|robot|chatbot|person|human|human being|ai|computer|machine)";
const ROLE = "(?:a |an |my )?(?:union )?(?:steward|rep|representative|delegate|lawyer|attorney)";
const SER = "(?:un |una )?(?:bot|robot|chatbot|persona|humano|humana|ser humano|maquina|ia|inteligencia artificial)(?: real)?";
const PAPEL = "(?:un |una |mi )?(?:delegado|delegada|representante|abogado|abogada)(?: sindical| del sindicato)?";
// Compared in lowercase, without accents or closing punctuation.
const FORMS = {
  en: [
    "who am i (?:talking|chatting|speaking) (?:to|with)", "what (?:exactly )?am i (?:talking|chatting|speaking) (?:to|with)",
    "(?:who|what) are you", "(?:can|could) (?:you tell me|i ask) (?:who|what) you are",
    "what is your name", "(?:can you )?tell me your name", "do you have a name", "what (?:should|do|can) i call you", "introduce yourself",
    "(?:are you|is this|who is|what is) compass", "what (?:does compass|do you) do",
    "who (?:made|makes|built|owns|runs|created|developed) (?:you|compass)", "(?:which|what) company (?:made|makes|built|owns|runs) (?:you|compass)",
    `are you ${BEING}(?: or ${BEING})?`, `are you ${ROLE}`, "are you neutral", `can you be ${ROLE}`,
    "who do you work for", "do you work for (?:the|my|an?|any) (?:union|employer|company)",
    "what (?:kinds?|sorts?) of questions can i ask(?: you)?", "what can i ask(?: you)?", "what can you (?:do|help(?: me)? with)", "how can you help(?: me)?", "what are you for",
    "hello", "hi", "hey", "good (?:morning|afternoon|evening)",
  ],
  es: [
    "con quien estoy hablando", "(?:quien|que) eres(?: tu)?", "quien es usted", "(?:me )?puedes decir(?:me)? (?:quien eres|tu nombre|como te llamas)",
    "(?:tienes nombre|cual es (?:tu|su) nombre|como te llamas|como se llama usted)", "presentate",
    "(?:eres|es esto|quien es|que es) compass", "que hace(?: compass|s)",
    "quien te (?:creo|hizo|desarrollo)", "quien (?:creo|hizo|desarrollo)(?: a)? compass", "que empresa te (?:creo|hizo|desarrollo)",
    `eres ${SER}(?: o ${SER})?`, `eres ${PAPEL}`, "eres neutral",
    "para quien trabajas", "trabajas para (?:(?:el|mi|un|algun) (?:sindicato|empleador)|(?:la|mi|una|alguna) empresa)",
    "para que sirves", "que puedes hacer", "que (?:tipo de )?preguntas (?:te )?puedo hacer(?:te)?", "que (?:te )?puedo preguntar(?:te)?", "(?:en que|como) (?:me )?puedes ayudar(?:me)?",
    "hola", "buenos dias", "buenas(?: tardes| noches)?",
  ],
};
const PATTERNS = Object.entries(FORMS).map(([language, forms]) => [language, new RegExp(`^(?:${forms.join("|")})$`, "u")]);
const GREETING = /^((?:hello|hi|hey|good (?:morning|afternoon|evening)|hola|buenos dias|buenas(?: tardes| noches)?))(?: there|,? compass)?(?:[\s,]+|$)/u;
const THANKS = /^(?:thanks|thank you|(?:muchas |mil )?gracias)(?: (?:so|very) much| a lot)?(?:,? compass)?(?:[\s,]+|$)/u;
// Also asks whom to talk to about something, so it needs another question beside it.
const UNSURE = "con quien hablo";
const COURTESY = /[\s,]+(?:please|por favor|compass)$/u;
const languageOf = (question) => PATTERNS.find(([, pattern]) => pattern.test(question))?.[0] ?? null;

function sentences(message) {
  const text = String(message ?? "").normalize("NFKD").replace(/[\p{M}\p{Cf}]+/gu, "").toLowerCase()
    .replace(/[’‘`]/gu, "'").replace(/\b(what|who)'?s\b/gu, "$1 is").replace(/\br u\b/gu, "are you").replace(/\bu\b/gu, "you");
  return text.split(/[.!?¿¡\n]+/u).map((part) => part.replace(/\s+/gu, " ").replace(/^[\s,]+|[\s,]+$/gu, "")).filter(Boolean);
}

/** { language, answer } when the whole message only asks who or what Compass is, or greets it; otherwise null. */
export function compassIntroduction(message) {
  const parts = sentences(message);
  if (!parts.length || parts.length > 3) return null;
  let language = null, unsure = false, sure = false;
  for (const part of parts) {
    // A greeting may stand in front of the question or alone; a thank-you only in front.
    const asked = part.replace(GREETING, "").replace(THANKS, "");
    if (!asked && !GREETING.test(part)) continue;
    const bare = asked.replace(COURTESY, "");
    if (bare === UNSURE) { unsure = true; continue; }
    const found = asked ? languageOf(asked) ?? languageOf(bare) : languageOf(part.match(GREETING)[1]);
    if (!found) return null;
    // The question decides the language; a greeting in the other one does not.
    if (asked || !language) language = found;
    if (asked && !GREETING.test(asked)) sure = true;
  }
  if (!language || (unsure && !sure)) return null;
  return { language, answer: brandText(COMPASS_INTRODUCTION[language]) };
}
