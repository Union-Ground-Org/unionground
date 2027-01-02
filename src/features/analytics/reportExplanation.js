export const reportExplanationCopy = {
  en: {
    control: "How is this counted?", rule: "The rule", events: "What counted for you", audience: "Who can see your score",
    participation: "Participation: 10 points for each counted meeting in the last 180 days, up to 100 points.",
    kinds: "Meeting check-ins, questions and replies, votes, survey answers, meeting RSVPs and a committee member's contact log entries about you count. Page views and issues never count. A withdrawn or archived entry is taken back.",
    followThrough: "Follow-through: 20 points for each committee member contact, survey answer or meeting RSVP in the last 90 days, up to 100 points.",
    profile: "Profile readiness: 50 points for a full name of at least two characters, and 50 points for being active in the campaign on your profile.",
    average: "The overall score is the equal average of these three parts, rounded to a whole number. No score appears with no counted meeting in the last 180 days.",
    private: "This list never includes contact notes, survey answers or vote choices.",
    sharing: "When score sharing is on, the committee members who cover you can see your named score. Campaign leads, Advisors, Admins and the campaign chair can see your organization score by name if any active campaign you belong to has 25 or fewer active workers, regardless of which campaign you have selected. A smaller unit or committee in a larger campaign does not open named scores. Other staff views show totals with their privacy floors.",
    off: "You can turn score sharing off in Settings. Urgent can still appear in an authorized staff view because of an overdue issue; it comes from the issue, not your score. If you share your score, those staff can see profile readiness points before your own report has a score.",
    totals: (participation, follow) => `${participation} participation ${participation === 1 ? "event" : "events"}; ${follow} also ${follow === 1 ? "counts" : "count"} for follow-through.`,
    countedBoth: "Participation and follow-through", countedParticipation: "Participation only",
    loading: "Loading counted meetings…", empty: "No counted meetings in the last 180 days.",
    locked: "Answer this quarter's survey before your score and counted meetings can be shown.",
    session: "Your signed-in organization could not be confirmed. Sign in again to read your counted events.",
    connection: "Your counted meetings could not be loaded because the connection failed. Try again.",
    refused: "Your session no longer permits this read. Sign in again to confirm your organization and access.",
    failed: "The counted-meetings service could not complete this read. Try again.",
    malformed: "The counted-meetings service returned an incomplete answer. Try again.",
    cursor: "The meeting list changed and this page could not be continued. Try again to start from the newest meetings.",
    retry: "Try again", older: "Load older meetings", refresh: "Refresh meetings", at: "Read at", unknownDate: "No finite date recorded",
    changing: "Meetings and totals can change between pages as activity is recorded or taken back. Refresh meetings to start again.",
    types: { authorized_contact: "Committee member contact about you", meeting_check_in: "Meeting check-in", qa_contribution: "Question or reply", poll_vote: "Vote", survey_response: "Survey answer", event_rsvp: "Meeting RSVP" },
    other: "Other recorded participation",
  },
  es: {
    control: "¿Cómo se calcula?", rule: "La regla", events: "Lo que se contó para ti", audience: "Quién puede ver tu puntuación",
    participation: "Participación: 10 puntos por cada actividad contada en los últimos 180 días, hasta 100 puntos.",
    kinds: "Se cuentan las asistencias a reuniones, preguntas y respuestas, votos, respuestas a encuestas, inscripciones a reuniones y contactos de miembro del comité registrados sobre ti. Las visitas a páginas y los asuntos nunca cuentan. Una actividad retirada o archivada deja de contar.",
    followThrough: "Seguimiento: 20 puntos por cada contacto de miembro del comité, respuesta a una encuesta o inscripción a una reunión en los últimos 90 días, hasta 100 puntos.",
    profile: "Preparación del perfil: 50 puntos por un nombre completo de al menos dos caracteres y 50 puntos por figurar como trabajador activo de la campaña de tu perfil.",
    average: "La puntuación general es el promedio de estas tres partes con el mismo peso, redondeado a un número entero. No aparece una puntuación si no hay actividades contadas en los últimos 180 días.",
    private: "Esta lista nunca incluye notas de contactos, respuestas a encuestas ni opciones de voto.",
    sharing: "Cuando compartes tu puntuación, tus miembros del comité pueden verla con tu nombre. Quienes son líderes de campaña, Asesores/as o Administradores/as, o tienen la presidencia de campaña, pueden ver la puntuación de tu organización con tu nombre si alguna campaña activa a la que perteneces tiene 25 trabajadores activos o menos, sin importar qué campaña tengas seleccionada. Una unidad o un comité más pequeño dentro de una campaña mayor no permite ver puntuaciones con nombres. Las demás vistas del personal muestran totales con sus mínimos de privacidad.",
    off: "Puedes dejar de compartir tu puntuación en Ajustes. Urgente puede seguir apareciendo en una vista autorizada del personal por un asunto vencido; viene del asunto, no de tu puntuación. Si compartes tu puntuación, ese personal puede ver los puntos de preparación del perfil antes de que tu propio reporte tenga una puntuación.",
    totals: (participation, follow) => `${participation} ${participation === 1 ? "actividad" : "actividades"} de participación; ${follow} también ${follow === 1 ? "cuenta" : "cuentan"} para seguimiento.`,
    countedBoth: "Participación y seguimiento", countedParticipation: "Solo participación",
    loading: "Cargando actividades contadas…", empty: "No hay actividades contadas en los últimos 180 días.",
    locked: "Responde la encuesta de este trimestre para ver tu puntuación y las actividades contadas.",
    session: "No se pudo confirmar la organización de tu sesión. Inicia sesión de nuevo para leer tus actividades contadas.",
    connection: "No se pudieron cargar tus actividades contadas porque falló la conexión. Inténtalo de nuevo.",
    refused: "Tu sesión ya no permite esta lectura. Inicia sesión de nuevo para confirmar tu organización y acceso.",
    failed: "El servicio de actividades contadas no pudo completar la lectura. Inténtalo de nuevo.",
    malformed: "El servicio de actividades contadas devolvió una respuesta incompleta. Inténtalo de nuevo.",
    cursor: "La lista de actividades cambió y no se pudo continuar esta página. Inténtalo de nuevo para empezar por las actividades más recientes.",
    retry: "Intentar de nuevo", older: "Cargar actividades anteriores", refresh: "Actualizar actividades", at: "Leído el", unknownDate: "No se registró una fecha finita",
    changing: "Las actividades y los totales pueden cambiar entre páginas al registrarse o retirarse actividades. Actualiza las actividades para empezar de nuevo.",
    types: { authorized_contact: "Contacto de miembro del comité sobre ti", meeting_check_in: "Asistencia a una reunión", qa_contribution: "Pregunta o respuesta", poll_vote: "Voto", survey_response: "Respuesta a una encuesta", event_rsvp: "Inscripción a una reunión" },
    other: "Otra participación registrada",
  },
};

/**
 * @typedef {{id: string, occurredAt: string}} EventCursor
 * @typedef {EventCursor & {eventType: string, followThrough: boolean}} CountedEvent
 * @typedef {{locked: false, readAt: string, participationCount: number, followThroughCount: number, events: CountedEvent[], nextCursor: EventCursor | null}} EventPage
 */
function validPage(value) {
  if (value?.locked === true) return value.nextCursor === null && Array.isArray(value.events) && !value.events.length;
  const cursor = value?.nextCursor;
  return value?.locked === false && typeof value.readAt === "string" && Number.isFinite(Date.parse(value.readAt))
    && Number.isSafeInteger(value.participationCount) && value.participationCount >= 0
    && Number.isSafeInteger(value.followThroughCount) && value.followThroughCount >= 0 && value.followThroughCount <= value.participationCount
    && Array.isArray(value.events) && value.events.length <= 25 && value.events.length <= value.participationCount
    && value.events.every((event) => typeof event?.id === "string" && /^[a-f0-9]{64}$/u.test(event.id)
      && typeof event.eventType === "string" && typeof event.occurredAt === "string"
      && (event.occurredAt === "infinity" || Number.isFinite(Date.parse(event.occurredAt)))
      && event.participation === true && typeof event.followThrough === "boolean")
    && new Set(value.events.map((event) => event.id)).size === value.events.length
    && (cursor === null || (typeof cursor?.occurredAt === "string" && /^[a-f0-9]{64}$/u.test(cursor?.id)
      && cursor.id === value.events.at(-1)?.id && cursor.occurredAt === value.events.at(-1)?.occurredAt));
}


// Only the server selects the person. Keep the opaque tie-breaker and the
// original timestamp (including fractional seconds) intact between pages.
/**
 * @param {{rpc: (name: string, args: Record<string, unknown>) => PromiseLike<unknown>}} client
 * @param {string} organizationId
 * @param {EventCursor | null} cursor
 * @param {AbortSignal} signal
 * @returns {Promise<EventPage | {locked: true, nextCursor: null}>}
 */
export async function readCountedEvents(client, organizationId, cursor, signal) {
  const query = client.rpc("get_my_analytics_counted_events", {
    p_expected_organization_id: organizationId, p_page_size: 25,
    p_before_at: cursor?.occurredAt ?? null, p_before_id: cursor?.id ?? null,
  });
  const result = await (typeof query?.abortSignal === "function" ? query.abortSignal(signal) : query);
  if (result?.error) throw result.error;
  const page = result?.data;
  if (!validPage(page) || (!cursor && !page.locked && page.participationCount && !page.events.length)) {
    throw Object.assign(new Error("incomplete response"), { kind: "malformed" });
  }
  if (page.locked) return { locked: true, nextCursor: null };
  if (cursor && page.nextCursor?.id === cursor.id && page.nextCursor.occurredAt === cursor.occurredAt) {
    throw Object.assign(new Error("cursor did not advance"), { kind: "cursor" });
  }
  return page;
}

/** @returns {"session" | "cursor" | "malformed" | "refused" | "connection" | "failed"} */
export function countedEventsError(failure) {
  if (failure?.name === "WriterSessionChanged") return "session";
  if (["session", "cursor", "malformed"].includes(failure?.kind)) return failure.kind;
  if (["42501", "PGRST301", "PGRST302", "PGRST303"].includes(failure?.code)) return "refused";
  if (failure?.code === "22023") return "cursor";
  return /network|fetch|connection|timed out/iu.test(failure?.message || "") ? "connection" : "failed";
}

/** @param {CountedEvent[]} previous @param {CountedEvent[]} incoming */
export function appendCountedEvents(previous, incoming) {
  const seen = new Set(previous.map((event) => event.id));
  return [...previous, ...incoming.filter((event) => !seen.has(event.id))];
}

/** @param {typeof reportExplanationCopy.en} copy @param {string} eventType @returns {string} */
export function countedEventLabel(copy, eventType) {
  return Object.hasOwn(copy.types, eventType) ? copy.types[eventType] : copy.other;
}
