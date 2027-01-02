import { stubSessionWriter } from '../../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';

// REQ-UG-NEURO-MAP-ORGANIZATION-SWITCH-20261112 (#8437): the
// organization switch features.intelligence.neuro_map hides the Neuro Map tab
// of the phone's organization map on iPhone and Android. On, nothing changes;
// the offline preview keeps it on.
const app = vi.hoisted(() => ({ mode: 'authenticated', token: 'token-0' }));
const language = vi.hoisted(() => ({ value: 'en' }));
const api = vi.hoisted(() => ({ snapshot: vi.fn(), configuration: vi.fn() }));
const spoken = vi.hoisted((): string[] => []);
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../lib/windowInsets', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../components/ui', async () => ({ ...await import('../../testing/uiStandIn'), OptionPicker: () => null }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../../lib/announce', () => ({ queueAccessibilityAnnouncement: (message: string, _attempt: string, said: () => void) => {
  let waiting = true;
  queueMicrotask(() => { if (waiting) { spoken.push(message); said(); } });
  return () => { waiting = false; };
} }));
vi.mock('./ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
// #9495: the timeline's currency is not what this proof counts reads for.
vi.mock('../../services/memberSwitches', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  useMemberOrganizationCurrency: () => 'USD',
}));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({
  mode: app.mode, session: app.mode === 'authenticated' ? { user: { id: 'member-a' }, access_token: app.token } : null,
  memberLanguage: language.value,
  dashboard: { member: { id: 'admin-1', chapterID: 'chapter-1' } }, previewHat: app.mode === 'preview' ? 'admin' : null, authorizedRoles: ['admin'],
  chapterMemberships: [{ chapterID: 'chapter-1', organizationID: 'org-1', selected: true }], organizationID: 'org-1', organizationRoles: ['admin'],
}) }));
vi.mock('../../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => null, session?.user?.id ?? 'member-a'),
  createCapturedSessionRpcClient: () => ({ rpc: api.configuration }),
  loadMobileOrganizationIntelligenceSnapshot: api.snapshot,
  loadMobileCollectiveActions: vi.fn(), saveMobileCollectiveAction: vi.fn(), requestMobileCollectiveActionExport: vi.fn(), saveMobileOrganizationChartNode: vi.fn(),
  saveMobileOrganizationRelationship: vi.fn(), saveMobileOrganizationTimelineEvent: vi.fn(), saveMobileOrganizationTopicProgress: vi.fn(),
  toggleMobileCollectiveActionParticipation: vi.fn(),
}));

import { saveMobileOrganizationChartNode, saveMobileOrganizationTimelineEvent, saveMobileOrganizationTopicProgress } from '../../services/supabase';
import { NEURO_MAP_SWITCH_KEY, OrganizationIntelligenceScreen } from './OrganizationIntelligenceScreens';

const snapshot = {
  organizationId: 'org-1', generatedAt: '2026-11-12T12:00:00Z', chartNodes: [], timeline: [],
  relationshipNodes: [{ id: 'sam', label: 'Sam Okafor' }, { id: 'maya', label: 'Maya Chen' }],
  relationships: [{ id: 'r1', sourceId: 'sam', targetId: 'maya', kind: 'works_with', strength: 4 }],
  topicProgress: [
    { memberId: 'sam', topicKey: 'first', topicLabel: 'First conversation', state: 'introduced', progress: 0 },
    { memberId: 'sam', topicKey: 'second', topicLabel: 'Safety walkthrough', state: 'developing', progress: 45 },
    { memberId: 'sam', topicKey: 'third', topicLabel: 'Ready', state: 'ready', progress: 100 },
  ],
};

let screen: Rendered | null = null;
let tokens = 0;
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); app.mode = 'authenticated'; api.snapshot.mockReset(); api.configuration.mockReset(); });
afterEach(() => { language.value = 'en'; spoken.length = 0; });

async function open(switches: Record<string, unknown>, mode = 'authenticated', records: unknown = snapshot) {
  app.mode = mode;
  app.token = `token-${tokens += 1}`; // the switch read is cached per access token
  api.snapshot.mockResolvedValue(records);
  api.configuration.mockResolvedValue({ data: { switches }, error: null });
  screen = await render(h(OrganizationIntelligenceScreen));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return screen;
}

describe.each(['ios', 'android'] as const)('Neuro Map switch on %s', (os) => {
  it('shows the Neuro Map tab and its relationships with the switch on', async () => {
    setPlatform(os);
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: true });
    expect(exposedNames(view.container)).toEqual(expect.arrayContaining(['Charts', 'Neuro Map', 'Timeline']));
    await press(getExposed(view.container, 'Neuro Map'));
    expect(view.container.textContent).toContain('Sam Okafor → Maya Chen · Works with · 4/5');
  });

  it.each([
    { selectedLanguage: 'en', tab: 'Neuro Map', labels: ['Introduced', 'Developing', 'Ready'] },
    { selectedLanguage: 'es', tab: 'Mapa de relaciones', labels: ['Presentado', 'En desarrollo', 'Listo'] },
  ])('localizes topic statuses and preserves topic names in $selectedLanguage', async ({ selectedLanguage, tab, labels }) => {
    setPlatform(os);
    language.value = selectedLanguage;
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: true });
    await press(getExposed(view.container, tab));
    expect(view.container.textContent).toContain(`First conversation · 0% · ${labels[0]}`);
    expect(view.container.textContent).toContain(`Safety walkthrough · 45% · ${labels[1]}`);
    expect(view.container.textContent).toContain(`Ready · 100% · ${labels[2]}`);
  });

  it.each([
    { selectedLanguage: 'en', neuro: 'Neuro Map', timeline: 'Timeline', division: 'Division', relationship: 'Works with', leadership: 'Leadership term', payroll: 'Payroll figures' },
    { selectedLanguage: 'es', neuro: 'Mapa de relaciones', timeline: 'Cronología', division: 'División', relationship: 'Trabaja con', leadership: 'Mandato de liderazgo', payroll: 'Cifras de nómina' },
  ])('shows readable chart, relationship and timeline labels in $selectedLanguage', async ({ selectedLanguage, neuro, timeline, division, relationship, leadership, payroll }) => {
    setPlatform(os);
    language.value = selectedLanguage;
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: true }, 'authenticated', {
      ...snapshot,
      chartNodes: [{ id: 'division', chartKind: 'agency', nodeKind: 'division', label: 'Public Services' }],
      timeline: [
        { id: 'event-a', kind: 'leadership_term', title: 'New officers took office', effectiveOn: '2026-11-12' },
        { id: 'event-b', kind: 'payroll_snapshot', title: 'November payroll', effectiveOn: '2026-11-15', amountCents: 0, sourceLabel: 'Payroll file' },
        { id: 'event-c', kind: 'payroll_snapshot', title: 'October payroll', effectiveOn: '2026-10-15', amountCents: 123456, amountBasis: 'Monthly total', sourceLabel: 'October payroll file', sourceAsOf: '2026-10-15' },
      ],
    });
    // Record 12818: a chart card shows the unit and its kind, and reads its
    // level.
    expect(getExposed(view.container, `Public Services, ${division}, ${selectedLanguage === 'es' ? 'nivel' : 'level'} 1`).textContent).toBe(`Public Services${division}`);
    await press(getExposed(view.container, neuro));
    expect(view.container.textContent).toContain(`Sam Okafor → Maya Chen · ${relationship} · 4/5`);
    await press(getExposed(view.container, timeline));
    expect(view.container.textContent).toContain(leadership);
    expect(view.container.textContent).toContain(payroll);
    expect(view.container.textContent).toContain('November payroll');
    expect(view.container.textContent).toContain('October payroll');
    expect(view.container.textContent).toContain('$0.00');
    expect(view.container.textContent).toContain('Payroll file');
    expect(view.container.textContent).toContain(' · Monthly total');
    // The event's day and its source's day are written out, never as "2026-10-15".
    expect(view.container.textContent).toContain(selectedLanguage === 'es' ? 'October payroll file · 15 oct 2026' : 'October payroll file · Oct 15, 2026');
    expect(view.container.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(view.container.textContent).not.toContain('· null');
    expect(view.container.textContent).not.toContain('· undefined');
  });

  it.each<{
    selectedLanguage: 'en' | 'es'; timeline: string; neuro: string; events: string; relationships: string; topics: string;
  }>([
    { selectedLanguage: 'en', timeline: 'Timeline', neuro: 'Neuro Map', events: 'No leadership meetings yet.', relationships: 'No working relationships yet.', topics: 'No topic progress yet.' },
    { selectedLanguage: 'es', timeline: 'Cronología', neuro: 'Mapa de relaciones', events: 'Aún no hay reuniones de liderazgo.', relationships: 'Aún no hay relaciones de trabajo.', topics: 'Aún no se ha registrado el progreso por tema.' },
  ])('explains each empty list after the map loads in $selectedLanguage', async ({ selectedLanguage, timeline, neuro, events, relationships, topics }) => {
    setPlatform(os);
    language.value = selectedLanguage;
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: true }, 'authenticated', { ...snapshot, relationships: [], topicProgress: [] });
    await press(getExposed(view.container, timeline));
    expect(view.container.textContent).toContain(events);
    await press(getExposed(view.container, neuro));
    expect(view.container.textContent).not.toContain(events);
    expect(view.container.textContent).toContain(relationships);
    expect(view.container.textContent).toContain(topics);
  });

  it('distinguishes populated and empty lists on the same map', async () => {
    setPlatform(os);
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: true }, 'authenticated', {
      ...snapshot, topicProgress: [],
      timeline: [{ id: 'event-a', kind: 'leadership_term', title: 'New officers took office', effectiveOn: '2026-11-12' }],
    });
    await press(getExposed(view.container, 'Timeline'));
    expect(view.container.textContent).toContain('New officers took office');
    expect(view.container.textContent).not.toContain('No leadership meetings yet.');
    await press(getExposed(view.container, 'Neuro Map'));
    expect(view.container.textContent).toContain('Sam Okafor → Maya Chen');
    expect(view.container.textContent).not.toContain('No working relationships yet.');
    expect(view.container.textContent).toContain('No topic progress yet.');
  });

  it.each<{ selectedLanguage: 'en' | 'es'; tab: string; save: string; reason: string }>([
    { selectedLanguage: 'en', tab: 'Neuro Map', save: 'Save working relationship', reason: 'Choose two different workers to save a relationship.' },
    { selectedLanguage: 'es', tab: 'Mapa de relaciones', save: 'Guardar la relación de trabajo', reason: 'Elige a dos trabajadores distintos para guardar una relación.' },
  ])('explains why a working relationship cannot be saved in $selectedLanguage', async ({ selectedLanguage, tab, save, reason }) => {
    setPlatform(os);
    language.value = selectedLanguage;
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: true });
    await press(getExposed(view.container, tab));
    const button = getExposed(view.container, save);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-description')).toBe(reason);
    expect(view.container.textContent).toContain(reason);
  });

  it.each([['Charts', 'Label', 'Save agency node'], ['Neuro Map', 'Topic label', 'Save topic progress'], ['Timeline', 'Title', 'Save leadership meeting']])(
    'keeps the words of a demo visitor under %s when the save was practice (#16388)', async (tab, label, save) => {
      setPlatform(os);
      const practice = { code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' };
      for (const write of [saveMobileOrganizationChartNode, saveMobileOrganizationTopicProgress, saveMobileOrganizationTimelineEvent]) vi.mocked(write).mockReset().mockRejectedValue(practice);
      const view = await open({ [NEURO_MAP_SWITCH_KEY]: true });
      await press(getExposed(view.container, tab));
      const field = getExposed(view.container, label) as HTMLInputElement;
      await type(field, 'Words a visitor typed');
      await press(getExposed(view.container, save));
      expect((getExposed(view.container, label) as HTMLInputElement).value).toBe('Words a visitor typed');
      expect(view.container.textContent).not.toContain('Saved.');
    });

  it('offers no Neuro Map tab with the switch off', async () => {
    setPlatform(os);
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: false });
    const names = exposedNames(view.container);
    expect(names).toEqual(expect.arrayContaining(['Charts', 'Timeline']));
    expect(names).not.toContain('Neuro Map');
    expect(view.container.textContent).not.toContain('Sam Okafor');
  });

  it('keeps the tab when the organization never set the switch', async () => {
    setPlatform(os);
    const view = await open({});
    expect(exposedNames(view.container)).toContain('Neuro Map');
  });

  // The configuration is cached per access token, so after an administrator
  // changes the switch only the snapshot, read on every open, is current.
  it.each([
    ['shows', false, true],
    ['hides', true, false],
  ] as const)('%s the tab as soon as the snapshot says so, on the same access token', async (_verb, cached, current) => {
    setPlatform(os);
    const first = await open({ [NEURO_MAP_SWITCH_KEY]: cached });
    expect(exposedNames(first.container).includes('Neuro Map')).toBe(cached);
    await first.unmount();
    api.snapshot.mockResolvedValue({ ...snapshot, neuroMapEnabled: current });
    screen = await render(h(OrganizationIntelligenceScreen));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(api.configuration).toHaveBeenCalledTimes(1);
    expect(exposedNames(screen.container).includes('Neuro Map')).toBe(current);
  });

  it('keeps the tab on in the offline preview', async () => {
    setPlatform(os);
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: false }, 'preview');
    expect(api.configuration).not.toHaveBeenCalled();
    expect(exposedNames(view.container)).toContain('Neuro Map');
  });
});

// BUG-UG-HELD-FEATURE-TRACES-PACKET-LIMIT-AND-MAP-SUBTITLE-20261113
// (#8598): held for its release day, the switch map and the snapshot both say
// off. Signed in, neither the tab nor the subtitle names the Neuro Map until a
// read says it is on, so nothing shows it while the reads are in flight.
const FULL = 'Agency and organization charts, relationship strength, topic readiness, and sourced leadership history.';
const WITHOUT_NEURO_MAP = 'Agency and organization charts and sourced leadership history.';

describe.each(['ios', 'android'] as const)('the Power map while the Neuro Map is held, on %s', (os) => {
  async function openWhile(configuration: Promise<unknown>, snapshotRead: Promise<unknown>) {
    setPlatform(os);
    app.mode = 'authenticated';
    app.token = `token-${tokens += 1}`;
    api.configuration.mockReturnValue(configuration);
    api.snapshot.mockReturnValue(snapshotRead);
    screen = await render(h(OrganizationIntelligenceScreen));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    return screen;
  }
  const never = () => new Promise(() => {});

  it.each([
    { enabled: false, intro: 'Organigramas de agencias y organizaciones e historial de liderazgo con fuentes.' },
    { enabled: true, intro: 'Organigramas de agencias y organizaciones, fortaleza de las relaciones, preparación por tema e historial de liderazgo con fuentes.' },
  ])('uses the saved Spanish language for the introduction (Neuro Map enabled: $enabled)', async ({ enabled, intro }) => {
    language.value = 'es';
    const view = await openWhile(
      Promise.resolve({ data: { switches: { [NEURO_MAP_SWITCH_KEY]: enabled } }, error: null }),
      Promise.resolve({ ...snapshot, neuroMapEnabled: enabled }),
    );
    expect(view.container.textContent).toContain(intro);
    expect(view.container.textContent).not.toContain(enabled ? FULL : WITHOUT_NEURO_MAP);
    expect(exposedNames(view.container).includes('Mapa de relaciones')).toBe(enabled);
  });

  it('draws no Neuro Map tab and does not name it before either read lands', async () => {
    const view = await openWhile(never(), never());
    expect(exposedNames(view.container)).not.toContain('Neuro Map');
    expect(view.container.textContent).toContain(WITHOUT_NEURO_MAP);
    expect(view.container.textContent).not.toMatch(/relationship|topic readiness/i);
  });

  it('does not name it once the switch map reports it held, while the snapshot is in flight', async () => {
    const view = await openWhile(Promise.resolve({ data: { switches: { [NEURO_MAP_SWITCH_KEY]: false } }, error: null }), never());
    expect(exposedNames(view.container)).not.toContain('Neuro Map');
    expect(view.container.textContent).not.toMatch(/relationship|topic readiness/i);
  });

  it('does not name it after the switch map read fails', async () => {
    const view = await openWhile(Promise.resolve({ data: null, error: { message: 'offline' } }), never());
    expect(exposedNames(view.container)).not.toContain('Neuro Map');
    expect(view.container.textContent).toContain(WITHOUT_NEURO_MAP);
  });

  it('does not name it when the snapshot says off', async () => {
    const view = await openWhile(Promise.resolve({ data: { switches: { [NEURO_MAP_SWITCH_KEY]: false } }, error: null }), Promise.resolve({ ...snapshot, neuroMapEnabled: false }));
    expect(exposedNames(view.container)).not.toContain('Neuro Map');
    expect(view.container.textContent).toContain(WITHOUT_NEURO_MAP);
    expect(view.container.textContent).not.toContain(FULL);
  });

  it('reads exactly as before once released', async () => {
    const view = await openWhile(Promise.resolve({ data: { switches: { [NEURO_MAP_SWITCH_KEY]: true } }, error: null }), Promise.resolve({ ...snapshot, neuroMapEnabled: true }));
    expect(exposedNames(view.container)).toEqual(expect.arrayContaining(['Charts', 'Neuro Map', 'Timeline']));
    expect(view.container.textContent).toContain(FULL);
  });

  it('names it as soon as the switch map says on, before the snapshot lands', async () => {
    const view = await openWhile(Promise.resolve({ data: { switches: { [NEURO_MAP_SWITCH_KEY]: true } }, error: null }), never());
    expect(exposedNames(view.container)).toContain('Neuro Map');
    expect(view.container.textContent).toContain(FULL);
  });
});

// Record 12818: the organization map's
// sections are one switch of equal segments across the full width
// (components/SectionSwitch.tsx), not word-wide pills.
describe('organization map section switch (record 12818, item 13 A)', () => {
  it.each([
    { selectedLanguage: 'en', neuroOn: true, tabs: ['Charts', 'Neuro Map', 'Timeline', 'Connections'] },
    { selectedLanguage: 'es', neuroOn: true, tabs: ['Gráficos', 'Mapa de relaciones', 'Cronología', 'Conexiones'] },
    { selectedLanguage: 'en', neuroOn: false, tabs: ['Charts', 'Timeline', 'Connections'] },
  ])('is one tab list of $tabs.length segments in $selectedLanguage, the selected one marked', async ({ selectedLanguage, neuroOn, tabs }) => {
    language.value = selectedLanguage;
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: neuroOn });
    const list = view.container.querySelector('[data-testid="organization-map-sections"]')!;
    expect(list.getAttribute('role')).toBe('tablist');
    const segments = [...list.querySelectorAll('[role="button"]')];
    expect(segments.map((segment) => segment.textContent)).toEqual(tabs);
    expect(segments.map((segment) => segment.getAttribute('aria-selected'))).toEqual(tabs.map((_, index) => String(index === 0)));
    await press(getExposed(view.container, tabs.at(-2)!));
    expect([...list.querySelectorAll('[role="button"]')].map((segment) => segment.getAttribute('aria-selected'))).toEqual(tabs.map((_, index) => String(index === tabs.length - 2)));
  });
});

// UX-UNIONGROUND-PHONE-SAVE-RESULTS-NOT-SAID-ALOUD-20261230: a screen reader hears
// what the page draws of a save, from the same value, or nothing.
describe.each<'ios' | 'android'>(['ios', 'android'])('what is said of a save on the organization map on %s', (os) => {
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  const slowSave = async () => {
    setPlatform(os);
    const view = await open({ [NEURO_MAP_SWITCH_KEY]: true });
    let finish: (failure?: Error) => void = () => undefined;
    vi.mocked(saveMobileOrganizationChartNode).mockReset().mockImplementation(() => new Promise<never>((resolve, reject) => {
      finish = (failure) => { if (failure) reject(failure); else resolve(undefined as never); };
    }));
    await type(getExposed(view.container, 'Label'), 'Records office');
    await press(getExposed(view.container, 'Save agency node'));
    return { view, answer: async (failure?: Error) => { await act(async () => { finish(failure); }); await flush(); } };
  };

  it('says nothing beside Connections, where no result is drawn, and says it once back on Charts', async () => {
    const { view, answer } = await slowSave();
    await press(getExposed(view.container, 'Connections'));
    await answer(new Error('offline'));
    expect(view.container.textContent).not.toContain('The change could not be saved.');
    expect(spoken).toEqual([]);
    await press(getExposed(view.container, 'Charts')); await flush();
    expect(view.container.textContent).toContain('The change could not be saved.');
    expect(spoken).toEqual(['The change could not be saved.']);
    await press(getExposed(view.container, 'Timeline')); await press(getExposed(view.container, 'Charts')); await flush();
    expect(spoken).toEqual(['The change could not be saved.']);
  });

  it('draws and says the result in the language of the moment, once', async () => {
    const { view, answer } = await slowSave();
    language.value = 'es'; await view.rerender(h(OrganizationIntelligenceScreen));
    await answer(new Error('offline'));
    const spanish = 'No se pudo guardar el cambio.';
    expect(view.container.textContent).toContain(spanish);
    expect(spoken).toEqual([spanish]);
    language.value = 'en'; await view.rerender(h(OrganizationIntelligenceScreen)); await flush();
    expect(view.container.textContent).toContain('The change could not be saved.');
    expect(spoken).toEqual([spanish]);
  });
});
