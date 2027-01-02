// Dated case notes, steward notes and the steward deadline list, split out of
// the src/lib/i18n.js barrel like ./caseworkDeadlines.js. This file is the ONLY
// declaration of every `caseNotes.` key; the barrels spread it back.
// Who reads a case, its notes and its documents. Rows,
// notes (member_case_updates) and documents (member_case_files and their
// Storage objects) all follow private.chapter_case_readable: the member, the
// assigned steward, coordinators staff_can_see_user admits, and, on an
// unrestricted case while the chapter's steward grievance switch is on, the
// stewards private.chapter_grievance_steward_scope admits. The Advisor, Admin
// and President roles and a case access grant only keep a covering
// coordinator in a restricted case (private.member_case_row_visible); they add
// no reader there. Compass case context (casework_staff_can_access) also gives
// those officers and the case's coordinator the three latest notes when the
// organization's narrative switch is on, so note notices say so.
// tests/case-privacy-copy.test.jsx ties these sentences to that SQL.
const stewardReaders = "Unless campaign leadership turns off committee member access to issues, so can committee members who cover the worker: Committee members who cover the whole campaign, committee members of the worker's unit or campaign committee, and committee members in other campaigns of the organization whose campaign lets them see issues across the organization.";
const restriction = "Staff can see issue details without seeing whether the assigned committee member has hidden the worker's identity. If so, other committee members cannot open the issue just because they cover the worker. If a campaign lead restricts the issue, those committee members lose access. A Campaign lead who covers the worker keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue.";
const memberStewardReaders = "Unless campaign leadership turns off committee member access to issues, so can committee members who cover you: Committee members who cover your whole campaign, committee members of your unit or campaign committee, and committee members in other campaigns of your organization whose campaign lets them see issues across the organization.";
const memberRestriction = "Staff can see issue details without seeing whether the assigned committee member has hidden your identity. If so, other committee members cannot open the issue just because they cover you. If a campaign lead restricts the issue, those committee members lose access. A Campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue.";
const stewardReadersEs = "Salvo que la dirección de la campaña desactive el acceso de miembros del comité a los asuntos, también pueden hacerlo quienes cubren al trabajador como miembros del comité: quienes cubren toda la campaña, quienes lo son de la unidad o el comité de campaña del trabajador y quienes lo son en otras campañas de la organización que les permiten ver los asuntos de toda la organización.";
const restrictionEs = "El personal puede ver los datos del asunto sin saber si quien tiene el asunto asignado como miembro del comité ocultó la identidad del trabajador. En ese caso, nadie más con el rol de miembro del comité puede abrir el asunto solo por tener al trabajador a su cargo. Si cualquier líder de campaña restringe el asunto, quienes cubren al trabajador como miembros del comité pierden el acceso. Cada líder de campaña que cubre al trabajador solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.";
const memberStewardReadersEs = "Salvo que la dirección de la campaña desactive el acceso de miembros del comité a los asuntos, también pueden hacerlo quienes te cubren como miembros del comité: quienes cubren toda tu campaña, quienes lo son de tu unidad o comité de campaña y quienes lo son en otras campañas de tu organización que les permiten ver los asuntos de toda la organización.";
const memberRestrictionEs = "El personal puede ver los datos del asunto sin saber si quien tiene tu asunto asignado como miembro del comité ocultó tu identidad. En ese caso, nadie más con el rol de miembro del comité puede abrir el asunto solo por tenerte a su cargo. Si cualquier líder de campaña restringe el asunto, quienes te cubren como miembros del comité pierden el acceso. Cada líder de campaña que te cubre solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.";
const compassNotes = "If the organization lets the Guide read issue notes, people with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can also see the issue's three latest notes (the Advisor role only while it is not restricted).";
const compassNotesEs = "Si la organización permite que la Guía lea las notas de los asuntos, las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización y quien sea líder de campaña del asunto también pueden ver las tres notas más recientes del asunto (con el rol de Asesor/a, solo mientras no esté restringido).";

export const caseNotesCatalogue = {
  en: {
    "caseNotes.dateLabel": "Date it happened",
    "caseNotes.dateHelp": "The day of the call or meeting this note is about. Today unless you change it.",
    "caseNotes.dated": "About {date}",
    "caseNotes.stewardTitle": "Add an issue note",
    "caseNotes.stewardBody": "Note",
    "caseNotes.stewardSave": "Save note",
    "caseNotes.stewardSaving": "Saving…",
    "caseNotes.stewardSaved": "Issue note saved.",
    "caseNotes.stewardFailed": "The note could not be saved. Try again.",
    "caseNotes.stewardSendAgain": "We could not confirm that this note was saved. Your text is still here. You can save it again: the same note is stored only once.",
    "caseNotes.storedNoCopy": "This note is confirmed now. Sending it again did not add another copy. To add the same words as a new note, enter them again.",
    "caseNotes.storedMaybeTwice": "This note is saved. We still could not confirm your earlier try, so the note may be on the issue twice. Check the issue history.",
    "caseNotes.stewardUnconfirmed": "We could not confirm that this note was saved. Look for it in the issue history before you save it again, because a second save can store it twice.",
    "caseNotes.stewardUnavailable": "Committee member notes are not available here yet.",
    "caseNotes.deadlinesTitle": "Deadlines on my issues",
    "caseNotes.deadlinesNote": "Every open deadline on the issues you hold, soonest first: step deadlines and each issue's own deadline.",
    "caseNotes.deadlinesEmpty": "No open deadlines on your issues.",
    "caseNotes.deadlinesTruncated": "Showing the {count} soonest. Your issues have more open deadlines; open each issue to see the rest.",
    "caseNotes.deadlinesFailed": "Your deadlines could not be loaded.",
    "caseNotes.deadlinesUnavailable": "The deadline list is not available here yet.",
    "caseNotes.retry": "Try again",
    "caseNotes.due": "Due {date}",
    "caseNotes.overdue": "Overdue: was due {date}",
    "caseNotes.afterStep": "This issue deadline is after the current step's due date. Check the step deadline first.",
    "caseNotes.kind.case": "Issue deadline",
    "caseNotes.kind.procedure": "Step deadline",
    "caseNotes.kind.other": "Deadline",
    "caseNotes.procedureMigration": "The issue moved to a step in the updated procedure.",
    // Who
    // reads a case note and a case document. A staff note is stored on the
    // member's own case updates, and documents open to the case's chapter
    // stewards unless a coordinator restricts the case.
    "caseNotes.staffNoteLabel": "Issue note",
    "caseNotes.noteReaders": "The worker, the committee member assigned to the issue, the campaign leads and committee members who cover the worker and, if the organization lets the Guide read issue notes, the issue's campaign lead and people with the Advisor, Admin or campaign chair role can read this note.",
    "caseNotes.notePrivate": "Keep anything only you should see in My private reminders.",
    "caseNotes.noteReadersDetails": "See exactly who can read notes",
    "caseNotes.noteAudience": "The worker, the committee member assigned to the issue and campaign leads who cover the worker can read this note. " + stewardReaders + " " + restriction + " " + compassNotes + " Keep anything only you should see in My private reminders.",
    "caseNotes.bulkNoteReaders": "Each issue gets its own copy of the note, and who can read it depends on that issue. On each issue, the worker, the committee member assigned to the issue, the campaign leads and committee members who cover the worker and, if the organization lets the Guide read issue notes, the issue's campaign lead and people with the Advisor, Admin or campaign chair role can read it.",
    "caseNotes.bulkNoteAudience": "Each issue gets its own copy of the note, and who can read it depends on that issue. On each issue, the worker, the committee member assigned to the issue and campaign leads who cover the worker can read it. " + stewardReaders + " " + restriction + " " + compassNotes + " Keep anything only you should see in My private reminders.",
    "caseNotes.memberNotePlaceholder": "Add an issue note…",
    "caseNotes.memberDocumentsHelp": "You, the committee member assigned to your issue and campaign leads who cover you can open these documents. " + memberStewardReaders + " " + memberRestriction + " PDF, JPG/JPEG, PNG, WebP, TXT, CSV, DOCX or XLSX; 10 MiB per file.",
    "caseNotes.staffDocumentsHelp": "The worker, the committee member assigned to the issue and campaign leads who cover the worker can open these documents. " + stewardReaders + " " + restriction + " PDF, JPG/JPEG, PNG, WebP, TXT, CSV, DOCX or XLSX; 10 MiB per file.",
    "caseNotes.documentsLoadFailed": "Could not load issue files. Try again.",
    "caseNotes.documentsPermissionFailed": "Could not check who can add issue files. Try again.",
    "caseNotes.documentsPermissionLoading": "Checking who can add issue files…",
    "caseNotes.stewardDocumentsReadOnly": "You can open these files. Adding or archiving is not available with your current access.",
    "caseNotes.stewardDocumentsWriteHelp": "You can add issue files and archive or restore only the files you uploaded.",
    "caseNotes.archiveDocument": "Archive",
    "caseNotes.archiveDocumentNamed": "Archive {name}",
  },
  es: {
    "caseNotes.dateLabel": "Fecha en que pasó",
    "caseNotes.dateHelp": "El día de la llamada, reunión o hecho del que trata la nota. Hoy, a menos que la cambies.",
    "caseNotes.dated": "Sobre el {date}",
    "caseNotes.stewardTitle": "Agregar una nota al asunto",
    "caseNotes.stewardBody": "Nota",
    "caseNotes.stewardSave": "Guardar nota",
    "caseNotes.stewardSaving": "Guardando…",
    "caseNotes.stewardSaved": "Nota del asunto guardada.",
    "caseNotes.stewardFailed": "No se pudo guardar la nota. Inténtalo de nuevo.",
    "caseNotes.stewardSendAgain": "No pudimos confirmar que esta nota se guardó. Tu texto sigue aquí. Puedes guardarla otra vez: la misma nota se guarda una sola vez.",
    "caseNotes.storedNoCopy": "Esta nota ya está confirmada. Enviarla otra vez no añadió otra copia. Para añadir las mismas palabras como nota nueva, escríbelas otra vez.",
    "caseNotes.storedMaybeTwice": "Esta nota se guardó. Aún no pudimos confirmar tu intento anterior, así que la nota puede estar dos veces en el asunto. Revisa el historial del asunto.",
    "caseNotes.stewardUnconfirmed": "No pudimos confirmar que esta nota se guardó. Búscala en el historial del asunto antes de guardarla otra vez, porque podría quedar guardada dos veces.",
    "caseNotes.stewardUnavailable": "Las notas de miembro del comité todavía no están disponibles aquí.",
    "caseNotes.deadlinesTitle": "Plazos de mis asuntos",
    "caseNotes.deadlinesNote": "Todos los plazos abiertos de los asuntos que llevas, del más próximo al más lejano: los plazos de cada paso y el plazo propio de cada asunto.",
    "caseNotes.deadlinesEmpty": "No hay plazos abiertos en tus asuntos.",
    "caseNotes.deadlinesTruncated": "Se muestran los {count} más próximos. Tus asuntos tienen más plazos abiertos; abre cada asunto para ver el resto.",
    "caseNotes.deadlinesFailed": "No se pudieron cargar tus plazos.",
    "caseNotes.deadlinesUnavailable": "La lista de plazos todavía no está disponible aquí.",
    "caseNotes.retry": "Intentar de nuevo",
    "caseNotes.due": "Vence el {date}",
    "caseNotes.overdue": "Vencido: vencía el {date}",
    "caseNotes.afterStep": "El plazo de este asunto es posterior a la fecha límite del paso actual. Revisa primero el plazo del paso.",
    "caseNotes.kind.case": "Plazo del asunto",
    "caseNotes.kind.procedure": "Plazo del paso",
    "caseNotes.kind.other": "Plazo",
    "caseNotes.procedureMigration": "El asunto pasó a un paso del procedimiento actualizado.",
    "caseNotes.staffNoteLabel": "Nota del asunto",
    "caseNotes.noteReaders": "Pueden leer esta nota: el trabajador, quien tenga el asunto asignado como miembro del comité, cada líder de campaña o miembro del comité que cubre al trabajador y, si la organización permite que la Guía lea las notas de los asuntos, quien sea líder de campaña del asunto y las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña.",
    "caseNotes.notePrivate": "Guarda lo que solo tú debes ver en Mis recordatorios privados.",
    "caseNotes.noteReadersDetails": "Ver exactamente quién puede leer las notas",
    "caseNotes.noteAudience": "El trabajador, quien tenga el asunto asignado como miembro del comité y cada líder de campaña que cubre al trabajador pueden leer esta nota. " + stewardReadersEs + " " + restrictionEs + " " + compassNotesEs + " Guarda lo que solo tú debes ver en Mis recordatorios privados.",
    "caseNotes.bulkNoteReaders": "Cada asunto recibe su propia copia de la nota, y quién puede leerla depende de ese asunto. En cada asunto, pueden leerla el trabajador, quien tenga el asunto asignado como miembro del comité, cada líder de campaña o miembro del comité que cubre al trabajador y, si la organización permite que la Guía lea las notas de los asuntos, quien sea líder de campaña del asunto y las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña.",
    "caseNotes.bulkNoteAudience": "Cada asunto recibe su propia copia de la nota, y quién puede leerla depende de ese asunto. En cada asunto, pueden leerla el trabajador, quien tenga el asunto asignado como miembro del comité y cada líder de campaña que cubre al trabajador. " + stewardReadersEs + " " + restrictionEs + " " + compassNotesEs + " Guarda lo que solo tú debes ver en Mis recordatorios privados.",
    "caseNotes.memberNotePlaceholder": "Agrega una nota del asunto…",
    "caseNotes.memberDocumentsHelp": "Tú, quien tenga tu asunto asignado como miembro del comité y cada líder de campaña que te cubre pueden abrir estos documentos. " + memberStewardReadersEs + " " + memberRestrictionEs + " PDF, imagen, texto, CSV, Word o Excel; máximo 10 MiB.",
    "caseNotes.staffDocumentsHelp": "El trabajador, quien tenga el asunto asignado como miembro del comité y cada líder de campaña que cubre al trabajador pueden abrir estos documentos. " + stewardReadersEs + " " + restrictionEs + " PDF, imagen, texto, CSV, Word o Excel; máximo 10 MiB.",
    "caseNotes.documentsLoadFailed": "No se pudieron cargar los archivos del asunto. Inténtalo de nuevo.",
    "caseNotes.documentsPermissionFailed": "No se pudo comprobar quién puede agregar archivos al asunto. Inténtalo de nuevo.",
    "caseNotes.documentsPermissionLoading": "Comprobando quién puede agregar archivos al asunto…",
    "caseNotes.stewardDocumentsReadOnly": "Puedes abrir estos archivos. Con tu acceso actual no puedes agregar ni archivar archivos.",
    "caseNotes.stewardDocumentsWriteHelp": "Puedes agregar archivos al asunto y archivar o restaurar solo los que subiste.",
    "caseNotes.archiveDocument": "Archivar",
    "caseNotes.archiveDocumentNamed": "Archivar {name}",
  },
};
