// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { OUTCOME_LAYOUT_MS } from '../components/useOutcomeInView';
import { ReadingFrame } from '../lib/readingRegions';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { aloud } from '../testing/uiStandIn';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';

type MockMembershipRow = {
  chapterID: string;
  organizationID: string | null;
  name: string;
  region: string | null;
  selected: boolean;
  pinned: boolean;
  lastSelectedAt: string | null;
  joinedAt: string;
  roles: string[];
  organizationRoles: string[];
  chapterRoles: string[];
};

const port = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown; status?: number }>>(),
  language: 'en' as 'en' | 'es',
  uuidSeq: 0,
  userId: 'coord-1',
  organizationID: 'org-1',
  selectedChapterID: 'ch-north',
  chapterMemberships: null as MockMembershipRow[] | null,
  chapterRoles: ['coordinator'] as string[],
  organizationRoles: ['coordinator'] as string[],
  authorizedRoles: ['coordinator'] as string[],
  chosenStaffRole: 'coordinator' as string | null,
  locked: false,
  assuranceUnavailable: false,
  sessionRestricted: false,
  sessionRestrictionPending: false,
  // #16055: which of the three marks of the shared demo the app carries.
  demo: {} as { sampleHat?: string; storeDemo?: boolean; sharedDemoVisit?: { key: string } },
  refresh: vi.fn<(reason?: 'automatic' | 'user-refresh') => Promise<void>>(),
  windowWidth: 390,
  fontScale: 1,
  texts: new Map<string, { style?: unknown; onTextLayout?: (event: unknown) => void }>(),
  pressables: new Map<string, { style?: unknown }>(),
  gridLayout: null as null | ((event: { nativeEvent: { layout: { width: number; height: number; x: number; y: number } } }) => void),
}));

// The window size and text size are set per test, and the people grid's
// measured width is delivered by hand (the stand-in never lays out). The grid
// reports its direction, so a test can tell one column from two.
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return {
    ...rn,
    useWindowDimensions: () => ({ ...rn.Dimensions.get(), width: port.windowWidth, fontScale: port.fontScale }),
    Text: (props: Parameters<typeof rn.Text>[0]) => {
      if (typeof props.children === 'string') port.texts.set(props.children, props);
      return h(rn.Text, props);
    },
    Pressable: (props: Parameters<typeof rn.Pressable>[0]) => {
      port.pressables.set(String(props.accessibilityLabel), props);
      return h(rn.Pressable, props);
    },
    View: (props: Parameters<typeof rn.View>[0]) => {
      if (props.testID !== 'coordinator-people-grid') return h(rn.View, props);
      port.gridLayout = props.onLayout as typeof port.gridLayout;
      const { flexDirection } = rn.StyleSheet.flatten(props.style) as { flexDirection?: string };
      return h('div', { 'data-grid-direction': flexDirection ?? 'column' }, h(rn.View, props));
    },
  };
});
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { ActivityIndicator, Pressable, Text, View } = await import('../testing/reactNativeStandIn');
  return {
    ...ui,
    Screen: ({ children, onRefresh, scrollRef }: { children?: ReactNode; onRefresh?: () => void; scrollRef?: { current: unknown } }) => h(
      View,
      { ref: () => { if (scrollRef) scrollRef.current = { scrollTo: (to: unknown) => { pageScrolls.push(to); } }; } },
      onRefresh
        ? h(Pressable, { accessibilityRole: 'button', accessibilityLabel: 'Refresh people', onPress: onRefresh }, h(Text, null, 'Refresh people'))
        : null,
      children,
    ),
    StateMessage: ({ title, body, action, loading, spoken }: { title: string; body?: string; action?: ReactNode; loading?: boolean; spoken?: string }) => {
      ui.useOutcomeAnnouncement(spoken ?? `${title}. ${body ?? ''}`);
      return loading
      ? h(View, { testID: 'loading-state' }, h(ActivityIndicator, null), h(Text, null, title), body ? h(Text, null, body) : null)
      : h(View, null, h(Text, { accessibilityRole: 'header' }, title), body ? h(Text, null, body) : null, action ?? null);
    },
  };
});
// Where the page itself was asked to go.
const pageScrolls = vi.hoisted(() => [] as unknown[]);
// What the sheet was asked to bring into view.
const broughtIn = vi.hoisted(() => [] as (string | null)[]);
const sheetReveal = vi.hoisted(() => ({
  reveal: () => undefined, release: () => undefined,
  bringIntoView: (target: unknown) => { broughtIn.push((target as HTMLElement | null)?.textContent ?? null); },
}));
vi.mock('../components/BottomSheet', async () => {
  const { RevealContext } = await import('../components/keyboardRevealContext');
  const { Pressable, Text, View } = await import('../testing/reactNativeStandIn');
  return {
    BottomSheet: ({ open, title, onClose, footer, children }: {
      open: boolean; title: string; onClose: () => void; footer?: ReactNode; children?: ReactNode;
    }) => {
      return open
      ? h(View, { testID: 'bottom-sheet' },
        h(Text, { accessibilityRole: 'header' }, title),
        h(Pressable, { accessibilityRole: 'button', accessibilityLabel: `Close ${title}`, onPress: onClose }, h(Text, null, 'Close')),
        h(RevealContext.Provider, { value: sheetReveal }, children),
        footer ? h(View, { testID: 'sheet-footer' }, footer) : null)
      : null;
    },
  };
});
vi.mock('../components/SwitchControl', async () => {
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return {
    SwitchControl: ({ value, onValueChange, accessibilityLabel, disabled }: {
      value: boolean; onValueChange: (next: boolean) => void; accessibilityLabel: string; disabled?: boolean;
    }) => h(Pressable, {
      accessibilityRole: 'switch',
      accessibilityLabel,
      accessibilityState: { checked: value, disabled },
      disabled,
      onPress: () => onValueChange(!value),
    }, h(Text, null, value ? 'On' : 'Off')),
  };
});
vi.mock('../components/LengthCounter', () => ({ LengthCounter: () => null }));
vi.mock('../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: () => undefined }));
vi.mock('expo-crypto', () => ({
  randomUUID: () => {
    port.uuidSeq += 1;
    return `00000000-0000-4000-8000-${String(port.uuidSeq).padStart(12, '0')}`;
  },
}));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => ({
    foreground: '#14201C',
    mutedForeground: '#3D4A44',
    card: '#FFFFFF',
    tile: '#FBFAF6',
    input: '#FFFFFF',
    border: '#7D7668',
    line: '#DEDDD7',
    primary: '#0E4034',
    primaryForeground: '#FFFFFF',
    secondary: '#DCE9E2',
    secondaryForeground: '#0E4034',
    statusOk: '#17704B',
    statusDue: '#8F5C0E',
    statusDanger: '#A10E3C',
    appearance: 'light',
  }),
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated',
    session: { user: { id: port.userId }, access_token: 'tok-1' },
    dashboard: { member: { id: port.userId, chapterID: port.selectedChapterID, language: port.language } },
    memberLanguage: port.language,
    regionalFormats: null,
    organizationID: port.organizationID,
    chapterMemberships: port.chapterMemberships ?? [{
      chapterID: port.selectedChapterID,
      organizationID: port.organizationID,
      name: 'North campaign',
      region: null,
      selected: true,
      pinned: false,
      lastSelectedAt: '2026-12-10T10:00:00Z',
      joinedAt: '2026-01-01T00:00:00Z',
      roles: port.authorizedRoles,
      organizationRoles: port.organizationRoles,
      chapterRoles: port.chapterRoles,
    }],
    chapterRoles: port.chapterRoles,
    organizationRoles: port.organizationRoles,
    authorizedRoles: port.authorizedRoles,
    chosenStaffRole: port.chosenStaffRole,
    locked: port.locked,
    assuranceUnavailable: port.assuranceUnavailable,
    sessionRestricted: port.sessionRestricted,
    sessionRestrictionPending: port.sessionRestrictionPending,
    ...port.demo,
    refresh: (reason?: 'automatic' | 'user-refresh') => port.refresh(reason),
  }),
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.rpc })),
}));

import { StyleSheet } from 'react-native';
import { radii } from '../theme/tokens';
import { coordinatorPeopleT } from '../lib/coordinatorPeopleCopy';
import { CoordinatorPeopleScreen, FilterPill } from './CoordinatorPeopleScreen';

const LIST_1 = {
  id: 'list-1',
  name: 'Spring organizing',
  chapterId: 'ch-north',
  revision: 1,
  timeZone: 'America/New_York',
  chapters: [{ value: 'ch-north', label: 'North campaign' }],
  stages: [
    { id: 'st-1', en: 'Contacted', es: 'Contactado' },
    { id: 'st-2', en: 'Committed', es: 'Comprometido' },
  ],
};

const LIST_1_SECOND = {
  id: 'list-1b',
  name: 'North autumn drive',
  chapterId: 'ch-north',
  revision: 1,
  timeZone: 'America/New_York',
  chapters: [{ value: 'ch-north', label: 'North campaign' }],
  stages: [{ id: 'st-3', en: 'Invited', es: 'Invitado' }],
};

const LIST_2 = {
  id: 'list-2',
  name: 'Autumn drive',
  chapterId: 'ch-south',
  revision: 1,
  timeZone: 'America/Chicago',
  chapters: [{ value: 'ch-south', label: 'South campaign' }],
  stages: [{ id: 'st-3', en: 'Invited', es: 'Invitado' }],
};

const PERSON_1 = {
  id: 'mem-1',
  name: 'Sam Rivera',
  role: 'Worker',
  chapterId: 'ch-north',
  chapter: 'North campaign',
  stageId: 'st-1',
  lastContactAt: '2026-12-10T18:30:00Z',
  nextStep: 'Invite to Friday meeting',
  needsFollowUp: true,
  revision: 2,
  timeZone: 'America/New_York',
};

const READY_PAGE = {
  people: [PERSON_1],
  nextCursor: 'mem-1',
  filterCounts: {
    total: 60,
    chapters: { 'ch-north': 60 },
    stages: { 'st-1': 35, 'st-2': 25 },
    followUp: 30,
  },
  goal: { completed: 30, target: 50 },
  privacyReason: null,
};

let screen: Rendered | null = null;

// The sheet moves once the answer is laid out.
async function answerLaidOut() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, OUTCOME_LAYOUT_MS + 20)); });
}

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

async function typeInto(label: string, value: string) {
  await type(getExposed(screen!.container, label), value);
}

beforeEach(() => {
  aloud.length = 0;
  // A line that an earlier test brought into view late must not count for this one.
  broughtIn.length = 0;
  port.language = 'en';
  port.uuidSeq = 0;
  port.userId = 'coord-1';
  port.organizationID = 'org-1';
  port.selectedChapterID = 'ch-north';
  port.chapterMemberships = null;
  port.chapterRoles = ['coordinator'];
  port.organizationRoles = ['coordinator'];
  port.authorizedRoles = ['coordinator'];
  port.chosenStaffRole = 'coordinator';
  port.locked = false;
  port.assuranceUnavailable = false;
  port.sessionRestricted = false;
  port.sessionRestrictionPending = false;
  port.demo = {};
  port.windowWidth = 390;
  port.fontScale = 1;
  port.gridLayout = null;
  port.refresh.mockReset();
  port.refresh.mockResolvedValue(undefined);
  port.rpc.mockReset();
});

afterEach(async () => {
  vi.useRealTimers();
  setPlatform('ios');
  await screen?.unmount();
  screen = null;
});

// #15602: "Needs follow-up · 12" wrapped at the largest text and its words crossed the pill's outline.
describe('a filter pill whose words wrap', () => {
  const pillStyle = (name: string) => StyleSheet.flatten(port.pressables.get(name)!.style as never) as Record<string, unknown>;
  it('takes the capped corner and its room when they wrap, keeps the full pill on one line, and keeps its name', async () => {
    const name = 'Needs follow-up · 12';
    screen = await render(h(FilterPill, { label: 'Needs follow-up', count: 12, selected: false, selectedWord: 'Selected', hiddenWord: 'Hidden', onPress: () => undefined }));
    expect(pillStyle(name)).toMatchObject({ borderRadius: radii.pill, paddingHorizontal: 12, paddingVertical: 8, maxWidth: '100%' });
    await act(async () => { port.texts.get(name)!.onTextLayout!({ nativeEvent: { lines: [{}, {}] } }); });
    const wrapped = pillStyle(name);
    // The largest corner that keeps a text box inside it: both paddings and the root of twice their product.
    const [x, y] = [Number(wrapped.paddingHorizontal), Number(wrapped.paddingVertical)];
    expect(wrapped.borderRadius).toBe(radii.wrappedPill);
    expect(radii.wrappedPill).toBeLessThanOrEqual(x + y + Math.sqrt(2 * x * y));
    expect(getExposed(screen.container, name).getAttribute('aria-selected')).toBe('false');
    await act(async () => { port.texts.get(name)!.onTextLayout!({ nativeEvent: { lines: [{}] } }); });
    expect(pillStyle(name).borderRadius).toBe(radii.pill);
  });
});

describe('CoordinatorPeopleScreen', () => {
  it('renders goal progress bar, counted filter pills with Selected in words, cards with 2.5 zoned dates, and pagination', async () => {
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') {
        const filters = (args?.p_filters ?? {}) as Record<string, unknown>;
        if (filters.cursor === 'mem-1') {
          return {
            data: {
              ...READY_PAGE,
              people: [{ ...PERSON_1, id: 'mem-2', name: 'Jordan Lee', nextStep: 'Share leaflet', needsFollowUp: false }],
              nextCursor: null,
            },
            error: null,
          };
        }
        return { data: READY_PAGE, error: null };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    const text = screen.container.textContent ?? '';
    expect(text).toContain('Selected list: Spring organizing');
    expect(text).toContain('Group time zone: New York — Eastern Time');
    expect(text).toContain('List goal');
    expect(text).toContain('30 of 50 · 60%');
    expect(text).toContain('Goal for the whole list, including people outside this page and these filters.');
    expect(text).toContain('All · 60 · Selected');
    expect(text).toContain('North campaign · 60');
    expect(text).toContain('Contacted · 35');
    expect(text).toContain('Committed · 25');
    expect(text).toContain('Needs follow-up · 30');
    expect(text).toContain('1 person shown');
    expect(text).toContain('Sam Rivera');
    expect(text).toContain('Worker · North campaign');
    expect(text).toContain('Dec 10, 2026');
    expect(text).toContain('EST');
    expect(text).toContain('Invite to Friday meeting');

    // Pagination: Next people -> First people.
    await press(getExposed(screen.container, 'Next people'));
    await flush();
    expect(screen.container.textContent).toContain('Jordan Lee');
    expect(port.rpc).toHaveBeenCalledWith('get_coordinator_people_page', {
      p_list: 'list-1',
      p_filters: { cursor: 'mem-1' },
    });

    await press(getExposed(screen.container, 'First people'));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
  });

  it('keeps privacy-withheld counts Hidden without reconstructing from people and shows Clear filters on empty match', async () => {
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') {
        const filters = (args?.p_filters ?? {}) as Record<string, unknown>;
        if (filters.stage === 'st-2') {
          return {
            data: {
              people: [],
              nextCursor: null,
              filterCounts: { total: null, chapters: null, stages: null, followUp: null },
              goal: { hidden: true, reason: 'small-group' },
              privacyReason: 'small-group',
            },
            error: null,
          };
        }
        return {
          data: {
            people: [PERSON_1],
            nextCursor: null,
            filterCounts: { total: null, chapters: null, stages: null, followUp: null },
            goal: { hidden: true, reason: 'small-group' },
            privacyReason: 'small-group',
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    const initial = screen.container.textContent ?? '';
    expect(initial).toContain('Hidden: this goal includes a group below the privacy minimum.');
    expect(initial).toContain('Some counts are hidden to protect small groups.');
    expect(initial).toContain('Showing authorized people.');
    expect(initial).not.toContain('1 person shown');
    expect(initial).toContain('Committed · Hidden');

    await press(getExposed(screen.container, 'Committed · Hidden'));
    await flush();
    const filteredText = screen.container.textContent ?? '';
    expect(filteredText).toContain('Committed · Hidden · Selected');
    expect(filteredText).toContain('No people match these filters.');

    // Clear filters returns to unfiltered page.
    await press(getExposed(screen.container, 'Clear filters'));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
  });

  it('renders Spanish copy, stage labels, Selected word, Hidden word and 2.5 zoned dates', async () => {
    port.language = 'es';
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') {
        return {
          data: {
            people: [PERSON_1],
            nextCursor: null,
            filterCounts: { total: 60, chapters: { 'ch-north': 60 }, stages: { 'st-1': 35, 'st-2': null }, followUp: 30 },
            goal: { completed: 30, target: 50 },
            privacyReason: null,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    const text = screen.container.textContent ?? '';
    expect(text).toContain('Lista seleccionada: Spring organizing');
    expect(text).toContain('Zona horaria del grupo: New York — hora oriental');
    expect(text).toContain('Meta de la lista');
    expect(text).toContain('30 de 50 · 60%');
    expect(text).toContain('Todos · 60 · Seleccionado');
    expect(text).toContain('Contactado · 35');
    expect(text).toContain('Comprometido · Oculto');
    expect(text).toContain('Algunos recuentos se ocultan para proteger a los grupos pequeños.');
    expect(text).toContain('Mostrando personas autorizadas.');
    expect(text).toContain('EST');
  });

  it('shows Try again on load failure and recovers on retry', async () => {
    let calls = 0;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') {
        calls += 1;
        if (calls === 1) return { data: null, error: { code: '50000', message: 'offline' } };
        return { data: [LIST_1], error: null };
      }
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('People could not be loaded. Check your connection and try again.');

    await press(getExposed(screen.container, 'Try again'));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
  });

  // Seen on an iPhone, Dec 24, 2026: "Hidden" on every filter of an empty list,
  // "to protect small groups", above "No people in this list yet".
  it.each<['en' | 'es', string, string]>([
    ['en', 'No people in this list yet.', 'Add a worker to this list'],
    ['es', 'Todavía no hay personas en esta lista.', 'Añadir un trabajador a esta lista'],
  ])('offers no filters and hides nothing on a list with nobody on it (%s)', async (language, empty, add) => {
    port.language = language;
    port.rpc.mockImplementation(async (name) => name === 'list_coordinator_people_lists' ? { data: [LIST_1], error: null }
      : { data: { people: [], nextCursor: null, filterCounts: { total: null, chapters: null, stages: null, followUp: null }, goal: { hidden: true }, privacyReason: 'small-group' }, error: null });
    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    const text = screen.container.textContent ?? '';
    expect(text.split(empty)).toHaveLength(2);
    expect(text).not.toMatch(/Hidden|hidden|these filters|Oculto|ocultan|estos filtros/);
    expect(getExposed(screen.container, add)).toBeTruthy();
  });

  it('shows empty-list and no-lists states cleanly', async () => {
    port.rpc.mockResolvedValueOnce({ data: [], error: null });
    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('No lists are available. Ask an organization Admin to set one up.');
  });

  it('saves updates with recordContact:false, records contacts with recordContact:true, and reuses requestId on retry', async () => {
    let updateAttempts = 0;
    const seenRequestIds: string[] = [];
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'update_coordinator_people_current') {
        const payload = args?.p_update as { requestId: string; recordContact: boolean; changes: { nextStep: string; stageId: string | null; needsFollowUp: boolean } };
        seenRequestIds.push(payload.requestId);
        updateAttempts += 1;
        if (updateAttempts === 1) return { data: null, error: { code: '50000', message: 'network blip' } };
        return { data: { ...PERSON_1, revision: 3 }, error: null };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await press(getExposed(screen.container, 'Committed'));
    await typeInto('Next step', 'Confirm shift committee member');
    await press(getExposed(screen.container, 'Needs follow-up'));

    // First Save update fails -> keeps draft and retries with identical requestId.
    await press(getExposed(screen.container, 'Save update'));
    await flush();
    expect(screen.container.textContent).toContain('The update could not reach the service. Your text is still here; try again.');
    await answerLaidOut();
    expect(broughtIn.splice(0)).toEqual(['The update could not reach the service. Your text is still here; try again.']);

    await press(getExposed(screen.container, 'Save update'));
    await flush();
    expect(seenRequestIds).toHaveLength(2);
    expect(seenRequestIds[0]).toBe(seenRequestIds[1]);
    expect(screen.container.textContent).toContain('Update saved.');

    // Reopen and use Record contact now -> recordContact:true with a fresh requestId.
    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await press(getExposed(screen.container, 'Record contact now'));
    await flush();
    expect(screen.container.textContent).toContain('Contact recorded.');
    const lastUpdate = port.rpc.mock.calls.filter(([rpcName]) => rpcName === 'update_coordinator_people_current').at(-1)?.[1]?.p_update as { recordContact: boolean };
    expect(lastUpdate.recordContact).toBe(true);
  });

  // #14563: the Needs follow-up switch is held while a save or a recorded
  // contact is in flight, and the disabled-state boundary says so to a screen
  // reader with the screen's wait reason and the draft's on/off state; once
  // the write ends it is a plain operable switch again. Only the write is
  // deferred, so the held assertions run while it is still unanswered.
  it.each<{ language: 'en' | 'es'; update: string; action: string; name: string; held: string; failed: string }>([
    { language: 'en', update: 'Update Sam Rivera', action: 'Save update', name: 'Needs follow-up', held: 'Needs follow-up, Wait for the current action to finish.', failed: 'The update could not reach the service. Your text is still here; try again.' },
    { language: 'en', update: 'Update Sam Rivera', action: 'Record contact now', name: 'Needs follow-up', held: 'Needs follow-up, Wait for the current action to finish.', failed: 'The update could not reach the service. Your text is still here; try again.' },
    { language: 'es', update: 'Actualizar a Sam Rivera', action: 'Guardar actualización', name: 'Necesita seguimiento', held: 'Necesita seguimiento, Espera a que termine la acción actual.', failed: 'La actualización no pudo llegar al servicio. Tu texto sigue aquí; inténtalo de nuevo.' },
  ])('holds Needs follow-up with the wait reason while "$action" is in flight ($language), and frees it after the write fails', async ({ language, update, action, name, held, failed }) => {
    port.language = language;
    let resolveUpdate: ((value: { data: unknown; error: unknown; status?: number }) => void) | null = null;
    port.rpc.mockImplementation(async (rpcName) => {
      if (rpcName === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (rpcName === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (rpcName === 'update_coordinator_people_current') {
        return new Promise<{ data: unknown; error: unknown; status?: number }>((resolve) => { resolveUpdate = resolve; });
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    await press(getExposed(screen.container, update));
    await flush();
    const { container } = screen;
    const before = getExposed(container, name);
    expect(before.getAttribute('aria-disabled')).toBeNull();
    const draft = String(before.getAttribute('aria-checked') !== 'true');
    await press(before);
    expect(getExposed(container, name).getAttribute('aria-checked')).toBe(draft);

    await press(getExposed(container, action));
    await flush();
    // The write is asked and still unanswered: no failure line yet.
    expect(port.rpc.mock.calls.filter(([rpcName]) => rpcName === 'update_coordinator_people_current')).toHaveLength(1);
    expect(resolveUpdate).not.toBeNull();
    expect(container.textContent).not.toContain(failed);
    const heldSwitch = getExposed(container, held);
    expect(heldSwitch.getAttribute('role')).toBe('switch');
    expect(heldSwitch.getAttribute('aria-disabled')).toBe('true');
    expect(heldSwitch.getAttribute('aria-checked')).toBe(draft);
    expect(() => getExposed(container, name)).toThrow();

    resolveUpdate!({ data: null, error: { code: '50000', message: 'network blip' } });
    await flush();
    expect(container.textContent).toContain(failed);
    const after = getExposed(container, name);
    expect(after.getAttribute('aria-disabled')).toBeNull();
    expect(after.getAttribute('aria-checked')).toBe(draft);
    expect(() => getExposed(container, held)).toThrow();
  });

  it('handles PT409 conflict by locking save, reloading current values, and keeping apart the words the last conflict refused', async () => {
    let saveCalls = 0;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'update_coordinator_people_current') {
        saveCalls += 1;
        return { data: null, error: { code: 'PT409', message: 'record changed; reload' } };
      }
      if (name === 'get_coordinator_people_person') {
        return {
          data: {
            id: 'mem-1',
            stageId: 'st-2',
            lastContactAt: '2026-12-11T16:00:00Z',
            nextStep: saveCalls === 1 ? 'Server step v3' : 'Server step v4',
            needsFollowUp: false,
            revision: saveCalls === 1 ? 3 : 4,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await typeInto('Next step', 'My original draft note');
    await press(getExposed(screen.container, 'Save update'));
    await flush();

    expect(screen.container.textContent).toContain('This record changed. Reload the current record before saving; your text will stay here.');
    await press(getExposed(screen.container, 'Reload current record'));
    await flush();

    expect(screen.container.textContent).toContain('Your unsaved draft');
    expect(screen.container.textContent).toContain('My original draft note');

    // A second conflict without new words keeps the ones that stand apart.
    await press(getExposed(screen.container, 'Save update'));
    await flush();
    await press(getExposed(screen.container, 'Reload current record'));
    await flush();
    expect(screen.container.querySelector('[data-testid="coordinator-people-unsaved-draft"]')?.textContent).toContain('My original draft note');

    // New words over the reloaded values are the ones the page promises to keep (#15889).
    await typeInto('Next step', 'Edited after reload');
    await press(getExposed(screen.container, 'Save update'));
    await flush();
    await press(getExposed(screen.container, 'Reload current record'));
    await flush();

    const draftPanel = screen.container.querySelector('[data-testid="coordinator-people-unsaved-draft"]');
    expect(draftPanel?.textContent).toContain('Edited after reload');
    expect(draftPanel?.textContent).not.toContain('My original draft note');
  });

  // #16272 line 3: after a stored save whose answer is lost, typing one more
  // word and pressing Save confirms the coordinator's own late save and saves
  // the new words instead of blaming somebody else; a real colleague change is
  // still refused without overwriting theirs and names nobody.
  it.each<[
    'en' | 'es',
    string,
    string,
    string,
    string,
    string,
    string,
  ]>([
    [
      'en',
      'Update Sam Rivera',
      'Next step',
      'Save update',
      'Update saved.',
      'This record changed. Reload the current record before saving; your text will stay here.',
      'The update could not reach the service. Your text is still here; try again.',
    ],
    [
      'es',
      'Actualizar a Sam Rivera',
      'Próximo paso',
      'Guardar actualización',
      'Actualización guardada.',
      'Este registro cambió. Vuelve a cargar el registro actual antes de guardar; tu texto seguirá aquí.',
      'La actualización no pudo llegar al servicio. Tu texto sigue aquí; inténtalo de nuevo.',
    ],
  ])('recovers own late save when another word is typed before retry, and refuses a colleague change naming nobody (%s)', async (
    lang,
    updateBtn,
    stepLabel,
    saveBtn,
    savedText,
    changedText,
    failedText,
  ) => {
    port.language = lang;
    let stored = {
      ...READY_PAGE.people[0]!,
      stageId: READY_PAGE.people[0]!.stageId as string | null,
      lastRequestId: null as string | null,
      lastSignature: null as string | null,
      updatedBy: 'self' as 'self' | 'colleague',
    };
    let dropNextAnswer = true;
    port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') {
        return { data: { ...READY_PAGE, people: [{ ...stored }] }, error: null };
      }
      if (name === 'get_coordinator_people_person') {
        return {
          data: {
            id: stored.id,
            stageId: stored.stageId,
            lastContactAt: stored.lastContactAt,
            nextStep: stored.nextStep,
            needsFollowUp: stored.needsFollowUp,
            revision: stored.revision,
          },
          error: null,
        };
      }
      if (name === 'update_coordinator_people_current') {
        const update = (args?.p_update ?? {}) as {
          expectedRevision: number;
          requestId: string;
          changes: { stageId: string | null; nextStep: string; needsFollowUp: boolean };
          recordContact: boolean;
        };
        const sig = JSON.stringify([update.expectedRevision, update.changes, update.recordContact]);
        if (stored.updatedBy === 'self' && stored.lastRequestId === update.requestId) {
          if (stored.lastSignature !== sig) return { data: null, error: { code: '22023', message: 'request reused' } };
          return {
            data: {
              id: stored.id,
              stageId: stored.stageId,
              lastContactAt: stored.lastContactAt,
              nextStep: stored.nextStep,
              needsFollowUp: stored.needsFollowUp,
              revision: stored.revision,
            },
            error: null,
          };
        }
        if (stored.revision !== update.expectedRevision) {
          return { data: null, error: { code: 'PT409', message: 'record changed; reload' } };
        }
        stored = {
          ...stored,
          stageId: update.changes.stageId,
          nextStep: update.changes.nextStep,
          needsFollowUp: update.changes.needsFollowUp,
          revision: stored.revision + 1,
          lastRequestId: update.requestId,
          lastSignature: sig,
          updatedBy: 'self',
        };
        if (dropNextAnswer) {
          dropNextAnswer = false;
          return { data: null, error: { message: 'connection dropped' } };
        }
        return {
          data: {
            id: stored.id,
            stageId: stored.stageId,
            lastContactAt: stored.lastContactAt,
            nextStep: stored.nextStep,
            needsFollowUp: stored.needsFollowUp,
            revision: stored.revision,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    await press(getExposed(screen.container, updateBtn));
    await flush();
    await typeInto(stepLabel, 'Call Tuesday');
    await press(getExposed(screen.container, saveBtn));
    await flush();

    expect(screen.container.textContent).toContain(failedText);
    expect(stored.revision).toBe(3);
    expect(stored.nextStep).toBe('Call Tuesday');

    // Type one more word after the lost answer and save.
    await typeInto(stepLabel, 'Call Tuesday morning');
    await press(getExposed(screen.container, saveBtn));
    await flush();

    expect(screen.container.textContent).toContain(savedText);
    expect(stored.revision).toBe(4);
    expect(stored.nextStep).toBe('Call Tuesday morning');

    // Now simulate a lost own save followed by a real colleague change.
    dropNextAnswer = true;
    await press(getExposed(screen.container, updateBtn));
    await flush();
    await typeInto(stepLabel, 'My draft after rev 4');
    await press(getExposed(screen.container, saveBtn));
    await flush();
    expect(screen.container.textContent).toContain(failedText);
    expect(stored.revision).toBe(5);

    stored = {
      ...stored,
      nextStep: 'Colleague change',
      revision: 6,
      lastRequestId: 'colleague-req',
      lastSignature: 'colleague-sig',
      updatedBy: 'colleague',
    };
    await typeInto(stepLabel, 'My draft after rev 4 plus one word');
    await press(getExposed(screen.container, saveBtn));
    await flush();

    expect(screen.container.textContent).toContain(changedText);
    expect(screen.container.textContent).not.toMatch(/Someone else|Otra persona/i);
    expect(stored.revision).toBe(6);
    expect(stored.nextStep).toBe('Colleague change');
  });

  // When "Record contact now" was stored before its answer dropped,
  // editing a word and pressing "Record contact now" again saves the edit
  // without stamping a second contact on the timeline.
  it('does not record a second contact when retrying Record contact now with an extra word after a lost answer', async () => {
    let stored = {
      ...READY_PAGE.people[0]!,
      stageId: READY_PAGE.people[0]!.stageId as string | null,
      lastRequestId: null as string | null,
      lastSignature: null as string | null,
      updatedBy: 'self' as 'self' | 'colleague',
    };
    let contactsRecorded = 0;
    let dropNextAnswer = true;
    port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') {
        return { data: { ...READY_PAGE, people: [{ ...stored }] }, error: null };
      }
      if (name === 'update_coordinator_people_current') {
        const update = (args?.p_update ?? {}) as {
          expectedRevision: number;
          requestId: string;
          changes: { stageId: string | null; nextStep: string; needsFollowUp: boolean };
          recordContact: boolean;
        };
        const sig = JSON.stringify([update.expectedRevision, update.changes, update.recordContact]);
        if (stored.updatedBy === 'self' && stored.lastRequestId === update.requestId) {
          if (stored.lastSignature !== sig) return { data: null, error: { code: '22023', message: 'request reused' } };
          return {
            data: {
              id: stored.id,
              stageId: stored.stageId,
              lastContactAt: stored.lastContactAt,
              nextStep: stored.nextStep,
              needsFollowUp: stored.needsFollowUp,
              revision: stored.revision,
            },
            error: null,
          };
        }
        if (stored.revision !== update.expectedRevision) {
          return { data: null, error: { code: 'PT409', message: 'record changed; reload' } };
        }
        if (update.recordContact) contactsRecorded += 1;
        stored = {
          ...stored,
          stageId: update.changes.stageId,
          nextStep: update.changes.nextStep,
          needsFollowUp: update.changes.needsFollowUp,
          revision: stored.revision + 1,
          lastRequestId: update.requestId,
          lastSignature: sig,
          updatedBy: 'self',
        };
        if (dropNextAnswer) {
          dropNextAnswer = false;
          return { data: null, error: { message: 'connection dropped' } };
        }
        return {
          data: {
            id: stored.id,
            stageId: stored.stageId,
            lastContactAt: stored.lastContactAt,
            nextStep: stored.nextStep,
            needsFollowUp: stored.needsFollowUp,
            revision: stored.revision,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await typeInto('Next step', 'Met at shift change');
    await press(getExposed(screen.container, 'Record contact now'));
    await flush();
    expect(screen.container.textContent).toContain('The update could not reach the service. Your text is still here; try again.');
    expect(contactsRecorded).toBe(1);

    await typeInto('Next step', 'Met at shift change today');
    await press(getExposed(screen.container, 'Record contact now'));
    await flush();
    expect(screen.container.textContent).toContain('Contact recorded.');
    expect(contactsRecorded).toBe(1);
    expect(stored.nextStep).toBe('Met at shift change today');
    expect(stored.revision).toBe(4);
  });

  // #16383: two answers lost in a row. The second save already carried the
  // contact over, so a third press, with or without another edit, or after a
  // save the server never got, stamps nothing more.
  it.each([
    ['the second save was stored', true, 'Met at shift change today at noon'],
    ['the second save was stored and nothing else is typed', true, 'Met at shift change today'],
    ['the second save never arrived', false, 'Met at shift change today at noon'],
    ['the update is cancelled, so the next contact is a new one', false, 'Met again on Friday'],
  ])('records one contact when two answers are lost in a row and %s', async (name, secondStored, lastWords) => {
    const cancelled = name.startsWith('the update is cancelled');
    let stored = {
      ...READY_PAGE.people[0]!,
      stageId: READY_PAGE.people[0]!.stageId as string | null,
      lastRequestId: null as string | null,
      lastSignature: null as string | null,
      updatedBy: 'self' as 'self' | 'colleague',
    };
    let contactsRecorded = 0;
    let dropNextAnswer = true;
    let loseNextRequest = false;
    port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') {
        return { data: { ...READY_PAGE, people: [{ ...stored }] }, error: null };
      }
      if (name === 'get_coordinator_people_person') return { data: { ...stored }, error: null };
      if (name === 'update_coordinator_people_current') {
        const update = (args?.p_update ?? {}) as {
          expectedRevision: number;
          requestId: string;
          changes: { stageId: string | null; nextStep: string; needsFollowUp: boolean };
          recordContact: boolean;
        };
        const sig = JSON.stringify([update.expectedRevision, update.changes, update.recordContact]);
        if (stored.updatedBy === 'self' && stored.lastRequestId === update.requestId) {
          if (stored.lastSignature !== sig) return { data: null, error: { code: '22023', message: 'request reused' } };
          return {
            data: {
              id: stored.id,
              stageId: stored.stageId,
              lastContactAt: stored.lastContactAt,
              nextStep: stored.nextStep,
              needsFollowUp: stored.needsFollowUp,
              revision: stored.revision,
            },
            error: null,
          };
        }
        if (stored.revision !== update.expectedRevision) {
          return { data: null, error: { code: 'PT409', message: 'record changed; reload' } };
        }
        if (loseNextRequest) {
          loseNextRequest = false;
          return { data: null, error: { message: 'connection dropped' } };
        }
        if (update.recordContact) contactsRecorded += 1;
        stored = {
          ...stored,
          stageId: update.changes.stageId,
          nextStep: update.changes.nextStep,
          needsFollowUp: update.changes.needsFollowUp,
          revision: stored.revision + 1,
          lastRequestId: update.requestId,
          lastSignature: sig,
          updatedBy: 'self',
        };
        if (dropNextAnswer) {
          dropNextAnswer = false;
          return { data: null, error: { message: 'connection dropped' } };
        }
        return {
          data: {
            id: stored.id,
            stageId: stored.stageId,
            lastContactAt: stored.lastContactAt,
            nextStep: stored.nextStep,
            needsFollowUp: stored.needsFollowUp,
            revision: stored.revision,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await typeInto('Next step', 'Met at shift change');
    await press(getExposed(screen.container, 'Record contact now'));
    await flush();
    expect(screen.container.textContent).toContain('The update could not reach the service. Your text is still here; try again.');
    expect(contactsRecorded).toBe(1);

    dropNextAnswer = secondStored;
    loseNextRequest = !secondStored;
    await typeInto('Next step', 'Met at shift change today');
    await press(getExposed(screen.container, 'Record contact now'));
    await flush();
    expect(dropNextAnswer || loseNextRequest).toBe(false);
    expect(screen.container.textContent).toContain('The update could not reach the service. Your text is still here; try again.');
    expect(contactsRecorded).toBe(1);

    if (cancelled) {
      await press(getExposed(screen.container, 'Cancel'));
      await flush();
      await press(getExposed(screen.container, 'Update Sam Rivera'));
      await flush();
    }
    if (lastWords !== 'Met at shift change today') await typeInto('Next step', lastWords);
    await press(getExposed(screen.container, 'Record contact now'));
    await flush();
    expect(screen.container.textContent).toContain('Contact recorded.');
    expect(contactsRecorded).toBe(cancelled ? 2 : 1);
    expect(stored.nextStep).toBe(lastWords);
  });

  // #16383: the contact belongs to the unfinished update, whichever way the
  // sheet was left and however new the list is by then. Without an unfinished
  // update the next contact is a new one.
  it.each<[string, 'answer' | 'request', 'swipe' | 'cancel', boolean, string | null, boolean, number]>([
    ['both saves stored, swiped away, more words', 'answer', 'swipe', false, 'Met today at noon', false, 1],
    ['both saves stored, swiped away, list refreshed, more words', 'answer', 'swipe', true, 'Met today at noon', false, 1],
    ['both saves stored, swiped away, list refreshed, nothing typed', 'answer', 'swipe', true, null, false, 1],
    ['second save never arrived, swiped away, list refreshed, nothing typed', 'request', 'swipe', true, null, false, 1],
    ['second save never arrived, swiped away, list refreshed, more words', 'request', 'swipe', true, 'Met today at noon', false, 1],
    ['cancelled, list refreshed, a new contact', 'answer', 'cancel', true, 'Met again on Friday', false, 2],
    ['swiped away, opened and closed once more, a new contact', 'answer', 'swipe', true, 'Met again on Friday', true, 2],
  ])('counts contacts right after two lost answers: %s', async (_name, second, left, refreshed, words, openedTwice, wanted) => {
    let stored = { ...READY_PAGE.people[0]!, stageId: READY_PAGE.people[0]!.stageId as string | null };
    let last: string | null = null;
    let contacts = 0;
    const lost: ('answer' | 'request')[] = ['answer', second];
    const answer = () => ({
      data: { id: stored.id, stageId: stored.stageId, lastContactAt: stored.lastContactAt, nextStep: stored.nextStep, needsFollowUp: stored.needsFollowUp, revision: stored.revision },
      error: null,
    });
    port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: { ...READY_PAGE, people: [{ ...stored }] }, error: null };
      if (name === 'get_coordinator_people_person') return answer();
      if (name !== 'update_coordinator_people_current') return { data: null, error: null };
      const update = args?.p_update as {
        expectedRevision: number;
        requestId: string;
        changes: { stageId: string | null; nextStep: string; needsFollowUp: boolean };
        recordContact: boolean;
      };
      if (last === update.requestId) return answer();
      if (stored.revision !== update.expectedRevision) return { data: null, error: { code: 'PT409', message: 'record changed; reload' } };
      const fate = lost.shift();
      if (fate === 'request') return { data: null, error: { message: 'connection dropped' } };
      if (update.recordContact) contacts += 1;
      stored = { ...stored, ...update.changes, revision: stored.revision + 1 };
      last = update.requestId;
      return fate === 'answer' ? { data: null, error: { message: 'connection dropped' } } : answer();
    });
    const tap = async (label: string) => { await press(getExposed(screen!.container, label)); await flush(); };

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    await tap('Update Sam Rivera');
    for (const typed of ['Met', 'Met today']) {
      await typeInto('Next step', typed);
      await tap('Record contact now');
    }
    expect(contacts).toBe(1);
    await tap(left === 'swipe' ? 'Close Update Sam Rivera' : 'Cancel');
    if (refreshed) await tap('Refresh people');
    await tap('Update Sam Rivera');
    if (openedTwice) {
      await tap('Close Update Sam Rivera');
      await tap('Update Sam Rivera');
    }
    if (words) await typeInto('Next step', words);
    await tap('Record contact now');
    expect(screen.container.textContent).toContain('Contact recorded.');
    expect(contacts).toBe(wanted);
    if (words) expect(stored.nextStep).toBe(words);
  });

  // #15889: typing the stored words back leaves nothing unsaved, but the contact
  // still belongs to this update until the page itself shows that save.
  it.each<['en' | 'es', 'as it was' | 'refreshed' | 'refreshed and opened twice' | 'cancelled', number]>([
    ['en', 'as it was', 1], ['en', 'refreshed', 1], ['en', 'refreshed and opened twice', 2], ['en', 'cancelled', 2],
    ['es', 'as it was', 1], ['es', 'refreshed', 1], ['es', 'refreshed and opened twice', 2], ['es', 'cancelled', 2],
  ])('counts contacts right when the stored words are typed back (%s, %s)', async (language, how, wanted) => {
    const [update, step, contact, cancel, recorded]: [string, string, string, string, string] = language === 'es'
      ? ['Actualizar a Sam Rivera', 'Próximo paso', 'Registrar contacto ahora', 'Cancelar', 'Contacto registrado.']
      : ['Update Sam Rivera', 'Next step', 'Record contact now', 'Cancel', 'Contact recorded.'];
    port.language = language;
    let stored = { ...READY_PAGE.people[0]!, stageId: READY_PAGE.people[0]!.stageId as string | null };
    let last: string | null = null;
    let contacts = 0;
    const lost: ('answer' | 'request')[] = ['answer', 'request'];
    const dropped = { data: null, error: { message: 'connection dropped' } };
    const answer = () => ({
      data: { id: stored.id, stageId: stored.stageId, lastContactAt: stored.lastContactAt, nextStep: stored.nextStep, needsFollowUp: stored.needsFollowUp, revision: stored.revision },
      error: null,
    });
    port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: { ...READY_PAGE, people: [{ ...stored }] }, error: null };
      if (name === 'get_coordinator_people_person') return answer();
      if (name !== 'update_coordinator_people_current') return { data: null, error: null };
      const sent = args?.p_update as { expectedRevision: number; requestId: string; changes: { stageId: string | null; nextStep: string; needsFollowUp: boolean }; recordContact: boolean };
      if (last === sent.requestId) return answer();
      if (stored.revision !== sent.expectedRevision) return { data: null, error: { code: 'PT409', message: 'record changed; reload' } };
      const fate = lost.shift();
      if (fate === 'request') return dropped;
      if (sent.recordContact) contacts += 1;
      stored = { ...stored, ...sent.changes, revision: stored.revision + 1 };
      last = sent.requestId;
      return fate === 'answer' ? dropped : answer();
    });
    const tap = async (label: string | RegExp) => { await press(getExposed(screen!.container, label)); await flush(); };
    const close = () => tap(new RegExp(`(?:Close|Cerrar) ${update}`));

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    await tap(update);
    for (const typed of ['Met', 'Met today']) { await typeInto(step, typed); await tap(contact); }
    expect(contacts).toBe(1);
    await typeInto(step, 'Met');
    if (how === 'cancelled') await tap(cancel); else await close();
    if (how.startsWith('refreshed')) await tap('Refresh people');
    await tap(update);
    if (how.endsWith('twice')) { await close(); await tap(update); }
    expect((getExposed(screen.container, step) as HTMLTextAreaElement).value).toBe('Met');
    await typeInto(step, 'Met on Friday');
    await tap(contact);
    expect(screen.container.textContent).toContain(recorded);
    expect(contacts).toBe(wanted);
    expect(stored.nextStep).toBe('Met on Friday');
  });

  // #16383: one server for the tests below. `lose` drops the next answers
  // ('answer': stored, 'request': never arrived); the last contact is the time
  // the server stamped, so a second stamp cannot hide.
  function peopleServer() {
    let last: string | null = null;
    const contactIds = new Set<string>();
    const server = {
      stored: { ...READY_PAGE.people[0]!, stageId: READY_PAGE.people[0]!.stageId as string | null },
      contacts: 0,
      updates: 0,
      reads: 0,
      failReads: 0,
      holdRead: null as Promise<void> | null,
      lose: [] as ('answer' | 'request')[],
      /** False: a database without the file that remembers a contact's save. */
      tells: true,
      colleague(nextStep: string) {
        server.stored = { ...server.stored, nextStep, revision: server.stored.revision + 1 };
        last = 'colleague';
      },
    };
    const dropped = { data: null, error: { message: 'connection dropped' } };
    const answer = () => ({
      data: {
        id: server.stored.id, stageId: server.stored.stageId, lastContactAt: server.stored.lastContactAt,
        nextStep: server.stored.nextStep, needsFollowUp: server.stored.needsFollowUp, revision: server.stored.revision,
      },
      error: null,
    });
    port.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: { ...READY_PAGE, people: [{ ...server.stored }] }, error: null };
      if (name === 'get_coordinator_people_person') {
        server.reads += 1;
        await server.holdRead;
        if (server.failReads > 0) { server.failReads -= 1; return dropped; }
        return answer();
      }
      if (name !== 'update_coordinator_people_current') return { data: null, error: null };
      server.updates += 1;
      const sent = args?.p_update as { expectedRevision: number; requestId: string; changes: { stageId: string | null; nextStep: string; needsFollowUp: boolean }; recordContact: boolean };
      if (last === sent.requestId) return answer();
      if (server.stored.revision !== sent.expectedRevision) {
        return { data: null, error: { code: 'PT409', message: 'record changed; reload', details: server.tells && contactIds.has(sent.requestId) ? 'people_changed_contact_stored' : 'people_changed' } };
      }
      const fate = server.lose.shift();
      if (fate === 'request') return dropped;
      if (sent.recordContact) { server.contacts += 1; contactIds.add(sent.requestId); }
      server.stored = { ...server.stored, ...sent.changes, revision: server.stored.revision + 1 };
      last = sent.requestId;
      return fate === 'answer' ? dropped : answer();
    });
    return server;
  }
  const tap = async (label: string | RegExp) => { await press(getExposed(screen!.container, label)); await flush(); };
  const formStep = (label = 'Next step') => (getExposed(screen!.container, label) as HTMLTextAreaElement).value;
  const openPeople = async () => { screen = await render(h(CoordinatorPeopleScreen)); await flush(); };

  // #16383: a contact whose answer was lost belongs to its unfinished update. A
  // refreshed list has a newer revision, and that did not make it a new contact.
  it.each<[string, 'answer' | 'request', string | null, string | null, boolean, number]>([
    ['stored, more words', 'answer', 'Met', 'Met today at noon', false, 1],
    ['stored, nothing more typed', 'answer', 'Met', null, false, 1],
    ['stored, no words at all', 'answer', null, null, false, 1],
    ['never arrived, more words', 'request', 'Met', 'Met today at noon', false, 1],
    ['never arrived, no words at all', 'request', null, null, false, 1],
    ['stored, opened and closed once more, then a new contact', 'answer', 'Met', 'Met again on Friday', true, 2],
  ])('records the contact of one lost answer once after a swipe and a refreshed list: %s', async (_name, fate, first, more, openedTwice, wanted) => {
    const server = peopleServer();
    server.lose = [fate];
    await openPeople();
    await tap('Update Sam Rivera');
    if (first) await typeInto('Next step', first);
    await tap('Record contact now');
    expect(server.contacts).toBe(fate === 'answer' ? 1 : 0);
    await tap('Close Update Sam Rivera');
    await tap('Refresh people');
    await tap('Update Sam Rivera');
    if (openedTwice) { await tap('Close Update Sam Rivera'); await tap('Update Sam Rivera'); }
    if (more) await typeInto('Next step', more);
    await tap('Record contact now');
    expect(screen!.container.textContent).toContain('Contact recorded.');
    expect(server.contacts).toBe(wanted);
    expect(server.stored.nextStep).toBe(more ?? first ?? 'Invite to Friday meeting');
  });

  it('sends nothing more when the answer to the lost contact cannot be checked, and says so', async () => {
    const server = peopleServer();
    server.lose = ['answer'];
    await openPeople();
    await tap('Update Sam Rivera');
    await typeInto('Next step', 'Met');
    await tap('Record contact now');
    await tap('Close Update Sam Rivera');
    await tap('Refresh people');
    await tap('Update Sam Rivera');
    await typeInto('Next step', 'Met today');
    const reachable = port.rpc.getMockImplementation()!;
    port.rpc.mockImplementation(async (name, args) => (name === 'update_coordinator_people_current' ? { data: null, error: { message: 'connection dropped' } } : reachable(name, args)));
    await tap('Record contact now');
    expect(screen!.container.textContent).toContain('The update could not reach the service. Your text is still here; try again.');
    expect(screen!.container.textContent).not.toContain('Contact recorded.');
    expect(formStep()).toBe('Met today');
    port.rpc.mockImplementation(reachable);
    await tap('Record contact now');
    expect(screen!.container.textContent).toContain('Contact recorded.');
    expect(server.contacts).toBe(1);
    expect(server.stored.nextStep).toBe('Met today');
  });

  // #16383: a reload shows the record as it is, so once that sheet is closed the
  // next contact is a new one.
  it('records a new contact after a reload and a swipe, and none while that sheet stays open', async () => {
    const closings: [boolean, number][] = [[true, 2], [false, 1]];
    for (const [closed, wanted] of closings) {
      const server = peopleServer();
      server.lose = ['answer', 'answer'];
      await openPeople();
      await tap('Update Sam Rivera');
      for (const typed of ['Met', 'Met today']) { await typeInto('Next step', typed); await tap('Record contact now'); }
      expect(server.contacts).toBe(1);
      server.colleague('Bring the flyer');
      await typeInto('Next step', 'Met today at noon');
      await tap('Record contact now');
      await tap('Reload current record');
      if (closed) { await tap('Close Update Sam Rivera'); await tap('Update Sam Rivera'); }
      expect(formStep()).toBe('Bring the flyer');
      await tap('Record contact now');
      expect(screen!.container.textContent).toContain('Contact recorded.');
      expect(server.contacts).toBe(wanted);
      expect(server.stored.nextStep).toBe('Bring the flyer');
      await screen!.unmount();
      screen = null;
    }
  });

  // #16383: a colleague saves the person before the app can ask what became of a
  // contact without an answer. The refusal says whether that contact is on record.
  it.each<['en' | 'es', 'answer' | 'request', string | null, 'open' | 'swiped', boolean, boolean, number]>([
    ['en', 'answer', null, 'open', true, true, 1], ['es', 'answer', null, 'open', true, true, 1],
    ['en', 'answer', 'Met at noon', 'open', true, true, 1], ['es', 'answer', 'Met at noon', 'open', true, true, 1],
    ['en', 'answer', null, 'swiped', true, false, 1], ['es', 'answer', 'Met at noon', 'swiped', true, false, 1],
    ['en', 'request', null, 'open', true, false, 1], ['es', 'request', 'Met at noon', 'swiped', true, false, 1],
    // Until the database file is live the app does what it does today.
    ['en', 'answer', null, 'open', false, false, 2],
  ])('counts a contact once after a colleague saved on top (%s, %s lost, then %s, sheet %s, told %s)', async (language, fate, typed, sheet, tells, said, wanted) => {
    const [update, step, contact, reload, done, changed, recorded]: string[] = language === 'es'
      ? ['Actualizar a Sam Rivera', 'Próximo paso', 'Registrar contacto ahora', 'Volver a cargar el registro actual', 'Contacto registrado.',
        'Este registro cambió. Vuelve a cargar el registro actual antes de guardar; tu texto seguirá aquí.',
        'El contacto quedó registrado, pero este registro cambió después. Vuelve a cargar el registro actual antes de guardar; tu texto seguirá aquí.']
      : ['Update Sam Rivera', 'Next step', 'Record contact now', 'Reload current record', 'Contact recorded.',
        'This record changed. Reload the current record before saving; your text will stay here.',
        'The contact is recorded, but this record changed afterward. Reload the current record before saving; your text will stay here.'];
    port.language = language;
    const server = peopleServer();
    server.tells = tells;
    server.lose = [fate];
    await openPeople();
    await tap(update!);
    await typeInto(step!, 'Met');
    await tap(contact!);
    server.colleague('Bring the flyer');
    if (sheet === 'swiped') { await tap(`Close ${update}`); await tap('Refresh people'); await tap(update!); }
    if (typed) await typeInto(step!, typed);
    await tap(contact!);
    const shown = () => screen!.container.textContent ?? '';
    if (!shown().includes(done!)) {
      expect(shown().includes(recorded!)).toBe(said);
      expect(shown().includes(changed!)).toBe(!said);
      expect(server.stored.nextStep).toBe('Bring the flyer');
      await tap(reload!);
      expect(formStep(step!)).toBe('Bring the flyer');
      await tap(contact!);
    }
    expect(shown()).toContain(done!);
    expect(server.contacts).toBe(wanted);
  });

  // #16383: what the server has said about a contact, and the conflict with its sentence
  // and its Reload, belong to the update of that person. No way of leaving takes them
  // away: only a finished save, Cancel, Reload, or the end of the access.
  describe('an update left while the server has something to say about it', () => {
    const copy = {
      en: { update: 'Update Sam Rivera', step: 'Next step', contact: 'Record contact now', save: 'Save update', reload: 'Reload current record', cancel: 'Cancel', done: 'Contact recorded.', followUp: /^Needs follow-up · /, next: 'Next people',
        timeline: 'Contact timeline for Sam Rivera', checking: 'Checking the current record…', lost: 'The update could not reach the service.',
        recorded: 'The contact is recorded, but this record changed afterward. Reload the current record before saving; your text will stay here.',
        changed: 'This record changed. Reload the current record before saving; your text will stay here.' },
      es: { update: 'Actualizar a Sam Rivera', step: 'Próximo paso', contact: 'Registrar contacto ahora', save: 'Guardar actualización', reload: 'Volver a cargar el registro actual', cancel: 'Cancelar', done: 'Contacto registrado.', followUp: /^Necesita seguimiento · /, next: 'Personas siguientes',
        timeline: 'Historial de contactos de Sam Rivera', checking: 'Comprobando el registro actual…', lost: 'La actualización no pudo llegar al servicio.',
        recorded: 'El contacto quedó registrado, pero este registro cambió después. Vuelve a cargar el registro actual antes de guardar; tu texto seguirá aquí.',
        changed: 'Este registro cambió. Vuelve a cargar el registro actual antes de guardar; tu texto seguirá aquí.' },
    };
    const shown = () => screen!.container.textContent ?? '';
    const appNow = async (): Promise<Parameters<typeof syncResumeDraftContext>[0]> => (await import('../state/AppProvider')).useApp();
    const settle = async (more: Record<string, unknown> = {}) => { const app = await appNow(); await act(async () => { syncResumeDraftContext({ ...app, ...more }); }); };
    beforeEach(async () => { await settle({ session: null }); await settle(); });
    afterEach(async () => { await settle({ session: null }); });

    function start(language: 'en' | 'es') {
      port.language = language;
      const server = peopleServer();
      // A save's answer can be held back until the page is gone.
      const holding = { next: false, skip: 0, answer: null as (() => void) | null };
      const reply = port.rpc.getMockImplementation()!;
      port.rpc.mockImplementation(async (name, args) => {
        if (name === 'list_coordinator_people_lists') return { data: [LIST_1, { ...LIST_1, id: 'list-2', name: 'Second list' }], error: null };
        if (name === 'get_coordinator_people_page' && args?.p_list === 'list-2') return { data: { ...READY_PAGE, people: [], nextCursor: null }, error: null };
        if (name === 'get_coordinator_people_history') return { data: { entries: [], nextCursor: null }, error: null };
        const result = await reply(name, args);
        if (name === 'get_coordinator_people_page') return { ...result, data: { ...(result.data as object), nextCursor: 'mem-1' } };
        if (name === 'update_coordinator_people_current' && holding.next && holding.skip-- <= 0) {
          holding.next = false;
          await new Promise<void>((resolve) => { holding.answer = resolve; });
        }
        return result;
      });
      return { server, holding };
    }
    const leavePage = async () => { await screen!.unmount(); screen = null; };
    type Way = 'closed' | 'the list refreshed' | 'another list' | 'a filter' | 'the next people' | 'the timeline' | 'adding a worker' | 'another page of the app' | 'a check of the session';
    const ways: Record<Way, (w: typeof copy.en) => Promise<void>> = {
      'closed': async () => undefined,
      'the list refreshed': async () => { await tap('Refresh people'); },
      'another list': async () => { await tap('Second list'); await tap('Spring organizing'); },
      'a filter': async (w: typeof copy.en) => { await tap(w.followUp); },
      'the next people': async (w: typeof copy.en) => { await tap(w.next); },
      'the timeline': async (w: typeof copy.en) => { await tap(w.timeline); await tap(/^(?:Close|Cerrar) /); },
      'adding a worker': async () => { await tap(/^(?:Add a worker to this list|Añadir un trabajador a esta lista)$/); await tap(/^(?:Close|Cerrar) /); },
      'another page of the app': async () => { await leavePage(); await openPeople(); },
      'a check of the session': async () => { await leavePage(); await settle({ mode: 'booting', dashboard: null }); await settle(); await openPeople(); },
    };
    const everyWay = Object.keys(ways) as Way[];

    async function reloadsAndCountsOnce(w: typeof copy.en, server: ReturnType<typeof peopleServer>, total: number) {
      const sent = server.updates;
      await tap(w.save);
      expect(server.updates).toBe(sent);
      await tap(w.reload);
      expect(shown()).not.toContain(w.recorded);
      expect(formStep(w.step)).toBe('Bring the flyer');
      await tap(w.contact);
      expect(shown()).toContain(w.done);
      expect(server.contacts).toBe(total);
      expect(server.stored.nextStep).toBe('Bring the flyer');
    }

    it.each(everyWay.flatMap((way): ['en' | 'es', Way, string | null][] => [['en', way, null], ['es', way, null], ['en', way, 'Met at noon']]))(
      'still says that the contact is recorded, and offers Reload (%s, left by %s, typed %s)', async (language, way, typed) => {
      const w = copy[language];
      const { server } = start(language);
      server.lose = ['answer'];
      await openPeople();
      await tap(w.update);
      await tap(w.contact);
      server.colleague('Bring the flyer');
      if (typed) await typeInto(w.step, typed);
      await tap(w.contact);
      expect(shown()).toContain(w.recorded);
      await tap(`Close ${w.update}`);
      await ways[way](w);
      await tap(w.update);
      expect(shown()).toContain(w.recorded);
      if (typed) expect(shown().includes(typed) || formStep(w.step) === typed).toBe(true);
      await reloadsAndCountsOnce(w, server, 1);
    });

    it.each(everyWay.map((way): [Way] => [way]))('still says that the record changed when no contact of theirs is on it (left by %s)', async (way) => {
      const w = copy.en;
      const { server } = start('en');
      await openPeople();
      await tap(w.update);
      server.colleague('Bring the flyer');
      await tap(w.contact);
      expect(shown()).toContain(w.changed);
      await tap(`Close ${w.update}`);
      await ways[way](w);
      await tap(w.update);
      expect(shown()).toContain(w.changed);
      await reloadsAndCountsOnce(w, server, 1);
    });

    // The sheet cannot be closed while a save runs, but the page can be left.
    type Page = 'another page of the app' | 'a check of the session';
    const pages: Page[] = ['another page of the app', 'a check of the session'];
    const languages: ('en' | 'es')[] = ['en', 'es'];
    const backs: ('before' | 'after')[] = ['before', 'after'];
    const away: Record<Page, () => Promise<void>> = { 'another page of the app': async () => undefined, 'a check of the session': async () => { await settle({ mode: 'booting', dashboard: null }); await settle(); } };
    const letAnswer = async (holding: { answer: (() => void) | null }) => { await act(async () => { holding.answer!(); }); await flush(); };
    it.each(pages.flatMap((page) => languages.flatMap((language) => backs.map((back): ['en' | 'es', Page, 'before' | 'after'] => [language, page, back]))))(
      'tells it when the answer comes while the page is gone (%s, %s, back %s it)', async (language, page, back) => {
      const w = copy[language];
      const { server, holding } = start(language);
      server.lose = ['answer'];
      await openPeople();
      await tap(w.update);
      await tap(w.contact);
      server.colleague('Bring the flyer');
      holding.next = true;
      await tap(w.contact);
      await leavePage();
      await away[page]();
      if (back === 'before') {
        await openPeople();
        await tap(w.update);
        expect(shown()).toContain(w.checking);
        expect(shown()).not.toContain(w.save);
        await letAnswer(holding);
      } else {
        await letAnswer(holding);
        await openPeople();
        await tap(w.update);
      }
      expect(shown()).toContain(w.recorded);
      await reloadsAndCountsOnce(w, server, 1);
    });

    // #16739: two contacts without an answer, one of them on record, and a colleague's save. The server
    // confirms the recorded one, and the page is left before the other one was asked about.
    it.each(pages.flatMap((page) => languages.flatMap((language) => backs.flatMap((back): ['en' | 'es', Page, 'before' | 'after', 'first' | 'second'][] => [[language, page, back, 'first'], [language, page, back, 'second']]))))(
      'tells it also with another contact still without an answer (%s, %s, back %s it, the %s one is recorded)', async (language, page, back, recorded) => {
      const w = copy[language];
      const { server, holding } = start(language);
      await openPeople();
      await tap(w.update);
      const network = port.rpc.getMockImplementation()!;
      const neverArrives = async () => {
        port.rpc.mockImplementation(async (name, args) => (name === 'update_coordinator_people_current' ? { data: null, error: { message: 'connection dropped' } } : network(name, args)));
        await tap(w.contact);
        port.rpc.mockImplementation(network);
      };
      const answerGetsLost = async () => { server.lose = ['answer']; await tap(w.contact); };
      await typeInto(w.step, 'Called');
      await (recorded === 'first' ? answerGetsLost() : neverArrives());
      await typeInto(w.step, 'Called at noon');
      await (recorded === 'first' ? neverArrives() : answerGetsLost());
      expect(server.contacts).toBe(1);
      server.colleague('Bring the flyer');
      // The recorded one is sent again, and its answer is held back: at once with the words that are still
      // there, or after a press with newer words was refused.
      if (recorded === 'first') { await typeInto(w.step, 'Called in the evening'); holding.skip = 1; }
      holding.next = true;
      await tap(w.contact);
      await leavePage();
      await away[page]();
      if (back === 'before') { await openPeople(); await tap(w.update); await letAnswer(holding); }
      else { await letAnswer(holding); await openPeople(); await tap(w.update); }
      expect(shown()).toContain(w.recorded);
      await reloadsAndCountsOnce(w, server, 1);
    });

    it.each<[string, 'answer' | 'request' | null, boolean, 'before' | 'after', number]>([
      ['its answer is lost', 'answer', false, 'before', 1], ['its answer is lost', 'answer', false, 'after', 1],
      ['its answer is lost and a colleague saves', 'answer', true, 'before', 1], ['its answer is lost and a colleague saves', 'answer', true, 'after', 1],
      ['it never arrives', 'request', false, 'before', 1], ['it never arrives', 'request', false, 'after', 1],
      // Stored and answered: the next contact is a new one.
      ['it is stored', null, false, 'before', 2], ['it is stored', null, false, 'after', 2],
    ])('counts a contact right when the page is left during its first send and %s (%s, colleague %s, back %s it)', async (_what, fate, colleague, back, total) => {
      const w = copy.en;
      const { server, holding } = start('en');
      if (fate) server.lose = [fate];
      await openPeople();
      await tap(w.update);
      await typeInto(w.step, 'Met');
      holding.next = true;
      await tap(w.contact);
      await leavePage();
      if (colleague) server.colleague('Bring the flyer');
      if (back === 'after') await letAnswer(holding);
      await openPeople();
      await tap(w.update);
      if (back === 'before') await letAnswer(holding);
      // Stored: the form shows the person as the server has them.
      expect(formStep(w.step)).toBe(colleague ? 'Bring the flyer' : 'Met');
      await tap(w.contact);
      expect(shown()).toContain(w.done);
      expect(server.contacts).toBe(total);
    });

    it.each<[string, () => Promise<void>]>([
      ['another role', async () => { await settle({ organizationRoles: [], chapterRoles: [], authorizedRoles: [] }); await settle(); }],
      ['another campaign', async () => { await settle({ dashboard: { member: { chapterID: 'ch-south' } }, chapterMemberships: [{ chapterID: 'ch-south', organizationID: port.organizationID, selected: true }] }); await settle(); }],
      ['another person', async () => { await settle({ session: { user: { id: 'coord-2' } } }); await settle(); }],
      ['the sign-out', async () => { await settle({ mode: 'unauthenticated', session: null }); await settle(); }],
    ])('keeps nothing over %s, also when an answer comes later', async (_what, end) => {
      const w = copy.en;
      const { server, holding } = start('en');
      server.lose = ['answer'];
      await openPeople();
      await tap(w.update);
      await typeInto(w.step, 'Met');
      await tap(w.contact);
      server.colleague('Bring the flyer');
      holding.next = true;
      await tap(w.contact);
      await leavePage();
      await end();
      await letAnswer(holding);
      await openPeople();
      await tap(w.update);
      expect(shown()).not.toContain(w.recorded);
      expect(shown()).not.toContain(w.changed);
      expect(shown()).not.toContain('Met');
      expect(formStep(w.step)).toBe('Bring the flyer');
    });

    it.each<'cancel' | 'reload'>(['cancel', 'reload'])('ends with %s, and the next contact is a new one', async (how) => {
      const w = copy.en;
      const { server } = start('en');
      server.lose = ['answer'];
      await openPeople();
      await tap(w.update);
      await tap(w.contact);
      server.colleague('Bring the flyer');
      await tap(w.contact);
      if (how === 'reload') await tap(w.reload);
      await tap(how === 'cancel' ? w.cancel : `Close ${w.update}`);
      await tap('Refresh people');
      await tap(w.update);
      expect(shown()).not.toContain(w.recorded);
      await tap(w.contact);
      expect(shown()).toContain(w.done);
      expect(server.contacts).toBe(2);
    });
  });

  // After Cancel on a save without an answer, the page's older next step was
  // sent over the person's own stored one.
  it.each<['en' | 'es', 'save' | 'contact', 'answer' | 'request']>([
    ['en', 'save', 'answer'], ['en', 'contact', 'answer'], ['en', 'contact', 'request'],
    ['es', 'save', 'answer'], ['es', 'contact', 'answer'],
  ])('reads the person again after Cancel on a save without an answer (%s, %s, %s)', async (language, first, fate) => {
    const [update, step, save, contact, cancel, recorded, checking, failed, again]: string[] = language === 'es'
      ? ['Actualizar a Sam Rivera', 'Próximo paso', 'Guardar actualización', 'Registrar contacto ahora', 'Cancelar', 'Contacto registrado.',
        'Comprobando el registro actual…', 'No se pudo comprobar el registro actual, así que no se abrió para cambiarlo. No se envió nada; inténtalo de nuevo.', 'Intentar de nuevo']
      : ['Update Sam Rivera', 'Next step', 'Save update', 'Record contact now', 'Cancel', 'Contact recorded.',
        'Checking the current record…', 'The current record could not be checked, so it did not open for changes. Nothing was sent; try again.', 'Try again'];
    port.language = language;
    const server = peopleServer();
    server.lose = [fate];
    await openPeople();
    await tap(update!);
    await typeInto(step!, 'Call Tuesday');
    await tap(first === 'save' ? save! : contact!);
    await tap(cancel!);
    const sentBefore = server.updates;
    server.failReads = 1;
    let answerRead = () => {};
    server.holdRead = new Promise((resolve) => { answerRead = resolve; });
    await tap(update!);
    expect(screen!.container.textContent).toContain(checking);
    expect(aloud).toContain(checking);
    expect(screen!.container.textContent).not.toContain(save);
    answerRead();
    await flush();
    expect(screen!.container.textContent).toContain(failed);
    expect(screen!.container.querySelector('textarea')).toBeNull();
    await tap(again!);
    expect(server.reads).toBe(2);
    expect(server.updates).toBe(sentBefore);
    const kept = fate === 'answer' ? 'Call Tuesday' : 'Invite to Friday meeting';
    expect(formStep(step!)).toBe(kept);
    expect(screen!.container.querySelector('[data-testid="coordinator-people-unsaved-draft"]')).toBeNull();
    const before = server.contacts;
    await tap(contact!);
    expect(screen!.container.textContent).toContain(recorded);
    expect(server.contacts).toBe(before + 1);
    expect(server.stored.nextStep).toBe(kept);
  });

  it('checks again next time when the check after Cancel is closed, and opens at once when nothing is unanswered', async () => {
    const server = peopleServer();
    server.lose = ['answer'];
    await openPeople();
    await tap('Update Sam Rivera');
    await typeInto('Next step', 'Call Tuesday');
    await tap('Save update');
    await tap('Cancel');
    server.failReads = 1;
    await tap('Update Sam Rivera');
    await tap('Cancel');
    await tap('Update Sam Rivera');
    expect(server.reads).toBe(2);
    expect(formStep()).toBe('Call Tuesday');
    await tap('Cancel');
    await tap('Update Sam Rivera');
    expect(server.reads).toBe(2);
    expect(formStep()).toBe('Call Tuesday');
  });

  // The words typed last stay, also when a colleague changes the person twice.
  it('keeps the second set of unsaved words after a second change by somebody else', async () => {
    const server = peopleServer();
    await openPeople();
    await tap('Update Sam Rivera');
    await typeInto('Next step', 'First words');
    await tap('Close Update Sam Rivera');
    server.colleague('Colleague one');
    await tap('Refresh people');
    await tap('Update Sam Rivera');
    await typeInto('Next step', 'Second words');
    server.colleague('Colleague two');
    await tap('Save update');
    await tap('Reload current record');
    expect(formStep()).toBe('Colleague two');
    expect(screen!.container.querySelector('[data-testid="coordinator-people-unsaved-draft"]')?.textContent).toContain('Second words');
    expect(screen!.container.textContent).toContain('Latest values are in the form.');
    expect(server.stored.nextStep).toBe('Colleague two');
  });

  it('loads and paginates contact timeline in group time zone', async () => {
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'get_coordinator_people_history') {
        if (args?.p_before_id === 'h-2') {
          return {
            data: {
              entries: [{ id: 'h-1', kind: 'next_step', recordedAt: '2026-12-08T15:00:00Z', nextStep: 'Older step' }],
              nextCursor: null,
            },
            error: null,
          };
        }
        return {
          data: {
            entries: [{ id: 'h-2', kind: 'contact', recordedAt: '2026-12-10T18:30:00Z', nextStep: null }],
            nextCursor: { before: '2026-12-10T18:30:00Z', id: 'h-2' },
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    await press(getExposed(screen.container, 'Contact timeline for Sam Rivera'));
    await flush();
    expect(screen.container.textContent).toContain('Contact timeline · Sam Rivera');
    expect(screen.container.textContent).toContain('Contact recorded');
    expect(screen.container.textContent).toContain('Dec 10, 2026');

    await press(getExposed(screen.container, 'Load older entries'));
    await flush();
    expect(screen.container.textContent).toContain('Next step updated');
    expect(screen.container.textContent).toContain('Older step');
  });

  it('immediately revokes access and clears protected records and drafts on 42501', async () => {
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'update_coordinator_people_current') {
        return { data: null, error: { code: '42501', message: 'people access refused' } };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');

    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await press(getExposed(screen.container, 'Save update'));
    await flush();

    const text = screen.container.textContent ?? '';
    expect(text).toContain('You no longer have access to this list.');
    expect(text).not.toContain('Sam Rivera');
    expect(text).not.toContain('Spring organizing');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();
  });

  it('ignores stale page responses when switching between lists in the selected campaign', async () => {
    let resolveList1Page: ((value: { data: unknown; error: unknown }) => void) | null = null;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1, LIST_1_SECOND], error: null };
      if (name === 'get_coordinator_people_page') {
        if (args?.p_list === 'list-1') {
          return new Promise<{ data: unknown; error: unknown }>((resolve) => { resolveList1Page = resolve; });
        }
        return {
          data: {
            people: [{ ...PERSON_1, id: 'mem-2', name: 'Alex Morgan', chapter: 'North campaign', stageId: 'st-3' }],
            nextCursor: null,
            filterCounts: { total: 40, chapters: { 'ch-north': 40 }, stages: { 'st-3': 40 }, followUp: 25 },
            goal: null,
            privacyReason: null,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    // Switch to list-1b while list-1's page is still pending.
    await press(getExposed(screen.container, 'North autumn drive'));
    await flush();
    expect(screen.container.textContent).toContain('Alex Morgan');

    // Late response from list-1 must be ignored.
    resolveList1Page!({ data: READY_PAGE, error: null });
    await flush();
    expect(screen.container.textContent).toContain('Alex Morgan');
    expect(screen.container.textContent).not.toContain('Sam Rivera');
  });

  it('synchronously clears selected-chapter people, goal, counts, open timeline, and discards stale replies when organization grant is narrowed to chapter-only', async () => {
    let resolveStaleHistory: ((value: { data: unknown; error: unknown }) => void) | null = null;
    let listCalls = 0;
    let resolveNarrowedLists: ((value: { data: unknown; error: unknown }) => void) | null = null;

    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_coordinator_people_lists') {
        listCalls += 1;
        if (listCalls === 1) return { data: [LIST_1, LIST_1_SECOND], error: null };
        return new Promise<{ data: unknown; error: unknown }>((resolve) => { resolveNarrowedLists = resolve; });
      }
      if (name === 'get_coordinator_people_page') {
        if (args?.p_list === 'list-1b') {
          return {
            data: {
              people: [{ ...PERSON_1, id: 'mem-2', name: 'Alex Morgan', chapter: 'North campaign', stageId: 'st-3', nextStep: 'Org-scoped note' }],
              nextCursor: null,
              filterCounts: { total: 45, chapters: { 'ch-north': 45 }, stages: { 'st-3': 45 }, followUp: 25 },
              goal: { completed: 25, target: 45 },
              privacyReason: null,
            },
            error: null,
          };
        }
        return { data: READY_PAGE, error: null };
      }
      if (name === 'get_coordinator_people_history') {
        return new Promise<{ data: unknown; error: unknown }>((resolve) => { resolveStaleHistory = resolve; });
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    // Open second list in selected chapter and open Alex Morgan's timeline.
    await press(getExposed(screen.container, 'North autumn drive'));
    await flush();
    expect(screen.container.textContent).toContain('Alex Morgan');
    expect(screen.container.textContent).toContain('25 of 45 · 56%');
    expect(screen.container.textContent).toContain('Org-scoped note');

    await press(getExposed(screen.container, 'Contact timeline for Alex Morgan'));
    await flush();
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).not.toBeNull();

    // Narrow scope: lose organizationRoles=['coordinator'] while keeping chapterRoles=['coordinator']
    // (authorizedRoles stays ['coordinator'], matching deriveLiveStaffRoles).
    port.organizationRoles = [];
    await screen.rerender(h(CoordinatorPeopleScreen));

    // Synchronously cleared BEFORE the fresh list RPC resolves!
    const narrowedText = screen.container.textContent ?? '';
    expect(narrowedText).not.toContain('Alex Morgan');
    expect(narrowedText).not.toContain('North autumn drive');
    expect(narrowedText).not.toContain('Org-scoped note');
    expect(narrowedText).not.toContain('25 of 45');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();
    expect(listCalls).toBe(2);

    // Resolving the pre-narrowing history RPC must NOT leak onto screen.
    resolveStaleHistory!({
      data: {
        entries: [{ id: 'h-old', kind: 'next_step', recordedAt: '2026-12-10T18:30:00Z', nextStep: 'Leaked old history' }],
        nextCursor: null,
      },
      error: null,
    });
    await flush();
    expect(screen.container.textContent).not.toContain('Leaked old history');
    expect(screen.container.textContent).not.toContain('Alex Morgan');

    // Fresh list read restores selected chapter's authorized list.
    resolveNarrowedLists!({ data: [LIST_1], error: null });
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
    expect(screen.container.textContent).not.toContain('Alex Morgan');
  });

  it('revokes and clears cards, goal, counts and replacement sheets when a 403/42501 refusal arrives after the 20s timeline timeout', async () => {
    vi.useFakeTimers();
    let resolveHistory: ((value: { data: unknown; error: unknown; status?: number }) => void) | null = null;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'get_coordinator_people_history') {
        return new Promise<{ data: unknown; error: unknown; status?: number }>((resolve) => { resolveHistory = resolve; });
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
    expect(screen.container.textContent).toContain('30 of 50 · 60%');

    // Open timeline -> hangs past 20s READ_DEADLINE_MS -> timeout error shown.
    await press(getExposed(screen.container, 'Contact timeline for Sam Rivera'));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_050); });
    await flush();
    expect(screen.container.textContent).toContain('Contact timeline could not be loaded.');

    // Close the timeline sheet and open the editor sheet in its place.
    await press(getExposed(screen.container, 'Close timeline'));
    await flush();
    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).not.toBeNull();

    // Now the original timed-out timeline RPC returns a late 403/42501 refusal.
    resolveHistory!({ data: null, error: { code: '42501', message: 'people access refused' }, status: 403 });
    await flush();

    const text = screen.container.textContent ?? '';
    expect(text).toContain('You no longer have access to this list.');
    expect(text).not.toContain('Sam Rivera');
    expect(text).not.toContain('Spring organizing');
    expect(text).not.toContain('30 of 50');
    expect(text).not.toContain('Contacted · 35');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();
  });

  it('revokes and clears the screen when a 403/42501 refusal arrives after the 20s save timeout and editor dismissal', async () => {
    vi.useFakeTimers();
    let resolveUpdate: ((value: { data: unknown; error: unknown; status?: number }) => void) | null = null;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'update_coordinator_people_current') {
        return new Promise<{ data: unknown; error: unknown; status?: number }>((resolve) => { resolveUpdate = resolve; });
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await typeInto('Next step', 'Pending note');
    await press(getExposed(screen.container, 'Save update'));
    await flush();

    await act(async () => { await vi.advanceTimersByTimeAsync(20_050); });
    await flush();
    expect(screen.container.textContent).toContain('The update could not reach the service.');

    await press(getExposed(screen.container, 'Cancel'));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');

    resolveUpdate!({ data: null, error: { code: '42501', message: 'people access refused' }, status: 403 });
    await flush();

    const text = screen.container.textContent ?? '';
    expect(text).toContain('You no longer have access to this list.');
    expect(text).not.toContain('Sam Rivera');
    expect(text).not.toContain('30 of 50');
  });

  it('ignores a late 403/42501 refusal from a retired scope after switching to a newly authorized scope', async () => {
    vi.useFakeTimers();
    let resolveOldHistory: ((value: { data: unknown; error: unknown; status?: number }) => void) | null = null;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'get_coordinator_people_history') {
        return new Promise<{ data: unknown; error: unknown; status?: number }>((resolve) => { resolveOldHistory = resolve; });
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    await press(getExposed(screen.container, 'Contact timeline for Sam Rivera'));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_050); });
    await flush();

    // Switch to a different coordinator account/scope before the old refusal arrives.
    port.userId = 'coord-2';
    await screen.rerender(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');

    // Late refusal from coord-1's retired scope must NOT revoke coord-2's active visit.
    resolveOldHistory!({ data: null, error: { code: '42501', message: 'people access refused' }, status: 403 });
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
    expect(screen.container.textContent).not.toContain('You no longer have access to this list.');
  });

  it('retries a failed page load for the currently selected list and filters instead of jumping back to the first list', async () => {
    let list2PageCalls = 0;
    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1, LIST_1_SECOND], error: null };
      if (name === 'get_coordinator_people_page') {
        if (args?.p_list === 'list-1b') {
          list2PageCalls += 1;
          if (list2PageCalls === 1) return { data: null, error: { code: '50000', message: 'transient error' } };
          return {
            data: {
              people: [{ ...PERSON_1, id: 'mem-2', name: 'Alex Morgan', chapter: 'North campaign', stageId: 'st-3' }],
              nextCursor: null,
              filterCounts: { total: 40, chapters: { 'ch-north': 40 }, stages: { 'st-3': 40 }, followUp: 25 },
              goal: null,
              privacyReason: null,
            },
            error: null,
          };
        }
        return { data: READY_PAGE, error: null };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    await press(getExposed(screen.container, 'North autumn drive'));
    await flush();
    expect(screen.container.textContent).toContain('People could not be loaded.');

    await press(getExposed(screen.container, 'Try again'));
    await flush();
    expect(screen.container.textContent).toContain('Selected list: North autumn drive');
    expect(screen.container.textContent).toContain('Alex Morgan');
  });

  it('drops non-selected campaign lists even with org or campaign grants, and clears the prior campaign synchronously when switching selected campaign', async () => {
    const requestedPages: string[] = [];
    const chapterA: MockMembershipRow = {
      chapterID: 'ch-north',
      organizationID: 'org-1',
      name: 'North campaign',
      region: 'North',
      selected: true,
      pinned: true,
      lastSelectedAt: '2026-12-16T10:00:00Z',
      joinedAt: '2025-01-01T00:00:00Z',
      roles: ['coordinator'],
      organizationRoles: ['coordinator'],
      chapterRoles: ['coordinator'],
    };
    const chapterB: MockMembershipRow = {
      chapterID: 'ch-south',
      organizationID: 'org-1',
      name: 'South campaign',
      region: 'South',
      selected: false,
      pinned: false,
      lastSelectedAt: '2026-12-15T10:00:00Z',
      joinedAt: '2025-02-01T00:00:00Z',
      roles: ['coordinator'],
      organizationRoles: ['coordinator'],
      chapterRoles: ['coordinator'],
    };
    port.organizationRoles = ['coordinator'];
    port.chapterRoles = ['coordinator'];
    port.authorizedRoles = ['coordinator'];
    port.chapterMemberships = [chapterA, chapterB];

    port.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1, LIST_2], error: null };
      if (name === 'get_coordinator_people_page') {
        requestedPages.push(String(args?.p_list ?? ''));
        if (args?.p_list === 'list-2') {
          return {
            data: {
              people: [{ ...PERSON_1, id: 'mem-south', name: 'Alex Morgan', chapter: 'South campaign', stageId: 'st-3', nextStep: 'South step' }],
              nextCursor: null,
              filterCounts: { total: 45, chapters: { 'ch-south': 45 }, stages: { 'st-3': 45 }, followUp: 25 },
              goal: { completed: 25, target: 45 },
              privacyReason: null,
            },
            error: null,
          };
        }
        return { data: READY_PAGE, error: null };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();

    // Only selected chapter A is shown; chapter B's list is dropped, never loaded.
    expect(screen.container.textContent).toContain('Sam Rivera');
    expect(screen.container.textContent).not.toContain('Autumn drive');
    expect(screen.container.textContent).not.toContain('Alex Morgan');
    expect(requestedPages).toEqual(['list-1']);

    // Open editor with an unsaved draft on A, then switch selected chapter from A to B.
    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await typeInto('Next step', 'Unsaved Campaign A draft');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).not.toBeNull();

    port.selectedChapterID = 'ch-south';
    port.chapterMemberships = [
      { ...chapterA, selected: false },
      { ...chapterB, selected: true },
    ];
    await screen.rerender(h(CoordinatorPeopleScreen));

    // Prior selected chapter A and its open sheet/draft clear synchronously.
    const switchedText = screen.container.textContent ?? '';
    expect(switchedText).not.toContain('Sam Rivera');
    expect(switchedText).not.toContain('Unsaved Campaign A draft');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();

    await flush();
    expect(screen.container.textContent).toContain('Alex Morgan');
    expect(screen.container.textContent).toContain('Autumn drive');
    expect(screen.container.textContent).not.toContain('Spring organizing');
  });

  it('synchronously clears cards, goal, counts, open editor and draft when the selected campaign loses its published Campaign lead grant', async () => {
    const chapterA: MockMembershipRow = {
      chapterID: 'ch-north',
      organizationID: 'org-1',
      name: 'North campaign',
      region: 'North',
      selected: true,
      pinned: true,
      lastSelectedAt: '2026-12-16T10:00:00Z',
      joinedAt: '2025-01-01T00:00:00Z',
      roles: ['coordinator'],
      organizationRoles: [],
      chapterRoles: ['coordinator'],
    };
    port.organizationRoles = [];
    port.chapterRoles = ['coordinator'];
    port.authorizedRoles = ['coordinator'];
    port.chapterMemberships = [chapterA];
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
    expect(screen.container.textContent).toContain('30 of 50 · 60%');

    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await typeInto('Next step', 'Private draft on A');

    // Selected chapter loses its published Coordinator grant.
    port.chapterMemberships = [{ ...chapterA, chapterRoles: [], roles: [] }];
    await screen.rerender(h(CoordinatorPeopleScreen));

    const cleared = screen.container.textContent ?? '';
    expect(cleared).not.toContain('Sam Rivera');
    expect(cleared).not.toContain('30 of 50');
    expect(cleared).not.toContain('Private draft on A');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();

    await flush();
    expect(screen.container.textContent).not.toContain('Sam Rivera');
    expect(screen.container.textContent).toContain('Your campaign lead access for this campaign changed or could not be confirmed yet.');
    expect(getExposed(screen.container, 'Check access again')).toBeTruthy();
  });

  // #15872: the search is the website's; nobody could be put on a list before.
  describe('adding a worker by name', () => {
    type Reply = { data: unknown; error: unknown };
    let candidates: { userId: string; fullName: string; chapterName: string }[] = [];
    let addReply: (member: string) => Promise<Reply>;
    let searchReply: () => Promise<Reply>;
    let listsNow: unknown[] = [];
    const record = (id: string, more: Record<string, unknown> = {}) => ({ id, stageId: null, lastContactAt: null, nextStep: '', needsFollowUp: false, revision: 1, ...more });
    const called = (name: string) => port.rpc.mock.calls.filter(([call]) => call === name).map(([, args]) => args);
    beforeEach(() => {
      listsNow = [LIST_1];
      candidates = [{ userId: 'mem-9', fullName: 'Zoe Fictional', chapterName: 'North campaign' }];
      addReply = async (member) => ({ data: record(member), error: null });
      searchReply = async () => ({ data: candidates, error: null });
      port.rpc.mockImplementation(async (name, args) => {
        if (name === 'list_coordinator_people_lists') return { data: listsNow, error: null };
        if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
        if (name === 'search_coordinator_people_candidates') return searchReply();
        if (name === 'add_coordinator_people_member') return addReply(String(args?.p_member));
        if (name === 'update_coordinator_people_current') return { data: record('mem-9', { revision: 2 }), error: null };
        return { data: null, error: null };
      });
    });
    const shown = () => screen!.container.textContent ?? '';
    async function open(name = 'Zoe') {
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await press(getExposed(screen.container, 'Add a worker to this list'));
      await flush();
      await typeInto('Find a worker to add', name);
      await press(getExposed(screen.container, 'Search workers'));
      await flush();
    }

    it('finds a worker, adds them and opens their record, although they are not on this page', async () => {
      await open(' Zoe ');
      expect(called('search_coordinator_people_candidates')).toEqual([{ p_list: 'list-1', p_query: 'Zoe' }]);
      expect(shown()).toContain('1 worker found.');
      await press(getExposed(screen!.container, 'Add Zoe Fictional'));
      await flush();
      expect(called('add_coordinator_people_member')).toEqual([{ p_list: 'list-1', p_member: 'mem-9' }]);
      expect(screen!.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();
      expect(shown()).toContain('Added Zoe Fictional to this list.');
      expect(aloud).toContain('Added this person to this list.');
      await press(getExposed(screen!.container, 'Update Zoe Fictional'));
      await flush();
      expect(aloud.filter((words) => words.includes('Zoe'))).toEqual([]);
      await typeInto('Next step', 'Visit on Monday');
      await press(getExposed(screen!.container, 'Record contact now'));
      await flush();
      expect(called('update_coordinator_people_current')[0]?.p_update).toMatchObject({ listId: 'list-1', memberId: 'mem-9', expectedRevision: 1, recordContact: true });
      expect(shown()).toContain('Contact recorded.');
    });

    it('searches from the keyboard, and does not draw a success with the mark of an error', async () => {
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await press(getExposed(screen.container, 'Add a worker to this list'));
      await flush();
      const field = getExposed(screen.container, 'Find a worker to add');
      await typeInto('Find a worker to add', 'Z');
      await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      expect(called('search_coordinator_people_candidates')).toEqual([]);
      await typeInto('Find a worker to add', 'Zoe');
      await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      await flush();
      expect(called('search_coordinator_people_candidates')).toHaveLength(1);
      await press(getExposed(screen.container, 'Add Zoe Fictional'));
      await flush();
      expect(screen.container.querySelector('[data-testid="people-outcome"]')?.textContent).toBe('Added Zoe Fictional to this list.');
    });

    // Where the buttons stand at large text is the shared sheet's rule alone
    // (#15926, bottomSheet.screen.test.tsx); this screen keeps no copy of it.
    it.each([1, 2])('hands its buttons to the shared sheet at every text size (%s)', async (fontScale) => {
      port.fontScale = fontScale;
      await open();
      const footer = () => screen!.container.querySelector('[data-testid="sheet-footer"]') as HTMLElement;
      expect(getExposed(footer(), 'Cancel')).toBeTruthy();
      await press(getExposed(screen!.container, 'Add Zoe Fictional'));
      await flush();
      await press(getExposed(screen!.container, 'Update Zoe Fictional'));
      await flush();
      for (const name of ['Save update', 'Record contact now', 'Cancel']) expect(getExposed(footer(), name)).toBeTruthy();
    });

    it('keeps the words of an update that was closed, and lets Cancel throw them away', async () => {
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      const open = async () => { await press(getExposed(screen!.container, 'Update Sam Rivera')); await flush(); };
      const step = () => (getExposed(screen!.container, 'Next step') as HTMLTextAreaElement).value;
      await open();
      await typeInto('Next step', 'Half a thought');
      await press(getExposed(screen.container, 'Close Update Sam Rivera'));
      await flush();
      await open();
      expect(step()).toBe('Half a thought');
      await press(getExposed(screen.container, 'Cancel'));
      await flush();
      await open();
      expect(step()).toBe('Invite to Friday meeting');
    });

    // #15889: at the largest text sizes the answer stood just above the screen.
    it('goes to its answer after an update is saved and after a worker is added, and nowhere before', async () => {
      pageScrolls.length = 0;
      await open();
      expect(pageScrolls).toEqual([]);
      await press(getExposed(screen!.container, 'Add Zoe Fictional'));
      await flush();
      expect(pageScrolls).toEqual([{ y: 0, animated: false }]);
      await press(getExposed(screen!.container, 'Update Sam Rivera'));
      await flush();
      await press(getExposed(screen!.container, 'Save update'));
      await flush();
      expect(screen!.container.querySelector('[data-testid="people-outcome"]')?.textContent).toBe('Update saved.');
      expect(pageScrolls).toHaveLength(2);
    });

    // #15889: words closed unsaved were kept by person and revision, so a
    // colleague's change of that person took them away without a word.
    it.each<['en' | 'es', string, string, string, string]>([['en', 'Update Sam Rivera', 'Next step', 'Your unsaved draft', 'Latest values are in the form.'],
      ['es', 'Actualizar a Sam Rivera', 'Próximo paso', 'Tu borrador sin guardar', 'El formulario contiene los valores más recientes.']])(
      'shows words closed unsaved beside a colleague’s newer values, and sends only what is in the form (%s)', async (language, update, step, draft, notice) => {
      port.language = language;
      let people = READY_PAGE.people;
      const answer = port.rpc.getMockImplementation();
      port.rpc.mockImplementation(async (name, args) => (name === 'get_coordinator_people_page' ? { data: { ...READY_PAGE, people }, error: null } : answer!(name, args)));
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      const reopen = async () => { await press(getExposed(screen!.container, 'Refresh people')); await flush(); await press(getExposed(screen!.container, update)); await flush(); };
      const field = () => (getExposed(screen!.container, step) as HTMLTextAreaElement).value;
      const apart = () => screen!.container.querySelector('[data-testid="coordinator-people-unsaved-draft"]')?.textContent ?? null;
      const close = async () => { await press(getExposed(screen!.container, new RegExp(`(?:Close|Cerrar) ${update}`))); await flush(); };
      const colleague = (nextStep: string) => { people = people.map((person) => (person.name === 'Sam Rivera' ? { ...person, nextStep, revision: person.revision + 1 } : person)); };
      await press(getExposed(screen.container, update)); await flush();
      await close();
      // Opened and closed without a word: a colleague's change is no draft.
      colleague('Invite to Saturday meeting');
      await reopen();
      expect(field()).toBe('Invite to Saturday meeting');
      expect(apart()).toBeNull();
      await typeInto(step, 'Half a thought');
      await close();
      colleague('Bring the card');
      await reopen();
      expect(field()).toBe('Bring the card');
      expect(shown()).toContain(notice);
      expect(apart()).toContain(draft);
      expect(apart()).toContain('Half a thought');
      // They stay until they are used or thrown away.
      await close(); await reopen();
      expect(apart()).toContain('Half a thought');
      await press(getExposed(screen.container, language === 'es' ? 'Cancelar' : 'Cancel')); await flush();
      await reopen();
      expect(apart()).toBeNull();
    });

    // The page says the text will stay: that is the text it just refused, also in
    // an update that opened with earlier words standing apart (#15889).
    // A field that was not touched again keeps the earlier words, whether the
    // newer values come by Reload or by opening the update again.
    it.each<['words' | 'a tap', 'reload' | 'reopen', 'en' | 'es']>([
      ['words', 'reload', 'en'], ['words', 'reopen', 'en'], ['a tap', 'reload', 'en'], ['a tap', 'reopen', 'en'],
      ['words', 'reload', 'es'], ['words', 'reopen', 'es'], ['a tap', 'reload', 'es'], ['a tap', 'reopen', 'es'],
    ])(
      'keeps what was typed under an earlier draft when a colleague changes the person again (%s, %s, %s)', async (again, way, language) => {
      const [update, step, save, reload, followUp]: [string, string, string, string, string] = language === 'es'
        ? ['Actualizar a Sam Rivera', 'Próximo paso', 'Guardar actualización', 'Volver a cargar el registro actual', 'Necesita seguimiento']
        : ['Update Sam Rivera', 'Next step', 'Save update', 'Reload current record', 'Needs follow-up'];
      const close = async () => { await press(getExposed(screen!.container, new RegExp(`(?:Close|Cerrar) ${update}`))); await flush(); };
      const reopen = async () => { await press(getExposed(screen!.container, 'Refresh people')); await flush(); await press(getExposed(screen!.container, update)); await flush(); };
      const colleague = (nextStep: string) => { people = people.map((person) => (person.name === 'Sam Rivera' ? { ...person, nextStep, needsFollowUp: false, revision: person.revision + 1 } : person)); };
      port.language = language;
      let people = READY_PAGE.people.map((person) => ({ ...person, needsFollowUp: false }));
      const answer = port.rpc.getMockImplementation();
      port.rpc.mockImplementation(async (name, args) => {
        if (name === 'get_coordinator_people_page') return { data: { ...READY_PAGE, people }, error: null };
        if (name === 'update_coordinator_people_current') return { data: null, error: { code: 'PT409', message: 'conflict' }, status: 409 };
        if (name === 'get_coordinator_people_person') return { data: { id: 'mem-1', stageId: null, lastContactAt: null, nextStep: 'Changed twice', needsFollowUp: false, revision: 99 }, error: null };
        return answer!(name, args);
      });
      const apart = () => screen!.container.querySelector('[data-testid="coordinator-people-unsaved-draft"]')?.textContent ?? '';
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await press(getExposed(screen.container, update)); await flush();
      await typeInto(step, 'First words');
      await close(); colleague('Changed once'); await reopen();
      expect(apart()).toContain('First words');
      if (again === 'words') await typeInto(step, 'Second words');
      else { await press(getExposed(screen.container, followUp)); await flush(); }
      if (way === 'reload') { await press(getExposed(screen.container, save)); await flush(); await press(getExposed(screen.container, reload)); await flush(); }
      else { await close(); colleague('Changed twice'); await reopen(); }
      expect((getExposed(screen.container, step) as HTMLTextAreaElement).value).toBe('Changed twice');
      expect(apart()).toContain(again === 'words' ? 'Second words' : 'First words');
      expect(apart()).not.toContain('Changed once');
      expect(apart()).toContain(`${followUp}: ${again === 'a tap' ? (language === 'es' ? 'Sí' : 'Yes') : 'No'}`);
    });

    // A save whose answer was lost turns out to be stored; the next one fails.
    // What is typed from then on stands over the stored values (#15889).
    it.each<['en' | 'es', string, string, string]>([['en', 'Update Sam Rivera', 'Next step', 'Save update'],
      ['es', 'Actualizar a Sam Rivera', 'Próximo paso', 'Guardar actualización']])(
      'keeps the older words typed again after a lost save proved stored (%s)', async (language, update, step, save) => {
      port.language = language;
      const older = READY_PAGE.people[0]!.nextStep;
      let people = READY_PAGE.people;
      const answer = port.rpc.getMockImplementation();
      const lost = { data: null, error: { message: 'connection dropped' } };
      const stored = () => ({ data: { id: 'mem-1', stageId: people[0]!.stageId, lastContactAt: null, nextStep: 'Call Tuesday', needsFollowUp: people[0]!.needsFollowUp, revision: people[0]!.revision }, error: null });
      let saves = 0;
      port.rpc.mockImplementation(async (name, args) => {
        if (name === 'get_coordinator_people_page') return { data: { ...READY_PAGE, people }, error: null };
        if (name !== 'update_coordinator_people_current') return answer!(name, args);
        saves += 1;
        if (saves === 1) { people = people.map((person) => ({ ...person, nextStep: 'Call Tuesday', revision: person.revision + 1 })); return lost; }
        if (saves === 2) return { data: null, error: { code: 'PT409', message: 'conflict' }, status: 409 };
        return saves === 3 ? stored() : lost;
      });
      const type = async (words: string) => { await typeInto(step, words); };
      const press1 = async (label: string | RegExp) => { await press(getExposed(screen!.container, label)); await flush(); };
      const close = () => press1(new RegExp(`(?:Close|Cerrar) ${update}`));
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await press1(update); await type('Call Tuesday'); await press1(save);
      await type('Call Tuesday morning'); await press1(save);
      expect(saves).toBe(4);
      await type(older); await close();
      await press1('Refresh people'); await press1(update);
      expect((getExposed(screen.container, step) as HTMLTextAreaElement).value).toBe(older);
    });

    // The sheet can know a newer revision than the page: from a lost save that
    // proved stored, or from its own reload. Opened again before the page is read
    // again, it must not put the page's older text under that revision, where Save
    // would overwrite the newer words with no conflict to stop it (#15889).
    it.each<['stored' | 'reloaded', 'close' | 'cancel', 'en' | 'es']>([
      ['stored', 'close', 'en'], ['stored', 'cancel', 'en'], ['reloaded', 'close', 'en'], ['reloaded', 'cancel', 'en'],
      ['stored', 'close', 'es'], ['stored', 'cancel', 'es'], ['reloaded', 'close', 'es'], ['reloaded', 'cancel', 'es'],
    ])('never opens the page’s older text under a newer revision (%s, %s, %s)', async (known, way, language) => {
      const [update, step, save, contact, reload, cancel]: [string, string, string, string, string, string] = language === 'es'
        ? ['Actualizar a Sam Rivera', 'Próximo paso', 'Guardar actualización', 'Registrar contacto ahora', 'Volver a cargar el registro actual', 'Cancelar']
        : ['Update Sam Rivera', 'Next step', 'Save update', 'Record contact now', 'Reload current record', 'Cancel'];
      port.language = language;
      const older = READY_PAGE.people[0]!;
      const answer = port.rpc.getMockImplementation();
      const lost = { data: null, error: { message: 'connection dropped' } };
      const refused = { data: null, error: { code: 'PT409', message: 'conflict' }, status: 409 };
      const now = (nextStep: string) => ({ data: { id: 'mem-1', stageId: older.stageId, lastContactAt: null, nextStep, needsFollowUp: older.needsFollowUp, revision: older.revision + 1 }, error: null });
      const replies = known === 'stored' ? [lost, refused, now('Call Tuesday'), lost] : [refused, lost];
      const sent: Array<{ expectedRevision: number; changes: { nextStep: string } }> = [];
      port.rpc.mockImplementation(async (name, args) => {
        if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
        if (name === 'get_coordinator_people_person') return now(known === 'stored' ? 'Call Tuesday' : 'A colleague wrote this');
        if (name !== 'update_coordinator_people_current') return answer!(name, args);
        sent.push(args!.p_update as { expectedRevision: number; changes: { nextStep: string } });
        return replies.shift() ?? lost;
      });
      const tap = async (label: string | RegExp) => { await press(getExposed(screen!.container, label)); await flush(); };
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await tap(update); await typeInto(step, 'Call Tuesday'); await tap(save);
      if (known === 'stored') await tap(contact);
      else { await tap(reload); await typeInto(step, 'Call Wednesday'); await tap(save); }
      expect(replies).toHaveLength(0);
      await tap(way === 'cancel' ? cancel : new RegExp(`(?:Close|Cerrar) ${update}`));
      await tap(update);
      const words = known === 'stored' ? 'Call Tuesday' : way === 'cancel' ? 'A colleague wrote this' : 'Call Wednesday';
      expect((getExposed(screen.container, step) as HTMLTextAreaElement).value).toBe(words);
      await tap(save);
      expect(sent.at(-1)).toMatchObject({ expectedRevision: older.revision + 1, changes: { nextStep: words } });
    });

    it('does not offer or claim to add somebody who is on the list, says when 20 are shown, and tells two of one name apart', async () => {
      candidates = [{ userId: 'mem-1', fullName: 'Sam Rivera', chapterName: 'North campaign' },
        ...Array.from({ length: 17 }, (_, index) => ({ userId: `mem-x${index}`, fullName: `Sam ${index}`, chapterName: 'North campaign' })),
        { userId: '0-0000aa', fullName: 'Sam Fictional', chapterName: 'North campaign' }, { userId: '0-0000bb', fullName: 'sam fictional', chapterName: 'North campaign' }];
      addReply = async (member) => ({ data: record(member, { revision: 4 }), error: null });
      await open('Sam');
      expect(shown()).toContain('The first 20 workers are shown; there may be more. Type more of the name to find somebody else.');
      expect(shown()).toContain('Already on this list');
      expect(() => getExposed(screen!.container, 'Add Sam Rivera')).toThrow();
      await press(getExposed(screen!.container, 'Add Sam Fictional (Worker ID ending 0000AA)'));
      await flush();
      expect(shown()).toContain('Sam Fictional (Worker ID ending 0000AA) was already on this list.');
    });

    it('says who is not found, that a search failed, and that an add without an answer is not confirmed', async () => {
      candidates = [];
      await open('Nobody');
      expect(shown()).toContain('No worker of North campaign has that name. Check the spelling and search again.');
      searchReply = async () => ({ data: { surprise: true }, error: null });
      await press(getExposed(screen!.container, 'Search workers'));
      await flush();
      expect(shown()).toContain('Worker search could not reach the service. Try again.');
      expect(shown()).not.toContain('No worker of North campaign');
      searchReply = async () => ({ data: [{ userId: 'mem-9', fullName: 'Zoe Fictional' }], error: null });
      addReply = async () => ({ data: null, error: { message: 'gateway' } });
      await press(getExposed(screen!.container, 'Search workers'));
      await flush();
      await press(getExposed(screen!.container, 'Add Zoe Fictional'));
      await flush();
      expect(shown()).toContain('We couldn’t confirm that Zoe Fictional was added. Try again; nobody is added twice.');
      expect(screen!.container.querySelector('[data-testid="bottom-sheet"]')).not.toBeNull();
    });

    it('reads the lists again after a refused add, and ends the visit after a refused search', async () => {
      addReply = async () => ({ data: null, error: { code: '42501', message: 'people access refused' } });
      await open();
      await press(getExposed(screen!.container, 'Add Zoe Fictional'));
      await flush();
      expect(shown()).toContain('That worker could not be added to this list.');
      expect(shown()).toContain('Sam Rivera');
      expect(called('list_coordinator_people_lists')).toHaveLength(2);
      await screen!.unmount();
      searchReply = async () => ({ data: null, error: { code: '42501', message: 'people access refused' } });
      await open();
      expect(shown()).toContain('You no longer have access to this list.');
      expect(shown()).not.toContain('Sam Rivera');
    });

    // #16055: every visitor of the shared demo is the same person, so what one
    // types on a People list would stay for every later visitor.
    it.each<[string, 'en' | 'es', typeof port.demo]>([
      ['coordinator', 'en', { sampleHat: 'coordinator' }], ['coordinator', 'es', { storeDemo: true }],
      ['coordinator', 'en', { sharedDemoVisit: { key: 'visit' } }],
    ])('changes nothing on a list as %s in the shared demo (%s) and says it is practice', async (role, language, demo) => {
      const c = (key: Parameters<typeof coordinatorPeopleT>[1], vars?: Record<string, string>) => coordinatorPeopleT(language, key, vars);
      const practice = { en: 'Practice only. The demo did not keep this.', es: 'Solo para practicar. La demostración no guardó esto.' }[language];
      port.language = language;
      port.demo = demo;
      port.chosenStaffRole = role;
      port.authorizedRoles = [role];
      port.organizationRoles = [role];
      port.chapterRoles = [role];
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await press(getExposed(screen.container, c('updatePerson', { name: 'Sam Rivera' })));
      await flush();
      await typeInto(c('nextStep'), 'Words for the next visitor');
      for (const button of [c('saveUpdate'), c('recordContact')]) {
        await press(getExposed(screen.container, button));
        await flush();
        expect(shown()).toContain(practice);
        // Each press shows its answer, also when the words are the same (#16055).
        await answerLaidOut();
        expect(broughtIn.splice(0)).toEqual([practice]);
      }
      // The sheet stays open with the words in it, and nothing claims a save.
      expect(getExposed(screen.container, c('nextStep'))).toHaveProperty('value', 'Words for the next visitor');
      expect(shown()).not.toContain(c('saved'));
      await press(getExposed(screen.container, c('cancel')));
      await flush();

      await press(getExposed(screen.container, c('addMemberTitle')));
      await flush();
      await typeInto(c('addMemberSearchLabel'), 'Zoe');
      await press(getExposed(screen.container, c('searchMembers')));
      await flush();
      await press(getExposed(screen.container, c('addMemberButton', { name: 'Zoe Fictional' })));
      await flush();
      expect(shown()).toContain(practice);
      // The refusal stays in view; the older search summary does not take the sheet back to itself.
      await answerLaidOut();
      expect(broughtIn.splice(0).at(-1)).toBe(practice);
      expect(called('search_coordinator_people_candidates')).toHaveLength(1);
      expect(called('update_coordinator_people_current')).toEqual([]);
      expect(called('add_coordinator_people_member')).toEqual([]);
    });
  });

  it('synchronously clears selected-chapter people, goal, counts and pending timeline and offers revalidation on row-only loss of the organization Campaign lead grant', async () => {
    let resolveStaleHistory: ((value: { data: unknown; error: unknown }) => void) | null = null;
    const chapterAOrgOnly: MockMembershipRow = {
      chapterID: 'ch-north',
      organizationID: 'org-1',
      name: 'North campaign',
      region: 'North',
      selected: true,
      pinned: false,
      lastSelectedAt: '2026-12-16T10:00:00Z',
      joinedAt: '2025-01-01T00:00:00Z',
      roles: ['coordinator'],
      organizationRoles: ['coordinator'],
      chapterRoles: [],
    };
    port.organizationRoles = ['coordinator'];
    port.chapterRoles = [];
    port.authorizedRoles = ['coordinator'];
    port.chapterMemberships = [chapterAOrgOnly];

    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'get_coordinator_people_history') {
        return new Promise<{ data: unknown; error: unknown }>((resolve) => { resolveStaleHistory = resolve; });
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
    expect(screen.container.textContent).toContain('30 of 50 · 60%');

    // Open Sam Rivera's timeline so a history RPC is in flight.
    await press(getExposed(screen.container, 'Contact timeline for Sam Rivera'));
    await flush();
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).not.toBeNull();
    expect(resolveStaleHistory).not.toBeNull();

    // Delayed pin read publishes A without organization Coordinator while top-level organizationRoles
    // still holds the older staff read (row-only org grant loss, chapterRoles still empty).
    port.chapterMemberships = [{ ...chapterAOrgOnly, pinned: true, organizationRoles: [], roles: [] }];
    await screen.rerender(h(CoordinatorPeopleScreen));

    // Synchronously hidden BEFORE paint — cards, goal, counts, and open timeline sheet are gone.
    const cleared = screen.container.textContent ?? '';
    expect(cleared).not.toContain('Sam Rivera');
    expect(cleared).not.toContain('Spring organizing');
    expect(cleared).not.toContain('30 of 50');
    expect(cleared).toContain('Your campaign lead access for this campaign changed or could not be confirmed yet.');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();

    // The pending timeline response from the retired visit must NOT paint.
    resolveStaleHistory!({
      data: {
        entries: [{ id: 'h-leaked', kind: 'next_step', recordedAt: '2026-12-10T18:30:00Z', nextStep: 'Leaked org timeline' }],
        nextCursor: null,
      },
      error: null,
    });
    await flush();
    expect(screen.container.textContent).not.toContain('Leaked org timeline');
    expect(screen.container.textContent).not.toContain('Sam Rivera');

    // Revalidation action triggers a fresh provider refresh.
    await press(getExposed(screen.container, 'Check access again'));
    await flush();
    expect(port.refresh).toHaveBeenCalledWith('user-refresh');
  });

  it('preserves an open unsaved draft without reloading when membership rows reorder, change pin/timestamps/labels, or a non-selected campaign changes', async () => {
    let listCalls = 0;
    const chapterA: MockMembershipRow = {
      chapterID: 'ch-north',
      organizationID: 'org-1',
      name: 'North campaign',
      region: 'North',
      selected: true,
      pinned: true,
      lastSelectedAt: '2026-12-16T10:00:00Z',
      joinedAt: '2025-01-01T00:00:00Z',
      roles: ['coordinator'],
      organizationRoles: [],
      chapterRoles: ['coordinator'],
    };
    const chapterB: MockMembershipRow = {
      chapterID: 'ch-south',
      organizationID: 'org-1',
      name: 'South campaign',
      region: 'South',
      selected: false,
      pinned: false,
      lastSelectedAt: '2026-12-15T10:00:00Z',
      joinedAt: '2025-02-01T00:00:00Z',
      roles: ['coordinator'],
      organizationRoles: [],
      chapterRoles: ['coordinator'],
    };
    port.organizationRoles = [];
    port.chapterRoles = ['coordinator'];
    port.authorizedRoles = ['coordinator'];
    port.chapterMemberships = [chapterA, chapterB];

    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') {
        listCalls += 1;
        return { data: [LIST_1, LIST_2], error: null };
      }
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(listCalls).toBe(1);

    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await typeInto('Next step', 'Keep my draft safe');

    // Reorder rows, mutate pin/timestamps/labels, and remove non-selected Chapter B.
    port.chapterMemberships = [
      { ...chapterA, pinned: false, name: 'North Renamed', region: 'Valley', lastSelectedAt: '2026-12-16T12:05:00Z', joinedAt: '2025-01-02T00:00:00Z' },
    ];
    await screen.rerender(h(CoordinatorPeopleScreen));
    await flush();

    expect(listCalls).toBe(1);
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).not.toBeNull();
    const input = getExposed(screen.container, 'Next step') as HTMLTextAreaElement;
    expect(input.value).toBe('Keep my draft safe');
  });

  it('clears all People data and shows the access state on a revoked-session 42501/401/403 refusal during pull-to-refresh (prompt and post-deadline)', async () => {
    vi.useFakeTimers();
    let listCalls = 0;
    let resolveLateRefresh: ((value: { data: unknown; error: unknown; status?: number }) => void) | null = null;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') {
        listCalls += 1;
        if (listCalls === 1) return { data: [LIST_1], error: null };
        if (listCalls === 2) return { data: null, error: { code: '42501', message: 'member session required' }, status: 403 };
        return new Promise<{ data: unknown; error: unknown; status?: number }>((resolve) => { resolveLateRefresh = resolve; });
      }
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      return { data: null, error: null };
    });

    // Prompt revoked-session refusal on refresh clears cards, goal, counts, and open sheet.
    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');
    expect(screen.container.textContent).toContain('30 of 50 · 60%');

    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).not.toBeNull();

    await press(getExposed(screen.container, 'Refresh people'));
    await flush();
    let text = screen.container.textContent ?? '';
    expect(text).toContain('You no longer have access to this list.');
    expect(text).not.toContain('Sam Rivera');
    expect(text).not.toContain('30 of 50');
    expect(text).not.toContain('Spring organizing');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();

    // Post-deadline revoked-session refusal on refresh also clears all People data.
    await screen.unmount();
    listCalls = 0;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') {
        listCalls += 1;
        if (listCalls === 1) return { data: [LIST_1], error: null };
        return new Promise<{ data: unknown; error: unknown; status?: number }>((resolve) => { resolveLateRefresh = resolve; });
      }
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');

    await press(getExposed(screen.container, 'Refresh people'));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_050); });
    await flush();
    expect(screen.container.textContent).toContain('People could not be loaded.');

    resolveLateRefresh!({ data: null, error: { code: '42501', message: 'member session required' }, status: 403 });
    await flush();
    text = screen.container.textContent ?? '';
    expect(text).toContain('You no longer have access to this list.');
    expect(text).not.toContain('Sam Rivera');
    expect(text).not.toContain('30 of 50');
  });

  it('clears all People data and shows the access state on a 401/403/42501 refusal during page read, conflict person reload, or timeline load-older', async () => {
    // 1. Page read 401 refusal on filter tap.
    let pageCalls = 0;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') {
        pageCalls += 1;
        if (pageCalls === 1) return { data: READY_PAGE, error: null };
        return { data: null, error: { message: 'session expired' }, status: 401 };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    expect(screen.container.textContent).toContain('Sam Rivera');

    await press(getExposed(screen.container, 'Needs follow-up · 30'));
    await flush();
    expect(screen.container.textContent).toContain('You no longer have access to this list.');
    expect(screen.container.textContent).not.toContain('Sam Rivera');
    expect(screen.container.textContent).not.toContain('30 of 50');

    // 2. Conflict person reload 42501 refusal clears open editor, draft, and cards.
    await screen.unmount();
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'update_coordinator_people_current') return { data: null, error: { code: 'PT409', message: 'conflict' } };
      if (name === 'get_coordinator_people_person') return { data: null, error: { code: '42501', message: 'member session required' }, status: 403 };
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    await press(getExposed(screen.container, 'Update Sam Rivera'));
    await flush();
    await typeInto('Next step', 'Conflicted draft');
    await press(getExposed(screen.container, 'Save update'));
    await flush();
    await press(getExposed(screen.container, 'Reload current record'));
    await flush();
    expect(screen.container.textContent).toContain('You no longer have access to this list.');
    expect(screen.container.textContent).not.toContain('Sam Rivera');
    expect(screen.container.textContent).not.toContain('Conflicted draft');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();

    // 3. Timeline load-older 42501 refusal clears timeline and cards.
    await screen.unmount();
    let historyCalls = 0;
    port.rpc.mockImplementation(async (name) => {
      if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
      if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
      if (name === 'get_coordinator_people_history') {
        historyCalls += 1;
        if (historyCalls === 1) {
          return {
            data: {
              entries: [{ id: 'h-1', kind: 'contact', recordedAt: '2026-12-10T18:30:00Z' }],
              nextCursor: { before: '2026-12-10T18:30:00Z', id: 'h-1' },
            },
            error: null,
          };
        }
        return { data: null, error: { code: '42501', message: 'member session required' }, status: 403 };
      }
      return { data: null, error: null };
    });

    screen = await render(h(CoordinatorPeopleScreen));
    await flush();
    await press(getExposed(screen.container, 'Contact timeline for Sam Rivera'));
    await flush();
    await press(getExposed(screen.container, 'Load older entries'));
    await flush();
    expect(screen.container.textContent).toContain('You no longer have access to this list.');
    expect(screen.container.textContent).not.toContain('Sam Rivera');
    expect(screen.container.querySelector('[data-testid="bottom-sheet"]')).toBeNull();
  });

  describe('pairs person cards by the width the grid is given (standards 3.5 and 4.1)', () => {
    function readyPeople() {
      port.rpc.mockImplementation(async (name) => {
        if (name === 'list_coordinator_people_lists') return { data: [LIST_1], error: null };
        if (name === 'get_coordinator_people_page') return { data: READY_PAGE, error: null };
        return { data: null, error: null };
      });
    }
    const direction = () => screen!.container.querySelector('[data-grid-direction]')?.getAttribute('data-grid-direction');
    async function measure(width: number) {
      await act(async () => { port.gridLayout!({ nativeEvent: { layout: { width, height: 400, x: 0, y: 0 } } }); });
    }

    it('keeps one column on an ordinary iPhone and pairs on a 600pt window, as before', async () => {
      readyPeople();
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      expect(direction()).toBe('column');
      await measure(390 - 32);
      expect(direction()).toBe('column');
      await screen.unmount();
      port.windowWidth = 600;
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      expect(direction()).toBe('row');
      await measure(600 - 32);
      expect(direction()).toBe('row');
    });

    it('stacks the cards in a narrow iPhone Duo pane even though the whole window is wide', async () => {
      readyPeople();
      port.windowWidth = 900;
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await measure(470);
      expect(direction()).toBe('column');
      await measure(640);
      expect(direction()).toBe('row');
      await measure(560);
      expect(direction()).toBe('column');
    });

    it('starts from the pane the reading frame gives, before the grid is measured', async () => {
      readyPeople();
      port.windowWidth = 900;
      const frame = { width: 470, height: 800, contentWidth: 470 };
      screen = await render(h(ReadingFrame.Provider, { value: frame }, h(CoordinatorPeopleScreen)));
      await flush();
      expect(direction()).toBe('column');
    });

    it('keeps one column at large text even in a wide grid', async () => {
      readyPeople();
      port.windowWidth = 900;
      port.fontScale = 1.3;
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await measure(680);
      expect(direction()).toBe('column');
    });

    it('measures the grid on Android too, so a narrow pane of an open foldable stacks', async () => {
      setPlatform('android');
      readyPeople();
      port.windowWidth = 900;
      screen = await render(h(CoordinatorPeopleScreen));
      await flush();
      await measure(470);
      expect(direction()).toBe('column');
      await measure(640);
      expect(direction()).toBe('row');
    });
  });
});
