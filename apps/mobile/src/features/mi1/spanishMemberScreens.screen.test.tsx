import { stubSessionWriter } from '../../testing/stubSessionWriter';
import { clearHeldDrafts, syncedApp } from '../../testing/retainedDraftHarness';
// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Button as SharedButton } from '../../components/ui';
import type { requestMobileCollectiveActionExport } from '../../services/supabase';
import { Alert, exposedElements, exposedNames, getExposed, press, render, setPlatform, Share, type, type Rendered } from '../../testing/reactNativeStandIn';

import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../../testing/keyboardRevealStandIn';

// BUG-UG-SPANISH-SCREENS-LEFT-IN-ENGLISH-20261122 (#9502): a member
// who chose Spanish saw the Digital Picket Line and Pay tools titles in
// Spanish and everything under them in English: the Withdraw confirmation and
// its buttons, the intro and the states, every Pay tools field, result and
// message. Each screen is rendered here in Spanish and read whole.
const api = vi.hoisted(() => ({ load: vi.fn(), toggle: vi.fn(), exportActions: vi.fn<typeof requestMobileCollectiveActionExport>(), check: vi.fn(async () => 'current') }));
const app = vi.hoisted(() => ({ language: 'es' as 'es' | 'en', roles: [] as string[] }));
const spoken = vi.hoisted(() => [] as string[]);
const sharedRefresh = vi.hoisted(() => ({ run: undefined as (() => void) | undefined }));
vi.mock('react-native', async () => (await import('../../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../../components/ui', async (importOriginal) => {
  const { Button } = await importOriginal<{ Button: typeof SharedButton }>();
  const ui = (await import('../../testing/keyboardRevealStandIn')).uiWithRevealScreen;
  return { ...ui, Button, OptionPicker: () => null, Screen: (props: PropsWithChildren<{ onRefresh?: () => void }>) => { sharedRefresh.run = props.onRefresh; return h(ui.Screen, props); } };
});
// Keep the real Button's explanation and announcement behavior. The host
// mirrors React Native's distinction between an accessibility state and
// the explicit disabled prop that stops a press.
vi.mock('../../components/PressableScale', () => ({
  usePressSpring: () => ({}),
  PressableScale: ({ children, disabled, onPress, accessibilityLabel, accessibilityHint, accessibilityState }: PropsWithChildren<{
    disabled?: boolean;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    accessibilityState?: { disabled?: boolean; selected?: boolean; checked?: boolean };
  }>) => h('button', {
    disabled, onClick: onPress, 'aria-label': accessibilityLabel,
    'aria-description': accessibilityHint, 'aria-disabled': accessibilityState?.disabled,
    'aria-selected': accessibilityState?.selected, 'aria-checked': accessibilityState?.checked,
  }, children),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', initialWindowMetrics: null, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('../../components/ScreenKeyboardReveal', async () => ({ ScreenKeyboardReveal: 'div', ...(await import('../../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn }));
vi.mock('../../components/PinnedHeader', () => ({ usePinnedHeaderChrome: () => null, useScreenNameAlreadySpoken: () => false }));
vi.mock('../../components/optionPicker', () => ({ OptionPicker: () => null }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../../lib/announce', () => ({
  useAccessibilityAnnouncementQueue: () => (text: string) => { spoken.push(text); return undefined; },
  queueAccessibilityAnnouncement: (text: string, _attempt: string, said: () => void) => { spoken.push(text); said(); return () => undefined; },
}));
vi.mock('../../services/haptics', () => ({ haptics: new Proxy({}, { get: () => async () => undefined }) }));
vi.mock('./ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
// #9495: these screens read the organization's currency; this organization bills in US dollars.
vi.mock('../../services/memberSwitches', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  useMemberOrganizationCurrency: () => 'USD',
}));
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'native-publish-attempt' }));
const publisher = vi.hoisted(() => ({ person: 'member-1', organization: 'org-1' }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => syncedApp({
  session: { user: { id: publisher.person } },
  mode: 'authenticated', memberLanguage: app.language, dashboard: { member: { id: 'member-1', chapterID: 'chapter-1', language: app.language } },
  previewHat: null, authorizedRoles: [], chapterMemberships: [{ chapterID: 'chapter-1', organizationID: publisher.organization, selected: true }],
  organizationID: publisher.organization, organizationRoles: app.roles,
}) }));
vi.mock('../../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => ({ ...stubSessionWriter(() => null, session?.user?.id ?? 'member-1'), check: api.check }),
  getSupabaseClient: () => null,
  loadMobileCollectiveActions: api.load, toggleMobileCollectiveActionParticipation: api.toggle,
  loadMobileOrganizationIntelligenceSnapshot: vi.fn(), requestMobileCollectiveActionExport: api.exportActions, saveMobileCollectiveAction: vi.fn(),
  saveMobileOrganizationChartNode: vi.fn(), saveMobileOrganizationRelationship: vi.fn(), saveMobileOrganizationTimelineEvent: vi.fn(),
  saveMobileOrganizationTopicProgress: vi.fn(),
}));

import { CollectiveActionsScreen } from './OrganizationIntelligenceScreens';
import { PayToolsScreen, payPairStacked } from './PayToolsScreen';
import { KeptDraftsContext, useKeptDrafts } from '../../lib/keptDrafts';
import { useApp } from '../../state/AppProvider';
import { pairedFieldsMaxFontScale } from '../../theme/tokens';
import { buildNativePayActor, createMemoryPayCatalog, toPayActor } from '../../lib/mi1PayShared';
import { MEMBER_FEATURE_GROUPS } from '../../lib/hatFunctions';
import { nativeCatalogLabel, nativeUiText, type NativeUiKey } from '../../lib/nativeUiCopy';

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount(); screen = null; setPlatform('ios'); resetKeyboardReveal(); app.language = 'es'; app.roles = []; spoken.length = 0;
  clearHeldDrafts(); publisher.person = 'member-1'; publisher.organization = 'org-1';
  api.load.mockReset(); api.toggle.mockReset(); api.exportActions.mockReset(); api.check.mockReset().mockResolvedValue('current'); vi.restoreAllMocks();
});

// The stand-in's Alert takes no arguments; the screen passes a title, a body and buttons.
type AlertButton = { text: string; style: string; onPress?: () => void };
const alertHost: { alert: (title: string, body?: string, buttons?: AlertButton[]) => void } = Alert;

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

// Every English sentence the record names, and the rest of each screen's copy.
const PICKET_ENGLISH = [
  'Withdraw from this action?', 'You will no longer be counted as joined', 'Stay joined', 'Join petitions, rallies, pickets',
  'can export the list of who joined', 'Loading collective actions', 'Collective actions unavailable', 'No active actions',
  'Published actions will appear here', 'Participation withheld', 'joined ·', 'Goal reached', 'of goal', 'You joined as',
  'Join action', 'Refresh', 'The change was saved', 'The action could not be completed', "Only workers of this action's campaign",
];

describe('Collective actions in English and Spanish', () => {
  const actions = [
    { id: 'a-1', kind: 'petition', status: 'published', title: 'Plantilla segura', summary: 'Firme antes del viernes.', targetCount: 100, participantCount: 12, strengthPercent: 12, viewerParticipation: 'signature' },
    { id: 'a-2', kind: 'rally', status: 'published', title: 'Mitin', summary: 'En la plaza.', targetCount: 10, participantCount: 10, strengthPercent: 100, viewerParticipation: null },
    { id: 'a-3', kind: 'rally', status: 'published', title: 'Otra campaña', summary: 'Sin acceso.', targetCount: 5, participantCount: null, strengthPercent: null, viewerParticipation: null, viewerCanJoin: false },
  ];

  it.each<['en' | 'es', string]>([
    ['en', 'Collective actions'],
    ['es', 'Acciones colectivas'],
  ])('uses the menu name for its heading in %s', async (language, title) => {
    app.language = language;
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions });
    screen = await render(h(CollectiveActionsScreen));
    await settle();
    const entry = MEMBER_FEATURE_GROUPS.flatMap(({ items }) => items).find(({ href }) => href === '/feature/actions');
    expect(nativeCatalogLabel(language, entry?.label ?? '')).toBe(title);
    expect(getExposed(screen.container, title).getAttribute('role')).toBe('heading');
  });

  // #15148: a return to the foreground re-checks the session, and FeatureScreen's
  // gate unmounts the screen until it is back. The feature route keeps the open
  // action editor's unsent draft (apps/mobile/src/lib/keptDrafts.ts); this host plays it.
  it('brings the unsent action draft back after a return to the foreground, and not in another scope (#15148)', async () => {
    app.language = 'en'; app.roles = ['admin'];
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [] });
    function Route({ shown, scope }: { shown: boolean; scope: string }) {
      const { mode } = useApp();
      const kept = useKeptDrafts('member-1', shown ? mode : 'booting', shown ? scope : null);
      return h(KeptDraftsContext.Provider, { value: kept }, shown ? h(CollectiveActionsScreen) : null);
    }
    const titleValue = () => getExposed(screen!.container, 'Title');
    screen = await render(h(Route, { shown: true, scope: 'scope-1' })); await settle();
    await press(getExposed(screen.container, 'Create action'));
    await type(titleValue(), 'Safer shifts');
    await screen.rerender(h(Route, { shown: false, scope: 'scope-1' })); await settle();
    await screen.rerender(h(Route, { shown: true, scope: 'scope-1' })); await settle();
    expect(titleValue()).toHaveProperty('value', 'Safer shifts');
    await screen.rerender(h(Route, { shown: false, scope: 'scope-2' })); await settle();
    await screen.rerender(h(Route, { shown: true, scope: 'scope-2' })); await settle();
    expect(() => getExposed(screen!.container, 'Title')).toThrow(/Nothing exposed/);
  });

  it('shows the intro, every action line and the Withdraw confirmation in Spanish', async () => {
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions });
    const alert = vi.spyOn(alertHost, 'alert').mockImplementation(() => undefined);
    screen = await render(h(CollectiveActionsScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    for (const english of PICKET_ENGLISH) expect(text).not.toContain(english);
    for (const spanish of [
      'Acciones colectivas', 'Súmate a peticiones, manifestaciones, piquetes, reuniones y acciones voluntarias de tu organización.',
      'pueden exportar la lista de quienes se unieron', '12 participan · meta 100', '12% de la meta', 'Participas como firmante.',
      'Meta alcanzada', 'Participación reservada · meta 5', 'Avance reservado', 'Solo los trabajadores de la campaña de esta acción pueden unirse.',
    ]) expect(text).toContain(spanish);
    expect(getExposed(screen.container, 'Unirse a la acción')).toBeTruthy();
    await press(getExposed(screen.container, 'Retirar'));
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, body, buttons = []] = alert.mock.calls[0] ?? [''];
    expect(title).toBe('¿Retirarse de esta acción?');
    expect(body).toBe('Ya no se te contará como participante. Puedes unirte de nuevo mientras la acción esté publicada.');
    expect(buttons.map((button) => [button.text, button.style])).toEqual([['Seguir participando', 'cancel'], ['Retirar', 'destructive']]);
  });

  it.each<{ language: 'en' | 'es'; label: string; title: string }>([
    { language: 'en', label: 'Share all participants', title: 'Plantilla segura participant list' },
    { language: 'es', label: 'Compartir todos los participantes', title: 'Lista de participantes: Plantilla segura' },
  ])('localizes the complete participant export and share title in $language', async ({ language, label, title }) => {
    app.language = language; app.roles = ['admin'];
    api.load.mockResolvedValue({ organizationId: 'org-1', actions: [actions[0]] });
    api.exportActions.mockImplementation(async (_writer, _hat, _id, kind) => ({ rows: [{ participationKind: kind, memberName: 'Person' }] }));
    const share = vi.spyOn(Share, 'share');
    screen = await render(h(CollectiveActionsScreen)); await settle();
    await press(getExposed(screen.container, label)); await settle();
    expect(api.exportActions.mock.calls.map(args => args.slice(1))).toEqual([
      ['admin', 'a-1', 'signature'], ['admin', 'a-1', 'attendee'], ['admin', 'a-1', 'volunteer'],
    ]);
    expect(share.mock.calls).toEqual([[{ title, message: 'Action,Participation,Worker,Email,Campaign,Joined at\n,signature,Person,,,\n,attendee,Person,,,\n,volunteer,Person,,,\n' }]]);
  });

  it('says a failed join in Spanish, aloud and on screen', async () => {
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [actions[1]] });
    api.toggle.mockRejectedValue(new Error('refused'));
    screen = await render(h(CollectiveActionsScreen));
    await settle();
    await press(getExposed(screen.container, 'Unirse a la acción'));
    await settle();
    expect(screen.container.textContent).toContain('No se pudo completar la acción.');
    expect(spoken).toContain('No se pudo completar la acción.');
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'Join action', 'The change was saved, but the view could not refresh. Pull down to try again.'],
    ['es', 'Unirse a la acción', 'El cambio se guardó, pero no se pudo actualizar la vista. Desliza hacia abajo para intentarlo de nuevo.'],
  ])('names the working refresh action after a saved change in %s', async (language, join, notice) => {
    app.language = language;
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [actions[1]] });
    api.toggle.mockResolvedValue(undefined);
    api.check.mockResolvedValueOnce('unavailable');
    screen = await render(h(CollectiveActionsScreen));
    await settle();
    await press(getExposed(screen.container, join));
    await settle();
    expect(screen.container.textContent).toContain(notice);
    expect(spoken).toContain(notice);
    expect(sharedRefresh.run).toBeTypeOf('function');
    await act(async () => sharedRefresh.run?.());
    await settle();
    expect(api.load).toHaveBeenCalledTimes(2);
  });

  it('shows the empty and unavailable states in Spanish', async () => {
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [] });
    screen = await render(h(CollectiveActionsScreen));
    await settle();
    expect(screen.container.textContent).toContain('No hay acciones activas');
    expect(screen.container.textContent).toContain('Las acciones publicadas aparecerán aquí.');
    await screen.unmount();
    api.load.mockRejectedValue(new Error('offline'));
    screen = await render(h(CollectiveActionsScreen));
    await settle();
    expect(screen.container.textContent).toContain('Acciones colectivas no disponibles');
    expect(screen.container.textContent).toContain('No se muestran datos anteriores de acciones.');
  });

  it.each<['en' | 'es', string, string]>([
    ['en', 'You joined as an attendee.', 'You joined as a volunteer.'],
    ['es', 'Participas como asistente.', 'Participas como voluntario/a.'],
  ])('labels known participation types and omits unfamiliar values in %s', async (language, attendee, volunteer) => {
    app.language = language;
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [
      { ...actions[0]!, viewerParticipation: 'attendee' },
      { ...actions[1]!, viewerParticipation: 'volunteer' },
      { ...actions[2]!, viewerParticipation: 'future_participation_type' },
    ] });
    screen = await render(h(CollectiveActionsScreen));
    await settle();
    const text = screen.container.textContent;
    expect.soft(text).toContain(attendee);
    expect.soft(text).toContain(volunteer);
    expect.soft(text).not.toContain('future_participation_type');
  });

  it('keeps English participation details and the Withdraw confirmation', async () => {
    app.language = 'en';
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions });
    const alert = vi.spyOn(alertHost, 'alert').mockImplementation(() => undefined);
    screen = await render(h(CollectiveActionsScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    for (const english of ['12 joined · 100 goal', '12% of goal', 'You joined as a signer.', 'Goal reached', 'Participation withheld · 5 goal']) expect(text).toContain(english);
    // #13103 (ios-member-330): the count and its progress are one block, so the
    // card's gap separates that block from the summary and the button, not the
    // two lines from each other.
    const progress = Array.from(screen.container.querySelectorAll('[data-testid="collective-action-progress"]'));
    expect(progress.length).toBe(actions.length);
    expect(progress.map((block) => block.textContent)).toContain('12 joined · 100 goal12% of goal');
    // Record 12818 (ios-member-149): a block whose progress is known adds its 0-100 track as a third child.
    expect(progress.every((block) => block.children.length === (block.textContent?.includes('withheld') ? 2 : 3))).toBe(true);
    await press(getExposed(screen.container, 'Withdraw'));
    expect(alert.mock.calls[0]?.[0]).toBe('Withdraw from this action?');
  });
});

// #12813: Pay tools opens on its entries; these checks open
// every entry first, so each form is on screen as before.
const PAY_TOOL_TITLES: NativeUiKey[] = ['Pay-scale tables', 'Compare pay scales', 'Estimate wages and back pay', 'Publish pay-scale records'];
async function openPayTools(): Promise<void> {
  const t = nativeUiText(app.language);
  for (const title of PAY_TOOL_TITLES) {
    const row = exposedElements(screen!.container).find((element) => element.getAttribute('aria-label') === t(title) && element.getAttribute('aria-expanded') === 'false');
    if (row) await press(row);
  }
}

const PAY_ENGLISH = [
  'Estimates use', 'Pay-scale tables', 'Pay-scale comparison', 'From grade', 'Published grade', 'Comparison annual hours',
  'Enter the contract rule', 'Compare rates', 'Wage and back-pay calculator', 'Hourly rate', 'Regular hours', 'Overtime hours',
  'Optional', 'Night hours', 'Weekend hours', 'Standby hours', 'Amount already paid', 'Raise percent', 'Unpaid pay periods',
  'Estimate', 'Enter hours and either', 'Gross owed', 'Wage underpayment', 'Back pay', 'Hourly difference', 'Annual difference',
  'Per-paycheck difference', 'effective', 'Step ', 'loads no pay rates', 'Catalog publishing is restricted',
  'Check the hours', 'Check entries', 'Done', 'Ready', 'Nothing published', 'payroll',
];

function payActor(roles: string[] = [], mfaSatisfied = true) {
  return buildNativePayActor({ userId: 'member-1', organizationId: 'org-1', roles, authenticated: true, mfaSatisfied });
}

function publishedCatalog() {
  const catalog = createMemoryPayCatalog();
  const admin = toPayActor(payActor(['admin']));
  catalog.upsertGrade(admin, { organizationId: 'org-1', grade: 'A', title: 'Grado A' });
  catalog.upsertStep(admin, { organizationId: 'org-1', grade: 'A', stepNumber: 1, effectiveOn: '2026-01-01', hourlyRateCents: 2500 });
  catalog.upsertStep(admin, { organizationId: 'org-1', grade: 'A', stepNumber: 2, effectiveOn: '2026-01-01', hourlyRateCents: 3000 });
  return catalog;
}

const payKeyboardPlatforms: ('ios' | 'android')[] = ['ios', 'android'];
const payKeyboardLanguages: ('en' | 'es')[] = ['en', 'es'];
const payForms: { action: NativeUiKey; fields: [NativeUiKey, NativeUiKey]; notice: NativeUiKey; required?: boolean; requiredFields?: NativeUiKey[] }[] = [
  { action: 'Compare rates', fields: ['From date', 'Comparison paychecks per year'], notice: 'Enter a calculation date when using a published grade and step.' },
  { action: 'Publish grade', fields: ['Catalog grade', 'Grade title'], notice: 'Enter a catalog grade of 1 to 32 characters on one line.', required: true },
  { action: 'Publish rate', fields: ['Rate grade', 'Published hourly rate'], notice: 'Enter a published rate grade of 1 to 32 characters on one line.', required: true },
];
describe.each(payKeyboardPlatforms)('pay form actions above the %s keyboard', (platform) => {
  describe.each(payKeyboardLanguages)('in %s', (language) => {
    it.each(payForms)('lifts and docks $action from either field', async ({ action, fields, notice, required, requiredFields }) => {
      setPlatform(platform);
      app.language = language;
      const t = nativeUiText(language);
      screen = await render(h(PayToolsScreen, {
        actor: payActor(['admin']),
        api: { loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }), upsertGrade: async () => ({ ok: true }), upsertStep: async () => ({ ok: true }) },
      }));
      await openPayTools();
      await settle();
      const container = screen.container;
      if (action === 'Estimate') {
        // #12809: the raise and back-pay inputs are folded until asked for.
        await press(getExposed(container, t('Add back pay or a raise')));
        await type(getExposed(container, t('{label} (optional)', { label: t('Raise percent') })), '5');
      }
      for (const label of fields) {
        const field = getExposed(container, required || requiredFields?.includes(label) ? t('{label} (required)', { label: t(label) }) : t(label));
        await focusField(field);
        const block = lastRevealedBlock();
        expect(block.contains(field)).toBe(true);
        expect(block.contains(getExposed(container, t(action)))).toBe(true);
        await liftLeavesCovered();
        const dock = keyboardActionDock(container)!;
        expect(getExposed(container, t(action))).toBe(getExposed(dock, t(action)));
        const priorOutcomes = spoken.length;
        await press(getExposed(dock, t(action)));
        expect(document.activeElement).toBe(field);
        expect(spoken).toHaveLength(priorOutcomes + 1);
        expect(spoken.at(-1)).toBe(t(notice));
        expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')?.textContent).toBe(t(notice));
        expect(container.textContent?.split(t(notice))).toHaveLength(2);
        await act(async () => field.blur());
      }
    });

    it.each<{
      action: NativeUiKey; fields: [NativeUiKey, string][];
    }>([
      { action: 'Publish grade', fields: [['Catalog grade', 'B'], ['Grade title', 'Grade B']] },
      { action: 'Publish rate', fields: [['Rate grade', 'A'], ['Catalog step', '1'], ['Rate effective date', '2026-02-28'], ['Published hourly rate', '31.50']] },
    ])('keeps the server refusal for $action in its dock', async ({ action, fields }) => {
      setPlatform(platform);
      app.language = language;
      const t = nativeUiText(language);
      const reject = vi.fn(async () => ({ ok: false, reason: 'invalid_input' }));
      screen = await render(h(PayToolsScreen, {
        actor: payActor(['admin']),
        api: { loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }), upsertGrade: reject, upsertStep: reject },
      }));
      await openPayTools();
      const container = screen.container;
      let field: HTMLElement | undefined;
      for (const [label, value] of fields) {
        field = getExposed(container, t('{label} (required)', { label: t(label) }));
        await type(field, value);
      }
      await focusField(field!);
      await liftLeavesCovered();
      const dock = keyboardActionDock(container)!;
      const priorOutcomes = spoken.length;
      await press(getExposed(dock, t(action)));
      const message = t('Check the catalog fields and try again.');
      expect(reject).toHaveBeenCalledTimes(1);
      expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')?.textContent).toBe(message);
      expect(container.textContent?.split(message)).toHaveLength(2);
      expect(spoken.slice(priorOutcomes)).toEqual([message]);
    });
  });
});

it.each<['en' | 'es', string, string, string, string, string]>([
  ['en', 'Open Pay-scale tables', 'Ready', 'From grade', 'Hourly rate', 'A · Step 24 ·'],
  ['es', 'Abrir Tablas salariales', 'Disponible', 'Grado inicial', 'Tarifa por hora', 'A · Escalón 24 ·'],
])('shows a long published scale straight away, with no pill or button, in %s', async (language, open, ready, comparisonField, wageField, lastRate) => {
  app.language = language;
  const catalog = publishedCatalog();
  const admin = toPayActor(payActor(['admin']));
  for (let step = 3; step <= 24; step++) {
    catalog.upsertStep(admin, { organizationId: 'org-1', grade: 'A', stepNumber: step, effectiveOn: '2026-01-01', hourlyRateCents: 2500 + step });
  }
  screen = await render(h(PayToolsScreen, {
    actor: payActor(['coordinator']),
    api: { loadCatalog: async () => ({ ok: true, catalog }) },
  }));
  await openPayTools();
  await settle();

  const { container } = screen;
  // The rates straight away, no status pill, no button repeating the
  // card's title, and the disclaimer once.
  expect(container.textContent).toContain(lastRate);
  expect(exposedNames(container)).not.toContain(open);
  expect(exposedNames(container)).not.toContain(ready);
  const disclaimer = nativeUiText(language)('Union Ground loads no pay rates of its own. Each organization adds its own contract rates.');
  expect(container.textContent?.split(disclaimer)).toHaveLength(2);
  expect(getExposed(container, comparisonField)).toBeTruthy();
  const wage = getExposed(container, wageField);
  await type(wage, '25');
  expect(getExposed(container, wageField)).toHaveProperty('value', '25');
});

it('shows readable published and comparison dates in English', async () => {
  app.language = 'en';
  const catalog = publishedCatalog();
  catalog.upsertStep(toPayActor(payActor(['admin'])), {
    organizationId: 'org-1', grade: 'A', stepNumber: 2, effectiveOn: '2027-07-01', hourlyRateCents: 3200,
  });
  screen = await render(h(PayToolsScreen, { actor: payActor(), api: { loadCatalog: async () => ({ ok: true, catalog }) } }));
  await openPayTools();
  await settle();
  const container = screen.container;
  expect(container.textContent).toContain('A · Step 1 · $25.00 · effective Jan 1, 2026');
  for (const choice of ['From grade: A', 'From step: 1', 'To grade: A', 'To step: 2']) await press(getExposed(container, choice));
  for (const [label, value] of [
    ['From date', '2026-06-01'], ['To date', '2027-07-01'],
    ['Comparison annual hours', '2080'], ['Comparison paychecks per year', '26'],
  ]) await type(getExposed(container, label!), value!);
  await press(getExposed(container, 'Compare rates'));
  expect(container.textContent).toContain('From A · Step 1 · $25.00 · effective Jan 1, 2026 · annual');
  expect(container.textContent).toContain('To A · Step 2 · $32.00 · effective Jul 1, 2027 · annual');
});

// #12816 (ios-advisor-348, ios-coordinator-398, ios-steward-374): grade and
// step come from the published scale; typing stays only when nothing is published.
it.each<['en' | 'es']>([['en'], ['es']])('picks grade and step from the published scale in %s', async (language) => {
  app.language = language;
  const t = nativeUiText(language);
  const catalog = publishedCatalog();
  const admin = toPayActor(payActor(['admin']));
  catalog.upsertGrade(admin, { organizationId: 'org-1', grade: 'B', title: 'Grade B' });
  catalog.upsertStep(admin, { organizationId: 'org-1', grade: 'B', stepNumber: 3, effectiveOn: '2026-01-01', hourlyRateCents: 4000 });
  screen = await render(h(PayToolsScreen, { actor: payActor(), api: { loadCatalog: async () => ({ ok: true, catalog }) } }));
  await openPayTools();
  await settle();
  const { container } = screen;
  const chosen = (name: string) => {
    const choice = getExposed(container, name);
    return choice.getAttribute('aria-checked') === 'true' || choice.getAttribute('aria-selected') === 'true';
  };
  const grade = (name: string) => `${t('Grade')}: ${name}`;
  const step = (name: string) => `${t('Step')}: ${name}`;
  // Choices, not typed fields, with None chosen until a grade is picked.
  expect(getExposed(container, t('Grade')).tagName).not.toBe('INPUT');
  expect(getExposed(container, t('Step')).tagName).not.toBe('INPUT');
  expect(chosen(grade(t('None')))).toBe(true);
  for (const offered of [grade('A'), grade('B'), step('1'), step('2'), step('3')]) expect(chosen(offered)).toBe(false);
  // A grade narrows the steps to the ones it publishes.
  await press(getExposed(container, grade('A')));
  expect(chosen(grade('A'))).toBe(true);
  expect(exposedNames(container)).not.toContain(step('3'));
  await press(getExposed(container, step('2')));
  expect(chosen(step('2'))).toBe(true);
  // Grade B has no step 2, so changing to it clears the step.
  await press(getExposed(container, grade('B')));
  expect(exposedNames(container)).not.toContain(step('2'));
  expect(chosen(step(t('None')))).toBe(true);
  await press(getExposed(container, step('3')));
  await type(getExposed(container, t('Regular hours')), '10');
  await type(getExposed(container, t('Calculation date')), '2026-06-01');
  await press(getExposed(container, t('Estimate')));
  expect(container.textContent).toContain(t('Hourly rate {amount}', { amount: '$40.00' }));
  await screen.unmount();

  // Nothing published: the typed fields stay.
  screen = await render(h(PayToolsScreen, { actor: payActor(), api: { loadCatalog: async () => ({ ok: true, catalog: createMemoryPayCatalog() }) } }));
  await openPayTools();
  await settle();
  const typedFields: NativeUiKey[] = ['Grade', 'Step', 'From grade', 'To step'];
  for (const field of typedFields) expect(getExposed(screen.container, t(field)).tagName).toBe('INPUT');
  expect(exposedNames(screen.container)).not.toContain(grade(t('None')));
});

describe('Pay tools in Spanish', () => {

  it('labels every field and states every result in Spanish', async () => {
    screen = await render(h(PayToolsScreen, { actor: payActor(), api: { loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }) } }));
    await openPayTools();
    await settle();
    const container = screen.container;
    expect(container.textContent).toContain('Ingresa las horas y una tarifa directa, o selecciona un grado y un escalón de la tabla publicada e ingresa la fecha de cálculo.');
    expect(container.textContent).toContain('A · Escalón 1 · $25.00 · vigente desde 1 ene 2026');
    // A run with nothing entered is refused, in Spanish, aloud and on screen.
    await press(getExposed(container, 'Calcular'));
    expect(container.textContent).toContain('Revisa los datos');
    expect(spoken.at(-1)).toMatch(/^(Revisa|Ingresa)/);
    await type(getExposed(container, 'Tarifa por hora'), '30');
    await type(getExposed(container, 'Horas regulares'), '10');
    // #12809: optional inputs open from their fold, and each says it is optional.
    await press(getExposed(container, 'Agregar horas extra, nocturnas, de fin de semana o de guardia'));
    await type(getExposed(container, 'Horas extra (opcional)'), '2');
    await type(getExposed(container, 'Multiplicador de horas extra'), '1.5');
    await press(getExposed(container, 'Agregar pago atrasado o un aumento'));
    await type(getExposed(container, 'Monto ya pagado (opcional)'), '100');
    await type(getExposed(container, 'Porcentaje de aumento (opcional)'), '5');
    await type(getExposed(container, 'Horas anuales (obligatorio)'), '2080');
    await type(getExposed(container, 'Cheques de pago por año (obligatorio)'), '26');
    await type(getExposed(container, 'Períodos de pago adeudados (opcional)'), '2');
    await press(getExposed(container, 'Calcular'));
    let text = container.textContent ?? '';
    for (const spanish of ['Tarifa por hora $30.00', 'Tiempo regular · 10 h', 'Horas extra · 2 h', 'Total bruto adeudado: $390.00', 'Monto ya pagado $100.00', 'Pago insuficiente $290.00', 'Aumento 5%', 'Pago anual actual', 'Nuevo pago anual', 'Diferencia anual del aumento', 'Diferencia por cheque de pago', 'Pago retroactivo del aumento $240.00', 'Retroactivo $530.00', 'Listo']) expect(text).toContain(spanish);
    // 10 h × $30 + 2 h × $45 = $390 gross; $390 − $100 paid = $290; $290 + 2 periods × $120 raise = $530.
    expect(spoken.at(-1)).toBe('Estimado de pago. Total bruto adeudado: $390.00. Pago insuficiente $290.00. Retroactivo $530.00.');
    for (const choice of ['Grado inicial: A', 'Escalón inicial: 1', 'Grado final: A', 'Escalón final: 2']) await press(getExposed(container, choice));
    await type(getExposed(container, 'Fecha inicial'), '2026-06-01');
    await type(getExposed(container, 'Fecha final'), '2026-06-01');
    await type(getExposed(container, 'Horas anuales de la comparación'), '2080');
    await type(getExposed(container, 'Cheques de pago por año de la comparación'), '26');
    await press(getExposed(container, 'Comparar tarifas'));
    text = container.textContent ?? '';
    for (const spanish of ['Desde A · Escalón 1 · $25.00 · vigente desde 1 ene 2026 · anual', 'Hasta A · Escalón 2 · $30.00 · vigente desde 1 ene 2026 · anual', 'Diferencia por hora $5.00', 'Diferencia anual']) expect(text).toContain(spanish);
    // A member who cannot publish pay scales gets no publishing card at all (#12864).
    expect(text).not.toContain('La publicación del catálogo está restringida');
    // $30 − $25 = $5 an hour; × 2080 h = $10,400 a year; ÷ 26 paychecks = $400.
    expect(spoken.at(-1)).toBe('Comparación de escala salarial. Diferencia por hora $5.00. Diferencia anual $10400.00. Diferencia por cheque de pago $400.00.');
    for (const english of PAY_ENGLISH) expect(text, english).not.toContain(english);
    for (const field of ['Horas nocturnas (opcional)', 'Horas de fin de semana (opcional)', 'Horas de guardia (opcional)', 'Grado', 'Escalón']) expect(getExposed(container, field)).toBeTruthy();
  });

  it('says an unreachable catalog and an empty scale in Spanish', async () => {
    screen = await render(h(PayToolsScreen, { actor: payActor(), api: { loadCatalog: async () => ({ ok: false }) } }));
    await openPayTools();
    await settle();
    expect(screen.container.textContent).toContain('No se pudo acceder al catálogo salarial. Inténtalo de nuevo.');
    // The sentence says it; no pill repeats it.
    expect(screen.container.textContent).not.toContain('Catálogo no disponible');
    await press(getExposed(screen.container, 'Comparar tarifas'));
    expect(getExposed(screen.container, 'Reintentar el catálogo')).toBeTruthy();
    expect(spoken.at(-1)).toBe('No se pudo acceder al catálogo salarial. Inténtalo de nuevo.');
    await screen.unmount();
    screen = await render(h(PayToolsScreen, { actor: payActor(), api: { loadCatalog: async () => ({ ok: true, catalog: createMemoryPayCatalog() }) } }));
    await openPayTools();
    await settle();
    expect(screen.container.textContent).toContain('Esta organización aún no ha agregado sus tarifas salariales del contrato.');
    expect(screen.container.textContent).not.toContain('Nada publicado');
  });

  it.each([
    {
      language: 'en', publish: 'Publish rate', grade: 'Rate grade (required)', step: 'Catalog step (required)',
      date: 'Rate effective date (required)', rate: 'Published hourly rate (required)',
      gradeError: 'Enter a published rate grade of 1 to 32 characters on one line.',
      stepError: 'Step must be a whole number from 1 to 99.',
      dateError: 'Enter a valid effective date as YYYY-MM-DD.',
      rateError: 'Enter an hourly rate from $0.01 to $100,000.',
    },
    {
      language: 'es', publish: 'Publicar tarifa', grade: 'Grado de la tarifa (obligatorio)', step: 'Escalón del catálogo (obligatorio)',
      date: 'Fecha de vigencia de la tarifa (obligatorio)', rate: 'Tarifa por hora publicada (obligatorio)',
      gradeError: 'Escribe un grado publicado de 1 a 32 caracteres en una sola línea.',
      stepError: 'El escalón debe ser un número entero del 1 al 99.',
      dateError: 'Escribe una fecha de vigencia válida como AAAA-MM-DD.',
      rateError: 'Escribe una tarifa por hora de $0.01 a $100,000.',
    },
  ])('explains each blocked rate field in $language before dispatching a write', async (entry) => {
    app.language = entry.language === 'es' ? 'es' : 'en';
    const upsertStep = vi.fn(async () => ({ ok: true }));
    const publisher = {
      loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }),
      upsertGrade: vi.fn(async () => ({ ok: true })),
      upsertStep,
    };
    screen = await render(h(PayToolsScreen, { actor: payActor(['vp']), api: publisher }));
    await openPayTools();
    await settle();
    const container = screen.container;
    async function expectReason(reason: string) {
      await press(getExposed(container, entry.publish));
      expect(container.textContent).toContain(reason);
      expect(getExposed(container, entry.publish).getAttribute('aria-description')).toBe(reason);
      expect(spoken.at(-1)).toBe(reason);
      expect(upsertStep).not.toHaveBeenCalled();
    }

    await expectReason(entry.gradeError);
    await type(getExposed(container, entry.grade), 'A');
    expect(container.textContent).not.toContain(entry.gradeError);
    await type(getExposed(container, entry.step), '100');
    await expectReason(entry.stepError);
    await type(getExposed(container, entry.step), '1');
    await type(getExposed(container, entry.date), '2026-02-30');
    await expectReason(entry.dateError);
    await type(getExposed(container, entry.date), entry.language === 'en' ? ' 2026-02-28 ' : '2026-02-28');
    await type(getExposed(container, entry.rate), '0');
    await expectReason(entry.rateError);
    await type(getExposed(container, entry.rate), '31.50');
    await press(getExposed(container, entry.publish));
    await settle();
    expect(upsertStep).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      organizationId: 'org-1', grade: 'A', stepNumber: 1, effectiveOn: '2026-02-28', hourlyRate: 31.5,
      currency: 'USD',
    });
    expect(container.textContent).not.toContain(entry.rateError);
  });

  it('explains blocked grade fields before publishing a valid grade', async () => {
    app.language = 'en';
    const upsertGrade = vi.fn(async () => ({ ok: true }));
    screen = await render(h(PayToolsScreen, {
      actor: payActor(['vp']),
      api: {
        loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }),
        upsertGrade,
        upsertStep: vi.fn(async () => ({ ok: true })),
      },
    }));
    await openPayTools();
    await settle();
    const container = screen.container;

    await press(getExposed(container, 'Publish grade'));
    expect(container.textContent).toContain('Enter a catalog grade of 1 to 32 characters on one line.');
    await type(getExposed(container, 'Catalog grade (required)'), 'B');
    await press(getExposed(container, 'Publish grade'));
    expect(container.textContent).toContain('Enter a grade title of 1 to 120 characters.');
    await type(getExposed(container, 'Grade title (required)'), 'Grade B');
    await type(getExposed(container, 'Number of steps (optional)'), '1.5');
    await press(getExposed(container, 'Publish grade'));
    expect(container.textContent).toContain('Number of steps must be a whole number from 1 to 99.');
    expect(upsertGrade).not.toHaveBeenCalled();
    await type(getExposed(container, 'Number of steps (optional)'), '2');
    await press(getExposed(container, 'Publish grade'));
    await settle();
    expect(upsertGrade).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      organizationId: 'org-1', grade: 'B', title: 'Grade B', jobFamily: null, stepCount: 2, description: null,
    });
  });

  it('runs the publisher in Spanish', async () => {
    const upsertGrade = vi.fn().mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, reason: 'invalid_input' }).mockRejectedValueOnce(new Error('offline'));
    const upsertStep = vi.fn().mockResolvedValue({ ok: false, reason: 'denied' });
    screen = await render(h(PayToolsScreen, { actor: payActor(['admin']), api: { loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }), upsertGrade, upsertStep } }));
    await openPayTools();
    await settle();
    const container = screen.container;
    expect(container.textContent).toContain('Publicar registros de escala salarial');
    await type(getExposed(container, 'Grado del catálogo (obligatorio)'), 'B');
    await type(getExposed(container, 'Título del grado (obligatorio)'), 'Grado B');
    await press(getExposed(container, 'Publicar grado'));
    await settle();
    expect(container.textContent).toContain('Publicado');
    expect(container.textContent).toContain('Grado publicado para la organización seleccionada.');
    expect(spoken).toContain('Grado publicado para la organización seleccionada.');
    await type(getExposed(container, 'Grado del catálogo (obligatorio)'), 'C');
    await type(getExposed(container, 'Título del grado (obligatorio)'), 'Grado C');
    await press(getExposed(container, 'Publicar grado'));
    await settle();
    expect(container.textContent).toContain('No publicado');
    expect(container.textContent).toContain('Revisa los campos del catálogo e inténtalo de nuevo.');
    await press(getExposed(container, 'Publicar grado'));
    await settle();
    expect(container.textContent).toContain('Revisa tu conexión. No pudimos confirmar este cambio.');
    await press(getExposed(container, 'Volver a comprobar'));
    await type(getExposed(container, 'Grado de la tarifa (obligatorio)'), 'B');
    await type(getExposed(container, 'Escalón del catálogo (obligatorio)'), '1');
    await type(getExposed(container, 'Fecha de vigencia de la tarifa (obligatorio)'), '2026-01-01');
    await type(getExposed(container, 'Tarifa por hora publicada (obligatorio)'), '31');
    await press(getExposed(container, 'Publicar tarifa'));
    await settle();
    expect(spoken.at(-1)).toBe('No se pudo publicar el registro de escala salarial. Inténtalo de nuevo.');
  });

  it('asks for two-step sign-in before publishing, in Spanish', async () => {
    screen = await render(h(PayToolsScreen, { actor: payActor(['admin'], false), api: { loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }) } }));
    await openPayTools();
    await settle();
    expect(screen.container.textContent).toContain('Se requiere MFA');
    expect(screen.container.textContent).toContain('Completa MFA antes de publicar registros de escala salarial.');
    await screen.unmount();
    screen = await render(h(PayToolsScreen, { actor: payActor(['admin']), api: { loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }) } }));
    await openPayTools();
    await settle();
    expect(screen.container.textContent).toContain('Publicación del catálogo no disponible');
  });
});

// Ledger 1463: the rate and the hours take one row each above the font scale
// where #13606's workload pairs stop pairing, and sit side by side below it.
describe('Pay rate and hours with large text', () => {
  it('stacks the pair only above the shared font-scale cutoff', () => {
    expect(payPairStacked(1)).toBe(false);
    expect(payPairStacked(pairedFieldsMaxFontScale)).toBe(false);
    expect(payPairStacked(pairedFieldsMaxFontScale + 0.05)).toBe(true);
    expect(payPairStacked(2)).toBe(true);
  });
});

// #15149: a return to the foreground re-checks the session, and FeatureScreen's
// gate unmounts Pay tools until it is back. The feature route keeps the typed
// calculator inputs (apps/mobile/src/lib/keptDrafts.ts); this host plays it.
it('keeps a typed calculator input through a return to the foreground, and not in another scope (#15149)', async () => {
  app.language = 'en';
  const catalog = publishedCatalog();
  const actor = payActor(['coordinator']);
  function Route({ shown, scope }: { shown: boolean; scope: string }) {
    const { mode } = useApp();
    const kept = useKeptDrafts('person-a', shown ? mode : 'booting', shown ? scope : null);
    return h(KeptDraftsContext.Provider, { value: kept }, shown
      ? h(PayToolsScreen, { actor, api: { loadCatalog: async () => ({ ok: true, catalog }) } }) : null);
  }
  screen = await render(h(Route, { shown: true, scope: 'scope-1' }));
  await openPayTools(); await settle();
  await type(getExposed(screen.container, 'Hourly rate'), '25');
  await screen.rerender(h(Route, { shown: false, scope: 'scope-1' }));
  await screen.rerender(h(Route, { shown: true, scope: 'scope-1' }));
  await openPayTools(); await settle();
  expect(getExposed(screen.container, 'Hourly rate')).toHaveProperty('value', '25');
  await screen.rerender(h(Route, { shown: false, scope: 'scope-2' }));
  await screen.rerender(h(Route, { shown: true, scope: 'scope-2' }));
  await openPayTools(); await settle();
  expect(getExposed(screen.container, 'Hourly rate')).toHaveProperty('value', '');
});

describe('Pay catalog publisher through a session check (#15175)', () => {
  const fields: [string, string][] = [
    ['Catalog grade (required)', 'B'], ['Grade title (required)', 'Grade B'], ['Job family (optional)', 'Care'],
    ['Number of steps (optional)', '2'], ['Grade description (optional)', 'Evenings'],
    ['Rate grade (required)', 'A'], ['Catalog step (required)', '1'],
    ['Rate effective date (required)', '2026-01-01'], ['Published hourly rate (required)', '25.00'],
  ];
  const field = (name: string) => getExposed(screen!.container, name);
  async function mount(save = async (): Promise<{ ok: boolean; reason?: string }> => ({ ok: true })) {
    app.language = 'en'; app.roles = ['admin'];
    const actor = { ...payActor(app.roles), userId: publisher.person, organizationId: publisher.organization };
    const api = { loadCatalog: async () => ({ ok: true, catalog: publishedCatalog() }), upsertGrade: save, upsertStep: save };
    screen = await render(h(PayToolsScreen, { actor, api }));
    await settle();
    await openPayTools();
  }
  async function leave() {
    await screen!.unmount(); screen = null;
    syncedApp({ mode: 'booting', session: { user: { id: publisher.person } }, organizationID: null });
  }
  async function fill() {
    for (const [name, value] of fields) await type(field(name), value);
  }

  it('restores both drafts only for the same publisher and organization', async () => {
    await mount(); await fill(); await leave(); await mount();
    for (const [name, value] of fields) expect(field(name)).toHaveProperty('value', value);
  });

  it.each(['sign-out', 'organization', 'person'])('retires both drafts on a change of %s', async (change) => {
    await mount(); await fill(); await leave();
    if (change === 'sign-out') clearHeldDrafts();
    if (change === 'organization') publisher.organization = 'org-2';
    if (change === 'person') publisher.person = 'member-2';
    await mount();
    for (const [name] of fields) expect(field(name)).toHaveProperty('value', '');
    await leave(); publisher.organization = 'org-1'; publisher.person = 'member-1';
    await mount();
    expect(field('Grade title (required)')).toHaveProperty('value', '');
  });

  it.each(['grade', 'rate'])('holds just the %s being published across a remount and settles the original request', async (kind) => {
    let finish!: (result: { ok: boolean; reason?: string }) => void;
    const request = new Promise<{ ok: boolean; reason?: string }>((resolve) => { finish = resolve; });
    const save = vi.fn(() => request);
    await mount(save); await fill();
    const grade = kind === 'grade';
    const sent = grade ? 'Grade title (required)' : 'Published hourly rate (required)';
    const other = grade ? 'Published hourly rate (required)' : 'Grade title (required)';
    await press(field(`Publish ${kind}`));
    await leave(); await mount(save);
    expect(screen!.container.textContent).toContain('Saving…');
    expect(field(other)).toHaveProperty('value', grade ? '25.00' : 'Grade B');
    expect(exposedNames(screen!.container)).not.toContain(`Publish ${kind}`);
    await act(async () => finish(grade ? { ok: true } : { ok: false, reason: 'invalid_input' }));
    expect(field(sent)).toHaveProperty('value', grade ? '' : '25.00');
    expect(screen!.container.textContent).toContain(grade ? 'Grade published for the selected organization.' : 'Check the catalog fields and try again.');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('ignores a late grade confirmation after sign-out and a new draft by the same person', async () => {
    let finish!: (result: { ok: boolean }) => void;
    const request = new Promise<{ ok: boolean }>((resolve) => { finish = resolve; });
    await mount(() => request); await fill(); await press(field('Publish grade'));
    await leave(); clearHeldDrafts(); await mount();
    await type(field('Grade title (required)'), 'Replacement');
    await act(async () => finish({ ok: true }));
    expect(field('Grade title (required)')).toHaveProperty('value', 'Replacement');
    expect(screen!.container.textContent).not.toContain('Grade published for the selected organization.');
  });

  it('checks a lost rate reply against the published catalog without sending again', async () => {
    const save = vi.fn(async () => ({ ok: false, reason: 'catalog_unavailable' }));
    await mount(save); await fill(); await press(field('Publish rate'));
    await leave(); await mount(save);
    await press(field('Check again'));
    expect(field('Published hourly rate (required)')).toHaveProperty('value', '');
    expect(screen!.container.textContent).toContain('Rate published for the selected organization.');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('returns the typed grade for correction when a fresh read does not match', async () => {
    const save = vi.fn(async () => ({ ok: false, reason: 'catalog_unavailable' }));
    await mount(save); await fill(); await press(field('Publish grade'));
    await press(field('Check again'));
    expect(field('Grade title (required)')).toHaveProperty('value', 'Grade B');
    await type(field('Grade title (required)'), 'Corrected');
    expect(field('Grade title (required)')).toHaveProperty('value', 'Corrected');
    expect(save).toHaveBeenCalledTimes(1);
  });
});
