// A Steward's two one-step ways to
// bring others in. "Ask for help" from a case names the case and nothing else
// about it. "Take this up together" from the reports chart is a proposal for a
// Grievance coordinator to review: it carries only the topic (no count, no
// names, no report text) and files nothing. Shared by the website and the
// phone apps; the messages themselves go through stewardMessages.js.
export const GROUP_STEP_KINDS = Object.freeze(["campaign"]);

const WORDS = Object.freeze({
  en: Object.freeze({
    help: "Ask for help",
    helpLabel: "Ask {name} for help",
    helpBody: "I need help with issue {reference}. Can we talk?",
    together: "Take this up together",
    togetherIntro: "When the same problem keeps coming up, propose a group step. A Campaign lead reviews it. Nothing is filed.",
    togetherAbout: "Take this up together: {topic}",
    kind: "What to propose",
    grievance: "Group issue",
    campaign: "Campaign",
    propose: "Send the proposal to {name}",
    close: "Close",
    grievanceBody: "I propose that we take this up together as a Group issue. Topic: {topic}. Nothing has been filed. Can you review it?",
    campaignBody: "I propose that we take this up together as a Campaign. Topic: {topic}. Nothing has been filed. Can you review it?",
  }),
  es: Object.freeze({
    help: "Pedir ayuda",
    helpLabel: "Pedir ayuda a {name}",
    helpBody: "Necesito ayuda con el asunto {reference}. ¿Podemos hablar?",
    together: "Llevar esto juntos",
    togetherIntro: "Cuando el mismo problema se repite, propón un paso en grupo. Un líder de campaña lo revisa. No se presenta nada.",
    togetherAbout: "Llevar esto juntos: {topic}",
    kind: "Qué proponer",
    grievance: "Asunto colectivo",
    campaign: "Campaña",
    propose: "Enviar la propuesta a {name}",
    close: "Cerrar",
    grievanceBody: "Propongo que llevemos esto juntos como asunto colectivo. Tema: {topic}. No se ha presentado nada. ¿Puedes revisarlo?",
    campaignBody: "Propongo que llevemos esto juntos como Campaña. Tema: {topic}. No se ha presentado nada. ¿Puedes revisarlo?",
  }),
});

const fill = (line, values) => Object.entries(values).reduce((text, [key, value]) => text.split(`{${key}}`).join(value), line);
const wordsFor = (lang) => (lang === "es" ? WORDS.es : WORDS.en);

/** One line in the reader's language; `values` fills {name}, {topic} and {reference}. */
export function escalationWord(lang, key, values = {}) {
  return fill(wordsFor(lang)[key], values);
}

/** What a group proposal says: the kind and the topic, nothing else. */
export function groupProposalBody(lang, kind, topic) {
  return escalationWord(lang, kind === "campaign" ? "campaignBody" : "grievanceBody", { topic });
}
export { WORDS as STEWARD_ESCALATION_WORDS };
