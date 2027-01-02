// @vitest-environment jsdom
import { act, cloneElement, createElement as h, type ReactElement } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeUiText } from '../lib/nativeUiCopy';
import palette from '../theme/palette.json';
import type * as CampaignRegistryModule from '../services/campaignRegistry';

import { stubPlainRequire } from '../testing/plainRequire';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { buildNativeQaActor, qaText } from '../lib/mi1QaShared';

const port = vi.hoisted(() => ({ chapter: 'chapter-a', language: 'en' as 'en' | 'es', grant: false, proof: 'current' as 'current' | 'unavailable',
  auth: null as Promise<void> | null, read: null as Promise<void> | null, write: null as Promise<void> | null,
  reads: [] as string[], writes: 0, rpc: vi.fn(), filters: [] as string[],
}));
function app() { const value = { mode: 'authenticated', session: { user: { id: 'person-a' }, access_token: 'fixture-a' },
  organizationID: 'org-a', dashboard: { member: { id: 'person-a', chapterID: port.chapter, language: port.language } },
  chapterMemberships: [{ chapterID: port.chapter, organizationID: 'org-a', selected: true }], authorizedRoles: ['admin'], chapterRoles: ['admin'],
  organizationRoles: port.grant ? ['coordinator'] : [], chosenStaffRole: 'admin', memberLanguage: port.language, resumeDraftReads: { dashboard: true, memberships: true, staff: true } };
  syncResumeDraftContext(value); return value; }
const client = { rpc: (name: string, args?: Record<string, unknown>) => name === 'get_group_time_zones'
  ? Promise.resolve({ data: { released: false }, error: null }) : port.rpc(name, args) };
async function read(label: string) { port.reads.push(label); if (port.read) await port.read; }
const campaign = (state: 'draft' | 'closed', title: string) => ({ id: title, kind: 'ballot' as const, state, titleEn: title, scope: 'chapter' as const, closesAt: null, optionCount: 2, quorumTarget: 25 });
// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// #13433: Be heard draws the chapter desk's Pareto chart (react-native-svg).
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useIsFocused: () => true, useNavigation: () => ({ setOptions: vi.fn() }) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/attachments', () => ({ pickAuthorizedDocument: vi.fn() }));
vi.mock('../services/privateFileAccess', () => ({ PrivateFileError: class extends Error {}, requestPrivateFileInspection: vi.fn(), downloadPrivateObjectToFile: vi.fn(), privateFileApiOrigin: () => 'https://portal-test.invalid' }));
vi.mock('../lib/pulseFigures', () => ({ NativeStepUpPrompt: () => null }));
vi.mock('../components/SignaturePad', () => ({ SignaturePad: () => null }));
vi.mock('../services/unitSettings', () => ({ loadNativeUnitSettings: vi.fn(), loadNativeUnitEditor: vi.fn(), saveNativeUnitWorkload: vi.fn(), saveNativeUnitOverrides: vi.fn(), saveNativeChapterUnitSettings: vi.fn() }));
vi.mock('../state/AppProvider', () => ({ useApp: app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn(), warning: vi.fn() } }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => client,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => client, 'person-a'),
    check: async () => { const auth = port.auth; if (auth) await auth; return port.proof; } }) }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({ onScrollProgress: () => {} }) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
vi.mock('../services/livedIn', () => ({ loadMobileStewardAppointmentsDesk: async () => {
  await read('hours'); return { availability: { timezone: 'America/New_York', accepting: false, windows: [], blackouts: [], minNoticeMinutes: 240 } };
} }));
vi.mock('../services/campaignRegistry', async original => ({ ...await original<typeof CampaignRegistryModule>(),
  loadCampaignRegistryPage: async (filter: string) => { port.filters.push(filter); await read('campaigns'); return { campaigns: [campaign(filter === 'closed' ? 'closed' : 'draft', filter === 'closed' ? 'Closed page' : 'Original draft')], counts: { all: 1, draft: 1, open: 0, closed: 1 }, nextCursor: null, canManageChapter: false, canManageUnion: false }; },
  changeCampaign: async () => { port.writes++; if (port.write) await port.write; },
}));
import { AppointmentHoursCard } from './AppointmentHoursCard';
import { LiveCampaignsScreen } from './LiveFeatureScreens';
import { AppointmentBookingCard } from './AppointmentBookingCard';
import { ScheduleMeetingCard } from './ScheduleMeetingCard';
import { MemberQaScreen } from './mi1/MemberQaScreen';


afterAll(stubPlainRequire({ 'expo-crypto': { getRandomBytes: (count: number) => Uint8Array.from({ length: count }, (_, i) => i + 1) } }));
let view: Rendered | null = null;
const releases = new Set<() => void>();
function held() { let release = () => {}; const promise = new Promise<void>(resolve => { release = resolve; }); releases.add(release); return { promise, release }; }
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
function actor() { return buildNativeQaActor({ userId: 'person-a', organizationId: 'org-a', chapterId: port.chapter, authenticated: true, mfaSatisfied: true }); }
beforeEach(() => {
  Object.assign(port, { chapter: 'chapter-a', language: 'en', grant: false, proof: 'current', auth: null, read: null, write: null, reads: [], writes: 0, filters: [] });
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-20T16:00:00Z'));
  port.rpc.mockReset(); port.rpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
    if (name === 'get_bookable_stewards') return { data: [{ id: 'steward-a', name: 'Rae Fixture' }], error: null };
    if (name === 'get_appointment_slots') return { data: { slots: [{ startsAt: '2026-11-24T14:00:00Z', stewardCount: 1 }] }, error: null };
    if (name === 'search_member_qa_questions' || name === 'list_member_qa_questions') {
      const label = String(args.p_query || 'initial'); await read(label);
      return { data: [{ id: '11111111-1111-4111-8111-111111111111', title: label + ' result', body: 'A question body', status: 'open', replies: [] }], error: null };
    }
    if (name === 'get_member_qa_question') return { data: { id: args.p_question_id, title: 'Accepted question', body: 'A question body', status: 'open', replies: [] }, error: null };
    port.writes++; if (port.write) await port.write;
    return { data: { id: args.p_id ?? 'saved-booking', windows: 1 }, error: null };
  });
  vi.spyOn(Alert, 'alert').mockImplementation((...args: unknown[]) => {
    const buttons = args[2]; if (!Array.isArray(buttons)) return;
    const last: unknown = buttons.at(-1); const action: unknown = last && typeof last === 'object' ? Reflect.get(last, 'onPress') : null;
    if (typeof action === 'function') action();
  });
});
afterEach(async () => { await act(async () => { for (const release of releases) release(); }); releases.clear(); await view?.unmount(); view = null;
  syncResumeDraftContext({ ...app(), mode: 'signed-out', session: null }); vi.restoreAllMocks(); vi.useRealTimers(); setPlatform('ios'); });

it.each<[
  'ios' | 'android', 'en' | 'es', 'en-US' | 'es-US', string, string, string, string, string,
]>([
  ['ios', 'en', 'en-US', 'Book a time', 'Location, room, or meeting link',
    'Up to 300 characters. Pasted text beyond the limit is cut.', '240 of 300 characters', 'Limit reached: 300 characters.'],
  ['android', 'es', 'es-US', 'Reservar una hora', 'Lugar, sala o enlace de la reunión',
    'Hasta 300 caracteres. Si pegas más, se recorta lo que sobra.', '240 de 300 caracteres', 'Llegó al límite de 300 caracteres.'],
])('explains the one-on-one location limit before typing on %s (%s)', async (platform, language, locale, open, label, hint, near, full) => {
  setPlatform(platform);
  port.language = language;
  const { container } = view = await render(h(AppointmentBookingCard, { t: nativeUiText(language), locale, onBooked: vi.fn() }));
  await press(getExposed(container, open));
  await settle();
  const place = getExposed(container, label);
  expect(place.getAttribute('aria-description')).toBe(hint);
  expect(container.textContent).toContain(hint);
  expect(place.getAttribute('maxlength')).toBe('300');
  expect(container.textContent).not.toContain(near);
  await type(place, 'a'.repeat(240));
  expect(container.textContent).toContain(near);
  await type(place, 'a'.repeat(300));
  expect(getExposed(container, full).getAttribute('role')).toBe('alert');
});

describe.each(['ios', 'android'] as const)('continuation classes on %s', platform => {
  it('keeps the selected campaign filter after an earlier transition settles', async () => {
    setPlatform(platform); view = await render(h(LiveCampaignsScreen)); await settle();
    const write = held(); port.write = write.promise;
    await press(getExposed(view.container, 'Publish Original draft')); await settle(); expect(port.writes).toBe(1);
    await press(getExposed(view.container, 'Closed 1')); await settle(); expect(view.container.textContent).toContain('Closed page');
    const reads = port.filters.length; await act(async () => write.release()); await settle();
    expect(port.filters).toHaveLength(reads); expect(view.container.textContent).toContain('Closed page');
    expect(view.container.textContent).not.toContain('Original draft');
  });
  it.each(['hours', 'campaigns'] as const)('%s acknowledgement cannot invalidate the replacement grant load', async family => {
    setPlatform(platform); const element = family === 'hours' ? h(AppointmentHoursCard, { t: nativeUiText('en') }) : h(LiveCampaignsScreen);
    view = await render(element); await settle();
    if (family === 'hours') { await press(getExposed(view.container, 'Set booking hours')); await press(getExposed(view.container, 'Add hours')); }
    const write = held(); port.write = write.promise;
    await press(getExposed(view.container, family === 'hours' ? 'Save hours' : 'Publish Original draft')); await settle(); expect(port.writes).toBe(1);
    const next = held(); port.read = next.promise; port.grant = true;
    await view.rerender(cloneElement(element)); await settle(); const reads = port.reads.length;
    await act(async () => write.release()); await settle(); expect(port.reads).toHaveLength(reads);
    await act(async () => next.release()); await settle();
    expect(view.container.textContent).not.toContain(family === 'hours' ? 'Loading your booking hours' : 'Loading campaigns');
    expect(view.container.textContent).toContain(family === 'hours' ? 'Paused' : 'Original draft');
  });
  it.each(['search', 'workspace'] as const)('Q&A retires the pre-Auth %s read before it can allocate another generation', async kind => {
    setPlatform(platform); const element = () => h(MemberQaScreen, { actor: actor(), live: true });
    view = await render(element()); await settle();
    const auth = held(); port.auth = auth.promise;
    await type(view.container.querySelector('input[aria-label="Search questions"]')!, 'pay');
    await press(view.container.querySelector('[role="button"][aria-label="Search questions"]')!); await settle();
    port.auth = null; const next = held(); port.read = next.promise;
    if (kind === 'workspace') { port.chapter = 'chapter-b'; await view.rerender(element()); }
    else { await type(view.container.querySelector('input[aria-label="Search questions"]')!, 'safety'); await press(view.container.querySelector('[role="button"][aria-label="Search questions"]')!); }
    await settle(); const reads = port.reads.length;
    await act(async () => auth.release()); await settle(); expect(port.reads).toHaveLength(reads);
    await act(async () => next.release()); await settle();
    expect(view.container.textContent).toContain(kind === 'search' ? 'safety result' : 'initial result');
    expect(view.container.textContent).not.toContain('pay result');
  });
  // #12782 (audit android-member-163, android-vp-340): the page's own first load
  // drew a spinner inside Search although nothing was searched.
  it('Q&A Search shows busy only for a search the person started', async () => {
    setPlatform(platform);
    const searchBusy = () => view!.container.querySelector('[role="button"][aria-label="Search questions"]')!.getAttribute('aria-busy');
    const first = held(); port.read = first.promise;
    view = await render(h(MemberQaScreen, { actor: actor(), live: true })); await settle();
    expect(port.reads).toContain('initial');
    expect(searchBusy()).not.toBe('true');
    // #12802 (audit ios-steward-380): the list says it is loading, not a page that ends at the composer.
    expect(view.container.textContent).toContain('Loading questions…');
    port.read = null; await act(async () => first.release()); await settle();
    expect(view.container.textContent).toContain('initial result');
    expect(view.container.textContent).not.toContain('Loading questions…');

    const search = held(); port.read = search.promise;
    await type(view.container.querySelector('input[aria-label="Search questions"]')!, 'pay');
    await press(view.container.querySelector('[role="button"][aria-label="Search questions"]')!); await settle();
    expect(searchBusy()).toBe('true');
    port.read = null; await act(async () => search.release()); await settle();
    expect(searchBusy()).not.toBe('true');
    expect(view.container.textContent).toContain('pay result');
  });
  // #9462 (M2-17): a failed post said questions "could not be loaded".
  it.each(['lost reply', 'rejected call'])('Q&A post that fails by %s says the save was not confirmed', async kind => {
    setPlatform(platform); const base = port.rpc.getMockImplementation() as (name: string, args?: Record<string, unknown>) => Promise<unknown>;
    port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name !== 'ask_member_qa_question') return base(name, args);
      if (kind === 'rejected call') throw new Error('adapter fault'); return { data: null, error: { message: 'Failed to fetch' } };
    });
    view = await render(h(MemberQaScreen, { actor: actor(), live: true })); await settle();
    await type(getExposed(view.container, qaText('en', 'titleLabel')), 'A question that fails');
    await type(getExposed(view.container, qaText('en', 'bodyLabel')), 'Details for this question that fails.');
    await press(getExposed(view.container, qaText('en', 'post'))); await settle();
    expect(view.container.textContent).toContain(qaText('en', 'writeUnconfirmed'));
    expect(view.container.textContent).not.toContain(qaText('en', 'unavailable'));
  });
  it('Q&A post-write reread uses the current search rather than its submitting render', async () => {
    setPlatform(platform); view = await render(h(MemberQaScreen, { actor: actor(), live: true })); await settle();
    await type(getExposed(view.container, qaText('en', 'titleLabel')), 'An accepted question');
    await type(getExposed(view.container, qaText('en', 'bodyLabel')), 'Details for this accepted question.');
    const write = held(); port.write = write.promise;
    await press(getExposed(view.container, qaText('en', 'post'))); await settle();
    await type(view.container.querySelector('input[aria-label="Search questions"]')!, 'safety');
    await press(view.container.querySelector('[role="button"][aria-label="Search questions"]')!); await settle();
    expect(port.reads.at(-1)).toBe('safety'); await act(async () => write.release()); await settle();
    expect(port.reads.at(-1)).toBe('safety'); expect(port.writes).toBe(1);
  });
  it.each(['booking', 'meeting'].flatMap(family => ['success', 'failed', 'throws', 'retired-auth', 'retired-read'].map(path => [family, path] as const)))('%s read-only recovery: %s', async (family, path) => {
    setPlatform(platform); let confirmed = path !== 'failed' && path !== 'throws'; const reload = vi.fn(async () => { await read('parent'); if (!confirmed && path === 'throws') throw new Error('List read failed'); return confirmed; });
    const element: ReactElement = family === 'booking' ? h(AppointmentBookingCard, { t: nativeUiText('en'), locale: 'en-US', onBooked: reload }) : h(ScheduleMeetingCard, { onScheduled: reload });
    view = await render(element); await settle();
    if (family === 'booking') {
      await press(getExposed(view.container, 'Book a time')); await settle(); await press(getExposed(view.container, 'Office hours')); await settle();
      await press(getExposed(view.container, '9:00 AM ET')); await type(getExposed(view.container, 'Location, room, or meeting link'), 'Hall A');
    } else {
      await press(getExposed(view.container, 'Schedule a meeting')); await type(getExposed(view.container, 'Meeting title'), 'A saved meeting');
      await type(getExposed(view.container, 'Location, room, or meeting link'), 'Hall A'); await type(getExposed(view.container, 'What the meeting is about'), 'Plan together.');
    }
    port.proof = 'unavailable'; await press(getExposed(view.container, family === 'booking' ? 'Confirm booking' : 'Schedule meeting')); await settle();
    expect(port.writes).toBe(1); expect(reload).not.toHaveBeenCalled(); expect(exposedNames(view.container)).toContain('Refresh');
    await press(getExposed(view.container, 'Refresh')); await settle(); expect(reload).not.toHaveBeenCalled(); expect(exposedNames(view.container)).toContain('Refresh');
    port.proof = 'current'; const next = held(); port.read = next.promise;
    if (path === 'retired-auth') {
      const auth = held(); port.auth = auth.promise; await press(getExposed(view.container, 'Refresh')); await settle();
      port.grant = true; await view.rerender(cloneElement(element)); await settle();
      await act(async () => auth.release()); await settle(); expect(reload).not.toHaveBeenCalled(); expect(port.writes).toBe(1); return;
    }
    await press(getExposed(view.container, 'Refresh')); await settle(); expect(reload).toHaveBeenCalledOnce();
    expect(getExposed(view.container, 'Refresh').getAttribute('aria-disabled')).toBe('true');
    await press(getExposed(view.container, family === 'booking' ? 'Book a time' : 'Schedule a meeting')); expect(port.writes).toBe(1);
    if (path === 'retired-read') { port.grant = true; await view.rerender(cloneElement(element)); await settle(); }
    await act(async () => next.release()); await settle();
    if (path === 'retired-read') { port.grant = false; await view.rerender(cloneElement(element)); await settle(); expect(exposedNames(view.container)).toContain('Refresh'); expect(port.writes).toBe(1); return; }
    if (path === 'failed' || path === 'throws') { expect(exposedNames(view.container)).toContain('Refresh'); expect(view.container.textContent).toContain('Refresh to see it');
      if (family === 'meeting') { await view.rerender(h(ScheduleMeetingCard, { onScheduled: reload, freshAccess: false })); await settle(); }
      confirmed = true; await press(getExposed(view.container, 'Refresh')); await settle(); }
    expect(exposedNames(view.container)).not.toContain('Refresh');
    expect(view.container.textContent).toContain(family === 'booking' ? 'Your one-on-one is in the list below.' : 'It is in the list below.');
    expect(port.writes).toBe(1);
  });
});
