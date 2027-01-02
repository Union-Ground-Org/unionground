import { mobileScreenFormatter } from '../lib/organizationRegionalFormats';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import { pulseCount, pulseRows, pulseText, type PulseCard, type PulseRow } from '../lib/pulseCatalog';

// #13551: Steward coverage and Engagement score.
// The server decides who may open each chart and which figures may be shown.
// This file checks that an answer is complete and for the open chapter, and
// puts it in the Pulse card frame. An answer that cannot be checked shows no
// figures.
export const CHAPTER_CHART_READS = {
  'ready:steward-coverage': 'get_pulse_steward_coverage',
  'ready:engagement-score': 'get_pulse_engagement_score',
} as const;
export type ChapterChartKey = keyof typeof CHAPTER_CHART_READS;
export const isChapterChartKey = (key: string): key is ChapterChartKey => Object.hasOwn(CHAPTER_CHART_READS, key);

type ChartCopy = readonly [title: string, period: string, countedFrom: string, notCounted: string];
export const CHAPTER_CHART_COPY: Readonly<Record<ChapterChartKey, Readonly<Record<NativeLanguage, ChartCopy>>>> = {
  'ready:steward-coverage': {
    en: ['Committee coverage', 'Worksites with a committee member today', 'The worksites registered for this campaign. A worksite is covered when at least one committee member with a current assignment is assigned to it by name.', 'Leaves out worksites with a small group of workers, units that are not worksites, committees, and committee members who cover the whole campaign without a worksite of their own.'],
    es: ['Cobertura de miembros del comité', 'Centros de trabajo con un miembro del comité hoy', 'Los centros de trabajo registrados de esta campaña. Un centro está cubierto cuando tiene asignado por nombre al menos un miembro del comité con una asignación vigente.', 'No incluye los centros con un grupo pequeño de trabajadores, las unidades que no son centros de trabajo, los comités ni a los miembros del comité que cubren toda la campaña sin un centro propio.'],
  },
  'ready:engagement-score': {
    en: ['Engagement score', '180 days to the end of last month', 'The same score as Analytics on the website: meeting check-ins, questions and replies, RSVPs, votes, surveys and recorded contacts over 180 days, each with a limit and a weight, averaged over the campaign’s active workers. The most possible is 100.', 'Does not count sign-ins, page views, issues or messages, and shows no person’s score. It does not say why the score moved, and a small campaign’s score is hidden. A month’s score is worked out once and does not change afterwards.'],
    es: ['Índice de participación', '180 días hasta el final del mes pasado', 'El mismo índice que Analítica en el sitio web: asistencias a reuniones, preguntas y respuestas, confirmaciones, votos, encuestas y contactos registrados en 180 días, cada uno con un límite y un peso, en promedio entre los trabajadores activos de la campaña. El máximo es 100.', 'No cuenta inicios de sesión, visitas a páginas, asuntos ni mensajes, y no muestra el índice de ninguna persona. No explica por qué cambió, y el de una campaña pequeña se oculta. El índice de un mes se calcula una vez y después no cambia.'],
  },
};

const KINDS: Readonly<Record<string, Readonly<Record<NativeLanguage, string>>>> = {
  meeting_check_in: { en: 'Meeting check-ins', es: 'Asistencias a reuniones' },
  event_rsvp: { en: 'RSVPs', es: 'Confirmaciones de asistencia' },
  poll_vote: { en: 'Votes in polls and votes', es: 'Votos en encuestas rápidas y votaciones' },
  survey_response: { en: 'Surveys sent in', es: 'Encuestas enviadas' },
  qa_contribution: { en: 'Worker questions and replies', es: 'Preguntas y respuestas de trabajadores' },
  authorized_contact: { en: 'Contacts logged by a committee member', es: 'Contactos anotados por un miembro del comité' },
};
const KIND_COUNT = 6;
const WORDS = {
  en: {
    numbersHidden: 'The number of committee members at each worksite is hidden to protect a small group.', partsHidden: 'What makes up the score is hidden to protect a small group.',
    covered: 'Has a committee member', uncovered: 'No committee member', worksites: (total: number) => total === 1 ? 'of 1 worksite' : `of ${total} worksites`,
    ofHundred: 'of 100', points: 'points', most: 'most possible', range: (from: string, to: string) => `${from} to ${to}`,
  },
  es: {
    numbersHidden: 'El número de miembros del comité en cada centro está oculto para proteger a un grupo pequeño.', partsHidden: 'Lo que forma el índice está oculto para proteger a un grupo pequeño.',
    covered: 'Tiene miembro del comité', uncovered: 'Sin miembro del comité', worksites: (total: number) => total === 1 ? 'de 1 centro' : `de ${total} centros`,
    ofHundred: 'de 100', points: 'puntos', most: 'máximo posible', range: (from: string, to: string) => `Del ${from} al ${to}`,
  },
} as const;

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// Calendar days the server names, not moments: the fixed UTC anchor
// keeps them unshifted on a phone in any time zone. The screen formatter writes
// Spanish day first on an iPhone too (record 15626).
function named(day: string, language: NativeLanguage, options: Intl.DateTimeFormatOptions): string {
  return mobileScreenFormatter(language === 'es' ? 'es' : 'en-US', { ...options, timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
}
/** A score or its parts: whole points (#15725), never negative, never over the limit. */
function points(value: unknown, most: number): number | null {
  const number = typeof value === 'number' ? value : NaN;
  return Number.isInteger(number) && number >= 0 && number <= most ? number : null;
}

type Figures = Partial<PulseCard> & Pick<PulseCard, 'rows'>;
function coverageFigures(payload: Record<string, unknown>, language: NativeLanguage): Figures | null {
  const words = WORDS[language], total = pulseCount(payload.total), covered = pulseCount(payload.covered);
  const sites = pulseRows(payload.rows);
  if (total === null || covered === null || total < 1 || sites.length !== total) return null;
  const read = sites.map((site) => ({ label: pulseText(site.worksite), covered: site.covered, stewards: site.stewards === undefined ? null : pulseCount(site.stewards) }));
  if (read.some((site) => !site.label.trim() || typeof site.covered !== 'boolean' || (site.stewards !== null && (site.stewards > 0) !== site.covered))
    || read.filter((site) => site.covered).length !== covered) return null;
  const numbers = read.every((site) => site.stewards !== null);
  return {
    hero: { figure: String(covered), name: words.worksites(total) },
    // Names people gave their worksites: shown as written, never translated.
    rows: read.map((site) => numbers ? { label: site.label, asWritten: true, value: site.stewards! } : { label: site.label, asWritten: true, value: 0, words: site.covered ? words.covered : words.uncovered }),
    message: numbers ? undefined : words.numbersHidden,
  };
}

function scoreFigures(payload: Record<string, unknown>, language: NativeLanguage): Figures | null {
  const words = WORDS[language], score = points(payload.score, 100);
  const first = pulseText(payload.firstDay), last = pulseText(payload.lastDay);
  if (score === null || payload.days !== 180 || !DAY.test(first) || !DAY.test(last) || first >= last) return null;
  const hero = { figure: String(score), name: words.ofHundred };
  const long: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric', year: 'numeric' };
  const period = words.range(named(first, language, long), named(last, language, long));
  if (payload.parts === null) return { hero, period, rows: [], message: words.partsHidden };
  const parts = pulseRows(payload.parts), rows: PulseRow[] = [];
  let most = 0;
  for (const part of parts) {
    const subject = KINDS[pulseText(part.kind)]?.[language], limit = pulseCount(part.most), value = points(part.points, limit ?? -1);
    if (!subject || limit === null || value === null || rows.some((row) => row.subject === subject)) return null;
    most += limit;
    rows.push({ subject, value, measure: words.points, label: `${subject} · ${words.points}` }, { subject, value: limit, measure: words.most, label: `${subject} · ${words.most}` });
  }
  return parts.length === KIND_COUNT && most === 100 ? { hero, period, rows, goals: true } : null;
}

/** The figures of a ready answer for this chapter, or null when it cannot be checked. */
export function chapterChartFigures(key: ChapterChartKey, payload: Record<string, unknown>, chapterID: string, language: NativeLanguage): Figures | null {
  if (payload.state !== 'ready' || payload.chapterId !== chapterID) return null;
  if (key === 'ready:steward-coverage') return coverageFigures(payload, language);
  return scoreFigures(payload, language);
}
