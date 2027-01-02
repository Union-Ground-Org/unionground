import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeadershipHat } from '../lib/leadershipPulse';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import { pulseCount, pulseDate, pulseObject, pulseRows, pulseText, type PulseCard, type PulseCardState, type PulseRow } from '../lib/pulseCatalog';
import { parsePulseActivityRelease } from '../lib/pulseWeeklyActivity';
import { withReadDeadline } from '../lib/readDeadline';
import { CHAPTER_CHART_COPY, CHAPTER_CHART_READS, chapterChartFigures, isChapterChartKey, type ChapterChartKey } from './pulseChapterCharts';
import { meetingTurnoutFigures } from './pulseMeetingTurnout';

export type ReadyPulseKey = 'ready:notice-reach' | 'ready:meeting-night-poll' | 'ready:member-actions' | 'ready:weekly-activity' | 'ready:meeting-turnout' | 'ready:at-a-glance' | ChapterChartKey;
export type LoadedPulseKey = Exclude<ReadyPulseKey, 'ready:at-a-glance'>;
export type ReadyPulseHat = LeadershipHat | 'member' | 'steward';
type ChartCopy = readonly [title: string, period: string, countedFrom: string, notCounted: string];
type Chart = Record<NativeLanguage, ChartCopy> & {
  legacy?: string; group: 'Meetings' | 'Workers' | 'Voice'; category: PulseCard['category'];
};
const CHARTS: Record<ReadyPulseKey, Chart> = {
  'ready:notice-reach': {
    legacy: 'fixed:reach', group: 'Voice', category: 'voice',
    en: ['Notice reach', 'Your three latest eligible notices', 'Reads and eligible recipients for your recent notices.', 'Excludes other publishers, retracted notices, and individual reader names.'],
    es: ['Alcance de los avisos', 'Tus tres últimos avisos elegibles', 'Lecturas y destinatarios elegibles de tus avisos recientes.', 'No incluye avisos de otras personas, avisos retirados ni nombres de lectores.'],
  },
  'ready:meeting-night-poll': {
    legacy: 'fixed:poll', group: 'Meetings', category: 'meetings',
    en: ['Meeting night poll', 'Latest open poll you can read', 'Votes by option in the latest open campaign poll you can read.', 'Excludes individual votes and polls outside this campaign.'],
    es: ['Encuesta sobre la noche de reunión', 'Última encuesta abierta que puedes leer', 'Votos por opción en la última encuesta abierta de la campaña que puedes leer.', 'No incluye votos individuales ni encuestas de otras campañas.'],
  },
  'ready:member-actions': {
    group: 'Workers', category: 'chapter',
    en: ['Worker actions', 'Monthly sign-ups · last 12 completed months', 'Sign-ups to published or closed collective actions in this campaign, by the campaign’s reporting month.', 'Excludes drafts, cancelled actions, organization-wide actions, page views and product analytics. A person can sign up for more than one action.'],
    es: ['Acciones de los trabajadores', 'Inscripciones por mes · últimos 12 meses completos', 'Inscripciones en acciones colectivas publicadas o cerradas de esta campaña, por mes de informe de la campaña.', 'No incluye borradores, acciones canceladas o de toda la organización, visitas a páginas ni análisis de uso. Una persona puede inscribirse en más de una acción.'],
  },
  'ready:weekly-activity': {
    group: 'Voice', category: 'voice',
    en: ['Weekly activity', 'Last complete campaign week', 'Posts, replies and reactions still recorded in the campaign channels you can read. A person can contribute more than one interaction.', 'Excludes direct messages, private channels, conversations linked to issues, deleted posts and task messages.'],
    es: ['Actividad semanal', 'Última semana completa de la campaña', 'Publicaciones, respuestas y reacciones que siguen registradas en los canales de la campaña que puedes leer. Una persona puede aportar más de una interacción.', 'No incluye mensajes directos, canales privados, conversaciones vinculadas a asuntos, publicaciones eliminadas ni mensajes de tareas.'],
  },
  'ready:meeting-turnout': {
    group: 'Meetings', category: 'meetings',
    en: ['Meeting turnout', 'Last four complete campaign months', 'Check-ins and yes RSVPs at completed campaign meetings, grouped by the month in which the meeting began.', 'Excludes cancelled meetings, other campaigns, and RSVPs other than yes. People can attend without an RSVP. Small groups are withheld.'],
    es: ['Asistencia a reuniones', 'Últimos cuatro meses completos de la campaña', 'Registros de asistencia y confirmaciones de las reuniones completadas de la campaña, agrupados por el mes en que comenzó la reunión.', 'No incluye reuniones canceladas, otras campañas ni respuestas distintas de sí. Se puede asistir sin confirmar. Los grupos pequeños se mantienen privados.'],
  },
  'ready:at-a-glance': {
    group: 'Workers', category: 'chapter',
    en: ['At a glance', 'The newest figure of three charts', 'The newest figures of Open and overdue issues, Meeting turnout and worker actions, each counted as in its own chart. Every line names its own day or month.', 'Leaves out survey answers, and does not compare weeks: weekly sign-ups could give a small group away. A figure its own chart hides is hidden here too.'],
    es: ['De un vistazo', 'La cifra más reciente de tres gráficos', 'Las cifras más recientes de Asuntos abiertos y vencidos, Asistencia a reuniones y Acciones de los trabajadores, contadas igual que en cada gráfico. Cada línea indica su día o su mes.', 'No incluye respuestas a encuestas ni compara semanas: las inscripciones por semana podrían delatar a un grupo pequeño. Una cifra que su gráfico oculta también se oculta aquí.'],
  },
  'ready:steward-coverage': { group: 'Workers', category: 'chapter', ...CHAPTER_CHART_COPY['ready:steward-coverage'] },
  'ready:engagement-score': { group: 'Workers', category: 'chapter', ...CHAPTER_CHART_COPY['ready:engagement-score'] },
};
export function isReadyPulseKey(key: string): key is ReadyPulseKey {
  return Object.hasOwn(CHARTS, key);
}
export function readyPulseTitle(key: ReadyPulseKey, language: NativeLanguage) { return CHARTS[key][language][0]; }
export function readyPulseGroup(key: ReadyPulseKey) { return CHARTS[key].group; }
export function readyPulseLegacyKey(key: ReadyPulseKey) { return CHARTS[key].legacy; }

type FigureState = Exclude<PulseCardState, 'not_open'>;
// #13551, 3c: how two charts count once the server counts people. The answer says
// so itself (counts: 'people'); until then the wording above stays true.
const PEOPLE_COUNTED: Readonly<Record<'ready:weekly-activity' | 'ready:meeting-turnout', Readonly<Record<NativeLanguage, string>>>> = {
  'ready:weekly-activity': {
    en: 'People who posted, replied or reacted in the campaign channels you can read, in posts still recorded. Each person counts once in an hour, a day or the week, however often they took part.',
    es: 'Personas que publicaron, respondieron o reaccionaron en los canales de la campaña que puedes leer, en publicaciones que siguen registradas. Cada persona cuenta una vez por hora, por día o en la semana, sin importar cuántas veces participó.',
  },
  'ready:meeting-turnout': {
    en: 'People who checked in, and people who answered yes, at completed campaign meetings, by the month in which the meeting began. Each person counts once a month, however many meetings they came to.',
    es: 'Personas que registraron su asistencia, y personas que respondieron que sí, en las reuniones completadas de la campaña, por el mes en que comenzó la reunión. Cada persona cuenta una vez al mes, sin importar a cuántas reuniones asistió.',
  },
};
const NOTES = {
  en: { calendar_unavailable: 'These months can’t be shown safely because this campaign uses a different calendar from other Pulse charts.', locked: 'Complete the quarterly survey to see these statistics.', loading: 'Checking figures…', missing: 'There are no eligible records to show yet.', nothing: 'There is nothing to show yet, or too few people are behind these figures to show them safely.', withheld: 'These figures are withheld to protect workers’ privacy.', unavailable: 'These figures could not be verified. Refresh to try again.' },
  es: { calendar_unavailable: 'Estos meses no se pueden mostrar de forma segura porque esta campaña usa un calendario distinto al de otros gráficos del Pulso.', locked: 'Completa la encuesta trimestral para ver estas estadísticas.', loading: 'Comprobando las cifras…', missing: 'Todavía no hay registros que cumplan los requisitos.', nothing: 'Todavía no hay nada que mostrar, o hay muy pocas personas detrás de estas cifras para mostrarlas sin riesgo.', withheld: 'Estas cifras están ocultas para proteger la privacidad de los trabajadores.', unavailable: 'No se pudieron verificar estas cifras. Actualiza para volver a intentarlo.' },
};
export function readyPulseCard(key: ReadyPulseKey, language: NativeLanguage, state: FigureState, rows: PulseRow[] = []): PulseCard {
  const [title, period, countedFrom, notCounted] = CHARTS[key][language];
  return {
    id: key, state, category: CHARTS[key].category, title, period, countedFrom, notCounted,
    rows: state === 'ready' ? rows : [], goals: state === 'ready' && (key === 'ready:notice-reach' || key === 'ready:meeting-night-poll'),
    unavailable: state === 'unavailable', message: state === 'ready' ? undefined : NOTES[language][state],
  };
}

function bar(subject: string, value: number, total: number, measure: string, targetMeasure: string): PulseRow[] {
  return [
    { subject, value, measure, label: `${subject} · ${measure}` },
    { subject, value: total, measure: targetMeasure, label: `${subject} · ${targetMeasure}` },
  ];
}

type Client = Pick<SupabaseClient, 'from' | 'rpc'>;
type Answer = { data: unknown; error: unknown };
type Scope = { organizationID: string; chapterID: string; callerID: string; hat: ReadyPulseHat };
const rowID = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_-]{1,120}$/i.test(value);

// These two existing RPCs use the server's active chapter, not a supplied
// chapter argument. Confirm every returned record with the same captured
// session and the screen's scope before using its labels or figures.
async function noticeRows(client: Client, scope: Scope, payload: Record<string, unknown>, language: NativeLanguage, signal: AbortSignal): Promise<PulseRow[] | null> {
  const notices = pulseRows(payload.notices);
  const ids = notices.map((row) => row.id).filter(rowID);
  if (!notices.length || notices.length > 3 || ids.length !== notices.length || new Set(ids).size !== ids.length || signal.aborted) return null;
  // Check chapter notices against the publisher's list. A publisher does not
  // have to belong to the unit or committee receiving their own notice.
  const unchecked = new Set(ids), organizationNotices: string[] = [];
  const seenCursors = new Set<string>();
  let cursor: { p_before_published: string; p_before_id: string } | undefined;
  // Other chapters' notices can push a released ID arbitrarily far down this
  // list. The shared read deadline bounds the whole lookup, not its depth.
  while (unchecked.size && !signal.aborted) {
    const { data, error }: Answer = await client.rpc('list_my_member_notices', { p_limit: 50, ...cursor }).abortSignal(signal);
    const answer = pulseObject(data), published = pulseRows(answer.notices);
    if (error) return null;
    for (const row of published) {
      if (!rowID(row.id) || !unchecked.delete(row.id)) continue;
      if (row.audience === 'organization') organizationNotices.push(row.id);
      else if (row.audience !== 'chapter' || row.chapterId !== scope.chapterID) return null;
    }
    if (!unchecked.size || answer.hasMore !== true) break;
    const last = published.at(-1);
    const publishedAt = pulseDate(last?.publishedAt);
    if (!rowID(last?.id) || !publishedAt || seenCursors.has(last.id)) return null;
    seenCursors.add(last.id);
    cursor = { p_before_published: publishedAt, p_before_id: last.id };
  }
  if (unchecked.size || signal.aborted) return null;
  if (organizationNotices.length) {
    // The publisher list binds chapter rows to globally unique chapter IDs.
    // Organization-wide rows have no chapter ID: check their tenant directly.
    // An active member of the publishing organization is in that audience.
    const { data, error }: Answer = await client.from('member_broadcasts').select('id')
      .eq('organization_id', scope.organizationID).eq('created_by', scope.callerID)
      .eq('audience_scope', 'organization').in('id', organizationNotices).abortSignal(signal);
    if (error || !organizationNotices.every((id) => pulseRows(data).some((row) => row.id === id))) return null;
  }
  const rows: PulseRow[] = [];
  for (const notice of notices) {
    if (notice.state === 'no_eligible_records') continue;
    const subject = pulseText(notice.title), read = pulseCount(notice.read), audience = pulseCount(notice.audience), unread = pulseCount(notice.unread);
    if (notice.state !== 'ready' || !subject.trim() || read === null || audience === null || unread === null || audience <= 0 || read + unread !== audience) return null;
    rows.push(...bar(subject, read, audience, language === 'es' ? 'lecturas' : 'reads', language === 'es' ? 'destinatarios' : 'recipients'));
  }
  return rows;
}

async function pollRows(client: Client, scope: Scope, payload: Record<string, unknown>, language: NativeLanguage, signal: AbortSignal): Promise<PulseRow[] | null> {
  const options = pulseRows(payload.options), total = pulseCount(payload.total);
  if (!rowID(payload.pollId) || options.length < 2 || total === null || total <= 0 || signal.aborted) return null;
  const { data, error }: Answer = await client.from('chapter_channel_polls').select('id')
    .eq('id', payload.pollId).eq('chapter_id', scope.chapterID).abortSignal(signal);
  if (error || !pulseRows(data).some((row) => row.id === payload.pollId)) return null;
  const seen = new Set<string>(), rows: PulseRow[] = [];
  let sum = 0;
  for (const option of options) {
    const subject = pulseText(option.label), votes = pulseCount(option.votes);
    if (!rowID(option.id) || seen.has(option.id) || !subject.trim() || votes === null || votes > total) return null;
    seen.add(option.id);
    sum += votes;
    rows.push(...bar(subject, votes, total, language === 'es' ? 'votos' : 'votes', language === 'es' ? 'total de votos' : 'total votes'));
  }
  return sum === total ? rows : null;
}

function memberActionsCard(scope: Scope, payload: Record<string, unknown>, language: NativeLanguage): PulseCard {
  const card = (state: FigureState, rows?: PulseRow[]) => readyPulseCard('ready:member-actions', language, state, rows);
  const received = pulseRows(payload.rows);
  if (payload.chapterId !== scope.chapterID || !received.length || received.length > 12) return card('unavailable');
  const locale = language === 'es' ? 'es-US' : 'en-US';
  const format = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const rows: PulseRow[] = [];
  let lastMonth = '';
  for (const item of received) {
    const month = pulseText(item.month), value = pulseCount(item.value);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month <= lastMonth || value === null) return card('unavailable');
    // The server sends a calendar month, not a moment. Format its label without shifting it.
    const label = format.format(new Date(`${month}-15T12:00:00Z`));
    rows.push({ label, value });
    lastMonth = month;
  }
  return {
    ...card('ready', rows),
    message: rows.length === 12 ? undefined : language === 'es'
      ? 'Puede que falten meses si la campaña y otros gráficos del Pulso usan calendarios distintos.'
      : 'Months may be left out when the campaign and other Pulse charts count time differently.',
    trend: {
      series: language === 'es' ? 'inscripciones' : 'sign-ups',
      latest: language === 'es' ? 'mes más reciente mostrado' : 'latest month shown',
      marks: rows.map(({ label }) => ({ axis: label.charAt(0).toLocaleUpperCase(locale), name: label, spoken: label })),
    },
  };
}

function weeklyActivityCard(scope: Scope, payload: Record<string, unknown>, language: NativeLanguage): PulseCard {
  const key = 'ready:weekly-activity';
  const release = parsePulseActivityRelease(payload, scope.chapterID);
  if (!release) return readyPulseCard(key, language, 'unavailable');
  const spanish = language === 'es', locale = spanish ? 'es-US' : 'en-US';
  // These are chapter calendar labels supplied by the server. The UTC anchor
  // keeps the dates unchanged on phones in other time zones.
  const weekStart: Intl.DateTimeFormatOptions = { timeZone: 'UTC', month: 'short', day: 'numeric' };
  const date = mobileScreenFormatter(locale, weekStart);
  const period = spanish ? `Semana del ${date.format(release.start)}` : `Week of ${date.format(release.start)}`;
  const card = (rows?: PulseRow[]): PulseCard => ({ ...readyPulseCard(key, language, 'ready', rows), ...(release.people ? { countedFrom: PEOPLE_COUNTED[key][language] } : {}) });
  if (release.granularity === 'hour') return { ...card(), period, activityWeek: release.week };
  if (release.granularity === 'week') {
    const label = release.people ? (spanish ? 'Personas activas en la semana' : 'People active in the week') : spanish ? 'Interacciones en la semana' : 'Interactions in the week';
    return { ...card([{ label, value: release.total }]),
      period, message: spanish ? 'Se muestra el total semanal para proteger la privacidad.' : 'Only the weekly total is shown to protect privacy.' };
  }
  const weekday = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' });
  const byDay = release.people ? (spanish ? 'Las personas se cuentan por día para proteger la privacidad.' : 'People are counted by day to protect privacy.')
    : spanish ? 'Las interacciones se agrupan por día para proteger la privacidad.' : 'Interactions are grouped by day to protect privacy.';
  return { ...card(release.days.map(({ day, count }) => ({ label: weekday.format(day), value: count }))),
    period, message: byDay };
}

/** At a glance is not here: it has no read of its own (pulseGlance.ts). */
export async function loadReadyPulseChart(getClient: () => Client, scope: Scope, key: LoadedPulseKey, language: NativeLanguage, signal: AbortSignal): Promise<PulseCard> {
  const card = (state: FigureState, rows?: PulseRow[]) => readyPulseCard(key, language, state, rows);
  if (signal.aborted) return card('unavailable');
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  const read = controller.signal;
  const request = async () => {
    const client = getClient();
    const notice = key === 'ready:notice-reach';
    const args = { p_chapter_id: scope.chapterID, p_hat: scope.hat };
    const result = key === 'ready:member-actions' ? client.rpc('get_pulse_member_actions', args)
      : key === 'ready:weekly-activity' ? client.rpc('get_pulse_weekly_activity', args)
        : key === 'ready:meeting-turnout' ? client.rpc('get_pulse_meeting_turnout', args)
        : isChapterChartKey(key) ? client.rpc(CHAPTER_CHART_READS[key], args)
        : client.rpc(notice ? 'get_pulse_notice_reach' : 'get_pulse_meeting_poll');
    const { data, error }: Answer = await result.abortSignal(read);
    const payload = pulseObject(data);
    if (error || read.aborted) return card('unavailable');
    // #13551, 3c: these two count people, so "nobody yet" and "too few to show" read the same.
    if ((key === 'ready:weekly-activity' || key === 'ready:meeting-turnout') && ['missing', 'no_eligible_records', 'withheld'].includes(String(payload.state))) return card('nothing');
    if (payload.state === 'missing' || payload.state === 'no_eligible_records') return card('missing');
    if (payload.state === 'withheld') return card('withheld');
    if (key === 'ready:member-actions' && (payload.state === 'locked' || payload.state === 'calendar_unavailable')) return card(payload.state);
    if ((key === 'ready:meeting-turnout' || isChapterChartKey(key)) && payload.state === 'locked') return card('locked');
    if (payload.state !== 'ready') return card('unavailable');
    if (isChapterChartKey(key)) {
      const figures = chapterChartFigures(key, payload, scope.chapterID, language);
      return figures ? { ...card('ready'), ...figures } : card('unavailable');
    }
    if (key === 'ready:member-actions') return memberActionsCard(scope, payload, language);
    if (key === 'ready:weekly-activity') return weeklyActivityCard(scope, payload, language);
    if (key === 'ready:meeting-turnout') {
      const figures = meetingTurnoutFigures(payload, scope.chapterID, language);
      return figures ? { ...card('ready'), ...(payload.counts === 'people' ? { countedFrom: PEOPLE_COUNTED[key][language] } : {}), ...figures, goals: false } : card('unavailable');
    }
    const rows = notice ? await noticeRows(client, scope, payload, language, read)
      : await pollRows(client, scope, payload, language, read);
    if (!rows || read.aborted) return card('unavailable');
    return rows.length ? card('ready', rows) : card('missing');
  };
  try { return await withReadDeadline(request()); }
  catch { controller.abort(); return card('unavailable'); }
  finally { signal.removeEventListener('abort', stop); }
}
