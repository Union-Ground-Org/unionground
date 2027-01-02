// The words of a case deadline's escalation flag, shared by the case tools and the
// Coordinator's Upcoming deadlines. The phones keep a copy that a test holds equal.
export const ESCALATION_FLAG_COPY = Object.freeze({
  en: Object.freeze({ overdue: "Escalated: overdue", critical_deadline: "Escalated: due within {hours} hours" }),
  es: Object.freeze({ overdue: "Escalado: vencido", critical_deadline: "Escalado: vence en menos de {hours} horas" }),
});

export function escalationFlagText(lang, flag) {
  const copy = ESCALATION_FLAG_COPY[lang] ?? ESCALATION_FLAG_COPY.en;
  return flag && Object.hasOwn(copy, flag.reason) ? copy[flag.reason].replace("{hours}", String(flag.dueHours)) : "";
}
