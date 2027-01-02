import { formStewardNotices } from "./formsWithoutSteward.js";
import { inThisEditionsWords, replacedOlderWords, storedBetweenRewordings } from "./storedNoticeWords.js";
import { matchSetbackNotice, readNoticeValues, setbackNotices, splitNoticePair } from "./setbackNoticeCopy.js";
import { ACCOUNT_DELETED_NOTICE_KEY, accountDeletedNotice } from "./accountDeletedNoticeCopy.js";
import { FILING_DATE_NOTICE, FILING_DATE_URGENT_BEFORE, FILING_DATE_WARNING_BEFORE } from "./filingDateNoticeCopy.js";
import { organizationTranslator, termRules } from "./LanguageContext.jsx";
import { ballotNoticePresentation } from "./ballotNoticeCopy.js";
import { formDecisionNoticePresentation } from "./formApprovalNoticeCopy.js";
import { roleNotices, roleNoticeValues } from "./roleNoticeCopy.js";
import { channelReminderNotices, presentChannelReminderNotice } from "./channelReminderNoticeCopy.js";
import { t as translate } from "./i18n.js";
import { workloadReminderNoticePresentation } from "./workloadReminderNoticeCopy.js";
import "./i18n/features/fixtureNotificationsStrings.js";
import { fixtureNotificationsCatalogue } from "./i18n/fixtureNotifications.js";

// The old watched-task template and SAMPLE seed tell readers to open the
// retired Chapter Work label. A watched-task notice has no linked task, and
// the Work board is not available under every hat. Keep the update itself.
const WATCHED_TASK_NOTICE = {
  kind: "tasks",
  en: ["A task you watch changed", "A task you watch was updated. Open Tasks for the details."],
  es: ["Cambió una tarea que sigues", "Se actualizó una tarea que sigues. Abre Tareas para ver los detalles."],
  displayBody: { en: "A task you watch was updated.", es: "Se actualizó una tarea que sigues." },
};

// The legacy assignment template points at a staff tool. Members see their
// assignments under Assigned to you on Home instead.
const TASK_ASSIGNMENT_NOTICE = {
  kind: "tasks",
  en: ["{value} assigned you a task", "Open Tasks to see what is on your list."],
  es: ["{value} te asignó una tarea", "Abre Tareas para ver tu lista."],
  displayBody: { en: "On Home, look under Assigned to you.", es: "En Inicio, busca Asignado a ti." },
};

// The database puts these words where the name of a person without an account
// was, in the language the notice was written in.
// A channel post without a name was stored under "A chapter member" before, and is under "A campaign worker" now.
const UNNAMED = [["Deleted account", "Cuenta eliminada"], ["Someone", "Alguien"],
  ["A campaign worker", "Un trabajador de la campaña", "A chapter member"]];
const shownName = (name, lang) => UNNAMED.find((words) => words.includes(name))?.[lang === "es" ? 1 : 0] ?? name;

function taskAssignmentPresentation(item, lang) {
  if (item.copy_key != null && item.copy_key !== "task.assigned") return null;
  const values = storedNoticeValues(TASK_ASSIGNMENT_NOTICE, item);
  if (!values || !/^.+$/u.test(values.titleValues[0])) return null;
  const storedLang = item.body === TASK_ASSIGNMENT_NOTICE.es[1] ? "es" : "en";
  const displayLang = lang === "en" || lang === "es" ? lang : storedLang;
  return {
    title: TASK_ASSIGNMENT_NOTICE[displayLang][0].replace("{value}", () => shownName(values.titleValues[0], displayLang)),
    body: TASK_ASSIGNMENT_NOTICE.displayBody[displayLang],
  };
}

const TASK_MESSAGE_NOTICE = {
  kind: "tasks",
  en: ["{value} wrote about a task you are on", "Open Tasks to read the private conversation."],
  es: ["{value} escribió sobre una tarea tuya", "Abre Tareas para leer la conversación privada."],
};

const TASK_COMMENT_NOTICE = {
  kind: "tasks",
  en: ["New task comment", "{value} added an update to a task you follow."],
  es: ["Nuevo comentario de tarea", "{value} agregó una actualización a una tarea que sigues."],
};

const MEETING_MATERIALS_NOTICE = {
  en: { title: "Meeting materials are ready", separator: " for ", ending: " is ready to review before the meeting." },
  es: { title: "Los materiales de la reunión están listos", separator: " para ", ending: " está listo para revisar antes de la reunión." },
};

const APPOINTMENT_REMINDER_KEYS = new Map([
  ["appointment.reminder.day", ["notifications.appointmentDayTitle", "notifications.appointmentDayBody"]],
  ["appointment.reminder.hour", ["notifications.appointmentHourTitle", "notifications.appointmentHourBody"]],
  ["appointment.reminder.hour.steward", ["notifications.appointmentStewardHourTitle", "notifications.appointmentStewardHourBody"]],
]);

// The seed's one ballot notice: no template here knows it, and its title needed
// no new words, so the key is what says the row is one of the database's own.
const STORED_WITHOUT_TEMPLATE = new Set(["seed.ballot"]);

// A notice no matcher knows is reworded only when both its lines are stored
// system lines, or when the two lines in this edition's words are the template
// of its key. One line alone could be somebody's own words, so it stays, and
// so does a row whose kind is not the one its template has.
function reworded(item) {
  const template = UNSCOPED_NOTICES.get(item.copy_key) ?? SELECTED_CHAPTER_NOTICES.get(item.copy_key)
    ?? (item.copy_key === "task.watched" ? WATCHED_TASK_NOTICE : null);
  if (template && template.kind !== item.kind) return item;
  // The words of a ballot notice on a row that is not one: left as they are.
  if (ballotNoticePresentation({ ...item, kind: "votes", copy_key: null })) return item;
  const own = inThisEditionsWords(item);
  if (own.title !== item.title && own.body !== item.body) return own;
  // An older line beside a newer one is not a pair the database stored, but for the
  // notices it reworded twice.
  if (!storedBetweenRewordings(item.body) && replacedOlderWords(own.title === item.title ? item.title : item.body)) return item;
  if (STORED_WITHOUT_TEMPLATE.has(item.copy_key)) return own;
  if (formDecisionNoticePresentation(own)) return own;
  const unkeyed = item.copy_key == null ? unkeyedNoticeCopy(own) : null;
  const known = template?.next ? matchSetbackNotice(own, item.copy_key, "en") : storedNoticeValues(template ?? coalescedStewardAppointmentCopy(own) ?? unkeyed, own);
  return known ? own : item;
}

export function notificationBody(item) {
  const body = knownNoticeBody(item);
  return body === item.body ? knownNoticeBody(reworded(item)) : body;
}

function knownNoticeBody(item) {
  switch (item.kind) {
    case "forms": return formDecisionNoticePresentation(item)?.body ?? item.body;
    case "workload": return workloadReminderNoticePresentation(item)?.body ?? item.body;
    case "messages": {
      // In search and plain notices, a channel notice's title says what happened.
      const copy = item.copy_key === "reminder.here" ? CHANNEL_STAFF_REMINDER : SELECTED_CHAPTER_NOTICES.get(item.copy_key);
      return storedNoticeValues(copy, item) ? "" : item.body;
    }
    case "tasks": {
      if ((item.copy_key == null || item.copy_key === "task.message") && storedNoticeValues(TASK_MESSAGE_NOTICE, item)) return "";
      const assignment = taskAssignmentPresentation(item);
      if (assignment) return assignment.body;
      if (item.copy_key != null && item.copy_key !== "task.watched") return item.body;
      if (!storedNoticeValues(WATCHED_TASK_NOTICE, item)) return item.body;
      const storedLang = item.title === WATCHED_TASK_NOTICE.es[0] ? "es" : "en";
      return WATCHED_TASK_NOTICE.displayBody[storedLang];
    }
    case "votes": return ballotNoticePresentation(item)?.body ?? item.body;
    default: return item.body;
  }
}

// Stored copies of these product templates include a trusted copy key, but
// their names and document titles were interpolated at delivery. Match both
// stored languages and render only the template, never the inserted text.
const SELECTED_CHAPTER_NOTICES = new Map([
  ["channel.mention", {
    kind: "messages",
    en: ["{value} mentioned you in a campaign channel", "Open Messages to read it."],
    es: ["{value} te mencionó en un canal de la campaña", "Abre Mensajes para leerlo."],
  }],
  ["channel.here", {
    kind: "messages",
    en: ["{value} pinged everyone online in a campaign channel", "Open Messages to read it."],
    es: ["{value} avisó a todos los conectados en un canal de la campaña", "Abre Mensajes para leerlo."],
  }],
  ["channel.keyword", {
    kind: "messages",
    en: ["A campaign channel post matched one of your keywords", "Open Messages to read it."],
    es: ["Una publicación de un canal coincidió con una de tus palabras clave", "Abre Mensajes para leerla."],
  }],
  ["channel.post", {
    kind: "messages",
    en: ["{value} posted in a campaign channel you follow", "Open Messages to read it."],
    es: ["{value} publicó en un canal de la campaña que sigues", "Abre Mensajes para leerlo."],
  }],
  ["institutional.minutes.published", {
    kind: "general",
    en: ["Meeting minutes published", "{value} is ready in My campaign, under The record."],
    es: ["Acta de la reunión publicada", "{value} está disponible en Mi campaña, en El registro."],
    destinationKey: "hub.tab.record",
    displayBody: { en: "{value} is ready in {destination}.", es: "{value} está disponible en {destination}." },
  }],
]);

const CHANNEL_STAFF_REMINDER = {
  kind: "messages",
  en: ["{value} set a reminder for channel staff", "Open Messages, then Reminders, to read it."],
  es: ["{value} dejó un recordatorio para el equipo del canal", "Abre Mensajes y luego Recordatorios para leerlo."],
  // The authorized list can omit older reminders or ones the reader lost access to.
  displayBody: { en: "Open Messages, then Reminders.", es: "Abre Mensajes y luego Recordatorios." },
};

const STEWARD_BACKUP_NOTICE = {
  kind: "cases",
  en: ["A worker needs the committee's support", "A worker just asked for the committee's support. Open the Committee desk to respond."],
  es: ["Un trabajador necesita apoyo del comité", "Un trabajador acaba de pedir apoyo del comité. Abre el Escritorio del comité para responder."],
};

const WORKLOAD_RECEIPT_NOTICE = {
  kind: "workload",
  en: ["Workload log received", "Your workload log receipt is #{value}. Keep this code for your records."],
  es: ["Registro de carga recibido", "Tu comprobante de carga de trabajo es #{value}. Guarda este código."],
  bodyValuePattern: /^[0-9a-f]{8}$/u,
};

const TWO_STEP_ENROLLMENT_NOTICE = {
  kind: "general",
  en: ["Two-step sign-in was turned on", "An authenticator was added to your account. If this was not you, contact your local office immediately — an admin can remove it and sign out any open sessions."],
  es: ["Se activó la verificación en dos pasos", "Se agregó un autenticador a tu cuenta. Si no fuiste tú, contacta a tu oficina local de inmediato — un administrador puede quitarlo y cerrar las sesiones abiertas."],
};

// Three more app notices stored without a delivery key, in one
// language. The phone's Activity already translates the same exact pairs.
// The demo seed writes the steward one and the message reminder in the
// member's stored language, its Spanish with "su"; the message reminder
// sender writes English only.
const NEW_MESSAGE_NOTICE = {
  kind: "messages",
  en: ["New message", "You have a new message in Union Ground."],
  es: ["Nuevo mensaje", "Tienes un mensaje nuevo en Union Ground."],
};

const STEWARD_MESSAGE_NOTICE = {
  kind: "general",
  en: ["New message from your committee member", "Open Messages to read it."],
  es: ["Nuevo mensaje de tu miembro del comité", "Abre Mensajes para leerlo."],
  legacy: [["Nuevo mensaje de su delegado", "Abra Mensajes para leerlo."]],
};

const MESSAGE_REMINDER_NOTICE = {
  kind: "general",
  en: ["Message reminder", "Open Messages to review your reminder."],
  es: ["Recordatorio de mensaje", "Abre Mensajes para ver tu recordatorio."],
  legacy: [["Recordatorio de mensaje", "Abra Mensajes para ver su recordatorio."]],
};

// The database writes this one in English only, without a key.
const SCHEDULED_MESSAGE_NOT_SENT_NOTICE = {
  kind: "messages",
  en: ["Scheduled message not sent", "Your campaign has no committee member assigned yet, so a message you scheduled was not sent. To reach someone now, contact your campaign's officers, such as the campaign chair or an Admin."],
  es: ["No se envió tu mensaje programado", "Tu campaña todavía no tiene a nadie asignado como miembro del comité, así que no se envió un mensaje que programaste. Para comunicarte con alguien ahora, contacta a los dirigentes de tu campaña, como la Presidencia de campaña o quien sea Administrador/a."],
};

// These writers stored the full app templates without a delivery key.
const UNKEYED_NOTICE_BY_TITLE = new Map([
  ...[WATCHED_TASK_NOTICE, TASK_COMMENT_NOTICE, STEWARD_BACKUP_NOTICE, TWO_STEP_ENROLLMENT_NOTICE, SCHEDULED_MESSAGE_NOT_SENT_NOTICE]
    .flatMap((copy) => [[copy.en[0], copy], [copy.es[0], copy]]),
  ...[NEW_MESSAGE_NOTICE, STEWARD_MESSAGE_NOTICE, MESSAGE_REMINDER_NOTICE]
    .flatMap((copy) => [copy.en, copy.es, ...(copy.legacy ?? [])].map(([title]) => [title, copy])),
]);

// The coalescing writer replaces title and body while keeping the first key
// in the window. Only these three steward keys can share their exact pairs.
const COALESCED_STEWARD_APPOINTMENT_NOTICES = new Map([
  ["appointment.booked.steward", {
    kind: "appointments",
    en: ["{value} booked time with you", "Open your Committee desk to see your schedule."],
    es: ["{value} reservó tiempo contigo", "Abre el Escritorio del comité para ver tu agenda."],
  }],
  ["appointment.cancelled.steward", {
    kind: "appointments",
    en: ["{value} cancelled a one-on-one", "Open your Committee desk to see your updated schedule."],
    es: ["{value} canceló una reunión individual", "Abre el Escritorio del comité para ver tu agenda actualizada."],
  }],
  ["appointment.rescheduled.steward", {
    kind: "appointments",
    en: ["{value} rescheduled a one-on-one", "Open your Committee desk to see the new time."],
    es: ["{value} reprogramó una reunión individual", "Abre el Escritorio del comité para ver el nuevo horario."],
  }],
]);

const PIN_NOT_YOU_BODY = {
  en: "If you did not do this, remove the PIN in Settings and change your password.",
  es: "Si no fuiste tú, elimina el PIN en Ajustes y cambia tu contraseña.",
  // As stored in notices delivered before; the page is Ajustes.
  storedEs: "Si no fuiste tú, elimina el PIN en Configuración y cambia tu contraseña.",
};

const UNSCOPED_NOTICES = new Map([
  ["support.accommodation.updated", {
    kind: "general",
    en: ["Your request in Worker support has an update", "Open Worker support to see where it stands."],
    es: ["Tu solicitud en Apoyo para trabajadores tiene novedades", "Abre Apoyo para trabajadores para ver en qué punto está."],
  }],
  // A campaign's channels: a regional mention, a removed or a reported post.
  ["channel.regional_mention", {
    kind: "messages",
    en: ["{value} mentioned you in {value}", "Only who mentioned you and the channel's name are shared with you. The message stays in the campaign."],
    es: ["{value} te mencionó en {value}", "Solo se comparte contigo quién te mencionó y el nombre del canal. El mensaje se queda en la campaña."],
  }],
  ["channel.post_removed", {
    kind: "messages",
    en: ["Something you wrote was removed", "Staff of your campaign removed a post or the title of a topic you wrote in a channel. Open the conversation to read the reason."],
    es: ["Se eliminó algo que escribiste", "El personal de tu campaña eliminó una publicación o el título de un tema que escribiste en un canal. Abre la conversación para leer el motivo."],
  }],
  ["channel.post_reported", {
    kind: "messages",
    en: ["A channel post was reported", "Someone reported a post in a channel of your campaign. Read it and decide whether it stays."],
    es: ["Se denunció una publicación de un canal", "Alguien denunció una publicación en un canal de tu campaña. Léela y decide si se queda."],
  }],
  ["channel.report_kept", {
    kind: "messages",
    en: ["Your report was looked at", "Staff of the campaign looked at the post you reported. The post stays."],
    es: ["Se revisó tu denuncia", "El personal de la campaña revisó la publicación que denunciaste. La publicación se queda."],
  }],
  ["chapter.case_setup", {
    kind: "general",
    en: ["Your campaign's issue setup needs a look", "If a worker files an issue there, there may be nobody who can open it. With your Admin role in {value}, open Home. Needs your attention shows the campaign and the step it takes: name a campaign lead, have that campaign lead turn on two-step sign-in, or let committee members read issues."],
    es: ["La configuración de asuntos de tu campaña necesita atención", "Si un trabajador presenta ahí un asunto, puede que no haya nadie que pueda abrirlo. Con tu rol de Administrador/a en {value}, abre Inicio. Requiere tu atención muestra la campaña y el paso que falta: nombrar líder de la campaña, que esa persona active el inicio de sesión en dos pasos o permitir que los miembros del comité lean los asuntos."],
  }],
  ...setbackNotices,
  ["digital_action.published", {
    kind: "general",
    en: ["An action you can join was published", ""],
    es: ["Se publicó una acción en la que puedes participar", ""],
  }],
  ["member_qa.official_reply", {
    kind: "general",
    en: ["Your question has an official reply", ""],
    es: ["Tu pregunta tiene una respuesta oficial", ""],
  }],
  ["member_support.steward_changed", {
    kind: "general",
    en: ["Your committee member changed", ""],
    es: ["Cambió tu miembro del comité", ""],
  }],
  ["mfa.enrolled", TWO_STEP_ENROLLMENT_NOTICE],
  ["security.member_pin_set", {
    kind: "general",
    en: ["A sign-in PIN was added to your account", PIN_NOT_YOU_BODY.en],
    es: ["Se agregó un PIN de inicio de sesión a tu cuenta", PIN_NOT_YOU_BODY.es],
    legacy: [["Se agregó un PIN de inicio de sesión a tu cuenta", PIN_NOT_YOU_BODY.storedEs]],
  }],
  ["security.member_pin_changed", {
    kind: "general",
    en: ["Your sign-in PIN was changed", PIN_NOT_YOU_BODY.en],
    es: ["Se cambió tu PIN de inicio de sesión", PIN_NOT_YOU_BODY.es],
    legacy: [["Se cambió tu PIN de inicio de sesión", PIN_NOT_YOU_BODY.storedEs]],
  }],
  ["security.member_pin_removed", {
    kind: "general",
    en: ["Your sign-in PIN was removed", "You can no longer sign in with a PIN. You can set a new one in Settings."],
    es: ["Se eliminó tu PIN de inicio de sesión", "Ya no puedes iniciar sesión con un PIN. Puedes crear uno nuevo en Ajustes."],
    legacy: [["Se eliminó tu PIN de inicio de sesión", "Ya no puedes iniciar sesión con un PIN. Puedes crear uno nuevo en Configuración."]],
  }],
  ["security.member_pin_disabled", {
    kind: "general",
    en: ["PIN sign-in was turned off for your account", "Accounts with a staff role sign in with a password or passkey. Your PIN was deleted."],
    es: ["Se desactivó el inicio de sesión con PIN para tu cuenta", "Las cuentas con un rol de personal inician sesión con contraseña o llave de acceso. Se eliminó tu PIN."],
  }],
  // The chapter, hours and member name were interpolated at delivery.
  ["governance.leadership_claim.submitted", {
    kind: "general",
    en: ["Campaign leadership claim to review", "A worker claimed campaign admin for {value} because its leaders have been inactive. It takes effect in {value} hours unless an organization admin rejects it under Admin, Governance."],
    es: ["Solicitud de liderazgo de campaña por revisar", "Un trabajador solicitó ser administrador de la campaña {value} porque sus líderes estuvieron inactivos. Entra en vigor en {value} horas salvo que un administrador de la organización la rechace en Administración, Gobernanza."],
  }],
  ["governance.leadership_claim.granted", {
    kind: "general",
    en: ["You are now a campaign admin", "Your claim to lead {value} took effect. You now hold the campaign admin role."],
    es: ["Ahora eres administrador de la campaña", "Tu solicitud para dirigir {value} entró en vigor. Ahora tienes el rol de administrador de la campaña."],
  }],
  ["governance.leadership_claim.granted_admins", {
    kind: "general",
    en: ["Campaign leadership claim took effect", "A worker became campaign admin of {value} after the cooling-off window ended."],
    es: ["Una solicitud de liderazgo entró en vigor", "Un trabajador pasó a ser administrador de la campaña {value} al terminar el periodo de espera."],
  }],
  ["member.mentor_pairing", {
    kind: "general",
    en: ["Pair {value} with a mentor", "{value} joined {value}. Open Worker support, then Mentorship, to pair them with a mentor."],
    es: ["Asigna un mentor a {value}", "{value} se unió a {value}. Abre Apoyo para trabajadores y luego Mentoría para asignarle un mentor."],
  }],
  ["task.message", TASK_MESSAGE_NOTICE],
  ["task.watched", WATCHED_TASK_NOTICE],
  ["task.comment", TASK_COMMENT_NOTICE],
  ["task.template.created", {
    kind: "tasks",
    en: ["A specialized task was created", "Open Tasks to review the new work."],
    es: ["Se creó una tarea especializada", "Abre Tareas para revisar el nuevo trabajo."],
  }],
  ["task.template.flow_changed", {
    kind: "tasks",
    en: ["A task workflow changed", "Open Tasks to review the current step."],
    es: ["Cambió el flujo de una tarea", "Abre Tareas para revisar el paso actual."],
  }],
  ["task.deleted", {
    kind: "tasks",
    en: ["A task was archived", "{value} archived a task that was on your list."],
    es: ["Se archivó una tarea", "{value} archivó una tarea que estaba en tu lista."],
    legacy: [
      ["A task was removed", "{value} deleted a task that was on your list."],
      ["Se eliminó una tarea", "{value} eliminó una tarea que estaba en tu lista."],
    ],
  }],
  ["task.restored", {
    kind: "tasks",
    en: ["A task is back on your list", "{value} restored an archived task."],
    es: ["Una tarea volvió a tu lista", "{value} restauró una tarea archivada."],
    legacy: [
      ["A task is back on your list", "{value} restored a task that had been removed."],
      ["Una tarea volvió a tu lista", "{value} restauró una tarea que había sido eliminada."],
    ],
  }],
  ["task.unassigned", {
    kind: "tasks",
    en: ["A task moved off your list", "{value} reassigned it. Nothing is owed by you."],
    es: ["Una tarea salió de tu lista", "{value} la reasignó. No te corresponde nada."],
  }],
  ["reminder.here", CHANNEL_STAFF_REMINDER],
  ...channelReminderNotices,
  ["bid.results.posted", {
    kind: "general",
    en: ["Bid results posted", "Open the round to see the results."],
    es: ["Resultados de las pujas publicados", "Abre la ronda para ver los resultados."],
  }],
  ["bid.results.corrected", {
    kind: "general",
    en: ["Your bid award was corrected", "Open the round to see the updated result."],
    es: ["Se corrigió tu adjudicación", "Abre la ronda para ver el resultado actualizado."],
  }],
  ["automation.routed", {
    kind: "general",
    en: ["An automation needs your attention", "A follow-up task was created for work you are responsible for. Open Tasks to review it."],
    es: ["Una automatización necesita tu atención", "Se creó una tarea de seguimiento para un trabajo a tu cargo. Abre Tareas para revisarla."],
  }],
  ["requests.access_requested", {
    kind: "general",
    en: ["Role requested", "{value} asked for a staff role in {value}. Approve or decline it under Requests."],
    es: ["Rol solicitado", "{value} pidió un rol de personal en {value}. Apruébalo o recházalo en Solicitudes."],
  }],
  ["requests.access.approved", {
    kind: "general",
    en: ["Role request approved", "Your request for a staff role in {value} was approved."],
    es: ["Solicitud de rol aprobada", "Tu solicitud de un rol de personal en {value} fue aprobada."],
  }],
  ["requests.invitation_suggested", {
    kind: "general",
    en: ["Invitation suggested", "{value} suggested inviting someone to {value}. Approve or decline it under Requests."],
    es: ["Invitación sugerida", "{value} sugirió invitar a alguien a {value}. Apruébala o recházala en Solicitudes."],
  }],
  ["requests.suggestion.approved", {
    kind: "general",
    en: ["Invitation suggestion approved", "Your suggestion to invite {value} to {value} was approved, and the invitation is on its way."],
    es: ["Sugerencia de invitación aprobada", "Tu sugerencia de invitar a {value} a {value} fue aprobada y la invitación va en camino."],
  }],
  ["workflow.reminder.task", {
    kind: "general",
    en: ["Task reminder", "Reminder for {value}. Open Reminders for details."],
    es: ["Recordatorio de tarea", "Recordatorio para {value}. Abre Recordatorios para ver los detalles."],
  }],
  ["workflow.reminder.event", {
    kind: "general",
    en: ["Meeting reminder", "Reminder for {value}. Open Reminders for details."],
    es: ["Recordatorio de reunión", "Recordatorio para {value}. Abre Recordatorios para ver los detalles."],
  }],
  ["case.note.mention", {
    kind: "cases",
    en: ["{value} mentioned you on an issue note", "Open Issue work to read the note."],
    es: ["{value} te mencionó en una nota de un asunto", "Abre Seguimiento de asuntos para leer la nota."],
  }],
  ["event.created", {
    kind: "events",
    en: ["New union meeting", "A new meeting was posted. Open Meetings for the details."],
    es: ["Nueva reunión sindical", "Se publicó una nueva reunión. Abre Reuniones para ver los detalles."],
  }],
  ["event.reminder", {
    kind: "events",
    en: ["Meeting coming up", "A meeting you RSVPed to starts within the next day. Open Meetings for the details."],
    es: ["Reunión próxima", "Una reunión a la que confirmaste asistencia comienza en las próximas 24 horas. Abre Reuniones para ver los detalles."],
  }],
  ["event.rescheduled", {
    kind: "events",
    en: ["A meeting was rescheduled", "A meeting you RSVPed to changed its time. Open Meetings for the new details."],
    es: ["Se reprogramó una reunión", "Una reunión a la que confirmaste asistencia cambió de horario. Abre Reuniones para ver los nuevos detalles."],
  }],
  ["event.cancelled", {
    kind: "events",
    en: ["A meeting you signed up for was cancelled", "Open Meetings to see which one and why."],
    es: ["Se canceló una reunión a la que te inscribiste", "Abre Reuniones para ver cuál y por qué."],
  }],
  ["event.restored", {
    kind: "events",
    en: ["A cancelled meeting is back on", "Open Meetings to see the details again."],
    es: ["Una reunión cancelada se reactivó", "Abre Reuniones para ver los detalles otra vez."],
  }],
  ["appointment.booked", {
    kind: "appointments",
    en: ["One-on-one confirmed", "Your one-on-one is booked. Open One-on-ones for the details."],
    es: ["Reunión individual confirmada", "Tu reunión individual quedó reservada. Abre Reuniones individuales para ver los detalles."],
  }],
  ["appointment.cancelled", {
    kind: "appointments",
    en: ["A one-on-one was cancelled", "Open One-on-ones to see your updated schedule."],
    es: ["Se canceló una reunión individual", "Abre Reuniones individuales para ver tu agenda actualizada."],
  }],
  ["appointment.rescheduled", {
    kind: "appointments",
    en: ["A one-on-one was rescheduled", "Open One-on-ones to see the new time."],
    es: ["Se reprogramó una reunión individual", "Abre Reuniones individuales para ver el nuevo horario."],
  }],
  ["appointment.reassigned.member", {
    kind: "appointments",
    en: ["Your one-on-one assignment changed", "Open One-on-ones to review the current details."],
    es: ["Cambió la asignación de tu reunión individual", "Abre Reuniones individuales para revisar los detalles actuales."],
  }],
  ["appointment.reassigned.new_steward", {
    kind: "appointments",
    en: ["A one-on-one was assigned to you", "Open One-on-ones to review your current schedule."],
    es: ["Se te asignó una reunión individual", "Abre Reuniones individuales para revisar tu agenda actual."],
  }],
  ["appointment.reassigned.previous_steward", {
    kind: "appointments",
    en: ["A one-on-one moved off your schedule", "Open One-on-ones to review your current schedule."],
    es: ["Una reunión individual salió de tu agenda", "Abre Reuniones individuales para revisar tu agenda actual."],
  }],
  ["case.resolved", {
    kind: "cases",
    en: ["Your issue was resolved", "Open Issues to see how it ended."],
    es: ["Tu asunto se resolvió", "Abre Asuntos para ver cómo terminó."],
    destinationKey: "nav.myCases",
    displayBody: { en: "Open {destination} to see how it ended.", es: "Abre {destination} para ver cómo terminó." },
  }],
  // The first Steward of a case is no change of Steward.
  ["case.steward_first", {
    kind: "cases",
    en: ["Your issue has a committee member now", "Open Issues to see who it is."],
    es: ["Tu asunto ya tiene un miembro del comité a cargo", "Abre Asuntos para ver quién lo lleva."],
    destinationKey: "nav.myCases",
    displayBody: { en: "Open {destination} to see who it is.", es: "Abre {destination} para ver quién lo lleva." },
  }],
  // The member's notice names nobody; the case says who it is.
  ["case.steward_changed", {
    kind: "cases",
    en: ["There is a change of committee member on your issue", "Open Issues to see who it is now. Its steps, deadlines, notes and documents stay on the issue."],
    es: ["Hay un cambio de miembro del comité en tu asunto", "Abre Asuntos para ver quién lo lleva ahora. Sus pasos, plazos, notas y documentos se quedan en el asunto."],
    destinationKey: "nav.myCases",
    displayBody: {
      en: "Open {destination} to see who it is now. Its steps, deadlines, notes and documents stay on the issue.",
      es: "Abre {destination} para ver quién lo lleva ahora. Sus pasos, plazos, notas y documentos se quedan en el asunto.",
    },
  }],
  ["case.handoff.offered", {
    kind: "cases",
    en: ["A committee member asks you to take over an issue", "Open your issue list to accept or decline."],
    es: ["Te piden que tomes un asunto", "Abre tu lista de asuntos para aceptar o rechazar."],
  }],
  ["case.handoff.accepted", {
    kind: "cases",
    en: ["Your issue handoff was accepted", "The other committee member has the issue now, with everything on it."],
    es: ["Se aceptó el traspaso de tu asunto", "La otra persona ya tiene el asunto, con todo lo que contiene."],
  }],
  ["case.handoff.declined", {
    kind: "cases",
    en: ["Your issue handoff was declined", "The issue is still yours. Choose another committee member, or ask the campaign lead."],
    es: ["Se rechazó el traspaso de tu asunto", "El asunto sigue siendo tuyo. Elige a otra persona o consulta a tu líder de campaña."],
  }],
  ["case.reopened", {
    kind: "cases",
    en: ["Your issue was reopened", "A practice resolution was undone. Open Issues to see its current status."],
    es: ["Tu asunto se reabrió", "Se deshizo una resolución de práctica. Abre Asuntos para ver su estado actual."],
  }],
  // A case changed hands or was opened for a member (private.notify_case_assignments).
  ["case.steward.assigned", {
    kind: "cases",
    en: ["An issue was assigned to you", "Open the Committee desk to see it."],
    es: ["Se te asignó un asunto", "Abre el Escritorio del comité para verlo."],
  }],
  // A new case nobody holds yet (private.notify_new_case).
  ["case.queue.new", {
    kind: "cases",
    en: ["A new issue is in your Issue queue", "Open the Issue queue to see it."],
    es: ["Hay un asunto nuevo en tu Cola de asuntos", "Abre la Cola de asuntos para verlo."],
  }],
  ["case.queue.new.other_chapter", {
    kind: "cases",
    en: ["A new issue is in another campaign", "The Issue queue lists it while that campaign is open."],
    es: ["Hay un asunto nuevo en otra campaña", "La Cola de asuntos lo muestra cuando esa campaña está abierta."],
  }],
  ["case.waiting.new", {
    kind: "cases",
    en: ["A new issue is waiting for a committee member", "Open the Committee desk to see it."],
    es: ["Un asunto nuevo todavía no tiene un miembro del comité a cargo", "Abre el Escritorio del comité para verlo."],
  }],
  ["case.waiting.new.other_chapter", {
    kind: "cases",
    en: ["A new issue is waiting in another campaign", "Look on the Committee desk. Some issues show only while that campaign is open."],
    es: ["Un asunto nuevo espera en otra campaña", "Búscalo en el Escritorio del comité. Algunos asuntos solo se ven con esa campaña abierta."],
  }],
  ["case.steward.ended", {
    kind: "cases",
    en: ["An issue is no longer assigned to you", "Open the Committee desk to see the issues you have now."],
    es: ["Ya no tienes asignado uno de tus asuntos", "Abre el Escritorio del comité para ver los que tienes ahora."],
  }],
  ["case.coordinator.assigned", {
    kind: "cases",
    en: ["An issue was assigned to you", "Open the Issue queue to see it."],
    es: ["Se te asignó un asunto", "Abre la Cola de asuntos para verlo."],
  }],
  ["case.coordinator.ended", {
    kind: "cases",
    en: ["An issue is no longer assigned to you", "Open the Issue queue to see the issues you have now."],
    es: ["Ya no tienes asignado uno de tus asuntos", "Abre la Cola de asuntos para ver los que tienes ahora."],
  }],
  ["case.steward.several", {
    kind: "cases",
    en: ["Several of your issues changed hands", "Open the Committee desk to see the issues you have now."],
    es: ["Varios de tus asuntos cambiaron de manos", "Abre el Escritorio del comité para ver los que tienes ahora."],
  }],
  ["case.coordinator.several", {
    kind: "cases",
    en: ["Several of your issues changed hands", "Open the Issue queue to see the issues you have now."],
    es: ["Varios de tus asuntos cambiaron de manos", "Abre la Cola de asuntos para ver los que tienes ahora."],
  }],
  // A case the open chapter does not list (private.case_on_own_list).
  ["case.steward.assigned.other_chapter", {
    kind: "cases",
    en: ["An issue in another campaign was assigned to you", "The Committee desk lists it while a campaign where you are a committee member is open."],
    es: ["Se te asignó un asunto de otra campaña", "El Escritorio del comité lo muestra cuando está abierta una campaña donde tienes el rol de miembro del comité."],
  }],
  ["case.coordinator.assigned.other_chapter", {
    kind: "cases",
    en: ["An issue in another campaign was assigned to you", "The Issue queue lists it while that campaign is open."],
    es: ["Se te asignó un asunto de otra campaña", "La Cola de asuntos lo muestra cuando esa campaña está abierta."],
  }],
  ["case.steward.several.other_chapter", {
    kind: "cases",
    en: ["Several of your issues changed hands", "The Committee desk lists the issues you have now while a campaign where you are a committee member is open."],
    es: ["Varios de tus asuntos cambiaron de manos", "El Escritorio del comité muestra los que tienes ahora cuando está abierta una campaña donde tienes el rol de miembro del comité."],
  }],
  ["case.coordinator.several.other_chapter", {
    kind: "cases",
    en: ["Several of your issues changed hands", "The Issue queue lists each of them while its campaign is open."],
    es: ["Varios de tus asuntos cambiaron de manos", "La Cola de asuntos muestra cada uno cuando su campaña está abierta."],
  }],
  // And one that no list of theirs shows: it opens nothing (no entry in notificationDestinations.js).
  ["case.steward.assigned.unlisted", {
    kind: "cases",
    en: ["An issue was assigned to you", "Your Committee desk does not list it. Ask the person who assigned it."],
    es: ["Se te asignó un asunto", "Tu Escritorio del comité no lo muestra. Pregunta a quien te lo asignó."],
  }],
  ["case.coordinator.assigned.unlisted", {
    kind: "cases",
    en: ["An issue was assigned to you", "Your Issue queue does not list it. Ask the person who assigned it."],
    es: ["Se te asignó un asunto", "Tu Cola de asuntos no lo muestra. Pregunta a quien te lo asignó."],
  }],
  ["case.steward.several.unlisted", {
    kind: "cases",
    en: ["Several of your issues changed hands", "Your Committee desk does not list all of them. Ask the person who assigned them."],
    es: ["Varios de tus asuntos cambiaron de manos", "Tu Escritorio del comité no los muestra todos. Pregunta a quien te los asignó."],
  }],
  ["case.coordinator.several.unlisted", {
    kind: "cases",
    en: ["Several of your issues changed hands", "Your Issue queue does not list all of them. Ask the person who assigned them."],
    es: ["Varios de tus asuntos cambiaron de manos", "Tu Cola de asuntos no los muestra todos. Pregunta a quien te los asignó."],
  }],
  ["case.member.opened", {
    kind: "cases",
    en: ["An issue was opened for you", "Open My issues to see it and who is on it."],
    es: ["Se abrió un asunto a tu nombre", "Abre Mis asuntos para verlo y saber quién está a cargo."],
  }],
  // Staff added a note, moved the case, or did several things at once.
  ["case.member.note", {
    kind: "cases",
    en: ["There is a new note on your issue", "Open My issues to read it."],
    es: ["Hay una nota nueva en tu asunto", "Abre Mis asuntos para leerla."],
  }],
  ["case.member.step", {
    kind: "cases",
    en: ["Your issue moved to another step", "Open My issues to see where it stands."],
    es: ["Tu asunto pasó a otro paso", "Abre Mis asuntos para ver en qué punto está."],
  }],
  ["case.member.changes", {
    kind: "cases",
    en: ["There are several changes in My issues", "Open My issues to see them."],
    es: ["Hay varios cambios en Mis asuntos", "Abre Mis asuntos para verlos."],
  }],
  // Staff closed or reopened a case, or wrote how it ended (private.tell_case_status_change).
  ["case.member.closed", {
    kind: "cases",
    en: ["Your issue was closed", "Open My issues to see it. Any deadline on it keeps running."],
    es: ["Tu asunto se cerró", "Abre Mis asuntos para verlo. Si tiene plazos, siguen corriendo."],
  }],
  ["case.member.closed.several", {
    kind: "cases",
    en: ["Several of your issues were closed", "Open My issues to see them. Any deadline on them keeps running."],
    es: ["Se cerraron varios de tus asuntos", "Abre Mis asuntos para verlos. Si tienen plazos, siguen corriendo."],
  }],
  ["case.member.reopened", {
    kind: "cases",
    en: ["Your issue is open again", "Open My issues to see where it stands."],
    es: ["Tu asunto está abierto de nuevo", "Abre Mis asuntos para ver en qué punto está."],
  }],
  ["case.member.reopened.several", {
    kind: "cases",
    en: ["Several of your issues are open again", "Open My issues to see where they stand."],
    es: ["Varios de tus asuntos están abiertos de nuevo", "Abre Mis asuntos para ver en qué punto están."],
  }],
  ["case.member.outcome", {
    kind: "cases",
    en: ["There is news about how your issue ended", "Open My issues to read it."],
    es: ["Hay novedades sobre cómo terminó tu asunto", "Abre Mis asuntos para leerlas."],
  }],
  ["case.steward.closed", {
    kind: "cases",
    en: ["An issue assigned to you was closed", "Open the Committee desk to see it. Any deadline on it keeps running."],
    es: ["Se cerró un asunto que tienes asignado", "Abre el Escritorio del comité para verlo. Si tiene plazos, siguen corriendo."],
  }],
  ["case.steward.closed.several", {
    kind: "cases",
    en: ["Several issues assigned to you were closed", "Open the Committee desk to see them. Any deadline on them keeps running."],
    es: ["Se cerraron varios asuntos que tienes asignados", "Abre el Escritorio del comité para verlos. Si tienen plazos, siguen corriendo."],
  }],
  ["case.steward.reopened", {
    kind: "cases",
    en: ["An issue assigned to you is open again", "Open the Committee desk to see it."],
    es: ["Un asunto que tienes asignado está abierto de nuevo", "Abre el Escritorio del comité para verlo."],
  }],
  ["case.steward.reopened.several", {
    kind: "cases",
    en: ["Several issues assigned to you are open again", "Open the Committee desk to see them."],
    es: ["Varios asuntos que tienes asignados están abiertos de nuevo", "Abre el Escritorio del comité para verlos."],
  }],
  // The same for a Steward whose open chapter does not list the case (private.case_on_own_list). They open
  // nothing (no entry in notificationDestinations.js): they do not name their union, and another one may be open.
  ["case.steward.closed.other_chapter", {
    kind: "cases",
    en: ["An issue assigned to you was closed", "The Committee desk lists it while a campaign where you are a committee member is open. Any deadline on it keeps running."],
    es: ["Se cerró un asunto que tienes asignado", "El Escritorio del comité lo muestra cuando está abierta una campaña donde tienes el rol de miembro del comité. Si tiene plazos, siguen corriendo."],
  }],
  ["case.steward.closed.unlisted", {
    kind: "cases",
    en: ["An issue assigned to you was closed", "Your Committee desk does not list it. Ask your campaign lead about it. Any deadline on it keeps running."],
    es: ["Se cerró un asunto que tienes asignado", "Tu Escritorio del comité no lo muestra. Pregunta por el asunto a tu líder de campaña. Si tiene plazos, siguen corriendo."],
  }],
  ["case.steward.closed.several.other_chapter", {
    kind: "cases",
    en: ["Several issues assigned to you were closed", "The Committee desk lists them while a campaign where you are a committee member is open. Any deadline on them keeps running."],
    es: ["Se cerraron varios asuntos que tienes asignados", "El Escritorio del comité los muestra cuando está abierta una campaña donde tienes el rol de miembro del comité. Si tienen plazos, siguen corriendo."],
  }],
  ["case.steward.closed.several.unlisted", {
    kind: "cases",
    en: ["Several issues assigned to you were closed", "Your Committee desk does not list all of them. Ask your campaign lead about them. Any deadline on them keeps running."],
    es: ["Se cerraron varios asuntos que tienes asignados", "Tu Escritorio del comité no los muestra todos. Pregunta por ellos a tu líder de campaña. Si tienen plazos, siguen corriendo."],
  }],
  ["case.steward.reopened.other_chapter", {
    kind: "cases",
    en: ["An issue assigned to you is open again", "The Committee desk lists it while a campaign where you are a committee member is open."],
    es: ["Un asunto que tienes asignado está abierto de nuevo", "El Escritorio del comité lo muestra cuando está abierta una campaña donde tienes el rol de miembro del comité."],
  }],
  ["case.steward.reopened.unlisted", {
    kind: "cases",
    en: ["An issue assigned to you is open again", "Your Committee desk does not list it. Ask your campaign lead about it."],
    es: ["Un asunto que tienes asignado está abierto de nuevo", "Tu Escritorio del comité no lo muestra. Pregunta por el asunto a tu líder de campaña."],
  }],
  ["case.steward.reopened.several.other_chapter", {
    kind: "cases",
    en: ["Several issues assigned to you are open again", "The Committee desk lists them while a campaign where you are a committee member is open."],
    es: ["Varios asuntos que tienes asignados están abiertos de nuevo", "El Escritorio del comité los muestra cuando está abierta una campaña donde tienes el rol de miembro del comité."],
  }],
  ["case.steward.reopened.several.unlisted", {
    kind: "cases",
    en: ["Several issues assigned to you are open again", "Your Committee desk does not list all of them. Ask your campaign lead about them."],
    es: ["Varios asuntos que tienes asignados están abiertos de nuevo", "Tu Escritorio del comité no los muestra todos. Pregunta por ellos a tu líder de campaña."],
  }],
  // A member handoff was sent or answered (private.notify_member_handoff).
  ["member_handoff.offered", {
    kind: "general",
    en: ["You are asked to look after a worker", "Open Worker support to accept or decline."],
    es: ["Te piden que acompañes a un trabajador", "Abre Apoyo para trabajadores para aceptar o rechazar."],
  }],
  ["member_handoff.accepted", {
    kind: "general",
    en: ["Your worker handoff was accepted", "The other committee member looks after the worker now."],
    es: ["Se aceptó tu traspaso de un trabajador", "La otra persona atiende ahora al trabajador."],
  }],
  ["member_handoff.declined", {
    kind: "general",
    en: ["Your worker handoff was declined", "Nothing changed for the worker. Choose another committee member in Worker support."],
    es: ["Se rechazó tu traspaso de un trabajador", "Nada cambió para el trabajador. Elige a otra persona en Apoyo para trabajadores."],
  }],
  ...roleNotices,
  // A learning-period undo took a case assignment back.
  ["case.steward.undone", {
    kind: "cases",
    en: ["A practice change to your issues was undone", "Open the Committee desk to see the issues you have now."],
    es: ["Se deshizo un cambio de práctica en tus asuntos", "Abre el Escritorio del comité para ver los que tienes ahora."],
  }],
  ["case.coordinator.undone", {
    kind: "cases",
    en: ["A practice change to your issues was undone", "Open the Issue queue to see the issues you have now."],
    es: ["Se deshizo un cambio de práctica en tus asuntos", "Abre la Cola de asuntos para ver los que tienes ahora."],
  }],
  ["deadline.case.days", {
    kind: "deadlines",
    en: ["Issue deadline approaching", "An issue deadline is {value} days away. Open Issues for the details."],
    es: ["Se acerca el plazo de un asunto", "El plazo de un asunto vence en {value} días. Abre Asuntos para ver los detalles."],
    bodyValuePattern: /^[2-7]$/u,
  }],
  ["deadline.case.tomorrow", {
    kind: "deadlines",
    en: ["Issue deadline tomorrow", "An issue deadline is tomorrow. Open Issues for the details."],
    es: ["Mañana vence el plazo de un asunto", "El plazo de un asunto vence mañana. Abre Asuntos para ver los detalles."],
  }],
  ["deadline.case.today", {
    kind: "deadlines",
    en: ["Issue deadline today", "An issue deadline is due today. Open Issues for the details."],
    es: ["Hoy vence el plazo de un asunto", "El plazo de un asunto vence hoy. Abre Asuntos para ver los detalles."],
  }],
  ["deadline.staff.days", {
    kind: "deadlines",
    en: ["Assigned issue deadline approaching", "A deadline on an issue assigned to you is {value} days away. Open Issue work for the details."],
    es: ["Se acerca un plazo de un asunto asignado", "Un plazo de un asunto asignado a ti vence en {value} días. Abre Seguimiento de asuntos para ver los detalles."],
    bodyValuePattern: /^(?:[2-9]|[12][0-9]|30)$/u,
  }],
  ["deadline.staff.tomorrow", {
    kind: "deadlines",
    en: ["Assigned issue deadline tomorrow", "A deadline on an issue assigned to you is tomorrow. Open Issue work for the details."],
    es: ["Mañana vence el plazo de un asunto asignado a ti", "Un plazo de un asunto asignado a ti vence mañana. Abre Seguimiento de asuntos para ver los detalles."],
  }],
  ["deadline.staff.today", {
    kind: "deadlines",
    en: ["Assigned issue deadline today", "A deadline on an issue assigned to you is due today. Open Issue work for the details."],
    es: ["Hoy vence el plazo de un asunto asignado a ti", "Un plazo de un asunto asignado a ti vence hoy. Abre Seguimiento de asuntos para ver los detalles."],
  }],
  ["casework.deadline.reminder", {
    kind: "deadlines",
    en: ["An issue deadline reminder is due", "Open Issue work to review the deadline on your issue list."],
    es: ["Tienes un recordatorio sobre el plazo de un asunto", "Abre Seguimiento de asuntos para revisar el plazo en tu lista de asuntos."],
  }],
  ["casework.retaliation.member_steward_notified", {
    kind: "cases",
    en: ["Your committee member has been notified", "A possible retaliation concern on your issue was sent to your committee member for review."],
    es: ["Se avisó a tu miembro del comité", "Se envió a tu miembro del comité una posible represalia en tu asunto para que la revise."],
  }],
  ["casework.retaliation.staff_flagged", {
    kind: "cases",
    en: ["A possible retaliation pattern was flagged", "Open Issue work to review the flagged issue and confirm or dismiss it."],
    es: ["Se señaló un posible patrón de represalia", "Abre Seguimiento de asuntos para revisar el asunto señalado y confirmarlo o descartarlo."],
  }],
  ["casework.ulp.member_urgent", { kind: "deadlines", ...FILING_DATE_NOTICE, legacy: FILING_DATE_URGENT_BEFORE }],
  ["casework.ulp.member_warning", { kind: "deadlines", ...FILING_DATE_NOTICE, legacy: FILING_DATE_WARNING_BEFORE }],
  ["casework.ulp.staff_urgent", {
    kind: "deadlines",
    en: ["An unfair labor practice filing deadline is days away", "Open Issue work now to decide on a charge for the flagged issue."],
    es: ["Faltan pocos días para presentar un cargo por práctica laboral injusta", "Abre ahora Seguimiento de asuntos para decidir sobre un cargo en el asunto señalado."],
  }],
  ["casework.ulp.staff_warning", {
    kind: "deadlines",
    en: ["An unfair labor practice filing window is closing", "Open Issue work to review the flagged issue before the filing deadline."],
    es: ["Se está cerrando un plazo para presentar un cargo por práctica laboral injusta", "Abre Seguimiento de asuntos para revisar el asunto señalado antes de la fecha límite."],
  }],
  ["casework.escalation.critical", {
    kind: "deadlines",
    en: ["An issue deadline is close", "An issue deadline you coordinate is due soon. Open Issue work to review it."],
    es: ["El plazo de un asunto está cerca", "Un plazo de un asunto que coordinas vence pronto. Abre Seguimiento de asuntos para revisarlo."],
  }],
  ["casework.escalation.overdue", {
    kind: "deadlines",
    en: ["An issue deadline is overdue", "An issue deadline you coordinate has passed. Open Issue work to review it."],
    es: ["El plazo de un asunto está vencido", "Venció un plazo de un asunto que coordinas. Abre Seguimiento de asuntos para revisarlo."],
  }],
  ["casework.reminder.due", {
    kind: "cases",
    en: ["An issue work reminder is due", "Open Issue work to review your reminders."],
    es: ["Tienes un recordatorio pendiente sobre tus asuntos", "Abre Seguimiento de asuntos para revisar tus recordatorios."],
  }],
  ["poll.results", {
    kind: "votes",
    en: ["Poll results are ready", "A poll you voted in has closed. Open the app to see the results."],
    es: ["Ya están disponibles los resultados de la encuesta", "Una encuesta en la que participaste cerró. Abre la app para ver los resultados."],
    legacy: [["Los resultados de la votación están listos", "Una votación en la que participaste cerró. Abre la app para ver los resultados."]],
  }],
  ["peer.message", {
    kind: "messages",
    en: ["New private message", "Someone wrote to you in a private conversation. Open Messages to read it."],
    es: ["Nuevo mensaje privado", "Alguien te escribió en una conversación privada. Abre Mensajes para leerlo."],
  }],
  ["steward.message", {
    kind: "messages",
    en: ["New message from your committee member", "Open Messages to read it."],
    es: ["Nuevo mensaje de tu miembro del comité", "Abre Mensajes para leerlo."],
  }],
  ["member.message", {
    kind: "messages",
    en: ["New message from a worker", "Open Messages to read it."],
    es: ["Nuevo mensaje de un trabajador", "Abre Mensajes para leerlo."],
  }],
  ["steward.request.new", STEWARD_BACKUP_NOTICE],
  // A request created by an urgent alert. The words name no member and
  // no situation, and they open Member support, Emergency rights.
  ["steward.request.alert", {
    kind: "cases",
    en: ["A worker sent an urgent alert", "Open Worker support, then Emergency rights, to see it."],
    es: ["Un trabajador envió una alerta urgente", "Abre Apoyo para trabajadores y luego Derechos de emergencia para verla."],
  }],
  ["steward.request.acknowledged", {
    kind: "cases",
    en: ["A committee member is on it", "A committee member acknowledged your request for backup. Open Learn to see your request."],
    es: ["Un miembro del comité lo está atendiendo", "Un miembro del comité confirmó tu solicitud de apoyo. Abre Aprender para ver tu solicitud."],
  }],
  // A form no Steward can read, in words the phone apps share.
  ...formStewardNotices,
  ["cosign.invited", {
    kind: "forms",
    en: ["Co-sign invitation", "A worker invited you to co-sign a group workplace issue. Open Forms to review and accept or decline."],
    es: ["Invitación para cofirmar", "Un trabajador te invitó a cofirmar un asunto laboral de grupo. Abre Formularios para revisarlo y aceptar o rechazar."],
  }],
  ["cosign.accepted", {
    kind: "forms",
    en: ["Co-signer accepted", "A worker accepted your invitation to co-sign your group workplace issue."],
    es: ["Cofirma aceptada", "Un trabajador aceptó tu invitación para cofirmar tu asunto laboral de grupo."],
  }],
  ["cosign.reaffirm", {
    kind: "forms",
    en: ["Re-affirm your co-signature", "A group workplace issue you co-signed was edited. Please review and re-affirm your co-signature."],
    es: ["Reconfirma tu cofirma", "Se editó un asunto laboral de grupo que cofirmaste. Revísalo y reconfirma tu cofirma."],
  }],
  ["cosign.approved", {
    kind: "forms",
    en: ["Group workplace issue approved", "A group workplace issue you co-signed was approved by a committee member."],
    es: ["Asunto laboral de grupo aprobado", "Un miembro del comité aprobó un asunto laboral de grupo que cofirmaste."],
  }],
]);

// A new case when the notice or its reader has no chapter: nobody can say
// whether the reader's Case queue lists it now.
const NEW_CASE_CHAPTER_UNKNOWN = {
  en: ["There is a new issue", "The Issue queue lists it while the issue's campaign is open."],
  es: ["Hay un asunto nuevo", "La Cola de asuntos lo muestra cuando está abierta la campaña del asunto."],
};

// The initial co-sign writers used English before kind existed (backfilled as
// general). Later writers used forms, including Spanish before keys were stored.
const LEGACY_COSIGN_NOTICES = ["cosign.invited", "cosign.accepted", "cosign.withdrew", "cosign.reaffirm"]
  .map((key) => UNSCOPED_NOTICES.get(key));
const LEGACY_COSIGN_FORMS_BY_TITLE = new Map(
  LEGACY_COSIGN_NOTICES.flatMap((copy) => [[copy.en[0], copy], [copy.es[0], copy]]),
);
const LEGACY_COSIGN_GENERAL_BY_TITLE = new Map(
  LEGACY_COSIGN_NOTICES.map((copy) => [copy.en[0], { ...copy, kind: "general" }]),
);

function unkeyedNoticeCopy(item) {
  const { kind, title, workload_event: workloadEvent } = item;
  // The demo seed and the first task-message sender stored the
  // task-message template without its key; the name stays as stored.
  if (kind === "tasks" && storedNoticeValues(TASK_MESSAGE_NOTICE, item)) return TASK_MESSAGE_NOTICE;
  // The workload sender stores an event and receipt code instead of a key.
  if (kind === "workload" && workloadEvent === "receipt") return WORKLOAD_RECEIPT_NOTICE;
  return UNKEYED_NOTICE_BY_TITLE.get(title)
    ?? (kind === "general" ? LEGACY_COSIGN_GENERAL_BY_TITLE : LEGACY_COSIGN_FORMS_BY_TITLE).get(title);
}

function storedNoticeValues(copy, item) {
  if (!copy || copy.kind !== item.kind) return null;
  for (const [storedTitle, storedBody] of [copy.en, copy.es, ...(copy.legacy ?? [])]) {
    const titleValues = readNoticeValues(storedTitle, item.title);
    const bodyValues = readNoticeValues(storedBody, item.body);
    if (!titleValues || !bodyValues) continue;
    if (copy.bodyValuePattern && !copy.bodyValuePattern.test(bodyValues[0])) continue;
    return { titleValues, bodyValues };
  }
  return null;
}

function coalescedStewardAppointmentCopy(item) {
  if (item.kind !== "appointments" || !COALESCED_STEWARD_APPOINTMENT_NOTICES.has(item.copy_key)) return null;
  return [...COALESCED_STEWARD_APPOINTMENT_NOTICES.values()].find((copy) => storedNoticeValues(copy, item));
}

function meetingMaterialsPresentation(item, lang) {
  if (item.kind !== "events" || item.copy_key !== "institutional.minutes.pre_event" || typeof item.body !== "string") return null;
  const stored = Object.values(MEETING_MATERIALS_NOTICE).find((copy) => item.title === copy.title && item.body.endsWith(copy.ending));
  if (!stored) return null;

  const titles = item.body.slice(0, -stored.ending.length);
  const pair = splitNoticePair(titles, stored.separator);
  if (!pair) return null;
  const [record, event] = pair;

  const display = lang === "en" || lang === "es" ? MEETING_MATERIALS_NOTICE[lang] : stored;
  return { title: display.title, body: `${record}${display.separator}${event}${display.ending}` };
}

export function notificationPresentation(item, options) {
  const known = knownNoticePresentation(item, options);
  if (known) return known;
  const own = reworded(item);
  return (own === item ? null : knownNoticePresentation(own, options)) ?? { title: own.title, body: notificationBody(item) };
}

// The notice from its own template, or null when it matches none.
function knownNoticePresentation(item, { chapterId, lang, labelOverrides, messagesLabelKey = "nav.messages", canOpenDestination }) {
  const fixturePrefix = `fixtureNotifications.${item.fixture_copy_key}`;
  if (Object.hasOwn(fixtureNotificationsCatalogue.en, `${fixturePrefix}.title`)) {
    const t = organizationTranslator(lang, labelOverrides);
    return { title: t(`${fixturePrefix}.title`), body: t(`${fixturePrefix}.body`) };
  }

  const accountDeleted = item.kind === "general" && item.copy_key === ACCOUNT_DELETED_NOTICE_KEY ? accountDeletedNotice(item.title, item.body, lang) : null;
  if (accountDeleted) return accountDeleted;

  const formDecision = formDecisionNoticePresentation(item, lang);
  if (formDecision) return formDecision;

  const meeting = meetingMaterialsPresentation(item, lang);
  if (meeting) return meeting;

  const assignment = taskAssignmentPresentation(item, lang);
  if (assignment) return assignment;

  const workloadReminder = workloadReminderNoticePresentation(item, lang);
  if (workloadReminder) return workloadReminder;

  const ballot = ballotNoticePresentation(item, lang);
  if (ballot) return ballot;

  // A channel keeps its name, also one called Someone.
  const channelReminder = presentChannelReminderNotice(item, item.copy_key, lang === "es" ? "es" : "en");
  if (channelReminder) return channelReminder;

  const reminderKeys = item.kind === "appointments" ? APPOINTMENT_REMINDER_KEYS.get(item.copy_key) : null;
  if (reminderKeys) {
    const [titleKey, bodyKey] = reminderKeys;
    // The sender stored one language. Only translate a matched template pair.
    if (["en", "es"].some((storedLang) => item.title === translate(storedLang, titleKey) && item.body === translate(storedLang, bodyKey))) {
      return { title: translate(lang, titleKey), body: translate(lang, bodyKey) };
    }
  }

  const chapterCopy = chapterId && item.source_chapter_id === chapterId ? SELECTED_CHAPTER_NOTICES.get(item.copy_key) : null;
  const copy = UNSCOPED_NOTICES.get(item.copy_key)
    ?? coalescedStewardAppointmentCopy(item)
    ?? chapterCopy
    ?? (item.copy_key == null ? unkeyedNoticeCopy(item) : null);
  const setback = copy?.next && item.copy_key != null
    ? matchSetbackNotice(item, item.copy_key, lang === "es" ? "es" : "en")
    : null;
  const stored = setback ? { titleValues: [], bodyValues: setback.values } : storedNoticeValues(copy, item);
  const values = stored && roleNotices.has(item.copy_key) ? roleNoticeValues(copy, stored, lang) : stored;
  if (!values || (copy === WORKLOAD_RECEIPT_NOTICE && values.bodyValues[0] !== item.workload_receipt_code)) {
    return null;
  }

  const rules = termRules(lang, labelOverrides);
  const t = organizationTranslator(lang, labelOverrides);
  const format = (text, replacements) => {
    let index = 0;
    return rules.reduce((current, rule) => current.replace(rule.pattern, rule.replace), text)
      .replace(/\{value\}|\{destination\}/g, (placeholder) => placeholder === "{value}" ? shownName(replacements[index++], lang) : t(copy.destinationKey));
  };
  const [title, body] = setback ? [setback.title, setback.body] : copy[lang] ?? copy.en;
  let effectiveCopy = copy;
  // The Case queue is sure to list the case only while its chapter is open,
  // so in any other chapter the words say where it is. The link goes by the same rule.
  if (item.copy_key === "case.queue.new" || item.copy_key === "case.queue.new.other_chapter") {
    effectiveCopy = !chapterId || !item.source_chapter_id ? NEW_CASE_CHAPTER_UNKNOWN
      : UNSCOPED_NOTICES.get(item.source_chapter_id === chapterId ? "case.queue.new" : "case.queue.new.other_chapter") ?? copy;
  } else if (chapterId && item.source_chapter_id) {
    if (item.source_chapter_id !== chapterId && item.copy_key === "case.waiting.new") {
      effectiveCopy = UNSCOPED_NOTICES.get(`${item.copy_key}.other_chapter`) ?? copy;
    } else if (item.source_chapter_id === chapterId && item.copy_key === "case.waiting.new.other_chapter") {
      effectiveCopy = UNSCOPED_NOTICES.get(item.copy_key.replace(/\.other_chapter$/, "")) ?? copy;
    }
  }
  const [resolvedTitle, resolvedBody] = effectiveCopy === copy ? [title, body] : (effectiveCopy[lang] ?? effectiveCopy.en);
  const displayTitle = format(resolvedTitle, values.titleValues);
  if (copy === TASK_MESSAGE_NOTICE) return {
    title: displayTitle,
    body: canOpenDestination ? t("inbox.taskNoticeOpen", { destination: t(messagesLabelKey) }) : "",
  };
  if (!canOpenDestination && (copy === CHANNEL_STAFF_REMINDER || chapterCopy?.kind === "messages")) return { title: displayTitle, body: "" };
  const displayBody = format(effectiveCopy.displayBody?.[lang] ?? effectiveCopy.displayBody?.en ?? resolvedBody, values.bodyValues);
  // Match the destination name of the hat being worn. Only matched system
  // templates have this substitution, so authored notices stay intact.
  const bodyWithDestination = copy.kind === "messages"
    ? displayBody.replace(lang === "es" ? "Mensajes" : "Messages", () => t(messagesLabelKey))
    : displayBody;
  return { title: displayTitle, body: bodyWithDestination };
}
