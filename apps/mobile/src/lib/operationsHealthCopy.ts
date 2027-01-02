export const operationsHealthCopy = {
  en: {
    jobNameUnavailable: "Task name unavailable",
    jobs: 'Background jobs',
    loading: { title: 'Loading job health', body: 'Reading the scheduled work recorded for this organization.' },
    unavailable: { title: 'Job health unavailable', body: 'Job health opens for an active organization Admin after two-step.' },
    not_loaded: { title: 'Job health not loaded', body: 'Try again above. Nothing was changed.' },
    noRuns: { title: 'No recorded runs yet', body: 'The scheduled jobs below appear with a status after their first recorded run.' },
    loadFailed: 'Operations health could not be loaded. Try again.',
    loadTwoStep: 'Complete two-step sign-in, then reload operations health.',
  },
  es: {
    jobNameUnavailable: "Nombre de la tarea no disponible",
    jobs: 'Tareas en segundo plano',
    loading: { title: 'Cargando el estado de las tareas', body: 'Estamos consultando el trabajo programado registrado para esta organización.' },
    unavailable: { title: 'Estado de las tareas no disponible', body: 'Quien tenga el rol de Administrador/a activo en la organización puede consultar el estado de las tareas después de iniciar sesión en dos pasos.' },
    not_loaded: { title: 'No se cargó el estado de las tareas', body: 'Vuelve a intentarlo arriba. No se cambió nada.' },
    noRuns: { title: 'Aún no hay ejecuciones registradas', body: 'Las tareas programadas de abajo muestran su estado después de su primera ejecución registrada.' },
    loadFailed: 'No se pudo cargar el estado operativo. Inténtalo de nuevo.',
    loadTwoStep: 'Completa el inicio de sesión en dos pasos y vuelve a cargar el estado operativo.',
  },
};

type OperationsLanguage = keyof typeof operationsHealthCopy;

// Keep these job names aligned with the website's JobHealthPanel. The parity
// test compares its rendered names without bundling the web locale files.
const jobNames = new Map<string, Record<OperationsLanguage, string>>([
  ["integration-webhooks-dispatch-tick", { en: "Send updates to connected services", es: "Enviar actualizaciones a los servicios conectados" }],
  ["organization-automation-tick", { en: "Organization automation", es: "Automatización de la organización" }],
  ["union-ground-organization-retention", { en: "Apply the organization’s retention rules", es: "Aplicar las reglas de retención de la organización" }],
  ["coordinator-people-timeline-archive", { en: "Archive organizing contacts", es: "Archivar contactos de organización" }],
  ["weekly-checkin-tick", { en: "Weekly check-in weeks", es: "Semanas del registro semanal" }],
  ["deadline-notices-tick", { en: "Issue deadline notices", es: "Avisos de plazos de asuntos" }],
  ["chapter-leadership-claims-tick", { en: "Finalize requests for campaign leadership", es: "Resolver solicitudes de liderazgo de la campaña" }],
  ["mi1-job-health-sync", { en: "Update background task status", es: "Actualizar el estado de las tareas en segundo plano" }],
  ["notifications-dispatch-tick", { en: "Send notifications", es: "Enviar notificaciones" }],
  ["dues-reminders-dispatch-tick", { en: "Send dues reminders", es: "Enviar recordatorios de cuotas" }],
  ["dues-stripe-reconcile-tick", { en: "Match dues payments with Stripe", es: "Comparar los pagos de cuotas con los registros de Stripe" }],
  ["account-deletion-reconcile-tick", { en: "Check pending account deletions", es: "Revisar las eliminaciones de cuentas pendientes" }],
  ["notifications-expiry-sweep", { en: "Clear expired notifications", es: "Quitar notificaciones vencidas" }],
  ["ballot-notices-tick", { en: "Send ballot notices", es: "Enviar avisos de votación" }],
  ["event-notices-tick", { en: "Send meeting notices", es: "Enviar avisos de reuniones" }],
  ["appointment-reminders-tick", { en: "Send one-on-one reminders", es: "Enviar recordatorios de reuniones individuales" }],
  ["member-messaging-dispatch", { en: "Deliver worker messages", es: "Entregar mensajes de trabajadores" }],
  ["workload-reminders-tick", { en: "Send workload reminders", es: "Enviar recordatorios de carga de trabajo" }],
  ["ballot-choices-mix", { en: "Shuffle ballot choices", es: "Mezclar las opciones de las votaciones" }],
  ["ballot-choices-mix-recent", { en: "Shuffle recent ballot choices", es: "Mezclar las opciones de las votaciones recientes" }],
  ["task-files-reconcile-tick", { en: "Check files attached to tasks", es: "Revisar los archivos adjuntos a tareas" }],
  ["task-maintenance-daily", { en: "Daily task maintenance", es: "Mantenimiento diario de tareas" }],
  ["casework-alert-escalation-tick", { en: "Send overdue issue alerts to staff", es: "Enviar al personal alertas de asuntos vencidos" }],
  ["casework-reminder-delivery-tick", { en: "Send issue reminders", es: "Enviar recordatorios de asuntos" }],
  ["weekly-question-selection-tick", { en: "Choose the weekly question", es: "Elegir la pregunta de la semana" }],
  ["live-poll-schedule-tick", { en: "Open and close live polls on schedule", es: "Abrir y cerrar las votaciones en vivo a la hora prevista" }],
  ["survey-operations-sweep", { en: "Check surveys that need follow-up", es: "Revisar las encuestas que necesitan seguimiento" }],
  ["minutes-pre-event-notices-tick", { en: "Send minutes notices before meetings", es: "Enviar avisos sobre actas antes de las reuniones" }],
  ["knowledge-source-health-tick", { en: "Check whether trusted sources are up to date", es: "Revisar si las fuentes de confianza están al día" }],
  ["mi1-analytics-receipt-retention", { en: "Remove expired confirmations for saved reports", es: "Eliminar confirmaciones vencidas de guardado de informes" }],
  ["event-checkin-token-retention", { en: "Remove expired meeting check-in codes", es: "Eliminar códigos vencidos de registro para reuniones" }],
  ["mi1-public-rsvp-retention", { en: "Remove expired public meeting responses", es: "Eliminar respuestas vencidas a reuniones públicas" }],
  ["mesh-agency-usage-aggregate-tick", { en: "Summarize AI usage by organization", es: "Resumir el uso de IA por organización" }],
  ["organization-claim-retention", { en: "Remove expired union directory claims", es: "Eliminar solicitudes vencidas del directorio sindical" }],
  ["casework-ulp-deadline-tick", { en: "Warn about unfair labor practice filing deadlines", es: "Avisar de plazos para presentar cargos por prácticas laborales injustas" }],
  ["casework-retaliation-timing-tick", { en: "Check dates for possible retaliation", es: "Revisar las fechas en busca de posibles represalias" }],
  ["casework-deadline-reminder-tick", { en: "Remind staff about issue deadlines and mark missed deadlines", es: "Recordar al personal los plazos de los asuntos y marcar los que vencieron" }],
  ["issue-intelligence-weekly-digest", { en: "Send the weekly issue summary", es: "Enviar el resumen semanal de problemas" }],
  ["analytics-usage-digest", { en: "Send weekly and monthly usage summaries", es: "Enviar resúmenes semanales y mensuales de uso" }],
  ["learning-period-end-tick", { en: "Close learning periods when they end", es: "Cerrar los periodos de aprendizaje al terminar" }],
  ["pulse-weekly-snapshots", { en: "Save the weekly Pulse figures", es: "Guardar las cifras semanales de Pulso" }],
  ["civic-photo-cleanup-weekly", { en: "Remove officials’ photos no longer in use", es: "Quitar las fotos de funcionarios que ya no se usan" }],
  ["sso-identity-link-sweep", { en: "Check single sign-on account links", es: "Revisar los vínculos de cuentas del inicio de sesión único" }],
]);

export function operationsJobName(jobName: string, language: OperationsLanguage): string {
  return jobNames.get(jobName)?.[language] ?? operationsHealthCopy[language].jobNameUnavailable;
}
