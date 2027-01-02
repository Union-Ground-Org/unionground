import spanishCopy from './nativeUiSpanish.json';
import type { LANGUAGE_NAME_KEYS } from '../../../../src/lib/languages.js';
import { inBuildName } from './brand';
import { featureMatchesSearch, featureNameHolds, type HatFunction } from './hatFunctions';
import { RIGHTS_GUIDE_TITLE } from './featureCatalog';

// The code's own sentences carry the build's name (plugins/babel-brand-name.js),
// so the table they are looked up in has to carry the same one.
function spanishInBuildName(copy: typeof spanishCopy): typeof spanishCopy {
  return Object.fromEntries(Object.entries(copy).map(([english, spanish]) => (
    [inBuildName(english), inBuildName(spanish)]
  ))) as typeof spanishCopy;
}

// Member-facing native chrome uses the saved profile language on both platforms.
// Most keys are English source text. Use a semantic key when the same English
// word has different translations, such as a status and a button.
// Call this only for app-owned copy, never for names or member-authored content.
export const nativeUiSpanish = {
  'Copy': 'Copiar',
  'Account shut off': 'Cuenta desactivada',
  'Legal threat': 'Amenaza legal',
  'Filing deadlines': 'Plazos de presentación',
  'If Union Ground waived this deadline because its state or claim no longer applied, it reopens by itself when that applies again. Keep waived stops that.': 'Si Union Ground dispensó este plazo porque su estado o su reclamo dejó de aplicar, se reabre solo cuando vuelve a aplicar. Mantener dispensado lo evita.',
  'Keep waived': 'Mantener dispensado',
  'The deadline stays waived.': 'El plazo sigue dispensado.',
  'Report account shut off or legal threat': 'Reportar cuenta desactivada o amenaza legal',
  'Cancel report': 'Cancelar informe',
  'Open issue and retaliation report': 'Abrir asunto e informe de represalias',
  'Retry saving retaliation report': 'Reintentar guardar el informe de represalias',
  'Issue opened and retaliation report saved.': 'Se abrió el asunto y se guardó el informe de represalias.',
  'Issue {reference} opened and retaliation report saved.': 'Se abrió el asunto {reference} y se guardó el informe de represalias.',
  'Issue {reference} was opened, but the retaliation report could not be saved yet. Try again to save the report without opening a second issue.': 'Se abrió el asunto {reference}, pero todavía no se pudo guardar el informe de represalias. Inténtalo de nuevo para guardar el informe sin abrir un segundo asunto.',
  // The same, said aloud without the case number.
  'The issue was opened, but the retaliation report could not be saved yet. Try again to save the report without opening a second issue.': 'Se abrió el asunto, pero todavía no se pudo guardar el informe de represalias. Inténtalo de nuevo para guardar el informe sin abrir un segundo asunto.',
  'The issue could not be opened. Your entries are still here — try again.': 'No se pudo abrir el asunto. Tus datos siguen aquí; inténtalo de nuevo.',
  'Short title': 'Título corto',
  'Date it happened': 'Fecha en que pasó',
  'Date it happened (YYYY-MM-DD)': 'Fecha en que pasó (AAAA-MM-DD)',
  'Required for this type of issue. Reminders in the app count from this day.': 'Obligatoria para este tipo de asunto. Los recordatorios de la aplicación cuentan desde este día.',
  'Add the day it happened. Reminders in the app count from it.': 'Indica el día en que pasó. Los recordatorios de la aplicación cuentan desde ese día.',
  'Choose the day it happened: today or earlier.': 'Elige el día en que pasó: hoy o antes.',
  'Use {day}': 'Usar el {day}',
  'Choose a date within the last 10 years.': 'Elige una fecha de los últimos 10 años.',
  'Enter a valid date (YYYY-MM-DD).': 'Ingresa una fecha válida (AAAA-MM-DD).',
  'Up to 200 characters.': 'Hasta 200 caracteres.',
  'Title is required (1 to 200 characters).': 'El título es obligatorio (de 1 a 200 caracteres).',
  'Title must be 200 characters or fewer.': 'El título debe tener 200 caracteres o menos.',
  'Who shut off the account or sent the threat': 'Quién desactivó la cuenta o envió la amenaza',
  'App, company, or manager name. 2 to 200 characters.': 'Nombre de la aplicación, empresa o gerente. De 2 a 200 caracteres.',
  'What happened before this': 'Qué pasó antes de esto',
  'For example, comparing pay with coworkers or raising a concern. 8 to 4,000 characters.': 'Por ejemplo, comparar el salario con compañeros o plantear una inquietud. De 8 a 4.000 caracteres.',
  'What the notice or threat says': 'Qué dice el aviso o la amenaza',
  'Describe the shut-off message, email, or legal letter you received. 8 to 4,000 characters.': 'Describe el mensaje de desactivación, el correo o la carta legal que recibiste. De 8 a 4.000 caracteres.',
  'Support you need right now (optional)': 'Qué apoyo necesitas ahora (opcional)',
  'Optional. If entered, 3 to 2,000 characters.': 'Opcional. Si lo llenas, de 3 a 2.000 caracteres.',
  '{field} is required.': 'El campo {field} es obligatorio.',
  '{field} needs at least {min} characters.': 'El campo {field} necesita al menos {min} caracteres.',
  '{field} must be {max} characters or fewer.': 'El campo {field} debe tener {max} caracteres o menos.',
  '{field} contains unsupported control characters.': 'El campo {field} contiene caracteres de control no admitidos.',
  'Check the highlighted fields above before submitting.': 'Revisa los campos marcados arriba antes de enviar.',
  'Copy the words in section {number}': 'Copiar las palabras de la sección {number}',
  'Copy requested. Paste to check the words.': 'Se solicitó copiar. Pega el texto para comprobarlo.',
  'Return to this guide to copy the words.': 'Vuelve a esta guía para copiar las palabras.',
  "Copy isn't available on this build.": 'Copiar no está disponible en esta versión.',
  // Native provenance labels: exact web wording, without its catalogue namespace.
  "Source:": "Fuente:",
  "retrieved {date}": "consultada el {date}",
  "{publisher}, opens in a new tab": "{publisher}, se abre en una pestaña nueva",
  "{publisher}, opens in your browser": "{publisher}, se abre en el navegador",
  "Inputs ({count})": "Datos de origen ({count})",
  "Hide inputs": "Ocultar datos de origen",
  "Record {reference}": "Registro {reference}",
  "Source record missing. This item cannot be traced to its source.": "Falta el registro de la fuente. No se puede rastrear este elemento hasta su origen.",
  "The source could not be opened.": "No se pudo abrir la fuente.",
  ...spanishInBuildName(spanishCopy),
  'Action type': 'Tipo de acción',
  'Edit action': 'Editar acción',
  'Save action': 'Guardar acción',
  'Clear start': 'Quitar inicio',
  'Clear end': 'Quitar fin',
  'The end cannot be before the start.': 'El fin no puede ser anterior al inicio.',
  'Use up to 180 characters for the title.': 'Usa hasta 180 caracteres para el título.',
  'Use up to 2000 characters for the summary.': 'Usa hasta 2000 caracteres para el resumen.',
  'Reload notification status to send a test.': 'Vuelve a cargar el estado de las notificaciones para enviar una prueba.',
  'Sign in to send a test notification.': 'Inicia sesión para enviar una notificación de prueba.',
  'Turn on notifications to send a test.': 'Activa las notificaciones para enviar una prueba.',
  'Wait for the account change to finish.': 'Espera a que termine el cambio en tu cuenta.',
  'Wait for the test notification to finish.': 'Espera a que se envíe la notificación de prueba.',
  'Wait for notification settings to update.': 'Espera a que se actualice la configuración de notificaciones.',
  'Saving your language choice…': 'Guardando tu idioma…',
  'Saving your profile…': 'Guardando tu perfil…',
  'Saving your phone number…': 'Guardando tu número de teléfono…',
  'Saving your SMS settings…': 'Guardando tu configuración de SMS…',
  'Refreshing SMS settings…': 'Actualizando la configuración de SMS…',
  'Saving your feedback setting…': 'Guardando tu opción de respuesta háptica…',
  'Saving your PIN…': 'Guardando tu PIN…',
  'Removing your PIN…': 'Eliminando tu PIN…',
  'Ending PIN sessions…': 'Cerrando las sesiones con PIN…',
  'Refreshing PIN settings…': 'Actualizando la configuración del PIN…',
  'Updating widget sharing…': 'Actualizando el uso compartido de widgets…',
  'Refreshing widget counts…': 'Actualizando los recuentos de los widgets…',
  'Saving your product updates preference…': 'Guardando tu preferencia de novedades del producto…',
  'Wait for the other update to be marked read.': 'Espera a que se marque como leída la otra novedad.',
  'Refreshing practice history…': 'Actualizando el historial de práctica…',
  'Undoing a practice action…': 'Deshaciendo una acción de práctica…',
  'Starting the learning period…': 'Iniciando el período de aprendizaje…',
  'Ending the learning period…': 'Finalizando el período de aprendizaje…',
  'Refreshing the learning period…': 'Actualizando el período de aprendizaje…',
  'Refresh to check whether the learning period ended.': 'Actualiza para comprobar si terminó el período de aprendizaje.',
  'Enter a valid mobile number with its country code.': 'Escribe un número de celular válido con el código de país.',
  'Select System or Subtle to test feedback.': 'Elige Sistema o Suave para probar la respuesta.',
  'Choose a feedback setting to try again.': 'Elige una opción de respuesta para volver a intentarlo.',
  'Dismiss the confirmation to change your password again.': 'Cierra la confirmación para volver a cambiar tu contraseña.',
  'Refresh to check whether the learning period started.': 'Actualiza para comprobar si comenzó el período de aprendizaje.',
  'Sign out to check your account. Do not submit again.': 'Cierra la sesión para revisar tu cuenta. No vuelvas a enviar la solicitud.',
  'Enter your password to continue.': 'Escribe tu contraseña para continuar.',
  'Sign in again with your email to continue.': 'Vuelve a iniciar sesión con tu correo electrónico para continuar.',
  'This task changed elsewhere. Read it again before retrying.': 'Esta tarea cambió en otro lugar. Vuelve a leerla antes de reintentar.',
  // #13789: participation dates, complete exports and their refusals.
  'Opens {date}': 'Abre {date}',
  'Participation closed': 'Participación cerrada',
  'This action isn’t accepting participation right now.': 'Esta acción no acepta participaciones en este momento.',
  'Your current access does not allow sharing participants. No participant list was shared.': 'Tu acceso actual no permite compartir participantes. No se compartió ninguna lista de participantes.',
  'A participant list exceeds {limit} people. No participant list was shared.': 'Una lista supera las {limit} personas. No se compartió ninguna lista de participantes.',
  'No participant list was shared. Try again.': 'No se compartió ninguna lista de participantes. Inténtalo de nuevo.',
  'Includes signatures, attendees and volunteers, up to {limit} people in each list.': 'Incluye firmantes, asistentes y voluntarios, hasta {limit} personas en cada lista.',
  'Share all participants': 'Compartir todos los participantes',
  '{title} participant list': 'Lista de participantes: {title}',
  'Nobody has joined this action yet.': 'Todavía nadie se ha unido a esta acción.',
  'The change was saved, but the view could not refresh. Pull down to try again.': 'El cambio se guardó, pero no se pudo actualizar la vista. Desliza hacia abajo para intentarlo de nuevo.',
  // #13913 / ledger 1724: desk suppression matches the website's Oculto;
  // general Hidden keeps its own meaning, without importing the web catalogue.
  'staffDesk.hidden': 'Oculto',
  [RIGHTS_GUIDE_TITLE.en]: RIGHTS_GUIDE_TITLE.es,
  'Confirm it’s you to pick up where you left off.': 'Confirma que eres tú para continuar donde te quedaste.',
  'Archive note': 'Archivar nota',
  // #13584: a message action that fails says why and that nothing changed.
  'Not saved: Union Ground did not confirm it, so the message is unchanged. Try again.': 'No se guardó: Union Ground no lo confirmó, así que el mensaje no cambió. Inténtalo de nuevo.',
  'Actions unavailable: Union Ground could not read this message just now. Try again.': 'Acciones no disponibles: Union Ground no pudo leer este mensaje ahora. Inténtalo de nuevo.',
  // #13175: the Pareto chart's words (paretoChartCopy.ts).
  'Pareto chart': 'Gráfico de Pareto',
  'Show as a table': 'Ver como tabla',
  'Show as a chart': 'Ver como gráfico',
  Count: 'Cantidad',
  'Share of total': 'Porcentaje del total',
  'Running share': 'Porcentaje acumulado',
  '{share} so far': '{share} acumulado',
  'Nothing to count yet.': 'Todavía no hay nada que contar.',
  'Hidden: fewer than {floor}, to protect a small group.': 'Oculto: menos de {floor}, para proteger a un grupo pequeño.',
  'Every category has fewer than {floor}, so each is hidden to protect a small group.': 'Cada categoría tiene menos de {floor}, así que todas están ocultas para proteger a grupos pequeños.',
  'This chart is hidden: a group has fewer than {floor}, and showing the others would let its number be worked out from the totals.': 'Este gráfico está oculto: un grupo tiene menos de {floor}, y mostrar los demás permitiría calcular su número a partir de los totales.',
  '1 category': '1 categoría',
  '{count} categories': '{count} categorías',
  '{names} makes up {share} of {whole}.': '{names} representa el {share} de {whole}.',
  '{names} make up {share} of {whole}.': '{names} representan el {share} de {whole}.',
  'Issues by topic': 'Asuntos por tema',
  issues: 'los asuntos',
  'the issues shown': 'los asuntos que se muestran',
  'Answers, most chosen first': 'Respuestas, de la más elegida a la menos',
  answers: 'las respuestas',
  'the answers shown': 'las respuestas que se muestran',
  // #13433: reports by type on the chapter desk, and the card's own load state.
  'Reports by type': 'Reportes por tipo',
  reports: 'los reportes',
  'the reports shown': 'los reportes que se muestran',
  'Loading the chart': 'Cargando el gráfico',
  'This chart could not be loaded.': 'No se pudo cargar este gráfico.',
  // #12797: Org structure's short loading line.
  'Loading the structure': 'Cargando la estructura',
  'Archive this note? You can restore it from Archived quick notes.': '¿Archivar esta nota? Puedes restaurarla en Notas rápidas archivadas.',
  'Archived quick notes': 'Notas rápidas archivadas',
  // #12805: Pulse's figures load as skeleton cards under this line.
  'Your charts appear here once the figures arrive.': 'Tus gráficos aparecerán aquí cuando lleguen las cifras.',
  'Close note archive': 'Cerrar el archivo de notas',
  // #12824: the Events desk's meeting card names what is scheduled.
  'Meetings you schedule here show in Meetings, where workers of your campaign can RSVP.': 'Las reuniones que programes aquí aparecen en Reuniones, donde los trabajadores de tu campaña pueden confirmar su asistencia.',
  'No archived notes.': 'No hay notas archivadas.',
  // #12829: the workload log's two lists each carry a heading.
  'Monthly totals': 'Totales mensuales',
  'Daily logs, newest first': 'Registros diarios, del más reciente al más antiguo',
  'Restore note': 'Restaurar nota',
  // #12797: My chapter's loading line names what it reads.
  'Getting the campaign’s documents, records and briefings.': 'Obteniendo los documentos, registros y comunicados de la campaña.',
  'Note archived.': 'Nota archivada.',
  // #12837: Search's "Showing 3 of N" opens the rest a page at a time.
  'Show {count} more': 'Mostrar {count} más',
  'Note restored.': 'Nota restaurada.',
  // #12837 (android-steward-182): the caseload row describes what is in it, not an empty-state caveat.
  'The issues assigned to you, active and resolved.': 'Los asuntos que tienes asignados, activos y resueltos.',
  'The note could not be archived. Try again.': 'No se pudo archivar la nota. Inténtalo de nuevo.',
  'The note could not be restored. Try again.': 'No se pudo restaurar la nota. Inténtalo de nuevo.',
  'Holds up to {count} active notes, including voice notes.': 'Admite hasta {count} notas activas, incluidas las de voz.',
  // #12813: a chapter record's minutes fold behind one tap.
  'Read the whole record': 'Leer todo el registro',
  'Show less of the record': 'Ver menos del registro',
  'Archive an active note before adding or restoring another.': 'Archiva una nota activa antes de añadir o restaurar otra.',
  Unlock: 'Desbloquear',
  // #13244: the Sankey chart's words (sankeyChartCopy.ts).
  'Where the issues under each topic stand': 'En qué estado están los asuntos de cada tema',
  'Sankey chart': 'Diagrama de Sankey',
  'Chart type': 'Tipo de gráfico',
  Sankey: 'Diagrama de Sankey',
  'Nothing to show yet.': 'Todavía no hay nada que mostrar.',
  'Hidden: this flow has fewer than {floor}, to protect a small group.': 'Oculto: este flujo tiene menos de {floor}, para proteger a un grupo pequeño.',
  'Every flow has fewer than {floor}, so each is hidden to protect a small group.': 'Cada flujo tiene menos de {floor}, así que todos están ocultos para proteger a grupos pequeños.',
  '{from} to {to}': 'De {from} a {to}',
  '1 flow': '1 flujo',
  '{count} flows': '{count} flujos',
  '1 group': '1 grupo',
  '{count} groups': '{count} grupos',
  '{flows} from {from} to {to}.': '{flows} de {from} a {to}.',
  'Largest: {from} to {to}, {value}.': 'El mayor: de {from} a {to}, {value}.',
  // #12813: a long event agenda folds behind one tap.
  'Show the whole agenda': 'Ver toda la agenda',
  'Show less of the agenda': 'Ver menos de la agenda',
  // #13116: Delete for good, in a form's archived files.
  'Delete for good': 'Eliminar definitivamente',
  'Delete {title} for good': 'Eliminar {title} definitivamente',
  'Delete {title} for good?': '¿Eliminar {title} definitivamente?',
  'It cannot be restored afterwards.': 'No se podrá restaurar después.',
  'File deleted for good.': 'Archivo eliminado definitivamente.',
  'Could not delete the file. It is still archived. Try again.': 'No se pudo eliminar el archivo. Sigue archivado. Inténtalo de nuevo.',
  // Ledger 1475: a deletion recorded but not finished.
  'Deleting the file started but did not finish, so it can no longer be restored. Press Delete for good again to finish it.': 'La eliminación del archivo empezó pero no terminó, así que ya no se puede restaurar. Pulsa Eliminar definitivamente otra vez para terminarla.',
  'A deletion was started for this file, so it cannot be restored. Press Delete for good to finish it.': 'Se empezó a eliminar este archivo, así que no se puede restaurar. Pulsa Eliminar definitivamente para terminar.',
  'Attachment limit reached (max 60 including archived files). Open Archived files below and delete one for good to add another.': 'Se alcanzó el límite de archivos adjuntos (máximo 60, incluidos los archivados). Abre Archivos archivados más abajo y elimina uno definitivamente para añadir otro.',
  // #13874, phone area 12 (Cases, Forms and Messages): what a blocked System B button needs, under it.
  'Saved. Refresh the issue to change this again.': 'Guardado. Actualiza el asunto para volver a cambiarlo.',
  'Save the extension request again or discard it first.': 'Primero guarda de nuevo la solicitud de prórroga o descártala.',
  'Save this deadline again or discard it first.': 'Primero guarda de nuevo este plazo o descártalo.',
  'Save the form before changing its files.': 'Guarda el formulario antes de cambiar sus archivos.',
  'Enter an email address to send the invite.': 'Escribe una dirección de correo electrónico para enviar la invitación.',
  'Fix the file name above to upload it.': 'Corrige el nombre del archivo de arriba para subirlo.',
  'Refresh attachments before opening a file.': 'Actualiza los archivos adjuntos antes de abrir un archivo.',
  'Type a keyword to add it.': 'Escribe una palabra clave para agregarla.',
  'Nothing to clear yet: draw your signature first.': 'Aún no hay nada que borrar: primero dibuja tu firma.',
  'A committee member was alerted. Press Mark alert resolved once it is handled.': 'Se avisó al comité. Pulsa Marcar la alerta como resuelta cuando esté atendida.',
  'Type a step title to add it.': 'Escribe un título para añadir el paso.',
  'Choose a worker above to start their plan.': 'Elige arriba un trabajador para iniciar su plan.',
  'Turn on at least one onboarding step first.': 'Primero activa al menos un paso de incorporación.',
  'Skip with a reason or cancel the skip first.': 'Primero omite con un motivo o cancela la omisión.',
  'These are the first units.': 'Estas son las primeras unidades.',
  'There are no more units.': 'No hay más unidades.',
  // #13874, phone area 13 (Voting, Events, Appointments and Collective actions): what a blocked System B button needs, under it.
  'Wait for your hours to refresh.': 'Espera a que se actualice tu horario.',
  'Type the check-in code first.': 'Primero escribe el código de asistencia.',
  'Wait for your other vote to finish.': 'Espera a que termine tu otro voto.',
  'This vote is closed.': 'Esta votación está cerrada.',
  'You already voted in this vote.': 'Ya votaste en esta votación.',
  'Choose an option to cast your vote.': 'Elige una opción para emitir tu voto.',
  // #13874, phone area 14 (the staff desks and Compass): what a blocked System B button needs, under it.
  'Saved. Refresh to change this request again.': 'Guardado. Actualiza para volver a cambiar esta solicitud.',
  'Refresh to review this form again.': 'Actualiza para volver a revisar este formulario.',
  'Write a note to return the form.': 'Escribe una nota para devolver el formulario.',
  'Choose who receives this notice first.': 'Primero elige quién recibe este aviso.',
  'Campaign leadership has not let unit committee members customize this.': 'La directiva de la campaña no permite que quienes son miembros del comité de unidad personalicen esto.',
  'This unit uses the campaign settings here. Turn that off to change it.': 'Esta unidad usa aquí la configuración de la campaña. Desactívala para cambiarlo.',
  'This is already first.': 'Ya está en primer lugar.',
  'Meetings could not confirm you can schedule here. Press Try again in Meetings to check again.': 'Reuniones no pudo confirmar que puedes programar aquí. Pulsa Reintentar en Reuniones para volver a comprobarlo.',
  'Meetings must load before you schedule. If they could not load, press Try again in Meetings.': 'Reuniones debe cargarse antes de programar. Si no se pudo cargar, pulsa Reintentar en Reuniones.',
  // #13762: the phone's + and the choices it fans out.
  'Log a call': 'Registrar una llamada',
  'Usual here': 'Lo habitual aquí',
  'Shows what you can add': 'Muestra lo que puedes agregar',
  'Things you can add': 'Lo que puedes agregar',
  // #14474: Chapter notices read refusals and controlled invitation revoke confirmation.
  'Sign in again to view posted notices.': 'Vuelve a iniciar sesión para ver los avisos publicados.',
  'Your account doesn’t have access to posted notices.': 'Tu cuenta no tiene acceso a los avisos publicados.',
  'Revoke invitation': 'Revocar invitación',
  'Confirm revoking the invitation to {name}': 'Confirmar la revocación de la invitación para {name}',
} satisfies Record<string, string>;

// A shipped language code, from the one list (#9520).
export type NativeLanguage = keyof typeof LANGUAGE_NAME_KEYS;
export type NativeUiKey = keyof typeof nativeUiSpanish;
export type NativeUiText = (key: NativeUiKey, values?: Record<string, string | number>) => string;
const nativeUiEnglish: Partial<Record<NativeUiKey, string>> = {
  'activity.member.message.switch_role.body': 'Switch to the committee role to read it.',
  'staffDesk.hidden': 'Hidden',
  'Ledger · {count}': 'Points history · {count}',
  'event.status.cancelled': 'Cancelled',
  'invitation.status.accepted': 'Accepted',
  'campaign.status.open': 'Open',
  'campaign.status.closed': 'Closed',
  'task.priority.normal': 'Normal',
  'task.status.overdue': 'Overdue',
  // #14123: a named item's card says Closed; Spanish agrees with the task (Cerrada).
  'Closed item state': 'Closed',
  'Closed form state': 'Closed',
  // The two lists of posted notices: Spanish agrees with the notices (Activos, Archivados).
  'Active notices choice': 'Active',
  'Archived notices choice': 'Archived',
  // #14123: a yes-or-no form answer read back as No (not the Cancel word).
  'No answer choice': 'No',
  'orgIntel.topicState.introduced': 'Introduced',
  'orgIntel.topicState.developing': 'Developing',
  'orgIntel.topicState.ready': 'Ready',
  // #14696: a decision guide's kinds of step, nouns (the verb Start is 'Empezar').
  'decisionGuide.kind.action': 'Action',
  'decisionGuide.kind.decision': 'Decision',
  'decisionGuide.kind.start': 'Start',
  'decisionGuide.kind.finish': 'Finish',
};

// Older native menu entries and help links use these English copy keys.
// Resolve them to the same destination title as the route and its header.
function rightsGuideCopy(language: NativeLanguage, label: string): string | undefined {
  const title = RIGHTS_GUIDE_TITLE[language];
  switch (label) {
    case 'Organizing rights':
      return title;
    case 'Open Organizing rights':
      return language === 'es' ? `Abrir «${title}»` : `Open ${title}`;
    case 'Open Organizing rights and start with the lesson “Surprise disciplinary meeting”.':
      return language === 'es'
        ? `Abre «${title}» y empieza por la lección «Reunión disciplinaria sorpresa».`
        : `Open ${title} and start with the lesson “Surprise disciplinary meeting”.`;
    default:
      return undefined;
  }
}

export function nativeUiText(language: NativeLanguage): NativeUiText {
  return (key, values = {}) => {
    const english = nativeUiEnglish[key];
    const template = rightsGuideCopy(language, key) ?? (language === 'es' ? nativeUiSpanish[key] : typeof english === 'string' ? english : key);
    return template.replace(/\{(\w+)\}/g, (match: string, name: string) => {
      const value = values[name];
      return value === undefined ? match : String(value);
    });
  };
}

// Ledger 1034: Activity's notice keys are for Activity's own matcher only. A
// stored label equal to one of them (an authored Pulse option, say) stays
// literal in the generic lookup.
const ACTIVITY_ONLY_KEY = /^activity\./;

/** For app-owned catalogues whose labels arrive as strings. Never pass user text. */
export function nativeCatalogLabel(language: NativeLanguage, label: string): string {
  return rightsGuideCopy(language, label) ?? (language === 'es' && Object.hasOwn(nativeUiSpanish, label) && !ACTIVITY_ONLY_KEY.test(label)
    ? nativeUiSpanish[label as NativeUiKey]
    : label);
}

/**
 * What may be said aloud for a refusal that is drawn: the sentence, when it is
 * one of the app's own, and otherwise the plain sentence given for it. A server
 * may put an address or a name into its own words.
 */
export function sayableRefusal(language: NativeLanguage, drawn: string, plain: NativeUiKey): string {
  return nativeUiText(language)(Object.hasOwn(nativeUiSpanish, drawn) ? drawn as NativeUiKey : plain);
}

function inlineChapterLabel(label: string): string {
  const firstWord = label.replace(/ .*/, '');
  return firstWord.length > 1 && firstWord === firstWord.toUpperCase()
    ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/** Apply the organization's shared chapter terms to app-owned copy. */
export function nativeChapterText(text: string, label: string | undefined, language: NativeLanguage, pluralLabel?: string): string {
  if (language === 'es') {
    if (!label) return text;
    // The shared term does not specify a grammatical gender.
    const inline = inlineChapterLabel(label);
    // A role title (líder de campaña) keeps its one name.
    return text.replace(/(?<![\p{L}])(?<!líder(?:es)? )(?<!líder(?:es)? de la )(?:de la campaña|campaña)(?![\p{L}])/gu, (word) => word === 'de la campaña' ? `de «${inline}»` : inline);
  }
  if (!label && !pluralLabel) return text;
  // The role titles Campaign lead and Campaign chair keep their one name.
  return text.replace(/\bcampaigns?\b(?! (?:chair|lead)s?\b)/gi, (word) => {
    const replacement = word.toLowerCase() === 'campaigns' ? pluralLabel : label;
    if (!replacement) return word;
    return word === 'Campaign' || word === 'Campaigns'
      ? replacement.charAt(0).toUpperCase() + replacement.slice(1)
      : inlineChapterLabel(replacement);
  });
}

/** Fallback for records that carry a machine key and no display label. */
export function readableRecordKey(value: string): string {
  const words = value.replace(/[_.-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Every English key that shares one Spanish label, in the table's key order.
// Built once on the first search: scanning all 5,849 entries for each drawer
// item cost 27-67 ms per keystroke (record PERF-UNIONGROUND-PHONE-ALL-FEATURES-
// SEARCH-SCANS-SPANISH-TABLE-PER-ITEM-20261219). The table is never changed.
let englishBySpanish: ReadonlyMap<string, readonly string[]> | null = null;
export function englishLabelsSharingSpanish(spanish: string): readonly string[] {
  if (!englishBySpanish) {
    const index = new Map<string, string[]>();
    for (const [english, label] of Object.entries(nativeUiSpanish)) {
      const sharing = index.get(label);
      if (sharing) sharing.push(english);
      else index.set(label, [english]);
    }
    englishBySpanish = index;
  }
  return englishBySpanish.get(spanish) ?? [];
}

// Search both catalogues irrespective of the current display language. Stable
// keys, authorized rows and Main's alternate search terms are retained.
export function nativeFeatureMatches(item: HatFunction, query: string): boolean {
  const rightsGuide = item.key === 'rights';
  // Several English labels can share one Spanish label ("Equipo" is Team and
  // Equipment). Every one of them is tried, so the result never depends on
  // the catalogue's key order (tooling ledger 901 keeps it sorted).
  const sharing = englishLabelsSharingSpanish(item.label);
  const englishLabels = rightsGuide ? [RIGHTS_GUIDE_TITLE.en] : sharing.length > 0 ? sharing : [item.label];
  return englishLabels.some((english) => featureMatchesSearch({ ...item, label: english }, query)
    || featureNameHolds(nativeCatalogLabel('es', english), query))
    || (rightsGuide && featureNameHolds(nativeUiSpanish['Organizing rights'], query));
}
