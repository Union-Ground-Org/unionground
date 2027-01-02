// Area 7: what the website and both phones share about the weekly
// check-in: its words, how a server answer is checked, and what a save's reply
// means. The server (get_weekly_checkin, save_weekly_checkin) decides who may
// answer, which week is open and what a chapter may see; nothing here does.
// Answers never go into a log, an error message or a notification.
export const WEEKLY_WORKLOADS = Object.freeze(["lighter", "same", "heavier"]);
export const WEEKLY_SAFETY = Object.freeze(["yes", "no", "skip"]);
// The order the database freezes a closed week's eight figures in.
export const WEEKLY_MEASURES = Object.freeze(["lighter", "same", "heavier", "yes", "no", "skip", "didNotAnswer", "answered"]);

const en = {
  title: "Weekly check-in",
  privacy: "Confidential, not anonymous. Only you can see your answers.",
  shared: "Your campaign sees only totals rounded to the nearest 5, after the week ends and only if at least {count} people answer.",
  limit: "One response per campaign, Monday through Sunday in the campaign’s time zone. You can edit or withdraw it until the week ends.",
  workload: "Workload", lighter: "Lighter", same: "Same", heavier: "Heavier",
  safety: "Do you feel safe at work?", yes: "Yes", no: "No", skip: "Skip",
  warning: "This does not alert anyone", help: "Get help separately in Be heard",
  incomplete: "Choose one answer for each question. You can skip the safety question.",
  review: "Review", change: "Change answers", send: "Send", edit: "Edit", cancel: "Cancel",
  withdraw: "Withdraw", confirm: "Confirm withdrawal", again: "Answer again",
  removing: "Withdraw this response? Your answers will be deleted. You can start again until the week ends.",
  sending: "Sending…", withdrawing: "Withdrawing…", checking: "Checking your response…",
  answered: "Your response this week", withdrawn: "Response withdrawn.",
  uncertain: "We couldn’t confirm the change. Check your response before trying again.",
  stale: "Your response changed. Check it before making another change.",
  failed: "We couldn’t check your response. Try again before making another change.",
  unavailable: "This week’s check-in is unavailable.",
  check: "Check response", retry: "Try again",
  notSent: "We couldn’t confirm your answers were saved. Check them and send again.", sendAgain: "Send again",
  invite: "Two quick questions about your week at work.", open: "Check in", openAnswered: "See your response",
  summaryTitle: "Weekly check-in summary",
  week: "Week of {day}",
  rounded: "Each count is rounded to the nearest 5. The numbers may not add up.",
  hidden: "Hidden", hiddenReason: "Shown only when all checks pass.",
  summaryFailed: "We couldn’t load the weekly check-in.",
  older: "Older week", newer: "Newer week",
  sumLighter: "Lighter workload", sumSame: "Same workload", sumHeavier: "Heavier workload",
  sumYes: "Felt safe at work", sumNo: "Did not feel safe at work", sumSkip: "Skipped the safety question",
  sumDidNotAnswer: "Did not answer", sumAnswered: "Answered",
  ownTitle: "Your answers that week", ownDelete: "Delete my answers",
  ownConfirm: "Delete your answers for this week? You can’t get them back. A summary already shown does not change.",
  ownConfirmYes: "Delete", ownDeleting: "Deleting…",
  ownDeleted: "Your answers for that week were deleted.",
  ownFailed: "We couldn’t confirm your answers were deleted. Try again.",
};

/** @type {typeof en} */
const es = {
  title: "Registrar semana",
  privacy: "Es confidencial, no anónimo. Solo tú puedes ver tus respuestas.",
  shared: "Tu campaña solo ve totales redondeados al múltiplo de 5 más cercano, después de que termine la semana y solo si responden al menos {count} personas.",
  limit: "Una respuesta por campaña, de lunes a domingo en la zona horaria de la campaña. Puedes cambiarla o retirarla hasta que termine la semana.",
  workload: "Carga de trabajo", lighter: "Menor", same: "Igual", heavier: "Mayor",
  safety: "¿Te sientes a salvo en el trabajo?", yes: "Sí", no: "No", skip: "Omitir",
  warning: "Esto no avisa a nadie", help: "Pide ayuda por separado en Hazte oír",
  incomplete: "Elige una respuesta para cada pregunta. Puedes omitir la pregunta de seguridad.",
  review: "Revisar", change: "Cambiar respuestas", send: "Enviar", edit: "Editar", cancel: "Cancelar",
  withdraw: "Retirar", confirm: "Confirmar retiro", again: "Volver a responder",
  removing: "¿Retirar esta respuesta? Se borrarán tus respuestas. Puedes empezar de nuevo hasta que termine la semana.",
  sending: "Enviando…", withdrawing: "Retirando…", checking: "Consultando tu respuesta…",
  answered: "Tu respuesta de esta semana", withdrawn: "Respuesta retirada.",
  uncertain: "No pudimos confirmar el cambio. Consulta tu respuesta antes de volver a intentarlo.",
  stale: "Tu respuesta cambió. Consúltala antes de hacer otro cambio.",
  failed: "No pudimos consultar tu respuesta. Inténtalo de nuevo antes de hacer otro cambio.",
  unavailable: "El registro de esta semana no está disponible.",
  check: "Consultar respuesta", retry: "Intentar de nuevo",
  notSent: "No pudimos confirmar que tus respuestas se guardaron. Revísalas y envíalas de nuevo.", sendAgain: "Enviar de nuevo",
  invite: "Dos preguntas rápidas sobre tu semana en el trabajo.", open: "Registrar semana", openAnswered: "Ver tu respuesta",
  summaryTitle: "Resumen del registro semanal",
  week: "Semana del {day}",
  rounded: "Cada cifra se redondea al múltiplo de 5 más cercano. Las sumas pueden no coincidir.",
  hidden: "Oculto", hiddenReason: "Se muestra solo cuando se cumplen todos los requisitos.",
  summaryFailed: "No pudimos cargar el registro semanal.",
  older: "Semana anterior", newer: "Semana siguiente",
  sumLighter: "Menor carga de trabajo", sumSame: "Misma carga de trabajo", sumHeavier: "Mayor carga de trabajo",
  sumYes: "Se sintieron a salvo en el trabajo", sumNo: "No se sintieron a salvo en el trabajo", sumSkip: "Omitieron la pregunta de seguridad",
  sumDidNotAnswer: "No respondieron", sumAnswered: "Respondieron",
  ownTitle: "Tus respuestas de esa semana", ownDelete: "Borrar mis respuestas",
  ownConfirm: "¿Borrar tus respuestas de esta semana? No podrás recuperarlas. Un resumen ya mostrado no cambia.",
  ownConfirmYes: "Borrar", ownDeleting: "Borrando…",
  ownDeleted: "Se borraron tus respuestas de esa semana.",
  ownFailed: "No pudimos confirmar que tus respuestas se borraron. Inténtalo de nuevo.",
};

export const weeklyCheckInCopy = Object.freeze({ en, es });

/** The name of each summary figure, in the order it is shown. */
export const WEEKLY_MEASURE_WORDS = Object.freeze({
  lighter: "sumLighter", same: "sumSame", heavier: "sumHeavier", yes: "sumYes", no: "sumNo", skip: "sumSkip",
  didNotAnswer: "sumDidNotAnswer", answered: "sumAnswered",
});

export const WEEKLY_CHECK_IN_OFF = Object.freeze({ released: false, checkIn: null, weeks: Object.freeze([]) });

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const record = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : null);
const id = (value) => typeof value === "string" && ID.test(value);
const day = (value) => typeof value === "string" && DAY.test(value);
const answers = (value) => WEEKLY_WORKLOADS.includes(value?.workload) && WEEKLY_SAFETY.includes(value?.safety);

function refuse() {
  throw new Error("The weekly check-in could not be verified.");
}

// Each margin is rounded on its own, so a set is never repaired from its
// parts: one unusable figure hides the whole week.
function figuresOf(value) {
  if (!Array.isArray(value) || value.length !== WEEKLY_MEASURES.length
    || value.some((count) => !Number.isSafeInteger(count) || count < 0 || count % 5 !== 0)) return null;
  return Object.fromEntries(WEEKLY_MEASURES.map((key, index) => [key, value[index]]));
}

function ownOf(period, value) {
  const row = record(value);
  if (!row || !id(row.revision)) return refuse();
  if (row.kind === "empty" && row.revision === period) return { kind: "empty", revision: row.revision };
  if (row.revision === period) return refuse();
  if (row.kind === "withdrawn") return { kind: "withdrawn", revision: row.revision };
  if (row.kind === "answered" && answers(row)) {
    return { kind: "answered", revision: row.revision, workload: row.workload, safety: row.safety };
  }
  return refuse();
}

/**
 * One checked answer of get_weekly_checkin. Anything unreadable throws, so a
 * malformed answer is a failed read and never "you have not answered".
 */
export function weeklyCheckInRead(value) {
  const row = record(value);
  if (!row || typeof row.released !== "boolean" || !Array.isArray(row.weeks)) return refuse();
  if (!row.released) return WEEKLY_CHECK_IN_OFF;
  const current = row.checkIn === null ? null : record(row.checkIn);
  if (row.checkIn !== null && (!current || !id(current.period) || typeof current.chapter !== "string" || !current.chapter
    || !day(current.monday) || !Number.isFinite(Date.parse(current.closes))
    || !Number.isSafeInteger(current.minimum) || current.minimum < 1)) return refuse();
  return {
    released: true,
    checkIn: current && {
      period: current.period, chapter: current.chapter, monday: current.monday, closes: current.closes,
      minimum: current.minimum, answer: ownOf(current.period, current.answer),
    },
    weeks: row.weeks.map((item) => {
      const week = record(item);
      if (!week || !day(week.monday)) return refuse();
      const own = week.own == null ? null : record(week.own);
      if (week.own != null && (!own || !id(own.period) || !id(own.revision) || !answers(own))) return refuse();
      return {
        monday: week.monday, figures: figuresOf(week.figures),
        own: own && { period: own.period, revision: own.revision, workload: own.workload, safety: own.safety },
      };
    }),
  };
}

/**
 * What a reply to save_weekly_checkin proves. Only a new revision of the
 * caller's own row confirms a change; anything unrecognized is uncertain.
 */
export function weeklySaveOutcome(value, scope, expected) {
  const row = record(value);
  if (row?.status === "stale" || row?.status === "unavailable") return row.status;
  if (row?.status === "confirmed" && id(row.revision) && row.revision !== expected) {
    return { ...scope, kind: "confirmed", expected, revision: row.revision };
  }
  return "uncertain";
}

/** A refusal the database made before writing anything; any other failure is uncertain. */
export function weeklySaveRefused(error) {
  return ["42501", "22023", "PGRST202", "42883"].includes(error?.code);
}

/** A database that does not have the check-in yet: show what was there before. */
export function weeklyCheckInMissing(error) {
  return ["PGRST202", "42883"].includes(error?.code);
}

/** The arguments of save_weekly_checkin for one change. */
export function weeklySaveArguments(change) {
  const answered = change.operation === "send" || change.operation === "edit" || change.operation === "resend";
  return {
    p_period: change.periodID, p_operation: change.operation, p_expected: change.expected,
    p_workload: answered ? change.workload : null, p_safety: answered ? change.safety : null,
  };
}

/** Whether a response belongs to this scope and is one the check-in can hold. */
export function weeklyOwnValid(scope, own) {
  if (!own || own.scopeID !== scope.scopeID || own.periodID !== scope.periodID || !own.revision?.trim()) return false;
  if (own.kind === "empty") return own.revision === scope.periodID;
  return own.revision !== scope.periodID && (own.kind === "withdrawn" || (own.kind === "answered" && answers(own)));
}
