import { readFileSync } from 'node:fs';
import { stubSessionWriter } from '../apps/mobile/src/testing/stubSessionWriter';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  announce: vi.fn(),
  language: 'en',
  projectMap: vi.fn((model) => model),
  rpc: {
    check: vi.fn(),
    loadSnapshot: vi.fn(),
    saveChart: vi.fn(),
    saveRelationship: vi.fn(),
    saveTopic: vi.fn(),
  },
}));

// The alert lines wait for the page in front; the root tests have no router package.
vi.mock("expo-router/build/react-navigation/core/NavigationContext", async () => ({ NavigationContext: (await import("react")).createContext(null) }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The map tests do not open the separate chapter connections panel.
vi.mock('../apps/mobile/src/features/mi1/ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
// The action editor shares the module, but is not part of the map.
vi.mock('../apps/mobile/src/components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

vi.mock('react-native', () => ({
  // Save outcomes are spoken through the shared announcement queue.
  AccessibilityInfo: { announceForAccessibilityWithOptions: mock.announce, announceForAccessibility: mock.announce },
  Platform: { OS: 'ios' },
  Pressable: ({ accessibilityRole, accessibilityState, accessibilityLabel, disabled, onPress, children }) => (
    <button
      type="button"
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState?.selected}
      disabled={disabled}
      onClick={onPress}
    >{children}</button>
  ),
  Share: { share: vi.fn() },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  StyleSheet: { create: (styles) => styles, hairlineWidth: 1 },
  Text: ({ accessibilityRole, accessibilityLabel, children }) => (
    <span role={accessibilityRole} aria-label={accessibilityLabel}>{children}</span>
  ),
  TextInput: ({ accessibilityLabel, value, onChangeText, multiline }) => (
    <input aria-label={accessibilityLabel} value={value} onChange={(event) => onChangeText(event.target.value)} data-multiline={multiline ? 'true' : undefined} />
  ),
  View: ({ role, accessibilityRole, accessibilityLabel, accessibilityState, children }) => (
    <div role={role ?? accessibilityRole} aria-label={accessibilityLabel} aria-pressed={accessibilityState?.selected}>{children}</div>
  ),
}));

vi.mock('../apps/mobile/src/services/haptics', () => ({ haptics: { select: vi.fn() } }));

vi.mock('../apps/mobile/src/components/PressableScale', () => ({
  PressableScale: ({ accessibilityRole, accessibilityState, accessibilityLabel, onPress, children }) => (
    <button
      type="button"
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState?.selected}
      onClick={onPress}
    >{children}</button>
  ),
}));

vi.mock('../apps/mobile/src/components/ui', async () => {
  const { OptionPicker } = await import('../apps/mobile/src/components/optionPicker');
  return {
    Body: ({ children, muted }) => <p data-muted={muted ? 'true' : undefined}>{children}</p>,
    InnerTile: ({ children }) => <div>{children}</div>,
    Button: ({ label, onPress, disabled, busy }) => <button type="button" disabled={disabled || busy} onClick={onPress}>{label}</button>,
    Card: ({ children }) => <article>{children}</article>,
    Heading: ({ children, level = 1 }) => <h2>{children}</h2>,
    OptionPicker,
    Screen: ({ children }) => <main>{children}</main>,
    StateMessage: ({ title }) => <p role="alert">{title}</p>,
    StatusPill: ({ label }) => <span>{label}</span>,
  };
});

vi.mock('../apps/mobile/src/state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated',
    memberLanguage: mock.language,
    dashboard: { member: { id: 'staff-1', chapterID: 'chapter-1' } },
    previewHat: null,
    authorizedRoles: ['advisor'],
    chapterMemberships: [{ selected: true, chapterID: 'chapter-1' }],
    organizationID: 'org-1',
    organizationRoles: ['advisor'],
  }),
}));

vi.mock('../apps/mobile/src/lib/mi1OrganizationShared', async (importOriginal) => {
  const shared = await importOriginal();
  return {
    ...shared,
    composeOrganizationIntelligence: (options) => {
      const model = shared.composeOrganizationIntelligence(options);
      return model.state === 'ready' ? mock.projectMap(model) : model;
    },
  };
});

vi.mock('../apps/mobile/src/theme/ThemeProvider', () => ({
  useTheme: () => ({
    foreground: 'ink',
    mutedForeground: 'muted',
    border: 'line',
    card: 'paper',
    primary: 'blue',
    primaryForeground: 'white',
    secondary: 'wash',
    secondaryForeground: 'navy',
    accent: 'gold',
    accentForeground: 'black',
    destructive: 'red',
    destructiveForeground: 'white',
    muted: 'fog',
  }),
}));

vi.mock('../apps/mobile/src/services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => null), check: mock.rpc.check }),
  loadMobileCollectiveActions: vi.fn(),
  loadMobileOrganizationIntelligenceSnapshot: (...args) => mock.rpc.loadSnapshot(...args),
  requestMobileCollectiveActionExport: vi.fn(),
  saveMobileCollectiveAction: vi.fn(),
  saveMobileOrganizationChartNode: (...args) => mock.rpc.saveChart(...args),
  saveMobileOrganizationRelationship: (...args) => mock.rpc.saveRelationship(...args),
  saveMobileOrganizationTimelineEvent: vi.fn(),
  saveMobileOrganizationTopicProgress: (...args) => mock.rpc.saveTopic(...args),
  toggleMobileCollectiveActionParticipation: vi.fn(),
}));

import { OptionPicker } from '../apps/mobile/src/components/optionPicker';
import { nativeUiText } from '../apps/mobile/src/lib/nativeUiCopy';
import { OrganizationIntelligenceScreen } from '../apps/mobile/src/features/mi1/OrganizationIntelligenceScreens';
import { KeptDraftsContext, useKeptDrafts } from '../apps/mobile/src/lib/keptDrafts';
import { useApp } from '../apps/mobile/src/state/AppProvider';

// The server's snapshot states the Neuro Map switch; the screen names the
// Neuro Map only once a read says it is on (#8598).
const snapshot = {
  organizationId: 'org-1',
  generatedAt: '2026-09-21T12:00:00Z',
  neuroMapEnabled: true,
  chartNodes: [],
  relationshipNodes: [
    { id: 'sam', label: 'Sam Okafor', roleLabel: 'Committee' },
    { id: 'maya', label: 'Maya Chen', roleLabel: 'Campaign lead' },
  ],
  relationships: [],
  topicProgress: [],
  timeline: [],
};

async function openNeuroMap() {
  render(<OrganizationIntelligenceScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Neuro Map' }));
}

describe('native Organization map labels for unfamiliar values', () => {
  it.each([
    { language: 'en', neuro: 'Neuro Map', timeline: 'Timeline', unavailable: 'Unavailable', level: 'level 1' },
    { language: 'es', neuro: 'Mapa de relaciones', timeline: 'Cronología', unavailable: 'No disponible', level: 'nivel 1' },
  ])('keeps unfamiliar values out of the visible $language labels', async ({ language, neuro, timeline, unavailable, level }) => {
    mock.language = language;
    mock.rpc.loadSnapshot.mockResolvedValue(snapshot);
    // The shared model filters these today. Simulate a future model that
    // recognizes more enum values than this version of the phone can label.
    mock.projectMap.mockImplementation((model) => ({
      ...model,
      charts: { ...model.charts, nodes: [{ id: 'future-node', chartKind: 'agency', nodeKind: 'constructor', label: 'Public Services' }] },
      relationships: {
        ...model.relationships,
        edges: [{ id: 'future-edge', source: 'sam', target: 'maya', kind: 'future_relationship', strength: 4 }],
        topics: [{ memberId: 'sam', topicKey: 'safety', topicLabel: 'Safety', progress: 45, state: 'future_state' }],
      },
      timeline: [{ id: 'future-event', title: 'New event', effectiveOn: '2026-11-15', kind: 'future_event' }],
    }));
    try {
      render(<OrganizationIntelligenceScreen />);
      // Record 12818: a chart card shows the unit and its kind, and reads its level.
      expect(await screen.findByLabelText(`Public Services, ${unavailable}, ${level}`)).toHaveTextContent(`Public Services${unavailable}`);
      fireEvent.click(screen.getByRole('button', { name: neuro }));
      expect(screen.getByText(`Sam Okafor → Maya Chen · ${unavailable} · 4/5`)).toBeInTheDocument();
      expect(screen.getByText(`Safety · 45% · ${unavailable}`)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: timeline }));
      expect(screen.getByText('New event')).toBeInTheDocument();
      expect(screen.getByText(unavailable)).toBeInTheDocument();
    } finally {
      mock.language = 'en';
      mock.projectMap.mockReset();
    }
  });
});

describe('native Organization map charts as a card grid', () => {
  it('opens a unit chart from its card, with a breadcrumb, each card reading its level and the unit above it', async () => {
    mock.language = 'en';
    mock.rpc.loadSnapshot.mockResolvedValue(snapshot);
    const agency = { id: 'agency-1', chartKind: 'agency', nodeKind: 'organization', label: 'County agency', parentId: null };
    const unit = { id: 'unit-1', chartKind: 'agency', nodeKind: 'organization', label: 'Intake unit', parentId: 'agency-1' };
    mock.projectMap.mockImplementation((model) => ({ ...model, charts: { nodes: [agency, unit], byKind: { agency: [{ ...agency, children: [{ ...unit, children: [] }] }], union: [] } } }));
    try {
      render(<OrganizationIntelligenceScreen />);
      const card = await screen.findByRole('button', { name: /^County agency, .+, level 1, 1 unit inside$/ });
      expect(screen.getByText('Tap a card to open its chart.')).toBeInTheDocument();
      expect(screen.queryByLabelText(/^Intake unit/)).toBeNull();
      fireEvent.click(card);
      expect(screen.getByText('County agency')).toBeInTheDocument();
      expect(screen.getByLabelText(/^Intake unit, .+, level 2, under County agency$/)).toBeInTheDocument();
      // Ledger 1433: the reader's focus moves with the path (the stand-in View holds no ref, so the call is pinned in the source).
      // Record 12818: the grid is shared with Org structure.
      expect(readFileSync('apps/mobile/src/features/mi1/OrganizationIntelligenceScreens.tsx', 'utf8')).toContain('<OrganizationChartGrid');
      const source = readFileSync('apps/mobile/src/components/OrganizationChartGrid.tsx', 'utf8');
      expect(source).toContain('const target = organizationChartFocusTarget(level);');
      expect(source).toContain("requestAnimationFrame(() => AccessibilityInfo.sendAccessibilityEvent(node, 'focus'))");
      fireEvent.click(screen.getByRole('button', { name: 'Up one level' }));
      expect(await screen.findByRole('button', { name: /^County agency, .+, level 1, 1 unit inside$/ })).toBeInTheDocument();
      expect(screen.queryByLabelText(/^Intake unit/)).toBeNull();
    } finally {
      mock.projectMap.mockImplementation((model) => model);
    }
  });
});

describe('native Organization map relationship write form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.language = 'en';
    mock.rpc.check.mockResolvedValue('current');
    mock.rpc.loadSnapshot.mockResolvedValue(snapshot);
    mock.rpc.saveChart.mockResolvedValue(undefined);
    mock.rpc.saveRelationship.mockResolvedValue(undefined);
    mock.rpc.saveTopic.mockResolvedValue(undefined);
  });

  it('shows map tabs and the chart writer in Spanish', async () => {
    mock.language = 'es';
    render(<OrganizationIntelligenceScreen />);
    expect(await screen.findByRole('button', { name: 'Gráficos' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Cronología' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Guardar nodo de la agencia' })).toBeInTheDocument();
  });

  describe.each([
    { language: 'en', field: 'Label', save: 'Save agency node', saved: 'Saved.',
      refused: 'The change could not be saved.', stale: 'The change was saved. Tap Refresh to see it.' },
    { language: 'es', field: 'Nombre', save: 'Guardar nodo de la agencia', saved: 'Guardado.',
      refused: 'No se pudo guardar el cambio.', stale: 'El cambio se guardó. Toca Actualizar para verlo.' },
  ])('chart save feedback in $language', ({ language, field, save, ...messages }) => {
    it.each(['saved', 'refused', 'stale'])('shows and announces the %s notice', async (outcome) => {
      mock.language = language;
      if (outcome === 'refused') mock.rpc.saveChart.mockRejectedValueOnce(new Error('refused'));
      if (outcome === 'stale') mock.rpc.check.mockResolvedValue('unavailable');
      render(<OrganizationIntelligenceScreen />);
      const input = await screen.findByRole('textbox', { name: field });
      fireEvent.change(input, { target: { value: 'Regional office' } });
      fireEvent.click(screen.getByRole('button', { name: save }));

      const message = messages[outcome];
      expect(await screen.findByText(message)).toBeInTheDocument();
      await waitFor(() => expect(mock.announce).toHaveBeenCalledWith(message, { queue: true }));
      expect(mock.rpc.saveChart).toHaveBeenCalledTimes(1);
      if (outcome === 'refused') expect(input).toHaveValue('Regional office');
      if (outcome === 'stale') expect(mock.rpc.loadSnapshot).toHaveBeenCalledTimes(1);
    });
  });

  it('offers both member names as pickers instead of raw member id fields', async () => {
    await openNeuroMap();
    expect(await screen.findByRole('group', { name: 'Source worker' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Target worker' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source worker: Sam Okafor, Committee' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Target worker: Maya Chen, Campaign lead' })).toBeInTheDocument();
    expect(screen.queryByText(/member ID/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /member id/i })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Topic label' })).toBeInTheDocument();
  });

  it('keeps the save disabled with fewer than two distinct picks and saves the picked node ids', async () => {
    await openNeuroMap();
    const saveRelationship = screen.getByRole('button', { name: 'Save working relationship' });
    expect(saveRelationship).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Source worker: Sam Okafor, Committee' }));
    expect(saveRelationship).toBeDisabled();

    // Picking the same member as target still cannot save: the ids must differ.
    fireEvent.click(screen.getByRole('button', { name: 'Target worker: Sam Okafor, Committee' }));
    expect(saveRelationship).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Target worker: Maya Chen, Campaign lead' }));
    expect(saveRelationship).toBeEnabled();
    fireEvent.click(saveRelationship);

    await waitFor(() => expect(mock.rpc.saveRelationship).toHaveBeenCalledTimes(1));
    expect(mock.rpc.saveRelationship).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'advisor', {
      p_id: null,
      p_source_user_id: 'sam',
      p_target_user_id: 'maya',
      p_relationship_kind: 'works_with',
      p_strength: 3,
    });
    // A11Y-UG-MOBILE-ORGANIZATION-AND-ACTION-NOTICES-NOT-ANNOUNCED-20260920: the pill's text is spoken too.
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    await waitFor(() => expect(mock.announce).toHaveBeenCalledWith('Saved.', { queue: true }));
  });

  it('keeps topic progress bound to the picked source member', async () => {
    await openNeuroMap();
    fireEvent.click(screen.getByRole('button', { name: 'Source worker: Sam Okafor, Committee' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Topic label' }), { target: { value: 'Workplace mapping' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save topic progress' }));
    await waitFor(() => expect(mock.rpc.saveTopic).toHaveBeenCalledTimes(1));
    expect(mock.rpc.saveTopic).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'advisor', {
      p_member_user_id: 'sam',
      p_topic_key: 'workplace_mapping',
      p_topic_label: 'Workplace mapping',
      p_progress_state: 'introduced',
      p_progress: 0,
    });
  });

  it('clears a picked member that a snapshot refresh removes and disables the save', async () => {
    mock.rpc.loadSnapshot
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce({ ...snapshot, relationshipNodes: [snapshot.relationshipNodes[0]] });
    await openNeuroMap();
    fireEvent.click(screen.getByRole('button', { name: 'Source worker: Sam Okafor, Committee' }));
    fireEvent.click(screen.getByRole('button', { name: 'Target worker: Maya Chen, Campaign lead' }));
    const saveRelationship = screen.getByRole('button', { name: 'Save working relationship' });
    expect(saveRelationship).toBeEnabled();

    // A topic save refreshes the snapshot; Maya is no longer an active member.
    fireEvent.change(screen.getByRole('textbox', { name: 'Topic label' }), { target: { value: 'Workplace mapping' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save topic progress' }));
    await waitFor(() => expect(mock.rpc.loadSnapshot).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Target worker: Maya Chen, Campaign lead' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Save working relationship' })).toBeDisabled();
    expect(mock.rpc.saveRelationship).not.toHaveBeenCalled();
  });

  it('disambiguates members who share a full name with role and chapter context', async () => {
    mock.rpc.loadSnapshot.mockResolvedValue({
      ...snapshot,
      chartNodes: [
        { id: 'ch-north-node', chartKind: 'union', nodeKind: 'chapter', chapterId: 'ch-north', label: 'North Shore Campaign', sortOrder: 0 },
        { id: 'ch-south-node', chartKind: 'union', nodeKind: 'chapter', chapterId: 'ch-south', label: 'South Valley Campaign', sortOrder: 1 },
      ],
      relationshipNodes: [
        { id: 'jordan-north', label: 'Jordan Lee', chapterId: 'ch-north', roleLabel: 'Committee' },
        { id: 'jordan-south', label: 'Jordan Lee', chapterId: 'ch-south', roleLabel: 'Organizer' },
      ],
    });
    await openNeuroMap();
    expect(screen.getByRole('button', { name: 'Source worker: Jordan Lee, Committee · North Shore Campaign' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source worker: Jordan Lee, Organizer · South Valley Campaign' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Source worker: Jordan Lee, Committee · North Shore Campaign' }));
    fireEvent.click(screen.getByRole('button', { name: 'Target worker: Jordan Lee, Organizer · South Valley Campaign' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save working relationship' }));
    await waitFor(() => expect(mock.rpc.saveRelationship).toHaveBeenCalledTimes(1));
    expect(mock.rpc.saveRelationship).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'advisor', expect.objectContaining({
      p_source_user_id: 'jordan-north',
      p_target_user_id: 'jordan-south',
    }));
  });

  it('keeps the picker usable with a roster far larger than any scroll surface', async () => {
    const many = Array.from({ length: 200 }, (_, index) => ({ id: `m-${index}`, label: `Worker ${index}`, roleLabel: 'Worker' }));
    mock.rpc.loadSnapshot.mockResolvedValue({ ...snapshot, relationshipNodes: many });
    await openNeuroMap();
    expect(screen.getByRole('textbox', { name: 'Search Source worker' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source worker: Worker 0, Worker' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Source worker: Worker 199, Worker' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search Source worker' }), { target: { value: 'Worker 199' } });
    fireEvent.click(screen.getByRole('button', { name: 'Source worker: Worker 199, Worker' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search Source worker' }), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Source worker: Worker 199, Worker' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Target worker: Worker 0, Worker' }));
    expect(screen.getByRole('button', { name: 'Save working relationship' })).toBeEnabled();
  });

  it('disambiguates same-name same-role members in the same chapter', async () => {
    mock.rpc.loadSnapshot.mockResolvedValue({
      ...snapshot,
      chartNodes: [
        { id: 'ch-north-node', chartKind: 'union', nodeKind: 'chapter', chapterId: 'ch-north', label: 'North Shore Campaign', sortOrder: 0 },
      ],
      relationshipNodes: [
        { id: 'jordan-bbb', label: 'Jordan Lee', chapterId: 'ch-north', roleLabel: 'Committee' },
        { id: 'jordan-aaa', label: 'Jordan Lee', chapterId: 'ch-north', roleLabel: 'Committee' },
      ],
    });
    await openNeuroMap();
    expect(screen.getByRole('button', { name: 'Source worker: Jordan Lee, Committee · North Shore Campaign · 2 of 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source worker: Jordan Lee, Committee · North Shore Campaign · 1 of 2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Source worker: Jordan Lee, Committee · North Shore Campaign · 1 of 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Target worker: Jordan Lee, Committee · North Shore Campaign · 2 of 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save working relationship' }));
    await waitFor(() => expect(mock.rpc.saveRelationship).toHaveBeenCalledTimes(1));
    expect(mock.rpc.saveRelationship).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), 'advisor', expect.objectContaining({
      p_source_user_id: 'jordan-aaa',
      p_target_user_id: 'jordan-bbb',
    }));
  });

  it('shows web-editor guidance instead of the picker when no members are on the map', async () => {
    mock.rpc.loadSnapshot.mockResolvedValue({ ...snapshot, relationshipNodes: [] });
    await openNeuroMap();
    expect(screen.queryByRole('group', { name: 'Source worker' })).not.toBeInTheDocument();
    expect(screen.getByText(/web editor, which is the supported path/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save working relationship' })).not.toBeInTheDocument();
  });
});

describe('OptionPicker search visibility', () => {
  function Harness({ options, language = 'en', label = 'Source member' }) {
    const [value, setValue] = useState('');
    return <OptionPicker label={label} value={value} options={options} onChange={setValue} t={nativeUiText(language)} />;
  }

  it('names the search and the shortened list in Spanish (#15531)', () => {
    const large = Array.from({ length: 51 }, (_, index) => ({ id: `m-${index}`, label: `Persona ${index}` }));
    render(<Harness options={large} language="es" label="Miembro de origen" />);
    expect(screen.getByRole('textbox', { name: 'Buscar: Miembro de origen' })).toBeInTheDocument();
    expect(screen.getByText('Se muestran 50 de 51. Sigue escribiendo para limitar la lista.')).toBeInTheDocument();
  });

  it('clears a leftover query when a snapshot refresh drops the roster under the cap', () => {
    const large = Array.from({ length: 51 }, (_, index) => ({ id: `m-${index}`, label: `Worker ${index}` }));
    const { rerender } = render(<Harness options={large} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Search Source member' }), { target: { value: 'zzzz' } });
    expect(screen.queryByRole('button', { name: 'Source member: Worker 0' })).not.toBeInTheDocument();
    rerender(<Harness options={large.slice(0, 50)} />);
    expect(screen.queryByRole('textbox', { name: 'Search Source member' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source member: Worker 0' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source member: Worker 49' })).toBeInTheDocument();
  });
});

// #15147: a return to the foreground re-checks the session, and FeatureScreen's
// gate unmounts the screen until it is back. The feature route keeps the
// unsent drafts (apps/mobile/src/lib/keptDrafts.ts); this host plays the route.
function ResumeHost({ shown, scope = 'scope-1' }) {
  // The signed-in mode comes from the app state, as FeatureScreen reads it; a
  // re-check is the booting mode, while the gate has the screen unmounted.
  const { mode } = useApp();
  const kept = useKeptDrafts('staff-1', shown ? mode : 'booting', shown ? scope : null);
  return <KeptDraftsContext.Provider value={kept}>{shown ? <OrganizationIntelligenceScreen /> : null}</KeptDraftsContext.Provider>;
}

describe('native Organization map drafts through a return to the foreground (#15147)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.language = 'en';
    mock.rpc.check.mockResolvedValue('current');
    mock.rpc.loadSnapshot.mockResolvedValue(snapshot);
    mock.rpc.saveChart.mockResolvedValue(undefined);
  });

  it('brings an unsent node label back for the same member in the same scope, and not in another', async () => {
    const { rerender } = render(<ResumeHost shown />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Label' }), { target: { value: 'Regional office' } });
    rerender(<ResumeHost shown={false} />);
    expect(screen.queryByRole('textbox', { name: 'Label' })).toBeNull();
    rerender(<ResumeHost shown />);
    expect(await screen.findByRole('textbox', { name: 'Label' })).toHaveValue('Regional office');
    rerender(<ResumeHost shown={false} scope="scope-2" />);
    rerender(<ResumeHost shown scope="scope-2" />);
    expect(await screen.findByRole('textbox', { name: 'Label' })).toHaveValue('');
  });

  it('brings the relationship picks and topic back once the members have loaded again', async () => {
    const { rerender } = render(<ResumeHost shown />);
    fireEvent.click(await screen.findByRole('button', { name: 'Neuro Map' }));
    fireEvent.click(screen.getByRole('button', { name: 'Source worker: Sam Okafor, Committee' }));
    fireEvent.click(screen.getByRole('button', { name: 'Target worker: Maya Chen, Campaign lead' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Topic label' }), { target: { value: 'Workplace mapping' } });
    rerender(<ResumeHost shown={false} />);
    rerender(<ResumeHost shown />);
    fireEvent.click(await screen.findByRole('button', { name: 'Neuro Map' }));
    expect(await screen.findByRole('textbox', { name: 'Topic label' })).toHaveValue('Workplace mapping');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save working relationship' })).toBeEnabled());
  });

  it('does not bring back a label whose save is still in flight', async () => {
    let finish;
    mock.rpc.saveChart.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const { rerender } = render(<ResumeHost shown />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Label' }), { target: { value: 'Regional office' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save agency node' }));
    await waitFor(() => expect(mock.rpc.saveChart).toHaveBeenCalled());
    rerender(<ResumeHost shown={false} />);
    rerender(<ResumeHost shown />);
    expect(await screen.findByRole('textbox', { name: 'Label' })).toHaveValue('');
    finish(undefined);
    rerender(<ResumeHost shown={false} />);
    rerender(<ResumeHost shown />);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Label' })).toHaveValue(''));
  });
});
