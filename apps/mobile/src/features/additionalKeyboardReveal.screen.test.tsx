// @vitest-environment jsdom
import { createElement as h, useState, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cosmeticCopy, type CosmeticAward } from '../../../../src/lib/freeCosmetics';
import { learningCopy } from '../lib/learningContentCopy';
import { LearningListField } from './learning/LearningControls';
import { nativeUiText } from '../lib/nativeUiCopy';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';
import { getExposed, press, render, setPlatform, type as typeText, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { ChapterMembershipsScreen } from './ChapterMembershipsScreen';
import { NativeOnboardingOversight } from './NativeOnboardingOversight';
import { OfflineAvailabilityScreen } from './OfflineAvailabilityScreen';
import type { NativeOversight } from './onboardingOversightModel';

const fixture = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  cosmeticHistory: [] as CosmeticAward[],
  loadCosmetics: vi.fn<(query?: string) => Promise<void>>(),
  grantCosmetic: vi.fn<(...args: string[]) => Promise<void>>(),
  saveNote: vi.fn<(...args: unknown[]) => Promise<void>>(),
  updateOnboarding: vi.fn<(...args: unknown[]) => Promise<void>>(),
  rpc: vi.fn<(name: string) => Promise<{ data: unknown; error: unknown }>>(),
  searchDirectory: vi.fn<(query: string, cursor: null) => Promise<{ members: []; nextCursor: null; truncated: false }>>(),
}));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/keyboardRevealStandIn');
  return { ...standIn.reactNativeWithRevealBlocks, TextInput: standIn.TextInputWithFieldRef };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async () => (await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen);
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: PropsWithChildren) => h('main', null, children) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  memberLanguage: fixture.language, mode: 'authenticated', session: { user: { id: 'member' } },
  dashboard: { member: { id: 'member', chapterID: 'chapter' } },
  chapterRoles: [], organizationRoles: ['admin'],
  organizationID: 'chapter', locked: false, privacyCovered: false, offlineDraftsReady: true,
}) }));
vi.mock('../state/useLowData', () => ({ useLowData: () => ({ signals: { connected: true } }) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => ({}),
  useThemePreference: () => ({ effectiveTheme: 'union-ground', selectedTheme: 'union-ground' }),
  useNativeFreeCosmetics: () => ({
    available: true, busy: false, load: fixture.loadCosmetics, grant: fixture.grantCosmetic,
    workspace: { canGrant: true, items: [], history: fixture.cosmeticHistory, recipients: [{ id: 'member', name: 'Alex Rivera' }] },
  }),
}));
vi.mock('../services/publicLearningDownloads', () => ({
  readPublicLearningLibrary: async () => ({ enabled: false, downloads: [], bytes: 0 }),
  setPublicLearningEnabled: vi.fn(), downloadPublicLearningGuide: vi.fn(), clearPublicLearningDownloads: vi.fn(),
}));
vi.mock('../services/offlineAvailability', () => ({
  readOfflineAvailability: async () => ({ enabled: true, drafts: [], bytes: 0 }),
  saveOfflineLearningDraft: fixture.saveNote, changeOfflineLearningDraft: vi.fn(), setOfflineAvailability: vi.fn(),
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc: fixture.rpc })),
  loadMobileAdminChapterScope: async () => ({
    scope: 'organization', chapterID: null, chapters: [{ id: 'chapter', name: 'Tamarack Transit' }],
  }),
  loadMobileChapterUnits: async () => [],
  searchMobileAdminMemberDirectory: fixture.searchDirectory,
}));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('./NativeUnitSettings', () => ({ NativeUnitSettingsEditor: () => null }));
vi.mock('./ActingOfficers', () => ({ ActingOfficers: () => null }));

const oversight: NativeOversight = {
  state: 'ready', stalledAfterDays: 14, stalledBelowPercent: 50, staffOverridesEnabled: true,
  totalSteps: 1, steps: [{ id: 'welcome', title: 'Orientation', position: 1 }], memberCount: 1,
  members: [{
    planId: 'plan', memberUserId: 'member', memberLabel: 'Alex Rivera', status: 'not_started',
    completedStepIds: [], completedSteps: 0, percentComplete: 0, autoEnrolled: false, stalled: false,
  }],
};
const oversightAdapter = {
  loadOnboardingOversight: async () => oversight,
  updateMemberOnboarding: fixture.updateOnboarding,
};
let screen: Rendered | undefined;
beforeEach(() => {
  resetKeyboardReveal();
  fixture.cosmeticHistory = [];
  fixture.loadCosmetics.mockResolvedValue(undefined);
  fixture.grantCosmetic.mockResolvedValue(undefined);
  fixture.saveNote.mockResolvedValue(undefined);
  fixture.updateOnboarding.mockResolvedValue(undefined);
  fixture.searchDirectory.mockResolvedValue({ members: [], nextCursor: null, truncated: false });
  fixture.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  setPlatform('ios');
  vi.clearAllMocks();
});

async function dockAction(container: HTMLElement, field: HTMLElement, label: string): Promise<HTMLElement> {
  await focusField(field);
  const block = lastRevealedBlock();
  expect(block.contains(field)).toBe(true);
  expect(block.contains(getExposed(container, label))).toBe(true);
  await liftLeavesCovered();
  const dock = keyboardActionDock(container);
  expect(dock).not.toBeNull();
  const action = getExposed(dock!, label);
  expect(getExposed(container, label)).toBe(action);
  expect(document.activeElement).toBe(field);
  return action;
}

function LearningEntries({ language, errors = [] }: { language: 'en' | 'es'; errors?: string[] }) {
  const [entries, setEntries] = useState(['First topic', 'Second topic']);
  const copy = learningCopy(language);
  return h(LearningListField, {
    label: copy.fields.topics, addLabel: copy.addTopic, values: entries, max: 3, entryLimit: 100,
    onChange: setEntries, copy, errors,
  });
}

describe.each(['ios', 'android'] as const)('form actions while typing on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('adds a learning entry while typing in either field in %s', async (language) => {
    setPlatform(platform);
    const copy = learningCopy(language);
    screen = await render(h(RevealPage, null, h(LearningEntries, { language })));
    const first = getExposed(screen.container, copy.entryLabel(copy.fields.topics, 1));
    const second = getExposed(screen.container, copy.entryLabel(copy.fields.topics, 2));
    await focusField(first);
    expect(lastRevealedBlock().contains(getExposed(screen.container, copy.addTopic))).toBe(true);
    await press(await dockAction(screen.container, second, copy.addTopic));
    expect(getExposed(screen.container, copy.entryLabel(copy.fields.topics, 3))).toBeTruthy();
    expect(keyboardActionDock(screen.container)).toBeNull();
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Shorten this topic.', 'Enter a topic.'],
    ['es', 'Acorta este tema.', 'Escribe un tema.'],
  ])('shows only the focused learning entry error in the dock in %s', async (language, firstError, secondError) => {
    setPlatform(platform);
    const copy = learningCopy(language);
    screen = await render(h(RevealPage, null, h(LearningEntries, { language, errors: [firstError, secondError] })));
    for (const [index, error] of [[1, firstError], [2, secondError]] satisfies [number, string][]) {
      const field = getExposed(screen.container, copy.entryLabel(copy.fields.topics, index));
      await dockAction(screen.container, field, copy.addTopic);
      const notice = keyboardActionDock(screen.container)?.querySelector('[data-testid="keyboard-action-dock-notice"]');
      expect(notice?.textContent).toBe(error);
      expect(screen.container.textContent?.split(error)).toHaveLength(2);
    }
  });

  it.each([
    ['en', 'Find a worker by name', 'Search workers'],
    ['es', 'Buscar a un trabajador por nombre', 'Buscar trabajadores'],
  ] as const)('searches the campaign worker directory from the dock in %s', async (language, label, action) => {
    setPlatform(platform);
    fixture.language = language;
    screen = await render(h(ChapterMembershipsScreen));
    const field = getExposed(screen.container, label);
    await typeText(field, 'Alex');
    await press(await dockAction(screen.container, field, action));
    expect(fixture.searchDirectory).toHaveBeenCalledWith('Alex', null);
  });

  // #16151: the button is above the search, the chapter and the role; pressed, it
  // leads to the search and says what it started.
  it.each<'en' | 'es'>(['en', 'es'])('leads from a campaign without a committee member to the worker search in %s', async (language) => {
    setPlatform(platform);
    fixture.language = language;
    const t = nativeUiText(language);
    fixture.rpc.mockResolvedValue({ data: [{ chapterId: 'chapter', chapterName: 'Tamarack Transit', shows: 'some', forms: null, units: [] }], error: null });
    screen = await render(h(ChapterMembershipsScreen));
    const label = t('Assign a committee member in {chapter}', { chapter: 'Tamarack Transit' });
    await vi.waitFor(() => expect(getExposed(screen!.container, label)).toBeTruthy());
    const line = t('Assigning a committee member in {chapter}. Find the worker first.', { chapter: 'Tamarack Transit' });
    expect(screen.container.textContent).not.toContain(line);
    await press(getExposed(screen.container, label));
    expect(screen.container.textContent).toContain(line);
    expect(document.activeElement).toBe(getExposed(screen.container, language === 'es' ? 'Buscar a un trabajador por nombre' : 'Find a worker by name'));
  });

  it.each(['en', 'es'] as const)('saves a personal learning note from its dock in %s', async (language) => {
    setPlatform(platform);
    fixture.language = language;
    const t = nativeUiText(language);
    screen = await render(h(OfflineAvailabilityScreen));
    const field = getExposed(screen.container, t('Personal learning note'));
    const note = 'x'.repeat(490);
    await typeText(field, note);
    const save = await dockAction(screen.container, field, t('Save note on this phone'));
    expect(getExposed(keyboardActionDock(screen.container)!, t('Clear draft text'))).toBeTruthy();
    await press(save);
    expect(fixture.saveNote).toHaveBeenCalledWith({ accountID: 'member', organizationID: 'chapter' }, { body: note });
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Find a worker by name', 'Search workers', 'Type at least two characters, or search with an empty field for the first page.'],
    ['es', 'Buscar a un trabajador por nombre', 'Buscar trabajadores', 'Escribe al menos dos caracteres, o busca con el campo vacío para ver la primera página.'],
  ])('explains a one-character directory search next to the docked button in %s', async (language, label, action, explanation) => {
    setPlatform(platform);
    fixture.language = language;
    screen = await render(h(ChapterMembershipsScreen));
    const field = getExposed(screen.container, label);
    await typeText(field, 'A');
    const button = await dockAction(screen.container, field, action);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(screen.container.textContent).toContain(explanation);
    const notice = keyboardActionDock(screen.container)?.querySelector('[data-testid="keyboard-action-dock-notice"]');
    expect(notice?.textContent).toBe(explanation);
    expect(screen.container.textContent?.split(explanation)).toHaveLength(2);

    await typeText(field, 'Alex');
    expect(keyboardActionDock(screen.container)?.querySelector('[data-testid="keyboard-action-dock-notice"]')).toBeNull();
    expect(getExposed(keyboardActionDock(screen.container)!, action).getAttribute('aria-disabled')).toBeNull();
  });

  it.each<'en' | 'es'>(['en', 'es'])('shows a learning note save failure in the dock and keeps the note in %s', async (language) => {
    setPlatform(platform);
    fixture.language = language;
    fixture.saveNote.mockRejectedValueOnce(new Error('Disk write failed'));
    const t = nativeUiText(language);
    const failure = t('The note could not be saved. Your text is still here.');
    screen = await render(h(OfflineAvailabilityScreen));
    const field = getExposed(screen.container, t('Personal learning note'));
    const note = 'Review the orientation guide.';
    await typeText(field, note);
    await press(await dockAction(screen.container, field, t('Save note on this phone')));

    expect(screen.container.textContent).toContain(failure);
    const notice = keyboardActionDock(screen.container)?.querySelector('[data-testid="keyboard-action-dock-notice"]');
    expect(notice?.textContent).toBe(failure);
    expect(screen.container.textContent?.split(failure)).toHaveLength(2);
    expect(field).toHaveProperty('value', note);
    expect(getExposed(keyboardActionDock(screen.container)!, t('Save note on this phone')).getAttribute('aria-disabled')).toBeNull();
  });

  it.each(['en', 'es'] as const)('submits a worker onboarding skip reason from its dock in %s', async (language) => {
    setPlatform(platform);
    fixture.language = language;
    const t = nativeUiText(language);
    const actor = {};
    screen = await render(h(RevealPage, null, h(NativeOnboardingOversight, {
      adapter: oversightAdapter, actor, busy: false, reloadKey: 'plan', fallback: null,
      commit: async (operation) => { await operation(); return true; },
    })));
    await press(getExposed(screen.container, t('Skip "{title}" for {name}', { title: 'Orientation', name: 'Alex Rivera' })));
    const field = getExposed(screen.container, t('Why skip "{title}" for {name}?', { title: 'Orientation', name: 'Alex Rivera' }));
    await typeText(field, 'Orientation completed with staff.');
    const skip = await dockAction(screen.container, field, t('Skip with this reason'));
    expect(getExposed(keyboardActionDock(screen.container)!, t('Cancel'))).toBeTruthy();
    await press(skip);
    expect(fixture.updateOnboarding).toHaveBeenCalledWith(actor, {
      planId: 'plan', action: 'skip', stepId: 'welcome', reason: 'Orientation completed with staff.',
    });
  });
});
