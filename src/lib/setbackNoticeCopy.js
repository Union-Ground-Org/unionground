// A stored notice keeps its edition when the reader changes language.
// The title is unchanged; only new deliveries use the next-step body.
export const setbackNotices = new Map([
  ["requests.access.declined", {
    kind: "general",
    en: ["Role request not approved", "Your request for a staff role in {value} was not approved."],
    es: ["Solicitud de rol no aprobada", "Tu solicitud de un rol de personal en {value} no fue aprobada."],
    next: {
      en: "Your request for a staff role in {value} was not approved. Check Requests or ask a committee member what you can do next.",
      es: "No se aprobó tu solicitud de un rol de personal en {value}. Revisa Solicitudes o pregunta a un miembro del comité qué puedes hacer ahora.",
    },
  }],
  ["requests.suggestion.declined", {
    kind: "general",
    en: ["Invitation suggestion not approved", "Your suggestion to invite {value} to {value} was not approved."],
    es: ["Sugerencia de invitación no aprobada", "Tu sugerencia de invitar a {value} a {value} no fue aprobada."],
    next: {
      en: "Your suggestion to invite {value} to {value} was not approved. Check Requests or ask a committee member what you can do next.",
      es: "No se aprobó tu sugerencia de invitar a {value} a {value}. Revisa Solicitudes o pregunta a un miembro del comité qué puedes hacer ahora.",
    },
  }],
  ["governance.leadership_claim.rejected", {
    kind: "general",
    en: ["Campaign leadership claim not approved", "An organization admin rejected your claim to lead {value}."],
    es: ["Solicitud de liderazgo no aprobada", "Un administrador de la organización rechazó tu solicitud para dirigir {value}."],
    next: {
      en: "An administrator did not approve your request to lead {value}. Ask an administrator at your organization about your options.",
      es: "Un administrador no aprobó tu solicitud para dirigir {value}. Pregunta a un administrador de tu organización qué opciones tienes.",
    },
  }],
  ["governance.leadership_claim.lapsed", {
    kind: "general",
    en: ["Campaign leadership claim closed", "Your claim to lead {value} did not take effect because the campaign no longer qualifies."],
    es: ["Solicitud de liderazgo cerrada", "Tu solicitud para dirigir {value} no entró en vigor porque la campaña ya no cumple las condiciones."],
    next: {
      en: "Your request to lead {value} closed because the campaign no longer meets the requirements. Ask an administrator at your organization what changed.",
      es: "Tu solicitud para dirigir {value} se cerró porque la campaña ya no cumple los requisitos. Pregunta a un administrador de tu organización qué cambió.",
    },
  }],
  ["cosign.withdrew", {
    kind: "forms",
    en: ["Co-signer withdrew", "A co-signer withdrew from your group workplace issue."],
    es: ["Una cofirma se retiró", "Un cofirmante se retiró de tu asunto laboral de grupo."],
    next: {
      en: "Someone withdrew their signature from your group workplace issue. Open Forms and ask a committee member to review the next step with you.",
      es: "Alguien retiró su firma de tu asunto laboral de grupo. Abre Formularios y pide a un miembro del comité que revise contigo el siguiente paso.",
    },
  }],
  ["poll.low_participation", {
    kind: "general",
    en: ["Low turnout on a poll", "A poll you created closed with low participation. Open the app for details."],
    es: ["Poca participación en una encuesta", "Una encuesta que creaste cerró con poca participación. Abre la app para ver los detalles."],
    legacy: [["Poca participación en una votación", "Una votación que creaste cerró con poca participación. Abre la app para ver los detalles."]],
    next: {
      en: "Your poll closed with low turnout. Ask campaign staff to review participation with you and plan how to reach more people next time.",
      es: "Tu encuesta cerró con poca participación. Pide al personal de la campaña que revise contigo la participación y te ayude a llegar a más personas la próxima vez.",
    },
  }],
]);

export function splitNoticePair(text, separator) {
  const first = text.indexOf(separator);
  // A second boundary can overlap the first or leave a blank field. The
  // stored text still cannot tell us which boundary the sender used.
  if (first === -1 || text.indexOf(separator, first + 1) !== -1) return null;
  const left = text.slice(0, first);
  const right = text.slice(first + separator.length);
  return left.trim() && right.trim() ? [left, right] : null;
}

export function readNoticeValues(template, text) {
  const [prefix, between, ending] = template.split("{value}");
  if (between === undefined) return template === text ? [] : null;
  const suffix = ending ?? between;
  if (typeof text !== "string" || !text.startsWith(prefix) || !text.endsWith(suffix)) return null;
  const value = text.slice(prefix.length, text.length - suffix.length);
  if (ending !== undefined) return splitNoticePair(value, between);
  return value.trim() ? [value] : null;
}

/**
 * Match both halves in one stored language. Only older Activity snapshots
 * lost the key (undefined); an explicit null is a legacy delivery.
 * @param {{kind: string, title: string, body: string}} row
 * @param {string | null | undefined} copyKey
 * @param {"en" | "es"} language
 * @returns {{title: string, body: string, values: string[]} | null | false}
 * False means a mismatched key; skip the old unkeyed translators too.
 */
export function matchSetbackNotice(row, copyKey, language) {
  for (const [key, notice] of setbackNotices) {
    const oldCosign = copyKey == null && key === "cosign.withdrew" && row.kind === "general";
    if (row.kind !== notice.kind && !oldCosign) continue;
    if (copyKey != null && copyKey !== key) {
      if ([notice.en, notice.es, ...(notice.legacy ?? [])].some(([title]) => title === row.title)) return false;
      continue;
    }
    for (const stored of ["en", "es"]) {
      if (row.title !== notice[stored][0]) continue;
      const next = !oldCosign && copyKey !== null && readNoticeValues(notice.next[stored], row.body);
      const values = next || readNoticeValues(notice[stored][1], row.body);
      if (!values) return null;
      const body = next ? notice.next[language] : notice[language][1];
      return { title: notice[language][0], body, values };
    }
  }
  return null;
}
