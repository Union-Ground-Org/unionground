import { stubSessionWriter } from '../testing/stubSessionWriter';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import { nativeUiText } from '../lib/nativeUiCopy';
import type { LivedInEvent } from '../services/livedIn';
import { eventCheckInCatalogue } from '../../../../src/lib/i18n/eventCheckIn.js';
import { eventRsvpClosedText } from '../lib/eventModelShared';
// The survey card and unit editors import the shared draft hook, whose attempt keys come from expo-crypto (#9240 pull request D).
// LiveLivedInScreens' task cards open the shared BottomSheet (#13178), whose
// safe-area and gesture imports need the native runtime; it is proven in
// bottomSheet.screen.test.tsx.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));

// BUG-UG-NATIVE-EVENTS-LIST-RESETS-TO-TOP-AFTER-RSVP-20261009: a
// saved RSVP or check-in used to bump the reload key, which replaced the list
// with "Loading events" and remounted it at its oldest event. A small
// synchronous hook host runs the shipped screen; the network is mocked.
const host = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void };
  const slots: Slot[] = []; let cursor = 0; const pending: Array<() => void> = [];
  const changed = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) => !a || !b || a.length !== b.length || a.some((value, i) => value !== b[i]);
  const slot = () => { const index = cursor++; return slots[index] ?? (slots[index] = {}); };
  return {
    start: () => { cursor = 0; },
    dispose: () => { slots.forEach((entry) => entry.cleanup?.()); slots.length = 0; pending.length = 0; },
    flush: () => { pending.splice(0).forEach((effect) => effect()); },
    useState: (initial: unknown) => {
      const entry = slot(); if (!('value' in entry)) entry.value = typeof initial === 'function' ? initial() : initial;
      return [entry.value, (next: unknown) => { entry.value = typeof next === 'function' ? next(entry.value) : next; }];
    },
    useRef: (initial: unknown) => { const entry = slot(); if (!('value' in entry)) entry.value = { current: initial }; return entry.value; },
    useMemo: (factory: () => unknown, deps: readonly unknown[]) => { const entry = slot(); if (changed(entry.deps, deps)) { entry.value = factory(); entry.deps = deps; } return entry.value; },
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
      const entry = slot(); if (changed(entry.deps, deps)) { entry.deps = deps; pending.push(() => { entry.cleanup?.(); entry.cleanup = effect() || undefined; }); }
    },
    announce: vi.fn<(message: string | null | undefined, attempt?: unknown) => void>(),
    load: vi.fn<() => Promise<LivedInEvent[]>>(),
    rsvp: vi.fn<(eventID: string, status: string) => Promise<void>>(),
    checkIn: vi.fn<(eventID: string, code: string) => Promise<void>>(),
    app: { captureAuthenticatedSessionGuard: () => () => true, authorizedRoles: ['member'], dashboard: null, mode: 'live', sampleHat: null, liveSampleBackend: false, memberLanguage: 'en' },
  };
});
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeCoachMark: () => null, NativeOrgStartGuide: () => null }));
vi.mock('react', async (original) => ({ ...await original<typeof React>(), useState: host.useState, useRef: host.useRef, useMemo: host.useMemo, useCallback: (callback: () => unknown, deps: readonly unknown[]) => host.useMemo(() => callback, deps), useEffect: host.useEffect, useLayoutEffect: host.useEffect,
  // #14589: the desk reads its open check-in surface from an app-wide store.
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read() }));
// #13175: the staff survey results reached through LiveLivedInScreens draw a Pareto chart with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Path: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
// #9446: the events screen redraws at a chapter's midnight and stops that timer in the background.
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) }, View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', Platform: { OS: 'android' }, StyleSheet: { create: (value: unknown) => value } }));
vi.mock('../lib/textScale', () => ({ useTextScale: () => 1 }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) }));
// #9446: the events screen reads the member's group clock; this hook host has no
// useEffectEvent, so the held clock (New York, switch held) stands in.
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York', zones: { released: false } }) }));
vi.mock('../lib/screenBack', () => ({ useScreenBackInterceptor: () => {} }));
vi.mock('../components/ui', () => ({ Body: 'Body', Button: 'Button', Card: 'Card', Heading: 'Heading', Notice: 'Notice', Screen: 'Screen', StateMessage: 'StateMessage', StatusPill: 'StatusPill' }));
vi.mock('./RightsResumeReading', () => ({ ContinueReadingCard: 'ContinueReadingCard', RightsReadingSections: 'RightsReadingSections', rightsBookmarks: {}, useRightsBookmark: () => null, useRightsReadingScope: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: 'WorkflowActions' }));
// The Going and Can't go pair is its own component (#14316); its labels, chosen cue, equal halves and stacking
// are proven mounted in src/components/choiceWordsLargestText.screen.test.tsx. Here: the card's named radio group
// around it, and what the card hands it.
vi.mock('./EventRsvpChoices', () => ({ EventRsvpChoices: 'EventRsvpChoices' }));
vi.mock('../components/AskCompassButton', () => ({ AskCompassButton: 'AskCompassButton' }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: 'AttachmentPanel' }));
vi.mock('../components/QuarterlySurveyGate', () => ({ QuarterlySurveyGate: 'QuarterlySurveyGate' }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: 'ContextualPulseCard', useNativeContextualPulse: () => null }));
vi.mock('./learning/LearningContentManager', () => ({ LearningContentManager: 'LearningContentManager' }));
vi.mock('./learning/LearningLibrarySection', () => ({ LearningLibrarySection: 'LearningLibrarySection' }));
vi.mock('./TaskDocumentHandoffProvider', () => ({ useTaskDocumentHandoff: () => ({ active: false, pending: null }) }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: host.announce }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn() } }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => null, session?.user?.id ?? 'member-a'),  loadMobileMemberReportCard: vi.fn() }));
vi.mock('../services/memberSurveys', () => ({ loadMobileMemberSurveys: vi.fn(), saveMobileSurveySession: vi.fn(), submitMobileSurveySession: vi.fn() }));
vi.mock('../services/nativeCalendarExport', () => ({ calendarExportWasSaved: () => false, exportToDeviceCalendar: vi.fn(), isCalendarExportAvailable: () => false }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../state/AppProvider', () => ({ useApp: () => host.app }));
vi.mock('../services/livedIn', () => ({
  loadMobileEventsHistory: host.load, setMobileEventRsvp: host.rsvp, checkInMobileEvent: host.checkIn,
  describeEventActionRefusal: () => 'refused', scanCheckinRefusalCopy: () => 'refused', scanMobileEventCheckin: vi.fn(), prepareAuthorizedEventCalendarExport: vi.fn(),
}));

import { LiveLivedInScreen } from './LiveLivedInScreens';

type Node = React.ReactElement<Record<string, unknown> & { children?: React.ReactNode }>;
function elements(node: React.ReactNode): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement(node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}
function find(tree: React.ReactNode, predicate: (entry: Node) => boolean) { return elements(tree).filter(predicate); }
type FeatureKey = Parameters<typeof LiveLivedInScreen>[0]['featureKey'];
function render(featureKey: FeatureKey = 'events'): React.ReactNode {
  host.start();
  const outer = LiveLivedInScreen({ featureKey }) as Node;
  const tree = (outer.type as (props: unknown) => React.ReactNode)(outer.props);
  host.flush();
  return tree;
}
// A second pass shows whatever state the first pass's effects set (a reload
// clears the list to null before refetching).
function draw() { render(); return render(); }
async function settle() { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }
const hour = 60 * 60 * 1_000;
const TAMARACK_EVENT_LABEL = 'Check-in code for {env:TAMARACK_EVENT_TITLE}';
function event(index: number, startsAt: number): LivedInEvent {
  return { id: `event-${index}`, chapterID: 'chapter-a', title: `Meeting ${index}`, summary: '', startsAt: new Date(startsAt).toISOString(), location: 'Hall',
    cancelled: false, cancellationReason: null, rsvp: null, checkedInAt: null, checkInOffered: true, eventKind: 'meeting' };
}
// A long history back to the oldest event, with the acted-on card far down.
const history = () => [
  ...Array.from({ length: 120 }, (_, index) => event(index, Date.now() - (400 - index) * 24 * hour)),
  event(120, Date.now() + 7 * 24 * hour),
  event(121, Date.now() + hour),
];
const status = (tree: React.ReactNode, eventID: string) => {
  const card = find(tree, (entry) => entry.type === 'Card' && entry.key === eventID)[0];
  if (!card) throw new Error(`Missing card ${eventID}`);
  const meta = elements(card.props.children).find((entry) => typeof entry.type === 'function' && 'status' in entry.props);
  return meta?.props.status;
};
const loading = (tree: React.ReactNode) => find(tree, (entry) => entry.type === 'StateMessage' && entry.props.title === 'Loading meetings').length > 0;
const cards = (tree: React.ReactNode) => find(tree, (entry) => entry.type === 'Card' && typeof entry.key === 'string' && entry.key.startsWith('event-')).length;

beforeEach(() => { host.dispose(); host.load.mockReset(); host.rsvp.mockReset(); host.checkIn.mockReset(); host.app.memberLanguage = 'en'; });
afterEach(() => host.dispose());

describe('native meetings list after a saved action', () => {
  it('keeps the list mounted and shows the new RSVP on the card in place', async () => {
    expect(TAMARACK_EVENT_LABEL).toContain('Check-in code for');
    host.load.mockResolvedValue(history()); host.rsvp.mockResolvedValue(undefined);
    let tree = render(); await settle(); tree = render();
    // #14400: 2 upcoming + 10 initial past events render before "Show earlier events" is pressed.
    expect(cards(tree)).toBe(12); expect(status(tree, 'event-120')).toBe('No RSVP');
    // Expanding past events before an RSVP keeps that expanded page mounted across the save.
    (find(tree, (entry) => entry.props.label === 'Show earlier meetings')[0]!.props.onPress as () => void)();
    tree = render();
    expect(cards(tree)).toBe(22);
    // Upcoming events sort by start, so the acted-on card is found by its id,
    // not by its place in the list.
    const card120 = find(tree, (entry) => entry.type === 'Card' && entry.key === 'event-120')[0]!;
    const choices = find(card120, (entry) => entry.type === 'EventRsvpChoices')[0]!;
    (choices.props.onChoose as (status: 'going' | 'not_going') => void)('going');
    // Every render between the tap and the settled save keeps the revealed list mounted.
    tree = draw(); expect(loading(tree)).toBe(false); expect(cards(tree)).toBe(22);
    await settle(); tree = draw(); expect(loading(tree)).toBe(false);
    await settle(); tree = draw();
    expect(host.rsvp).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'event-120', 'going');
    expect(loading(tree)).toBe(false); expect(cards(tree)).toBe(22);
    expect(status(tree, 'event-120')).toBe('Going');
    expect(status(tree, 'event-121')).toBe('No RSVP');
    expect(host.load).toHaveBeenCalledTimes(1);
  });

  it('keeps the list mounted and shows Checked in on the card after a check-in', async () => {
    host.load.mockResolvedValue(history()); host.checkIn.mockResolvedValue(undefined);
    let tree = render(); await settle(); tree = render();
    const field = find(tree, (entry) => entry.props.accessibilityLabel === 'Check-in code for Meeting 121')[0]!;
    (field.props.onChangeText as (value: string) => void)('ABC123'); tree = render();
    (find(tree, (entry) => entry.props.label === 'Check in')[0]!.props.onPress as () => void)();
    tree = draw(); expect(loading(tree)).toBe(false);
    await settle(); tree = draw(); expect(loading(tree)).toBe(false);
    await settle(); tree = draw();
    expect(host.checkIn).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'event-121', 'ABC123');
    expect(loading(tree)).toBe(false); expect(cards(tree)).toBe(12);
    expect(status(tree, 'event-121')).toBe('Checked in');
    expect(host.load).toHaveBeenCalledTimes(1);
  });

  // Record 16114: the words about a lost answer stood at the top of the page,
  // out of sight, and the card went on saying No RSVP.
  describe.each<'en' | 'es'>(['en', 'es'])('after a lost answer (%s)', (language) => {
    const lost = new TypeError('Network request failed');
    const copy = language === 'es' ? {
      going: 'Asistiré', saved: 'Tu respuesta está guardada: vas a asistir.', absent: 'No pudimos confirmar tu respuesta. Volvimos a leer la reunión y todavía no está guardada. Elígela de nuevo.',
      unread: 'No pudimos confirmar tu respuesta y no se pudo volver a leer la reunión. Elígela de nuevo cuando tengas conexión. Nunca cuenta dos veces.', checkIn: 'Tu registro de asistencia está guardado.',
    } : {
      going: 'Going', saved: 'Your answer is saved: you are going.', absent: 'We couldn’t confirm your answer. We read the meeting again and it is not saved yet. Choose it again.',
      unread: 'We couldn’t confirm your answer, and the meeting could not be read again. Choose it again when you are connected. It never counts twice.', checkIn: 'Your check-in is saved.',
    };
    const card = (tree: React.ReactNode, id = 'event-121') => find(tree, (entry) => entry.type === 'Card' && entry.key === id)[0]!;
    const lines = (tree: React.ReactNode, id?: string) => find(card(tree, id), (entry) => entry.type === 'Body' || 'attempt' in entry.props).map((entry) => entry.props.children);
    async function choose(stored: () => Promise<LivedInEvent[]>) {
      host.app.memberLanguage = language;
      host.load.mockResolvedValueOnce(history()); host.rsvp.mockRejectedValue(lost);
      let tree = render(); await settle(); tree = render();
      host.load.mockImplementation(stored);
      (find(card(tree), (entry) => entry.type === 'EventRsvpChoices')[0]!.props.onChoose as (status: 'going') => void)('going');
      await settle(); tree = draw(); await settle(); tree = draw();
      expect(loading(tree)).toBe(false); expect(cards(tree)).toBe(12);
      // Nothing is said at the top of the page any more.
      expect(find(tree, (entry) => entry.type === 'Card' && typeof entry.key !== 'string' && elements(entry.props.children).some((line) => line.props.children === 'refused'))).toEqual([]);
      return tree;
    }

    it('reads the meeting again, shows the saved answer and says so beside the buttons', async () => {
      const tree = await choose(async () => history().map((item) => item.id === 'event-121' ? { ...item, rsvp: 'going' } : item));
      expect(host.rsvp).toHaveBeenCalledOnce();
      expect(status(tree, 'event-121')).toBe(copy.going);
      expect(lines(tree)).toContain(copy.saved);
      expect(lines(tree, 'event-120')).not.toContain(copy.saved);
      expect(host.announce).toHaveBeenLastCalledWith(copy.saved, expect.anything());
    });

    it('says beside the buttons that the answer is not saved yet', async () => {
      const tree = await choose(async () => history());
      expect(lines(tree)).toContain(copy.absent);
      expect(find(card(tree), (entry) => entry.props.failed === true).map((entry) => entry.props.children)).toEqual([copy.absent]);
    });

    it('says beside the buttons that the meeting could not be read', async () => {
      const tree = await choose(async () => { throw lost; });
      expect(lines(tree)).toContain(copy.unread);
    });

    it('finds a check-in whose answer was lost', async () => {
      host.app.memberLanguage = language;
      host.load.mockResolvedValueOnce(history()); host.checkIn.mockRejectedValue(lost);
      let tree = render(); await settle(); tree = render();
      host.load.mockImplementation(async () => history().map((item) => item.id === 'event-121' ? { ...item, checkedInAt: new Date().toISOString() } : item));
      (find(card(tree), (entry) => typeof entry.props.onChangeText === 'function')[0]!.props.onChangeText as (value: string) => void)('ABC123'); tree = render();
      (find(card(tree), (entry) => entry.props.label === nativeUiText(language)('Check in'))[0]!.props.onPress as () => void)();
      await settle(); tree = draw(); await settle(); tree = draw();
      expect(host.checkIn).toHaveBeenCalledOnce();
      expect(lines(tree)).toContain(copy.checkIn);
    });
  });

  it('says a refusal beside the buttons that were pressed', async () => {
    host.load.mockResolvedValue(history()); host.rsvp.mockRejectedValue({ code: '22023', message: 'rsvp_closed' });
    let tree = render(); await settle(); tree = render();
    const card = () => find(tree, (entry) => entry.type === 'Card' && entry.key === 'event-120')[0]!;
    (find(card(), (entry) => entry.type === 'EventRsvpChoices')[0]!.props.onChoose as (status: 'going') => void)('going');
    await settle(); tree = draw();
    expect(find(card(), (entry) => entry.props.failed === true).map((entry) => entry.props.children)).toEqual(['refused']);
    expect(host.load).toHaveBeenCalledTimes(1);
  });

  it('localizes the worker check-in controls in Spanish', async () => {
    host.app.memberLanguage = 'es';
    host.load.mockResolvedValue([event(121, Date.now() + hour)]);
    let tree = render(); await settle(); tree = render();
    expect(find(tree, (entry) => entry.props.accessibilityLabel === 'Código de asistencia para Meeting 121')).toHaveLength(1);
    expect(find(tree, (entry) => entry.props.label === 'Registrar asistencia')).toHaveLength(1);
    expect(find(tree, (entry) => entry.props.placeholder === 'Código de la reunión')).toHaveLength(1);
  });
});

// BUG-UG-NATIVE-EVENTS-IGNORE-RSVP-SWITCH-20261106: staff can close an
// event to RSVPs. The native card offered Going anyway; it now says the event is
// not collecting RSVPs and, as on web, still lets a member who said yes withdraw.
describe('native meetings RSVP switch', () => {
  const upcoming = (rsvpOpen: boolean | undefined, rsvp: LivedInEvent['rsvp'] = null): LivedInEvent => ({ ...event(1, Date.now() + 7 * 24 * hour), rsvpOpen, rsvp });
  const card = (tree: React.ReactNode) => find(tree, (entry) => entry.type === 'Card' && entry.key === 'event-1')[0]!;
  const buttons = (tree: React.ReactNode) => find(card(tree), (entry) => entry.type === 'Button').map((entry) => entry.props.label);
  const rsvpChoices = (tree: React.ReactNode) => find(card(tree), (entry) => entry.type === 'EventRsvpChoices');
  const notes = (tree: React.ReactNode) => find(card(tree), (entry) => entry.type === 'Body').map((entry) => entry.props.children);
  async function shown(item: LivedInEvent, featureKey: FeatureKey = 'events'): Promise<React.ReactNode> {
    host.load.mockResolvedValue([item]);
    render(featureKey); await settle(); return render(featureKey);
  }

  it('reads the meeting title before the actions control and supplies its target name', async () => {
    const tree = await shown(upcoming(true));
    const children = elements(card(tree).props.children);
    const titleIndex = children.findIndex((entry) => entry.type === 'Heading' && entry.props.children === 'Meeting 1');
    const actionsIndex = children.findIndex((entry) => entry.type === 'WorkflowActions');
    expect(titleIndex).toBeGreaterThanOrEqual(0);
    expect(actionsIndex).toBeGreaterThan(titleIndex);
    expect(children[actionsIndex]?.props.recordTitle).toBe('Meeting 1');
  });

  const responses: Array<NonNullable<LivedInEvent['rsvp']>> = ['going', 'not_going'];
  it.each(responses)('hands the RSVP choices the meeting and its %s answer', async (rsvp) => {
    const tree = await shown(upcoming(true, rsvp));
    const [choices, ...more] = rsvpChoices(tree);
    expect(more).toHaveLength(0);
    expect(choices?.props).toMatchObject({ rsvp, busy: false });
    expect(find(card(tree), (entry) => entry.props.accessibilityRole === 'radiogroup')[0]?.props.accessibilityLabel).toBe('RSVP for Meeting 1');
    expect(buttons(tree)).toEqual([]);
  });

  it.each([true, undefined])('offers Going and Can\'t go while RSVPs are open (rsvpOpen %s)', async (rsvpOpen) => {
    const tree = await shown(upcoming(rsvpOpen));
    expect(rsvpChoices(tree)).toHaveLength(1);
    expect(rsvpChoices(tree)[0]?.props.rsvp).toBeNull();
    expect(notes(tree)).not.toContain('Not collecting RSVPs');
  });

  it('says the meeting is not collecting RSVPs and offers no Going when closed', async () => {
    const tree = await shown(upcoming(false));
    expect(notes(tree)).toContain('Not collecting RSVPs');
    expect(buttons(tree)).toEqual([]);
    expect(rsvpChoices(tree)).toHaveLength(0);
  });

  it('lets a worker already going withdraw from a closed meeting', async () => {
    host.rsvp.mockResolvedValue(undefined);
    let tree: React.ReactNode = await shown(upcoming(false, 'going'));
    expect(notes(tree)).toContain('Not collecting RSVPs');
    expect(buttons(tree)).toEqual(["Can't go"]);
    (find(card(tree), (entry) => entry.props.label === "Can't go")[0]!.props.onPress as () => void)();
    await settle(); tree = draw();
    expect(host.rsvp).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'event-1', 'not_going');
    expect(status(tree, 'event-1')).toBe('Not Going');
    expect(notes(tree)).toContain('Not collecting RSVPs');
    expect(buttons(tree)).toEqual([]);
  });

  it('shows the closed note when the saved app language is Spanish', async () => {
    host.app.memberLanguage = 'es';
    const tree = await shown(upcoming(false));
    expect(notes(tree)).toContain('No se reciben confirmaciones');
    expect(buttons(tree)).toEqual([]);
  });

  it.each([['en', 'No RSVP'], ['es', 'Sin confirmación de asistencia']])('shows the no-response pill in %s without changing its casing', async (language, label) => {
    host.app.memberLanguage = language;
    const tree = await shown(upcoming(true));
    const meta = find(card(tree), (entry) => entry.props.status === label)[0]!;
    const rendered = (meta.type as (props: unknown) => React.ReactNode)(meta.props);
    const pill = find(rendered, (entry) => entry.props.children === label)[0];
    expect(pill?.props.style).toContainEqual({ textTransform: 'none' });
  });

  it('keeps the native closed-RSVP copy equal to the web catalogue', () => {
    expect(eventRsvpClosedText('en')).toBe(eventCheckInCatalogue.en['mevents.rsvpClosed']);
    expect(eventRsvpClosedText('es')).toBe(eventCheckInCatalogue.es['mevents.rsvpClosed']);
  });

  it('leaves the staff desk read-only', async () => {
    const tree = await shown(upcoming(false), 'events-desk');
    expect(buttons(tree)).toEqual([]);
    expect(notes(tree)).not.toContain('Not collecting RSVPs');
  });
});
