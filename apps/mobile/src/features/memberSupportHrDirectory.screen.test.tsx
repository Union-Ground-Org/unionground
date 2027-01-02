// @vitest-environment jsdom
// #15526: the save function replaces the whole HR directory, so the form sent
// back every older value it had. A save now reads what is stored first, changes
// only what the person changed, and stops when somebody else changed the same.
import { act, createElement as h, useEffect, type ReactNode } from 'react';
import { Alert, Linking } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HrDirectoryValues } from '../../../../src/features/memberSupport/hrDirectory.js';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { beginResumeDraftChapterSwitch, resumeDraftChapterSwitch } from '../lib/resumeDraftHolder';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { tellPages } from './memberSupportPages';

const link = vi.hoisted(() => ({ unavailable: false }));
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', organization: 'org-1', person: 'steward-1', confirmed: true }));
const adapter = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(),
  listHandoffs: vi.fn<() => Promise<unknown>>(),
  loadOnboardingOversight: vi.fn<() => Promise<unknown>>(),
  alertEmergencySteward: vi.fn<() => Promise<unknown>>(),
  saveHrDirectory: vi.fn<(actor: unknown, input: HrDirectoryValues) => Promise<unknown>>(),
}));
// What a screen reader says by itself: the words of a new notice, or the ones given in their place.
const aloud = vi.hoisted(() => ({ said: [] as string[] }));
const directory = vi.hoisted(() => ({ read: vi.fn<(organization: string, shown: HrDirectoryValues) => Promise<HrDirectoryValues | null>>() }));
vi.mock('../services/hrDirectory', () => ({ loadHrDirectory: directory.read }));
type MemberSupportModule = typeof import('../../../../src/features/memberSupport/index.js');
vi.mock('../../../../src/features/memberSupport/index.js', async (importOriginal) => ({ ...await importOriginal<MemberSupportModule>(), createMemberSupportAdapter: () => adapter }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const useOutcomeAnnouncement = (words: string | null) => useEffect(() => { if (words) aloud.said.push(words); }, [words]);
  const Notice = ({ announce = true, ...props }: Parameters<typeof ui.Notice>[0] & { announce?: boolean }) => {
    useOutcomeAnnouncement(announce ? String(props.children) : null);
    return h(ui.Notice, props);
  };
  return { ...ui, useOutcomeAnnouncement, Notice, StateMessage: (props: Parameters<typeof ui.StateMessage>[0] & { action?: ReactNode }) => h('div', null, h(ui.StateMessage, props), props.action) };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('./StewardAwayCard', () => ({ StewardAwayCard: () => null }));
vi.mock('../services/stewardAlerts', () => ({ loadStewardAlertWords: () => Promise.resolve(null) }));
vi.mock('../services/groupTimeZones', () => ({
  HELD_ZONES: { released: false },
  readGroupTimeZones: async () => ({ released: false }),
}));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return {
    useApp: () => syncedApp({
      mode: 'authenticated',
      memberLanguage: app.language,
      // A login, so that a chapter switch can begin in it.
      session: { user: { id: app.person }, access_token: `h.${Buffer.from(JSON.stringify({ session_id: '11111111-1111-4111-8111-111111111111' })).toString('base64url')}.s` }, sessionID: '11111111-1111-4111-8111-111111111111',
      dashboard: { member: { id: app.person, chapterID: 'chapter-1' } },
      organizationID: app.organization,
      chosenStaffRole: 'steward',
      chapterMemberships: [{ chapterID: 'chapter-1', organizationID: app.organization, selected: true }],
      authorizedRoles: ['steward'],
      organizationRoles: ['steward'],
      chapterRoles: ['steward'],
      locked: false,
      privacyCovered: false,
      sessionRestricted: false,
      sessionPinRestrictionConfirmed: false,
      sessionRestrictionPending: false,
      assuranceUnavailable: false,
      signOutBusy: false,
      regionalFormats: null,
      resumeDraftReads: { dashboard: app.confirmed, memberships: true, staff: true },
      refresh: async () => {}, refreshing: false,
    }),
  };
});
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ ...stubSessionWriter(() => null, app.person), check: async () => link.unavailable ? 'unavailable' : 'current' }),
  getSupabaseClient: () => null,
}));

import { MemberSupportScreen } from './MemberSupportScreen';

// The server: one stored directory, which a save replaces whole.
const FIRST: HrDirectoryValues = { name: 'Pat HR', title: 'Director', department: 'HR', email: 'hr@example.test', phone: '555-0100', hours: '9-5', notes: 'Saved note', enabled: true };
let stored: HrDirectoryValues | null = null;
const page = () => {
  const { enabled = true, ...shown } = stored ?? {};
  return {
    state: 'ready', organizationId: app.organization, staff: true, configurationStaff: true, hrTargets: [], supportAccess: { mode: 'steward', hasCoveringSteward: true }, supportSummary: null,
    viewerUserId: 'steward-1', hrDirectory: stored && enabled ? shown : null, hrDirectoryHidden: Boolean(stored && !enabled), hrContacts: [], emergencyChecklists: [], accommodations: [], accommodationSummary: { open: 0 },
    onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [], handoffs: { items: [], nextCursor: null },
  };
};
let view: Rendered | null = null;
const settle = () => act(async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); });
const text = () => view!.container.textContent ?? '';
async function open() {
  view = await render(h(MemberSupportScreen, {}));
  await settle();
  await press(view.container.querySelector<HTMLElement>('[data-testid="member-support-tab-hr"]')!);
  await settle();
}
async function leave() { await view!.unmount(); view = null; }

beforeEach(() => {
  clearHeldDrafts();
  app.organization = 'org-1';
  app.person = 'steward-1';
  app.confirmed = true;
  link.unavailable = false;
  stored = { ...FIRST };
  adapter.load.mockReset().mockImplementation(async () => page());
  adapter.listHandoffs.mockReset().mockResolvedValue({ items: [], nextCursor: null });
  adapter.loadOnboardingOversight.mockReset().mockResolvedValue({ state: 'unavailable' });
  adapter.alertEmergencySteward.mockReset().mockResolvedValue({ id: 'own', status: 'alerted', stewardsNotified: 1 });
  adapter.saveHrDirectory.mockReset().mockImplementation(async (_actor, input) => { stored = { ...input }; return {}; });
  directory.read.mockReset().mockImplementation(async () => stored && { ...stored });
});
afterEach(async () => { await view?.unmount(); view = null; clearHeldDrafts(); setPlatform('ios'); });

const SAVED_REASON = { en: 'The change was saved. Reopen this screen to see it.', es: 'El cambio se guardó. Se verá al volver a abrir esta pantalla.' };
const UNREAD_REASON = { en: 'The latest worker support information didn’t load.', es: 'No se pudo cargar la información más reciente de Apoyo para trabajadores.' };
describe.each<['en' | 'es', 'ios' | 'android']>([['en', 'ios'], ['es', 'android']])('HR directory on the phones (%s, %s)', (language, platform) => {
  const say = (en: string, es: string) => language === 'es' ? es : en;
  const NOTES = say('HR contact notes', 'Notas del contacto de RR. HH.'), PHONE = say('HR contact phone', 'Teléfono del contacto de RR. HH.'), HOURS = say('HR contact hours', 'Horario del contacto de RR. HH.');
  const field = (label: string) => getExposed(view!.container, label) as HTMLTextAreaElement;
  const save = async () => { await press(getExposed(view!.container, say('Save HR directory', 'Guardar directorio de RR. HH.'))); await settle(); };
  const clash = (label: string, now: string) => say(
    `Someone else changed “${label}” while you had this open. It is now “${now}”. Your version is still here and is not saved. If you save it, it replaces theirs.`,
    `Otra persona cambió «${label}» mientras tenías esto abierto. Ahora es «${now}». Tu versión sigue aquí y no está guardada. Si la guardas, reemplaza la suya.`);
  const saved = say('HR directory saved.', 'Se guardó el directorio de RR. HH.');
  beforeEach(() => { app.language = language; setPlatform(platform); });

  it('keeps what a colleague changed in a field nobody touched here, and says so', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    expect(adapter.saveHrDirectory).toHaveBeenCalledOnce();
    expect(stored).toEqual({ ...FIRST, phone: '555-0199', notes: 'Ask for the night desk' });
    expect(text()).toContain(saved);
    expect(text()).toContain(say(`Someone else changed “${PHONE}” while you had this open. That change was kept.`, `Otra persona cambió «${PHONE}» mientras tenías esto abierto. Ese cambio se conservó.`));
    expect([field(PHONE).value, field(NOTES).value]).toEqual(['555-0199', 'Ask for the night desk']);
  });

  it('stops when a colleague changed the same field, shows theirs, and the next save replaces only that', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199', hours: '8-4' };
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(text()).toContain(say('Nothing was saved, because someone else changed this first. Check it and save again.', 'No se guardó nada, porque otra persona cambió esto antes. Revísalo y guarda de nuevo.'));
    expect(text()).toContain(clash(PHONE, '555-0199'));
    expect(field(PHONE).value).toBe('555-0111');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0111', hours: '8-4' });
    expect(text()).toContain(saved);
    expect(text()).not.toContain(clash(PHONE, '555-0199'));
  });

  it('shows the details of a hidden directory, keeps them, and keeps it hidden', async () => {
    stored = { ...FIRST, enabled: false };
    await open();
    expect(field(PHONE).value).toBe('555-0100');
    await type(field(NOTES), 'Ask for the night desk');
    await save();
    expect(stored).toEqual({ ...FIRST, notes: 'Ask for the night desk', enabled: false });
    expect(text()).not.toContain(say('Someone else', 'Otra persona'));
  });

  it('opens no form over a hidden directory it could not read, and offers Try again', async () => {
    stored = { ...FIRST, enabled: false };
    directory.read.mockRejectedValueOnce(new Error('offline'));
    await open();
    expect(text()).toContain(say('The HR directory is hidden, and its details couldn’t be loaded. Try again to change it.', 'El directorio de RR. HH. está oculto y no se pudieron cargar sus datos. Inténtalo de nuevo para cambiarlo.'));
    expect(exposedNames(view!.container)).not.toContain(PHONE);
    await press(getExposed(view!.container, say('Try again', 'Reintentar')));
    await settle();
    expect(field(PHONE).value).toBe('555-0100');
  });

  it('saves nothing when it cannot check what is stored, and keeps what was typed', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    directory.read.mockRejectedValueOnce(new Error('offline'));
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(text()).toContain(say("We couldn't check what is saved now, so nothing was saved. Try again.", 'No pudimos comprobar lo que está guardado ahora, así que no se guardó nada. Inténtalo de nuevo.'));
    expect(field(NOTES).value).toBe('Ask for the night desk');
    await save();
    expect(stored).toEqual({ ...FIRST, notes: 'Ask for the night desk' });
  });

  it('says it at once when the same field was changed while the person was away from the page', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    await leave();
    stored = { ...FIRST, phone: '555-0199' };
    await open();
    expect(field(PHONE).value).toBe('555-0111');
    expect(text()).toContain(clash(PHONE, '555-0199'));
    await type(field(PHONE), '555-0112');
    expect(text()).toContain(clash(PHONE, '555-0199'));
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0112' });
  });

  // #15979: the value can be a colleague's name for a contact the members do not see.
  it.each<[string, string]>([['short', 'Robin Example'], ['long', `Robin Example ${'x'.repeat(200)}`], ['blank', '']])('says by itself only which field a colleague changed, never the new value (%s)', async (_size, theirs) => {
    const NAME = say('HR contact name', 'Nombre del contacto de RR. HH.');
    const changed = say(`Someone else changed “${NAME}” while you had this open.`, `Otra persona cambió «${NAME}» mientras tenías esto abierto.`);
    const heard = () => aloud.said.filter((words) => words.startsWith(changed));
    stored = { ...FIRST, enabled: false };
    await open();
    await type(field(NAME), 'Pat Contact');
    stored = { ...stored, name: theirs };
    aloud.said.length = 0;
    await save();
    expect(text()).toContain(changed);
    expect(text()).toContain(theirs);
    expect(heard()).toHaveLength(1);
    // The same when the page is opened again.
    await leave();
    await open();
    expect(text()).toContain(theirs);
    expect(heard()).toHaveLength(2);
    expect(aloud.said.join('\n')).not.toContain('Robin Example');
    expect(field(NAME).value).toBe('Pat Contact');
  });

  it('says it again when the colleague changes the same field once more', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    aloud.said.length = 0;
    const heard = () => aloud.said.filter((words) => words.includes(PHONE)).length;
    for (const phone of ['555-0199', '555-0177']) {
      stored = { ...FIRST, phone };
      await save();
      expect(text()).toContain(clash(PHONE, phone));
    }
    expect(heard()).toBe(2);
    expect(aloud.said.join('\n')).not.toMatch(/555-01(?:99|77)/u);
  });

  it('never calls the person’s own unanswered save somebody else’s, also after another tab', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    adapter.saveHrDirectory.mockImplementationOnce(async (_actor, input) => { stored = { ...input }; throw { code: '', message: 'TypeError: Network request failed' }; });
    await save();
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-rights"]')!);
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-hr"]')!);
    await settle();
    await type(field(PHONE), '555-0112');
    await save();
    expect(text()).not.toContain(say('Someone else', 'Otra persona'));
    expect(stored).toEqual({ ...FIRST, phone: '555-0112' });
  });

  it('writes nothing when the organization was changed while the save was still reading', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    const slow = Promise.withResolvers<HrDirectoryValues | null>();
    directory.read.mockReturnValueOnce(slow.promise);
    await save();
    // The server saves for the organization that is selected when the write arrives.
    app.organization = 'org-2';
    await view!.rerender(h(MemberSupportScreen, {}));
    await act(async () => { slow.resolve({ ...FIRST }); });
    await settle();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
  });

  it('goes on with the save when the person presses Back while it is still reading', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    const slow = Promise.withResolvers<HrDirectoryValues | null>();
    directory.read.mockReturnValueOnce(slow.promise);
    await save();
    await leave();
    await act(async () => { slow.resolve({ ...FIRST }); });
    await settle();
    expect(stored).toEqual({ ...FIRST, notes: 'Ask for the night desk' });
    await open();
    expect(field(NOTES).value).toBe('Ask for the night desk');
    expect(text()).not.toContain(say('Someone else', 'Otra persona'));
  });

  it.each(['begun while the save reads', 'begun before the press', 'begun and over while the save reads'])('writes nothing when a campaign switch was %s, and keeps the words', async (when) => {
    // The server may be in the other union before the app shows it.
    const login: [string, string] = ['steward-1', '11111111-1111-4111-8111-111111111111'];
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    const slow = Promise.withResolvers<HrDirectoryValues | null>();
    directory.read.mockReturnValueOnce(slow.promise);
    let done = () => {};
    if (when === 'begun before the press') done = beginResumeDraftChapterSwitch(...login);
    await save();
    if (when !== 'begun before the press') done = beginResumeDraftChapterSwitch(...login);
    expect(resumeDraftChapterSwitch(...login).pending).toBe(true);
    if (when === 'begun and over while the save reads') done();
    await act(async () => { slow.resolve({ ...FIRST }); });
    await settle();
    done();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(field(NOTES).value).toBe('Ask for the night desk');
    expect(text()).toContain(say('You’re switching campaigns, so nothing was saved. Try again when the switch is done.', 'Estás cambiando de campaña, así que no se guardó nada. Inténtalo de nuevo cuando termine el cambio.'));
  });

  it('stores a cleared field as blank, and stops first when a colleague changed it', async () => {
    await open();
    await type(field(PHONE), '');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '' });
    await type(field(NOTES), '');
    stored = { ...FIRST, phone: '', notes: 'Ring twice' };
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '', notes: 'Ring twice' });
    expect(text()).toContain(clash(NOTES, 'Ring twice'));
    expect(field(NOTES).value).toBe('');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '', notes: '' });
  });

  it('still saves when only the tab was changed while the save was reading', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    const slow = Promise.withResolvers<HrDirectoryValues | null>();
    directory.read.mockReturnValueOnce(slow.promise);
    await save();
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-rights"]')!);
    await act(async () => { slow.resolve({ ...FIRST }); });
    await settle();
    expect(stored).toEqual({ ...FIRST, notes: 'Ask for the night desk' });
    expect(text()).toContain(saved);
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-hr"]')!);
    await settle();
    expect(field(NOTES).value).toBe('Ask for the night desk');
    expect(text()).not.toContain(say('Someone else', 'Otra persona'));
  });

  // Seen on a Pixel: it stood above the form, out of sight from the button.
  it('says at the button that it saved, once, and nothing any more at the next save', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    await save();
    const said = () => [...view!.container.querySelectorAll('*')].filter((node) => node.children.length === 0 && node.textContent === saved);
    const button = getExposed(view!.container, say('Save HR directory', 'Guardar directorio de RR. HH.'));
    expect(said()).toHaveLength(1);
    expect(button.compareDocumentPosition(said()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Another tab: the page's own place, so it is never lost.
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-rights"]')!);
    expect(said()).toHaveLength(1);
    await press(view!.container.querySelector<HTMLElement>('[data-testid="member-support-tab-hr"]')!);
    await settle();
    await type(field(NOTES), 'Ask at the front desk');
    directory.read.mockReturnValueOnce(new Promise(() => {}));
    await save();
    expect(said()).toHaveLength(0);
  });

  // The form is not on the page then, so its place at the button is gone.
  it.each(['could not be checked', 'was stopped by a colleague’s change'])('says at once on another tab that a save %s, and says it once', async (how) => {
    const said = how === 'could not be checked'
      ? say("We couldn't check what is saved now, so nothing was saved. Try again.", 'No pudimos comprobar lo que está guardado ahora, así que no se guardó nada. Inténtalo de nuevo.')
      : say('Nothing was saved, because someone else changed this first. Check it and save again.', 'No se guardó nada, porque otra persona cambió esto antes. Revísalo y guarda de nuevo.');
    const shown = () => text().split(said).length - 1;
    const tab = async (id: string) => { await press(view!.container.querySelector<HTMLElement>(`[data-testid="member-support-tab-${id}"]`)!); await settle(); };
    await open();
    await type(field(PHONE), '555-0111');
    const slow = Promise.withResolvers<HrDirectoryValues | null>();
    directory.read.mockReturnValueOnce(slow.promise);
    await save();
    await tab('rights');
    vi.mocked(queueAccessibilityAnnouncement).mockClear();
    await act(async () => { if (how === 'could not be checked') slow.reject(new Error('offline')); else slow.resolve({ ...FIRST, phone: '555-0199' }); });
    await settle();
    expect(shown()).toBe(1);
    await tab('hr');
    expect(shown()).toBe(1);
    expect(field(PHONE).value).toBe('555-0111');
    expect(vi.mocked(queueAccessibilityAnnouncement).mock.calls.filter(([words]) => words === said)).toHaveLength(1);
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
  });

  // The words typed during a save were typed over what that save stored.
  it.each(['nothing else', 'another field before it'])('keeps a colleague’s later value when the person typed on during the save (and changed %s)', async (other) => {
    await open();
    await type(field(PHONE), '555-0111');
    if (other !== 'nothing else') stored = { ...FIRST, hours: '8-4' };
    const write = Promise.withResolvers<unknown>();
    let sentValues: HrDirectoryValues | null = null;
    adapter.saveHrDirectory.mockImplementationOnce((_actor, input) => { sentValues = { ...input }; return write.promise; });
    await save();
    await type(field(NOTES), 'Ask for the night desk');
    // Ours is stored, then a colleague's, and the page reads both.
    stored = { ...sentValues!, phone: '555-0199' };
    await act(async () => { write.resolve({}); });
    await settle();
    expect([field(PHONE).value, field(NOTES).value]).toEqual(['555-0199', 'Ask for the night desk']);
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0199', notes: 'Ask for the night desk', hours: other === 'nothing else' ? FIRST.hours : '8-4' });
  });

  it('keeps a value typed back during the save', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    const first = Promise.withResolvers<unknown>();
    adapter.saveHrDirectory.mockImplementationOnce((_actor, input) => { stored = { ...input }; return first.promise; });
    await save();
    await type(field(PHONE), FIRST.phone);
    await act(async () => { first.resolve({}); });
    await settle();
    expect(field(PHONE).value).toBe(FIRST.phone);
    await save();
    expect(stored).toEqual(FIRST);
  });

  it('never calls the person’s own save somebody else’s when another tab was open meanwhile', async () => {
    const tab = async (id: string) => { await press(view!.container.querySelector<HTMLElement>(`[data-testid="member-support-tab-${id}"]`)!); await settle(); };
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    const second = Promise.withResolvers<unknown>();
    adapter.saveHrDirectory.mockImplementationOnce((_actor, input) => { stored = { ...input }; return second.promise; });
    await save();
    await tab('rights');
    await tab('hr');
    await act(async () => { second.resolve({}); });
    await settle();
    await type(field(NOTES), 'Ask for the night desk.');
    expect(text()).not.toContain(say('Someone else', 'Otra persona'));
  });

  const goTo = async (id: string) => { await press(view!.container.querySelector<HTMLElement>(`[data-testid="member-support-tab-${id}"]`)!); await settle(); };
  /** The next write waits; what it is given decides how it ends. */
  const holdWrite = () => {
    const answer = Promise.withResolvers<'stored' | 'refused' | 'lost'>();
    adapter.saveHrDirectory.mockImplementationOnce(async (_actor, input) => {
      const how = await answer.promise;
      if (how === 'refused') throw { code: '42501', message: 'no' };
      if (how === 'lost') throw { code: '', message: 'TypeError: Network request failed' };
      stored = { ...input };
      return {};
    });
    return async (how: 'stored' | 'refused' | 'lost') => { await act(async () => { answer.resolve(how); }); await settle(); };
  };
  const anyClash = say('Someone else changed', 'Otra persona cambió');

  // Found by driving the form in random orders (#16799).
  it('still warns of a colleague’s value when the save of another field ends', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    const slow = Promise.withResolvers<HrDirectoryValues | null>();
    directory.read.mockReturnValueOnce(slow.promise);
    await save();
    // While that save reads: their own number, over one a colleague has just stored.
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199' };
    await act(async () => { slow.resolve({ ...stored! }); });
    await settle();
    expect(stored).toEqual({ ...FIRST, phone: '555-0199', notes: 'Ask for the night desk' });
    expect(field(PHONE).value).toBe('555-0111');
    expect(text()).toContain(clash(PHONE, '555-0199'));
    await save();
    expect(stored.phone).toBe('555-0111');
    expect(text()).not.toContain(anyClash);
  });

  it('knows its own value after a stop and then a lost answer', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    expect(text()).toContain(clash(PHONE, '555-0199'));
    adapter.saveHrDirectory.mockImplementationOnce(async (_actor, input) => { stored = { ...input }; throw { code: '', message: 'TypeError: Network request failed' }; });
    await save();
    await type(field(PHONE), '555-0112');
    holdWrite();
    await save();
    expect(text()).not.toContain(anyClash);
  });

  it('shows a colleague’s next value after an own save that arrived without an answer', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    adapter.saveHrDirectory.mockImplementationOnce(async (_actor, input) => { stored = { ...input }; throw { code: '', message: 'TypeError: Network request failed' }; });
    await save();
    // This press reads that it did arrive.
    await save();
    stored = { ...stored!, phone: '555-0199' };
    await type(field(NOTES), 'Ask for the night desk');
    await save();
    expect(field(PHONE).value).toBe('555-0199');
    await type(field(NOTES), 'Ask at the front desk');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0199', notes: 'Ask at the front desk' });
  });

  it('knows its own value when typed in again before another tab, and the answer comes there', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    const end = holdWrite();
    await save();
    await type(field(PHONE), '555-0112');
    await goTo('rights');
    await end('stored');
    await goTo('hr');
    expect(field(PHONE).value).toBe('555-0112');
    expect(text()).not.toContain(anyClash);
    // A colleague's next value is still told.
    stored = { ...stored!, phone: '555-0199' };
    await save();
    expect(stored.phone).toBe('555-0199');
    expect(text()).toContain(clash(PHONE, '555-0199'));
  });

  it.each<'refused' | 'lost'>(['refused', 'lost'])('keeps the typed words when the save is %s while another tab is open', async (how) => {
    await open();
    await type(field(PHONE), '555-0111');
    const end = holdWrite();
    await save();
    await goTo('rights');
    await goTo('hr');
    expect(field(PHONE).value).toBe('555-0111');
    await goTo('rights');
    await end(how);
    await goTo('hr');
    expect(field(PHONE).value).toBe('555-0111');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0111' });
  });

  it.each([['nothing', null], ['another number', '555-0112'], ['the older number on purpose', '555-0100']])('keeps the warning with the newer value over another tab after a stop (typed after it: %s)', async (_what, more) => {
    await open();
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    if (more) await type(field(PHONE), more);
    await goTo('rights');
    await goTo('hr');
    expect(field(PHONE).value).toBe(more ?? '555-0111');
    expect(text()).toContain(clash(PHONE, '555-0199'));
    // They have seen both, so this press decides, without a second stop.
    await save();
    expect(stored).toEqual({ ...FIRST, phone: more ?? '555-0111' });
  });

  // A session check hides the kept words until it is over.
  const check = async (over: boolean) => { app.confirmed = over; await view!.rerender(h(MemberSupportScreen, {})); await settle(); };

  it.each(['on the open form', 'with another tab and back', 'before the page is opened again'])('keeps the typed words over a session check %s', async (how) => {
    await open();
    await type(field(PHONE), '555-0111');
    if (how === 'before the page is opened again') { await leave(); app.confirmed = false; await open(); } else await check(false);
    if (how === 'with another tab and back') { await goTo('rights'); await goTo('hr'); }
    await check(true);
    expect(field(PHONE).value).toBe('555-0111');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0111' });
  });

  it('does not put its own older value back when the answer came during a session check', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    const end = holdWrite();
    await save();
    await type(field(NOTES), 'Ask for the night desk');
    await check(false);
    await end('stored');
    await check(true);
    expect(stored!.phone).toBe('555-0111');
    // A colleague changes both; the notes stop this save, and it takes the phone in.
    stored = { ...stored!, phone: '555-0199', notes: 'Ring twice' };
    await save();
    expect(text()).toContain(clash(NOTES, 'Ring twice'));
    expect(field(PHONE).value).toBe('555-0199');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0199', notes: 'Ask for the night desk' });
  });

  it('keeps nothing behind after a save that also took a colleague’s value in', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    await goTo('rights');
    stored = { ...stored!, phone: '555-0300' };
    await goTo('hr');
    await type(field(HOURS), 'Mornings');
    await save();
    expect(field(PHONE).value).toBe('555-0300');
    await type(field(PHONE), '555-0301');
    expect(text()).not.toContain(clash(PHONE, '555-0300'));
  });

  it.each([true, false])('keeps the warning over a session check after a stop (another tab meanwhile: %s)', async (tabs) => {
    await open();
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    await check(false);
    if (tabs) { await goTo('rights'); await goTo('hr'); }
    await check(true);
    expect(field(PHONE).value).toBe('555-0111');
    expect(text()).toContain(clash(PHONE, '555-0199'));
  });

  it.each([['stored', true], ['not confirmed', false]])('tells at the button that a save was %s, when an alert went out before its answer', async (_how, works) => {
    const tab = async (id: string) => { await press(view!.container.querySelector<HTMLElement>(`[data-testid="member-support-tab-${id}"]`)!); await settle(); };
    const failed = say('That change was not confirmed. Try again.', 'No se pudo confirmar el cambio. Inténtalo de nuevo.');
    const sent = say('Urgent committee member alert sent.', 'Se envió la alerta urgente al comité.');
    const shown = (words: string) => text().split(words).length - 1;
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    let answer!: () => void;
    adapter.saveHrDirectory.mockImplementationOnce((_actor, input) => new Promise((done, fail) => {
      answer = () => { if (works) { stored = { ...input }; done({}); } else fail(Object.assign(new Error('refused'), { code: '22023' })); };
    }));
    await save();
    await tab('rights');
    const asked = vi.spyOn(Alert, 'alert');
    await press(getExposed(view!.container, say('Alert a committee member now', 'Avisar ahora al comité')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await settle();
    expect(shown(sent)).toBe(1);
    // Beside the alert nothing speaks over its answer.
    await act(async () => { answer(); });
    await settle();
    expect([shown(sent), shown(saved), shown(failed)]).toEqual([1, 0, 0]);
    await tab('hr');
    expect([shown(saved), shown(failed)]).toEqual(works ? [1, 0] : [0, 1]);
    expect(field(NOTES).value).toBe('Ask for the night desk');
    // The next save tells its own result, once.
    await type(field(NOTES), 'Ask for the day desk');
    await save();
    expect([shown(saved), shown(failed)]).toEqual([1, 0]);
  });

  // #16739: stored is stored, also when the page cannot be read after it.
  it('tells at its button that the directory is saved and the page may be old, until it is read', async () => {
    const old = say('This page may be out of date. Press Refresh.', 'Puede que esta página no esté al día. Pulsa Actualizar.');
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    adapter.load.mockRejectedValue(new Error('fetch failed: The request timed out.'));
    await save();
    expect(stored?.notes).toBe('Ask for the night desk');
    expect(text().split(`${saved} ${old}`)).toHaveLength(2);
    expect(text()).not.toContain(say('That change was not confirmed. Try again.', 'No se pudo confirmar el cambio. Inténtalo de nuevo.'));
    adapter.load.mockReset().mockImplementation(async () => page());
    await press(getExposed(view!.container, say('Refresh', 'Actualizar')));
    await settle();
    expect(text()).not.toContain(old);
    expect(field(NOTES).value).toBe('Ask for the night desk');
  });

  // The seven small points of #15526 (after the reviews of #16799 and #16840).
  const noAnswer = () => { adapter.saveHrDirectory.mockImplementationOnce(async () => { throw { code: '', message: 'TypeError: Network request failed' }; }); };

  it('names several kept fields with the word and', async () => {
    await open();
    await type(field(NOTES), 'Ask for the night desk');
    stored = { ...FIRST, phone: '555-0199', hours: '10-6' };
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0199', hours: '10-6', notes: 'Ask for the night desk' });
    expect(text()).toContain(say(`Someone else changed “${PHONE}” and “${HOURS}” while you had this open. Those changes were kept.`, `Otra persona cambió «${PHONE}» y «${HOURS}» mientras tenías esto abierto. Esos cambios se conservaron.`));
  });

  it.each([['nothing', null], ['another number', '555-0112'], ['the older number on purpose', '555-0100']])('keeps the warning when the whole page was left after a stop (typed after it: %s)', async (_what, more) => {
    await open();
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    if (more) await type(field(PHONE), more);
    await leave();
    await open();
    expect(field(PHONE).value).toBe(more ?? '555-0111');
    expect(text()).toContain(clash(PHONE, '555-0199'));
    await save();
    expect(stored).toEqual({ ...FIRST, phone: more ?? '555-0111' });
    // Nothing of it is left for the next visit.
    await leave();
    await open();
    expect(text()).not.toContain(anyClash);
    expect(field(PHONE).value).toBe(more ?? '555-0111');
  });

  it('names a colleague’s change to another field after a save that first stopped on one', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199', hours: '10-6' };
    await save();
    expect(text()).toContain(clash(PHONE, '555-0199'));
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0111', hours: '10-6' });
    const named = say(`Someone else changed “${HOURS}” while you had this open. That change was kept.`, `Otra persona cambió «${HOURS}» mientras tenías esto abierto. Ese cambio se conservó.`);
    expect(text()).toContain(named);
    // Told once.
    await type(field(NOTES), 'Ask for the night desk');
    await save();
    expect(text()).not.toContain(named);
  });

  it.each<[string, { code: string; message: string }, string, string]>([
    ['the sign-in ended', { code: 'PGRST301', message: 'JWT expired' }, 'We couldn’t verify your sign-in. Sign in again to save this change.', 'No pudimos verificar tu sesión. Inicia sesión de nuevo para guardar este cambio.'],
    ['the access ended', { code: '42501', message: 'permission denied' }, 'You don’t have access to save this change.', 'No tienes acceso para guardar este cambio.'],
  ])('says why when the read before the save is refused because %s, and keeps the words', async (_why, error, en, es) => {
    await open();
    await type(field(PHONE), '555-0111');
    directory.read.mockRejectedValueOnce(error);
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(text()).toContain(say(en, es));
    expect(field(PHONE).value).toBe('555-0111');
  });

  it('keeps the typed words after a save without an answer, a save that stops, and another tab', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    noAnswer();
    await save();
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    await goTo('rights');
    await goTo('hr');
    expect(field(PHONE).value).toBe('555-0111');
    expect(text()).toContain(clash(PHONE, '555-0199'));
  });

  it('never says that a change was saved when there was nothing to save and the connection drops', async () => {
    await open();
    link.unavailable = true;
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(text()).not.toMatch(/The change was saved|El cambio se guardó|Se guardó el cambio/u);
    expect(text()).toContain(say('There was nothing to save. The HR directory already has these details.', 'No había nada que guardar. El directorio de RR. HH. ya tiene estos datos.'));
    link.unavailable = false;
    await type(field(PHONE), '555-0111');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0111' });
  });

  it('shows what came of a save also when the form cannot come back', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    const slow = Promise.withResolvers<HrDirectoryValues | null>();
    directory.read.mockReturnValueOnce(slow.promise);
    await save();
    await goTo('rights');
    // Meanwhile a colleague hid the directory, an alert reads the page again, and the details cannot be read.
    stored = { ...FIRST, enabled: false };
    directory.read.mockRejectedValue(new Error('offline'));
    const asked = vi.spyOn(Alert, 'alert');
    await press(getExposed(view!.container, say('Alert a committee member now', 'Avisar ahora al comité')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await settle();
    await act(async () => { slow.reject(new Error('offline')); });
    await settle();
    await goTo('hr');
    expect(exposedNames(view!.container)).not.toContain(PHONE);
    expect(text()).toContain(say('The HR directory is hidden, and its details couldn’t be loaded.', 'El directorio de RR. HH. está oculto y no se pudieron cargar sus datos.'));
    expect(text()).toContain(say("We couldn't check what is saved now, so nothing was saved. Try again.", 'No pudimos comprobar lo que está guardado ahora, así que no se guardó nada. Inténtalo de nuevo.'));
  });

  // The contact card stands above the form, and Call dials what the card shows.
  const card = () => text().split(say('Configure HR directory', 'Configurar el directorio de RR. HH.'))[0]!;
  const dialled = async () => {
    const opened = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    opened.mockClear();
    await press(getExposed(view!.container, say('Call', 'Llamar')));
    return opened.mock.lastCall?.[0];
  };

  it('shows and calls a colleague’s new number once a save with nothing to send has found it', async () => {
    await open();
    expect(await dialled()).toBe('tel:5550100');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(field(PHONE).value).toBe('555-0199');
    expect(card()).toContain('555-0199');
    expect(card()).not.toContain('555-0100');
    expect(await dialled()).toBe('tel:5550199');
    await goTo('rights');
    await goTo('hr');
    expect(card()).toContain('555-0199');
  });

  it('shows and calls the new number when a colleague had already stored the same one', async () => {
    await open();
    await type(field(PHONE), '555-0199');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(card()).toContain('555-0199');
    expect(card()).not.toContain('555-0100');
    expect(await dialled()).toBe('tel:5550199');
  });

  it('shows and calls a colleague’s new number beside a save that stopped on it', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    expect(text()).toContain(clash(PHONE, '555-0199'));
    expect(card()).not.toContain('555-0100');
    expect(await dialled()).toBe('tel:5550199');
  });

  it('takes the contact card away when a save finds that a colleague hid the directory', async () => {
    await open();
    stored = { ...FIRST, enabled: false };
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(card()).not.toContain('555-0100');
    expect(exposedNames(view!.container)).not.toContain(say('Call', 'Llamar'));
    expect(card()).toContain(say('HR directory is hidden from workers', 'El directorio de RR. HH. está oculto para los trabajadores'));
  });

  it('shows no empty contact card after a save with nothing to send while none is stored', async () => {
    stored = null;
    await open();
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(card()).toContain(say('HR directory is not configured', 'El directorio de RR. HH. aún no está configurado'));
  });

  // One reading for the card and the form, kept above the tabs (record 15526): the read before a save can outlive its tab.
  const holdRead = () => {
    const slow = Promise.withResolvers<HrDirectoryValues | null>();
    directory.read.mockReturnValueOnce(slow.promise);
    return async (found: HrDirectoryValues) => { await act(async () => { slow.resolve(found); }); await settle(); };
  };
  const alertSteward = async () => {
    const asked = vi.spyOn(Alert, 'alert');
    await press(getExposed(view!.container, say('Alert a committee member now', 'Avisar ahora al comité')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await settle();
  };
  const EMAIL = say('HR contact email', 'Correo electrónico del contacto de RR. HH.');
  const everywhere = async (phone: string, email = FIRST.email) => {
    expect(card()).toContain(`${phone} · ${email}`);
    expect(await dialled()).toBe(`tel:${phone.replace('-', '')}`);
    expect([field(PHONE).value, field(EMAIL).value]).toEqual([phone, email]);
  };

  it.each<[string, boolean, 'before' | 'after']>([
    ['another tab, back before the answer', false, 'before'], ['another tab, back after it', false, 'after'],
    ['an alert that reads the page again, back before the answer', true, 'before'], ['an alert that reads the page again, back after it', true, 'after'],
  ])('shows and calls what the read before a save found, over %s', async (_how, alert, back) => {
    await open();
    const answer = holdRead();
    await save();
    const pageReads = adapter.load.mock.calls.length;
    await goTo('rights');
    if (alert) await alertSteward();
    expect(adapter.load.mock.calls.length > pageReads).toBe(alert);
    if (back === 'before') { await goTo('hr'); await everywhere('555-0100'); }
    const [reads, pages] = [directory.read.mock.calls.length, adapter.load.mock.calls.length];
    stored = { ...FIRST, phone: '555-0199', email: 'new-hr@example.test' };
    await answer(stored);
    if (back === 'after') await goTo('hr');
    await everywhere('555-0199', 'new-hr@example.test');
    // Nothing was sent, nothing says so, and the page was read once more.
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(text()).not.toContain(saved);
    expect([directory.read.mock.calls.length, adapter.load.mock.calls.length]).toEqual([reads, pages + 1]);
  });

  it('keeps typed words and warns when the read before the save finds a colleague’s number while another tab is open', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    const answer = holdRead();
    await save();
    await goTo('rights');
    stored = { ...FIRST, phone: '555-0199' };
    await answer(stored);
    await goTo('hr');
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(card()).toContain('555-0199');
    expect(await dialled()).toBe('tel:5550199');
    expect(field(PHONE).value).toBe('555-0111');
    expect(text()).toContain(clash(PHONE, '555-0199'));
  });

  it('does not put the older number back when a page reading begun before the answer ends after it', async () => {
    await open();
    const answer = holdRead();
    await save();
    await goTo('rights');
    const slowPage = Promise.withResolvers<unknown>();
    const older = page();
    adapter.load.mockReturnValueOnce(slowPage.promise);
    await alertSteward();
    stored = { ...FIRST, phone: '555-0199' };
    await answer(stored);
    await act(async () => { slowPage.resolve(older); });
    await settle();
    await goTo('hr');
    await everywhere('555-0199');
  });

  // December 30, 2026: only a reading of the directory changes the number on the card and what Call dials.
  const notRefreshed = say('This contact could not be refreshed. It may be out of date.', 'No se pudo actualizar este contacto. Puede que no esté al día.');
  const noPage = async () => ({ ...page(), state: 'error' });
  const contact = async (phone: string, unread: boolean) => {
    expect(card()).toContain(`${phone} · ${FIRST.email}`);
    expect(await dialled()).toBe(`tel:${phone.replace('-', '')}`);
    expect(text().includes(notRefreshed)).toBe(unread);
  };
  const holdSave = () => {
    let answer!: () => void;
    adapter.saveHrDirectory.mockImplementationOnce(() => new Promise((done) => { answer = () => done({}); }));
    return async () => { await act(async () => { answer(); }); await settle(); };
  };

  it.each(['waits', 'fails', 'is refused by the connection', 'works'])('keeps the newer number when the answer to an earlier save comes last (the reading after it %s)', async (how) => {
    await open();
    await type(field(PHONE), '555-0111');
    const answer = holdSave();
    await save();
    // Stored, then a colleague stores another one, and an alert reads the page again.
    stored = { ...FIRST, phone: '555-0199' };
    await goTo('rights');
    await alertSteward();
    await goTo('hr');
    await contact('555-0199', false);
    const slow = Promise.withResolvers<unknown>();
    if (how === 'waits') adapter.load.mockReturnValueOnce(slow.promise);
    if (how === 'fails') adapter.load.mockImplementationOnce(noPage);
    if (how === 'is refused by the connection') adapter.load.mockRejectedValueOnce(new TypeError('Network request failed'));
    await answer();
    await contact('555-0199', how !== 'waits' && how !== 'works');
    if (how !== 'waits') return;
    stored = { ...FIRST, phone: '555-0177' };
    await act(async () => { slow.resolve(page()); });
    await settle();
    await contact('555-0177', false);
  });

  it.each(['works', 'fails'])('keeps the newer number when the older reading before a save comes last (the reading after it %s)', async (how) => {
    await open();
    const answer = holdRead();
    await save();
    stored = { ...FIRST, phone: '555-0199' };
    await goTo('rights');
    await alertSteward();
    await goTo('hr');
    if (how === 'fails') adapter.load.mockImplementationOnce(noPage);
    await answer({ ...FIRST });
    await contact('555-0199', how === 'fails');
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
  });

  it.each(['nothing to send', 'a stop', 'a lost answer', 'a stored save'])('says beside the number that it could not be refreshed, after %s, until a reading works', async (what) => {
    await open();
    if (what !== 'nothing to send') await type(field(what === 'a stop' ? PHONE : NOTES), '555-0111');
    stored = { ...FIRST, phone: '555-0199' };
    if (what === 'a lost answer') noAnswer();
    adapter.load.mockImplementationOnce(noPage);
    await save();
    await contact('555-0100', true);
    expect(text().split(notRefreshed)).toHaveLength(2);
    // Only a stored save is called saved.
    expect(/The change was saved|El cambio se guardó/u.test(text()) || text().includes(saved)).toBe(what === 'a stored save');
    await press(getExposed(view!.container, say('Refresh', 'Actualizar')));
    await settle();
    await contact('555-0199', false);
  });

  it('says it when the connection drops right after the save has read, and keeps the button', async () => {
    await open();
    stored = { ...FIRST, phone: '555-0199' };
    link.unavailable = true;
    await save();
    await contact('555-0100', true);
    expect(text()).not.toMatch(/The change was saved|El cambio se guardó|Se guardó el cambio/u);
    link.unavailable = false;
    await save();
    await contact('555-0199', false);
  });

  it.each(['a stored save', 'nothing to send', 'a stop', 'a lost answer', 'a refused save'])('reads the page once after %s, and the card follows it', async (what) => {
    await open();
    const pages = adapter.load.mock.calls.length;
    let now = '555-0100';
    if (what !== 'nothing to send') await type(field(PHONE), now = '555-0111');
    if (what === 'a stop') stored = { ...FIRST, phone: now = '555-0199' };
    // Stored all the same: only the answer was lost.
    if (what === 'a lost answer') adapter.saveHrDirectory.mockImplementationOnce(async (_actor, input) => { stored = { ...input }; throw { code: '', message: 'TypeError: Network request failed' }; });
    if (what === 'a refused save') { now = '555-0100'; adapter.saveHrDirectory.mockRejectedValueOnce({ code: '22023', message: 'invalid' }); }
    await save();
    expect(adapter.load.mock.calls.length).toBe(pages + 1);
    await contact(now, false);
    expect(field(PHONE).value).toBe(what === 'nothing to send' ? '555-0100' : '555-0111');
    expect(text().includes(saved)).toBe(what === 'a stored save');
  });

  it.each(['before the answer', 'after it'])('names the field a save kept when its answer comes on another tab, once (back %s)', async (back) => {
    const named = say(`Someone else changed “${HOURS}” while you had this open. That change was kept.`, `Otra persona cambió «${HOURS}» mientras tenías esto abierto. Ese cambio se conservó.`);
    await open();
    await type(field(PHONE), '555-0111');
    stored = { ...FIRST, phone: '555-0199', hours: '10-6' };
    await save();
    let answer!: () => void;
    adapter.saveHrDirectory.mockImplementationOnce((_actor, input) => new Promise((done) => { answer = () => { stored = { ...input }; done({}); }; }));
    await save();
    await goTo('rights');
    if (back === 'before the answer') await goTo('hr');
    expect(text()).not.toContain(named);
    await act(async () => { answer(); });
    await settle();
    if (back === 'after it') { expect(text()).not.toContain(named); await goTo('hr'); }
    expect(stored).toEqual({ ...FIRST, phone: '555-0111', hours: '10-6' });
    expect(text()).toContain(named);
    await everywhere('555-0111');
    // Told once: not after another tab, and not by the next save.
    await goTo('rights');
    await goTo('hr');
    expect(text()).not.toContain(named);
    await type(field(NOTES), 'Ask for the night desk');
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0111', hours: '10-6', notes: 'Ask for the night desk' });
    expect(text()).not.toContain(named);
  });

  it.each<'organization' | 'person'>(['organization', 'person'])('shows another %s nothing of a reading that began before', async (what) => {
    await open();
    const answer = holdRead();
    await save();
    const first: HrDirectoryValues = { ...FIRST, phone: '555-0199' };
    stored = { ...FIRST, phone: '555-0177' };
    if (what === 'organization') app.organization = 'org-2'; else app.person = 'steward-2';
    await view!.rerender(h(MemberSupportScreen, {}));
    await settle();
    await goTo('hr');
    await answer(first);
    await everywhere('555-0177');
    expect(text()).not.toContain('555-0199');
  });

  it('lets a newer reading of the page replace what the form had read', async () => {
    await open();
    stored = { ...FIRST, phone: '555-0199' };
    await save();
    stored = { ...FIRST, phone: '555-0177' };
    const asked = vi.spyOn(Alert, 'alert');
    await goTo('rights');
    await press(getExposed(view!.container, say('Alert a committee member now', 'Avisar ahora al comité')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await settle();
    await goTo('hr');
    expect(card()).toContain('555-0177');
    expect(await dialled()).toBe('tel:5550177');
  });

  /** The page reads itself again, here after an alert on another tab, and finds `row`. */
  const pageReads = async (row: HrDirectoryValues) => {
    const now = stored;
    await goTo('rights');
    stored = row;
    const read = page();
    stored = now;
    adapter.load.mockImplementation(async () => read);
    const asked = vi.spyOn(Alert, 'alert'), reads = adapter.load.mock.calls.length;
    await press(getExposed(view!.container, say('Alert a committee member now', 'Avisar ahora al comité')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await settle();
    expect(adapter.load.mock.calls.length).toBeGreaterThan(reads);
    // A reading that begins later, as after a stopped save (record 15526), finds what is stored.
    adapter.load.mockImplementation(async () => page());
    await goTo('hr');
  };

  // #16739: a page read older than the one before the stopped save.
  it('keeps the colleague’s number in the warning when an older reading of the page brings the person’s own', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    await save();
    const older = { ...stored! };
    stored = { ...older, phone: '555-0199', hours: '8-4' };
    await type(field(PHONE), '555-0122');
    await save();
    expect(text()).toContain(clash(PHONE, '555-0199'));
    await pageReads(older);
    expect(field(PHONE).value).toBe('555-0122');
    expect(text()).toContain(clash(PHONE, '555-0199'));
    expect(text()).not.toContain(clash(PHONE, '555-0111'));
    await save();
    expect(text()).toContain(clash(PHONE, '555-0199'));
    await save();
    expect(stored).toEqual({ ...FIRST, phone: '555-0122', hours: '8-4' });
  });

  // Records 15526 and 16739 together: what waits with the typed words also knows whose number that is.
  it('still names the colleague’s number after an older reading and another tab', async () => {
    await open();
    await type(field(PHONE), '555-0111');
    await save();
    const older = { ...stored! };
    stored = { ...older, phone: '555-0199' };
    await type(field(PHONE), '555-0122');
    await save();
    await pageReads(older);
    await goTo('rights');
    await goTo('hr');
    expect(field(PHONE).value).toBe('555-0122');
    expect(text()).toContain(clash(PHONE, '555-0199'));
    expect(text()).not.toContain(clash(PHONE, '555-0111'));
  });

  // From the review of the first version of that repair.
  it.each(['the phone alone', 'other hours'])('never puts a late page’s hours over a colleague’s, saving %s', async (what) => {
    await open();
    await type(field(HOURS), 'Mornings');
    await save();
    const first = { ...stored! };
    await pageReads(first);
    stored = { ...first, hours: 'Afternoons' };
    await pageReads(stored);
    await type(field(HOURS), 'Evenings');
    await save();
    expect(stored.hours).toBe('Evenings');
    await pageReads(first);
    await pageReads(first);
    adapter.saveHrDirectory.mockClear();
    if (what === 'other hours') await type(field(HOURS), 'Nights'); else await type(field(PHONE), '555-0122');
    await save();
    expect(adapter.saveHrDirectory).toHaveBeenCalledTimes(what === 'other hours' ? 0 : 1);
    expect(stored).toEqual({ ...FIRST, hours: 'Evenings', ...(what === 'other hours' ? {} : { phone: '555-0122' }) });
  });

  it('sends nothing when nothing was changed', async () => {
    await open();
    await save();
    expect(adapter.saveHrDirectory).not.toHaveBeenCalled();
    expect(text()).toContain(say('There was nothing to save. The HR directory already has these details.', 'No había nada que guardar. El directorio de RR. HH. ya tiene estos datos.'));
  });

  const openTab = async (id: string) => { await press(view!.container.querySelector<HTMLElement>(`[data-testid="member-support-tab-${id}"]`)!); await settle(); };
  const count = (words: string) => text().split(words).length - 1;
  const failedSave = say('That change was not confirmed. Try again.', 'No se pudo confirmar el cambio. Inténtalo de nuevo.');
  const alertSent = say('Urgent committee member alert sent.', 'Se envió la alerta urgente al comité.');
  const offline = async () => ({ ...page(), state: 'error' });
  const refresh = async () => { await press(getExposed(view!.container, say('Refresh', 'Actualizar'))); await settle(); };
  /** A save whose answer comes only after an alert went out; the person stands on Emergency rights. */
  const answerAfterAlert = async (works: boolean) => {
    await type(field(NOTES), 'Ask for the night desk');
    let answer!: () => void;
    adapter.saveHrDirectory.mockImplementationOnce((_actor, input) => new Promise((done, fail) => {
      answer = () => { if (works) { stored = { ...input }; done({}); } else fail(Object.assign(new Error('refused'), { code: '22023' })); };
    }));
    await save();
    await openTab('rights');
    const asked = vi.spyOn(Alert, 'alert');
    await press(getExposed(view!.container, say('Alert a committee member now', 'Avisar ahora al comité')));
    await act(async () => { asked.mock.lastCall?.[2]?.[1]?.onPress?.(); });
    await settle();
    expect(count(alertSent)).toBe(1);
    await act(async () => { answer(); });
    await settle();
  };

  // #16739: a page held back by another open one says so at its buttons, not that a change was saved.
  it.each([['another open page', true], ['a save from here', false]])('gives the page’s own reason at the buttons of a page held back by %s', async (_what, other) => {
    const pair = { id: 'pair-1', menteeUserId: 'member-2', mentorLabel: 'Robin', menteeLabel: 'Ada', status: 'active', startedOn: null, outcome: '', goals: [{ id: 'goal-1', title: 'First meeting', completed: false }], notes: [] };
    const withPair = async () => ({ ...page(), mentorshipPairs: [pair] });
    const heard = () => [...view!.container.querySelectorAll('[aria-description]')].map((node) => node.getAttribute('aria-description'));
    const reasons = [SAVED_REASON[language], UNREAD_REASON[language]];
    const right = other ? UNREAD_REASON[language] : SAVED_REASON[language], wrong = reasons.find((reason) => reason !== right)!;
    adapter.load.mockImplementation(withPair);
    await open();
    adapter.load.mockImplementation(offline);
    if (other) {
      await act(async () => { tellPages(); });
      await settle();
    } else {
      await type(field(NOTES), 'Ask for the night desk');
      await save();
    }
    // Save HR directory and Save contact.
    expect(heard().filter((reason) => reason === right)).toHaveLength(2);
    expect(heard()).not.toContain(wrong);
    await openTab('mentorship');
    expect(text()).toContain('First meeting');
    expect(text()).toContain(right);
    expect(`${text()} ${heard().join(' ')}`).not.toContain(wrong);
    adapter.load.mockImplementation(withPair);
    await refresh();
    for (const reason of reasons) expect(`${text()} ${heard().join(' ')}`).not.toContain(reason);
  });
});
