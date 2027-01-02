import type { NativeLanguage } from '../lib/nativeUiCopy';
import type { PulseCard, PulseRow } from '../lib/pulseCatalog';
import { readyPulseCard } from './pulseReadyCharts';

// #13551, chart 10: At a glance puts the newest figure of three other Pulse
// charts on one card. It has no read of its own: it is drawn from the very
// cards the screen loaded for those charts, so a figure here is always the one
// its own card shows. One that is loading, hidden, missing or not loaded is
// said in words, never as 0. A 0 is a counted zero.
export type GlancePartKey = 'ready:open-overdue' | 'ready:meeting-turnout' | 'ready:member-actions';
export const GLANCE_PARTS: readonly GlancePartKey[] = ['ready:open-overdue', 'ready:meeting-turnout', 'ready:member-actions'];
/** Each chart's card, or how its read stands while there is none. */
export type GlanceCards = Readonly<Record<GlancePartKey, PulseCard | 'loading' | 'unavailable'>>;

const COPY = {
  en: {
    open: 'Workers with an open issue', attended: 'Meeting check-ins', going: 'Yes RSVPs', actions: 'Action sign-ups', today: 'today',
    loading: 'Loading', missing: 'None yet', nothing: 'None yet, or hidden', notOpen: 'Not available', failed: 'Didn’t load',
    hidden: 'Hidden to protect a small group.', failedNote: 'Some figures didn’t load. Refresh to try again.',
  },
  es: {
    open: 'Trabajadores con un asunto abierto', attended: 'Asistencias a reuniones', going: 'Confirmaciones de asistencia', actions: 'Inscripciones en acciones', today: 'hoy',
    loading: 'Cargando', missing: 'Todavía no hay', nothing: 'Todavía no hay, o está oculto', notOpen: 'No disponible', failed: 'No se cargó',
    hidden: 'Oculto para proteger a un grupo pequeño.', failedNote: 'Algunas cifras no se cargaron. Actualiza para volver a intentarlo.',
  },
};

export function glanceCard(cards: GlanceCards, language: NativeLanguage): PulseCard {
  const copy = COPY[language];
  const parts = GLANCE_PARTS.map((key) => { const card = cards[key]; return typeof card === 'string' ? { state: card, card: null } : { state: card.state ?? 'unavailable', card }; });
  const all = (state: string) => parts.every((part) => part.state === state);
  if (parts.some(({ state }) => state === 'locked')) return readyPulseCard('ready:at-a-glance', language, 'locked');
  if (all('loading') || all('unavailable')) return readyPulseCard('ready:at-a-glance', language, all('loading') ? 'loading' : 'unavailable');
  const [open, turnout, actions] = parts as [Part, Part, Part];
  const line = ({ state, card }: Part, name: string, figure: (card: PulseCard) => number | undefined, when?: string): PulseRow => {
    if (state === 'withheld') return { label: name, value: 0, hidden: true };
    const value = state === 'ready' && card ? figure(card) : undefined;
    // Each figure names its own time: "Action sign-ups · November 2026".
    if (value !== undefined) return { label: when ? `${name} · ${when}` : name, value };
    return { label: name, value: 0, words: copy[state === 'loading' || state === 'missing' || state === 'nothing' ? state : state === 'calendar_unavailable' || state === 'not_open' ? 'notOpen' : 'failed'] };
  };
  const month = ({ card }: Part) => card?.trend?.marks.at(-1)?.spoken;
  const rows = [
    line(open, copy.open, (card) => card.rows[0]?.value, copy.today),
    line(turnout, turnout.card?.trend?.series ?? copy.attended, (card) => card.rows.at(-1)?.value, month(turnout)),
    line(turnout, turnout.card?.comparison?.label ?? copy.going, (card) => card.comparison?.values.at(-1), month(turnout)),
    line(actions, copy.actions, (card) => card.rows.at(-1)?.value, month(actions)),
  ];
  const message = [
    rows.some(({ hidden }) => hidden) && copy.hidden,
    parts.some(({ state }) => state === 'unavailable') && copy.failedNote,
  ].filter(Boolean).join(' ');
  return { ...readyPulseCard('ready:at-a-glance', language, 'ready', rows), separateMeasures: true, message: message || undefined };
}
type Part = { state: NonNullable<PulseCard['state']>; card: PulseCard | null };
