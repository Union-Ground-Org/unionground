import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { OrganizationChartGrid, OrganizationUnit } from '../components/OrganizationChartGrid';
import { SectionBeside, useSectionPair } from '../components/SectionBeside';

import { Body, Button, Card, Heading, InnerTile, Screen, SearchField, StateMessage, StatusPill } from '../components/ui';
import { useNativeTabContentInset } from '../lib/chrome';
import {
  buildMemberOrgTree,
  memberOrgChartsWithContent,
  memberOrgNodeSource,
  memberOrgSourceLine,
  normalizeMemberOrgStructure,
  resolveMemberOrgEdges,
  searchMemberOrgNodes,
  type MemberOrgChart,
  type MemberOrgChartKind,
  type MemberOrgNode,
  type MemberOrgStructure,
  type MemberOrgTreeRow,
} from '../lib/memberOrgContract';
import { nativeChapterText, type NativeLanguage, type NativeUiKey, type NativeUiText } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { memberOrgPort } from '../services/memberOrgPort';
import { haptics } from '../services/haptics';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import type { OrganizationChartNode } from '../lib/organizationChartRows';

const CHART_KIND_LABELS: Record<MemberOrgChartKind, { label: NativeUiKey; accessibility: NativeUiKey }> = {
  union: { label: 'Union', accessibility: 'Union structure' },
  agency: { label: 'Employer', accessibility: 'Employer structure' },
};

const NODE_KIND_LABELS: Readonly<Partial<Record<string, NativeUiKey>>> = {
  organization: 'Organization',
  division: 'Division',
  chapter: 'Campaign',
  team: 'Team',
  role: 'Role',
  person: 'Person',
};
const CHAPTER_NAME_SLOT = '\uE000';

function nodeKindLabel(nodeKind: string, t: NativeUiText, chapterTerm: string | undefined, language: NativeLanguage): string {
  const label = Object.hasOwn(NODE_KIND_LABELS, nodeKind) ? NODE_KIND_LABELS[nodeKind] : undefined;
  if (label === 'Campaign' && chapterTerm) return nativeChapterText(t(label), chapterTerm, language);
  return t(label ?? 'Type unavailable');
}

const SEAT_STATUS_LABELS: Record<MemberOrgNode['seatStatus'], NativeUiKey | null> = {
  confirmed: null,
  unconfirmed: 'Unconfirmed',
  unknown: 'Unknown',
  stale: 'Stale',
};

// A vacant, unknown, unconfirmed or stale seat is marked wherever the node
// appears, so it is never read as a confirmed, filled seat.
function nodeSummary(node: MemberOrgNode, t: NativeUiText, chapterTerm: string | undefined, language: NativeLanguage): string[] {
  const status = SEAT_STATUS_LABELS[node.seatStatus];
  return [nodeKindLabel(node.nodeKind, t, chapterTerm, language), node.vacant ? t('Vacant') : null, status ? t(status) : null, node.subtitle]
    .filter((value) => value !== null);
}

// Preview fixture only. Generic structural words and the existing preview cast,
// so the blank-system rule holds: no organization or agency name can ship as a
// default, seed or fixture through this screen.
const PREVIEW_STRUCTURE: MemberOrgStructure = normalizeMemberOrgStructure({
  organizationId: 'preview-organization',
  chapterId: 'wor',
  generatedAt: '2026-09-22T12:00:00Z',
  charts: [
    {
      chartKind: 'agency',
      nodes: [
        { id: 'a-org', parentId: null, chapterId: null, nodeKind: 'organization', label: 'Employer', subtitle: 'The agency that employs this workplace', sortOrder: 0 },
        { id: 'a-division', parentId: 'a-org', chapterId: null, nodeKind: 'division', label: 'Regional operations', subtitle: 'Service delivery region', sortOrder: 1 },
        { id: 'a-role', parentId: 'a-division', chapterId: 'wor', nodeKind: 'role', label: 'Area director', subtitle: 'Seat shown without an occupant', sortOrder: 0, vacant: true, badge: 'Operations', roleClass: 'director', sourceLabel: 'Published chart', sourceAsOf: '2026-09-01' },
      ],
      edges: [],
    },
    {
      chartKind: 'union',
      nodes: [
        { id: 'u-org', parentId: null, chapterId: null, nodeKind: 'organization', label: 'Organizing campaign', subtitle: 'Worker-led organizing', sortOrder: 0 },
        { id: 'u-exec', parentId: 'u-org', chapterId: null, nodeKind: 'team', label: 'Leadership team', subtitle: 'Campaign leaders and at-large seats', sortOrder: 1 },
        { id: 'u-chapter', parentId: 'u-org', chapterId: 'wor', nodeKind: 'chapter', label: 'Your campaign', subtitle: 'The campaign you are part of', sortOrder: 2 },
        { id: 'u-advisor', parentId: 'u-chapter', chapterId: 'wor', nodeKind: 'person', label: 'Avery Nguyen', subtitle: 'Campaign advisor', sortOrder: 0 },
        { id: 'u-steward-1', parentId: 'u-chapter', chapterId: 'wor', nodeKind: 'person', label: 'Sam Okafor', subtitle: 'Committee member', sortOrder: 1 },
        { id: 'u-steward-2', parentId: 'u-chapter', chapterId: 'wor', nodeKind: 'person', label: 'Dana Whitfield', subtitle: 'Committee member', sortOrder: 2 },
      ],
      edges: [
        { id: 'e-1', sourceId: 'u-steward-1', targetId: 'u-advisor', kind: 'reports_to' },
        { id: 'e-2', sourceId: 'u-steward-2', targetId: 'u-advisor', kind: 'reports_to' },
        // Deliberately unresolvable: the target is not an admitted node of this
        // chart, so the chart must omit the edge rather than draw a phantom.
        { id: 'e-3', sourceId: 'u-advisor', targetId: 'u-outside-scope', kind: 'reports_to' },
      ],
    },
  ],
});

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; structure: MemberOrgStructure }
  | { kind: 'error' };

export function OrgStructureScreen() {
  const theme = useTheme();
  const app = useApp();
  const { chapterMemberships, confirmedMembershipScope, mode, sessionRestricted } = app;
  const selection = confirmedMembershipScope?.length === 1 ? confirmedMembershipScope[0] : null;
  const { organizationID, chapterID } = selection ?? {};
  // An organization-only row from the membership read confirms there is no
  // selected chapter. A missing or restricted read does not prove that.
  const needsChapter = mode === 'authenticated' && !sessionRestricted
    && Boolean(organizationID) && organizationID === app.organizationID && chapterID === null;
  const chartRequests = useRequestGeneration(needsChapter);
  const { language, locale, regionalFormats, t } = useNativeUi();
  const bottomInset = useNativeTabContentInset();
  const [query, setQuery] = useState('');
  const [path, setPath] = useState<string[]>([]);
  const [selectedKind, setSelectedKind] = useState<MemberOrgChartKind | null>(null);
  const [selectedNodeID, setSelectedNodeID] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>(
    mode === 'preview' ? { kind: 'ready', structure: PREVIEW_STRUCTURE } : { kind: 'loading' },
  );
  const chapterTerm = useMemberChapterLabel(language === 'en' && !sessionRestricted
    && Boolean(organizationID) && organizationID === app.organizationID
    && state.kind === 'ready' && state.structure.organizationID === organizationID);

  const load = useCallback(async () => {
    if (mode === 'preview') {
      setState({ kind: 'ready', structure: PREVIEW_STRUCTURE });
      return;
    }
    const request = chartRequests.begin();
    setState({ kind: 'loading' });
    if (needsChapter) return;
    try {
      const structure = normalizeMemberOrgStructure(await memberOrgPort.loadOrganizationStructure());
      if (request.isCurrent()) setState({ kind: 'ready', structure });
    } catch {
      if (request.isCurrent()) setState({ kind: 'error' });
    }
    // A change of session mode (a revalidation landing, a sign-in) loads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, needsChapter, chartRequests]);

  useEffect(() => { void load(); }, [load]);

  const charts = state.kind === 'ready' ? memberOrgChartsWithContent(state.structure) : [];
  const activeChart: MemberOrgChart | null = charts.find((chart) => chart.chartKind === selectedKind) ?? charts[0] ?? null;
  const treeRows = useMemo(() => (activeChart ? buildMemberOrgTree(activeChart.nodes) : []), [activeChart]);
  const visibleRows = useMemo(() => searchMemberOrgNodes(treeRows, query), [treeRows, query]);
  const resolvedEdges = useMemo(() => (activeChart ? resolveMemberOrgEdges(activeChart) : []), [activeChart]);
  const forest = useMemo(() => memberOrgChartForest(treeRows), [treeRows]);
  const nodesByID = useMemo(() => new Map(treeRows.map((row) => [row.node.id, row.node])), [treeRows]);
  const parentByID = useMemo(() => memberOrgParents(treeRows), [treeRows]);
  const searching = query.trim() !== '';
  const selectedNode = selectedNodeID === null ? null : nodesByID.get(selectedNodeID) ?? null;
  // The units above a node, from the top of the chart down.
  const ancestorsOf = (id: string): MemberOrgNode[] => {
    const chain: MemberOrgNode[] = [];
    for (let parent = parentByID.get(id); parent; parent = parentByID.get(parent.id)) {
      if (chain.includes(parent)) break;
      chain.unshift(parent);
    }
    return chain;
  };
  const insideLabel = (count: number): string | null => (count === 1 ? t('1 unit inside') : count > 1 ? t('{count} units inside', { count }) : null);
  // A vacant, unknown, unconfirmed or stale seat is marked on its card; a
  // vacancy is a status pill (record 12808, standards 2.8), so the grey line
  // keeps the other facts.
  const describeNode = (node: MemberOrgNode): { facts: string[]; spoken: string[]; badge?: ReactNode } => {
    const summary = nodeSummary(node, t, chapterTerm, language);
    return {
      facts: node.vacant ? summary.filter((value) => value !== t('Vacant')) : summary,
      spoken: summary,
      badge: node.vacant ? <StatusPill label={t('Vacant')} tone="due" /> : undefined,
    };
  };
  const sourceLine = memberOrgSourceLine(charts, locale, regionalFormats);
  const detail = selectedNode ? <OrgNodeDetail node={selectedNode} edges={resolvedEdges} chapterTerm={chapterTerm} /> : null;
  const toggleSeat = (id: string) => setSelectedNodeID((current) => (current === id ? null : id));
  // The full width only when the chart kinds sit beside the chart.
  const sectionPair = useSectionPair();
  const wideLayout = sectionPair !== null && charts.length > 1 && activeChart ? 'full' : 'readable';

  if (needsChapter) {
    return (
      <Screen tabRoot bottomInset={bottomInset}>
        <StateMessage
          compact
          title={t('You need a campaign to see the organization structure.')}
          body={t('An organization Admin can publish the chart. Ask them to add a campaign or help you join one.')}
        />
      </Screen>
    );
  }

  if (state.kind === 'loading') {
    return (
      <Screen tabRoot bottomInset={bottomInset}>
        {/* #12797 (android-member-166, ios-coordinator-044, android-vp-320, android-steward-327): the page's own intro stays in place over the shared loading form, so nothing jumps and no sentence-long headline restates the title. */}
        <Body muted>{nativeChapterText(t('View only. You see the parts of your organization your membership and campaign include.'), chapterTerm, language)}</Body>
        <StateMessage
          loading
          title={t('Loading the structure')}
          body={t("Getting your organization's structure.")}
        />
      </Screen>
    );
  }

  if (state.kind === 'error') {
    return (
      <Screen tabRoot bottomInset={bottomInset}>
        <StateMessage
          title={t('Your workplace structure could not be loaded')}
          body={t('Check your connection and try loading the chart again.')}
          action={<Button label={t('Try again')} onPress={() => { void load(); }} />}
        />
      </Screen>
    );
  }

  if (charts.length === 0) {
    const chapterName = organizationID && state.structure.organizationID === organizationID
      && state.structure.chapterID === chapterID && !sessionRestricted
      ? chapterMemberships.find((membership) => membership.chapterID === state.structure.chapterID
        && membership.organizationID === organizationID)?.name.trim() : null;
    return (
      <Screen tabRoot bottomInset={bottomInset}>
        <StateMessage
          compact
          title={t('No workplace structure yet')}
          body={t('An organization Admin can publish the chart. Meanwhile, ask your campaign officers who your committee contact is.')}
        />
        {chapterName ? <Body>{nativeChapterText(t('Campaign: {chapter}', { chapter: CHAPTER_NAME_SLOT }), chapterTerm, language)
          .replace(CHAPTER_NAME_SLOT, () => chapterName)}</Body> : null}
      </Screen>
    );
  }

  return (
    <Screen tabRoot wideLayout={wideLayout} bottomInset={bottomInset}>
      <Body muted>{nativeChapterText(t('View only. You see the parts of your organization your membership and campaign include.'), chapterTerm, language)}</Body>
      {/* Record 12818: equal segments across the full width. Beside the chart on a wide iPhone. */}
      <SectionBeside
        testID="org-structure-kinds"
        selected={activeChart?.chartKind ?? null}
        onSelect={(kind) => { void haptics.select(); setSelectedKind(kind); setPath([]); setSelectedNodeID(null); }}
        options={charts.map((chart) => ({
          key: chart.chartKind,
          label: t(CHART_KIND_LABELS[chart.chartKind].label),
          accessibilityLabel: t(CHART_KIND_LABELS[chart.chartKind].accessibility),
        }))}
      >
        <SearchField
          value={query}
          onChangeText={(value) => {
            setQuery(value);
            setSelectedNodeID(value.trim() ? null : path.at(-1) ?? null);
          }}
          placeholder={t('Search this structure')}
          accessibilityLabel={t('Search the organization structure')}
        />
        {searching && visibleRows.length === 0 ? (
          <StateMessage
            compact
            title={t('Nothing matches that search')}
            body={t('Try a different name, team, or seat.')}
          />
        ) : (
          // Record 12818: the organization map's card grid (standards 4.1,
          // Organization charts) replaces the indented tree. Details stay
          // beside the selection; matches share one divided list and retain
          // their place in the chart.
          <Card testID="org-tree">
            {searching ? (
              <View>
                {visibleRows.map((row, index) => {
                  const ancestors = ancestorsOf(row.node.id);
                  const where = ancestors.map((node) => node.label);
                  const card = describeNode(row.node);
                  const inside = insideLabel(row.childCount);
                  return (
                    <Fragment key={row.node.id}>
                      {index > 0 ? <View testID="org-match-divider" style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.line }} /> : null}
                      <OrganizationUnit
                        testID="org-tree-row"
                        label={row.node.label}
                        facts={[...card.facts, inside, where.length ? t('In {place}', { place: where.join(' › ') }) : null].flatMap((value) => (value === null ? [] : [value]))}
                        spoken={[row.node.label, ...card.spoken, where.length ? t('under {name}', { name: where.at(-1) ?? '' }) : null, inside].filter((value) => value !== null).join(', ')}
                        badge={card.badge}
                        opens={row.childCount > 0}
                        selected={row.node.id === selectedNodeID}
                        layout="match"
                        onPress={() => {
                          void haptics.select();
                          if (row.childCount > 0) {
                            setQuery('');
                            setPath([...ancestors.map((node) => node.id), row.node.id]);
                            setSelectedNodeID(row.node.id);
                          } else {
                            toggleSeat(row.node.id);
                          }
                        }}
                      />
                      {row.node.id === selectedNodeID ? detail : null}
                    </Fragment>
                  );
                })}
              </View>
            ) : (
              <OrganizationChartGrid
                forest={forest}
                kindLabel={(kind) => nodeKindLabel(kind, t, chapterTerm, language)}
                path={path}
                onPath={(next) => {
                  setPath(next);
                  // Going up shows the details of the unit now open, or none at the top.
                  setSelectedNodeID(next.at(-1) ?? null);
                }}
                describe={(entry) => {
                  const node = nodesByID.get(entry.id);
                  if (!node) return {};
                  const card = describeNode(node);
                  return { facts: card.facts, spoken: card.spoken.slice(1), badge: card.badge };
                }}
                onOpen={() => { void haptics.select(); }}
                onLeaf={(entry) => {
                  void haptics.select();
                  toggleSeat(entry.id);
                }}
                selectedId={selectedNodeID}
                detail={detail}
              />
            )}
          </Card>
        )}
        {sourceLine !== null ? <Body muted>{t('Source: {source}', { source: sourceLine })}</Body> : null}
      </SectionBeside>
    </Screen>
  );
}

function OrgNodeDetail({ node, edges, chapterTerm }: {
  node: MemberOrgNode;
  edges: readonly { source: MemberOrgNode; target: MemberOrgNode }[];
  chapterTerm: string | undefined;
}) {
  // Only edges whose two endpoints are both admitted nodes of this chart reach
  // here, so a reporting line can never be drawn against a phantom.
  const { language, locale, regionalFormats, t } = useNativeUi();
  const source = memberOrgNodeSource(node, locale, regionalFormats);
  const reportsTo = edges.filter((edge) => edge.source.id === node.id).map((edge) => edge.target);
  const directReports = edges.filter((edge) => edge.target.id === node.id).map((edge) => edge.source);
  // The card's one inner tile (standards 2.12): the tree's card already holds it.
  return (
    <InnerTile testID="org-node-detail">
      <Heading level={3}>{node.label}</Heading>
      <Body muted>{nodeSummary(node, t, chapterTerm, language).join(' · ')}</Body>
      {node.badge !== null ? <Body muted>{t('Area: {name}', { name: node.badge })}</Body> : null}
      {node.roleClass !== null ? <Body muted>{t('Role class: {name}', { name: node.roleClass })}</Body> : null}
      {node.chipLabel !== null ? <Body muted>{t('Unit: {name}', { name: node.chipLabel })}</Body> : null}
      {/* The source's free-text reporting line. It is never coerced into an
          edge, so it is shown as what it is. */}
      {node.reportsToLabel !== null ? <Body muted>{t('Listed as reporting to: {name}', { name: node.reportsToLabel })}</Body> : null}
      {source !== null ? <Body muted>{t('Source: {source}', { source })}</Body> : null}
      {reportsTo.length > 0 ? (
        <Body muted>{t('Reports to: {names}', { names: reportsTo.map((entry) => entry.label).join(', ') })}</Body>
      ) : null}
      {directReports.length > 0 ? (
        <Body muted>{t('Reporting to this seat: {names}', { names: directReports.map((entry) => entry.label).join(', ') })}</Body>
      ) : null}
      {reportsTo.length === 0 && directReports.length === 0 ? (
        <Body muted>{t('No reporting line is published for this seat inside what you can see.')}</Body>
      ) : null}
    </InnerTile>
  );
}

// The chart as the card grid's forest, in the tree's order: each node once,
// under the parent the tree placed it under.
function memberOrgChartForest(rows: readonly MemberOrgTreeRow[]): OrganizationChartNode[] {
  type Built = { id: string; label: string; nodeKind: string; children: Built[] };
  const roots: Built[] = [];
  const stack: Built[] = [];
  for (const row of rows) {
    const built: Built = { id: row.node.id, label: row.node.label, nodeKind: row.node.nodeKind, children: [] };
    stack.length = Math.min(stack.length, row.depth);
    const parent = stack.at(-1);
    if (parent) parent.children.push(built);
    else roots.push(built);
    stack.push(built);
  }
  return roots;
}

function memberOrgParents(rows: readonly MemberOrgTreeRow[]): Map<string, MemberOrgNode> {
  const parents = new Map<string, MemberOrgNode>();
  const stack: MemberOrgNode[] = [];
  for (const row of rows) {
    stack.length = Math.min(stack.length, row.depth);
    const parent = stack.at(-1);
    if (parent) parents.set(row.node.id, parent);
    stack.push(row.node);
  }
  return parents;
}
