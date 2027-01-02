// UX-UG-NATIVE-STAFF-DESKS-POLISH-BATCH-20261111 (#8302): the Home
// desk card speaks the saved member language on both phones, for every role,
// while the role check and the desk it opens stay the same.
import { createElement as h, type ReactNode } from 'react';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as { renderToStaticMarkup: (node: ReactNode) => string };
const state = vi.hoisted(() => ({ platform: 'ios', language: 'en' as 'en' | 'es', role: 'steward', push: [] as string[] }));
type Props = { children?: ReactNode; accessibilityLabel?: string; accessibilityHint?: string; onPress?: () => void };
vi.mock('react-native', () => {
  const Host = ({ children, accessibilityLabel, accessibilityHint, onPress }: Props) => {
    onPress?.();
    return h('div', { 'aria-label': accessibilityLabel, 'data-hint': accessibilityHint }, children);
  };
  return {
    Platform: { get OS() { return state.platform; } }, StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
    View: Host, Text: Host, Pressable: (props: Props & { style?: unknown }) => Host(props),
    // The card's whole-word fit reads the system text size (#14829).
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: (href: string) => { state.push.push(href); } }) }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../theme/ThemeProvider', async () => {
  const { resolveTheme } = await import('../../theme/tokens');
  return { useTheme: () => resolveTheme() };
});
vi.mock('../../state/AppProvider', () => ({
  useApp: () => ({
    memberLanguage: state.language, mode: 'authenticated', sessionRestricted: false, chosenStaffRole: null,
    authorizedRoles: [state.role], chapterRoles: [state.role], organizationRoles: [state.role],
  }),
}));
import { LIVE_STAFF_DESK_NAMES, type LiveStaffRole } from '../../lib/hatFunctions';
import { StaffDeskHomeCard, deskCardEyebrow, staffDeskCardCopy } from './StaffDeskHomeCard';

// #15032: eyebrow null where the kicker would repeat the title.
const SPANISH: Record<string, { eyebrow: string | null; title: string; line: string }> = {
  steward: { eyebrow: null, title: 'Escritorio del comité', line: 'Tus asuntos asignados, solicitudes de trabajadores, reuniones individuales y formularios por revisar.' },
  coordinator: { eyebrow: 'ESCRITORIO DE LÍDER DE CAMPAÑA', title: 'Cola de asuntos', line: 'Los asuntos de la campaña y sus plazos.' },
  advisor: { eyebrow: 'ESCRITORIO DE ASESORÍA', title: 'Salud de la campaña', line: 'Participación, carga de trabajo y riesgo en toda la campaña.' },
  admin: { eyebrow: 'ESCRITORIO DE ADMINISTRACIÓN', title: 'Administración del espacio de trabajo', line: 'Consulta los servicios conectados de tu campaña y su configuración.' },
  vp: { eyebrow: 'ESCRITORIO DE PRESIDENCIA', title: 'Resumen de liderazgo', line: 'Tendencia, asuntos que requieren atención, lista de liderazgo y agenda.' },
};

describe.each(['ios', 'android'])('Home staff desk card on %s', (platform) => {
  it.each(Object.keys(SPANISH))('words the %s desk in Spanish and still opens that desk', (role) => {
    Object.assign(state, { platform, language: 'es', role, push: [] });
    const html = renderToStaticMarkup(h(StaffDeskHomeCard));
    const copy = SPANISH[role]!;
    for (const text of [copy.eyebrow, copy.title, copy.line, 'Abre tu escritorio.']) if (text) expect(html).toContain(text);
    expect(html).toContain(`aria-label="${[copy.eyebrow, copy.title, copy.line].filter(Boolean).join('. ')}"`);
    // The desk is named once: no capital kicker repeats the title.
    if (!copy.eyebrow) expect(html).not.toContain(copy.title.toLocaleUpperCase('es'));
    expect(html).not.toContain(' DESK');
    expect(state.push).toEqual([`/feature/${role}`]);
  });

  it('keeps the English card for an English worker', () => {
    Object.assign(state, { platform, language: 'en', role: 'steward', push: [] });
    const html = renderToStaticMarkup(h(StaffDeskHomeCard));
    for (const text of ['Committee desk', 'Your caseload, worker requests, one-on-ones and forms to review.', 'Opens your desk.']) expect(html).toContain(text);
  });
});

// #15104: the kicker and title are compared as a reader sees them, and every
// staff role is walked in both languages, so a catalogue edit cannot bring a
// repeated desk name back on a role no test above lists.
describe('Home staff desk card kicker', () => {
  const asRead = (text: string, locale: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase(locale);
  const roles: LiveStaffRole[] = ['steward', 'coordinator', 'advisor', 'admin', 'vp'];
  it('walks every staff role the desk catalogue names', () => {
    expect([...roles].sort()).toEqual(Object.keys(LIVE_STAFF_DESK_NAMES).filter((role) => role !== 'organizer').sort());
  });
  it.each<['en' | 'es', string]>([['en', 'en-US'], ['es', 'es-US']])('never shows a kicker that repeats the title, for every staff role (%s)', (language, locale) => {
    for (const role of roles) {
      const { eyebrow, title, line } = staffDeskCardCopy(role, language, locale);
      expect(title.trim(), role).not.toBe('');
      expect(line.trim(), role).not.toBe('');
      if (eyebrow) expect(asRead(eyebrow, locale), role).not.toBe(asRead(title, locale));
    }
  });

  it('treats a decomposed accent, a non-breaking space and a stray space as the same words', () => {
    expect(deskCardEyebrow('ESCRITORIO DE ASESORI\u0301A', 'Escritorio de asesoría', 'es')).toBeNull();
    expect(deskCardEyebrow('ADVISOR\u00a0DESK ', 'Advisor desk', 'en')).toBeNull();
    expect(deskCardEyebrow(' REGIONAL  DESK', 'Regional desk', 'en')).toBeNull();
    expect(deskCardEyebrow('ADMIN DESK', 'Campaign administration', 'en')).toBe('ADMIN DESK');
  });
});
