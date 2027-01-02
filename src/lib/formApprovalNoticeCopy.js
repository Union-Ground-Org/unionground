const APPROVAL = {
  en: {
    title: "Form approved",
    ending: " — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download.",
    prompt: " Open Forms to read your committee member's note.",
  },
  es: {
    title: "Formulario aprobado",
    ending: " — revisado y aprobado por tu miembro del comité. Ya puedes descargar tu copia oficial de Union Ground.",
    prompt: " Abre Formularios para leer la nota de tu miembro del comité.",
  },
};

const RETURN = {
  en: {
    title: "Form returned",
    ending: " — returned by your committee member for changes. Open Forms to read the note.",
  },
  es: {
    title: "Formulario devuelto",
    ending: " — devuelto por tu miembro del comité para cambios. Abre Formularios para leer su nota.",
  },
};

const FORM_DECISIONS = new Map([APPROVAL, RETURN].flatMap((copy) => [
  [copy.en.title, { copy, stored: copy.en }],
  [copy.es.title, { copy, stored: copy.es }],
]));

export function formDecisionNoticePresentation({ kind, copy_key: key, title, body }, lang) {
  if (kind !== "forms" || key != null || typeof body !== "string") return null;
  const template = FORM_DECISIONS.get(title);
  if (!template) return null;

  const { copy, stored } = template;
  const hasPrompt = Boolean(stored.prompt && body.endsWith(stored.prompt));
  const text = hasPrompt ? body.slice(0, -stored.prompt.length) : body;
  // Only the fixed suffix is matched, so the form's stored label always
  // remains verbatim.
  const ending = stored.ending;
  if (!text.endsWith(ending)) return null;
  const label = text.slice(0, -ending.length);
  if (!label.trim()) return null;

  const display = lang === "en" || lang === "es" ? copy[lang] : stored;
  return { title: display.title, body: label + display.ending + (hasPrompt ? display.prompt : "") };
}
