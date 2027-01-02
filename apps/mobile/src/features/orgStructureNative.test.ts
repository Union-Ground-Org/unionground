// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { act, createElement, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PREVIEW_STEWARD_ROSTER } from '../data/preview';
import { canOpenFeature, canOpenPreviewFeature, FEATURE_KEYS, FEATURE_TITLES, isStaffOnlyFeatureKey } from '../lib/featureCatalog';
import { parseAppRoute } from '../lib/routes';
import * as appProvider from '../state/AppProvider';
import { getExposed, press, render, type } from '../testing/reactNativeStandIn';
import { minimumTouchTarget, resolveTheme } from '../theme/tokens';
import { OrgStructureScreen } from './OrgStructureScreen';

const fixture = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  organizationID: null as string | null,
  chapterID: 'west' as string | null,
  restricted: false,
  session: null as Session | null,
  rpc: vi.fn<(name: string) => Promise<{ data: unknown; error: null }>>(),
  load: vi.fn<() => Promise<unknown>>(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({}) }));
vi.mock('expo-blur', () => ({ BlurView: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated' }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground') }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-native-screens/experimental', () => ({
  ScrollViewMarker: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../services/memberOrgPort', () => ({
  memberOrgPort: { loadOrganizationStructure: fixture.load },
}));
vi.mock('../services/supabase', () => ({
  createCapturedSessionRpcClient: () => ({ rpc: fixture.rpc }),
}));

const readFixtureApp = appProvider.useApp;
vi.spyOn(appProvider, 'useApp').mockImplementation(() => ({
  ...readFixtureApp(), memberLanguage: fixture.language,
  session: fixture.session,
  sessionRestricted: fixture.restricted,
  organizationID: fixture.organizationID,
  chapterMemberships: [],
  confirmedMembershipScope: fixture.organizationID ? [{ organizationID: fixture.organizationID, chapterID: fixture.chapterID }] : null,
}));

let nextSession = 0;
beforeEach(() => {
  fixture.language = 'en';
  fixture.organizationID = null;
  fixture.chapterID = 'west';
  fixture.restricted = false;
  fixture.session = {
    access_token: `test-session-${++nextSession}`, refresh_token: 'test-refresh', token_type: 'bearer', expires_in: 600,
    user: { id: 'test-member', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-01-01T00:00:00Z' },
  };
  fixture.rpc.mockReset().mockResolvedValue({ data: { organizationId: 'org-1', labelOverrides: { 'term.chapter': '  Shop  ' } }, error: null });
  fixture.load.mockReset().mockResolvedValue({
    charts: [{
      chartKind: 'union',
      nodes: [
        { id: 'chair', label: 'Campaign chair', sortOrder: 1, badge: 'North campaign' },
        { id: 'treasurer', label: 'Treasurer', sortOrder: 2 },
      ],
    }],
  });
});

const source = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const manifest = JSON.parse(source('../../lovable-coverage-manifest.json')) as {
  featureKeys: string[];
  featureAccessGroups: { id: string; keys: string[] }[];
  featureReviewGroups: { id: string; keys: string[] }[];
};

function setChapterChart(organizationId = 'org-1') {
  fixture.organizationID = 'org-1';
  fixture.load.mockResolvedValue({
    organizationId, chapterId: 'west',
    charts: [{ chartKind: 'union', nodes: [{ id: 'west', nodeKind: 'chapter', label: 'West Campaign', seatStatus: 'confirmed' }] }],
  });
}

describe('worker org structure destination (REQ-UG-MEMBER-ORG-STRUCTURE-VIEW-20260922)', () => {
  it.each<{ language: 'en' | 'es'; organizationId: string; kind: string; help: string }>([
    { language: 'en', organizationId: 'org-1', kind: 'Shop', help: 'your membership and shop include.' },
    { language: 'es', organizationId: 'org-1', kind: 'Campaña', help: 'según tu membresía y tu campaña.' },
    { language: 'en', organizationId: 'other-org', kind: 'Campaign', help: 'your membership and campaign include.' },
  ])('uses $kind in the chart for $language and $organizationId, keeping the stored name', async ({ language, organizationId, kind, help }) => {
    fixture.language = language;
    setChapterChart(organizationId);
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const row = getExposed(screen.container, `West Campaign, ${kind}, ${language === 'es' ? 'nivel' : 'level'} 1`);
      if (kind === 'Shop') expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('get_member_organization_configuration');
      else expect(fixture.rpc).not.toHaveBeenCalled();
      // Without the invisible joiner that keeps "Administrador/a" on one line.
      expect(screen.container.textContent!.replaceAll('\u2060', '')).toContain(help);
      expect(row.textContent).toContain(kind);
      await press(row);
      const detail = getExposed(screen.container, 'West Campaign');
      expect(detail.getAttribute('role')).toBe('heading');
      expect(detail.nextElementSibling?.textContent).toBe(kind);
    } finally {
      await screen.unmount();
    }
  });

  it.each<['en' | 'es', string]>([
    ['en', 'Type unavailable'],
    ['es', 'Tipo no disponible'],
  ])('uses readable copy for an unfamiliar chart node type in %s', async (language, label) => {
    fixture.language = language;
    setChapterChart();
    fixture.load.mockResolvedValue({
      organizationId: 'org-1', chapterId: 'west',
      charts: [{ chartKind: 'union', nodes: [{ id: 'west', nodeKind: 'future_node_type', label: 'West Campaign', seatStatus: 'confirmed' }] }],
    });
    const screen = await render(createElement(OrgStructureScreen));
    try {
      expect.soft(screen.container.textContent).not.toContain('future_node_type');
      const row = getExposed(screen.container, `West Campaign, ${label}, ${language === 'es' ? 'nivel' : 'level'} 1`);
      expect(row.textContent).toContain(label);
      await press(row);
      expect(getExposed(screen.container, 'West Campaign').nextElementSibling?.textContent).toBe(label);
    } finally {
      await screen.unmount();
    }
  });

  it('falls back when configuration carries an invalid organization term', async () => {
    setChapterChart();
    fixture.rpc.mockResolvedValueOnce({ data: { organizationId: 'org-1', labelOverrides: { 'term.chapter': '<Shop>' } }, error: null });
    const screen = await render(createElement(OrgStructureScreen));
    try {
      expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('get_member_organization_configuration');
      expect(getExposed(screen.container, 'West Campaign, Campaign, level 1')).toBeTruthy();
    } finally {
      await screen.unmount();
    }
  });

  it('drops a configured term immediately when the same session becomes restricted', async () => {
    setChapterChart();
    const screen = await render(createElement(OrgStructureScreen));
    try {
      await press(getExposed(screen.container, 'West Campaign, Shop, level 1'));
      fixture.restricted = true;
      await screen.rerender(createElement(OrgStructureScreen));
      expect(getExposed(screen.container, 'West Campaign, Campaign, level 1')).toBeTruthy();
      expect(getExposed(screen.container, 'West Campaign').nextElementSibling?.textContent).toBe('Campaign');
      expect(screen.container.textContent).not.toContain('shop');
      expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('get_member_organization_configuration');
    } finally {
      await screen.unmount();
    }
  });

  it('opens and collapses seat details below the pair of cards', async () => {
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const { container } = screen;
      const chair = getExposed(container, /^Campaign chair,/);
      const treasurer = getExposed(container, /^Treasurer,/);
      expect(chair.getAttribute('aria-expanded')).toBe('false');
      await press(chair);
      const detail = [...container.querySelectorAll('[role="heading"]')]
        .find((heading) => heading.textContent === 'Campaign chair')!;
      expect(container.textContent).toContain('Area: North campaign');
      expect(getExposed(container, /^Campaign chair,/).getAttribute('aria-expanded')).toBe('true');
      expect(treasurer.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      await press(getExposed(container, /^Campaign chair,/));
      expect(container.contains(detail)).toBe(false);
    } finally {
      await screen.unmount();
    }
  });

  it.each<{ language: 'en' | 'es'; title: string; help: string }>([
    { language: 'en', title: 'You need a campaign to see the organization structure.',
      help: 'An organization Admin can publish the chart. Ask them to add a campaign or help you join one.' },
    { language: 'es', title: 'Necesitas una campaña para ver la estructura de la organización.',
      help: 'Quien sea Administrador/a de la organización puede publicar el organigrama. Pídele que cree una campaña o te ayude a unirte a una.' },
  ])('explains confirmed chapterless membership without a chart read in $language', async ({ language, title, help }) => {
    fixture.language = language;
    fixture.organizationID = 'org-1';
    fixture.chapterID = null;
    const screen = await render(createElement(OrgStructureScreen));
    try {
      expect(getExposed(screen.container, title).getAttribute('role')).toBe('heading');
      // Without the invisible joiner that keeps "Administrador/a" on one line.
      expect(screen.container.textContent!.replaceAll('\u2060', '')).toContain(help);
      expect(fixture.load).not.toHaveBeenCalled();

      fixture.chapterID = 'west';
      await screen.rerender(createElement(OrgStructureScreen));
      expect(fixture.load).toHaveBeenCalledOnce();
      expect(screen.container.textContent).toContain('Campaign chair');
      expect(screen.container.textContent).not.toContain(help);
    } finally {
      await screen.unmount();
    }
  });

  it.each<{ language: 'en' | 'es'; help: string }>([
    { language: 'en', help: 'An organization Admin can publish the chart. Meanwhile, ask your campaign officers who your committee contact is.' },
    { language: 'es', help: 'Quien sea Administrador/a de la organización puede publicar el organigrama. Mientras tanto, pregunta a los responsables de tu campaña quién es tu contacto en el comité.' },
  ])('names who publishes an empty chart and who can help in $language', async ({ language, help }) => {
    fixture.language = language;
    fixture.organizationID = 'org-1';
    fixture.load.mockResolvedValueOnce({ organizationId: 'org-1', chapterId: 'west', charts: [] });
    const screen = await render(createElement(OrgStructureScreen));
    try {
      // Without the invisible joiner that keeps "Administrador/a" on one line.
      expect(screen.container.textContent!.replaceAll('\u2060', '')).toContain(help);
    } finally {
      await screen.unmount();
    }
  });

  it.each<{ language: 'en' | 'es'; loadingTitle: string; loadingBody: string; errorTitle: string; recovery: string; retry: string }>([
    { language: 'en', loadingTitle: 'Loading the structure',
      loadingBody: "Getting your organization's structure.",
      errorTitle: 'Your workplace structure could not be loaded',
      recovery: 'Check your connection and try loading the chart again.', retry: 'Try again' },
    { language: 'es', loadingTitle: 'Cargando la estructura',
      loadingBody: 'Buscando la estructura de tu organización.',
      errorTitle: 'No se pudo cargar la estructura de tu lugar de trabajo',
      recovery: 'Revisa tu conexión y vuelve a intentar cargar el organigrama.', retry: 'Reintentar' },
  ])('reports a failed chart read and retries in $language', async ({ language, loadingTitle, loadingBody, errorTitle, recovery, retry }) => {
    fixture.language = language;
    const internalError = 'Internal provider error loading the organization chart.';
    let fail: () => void = () => { throw new Error('The chart has not started loading'); };
    fixture.load.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => reject(new Error(internalError));
    }));
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const { container } = screen;
      expect.soft(container.textContent).toContain(loadingTitle);
      expect.soft(container.textContent).toContain(loadingBody);
      await act(async () => { fail(); });
      expect.soft(container.textContent).toContain(errorTitle);
      expect.soft(container.textContent).toContain(recovery);
      expect.soft(container.textContent).not.toContain(internalError);
      await press(getExposed(container, retry));
      expect(fixture.load).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain('Campaign chair');
    } finally {
      await screen.unmount();
    }
  });

  it('uses Spanish for the chart tabs, seat details and search without changing published labels', async () => {
    fixture.language = 'es';
    fixture.load.mockResolvedValueOnce({
      charts: [
        { chartKind: 'union', nodes: [
          { id: 'chair', label: 'Campaign chair', sortOrder: 1, nodeKind: 'role',
            vacant: true, seatStatus: 'unconfirmed', badge: 'North campaign', sourceLabel: 'Published charter', sourceAsOf: '2026-10-15' },
          { id: 'treasurer', parentId: 'chair', label: 'Treasurer', sortOrder: 2, nodeKind: 'role' },
        ] },
        { chartKind: 'agency', nodes: [{ id: 'director', label: 'Works director', nodeKind: 'role' }] },
      ],
    });
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const { container } = screen;
      await press(getExposed(container, 'Estructura del sindicato'));
      const chair = getExposed(container, 'Campaign chair, Rol, Vacante, Sin confirmar, nivel 1, 1 unidad dentro');
      await press(chair);
      expect(container.textContent).toContain('Área: North campaign');
      expect(container.textContent).toContain('Fuente: Published charter · 15 oct 2026');
      expect(container.textContent).toContain('No se ha publicado una línea de supervisión visible para este puesto.');
      await press(getExposed(container, 'Estructura del empleador'));
      expect(container.textContent).toContain('Works director');
      expect(container.textContent).not.toContain('Campaign chair');
      const search = getExposed(container, 'Buscar en la estructura de la organización');
      expect(search.getAttribute('placeholder')).toBe('Buscar en esta estructura');
      await type(search, 'nonexistent name');
      expect(container.textContent).toContain('No hay resultados para esa búsqueda');
      expect(container.textContent).toContain('Prueba con otro nombre, equipo o puesto.');
    } finally {
      await screen.unmount();
    }
  });

  it('ships as a worker feature screen, not a sixth tab', () => {
    expect(FEATURE_KEYS).toContain('org-structure');
    expect(FEATURE_TITLES['org-structure']).toBe('Workplace structure');
    expect(isStaffOnlyFeatureKey('org-structure')).toBe(false);
    expect(canOpenPreviewFeature('org-structure', 'member')).toBe(true);
    expect(canOpenFeature('authenticated', 'org-structure')).toBe(true);
    expect(parseAppRoute('unionground://feature/org-structure')).toEqual({ kind: 'feature', key: 'org-structure' });
    expect(source('./FeatureScreen.tsx')).toContain('<OrgStructureScreen key={partnerScope} />');
    // Workplace structure stays a pushed feature, outside the five-tab dock.
    const tabs = source('../../app/(tabs)/_layout.tsx');
    expect(tabs).not.toContain('org-structure');
  });

  it('is a listed Union-tab destination', () => {
    const union = source('../../app/(tabs)/campaign.tsx');
    expect(union.match(/href: '\/feature\/org-structure'/g)).toHaveLength(1);
    expect(union).toContain("title: 'Workplace structure'");
  });

  it('is a listed Campaign-tab destination in both preview and live sessions', () => {
    // One destination list serves preview and live sessions alike.
    const campaign = source('../../app/(tabs)/campaign.tsx');
    expect(campaign.match(/href: '\/feature\/org-structure'/g)).toHaveLength(1);
    expect(campaign).toContain("title: 'Workplace structure'");
  });

  it('is registered in the coverage manifest as a worker destination', () => {
    expect(manifest.featureKeys).toContain('org-structure');
    expect(manifest.featureAccessGroups.find((group) => group.id === 'member-and-authorized-session')?.keys)
      .toContain('org-structure');
    expect(manifest.featureReviewGroups.find((group) => group.id === 'member-read-search-and-detail')?.keys)
      .toContain('org-structure');
    // The manifest above is the pinned census.
  });

  it('renders read-only: search, tree, node detail, and no write control', () => {
    const screen = source('./OrgStructureScreen.tsx');
    expect(screen).toContain('<SearchField');
    expect(screen).toContain('buildMemberOrgTree');
    expect(screen).toContain('searchMemberOrgNodes');
    expect(screen).toContain('resolveMemberOrgEdges');
    expect(screen).toContain('<OrgNodeDetail');
    // Read-only means no save path at all, not a hidden one.
    expect(screen).not.toMatch(/save[A-Z]\w*Organization/);
    expect(screen).not.toContain('TransactionalButton');
    expect(screen).not.toContain('get_organization_intelligence_snapshot');
  });

  it('marks vacant seats wherever a node appears and shows the imported provenance', () => {
    const screen = source('./OrgStructureScreen.tsx');
    // Row, accessibility label and detail all go through the vacant marker.
    expect(screen).toContain("node.vacant ? t('Vacant') : null");
    expect(screen.match(/nodeSummary\(node, t, chapterTerm, language\)/g)).toHaveLength(2);
    expect(screen).toContain('const sourceLine = memberOrgSourceLine(charts, locale, regionalFormats);');
    for (const field of ['node.badge', 'node.roleClass', 'node.chipLabel', 'node.reportsToLabel', 'memberOrgNodeSource(node, locale, regionalFormats)']) {
      expect(screen).toContain(field);
    }
    // No identity or contact field exists on the native node to render.
    expect(screen).not.toMatch(/node\.(userID|userId|user_id|email|phone|contacts)\b/);
  });

  it('carries loading, error, empty and unmatched-search states', () => {
    const screen = source('./OrgStructureScreen.tsx');
    // #12797: the short loading line on the shared loading form.
    expect(screen).toContain("title={t('Loading the structure')}");
    expect(screen).toMatch(/<StateMessage\s+loading\s+title=\{t\('Loading the structure'\)\}/);
    expect(screen).toContain('Your workplace structure could not be loaded');
    expect(screen).toContain("<Button label={t('Try again')}");
    expect(screen).toContain('No workplace structure yet');
    expect(screen).toContain('Nothing matches that search');
  });

  it('reads the backend only through the contract port, naming no RPC of its own', () => {
    const screen = source('./OrgStructureScreen.tsx');
    expect(screen).toContain('memberOrgPort.loadOrganizationStructure()');
    expect(screen).not.toContain('supabase');
    expect(screen).not.toMatch(/get_[a-z_]+\(/);
    // Every RPC name lives once, in the constant that quotes the member contract.
    expect(source('../lib/memberOrgContract.ts')).toContain("organizationStructure: 'get_member_organization_structure'");
    expect(source('../services/memberOrgPort.ts')).toContain('loadMobileMemberOrganizationStructure');
    const service = source('../services/supabase.ts');
    expect(service).toContain('MEMBER_ORG_RPC_NAMES.organizationStructure');
    expect(service).toContain('MEMBER_ORG_RPC_NAMES.stewardRoster');
    expect(service).not.toContain("'get_member_organization_structure'");
  });

  it('names every control and keeps native touch targets', () => {
    const screen = source('./OrgStructureScreen.tsx');
    // Record 12818: the chart kinds are the shared section switch, and the
    // chart is the organization map's shared card grid. The switch is drawn
    // through SectionBeside.
    expect(screen).toContain('<SectionBeside');
    expect(source('../components/SectionBeside.tsx')).toContain('<SectionSwitch');
    expect(screen).toContain('<OrganizationChartGrid');
    const sections = source('../components/SectionSwitch.tsx');
    expect(sections).toContain('accessibilityRole="button"');
    expect(sections).toContain('accessibilityState={{ selected: on }}');
    expect(sections).toContain('minHeight: minimumTouchTarget');
    const grid = source('../components/OrganizationChartGrid.tsx');
    expect(grid).toContain('accessibilityRole="button"');
    expect(grid).toContain('accessibilityLabel={spoken}');
    expect(grid).toContain('minHeight: minimumTouchTarget');
    expect(minimumTouchTarget).toBeGreaterThanOrEqual(44);
  });

  it('hardcodes no union or agency name anywhere in the feature', () => {
    for (const file of ['./OrgStructureScreen.tsx', './StewardFinderSheet.tsx', '../lib/memberOrgContract.ts']) {
      const text = source(file);
      expect(text, file).not.toMatch(/\bSEIU\b/i);
      expect(text, file).not.toMatch(/\bLocal\s*\d/i);
      expect(text, file).not.toMatch(/\bDDS\b/);
      expect(text, file).not.toMatch(/\bMassachusetts\b/i);
      expect(text, file).not.toMatch(/\bhttps?:\/\//);
    }
  });
});

// Record 12818: Org structure is
// the organization map's card grid, with search and the seat details kept; item
// 13 A, the chart kinds are equal segments across the width.
describe('Workplace structure as the organization map card grid (record 12818)', () => {
  const nested = {
    charts: [
      { chartKind: 'union', nodes: [
        { id: 'county', label: 'Harbor County', nodeKind: 'organization', sortOrder: 1, seatStatus: 'confirmed' },
        { id: 'health', parentId: 'county', label: 'Health Services', nodeKind: 'division', sortOrder: 1, seatStatus: 'confirmed' },
        { id: 'public-health', parentId: 'health', label: 'Public Health', nodeKind: 'team', sortOrder: 1, seatStatus: 'confirmed' },
        { id: 'clinics', parentId: 'health', label: 'Clinics', nodeKind: 'team', sortOrder: 2, seatStatus: 'confirmed' },
        { id: 'works', parentId: 'county', label: 'Public Works', nodeKind: 'division', sortOrder: 2, seatStatus: 'confirmed' },
        { id: 'roads', parentId: 'works', label: 'Roads and Bridges', nodeKind: 'team', sortOrder: 1, vacant: true, seatStatus: 'confirmed' },
      ] },
    ],
  };
  const withEmployer = { charts: [...nested.charts, { chartKind: 'agency', nodes: [{ id: 'director', label: 'Works director', nodeKind: 'role', seatStatus: 'confirmed' }] }] };
  const LANGUAGES: readonly ('en' | 'es')[] = ['en', 'es'];
  const copy: Record<'en' | 'es', Record<'county' | 'health' | 'publicHealth' | 'roads' | 'up' | 'tapHint' | 'search' | 'clinicsMatch' | 'clinicsWhere' | 'healthMatch' | 'union' | 'employer' | 'unionLabel' | 'employerLabel', string>> = {
    en: {
      county: 'Harbor County, Organization, level 1, 2 units inside',
      health: 'Health Services, Division, level 2, under Harbor County, 2 units inside',
      publicHealth: 'Public Health, Team, level 3, under Health Services',
      roads: 'Roads and Bridges, Team, Vacant, level 3, under Public Works',
      up: 'Up one level', tapHint: 'Tap a card to open its chart.', search: 'Search the organization structure',
      clinicsMatch: 'Clinics, Team, under Health Services', clinicsWhere: 'In Harbor County › Health Services',
      healthMatch: 'Health Services, Division, under Harbor County, 2 units inside',
      union: 'Union structure', employer: 'Employer structure', unionLabel: 'Union', employerLabel: 'Employer',
    },
    es: {
      county: 'Harbor County, Organización, nivel 1, 2 unidades dentro',
      health: 'Health Services, División, nivel 2, debajo de Harbor County, 2 unidades dentro',
      publicHealth: 'Public Health, Equipo, nivel 3, debajo de Health Services',
      roads: 'Roads and Bridges, Equipo, Vacante, nivel 3, debajo de Public Works',
      up: 'Subir un nivel', tapHint: 'Toca una tarjeta para abrir su organigrama.', search: 'Buscar en la estructura de la organización',
      clinicsMatch: 'Clinics, Equipo, debajo de Health Services', clinicsWhere: 'En Harbor County › Health Services',
      healthMatch: 'Health Services, División, debajo de Harbor County, 2 unidades dentro',
      union: 'Estructura del sindicato', employer: 'Estructura del empleador', unionLabel: 'Sindicato', employerLabel: 'Empleador',
    },
  };

  it.each(LANGUAGES)('opens units as cards, keeps a breadcrumb and Up one level, and shows the open unit\'s details in %s', async (language) => {
    fixture.language = language;
    const text = copy[language];
    fixture.load.mockResolvedValueOnce(nested);
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const { container } = screen;
      expect(container.querySelector('[data-testid="org-tree"]')?.textContent).not.toContain('Health Services');
      expect(container.textContent).toContain(text.tapHint);
      await press(getExposed(container, text.county));
      // The open unit's details sit between its breadcrumb controls and its children.
      const up = getExposed(container, text.up);
      expect(up.getAttribute('role')).toBe('button');
      const health = getExposed(container, text.health);
      const heading = [...container.querySelectorAll('[role="heading"]')].find((node) => node.textContent === 'Harbor County')!;
      expect(up.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(heading.compareDocumentPosition(health) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(container.textContent).not.toContain(text.tapHint);
      await press(health);
      expect(container.textContent).toContain('Harbor County › Health Services');
      const team = getExposed(container, text.publicHealth);
      await press(team);
      const detail = container.querySelector('[data-testid="org-node-detail"]')!;
      expect(detail.textContent).toContain('Public Health');
      expect(team.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(detail.compareDocumentPosition(getExposed(container, /^Clinics, /)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      await press(team);
      expect(container.querySelector('[data-testid="org-node-detail"]')).toBeNull();
      expect(container.textContent).not.toContain('Roads and Bridges');
      await press(getExposed(container, text.up));
      await press(getExposed(container, new RegExp(`^Public Works, `)));
      // A vacant seat is marked on its card as well as in its details.
      const roads = getExposed(container, text.roads);
      expect(roads.textContent).toContain(language === 'es' ? 'Vacante' : 'Vacant');
      await press(getExposed(container, text.up));
      await press(getExposed(container, text.up));
      expect(getExposed(container, text.county)).toBeTruthy();
      expect(container.textContent).not.toContain(text.up);
    } finally {
      await screen.unmount();
    }
  });

  it('opens one detail below the tapped pair, including the unpaired final seat', async () => {
    fixture.load.mockResolvedValueOnce({
      charts: [{ chartKind: 'union', nodes: ['First', 'Second', 'Last'].map((label, sortOrder) => ({
        id: label, label, sortOrder, nodeKind: 'role', seatStatus: 'confirmed',
      })) }],
    });
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const { container } = screen;
      const second = getExposed(container, /^Second, /);
      const last = getExposed(container, /^Last, /);
      for (const label of ['First', 'Second', 'Last']) {
        const seat = getExposed(container, `${label}, Role, level 1`);
        await press(seat);
        expect(seat.getAttribute('aria-expanded')).toBe('true');
        const details = container.querySelectorAll('[data-testid="org-node-detail"]');
        expect(details).toHaveLength(1);
        const detail = details[0]!;
        expect(detail.querySelector('[role="heading"]')?.textContent).toBe(label);
        expect(second.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(Boolean(last.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(seat === last);
      }
      await press(last);
      expect(last.getAttribute('aria-expanded')).toBe('false');
      expect(container.querySelector('[data-testid="org-node-detail"]')).toBeNull();
    } finally {
      await screen.unmount();
    }
  });

  it.each(LANGUAGES)('lists search matches with where each sits, and opens a matching unit in %s', async (language) => {
    fixture.language = language;
    const text = copy[language];
    fixture.load.mockResolvedValueOnce(nested);
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const { container } = screen;
      const search = getExposed(container, text.search);
      await type(search, 'public');
      const rows = container.querySelectorAll('[data-testid="org-tree-row"]');
      expect(rows).toHaveLength(2);
      const divider = container.querySelector('[data-testid="org-match-divider"]');
      expect(divider).not.toBeNull();
      expect(rows[0]!.nextElementSibling).toBe(divider);
      expect(divider?.nextElementSibling).toBe(rows[1]);
      expect(rows[1]!.nextElementSibling).toBeNull();
      await press(getExposed(container, /^Public Health, /));
      expect(rows[0]!.nextElementSibling?.getAttribute('data-testid')).toBe('org-node-detail');
      expect(rows[0]!.nextElementSibling?.nextElementSibling).toBe(divider);
      await type(search, 'clinic');
      expect(container.querySelector('[data-testid="org-node-detail"]')).toBeNull();
      expect(container.querySelector('[data-testid="org-match-divider"]')).toBeNull();
      const clinics = getExposed(container, text.clinicsMatch);
      expect(clinics.textContent).toContain(text.clinicsWhere);
      await press(clinics);
      expect([...container.querySelectorAll('[role="heading"]')].some((node) => node.textContent === 'Clinics')).toBe(true);
      await type(search, 'health services');
      expect(container.querySelector('[data-testid="org-node-detail"]')).toBeNull();
      await press(getExposed(container, text.healthMatch));
      // The match opened as a unit: the search is cleared and its own units show.
      expect((getExposed(container, text.search) as HTMLInputElement).value).toBe('');
      expect(getExposed(container, text.publicHealth)).toBeTruthy();
      expect(container.textContent).toContain('Harbor County › Health Services');
    } finally {
      await screen.unmount();
    }
  });

  it.each(LANGUAGES)('switches chart kinds with one equal-segment switch and starts the other chart at its top in %s', async (language) => {
    fixture.language = language;
    const text = copy[language];
    fixture.load.mockResolvedValueOnce(withEmployer);
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const { container } = screen;
      const switcher = container.querySelector('[data-testid="org-structure-kinds"]')!;
      expect(switcher.getAttribute('role')).toBe('tablist');
      // The charts keep the order the read gives them; the first one opens.
      const tabs = [...switcher.querySelectorAll('[role="button"]')];
      expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([text.employer, text.union]);
      expect(tabs.map((tab) => tab.textContent)).toEqual([text.employerLabel, text.unionLabel]);
      expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
      await press(getExposed(container, text.union));
      await press(getExposed(container, text.county));
      await press(getExposed(container, text.employer));
      expect(getExposed(container, text.employer).getAttribute('aria-selected')).toBe('true');
      expect(container.textContent).toContain('Works director');
      expect(container.textContent).not.toContain('Harbor County');
      await press(getExposed(container, text.union));
      expect(getExposed(container, text.county)).toBeTruthy();
      expect(container.textContent).not.toContain(text.up);
    } finally {
      await screen.unmount();
    }
  });
});

describe('Find my committee contact home entry', () => {
  const home = source('../../app/(tabs)/home.tsx');
  const sheet = source('./StewardFinderSheet.tsx');

  it('opens from the authenticated Quick actions', () => {
    expect(home).toContain("key: 'find-steward', label: t(\"Find my committee contact\")");
    // One sheet per home: the demo home and the signed-in home each mount it.
    expect(home.match(/<StewardFinderSheet open=\{stewardFinderOpen\}/g)).toHaveLength(2);
    // The entry adds no new hero.
    expect(home.match(/<Card hero/g)).toHaveLength(1);
  });

  it('routes Contact through the steward-scoped conversation lookup', () => {
    expect(sheet).toContain('nativeStewardContactRoute(dashboard?.conversations ?? [], steward.id, opens)');
    // #15989: a press waits for the unions the member belongs to.
    expect(sheet).toContain('const opens = await stewardUnions.settled();');
    expect(sheet).toContain("router.push(`/conversation/${route.conversationID}` as never)");
    // A selected steward with no thread gets a bound first message, never the
    // generic Messages composer (which starts an unbound thread).
    expect(sheet).not.toContain("router.push('/messages'");
    expect(sheet).toContain("drafts: { [steward.id]: { stewardID: steward.id, draft: '', phase: 'editing', message: null }, ...now?.drafts } }));");
    expect(sheet).toContain('const port = memberOrgPortForSession(session);');
    expect(sheet).toContain('const { writer } = port;');
    expect(sheet).toContain('const { stewardID, draft } = composer;');
    expect(sheet).toContain('startSelectedStewardConversation(port, stewardID, draft, keys.keyFor(draft.trim()))');
    expect(sheet).toContain('router.push(`/conversation/${started.conversationID}` as never);');
  });

  it('carries sending, error, cancel and success states for the first message', () => {
    expect(sheet).toContain("busy={composer.phase === 'sending'}");
    expect(sheet).toContain("disabled={composer.draft.trim() === ''}");
    expect(sheet).toContain('<Text accessibilityRole="alert"');
    expect(sheet).toContain("<Button label={t('Cancel')} variant=\"secondary\" onPress={onCancel} />");
    expect(sheet).toContain("accessibilityLabel={t('First message to {name}', { name: steward.name })}");
    expect(sheet).toContain('maxLength={MEMBER_MESSAGE_MAX_LENGTH}');
    // A reply that lands after Cancel or Close navigates nowhere. A failed one
    // only marks the words it carried (#16042).
    expect(sheet.match(/if \(sendToken\.current !== token\) return;/g)).toHaveLength(3);
    // The new binding is pulled into the inbox so the next Contact reuses it.
    expect(sheet).toContain('await refresh().catch(() => undefined);');
    // The demo has no server binding to make, and says so instead of faking one.
    expect(sheet).toContain('The demo cannot start a conversation with a specific organizer.');
    expect(sheet).not.toContain('startPreviewConversation');
    expect(sheet).not.toContain('startMemberConversation');
    // It must not reach for a thread by position or by counterpart title.
    expect(sheet).not.toContain('conversations[0]');
    expect(sheet).not.toContain("counterpartRole === 'steward'");
  });

  it('offers See org structure from the same card set', () => {
    expect(sheet).toContain("export const ORG_STRUCTURE_ROUTE = '/feature/org-structure';");
    expect(sheet).toContain("accessibilityLabel={t('See org structure')}");
  });

  it('shows an explicit empty state for a campaign with no committee member', () => {
    expect(sheet).toContain('No committee member is assigned to your campaign yet');
  });

  it('shows only opted-in contact affordances and never leaves the app to use them', () => {
    expect(sheet).toContain("steward.contact.email === null ? null : t('Email: {email}'");
    expect(sheet).toContain("steward.contact.phone === null ? null : t('Phone: {phone}'");
    expect(sheet).not.toContain('Linking');
    expect(sheet).not.toMatch(/\btel:/);
    expect(sheet).not.toMatch(/\bmailto:/);
    // The preview roster proves both halves of the opt-in rule, in one chapter.
    expect(PREVIEW_STEWARD_ROSTER).toHaveLength(2);
    expect(PREVIEW_STEWARD_ROSTER[0]?.contact.email).not.toBeNull();
    expect(PREVIEW_STEWARD_ROSTER[1]?.contact).toEqual({ conversation: true, email: null, phone: null });
    expect(PREVIEW_STEWARD_ROSTER.every((steward) => steward.contact.conversation)).toBe(true);
    expect(new Set(PREVIEW_STEWARD_ROSTER.map((steward) => steward.chapterID)).size).toBe(1);
  });

  it('names every control and keeps native touch targets', () => {
    expect(sheet).toContain("accessibilityLabel={t('Contact {name}', { name: steward.name })}");
    expect(sheet).toContain("accessibilityLabel={t('Close Find the committee')}");
    expect(sheet).toContain('accessibilityViewIsModal');
    expect(sheet).toContain('minHeight: minimumTouchTarget');
    expect(sheet).toContain('minWidth: minimumTouchTarget');
  });

  it('carries loading, error and empty states and reads through the contract port', () => {
    expect(sheet).toContain('The committee list is loading');
    expect(sheet).toContain('The committee list could not be loaded');
    expect(sheet).toContain("<Button label={t('Try again')}");
    expect(sheet).toContain('memberOrgPort.loadStewardRoster()');
    expect(sheet).not.toContain('supabase');
    // The roster is read when the sheet opens, not on every Home mount.
    expect(sheet).toContain('useEffect(() => { if (open) void load(); }, [open, load]);');
  });


  it('shows an explicit empty state for a campaign with no organizer', () => {
    expect(sheet).toContain('No committee member is assigned to your campaign yet');
  });
});

// UX-UNIONGROUND-AUDIT-APPS-BOX-INSIDE-BOX-20261207 (#12884), area 3: the chart
// uses one card, not a staircase of bordered cards (ios-member-156,
// ios-steward-228, ios-coordinator-046, ios-advisor-074, ios-vp-082), and an
// opened node shows its facts on that card's one inner tile.
describe('worker org tree on one card', () => {
  it('puts every card in the one chart card and the opened node on its inner tile', async () => {
    fixture.organizationID = 'org-1';
    fixture.load.mockResolvedValue({
      organizationId: 'org-1', chapterId: 'west',
      charts: [{ chartKind: 'union', nodes: [
        { id: 'west', nodeKind: 'chapter', label: 'West Campaign', seatStatus: 'confirmed' },
        { id: 'team', nodeKind: 'team', label: 'Bargaining Team', parentId: 'west', seatStatus: 'confirmed' },
      ] }],
    });
    const screen = await render(createElement(OrgStructureScreen));
    try {
      const cards = screen.container.querySelectorAll('[data-testid="org-tree"]');
      expect(cards).toHaveLength(1);
      const west = getExposed(screen.container, 'West Campaign, Shop, level 1, 1 unit inside');
      expect(cards.item(0).contains(west)).toBe(true);
      await press(west);
      const team = getExposed(screen.container, 'Bargaining Team, Team, level 2, under West Campaign');
      expect(cards.item(0).contains(team)).toBe(true);
      const detail = screen.container.querySelector('[data-testid="org-node-detail"]');
      expect(detail).not.toBeNull();
      expect(cards.item(0).contains(detail)).toBe(true);
      expect(detail?.querySelector('[data-testid="org-tree"]')).toBeNull();
    } finally {
      await screen.unmount();
    }
  });

  // #12829 (ios-member-339, ios-steward-362): the second employer's chart ran
  // on as one more row of the first. In the card grid (record 12818) each
  // top-level organization is its own top card.
  it('shows each top-level organization as its own top card', async () => {
    fixture.organizationID = 'org-1';
    fixture.load.mockResolvedValue({
      organizationId: 'org-1', chapterId: 'west',
      charts: [{ chartKind: 'union', nodes: [
        { id: 'county', nodeKind: 'organization', label: 'County', seatStatus: 'confirmed' },
        { id: 'west', nodeKind: 'chapter', label: 'West Campaign', parentId: 'county', seatStatus: 'confirmed' },
        { id: 'brightwater', nodeKind: 'organization', label: 'Brightwater', seatStatus: 'confirmed' },
      ] }],
    });
    const screen = await render(createElement(OrgStructureScreen));
    try {
      expect(getExposed(screen.container, 'County, Organization, level 1, 1 unit inside')).toBeTruthy();
      expect(getExposed(screen.container, 'Brightwater, Organization, level 1')).toBeTruthy();
      expect(screen.container.textContent).not.toContain('West Campaign');
    } finally {
      await screen.unmount();
    }
  });
});
