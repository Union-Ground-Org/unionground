// Record #13856, lines 1, 3 and 4: the phone's My reports draws the website's
// cards (src/views/NumbersView.jsx, buildCards and materializeCustom) from the
// same reads, with the same rules, keys and saved layout. The phone keeps its
// own Participation (layout key pts) and Workload (hours) cards; the website's
// pts and hours figures feed Build a chart only. The words are the
// website's (src/lib/i18n/locales/*/analytics.js and src/lib/i18n/altTakePart.js).
// Nothing is estimated: a read that failed makes its card say so.
import { addDays, groupTimeZone, zoneDay } from '../../../../src/lib/zoneTime.js';
import { mobileScreenFormatter } from './organizationRegionalFormats';

export type MyReportsLanguage = 'en' | 'es';

export type ReportBarRow = { label: string; percent: number; value: string };
export type ReportSparkBar = { label: string; value: number; valueText: string };

export type ReportFigureCard = {
  key: string;
  title: string;
  tag: string;
  big: string;
  delta: string;
  sub: string;
  foot: string;
  hasData: boolean;
  rows: ReportBarRow[] | null;
  spark: ReportSparkBar[] | null;
  custom?: boolean;
  unavailable?: boolean;
  // Build a chart: the actions figure for each range.
  big7d?: string | null;
  bigYtd?: string | null;
};

export type CustomChart = { id: string; metric: BuilderMetric; kind: ChartKind; range: ChartRange };
export type ReportLayout = { order: string[]; hidden: string[]; custom: CustomChart[] };
export const BUILDER_METRICS = ['actions', 'votes', 'hours'] as const;
export const CHART_KINDS = ['spark', 'rows', 'stat'] as const;
export const CHART_RANGES = ['recent', 'ytd', 'all'] as const;
export type BuilderMetric = typeof BUILDER_METRICS[number];
export type ChartKind = typeof CHART_KINDS[number];
export type ChartRange = typeof CHART_RANGES[number];

export type WeekAction = { actionKind: string; occurredAt: string };
export type VoteItem = { kind: 'ballot' | 'pulse'; title: string; cast: boolean; closed: boolean; quorum: { totalVotes: number; quorumTarget: number } | null };
export type OwnCase = { status: string; caseType: string };
export type LessonProgress = { id: string; label: string; steps: number; completed: number };
export type WorkloadEntry = { createdAt: string; total: number | null };
export type UnionStatistics =
  | { state: 'locked' }
  | { state: 'unavailable' }
  | {
    state: 'ready';
    privacyFloor: number;
    wins: { withheld: boolean; months: { month: string; count: number }[] };
    actions: { withheld: boolean; months: { month: string; count: number }[] };
    outcomes: { withheld: boolean; rows: { outcome: string; count: number }[] };
    chapters: { rows: { name: string; members: number | null; openCases: number | null }[]; openCasesWithheld: boolean };
  };

// Each read is null when it failed, so its card can say it is unavailable.
export type MyReportsInputs = {
  weekActions: WeekAction[] | null;
  votes: VoteItem[] | null;
  cases: OwnCase[] | null;
  lessons: LessonProgress[] | null;
  workload: WorkloadEntry[] | null;
  union: UnionStatistics | null;
};

const COPY = {
  en: {
    weeklyTitle: 'Weekly goal', tagThisWeek: 'last 7 days', weeklyMet: 'goal met', weeklyToGo: '{count} to go',
    weeklySub: 'Actions recorded toward your goal. The History tab in Workload lists your log entries.',
    weekLabels: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
    streakTitle: 'Action streak', tagStreak: 'weeks running', streakUnit: 'wks', streakSub: 'weeks in a row with at least one action',
    votingTitle: 'Votes record', tagRecent: 'recent', votingBig: '{cast} of {total}', votingSub: 'votes & pulses you took part in',
    rowBallots: 'Votes', rowPulses: 'Pulses',
    actionsTitle: 'Actions completed', tagYtd: 'YTD', tag7d: '7 days', tagAllTime: 'all time', actionsSub: 'From your activity log',
    actionsPointsSub: 'From your points history', actionsRecentCount: '{count} in your 7-day activity log',
    casesTitle: 'My issues', casesBigOpen: '{count} open', casesBigOpenOne: '{count} open', casesDelta: '{count} resolved',
    casesSub: 'issues on your record, by type', casesFoot: '{count} handled all time',
    workloadTitle: 'Logged workload', tagPerLog: 'per log', workloadDelta: '{count} logs', workloadDeltaOne: '{count} log',
    workloadSub: 'average items in the standard workload fields per log', workloadFoot: 'Feeds the anonymized campaign workload evidence.',
    learnTitle: 'Learning progress', tagGuides: 'guides', learnSub: 'of the core rights curriculum finished',
    learnListLimit: 'This card lists up to {limit} guides. The percentage is based on steps across all guides in this report.',
    turnoutTitle: 'Vote turnout', turnoutSub: "Votes cast on your votes as a share of each vote's quorum.",
    turnoutEmpty: 'Turnout shows here once a vote you can take part in reports it.',
    turnoutVotesOf: '{votes} of {target} votes needed for quorum', turnoutReached: 'Quorum reached: {votes} votes, {target} needed',
    monthlyTitle: 'Wins and actions by month',
    monthlySub: "Issues upheld or settled, and sign-ups to your union's collective actions, in the last 12 months.",
    monthlyEmpty: "Your union doesn't publish its wins and collective actions here yet. When it does, this chart counts them month by month.",
    monthlyWins: 'Wins', monthlyActions: 'Actions',
    outcomesTitle: 'How issues end', outcomesSub: 'How issues closed across your union in the last 12 months.',
    outcomesNone: 'No issue outcome has been recorded in the last 12 months.',
    outcomes: { upheld: 'Upheld', settled: 'Settled', withdrawn: 'Withdrawn', denied: 'Denied', other: 'Other' } as Record<string, string>,
    chaptersTitle: 'By campaign', chaptersSub: "Each campaign's workers and open issues.", chaptersNone: 'Your union has no campaigns on Union Ground yet.',
    chaptersRow: '{members} workers · {open} open issues', chaptersWithheld: 'A dash is a figure withheld for privacy: it counts fewer than {floor} people.',
    withheld: 'Part of this breakdown counts fewer than {floor} people, so none of it is shown.',
    unionTag: 'whole union', unionLocked: "Answer this quarter's worker survey to see your union's figures.",
    unionUnavailable: 'Union-wide figures show here for workers of a union organization.',
    unavailable: 'Unavailable', unavailableSub: 'This figure could not be read. Try again later.',
    customTag: 'custom', customSub: 'Custom chart for My reports. It does not appear in Pulse.',
  },
  es: {
    weeklyTitle: 'Meta semanal', tagThisWeek: 'últimos 7 días', weeklyMet: 'meta cumplida', weeklyToGo: 'faltan {count}',
    weeklySub: 'Acciones registradas para tu meta. La pestaña Historial de Carga de trabajo muestra tus registros.',
    weekLabels: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
    streakTitle: 'Racha de acciones', tagStreak: 'semanas seguidas', streakUnit: 'sem', streakSub: 'semanas seguidas con al menos una acción',
    votingTitle: 'Historial de voto', tagRecent: 'reciente', votingBig: '{cast} de {total}', votingSub: 'votaciones y encuestas rápidas en las que participaste',
    rowBallots: 'Votaciones', rowPulses: 'Encuestas rápidas',
    actionsTitle: 'Acciones completadas', tagYtd: 'del año', tag7d: '7 días', tagAllTime: 'histórico', actionsSub: 'De tu registro de actividad',
    actionsPointsSub: 'De tu historial de puntos', actionsRecentCount: '{count} en tu registro de actividad de 7 días',
    casesTitle: 'Mis asuntos', casesBigOpen: '{count} abiertos', casesBigOpenOne: '{count} abierto', casesDelta: '{count} resueltos',
    casesSub: 'asuntos en tu expediente, por tipo', casesFoot: '{count} atendidos en total',
    workloadTitle: 'Carga registrada', tagPerLog: 'por registro', workloadDelta: '{count} registros', workloadDeltaOne: '{count} registro',
    workloadSub: 'promedio de elementos en los campos estándar de carga por registro', workloadFoot: 'Alimenta la evidencia anónima de carga de la campaña.',
    learnTitle: 'Progreso de aprendizaje', tagGuides: 'guías', learnSub: 'del plan básico de derechos completado',
    learnListLimit: 'Esta tarjeta muestra hasta {limit} guías. El porcentaje se calcula con los pasos de todas las guías de este informe.',
    turnoutTitle: 'Participación en votaciones', turnoutSub: 'Votos emitidos en tus votaciones como parte del quórum de cada una.',
    turnoutEmpty: 'La participación aparece aquí cuando una votación en la que puedes votar la informa.',
    turnoutVotesOf: '{votes} de {target} votos necesarios para el quórum', turnoutReached: 'Quórum alcanzado: {votes} votos, se necesitaban {target}',
    monthlyTitle: 'Logros y acciones por mes',
    monthlySub: 'Asuntos ganados o resueltos con acuerdo, e inscripciones a las acciones colectivas de tu sindicato, en los últimos 12 meses.',
    monthlyEmpty: 'Tu sindicato todavía no publica aquí logros ni acciones colectivas. Cuando empiecen a publicarse, esta gráfica los contará mes a mes.',
    monthlyWins: 'Logros', monthlyActions: 'Acciones',
    outcomesTitle: 'Cómo terminan los asuntos', outcomesSub: 'Cómo se cerraron los asuntos en todo tu sindicato en los últimos 12 meses.',
    outcomesNone: 'No se ha registrado ningún resultado de asunto en los últimos 12 meses.',
    outcomes: { upheld: 'Ganada', settled: 'Resuelta con acuerdo', withdrawn: 'Retirada', denied: 'Denegada', other: 'Otro' } as Record<string, string>,
    chaptersTitle: 'Por campaña', chaptersSub: 'Los trabajadores y los asuntos abiertos de cada campaña.', chaptersNone: 'Tu sindicato todavía no tiene campañas en Union Ground.',
    chaptersRow: '{members} trabajadores · {open} asuntos abiertos', chaptersWithheld: 'Un guion es una cifra oculta por privacidad: cuenta a menos de {floor} personas.',
    withheld: 'Una parte de este desglose cuenta a menos de {floor} personas, así que no se muestra nada.',
    unionTag: 'todo el sindicato', unionLocked: 'Responde la encuesta de trabajadores de este trimestre para ver las cifras de tu sindicato.',
    unionUnavailable: 'Las cifras de todo el sindicato aparecen aquí para los trabajadores de una organización sindical.',
    unavailable: 'No disponible', unavailableSub: 'No se pudo leer esta cifra. Inténtalo más tarde.',
    customTag: 'personalizada', customSub: 'Gráfica personalizada de Mis informes. No aparece en Pulso.',
  },
} as const;

export type MyReportsCardCopy = typeof COPY[MyReportsLanguage];
export function myReportsCardCopy(language: MyReportsLanguage): MyReportsCardCopy { return COPY[language]; }


export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

const LEARNING_GUIDE_PREVIEW_LIMIT = 5;
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((100 * part) / whole) : 0);

function unavailableCard(key: string, title: string, tag: string, copy: MyReportsCardCopy): ReportFigureCard {
  return { key, title, tag, big: copy.unavailable, delta: '', sub: copy.unavailableSub, foot: '', hasData: false, rows: null, spark: null, unavailable: true };
}

// Monday to Sunday of the reader's week in the group's zone, as the website's
// deriveWeekDays: a seed action never counts.
export function weekDays(actions: readonly WeekAction[], now: Date, zone: string, labels: readonly string[]) {
  const group = groupTimeZone(zone);
  const today = zoneDay(now, group) as string;
  const monday = addDays(today, -((new Date(today).getUTCDay() + 6) % 7)) as string;
  const counts = new Map<string, number>();
  for (const action of actions) {
    if (action.actionKind === 'seed') continue;
    const day = zoneDay(action.occurredAt, group) as string | null;
    if (day) counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return labels.map((label, index) => {
    const day = addDays(monday, index) as string;
    const count = counts.get(day) ?? 0;
    return { label, active: count > 0, count };
  });
}

function monthLabel(month: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 15));
  return day.toLocaleDateString(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/[  ]/g, ' ');
}

function sparkFrom(points: readonly { label: string; value: number; valueText?: string }[]): ReportSparkBar[] {
  return points.map((point) => ({ label: point.label, value: point.value, valueText: point.valueText ?? String(point.value) }));
}

export type BuiltCards = { cards: ReportFigureCard[]; byMetric: Partial<Record<BuilderMetric, ReportFigureCard>>; builderMetrics: BuilderMetric[] };

export function buildMyReportCards(input: MyReportsInputs, language: MyReportsLanguage, locale: string, zone: string, now: Date, caseTypeLabel: (caseType: string) => string = (caseType) => caseType): BuiltCards {
  const copy = COPY[language];
  const number = new Intl.NumberFormat(locale);
  const cards: ReportFigureCard[] = [];
  const byMetric: BuiltCards['byMetric'] = {};
  if (input.weekActions) {
    const days = weekDays(input.weekActions, now, zone, copy.weekLabels);
    const done = Math.min(input.weekActions.length, 5);
    const remaining = Math.max(0, 5 - done);
    cards.push({
      key: 'weekly', title: copy.weeklyTitle, tag: copy.tagThisWeek, big: `${done}/5`,
      delta: remaining === 0 ? copy.weeklyMet : fill(copy.weeklyToGo, { count: remaining }), sub: copy.weeklySub, foot: '',
      hasData: done > 0 || days.some((day) => day.active), rows: null,
      spark: sparkFrom(days.map((day) => ({ label: day.label, value: day.active ? 1 : 0, valueText: day.active ? '✓' : '—' }))),
    });
  } else cards.push(unavailableCard('weekly', copy.weeklyTitle, copy.tagThisWeek, copy));

  if (input.votes === null) cards.push(unavailableCard('votes', copy.votingTitle, copy.tagRecent, copy));
  else if (input.votes.length) {
    const ballots = input.votes.filter((item) => item.kind === 'ballot');
    const pulses = input.votes.filter((item) => item.kind === 'pulse');
    const cast = input.votes.filter((item) => item.cast).length;
    const rows: ReportBarRow[] = [];
    for (const [items, label] of [[ballots, copy.rowBallots], [pulses, copy.rowPulses]] as const) {
      if (!items.length) continue;
      const done = items.filter((item) => item.cast).length;
      rows.push({ label, percent: pct(done, items.length), value: `${done}/${items.length}` });
    }
    const card: ReportFigureCard = {
      key: 'votes', title: copy.votingTitle, tag: copy.tagRecent, big: fill(copy.votingBig, { cast, total: input.votes.length }),
      delta: `${pct(cast, input.votes.length)}%`, sub: copy.votingSub, foot: '', hasData: true, rows: rows.length ? rows : null, spark: null,
    };
    cards.push(card); byMetric.votes = card;
  }

  const week = input.weekActions ? input.weekActions.filter((item) => item.actionKind !== 'seed').length : null;
  if (week !== null) {
    const card: ReportFigureCard = {
      key: 'actions', title: copy.actionsTitle, tag: copy.tag7d, big: number.format(week), delta: '',
      sub: copy.actionsSub, foot: '', hasData: week > 0, rows: null, spark: null,
      big7d: number.format(week), bigYtd: null,
    };
    cards.push(card); byMetric.actions = card;
  } else cards.push(unavailableCard('actions', copy.actionsTitle, copy.tag7d, copy));

  if (input.cases === null) cards.push(unavailableCard('cases', copy.casesTitle, copy.tagAllTime, copy));
  else {
    const open = input.cases.filter((item) => item.status === 'active').length;
    const resolved = input.cases.filter((item) => item.status === 'resolved').length;
    const types = [...new Set(input.cases.map((item) => item.caseType))].map((label) => ({ label, value: input.cases!.filter((item) => item.caseType === label).length }));
    const max = Math.max(...types.map((item) => item.value), 1);
    cards.push({
      key: 'cases', title: copy.casesTitle, tag: copy.tagAllTime, big: fill(open === 1 ? copy.casesBigOpenOne : copy.casesBigOpen, { count: open }),
      delta: fill(copy.casesDelta, { count: resolved }), sub: copy.casesSub, foot: fill(copy.casesFoot, { count: input.cases.length }),
      hasData: input.cases.length > 0, rows: types.length ? types.map((item) => ({ label: caseTypeLabel(item.label), percent: pct(item.value, max), value: String(item.value) })) : null,
      spark: null,
    });
  }

  if (input.workload) {
    const entries = input.workload.filter((entry): entry is { createdAt: string; total: number } => entry.total !== null);
    if (entries.length) {
      const average = entries.reduce((sum, entry) => sum + entry.total, 0) / entries.length;
      const recent = entries.slice(0, 8).reverse();
      const card: ReportFigureCard = {
        key: 'hours', title: copy.workloadTitle, tag: copy.tagPerLog,
        big: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(average),
        delta: fill(entries.length === 1 ? copy.workloadDeltaOne : copy.workloadDelta, { count: entries.length }), sub: copy.workloadSub,
        foot: copy.workloadFoot, hasData: true, rows: null,
        spark: sparkFrom(recent.map((entry) => ({ label: zoneDayLabel(entry.createdAt, locale, zone), value: entry.total }))),
      };
      byMetric.hours = card;
    }
  }

  if (input.lessons === null) cards.push(unavailableCard('learn', copy.learnTitle, copy.tagGuides, copy));
  else if (input.lessons.length) {
    const totalSteps = input.lessons.reduce((sum, lesson) => sum + lesson.steps, 0);
    const doneSteps = input.lessons.reduce((sum, lesson) => sum + Math.min(lesson.completed, lesson.steps), 0);
    cards.push({
      key: 'learn', title: copy.learnTitle, tag: copy.tagGuides, big: `${pct(doneSteps, totalSteps)}%`, delta: '', sub: copy.learnSub,
      foot: fill(copy.learnListLimit, { limit: LEARNING_GUIDE_PREVIEW_LIMIT }), hasData: doneSteps > 0, spark: null,
      rows: input.lessons.slice(0, LEARNING_GUIDE_PREVIEW_LIMIT).map((lesson) => {
        const done = pct(Math.min(lesson.completed, lesson.steps), lesson.steps);
        return { label: lesson.label, percent: done, value: done >= 100 ? '✓' : done > 0 ? `${done}%` : '—' };
      }),
    });
  }

  // Line 4: the alternate website layout's ballot turnout and union panels.
  if (input.votes === null) cards.push(unavailableCard('turnout', copy.turnoutTitle, copy.tagRecent, copy));
  else {
    const turnout = input.votes.filter((item) => item.kind === 'ballot' && item.quorum && item.quorum.quorumTarget > 0);
    cards.push({
      key: 'turnout', title: copy.turnoutTitle, tag: copy.tagRecent, big: turnout.length ? String(turnout.length) : '—', delta: '',
      sub: turnout.length ? copy.turnoutSub : copy.turnoutEmpty, foot: '', hasData: turnout.length > 0, spark: null,
      rows: turnout.length ? turnout.map((item) => {
        const quorum = item.quorum!;
        const share = pct(quorum.totalVotes, quorum.quorumTarget);
        const words = fill(quorum.totalVotes >= quorum.quorumTarget ? copy.turnoutReached : copy.turnoutVotesOf, { votes: quorum.totalVotes, target: quorum.quorumTarget });
        return { label: `${item.title} · ${words}`, percent: Math.min(100, share), value: `${share}%` };
      }) : null,
    });
  }
  cards.push(...unionCards(input.union, copy, locale));

  return { cards, byMetric, builderMetrics: BUILDER_METRICS.filter((metric) => byMetric[metric]) };
}

function zoneDayLabel(value: string, locale: string, zone: string): string {
  const day = zoneDay(value, groupTimeZone(zone)) as string | null;
  if (!day) return '—';
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return mobileScreenFormatter(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, date, 12))).replace(/[  ]/g, ' ');
}

function unionCards(union: UnionStatistics | null, copy: MyReportsCardCopy, locale: string): ReportFigureCard[] {
  const base = (key: string, title: string): ReportFigureCard => ({ key, title, tag: copy.unionTag, big: '—', delta: '', sub: '', foot: '', hasData: false, rows: null, spark: null });
  const keys: [string, string][] = [['union-monthly', copy.monthlyTitle], ['union-outcomes', copy.outcomesTitle], ['union-chapters', copy.chaptersTitle]];
  if (union === null) return keys.map(([key, title]) => unavailableCard(key, title, copy.unionTag, copy));
  if (union.state !== 'ready') {
    const sub = union.state === 'locked' ? copy.unionLocked : copy.unionUnavailable;
    return keys.map(([key, title]) => ({ ...base(key, title), sub }));
  }
  const withheld = fill(copy.withheld, { floor: union.privacyFloor });
  const monthly = base('union-monthly', copy.monthlyTitle);
  // Ledger 1702: wins and actions are withheld separately, as on the
  // website; a withheld series is left out and named, the other still shows.
  type MonthSeries = { label: string; months: { month: string; count: number }[] };
  const series: MonthSeries[] = [];
  if (!union.wins.withheld) series.push({ label: copy.monthlyWins, months: union.wins.months });
  if (!union.actions.withheld) series.push({ label: copy.monthlyActions, months: union.actions.months });
  const someWithheld = union.wins.withheld || union.actions.withheld;
  if (!series.length) Object.assign(monthly, { sub: copy.monthlySub, foot: withheld });
  else if (series.every((item) => !item.months.length)) Object.assign(monthly, { sub: copy.monthlyEmpty, foot: someWithheld ? withheld : '' });
  else {
    const totals = series.map((item) => ({ label: item.label, total: item.months.reduce((sum, entry) => sum + entry.count, 0) }));
    const months = [...new Set(series.flatMap((item) => item.months.map((entry) => entry.month)))].sort();
    const count = (list: readonly { month: string; count: number }[], month: string) => list.find((item) => item.month === month)?.count ?? 0;
    Object.assign(monthly, {
      big: String(totals[0]!.total), delta: totals.map((item) => `${item.label} ${item.total}`).join(' · '), sub: copy.monthlySub,
      foot: someWithheld ? withheld : '', hasData: totals.some((item) => item.total > 0),
      spark: months.map((month) => ({
        label: monthLabel(month, locale), value: count(series[0]!.months, month),
        valueText: series.map((item) => `${item.label} ${count(item.months, month)}`).join(' · '),
      })),
    });
  }
  const outcomes = base('union-outcomes', copy.outcomesTitle);
  if (union.outcomes.withheld) Object.assign(outcomes, { sub: copy.outcomesSub, foot: withheld });
  else {
    const rows = union.outcomes.rows.filter((row) => row.count > 0);
    const total = rows.reduce((sum, row) => sum + row.count, 0);
    Object.assign(outcomes, total ? {
      big: String(total), sub: copy.outcomesSub, hasData: true,
      rows: rows.map((row) => ({ label: copy.outcomes[row.outcome] ?? copy.outcomes.other, percent: pct(row.count, total), value: String(row.count) })),
    } : { sub: copy.outcomesNone });
  }
  const chapters = base('union-chapters', copy.chaptersTitle);
  if (!union.chapters.rows.length) Object.assign(chapters, { sub: copy.chaptersNone });
  else {
    const max = Math.max(...union.chapters.rows.map((row) => row.members ?? 0), 1);
    const anyWithheld = union.chapters.openCasesWithheld || union.chapters.rows.some((row) => row.members === null);
    Object.assign(chapters, {
      big: String(union.chapters.rows.length), sub: copy.chaptersSub, hasData: true,
      foot: anyWithheld ? fill(copy.chaptersWithheld, { floor: union.privacyFloor }) : '',
      rows: union.chapters.rows.map((row) => ({
        label: `${row.name} · ${fill(copy.chaptersRow, { members: row.members ?? '—', open: union.chapters.openCasesWithheld || row.openCases === null ? '—' : row.openCases })}`,
        percent: pct(row.members ?? 0, max), value: row.members === null ? '—' : String(row.members),
      })),
    });
  }
  return [monthly, outcomes, chapters];
}

// A custom chart redraws a card's real figures in the picked shape; a shape
// the figures cannot honestly fill falls back to the nearest one, as on the
// website. Only actions has a figure per range.
export function materializeCustom(custom: CustomChart, byMetric: BuiltCards['byMetric'], copy: MyReportsCardCopy): ReportFigureCard | null {
  const base = byMetric[custom.metric];
  if (!base) return null;
  let kind: ChartKind = custom.kind;
  if (kind === 'spark' && !base.spark) kind = base.rows ? 'rows' : 'stat';
  if (kind === 'rows' && !base.rows) kind = base.spark ? 'spark' : 'stat';
  let big = base.big;
  let tag = base.tag;
  if (custom.metric === 'actions') {
    if (custom.range === 'recent' && base.big7d != null) { big = base.big7d; tag = copy.tag7d; }
    else if (custom.range !== 'recent' && base.bigYtd != null) { big = base.bigYtd; tag = copy.tagYtd; }
  }
  return {
    key: custom.id, custom: true, title: base.title, tag: `${tag} · ${copy.customTag}`, big, delta: base.delta, sub: copy.customSub, foot: '',
    hasData: custom.metric === 'actions' ? Number(big.replace(/\D/g, '')) > 0 : base.hasData,
    spark: kind === 'spark' ? base.spark : null, rows: kind === 'rows' ? base.rows : null,
  };
}

// The saved layout as the website keeps it (get_my_report_preferences): an
// order of card keys, the hidden keys and the custom charts. Unknown keys
// are kept so the website's own cards keep their places.
export function normalizeLayout(value: unknown): ReportLayout | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []);
  const custom = (Array.isArray(source.custom) ? source.custom : []).flatMap((item): CustomChart[] => {
    if (!item || typeof item !== 'object') return [];
    const chart = item as Record<string, unknown>;
    return typeof chart.id === 'string' && BUILDER_METRICS.includes(chart.metric as BuilderMetric)
      && CHART_KINDS.includes(chart.kind as ChartKind) && CHART_RANGES.includes(chart.range as ChartRange)
      ? [{ id: chart.id, metric: chart.metric as BuilderMetric, kind: chart.kind as ChartKind, range: chart.range as ChartRange }] : [];
  });
  return { order: strings(source.order), hidden: strings(source.hidden), custom };
}

export const EMPTY_LAYOUT: ReportLayout = { order: [], hidden: [], custom: [] };

// The cards in the saved order (a card the order does not name goes last, in
// its built place), split into shown and hidden.
export function arrangeCards(built: BuiltCards, layout: ReportLayout, copy: MyReportsCardCopy) {
  const customCards = layout.custom.flatMap((item) => materializeCustom(item, built.byMetric, copy) ?? []);
  const position = new Map(layout.order.map((key, index) => [key, index]));
  const all = [...built.cards, ...customCards]
    .map((card, index) => ({ card, index }))
    .sort((a, b) => (position.get(a.card.key) ?? 999) - (position.get(b.card.key) ?? 999) || a.index - b.index)
    .map((entry) => entry.card);
  const hidden = new Set(layout.hidden);
  return { all, visible: all.filter((card) => !hidden.has(card.key)), hidden: all.filter((card) => hidden.has(card.key)) };
}

export function moveInLayout(layout: ReportLayout, allKeys: readonly string[], key: string, delta: number): ReportLayout {
  const keys = [...allKeys];
  const index = keys.indexOf(key);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= keys.length) return layout;
  [keys[index], keys[target]] = [keys[target]!, keys[index]!];
  const shown = new Set(keys);
  return { ...layout, order: [...keys, ...layout.order.filter((other) => !shown.has(other))] };
}

export function setHiddenInLayout(layout: ReportLayout, key: string, hide: boolean): ReportLayout {
  const hidden = layout.hidden.filter((other) => other !== key);
  return { ...layout, hidden: hide ? [...hidden, key] : hidden };
}

export function addCustomToLayout(layout: ReportLayout, chart: CustomChart): ReportLayout {
  return { ...layout, custom: [...layout.custom, chart], order: [...layout.order.filter((key) => key !== chart.id), chart.id] };
}

export function removeCustomFromLayout(layout: ReportLayout, id: string): ReportLayout {
  return {
    order: layout.order.filter((key) => key !== id), hidden: layout.hidden.filter((key) => key !== id),
    custom: layout.custom.filter((item) => item.id !== id),
  };
}
