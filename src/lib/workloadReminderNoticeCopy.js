// The workload scheduler stores rendered copy and a workload event, without a
// copy key. Only the exact stored reminder is localized, with the page's first
// name or the one it has here, and it is shown with the page's own name.
const REMINDERS = {
  en: {
    title: "Workload reminder",
    body: "You scheduled this reminder to log your workload. Open Workload log to add an entry.",
  },
  es: {
    title: "Recordatorio de carga de trabajo",
    body: "Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro de carga para añadir una entrada.",
  },
};
const SHOWN = {
  en: "You scheduled this reminder to log your workload. Open Workplace log to add an entry.",
  es: "Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro del centro de trabajo para añadir una entrada.",
};

export function workloadReminderNoticePresentation({ kind, workload_event: event, title, body }, lang) {
  if (kind !== "workload" || event !== "reminder") return null;
  const stored = Object.keys(REMINDERS).find((language) => (
    title === REMINDERS[language].title && [REMINDERS[language].body, SHOWN[language]].includes(body)
  ));
  if (!stored) return null;
  const shown = Object.hasOwn(REMINDERS, lang) ? lang : stored;
  return { title: REMINDERS[shown].title, body: SHOWN[shown] };
}
