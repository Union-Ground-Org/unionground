// Default organizing-rights walkthrough when a chapter has no lesson row.
//
// A Weingarten fallback suits an existing bargaining unit, but
// Union Ground's workers often have no union representative yet. The
// default is NLRA Section 7 concerted activity: talking with coworkers,
// wearing a button, and refusing captive interrogation without counsel.
// This is a script, not legal advice.
export const RIGHTS_FALLBACK = {
  id: "section-7",
  label: "Section 7",
  title: "You can talk about forming a union",
  description: "Use this if a supervisor asks who is organizing, what was said at a meeting, or whether you signed a card.",
  steps: [
    "You and your coworkers may talk about pay, safety, and forming a union on non-work time.",
    "A supervisor cannot legally spy, threaten, promise favors, or interrogate you about organizing.",
    "You do not have to answer who is involved, who signed, or what was said at a meeting.",
    "Write down what was asked, who was present, and the time. Tell a committee member or organizer.",
  ],
  script: "I am not going to discuss organizing activity. If this conversation could affect my job, I want a coworker present and I will get back to you.",
};

const RIGHTS_FALLBACK_ES = {
  id: RIGHTS_FALLBACK.id,
  label: "Sección 7",
  title: "Puedes hablar sobre formar un sindicato",
  description: "Úsalo si alguien de supervisión te pregunta quién organiza, qué se dijo en una reunión o si firmaste una tarjeta.",
  steps: [
    "Tú y tus compañeros de trabajo pueden hablar del salario, la seguridad y de formar un sindicato fuera del tiempo de trabajo.",
    "La ley no permite que un supervisor te espíe, te amenace, te prometa favores ni te interrogue sobre la organización.",
    "No tienes que decir quién participa, quién firmó ni qué se dijo en una reunión.",
    "Anota qué te preguntaron, quién estaba presente y la hora. Cuéntaselo a un miembro del comité o a un organizador.",
  ],
  script: "No voy a hablar sobre la organización. Si esta conversación puede afectar mi trabajo, quiero que esté presente un compañero o compañera, y te responderé después.",
};

// The default walkthrough in the reader's language.
export function rightsFallback(language) {
  return language === "es" ? RIGHTS_FALLBACK_ES : RIGHTS_FALLBACK;
}
