import { pulseCount, pulseObject, pulseRows, pulseText, type PulseCard, type PulseRow, type PulseTrend } from './pulseCatalog';

// #8927 slice 3: the Casework group of ready-made Pulse charts. The server
// (20261123141000, members since #12669) decides who may open them, filters
// cases by the Case flow row rule before counting, checks every set of
// people behind a figure against the organization's own floor and sends only
// released figures; this file turns its answer into the Pulse card frame and
// never invents a figure. Withheld, unavailable, zero and "no eligible
// records" stay different on screen.
// #12669: every figure counts members (distinct case owners), not cases, and
// each member counts once in each figure however many cases they have. An
// answer that does not say counts:'members' is not shown as members.
// Every line a person reads or hears comes from COPY in the workspace language
// (English or Spanish), week names included (#9476).
export type CaseworkLanguage = 'en' | 'es';
export const CASEWORK_CHARTS = [
  { key: 'ready:open-overdue', read: 'get_pulse_open_overdue' },
  { key: 'ready:resolution-rate', read: 'get_pulse_resolution_rate' },
  { key: 'ready:days-to-resolve', read: 'get_pulse_days_to_resolve' },
  { key: 'ready:casework', read: 'get_pulse_casework' },
] as const;
export type CaseworkKey = typeof CASEWORK_CHARTS[number]['key'];
export const isCaseworkKey = (key: string): key is CaseworkKey => CASEWORK_CHARTS.some((chart) => chart.key === key);

type Copy = {
  titles: Record<CaseworkKey, string>;
  privacy: string; withheld: string; notLoaded: string; partialHistory: string; noProcedure: string; notOpen: string; grievances: string;
  weeksWithheld: (count: number) => string; weeksBlank: (count: number) => string; latest: string;
  months: string[]; week: (month: number, day: number, long: boolean) => string;
  open: { period: string; counted: string; notCounted: string; rows: [string, string, string]; none: string };
  rate: { period: string; counted: string; notCounted: string; series: string; empty: string };
  days: { period: string; counted: string; notCounted: string; rows: [string, string, string]; empty: string; shownWeek: (week: string) => string };
  casework: { period: string; counted: string; notCounted: string; gap: string; rows: [string, string, string, string]; statusWithheld: string; none: string };
};
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const CASEWORK_COPY: Record<CaseworkLanguage, Copy> = {
  en: {
    titles: { 'ready:open-overdue': 'Open and overdue issues', 'ready:resolution-rate': 'Resolution rate', 'ready:days-to-resolve': 'Days to resolve an issue', 'ready:casework': 'Issue work' },
    privacy: 'Counts workers, not issues: each worker counts once in each figure, however many issues they have. Every group of workers behind a figure must meet your organization’s privacy rule. No names and no issue details.',
    withheld: 'Withheld to protect privacy: too few workers are behind these figures to share them safely. A small campaign may not have enough workers with issues for these figures to show.',
    notLoaded: 'These figures didn’t load. Refresh to try again.',
    partialHistory: 'Issues opened before issue history was kept are left out of the timed figures.',
    noProcedure: 'No issue process is set up for this campaign, so there are no issue figures to show.',
    notOpen: 'These figures are not available for your current role.',
    grievances: 'Workers with issues under your organization’s issue process that you can open in this campaign.',
    weeksWithheld: (count) => `${count === 1 ? 'One week is' : `${count} weeks are`} withheld to protect privacy: too few workers are behind ${count === 1 ? 'it' : 'them'} to share safely.`,
    weeksBlank: (count) => `${count === 1 ? 'One week has' : `${count} weeks have`} no eligible records.`,
    latest: 'latest week shown',
    months: MONTHS_EN,
    week: (month, day, long) => long ? `Week of ${MONTHS_EN[month - 1]} ${day}` : `week of ${MONTHS_EN[month - 1]!.slice(0, 3)} ${day}`,
    open: {
      period: 'Campaign · today',
      counted: 'Workers with an open issue, workers with an overdue one, and workers with one first resolved this month. Overdue means a current step deadline has passed or was marked missed, or, for an issue with no step deadline, its own date has passed; this month starts on the 1st (Eastern).', // fixed-zone: the #8927 Casework reads count periods on the data rules' America/New_York boundaries; the Nov 22 group-zone ruling has not reached them yet
      notCounted: 'Issues you cannot open, issues outside this campaign and your own issue. “In review” is not shown: no review stage is recorded for the issue process.',
      rows: ['Workers with an open issue', 'Workers with an overdue issue', 'Workers with one resolved this month'],
      none: 'No worker has an open issue or one resolved this month.',
    },
    rate: {
      period: 'Resolved within 60 days · last 8 completed weeks',
      counted: 'Each week holds the workers with an issue whose sixtieth day after recorded intake fell in it, still-open issues included; the figure is the share of those workers whose every such issue was resolved by that day.',
      notCounted: 'Issues without a recorded intake and first resolution, issues you cannot open and your own issue. No eight-week total is shown.',
      series: 'workers resolved in 60 days (%)', empty: 'No issue reached its sixtieth day in these weeks.',
    },
    days: {
      period: 'Spotlight · last 8 completed weeks',
      counted: 'For the latest week shown, how many workers had an issue first resolved in it within each span of calendar days after recorded intake. A worker with issues in two spans counts in both. No average is shown.',
      notCounted: 'Issues open now (an issue reopened after its first resolution included), issues without a recorded intake and first resolution, issues you cannot open and your own issue.',
      rows: ['Under 30 days', '30 to 60 days', 'Over 60 days'],
      empty: 'No issue was first resolved in these weeks.',
      shownWeek: (week) => `${week}, workers`,
    },
    casework: {
      period: 'Opened and resolved · last 8 completed weeks',
      counted: 'Workers with a recorded intake and workers with a first recorded resolution in the eight weeks; the last two lines cover the workers who opened an issue in those weeks.',
      notCounted: 'Issues without a recorded intake, issues you cannot open and your own issue. Tags are not shown: no approved list of issue categories is recorded.',
      gap: 'At least one week is withheld, so no eight-week figure is shown.',
      rows: ['Workers who opened an issue', 'Workers with one resolved', 'Of those who opened one, still open', 'Of those who opened one, now resolved'],
      statusWithheld: 'The eight-week figures are withheld to protect privacy: too few workers are behind them to share safely.',
      none: 'No worker opened or resolved an issue in these weeks.',
    },
  },
  es: {
    titles: { 'ready:open-overdue': 'Asuntos abiertos y vencidos', 'ready:resolution-rate': 'Tasa de resolución', 'ready:days-to-resolve': 'Días para resolver un asunto', 'ready:casework': 'Gestión de asuntos' },
    privacy: 'Cuenta trabajadores, no asuntos: cada trabajador cuenta una vez en cada cifra, tenga los asuntos que tenga. Cada grupo de trabajadores detrás de una cifra debe cumplir la regla de privacidad de tu organización. Sin nombres ni detalles de asuntos.',
    withheld: 'Oculto para proteger la privacidad: hay muy pocos trabajadores detrás de estas cifras para compartirlas con seguridad. Puede que una campaña pequeña no tenga suficientes trabajadores con asuntos para mostrar estas cifras.',
    notLoaded: 'Estas cifras no se cargaron. Actualiza para intentarlo de nuevo.',
    partialHistory: 'Los asuntos abiertos antes de que se guardara el historial de asuntos no entran en las cifras de tiempo.',
    noProcedure: 'Esta campaña no tiene un proceso de asuntos configurado, así que no hay cifras de asuntos que mostrar.',
    notOpen: 'Estas cifras no están disponibles para tu función actual.',
    grievances: 'Trabajadores con asuntos del proceso de tu organización que puedes abrir en esta campaña.',
    weeksWithheld: (count) => `${count === 1 ? 'Una semana está oculta' : `${count} semanas están ocultas`} para proteger la privacidad: hay muy pocos trabajadores detrás para ${count === 1 ? 'compartirla' : 'compartirlas'} con seguridad.`,
    weeksBlank: (count) => `${count === 1 ? 'Una semana no tiene' : `${count} semanas no tienen`} registros que cumplan los criterios.`,
    latest: 'semana más reciente mostrada',
    months: MONTHS_ES,
    week: (month, day, long) => long ? `Semana del ${day} de ${MONTHS_ES[month - 1]}` : `semana del ${day} de ${MONTHS_ES[month - 1]!.slice(0, 3)}`,
    open: {
      period: 'Campaña · hoy',
      counted: 'Trabajadores con un asunto abierto, trabajadores con uno vencido y trabajadores con uno resuelto por primera vez este mes. «Vencido» significa que pasó el plazo vigente de un paso o que ese plazo se marcó como no cumplido, o, en un asunto sin plazos de paso, que pasó su propia fecha; este mes empieza el día 1 (hora del Este).', // fixed-zone: the #8927 Casework reads count periods on the data rules' America/New_York boundaries; the Nov 22 group-zone ruling has not reached them yet
      notCounted: 'Los asuntos que no puedes abrir, los asuntos de otras campañas y tu propio asunto. «En revisión» no se muestra: el proceso de asuntos no registra una etapa de revisión.',
      rows: ['Trabajadores con un asunto abierto', 'Trabajadores con un asunto vencido', 'Trabajadores con uno resuelto este mes'],
      none: 'Ningún trabajador tiene un asunto abierto ni uno resuelto este mes.',
    },
    rate: {
      period: 'Resueltas en 60 días · últimas 8 semanas completas',
      counted: 'Cada semana reúne a los trabajadores con un asunto cuyo día sesenta después de la admisión registrada cayó en ella, incluidos los asuntos que siguen abiertos; la cifra es la parte de esos trabajadores con todos esos asuntos resueltos para ese día.',
      notCounted: 'Los asuntos sin admisión y primera resolución registradas, los asuntos que no puedes abrir y tu propio asunto. No se muestra un total de ocho semanas.',
      series: 'trabajadores con su asunto resuelto en 60 días (%)', empty: 'Ningún asunto llegó a su día sesenta en estas semanas.',
    },
    days: {
      period: 'En detalle · últimas 8 semanas completas',
      counted: 'Para la semana más reciente mostrada, cuántos trabajadores tuvieron un asunto resuelto por primera vez en ella dentro de cada tramo de días naturales después de la admisión registrada. Un trabajador con asuntos en dos tramos cuenta en ambos. No se muestra un promedio.',
      notCounted: 'Los asuntos abiertos ahora (incluido un asunto reabierto después de su primera resolución), los asuntos sin admisión y primera resolución registradas, los asuntos que no puedes abrir y tu propio asunto.',
      rows: ['Menos de 30 días', 'De 30 a 60 días', 'Más de 60 días'],
      empty: 'Ningún asunto se resolvió por primera vez en estas semanas.',
      shownWeek: (week) => `${week}, trabajadores`,
    },
    casework: {
      period: 'Abiertos y resueltos · últimas 8 semanas completas',
      counted: 'Trabajadores con una admisión registrada y trabajadores con una primera resolución registrada en las ocho semanas; las dos últimas líneas cubren a los trabajadores que abrieron un asunto en esas semanas.',
      notCounted: 'Los asuntos sin admisión registrada, los asuntos que no puedes abrir y tu propio asunto. Las etiquetas no se muestran: no hay una lista aprobada de categorías de asuntos.',
      gap: 'Al menos una semana está oculta, así que no se muestra una cifra de ocho semanas.',
      rows: ['Trabajadores que abrieron un asunto', 'Trabajadores con uno resuelto', 'De quienes abrieron una, sigue abierta', 'De quienes abrieron una, ya resuelta'],
      statusWithheld: 'Las cifras de ocho semanas están ocultas para proteger la privacidad: hay muy pocos trabajadores detrás para compartirlas con seguridad.',
      none: 'Ningún trabajador abrió ni resolvió un asunto en estas semanas.',
    },
  },
};
export const caseworkTitle = (key: string, language: CaseworkLanguage = 'en') => isCaseworkKey(key) ? CASEWORK_COPY[language].titles[key] : null;
export const CASEWORK_WITHHELD = CASEWORK_COPY.en.withheld;

type Answer = Record<string, unknown>;
// Cases opened before the case history was kept never enter a timed figure;
// every card says so in a standing line rather than a per-read flag, so the
// line itself tells no one when such a case appears or leaves (Grok pre-final).
function frame(copy: Copy, key: CaseworkKey, period: string, counted: string, notCounted: string): PulseCard {
  return { id: key, title: copy.titles[key], category: 'cases', period, countedFrom: `${copy.grievances} ${counted}`, notCounted: `${notCounted} ${copy.partialHistory}`, privacy: copy.privacy, rows: [] };
}
/** A share the server rounded: finite and not negative, else not a figure. */
function measure(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
function unavailable(copy: Copy, card: PulseCard, answer: Answer | null): PulseCard {
  const message = answer === null ? copy.notLoaded : answer.reason === 'no_grievance_procedure' ? copy.noProcedure : copy.notOpen;
  return { ...card, state: answer === null ? 'unavailable' : 'not_open', unavailable: true, message };
}
function join(...lines: (string | null | false | undefined)[]): string | undefined {
  const text = lines.filter(Boolean).join(' ');
  return text || undefined;
}

/** Monday-start weeks as the server counts them, named by their Monday's calendar date. */
export function weekMark(weekStart: string, language: CaseworkLanguage = 'en'): PulseTrend['marks'][number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekStart);
  if (!match) return null;
  const month = Number(match[2]), day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const copy = CASEWORK_COPY[language];
  return { axis: language === 'es' ? `${day}/${month}` : `${month}/${day}`, name: copy.week(month, day, false), spoken: copy.week(month, day, true) };
}

type Week = { mark: PulseTrend['marks'][number]; state: 'ready' | 'withheld' | 'no_eligible_records'; row: Answer };
function weeks(value: unknown, language: CaseworkLanguage): Week[] | null {
  if (!Array.isArray(value) || value.length !== 8) return null;
  const result: Week[] = [];
  for (const row of pulseRows(value)) {
    const mark = weekMark(pulseText(row.weekStart), language);
    if (!mark || (row.state !== 'ready' && row.state !== 'withheld' && row.state !== 'no_eligible_records')) return null;
    result.push({ mark, state: row.state, row });
  }
  return result;
}
function weekNotes(copy: Copy, list: Week[], empty: string): string | undefined {
  const withheld = list.filter((week) => week.state === 'withheld').length;
  const blank = list.filter((week) => week.state === 'no_eligible_records').length;
  return join(
    withheld ? (withheld === list.length ? copy.withheld : copy.weeksWithheld(withheld)) : null,
    blank ? (blank === list.length ? empty : copy.weeksBlank(blank)) : null,
  );
}
// A run of weeks draws only the released weeks, each named by its date, so a
// withheld or empty week leaves a visible gap in the dates and never a zero.
function weekTrend(copy: Copy, card: PulseCard, list: Week[], figure: (row: Answer) => number | null, series: string, empty: string): PulseCard {
  const shown: { row: PulseRow; mark: PulseTrend['marks'][number] }[] = [];
  for (const week of list) {
    if (week.state !== 'ready') continue;
    const value = figure(week.row);
    if (value === null) return unavailable(copy, card, null);
    shown.push({ row: { label: week.mark.spoken, value }, mark: week.mark });
  }
  const message = weekNotes(copy, list, empty);
  if (!shown.length) return { ...card, rows: [], message };
  return { ...card, rows: shown.map((item) => item.row), trend: { series, latest: copy.latest, marks: shown.map((item) => item.mark) }, message };
}

export function caseworkCard(key: CaseworkKey, value: unknown, language: CaseworkLanguage = 'en'): PulseCard {
  const copy = CASEWORK_COPY[language];
  const answer = value === null || value === undefined ? null : pulseObject(value);
  // A released answer must say it counts members; anything else is not shown as members.
  const members = answer?.counts === 'members';
  if (key === 'ready:open-overdue') {
    const card = frame(copy, key, copy.open.period, copy.open.counted, copy.open.notCounted);
    if (!answer || answer.state === 'unavailable') return unavailable(copy, card, answer);
    if (answer.state === 'withheld') return { ...card, state: 'withheld', message: copy.withheld };
    const open = pulseCount(answer.open), overdue = pulseCount(answer.overdue), resolved = pulseCount(answer.resolvedThisMonth);
    if (!members || open === null || overdue === null || resolved === null || overdue > open || (answer.state !== 'ready' && answer.state !== 'no_eligible_records')) return unavailable(copy, card, null);
    const [openLabel, overdueLabel, resolvedLabel] = copy.open.rows;
    const rows = [{ label: openLabel, value: open }, { label: overdueLabel, value: overdue }, { label: resolvedLabel, value: resolved }];
    const none = answer.state === 'no_eligible_records';
    return { ...card, state: none ? 'missing' : 'ready', rows, message: join(none ? copy.open.none : null) };
  }
  if (key === 'ready:resolution-rate') {
    const card = frame(copy, key, copy.rate.period, copy.rate.counted, copy.rate.notCounted);
    if (!answer || answer.state === 'unavailable') return unavailable(copy, card, answer);
    const list = weeks(answer.weeks, language);
    if (answer.state !== 'ready' || !members || !list) return unavailable(copy, card, null);
    return weekTrend(copy, card, list, (row) => { const share = measure(row.percentage); return share !== null && share <= 100 ? share : null; }, copy.rate.series, copy.rate.empty);
  }
  if (key === 'ready:days-to-resolve') {
    const card = frame(copy, key, copy.days.period, copy.days.counted, copy.days.notCounted);
    if (!answer || answer.state === 'unavailable') return unavailable(copy, card, answer);
    const list = weeks(answer.weeks, language);
    if (answer.state !== 'ready' || !members || !list) return unavailable(copy, card, null);
    // The latest released week with a resolution draws its three bands of members.
    let latest: { week: Week; bands: number[] } | null = null;
    for (const week of list) {
      if (week.state !== 'ready') continue;
      const bands = [pulseCount(week.row.under30), pulseCount(week.row.from30to60), pulseCount(week.row.over60)];
      if (bands.some((band) => band === null)) return unavailable(copy, card, null);
      latest = { week, bands: bands as number[] };
    }
    const message = weekNotes(copy, list, copy.days.empty);
    if (!latest) return { ...card, rows: [], message };
    const rows = copy.days.rows.map((label, index) => ({ label, value: latest!.bands[index]! }));
    return { ...card, rows, subtitle: copy.days.shownWeek(latest.week.mark.spoken), message };
  }
  const card = frame(copy, key, copy.casework.period, copy.casework.counted, copy.casework.notCounted);
  if (!answer || answer.state === 'unavailable') return unavailable(copy, card, answer);
  const list = weeks(answer.weeks, language);
  const status = pulseObject(answer.status);
  if (answer.state !== 'ready' || !members || !list) return unavailable(copy, card, null);
  if (list.some((week) => week.state !== 'ready')) {
    return { ...card, message: join(`${copy.withheld} ${copy.casework.gap}`) };
  }
  for (const week of list) {
    if (pulseCount(week.row.opened) === null || pulseCount(week.row.resolved) === null) return unavailable(copy, card, null);
  }
  // The eight weeks' figures are distinct members, never a sum of weeks.
  if (status.state === 'withheld') return { ...card, message: copy.casework.statusWithheld };
  if (status.state !== 'ready' && status.state !== 'no_eligible_records') return unavailable(copy, card, null);
  const opened = pulseCount(status.opened), finished = pulseCount(status.resolvedInWeeks), open = pulseCount(status.open), closed = pulseCount(status.resolved);
  if (opened === null || finished === null || open === null || closed === null || open > opened || closed > opened) return unavailable(copy, card, null);
  const [openedLabel, resolvedLabel, stillOpenLabel, nowResolvedLabel] = copy.casework.rows;
  const rows: PulseRow[] = [{ label: openedLabel, value: opened }, { label: resolvedLabel, value: finished }, { label: stillOpenLabel, value: open }, { label: nowResolvedLabel, value: closed }];
  return { ...card, rows, message: join(opened === 0 && finished === 0 ? copy.casework.none : null) };
}
