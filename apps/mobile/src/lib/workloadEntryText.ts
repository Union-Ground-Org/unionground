// Text for the default workload fields in English and Spanish, so the native
// entry form never reaches the web catalogue (src/lib/i18n.js). The wording is
// the web's (src/lib/i18n/locales/{en,es}/workload.js and the
// workloadConfiguration namespaces). Admin-written text shows as typed, as it
// does on the web: a plain label is translated only when it is the default
// label of that same field, and a choice only on an original field.
import type { NativeLanguage } from './nativeUiCopy';

// [English, Spanish]
type Text = readonly [string, string];

const DEFAULT_LABELS: Readonly<Record<string, Text>> = {
  'workload.cat.priority': ['Priority', 'Prioridad'],
  'workload.cat.pending': ['Pending', 'Pendientes'],
  'workload.cat.unread_docs': ['Unread docs', 'Docs sin leer'],
  'workload.cat.todos': ['To-dos', 'Tareas'],
  'workload.cat.referrals': ['Referrals', 'Referencias'],
  // #12809 (android-vp-238, android-advisor-262): spelled out, not 'CE'.
  'workload.cat.ce_activities': ['Continuing education', 'Formación continua'],
  'workload.cat.assistance_requests': ['Assistance requests', 'Solicitudes de ayuda'],
  'workload.cat.aged_cases': ['Aged issues', 'Asuntos antiguos'],
  'workload.weeklyAssigned': ['New issues this week', 'Asuntos nuevos esta semana'],
  'workload.ptHours': ['Part-time hours', 'Horas de tiempo parcial'],
  'workload.onPlan': ['On an improvement plan', 'En un plan de mejora'],
  'workload.otWorked': ['Worked overtime', 'Trabajé horas extra'],
  'workload.otHours': ['Overtime hours', 'Horas extra'],
  // The app's history reads "label: Yes/No", so this label avoids the double negative "No intake this period: No"
  // (#12864). The website's toggle keeps its own wording.
  'workload.noIntake': ['No intake this period', 'Sin admisiones este período'],
  'workload.halfDay': ['Half day', 'Medio día'],
  'workload.workedOn': ['Day worked', 'Día trabajado'],
  'workload.hoursWorked': ['Hours worked', 'Horas trabajadas'],
  'workload.leave': ['Leave', 'Licencia'],
};

// Plain-text defaults the server stores for these original fields.
const PLAIN_DEFAULTS: Readonly<Record<string, Text>> = {
  employment: ['Employment', 'Empleo'],
  leaveType: ['Leave', 'Licencia'],
  leaveTiming: ['Leave timing', 'Momento de la licencia'],
  note: ['Note', 'Nota'],
};

const ORIGINAL_KEYS: ReadonlySet<string> = new Set([
  'priority', 'pending', 'unread_docs', 'todos', 'referrals', 'ce_activities', 'assistance_requests', 'aged_cases',
  'weeklyAssigned', 'employment', 'ptHours', 'onPlan', 'otWorked', 'otHours', 'leaveType', 'leaveTiming',
  'noIntake', 'halfDay', 'workedOn', 'hoursWorked', 'note',
]);

const CHOICES: Readonly<Record<string, Text>> = {
  full_time: ['Full-time', 'Tiempo completo'],
  part_time: ['Part-time', 'Tiempo parcial'],
  sick_leave: ['Sick', 'Enfermedad'],
  annual_leave: ['Annual', 'Anual'],
  // #12809 (android-advisor-264, android-coordinator-224): no internal codes.
  lwop: ['Leave without pay', 'Licencia sin goce de sueldo'],
  fmla: ['Family and medical leave (FMLA)', 'Licencia familiar y médica (FMLA)'],
  admin_leave: ['Administrative leave', 'Licencia administrativa'],
  comp_time: ['Comp time', 'Tiempo compensatorio'],
  planned: ['Planned', 'Planificada'],
  unplanned: ['Unplanned', 'No planificada'],
};

const DEFAULT_TITLE: Text = ['Workplace log', 'Registro del centro de trabajo'];
const DEFAULT_STATUS: Text = ['Logged', 'Registrado'];

const pick = (text: Text, language: NativeLanguage): string => (language === 'es' ? text[1] : text[0]);

export const workloadFieldLabel = (field: { key?: string; label: string }, language: NativeLanguage = 'en'): string => {
  const known = DEFAULT_LABELS[field.label]
    ?? (field.key && PLAIN_DEFAULTS[field.key]?.[0] === field.label ? PLAIN_DEFAULTS[field.key] : undefined);
  return known ? pick(known, language) : field.label;
};
export const workloadTitleText = (definition: { title: string }, language: NativeLanguage = 'en'): string =>
  definition.title === DEFAULT_TITLE[0] ? pick(DEFAULT_TITLE, language) : definition.title;
export const workloadStatusText = (status: string, language: NativeLanguage = 'en'): string =>
  status === 'logged' ? pick(DEFAULT_STATUS, language) : status;
// Ledger 485: underscores read as spaces only when no other choice of the field
// then reads the same, so `day_shift` and `day shift` stay two buttons.
export const workloadChoiceText = (field: { key: string; options?: readonly string[] }, option: string, language: NativeLanguage = 'en'): string => {
  const known = ORIGINAL_KEYS.has(field.key) ? CHOICES[option] : undefined;
  if (known) return pick(known, language);
  const spaced = option.replaceAll('_', ' ');
  const collides = (field.options ?? []).some((other) => other !== option && other.replaceAll('_', ' ') === spaced);
  return collides ? option : spaced;
};

/**
 * #12809: the two hours fields that only apply once their trigger is set.
 * Part-time hours wait for Employment = Part-time, overtime hours for Worked
 * overtime = Yes. A field that already holds a value always shows.
 */
export function workloadDependentShown(key: string, answer: (key: string) => string | boolean | undefined): boolean {
  const filled = (value: string | boolean | undefined) => value !== undefined && value !== '' && value !== false;
  if (key === 'ptHours') return answer('employment') === 'part_time' || filled(answer('ptHours'));
  if (key === 'otHours') return answer('otWorked') === true || filled(answer('otHours'));
  return true;
}

/**
 * On the phone's Workload form the day worked comes first,
 * then the organization's other fields in their own order. Only the order on
 * screen changes; the saved values do not.
 */
export function workloadDayWorkedFirst<T extends { key: string }>(fields: readonly T[]): T[] {
  return [...fields.filter((field) => field.key === 'workedOn'), ...fields.filter((field) => field.key !== 'workedOn')];
}
