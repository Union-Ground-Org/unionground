import { withReadDeadline } from '../../lib/readDeadline';
import type { NativeUiKey } from '../../lib/nativeUiCopy';
import { useNativeUi } from '../../lib/useNativeUi';
import { analyticsCaseFigures } from './analyticsCaseFigures';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { manyChipColumns } from '../../lib/lineBreaks';
import { Text } from '../../components/Text';
import { SankeyChart } from '../../components/SankeyChart';
import { buildSankey, sankeyFits, sankeyFloor, type SankeyFlow } from '../../lib/sankeyShared';
import { caseStatusText } from '../../lib/sankeyChartCopy';

import { Body, Button, Card, Heading, InnerTile, Screen, StateMessage, StatusPill } from '../../components/ui';
import { QuarterlySurveyGate } from '../../components/QuarterlySurveyGate';
import { ParetoChart } from '../../components/ParetoChart';
import type { ParetoFigures } from '../../lib/chartKindsShared';
import { useAccessibilityAnnouncementQueue } from '../../lib/announce';
import {
  ANALYTICS_DESK_TABS,
  authorizeAnalyticsAccess,
  composeAnalyticsCore,
  MI1_ANALYTICS_NATIVE_PERSISTENCE,
  paginateAnalyticsLayouts,
  paginateAnalyticsMembers,
  toAnalyticsViewer,
  type NativeOrganizationActor,
} from '../../lib/mi1AnalyticsShared';
import { haptics } from '../../services/haptics';
import { statusStateForLabel } from '../../theme/statusRamp';
import { useTheme } from '../../theme/ThemeProvider';
import { useFittedChips } from '../../components/useFittedChips';
import { spacing } from '../../theme/tokens';
import { typeface } from '../../theme/typeface';
import { mi1Styles as styles } from './mi1Styles';

type AnalyticsSnapshot = Record<string, unknown>;

const ANALYTICS_EN_TAB_PREFIX = 'Analytics: ';
// The English mobile flows check these exact spoken names in app source.
const ANALYTICS_EN_TAB_NAMES: Readonly<Record<string, `${typeof ANALYTICS_EN_TAB_PREFIX}${string}`>> = {
  stats: 'Analytics: Statistics', usage: 'Analytics: Portal usage',
  insights: 'Analytics: Insights', heatmaps: 'Analytics: Heatmaps',
  engagement: 'Analytics: Engagement', attendance: 'Analytics: Attendance',
  health: 'Analytics: Health tree', explorer: 'Analytics: Explorer',
  studio: 'Analytics: Charts studio', chapter_charts: 'Analytics: Campaign charts',
};

const ANALYTICS_ES_TAB_LABELS: Readonly<Record<string, string>> = {
  stats: 'Estadísticas', usage: 'Uso del portal', insights: 'Hallazgos', heatmaps: 'Mapas de calor',
  engagement: 'Participación', attendance: 'Asistencia', health: 'Árbol de salud',
  explorer: 'Explorador', studio: 'Estudio de gráficos', chapter_charts: 'Gráficos de la campaña',
};

const ANALYTICS_SCREEN_COPY = {
  en: {
    intro: 'Organization staff see these totals. Workers see no organization analytics.',
    totals: 'Current totals',
    privacy: 'Totals are grouped, and small groups are hidden, before they appear here.',
    status: { Restricted: 'Restricted', Loading: 'Loading', Unavailable: 'Unavailable', Ready: 'Ready', Unset: 'Unset' },
    noOrg: 'No organization is selected',
    noOrgBody: 'Choose an organization to view its analytics.',
    staffRole: 'This desk needs a staff role',
    staffRoleBody: 'Choose an eligible organization staff role to continue.',
    loading: 'Loading organization analytics',
    loadingBody: 'Preparing the latest totals.',
    unavailable: 'Organization analytics are unavailable',
    unavailableBody: 'The latest analytics didn’t load. No earlier organization data is shown.',
    sessionRequired: 'A live session is required',
    disconnected: 'Analytics are not connected',
    signIn: 'Sign in to view current organization analytics.',
    exportAllowed: 'Protected CSV export is available on the website and expires after 24 hours.',
    exportLimited: 'Export is limited to campaign lead, Admin, and campaign chair grants.',
  },
  es: {
    intro: 'El personal de la organización puede ver estos totales. Los trabajadores no pueden ver la analítica de la organización.',
    totals: 'Totales actuales',
    privacy: 'Antes de mostrar los totales, se agrupan los datos y se ocultan los grupos pequeños.',
    status: { Restricted: 'Restringido', Loading: 'Cargando', Unavailable: 'No disponible', Ready: 'Disponible', Unset: 'Sin configurar' },
    noOrg: 'No hay una organización seleccionada',
    noOrgBody: 'Elige una organización para ver su analítica.',
    staffRole: 'Esta sección requiere un rol de personal',
    staffRoleBody: 'Elige un rol de personal de la organización que tenga acceso para continuar.',
    loading: 'Cargando la analítica de la organización',
    loadingBody: 'Se están preparando los totales más recientes.',
    unavailable: 'La analítica de la organización no está disponible',
    unavailableBody: 'No se pudieron cargar los datos más recientes. No se muestran datos anteriores de la organización.',
    sessionRequired: 'Necesitas una sesión activa',
    disconnected: 'La analítica no está conectada',
    signIn: 'Inicia sesión para ver la analítica actual de la organización.',
    exportAllowed: 'La exportación protegida en CSV está disponible en el sitio web y vence a las 24 horas.',
    exportLimited: 'Solo quienes tienen permisos de líder de campaña, Administrador/a o presidencia de campaña pueden exportar los datos.',
  },
};

function Metric({ label, value }: { label: string; value: unknown }) {
  return (
    <Card>
      <Body muted>{label}</Body>
      <Heading level={3}>{value == null ? '—' : String(value)}</Heading>
    </Card>
  );
}

// Record #12818: the four usage totals are
// stat tiles, two by two, on one card, each a small label over its figure. At
// large text sizes the tiles take one per row so a figure never wraps. Each
// tile is read as one item.
const STAT_TILES_STACK_FONT_SCALE = 1.3;
// Tooling ledger 1520: a total held under the privacy floor reads Hidden with
// its reason, as the website's tile does (2.11); a dash stays for a total that
// did not load.
function StatTiles({ figures }: { figures: { label: string; value: unknown; hidden?: string | null }[] }) {
  const theme = useTheme();
  const { locale } = useNativeUi();
  const stacked = useWindowDimensions().fontScale > STAT_TILES_STACK_FONT_SCALE;
  const shown = (value: unknown) => value == null ? '—' : typeof value === 'number' ? value.toLocaleString(locale) : String(value);
  return (
    <Card>
      <View style={statTileStyles.grid}>
        {figures.map(({ label, value, hidden }) => (
          <InnerTile key={label} style={stacked ? statTileStyles.whole : statTileStyles.half}>
            <View accessible accessibilityLabel={`${label}: ${hidden && value == null ? hidden : shown(value)}`}>
              <Text style={[statTileStyles.label, { color: theme.mutedForeground }]}>{label}</Text>
              {hidden && value == null
                ? <Text style={[statTileStyles.reason, { color: theme.mutedForeground }]}>{hidden}</Text>
                : <Text style={[statTileStyles.figure, { color: theme.foreground }]}>{shown(value)}</Text>}
            </View>
          </InnerTile>
        ))}
      </View>
    </Card>
  );
}

const statTileStyles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  half: { width: '47%', flexGrow: 1 },
  whole: { width: '100%' },
  label: { fontSize: 13, lineHeight: 18, ...typeface.control },
  figure: { fontSize: 28, lineHeight: 34, ...typeface.controlStrong, fontVariant: ['tabular-nums'] },
  reason: { fontSize: 13, lineHeight: 18, ...typeface.control },
});

const PAGINATION_COPY = {
  en: { previous: 'Previous page', next: 'Next page', position: (current: number, total: number) => `Page ${current} of ${total}` },
  es: { previous: 'Página anterior', next: 'Página siguiente', position: (current: number, total: number) => `Página ${current} de ${total}` },
};

function PaginationControls({ page, pageCount, setPage }: {
  page: number;
  pageCount: number;
  setPage: (page: number) => void;
}) {
  const { language, t } = useNativeUi();
  const copy = PAGINATION_COPY[language];
  const pageAnnouncement = (index: number) => copy.position(index + 1, pageCount);
  const queueAnnouncement = useAccessibilityAnnouncementQueue('analytics-pagination');
  if (pageCount <= 1) return null;
  const goToPage = (nextPage: number) => {
    setPage(nextPage);
    queueAnnouncement(pageAnnouncement(nextPage));
  };
  return (
    <View style={styles.stack}>
      <View accessibilityLiveRegion="polite">
        <Body muted>{pageAnnouncement(page)}</Body>
      </View>
      <View style={styles.row}>
        <Button label={copy.previous} variant="secondary" disabled={page === 0} disabledReason={t('This is the first page.')} onPress={() => goToPage(page - 1)} />
        <Button label={copy.next} variant="secondary" disabled={page + 1 >= pageCount} disabledReason={t('This is the last page.')} onPress={() => goToPage(page + 1)} />
      </View>
    </View>
  );
}

const CHART_TYPE_LABELS = new Map<string, NativeUiKey>([
  ['bar', 'Bar'], ['stacked_bar', 'Stacked bar'], ['line', 'Line'], ['area', 'Area'], ['table', 'Table'],
]);
const LAYOUT_SCOPE_LABELS = new Map<string, NativeUiKey>([
  ['personal', 'Personal layout'], ['chapter', 'Campaign'], ['organization', 'Organization'],
]);

function PaginatedLayouts({ layouts, emptyTitle, emptyBody, chapter = false }: {
  layouts: any[];
  emptyTitle: string;
  emptyBody: string;
  chapter?: boolean;
}) {
  const { t } = useNativeUi();
  const [page, setPage] = useState(0);
  const pagination = paginateAnalyticsLayouts(layouts, page);
  if (layouts.length === 0) return <StateMessage title={emptyTitle} body={emptyBody} />;
  return (
    <View style={styles.stack}>
      {pagination.items.map((layout: any) => {
        const chartKey = CHART_TYPE_LABELS.get(layout.spec.chartType);
        const scopeKey = LAYOUT_SCOPE_LABELS.get(layout.scope);
        const chart = chartKey ? t(chartKey) : '—';
        const scope = scopeKey ? t(scopeKey) : '—';
        return <Card key={layout.id}>
          <Heading level={3}>{layout.name}</Heading>
          <Body muted>{chapter ? t('{chart} · shared campaign layout', { chart }) : `${scope} · ${chart}`}</Body>
        </Card>;
      })}
      <PaginationControls page={pagination.page} pageCount={pagination.pageCount} setPage={setPage} />
    </View>
  );
}

const MEMBER_ATTENTION_LABELS = new Map<string, NativeUiKey>([
  ['urgent', 'Urgent'], ['support', 'Needs support'], ['watch', 'Watch'], ['steady', 'Steady'],
]);

const ZERO_PARTICIPATION_NOTE = {
  en: 'With no counted activity, this staff score can still include readiness points. The worker’s own report requires recorded participation and completion of any required quarterly survey.',
  es: 'Sin actividad contabilizada, esta puntuación del personal aún puede incluir puntos de preparación. El reporte de la persona trabajadora requiere participación registrada y completar cualquier encuesta trimestral obligatoria.',
} as const;

function PaginatedMembers({ members }: { members: any[] }) {
  const { language, t } = useNativeUi();
  const [page, setPage] = useState(0);
  const pagination = paginateAnalyticsMembers(members, page);
  if (members.length === 0) {
    return <StateMessage title={t('No worker signals yet')} body={t('The explorer fills in once the organization has workers.')} />;
  }
  return (
    <View style={styles.stack}>
      {pagination.items.map((member: any) => {
        const attention = member.attention ? MEMBER_ATTENTION_LABELS.get(member.attention) : undefined;
        const showReadinessNote = !member.scoreHidden && member.overallScore != null && member.participationScore === 0;
        return <Card key={member.id}>
          <Heading level={3}>{member.name}</Heading>
          <Body muted>{member.chapterName} · {attention ? t(attention) : '—'}</Body>
          <Body>{t('Score {score} · {count} active issues', { score: member.overallScore ?? '—', count: member.activeCases })}</Body>
          {showReadinessNote ? <Body muted>{ZERO_PARTICIPATION_NOTE[language]}</Body> : null}
        </Card>;
      })}
      <PaginationControls page={pagination.page} pageCount={pagination.pageCount} setPage={setPage} />
    </View>
  );
}

// #13175: grievances by issue, the website's Pareto chart from the same figures.
function GrievancesByIssue({ desk }: { desk: { stats: { grievancesByIssue?: ParetoFigures | null } } }) {
  const figures = desk.stats.grievancesByIssue;
  return figures ? <Card><ParetoChart figures={figures} use="grievances" arrivalKey="analytics:grievances-by-issue" /></Card> : null;
}

const CASE_TOTAL_LABELS = {
  en: { resolved: 'Resolved issues', rate: 'Resolution rate' },
  es: { resolved: 'Asuntos resueltos', rate: 'Tasa de resolución' },
};

// #13244: the Sankey chart type, offered because each case type's figures run
// to where its cases stand; the website's Cases tab offers the same choice.
// Beside the Open and Resolved totals a lone hidden flow could be worked out,
// so a chart that would hide any flow is withheld whole (ledger 1573).
function GrievanceFlows({ desk }: { desk: { stats: { grievanceFlows?: SankeyFlow[] | null; overview: { minCohort?: number } } } }) {
  const { language } = useNativeUi();
  const flows = desk.stats.grievanceFlows;
  if (!flows || !sankeyFits(flows)) return null;
  const model = buildSankey(flows.map((flow) => ({ ...flow, to: caseStatusText(flow.to, language) })), { floor: sankeyFloor({ floor: desk.stats.overview.minCohort ?? null }), withholdSmallFlows: true });
  return <Card><SankeyChart model={model} arrivalKey="analytics:issue-status-flows" initialKind="sankey" /></Card>;
}

export function AnalyticsTab({ desk, tab }: { desk: any; tab: (typeof ANALYTICS_DESK_TABS)[number] }) {
  const { t, catalogLabel, language } = useNativeUi();
  if (tab === 'stats') {
    const overview = desk.stats.overview;
    const labels = CASE_TOTAL_LABELS[language];
    // #9533: no number where no group of cases reached the floor; the
    // website's reason instead, and published chapter totals with the
    // website's scope sentence (analyticsCaseFigures).
    const cases = analyticsCaseFigures(overview);
    return (
      <View style={styles.stack}>
        <Metric label={t('Open issues')} value={cases.openCases} />
        <Metric label={labels.resolved} value={cases.resolvedCases} />
        <Metric label={labels.rate} value={cases.resolutionRate} />
        {cases.scope
          ? <Body muted>{t('In {count} of {total} campaigns', cases.scope)}</Body>
          : cases.missing ? <Body muted>{catalogLabel(cases.missing)}</Body> : null}
        <GrievanceFlows desk={desk} />
        <Metric label={t('Campaigns')} value={overview.chapterCount} />
        <GrievancesByIssue desk={desk} />
      </View>
    );
  }
  if (tab === 'usage') {
    const floor: unknown = desk.usage.minCohort;
    const usageHidden = t('Hidden to protect small groups. Shows once at least {count} people are counted.', { count: typeof floor === 'number' && floor > 0 ? floor : 25 });
    return (
      <StatTiles figures={[
        { label: t('Views · 30 days'), value: desk.usage.totalViews, hidden: desk.usage.totalViewsSuppressed === true ? usageHidden : null },
        { label: t('Daily actors'), value: desk.usage.dau, hidden: desk.usage.suppressed?.dau === true ? usageHidden : null },
        { label: t('Weekly actors'), value: desk.usage.wau, hidden: desk.usage.suppressed?.wau === true ? usageHidden : null },
        { label: t('Monthly actors'), value: desk.usage.mau, hidden: desk.usage.suppressed?.mau === true ? usageHidden : null },
      ]} />
    );
  }
  if (tab === 'insights') {
    if (desk.insights.available === false) {
      return <StateMessage title={t('Insights unavailable')} body={t('The current analytics do not include enough comparison data yet.')} />;
    }
    if (!desk.insights.enoughData) {
      return <StateMessage title={t('Comparison hidden for privacy')} body={t('Insights stay hidden until at least 25 observations can be compared safely.')} />;
    }
    return desk.insights.findings.length > 0
      ? desk.insights.findings.map((finding: any) => (
        <Card key={finding.id}>
          <Heading level={3}>{catalogLabel(finding.title)}</Heading>
          <Body>{catalogLabel(finding.description)}</Body>
          <Body muted>{`r = ${finding.r} · n = ${finding.n}`}</Body>
        </Card>
      ))
      : <StateMessage title={t('No strong correlations yet')} body={t('No organization-level relationship cleared the privacy and strength floors.')} />;
  }
  if (tab === 'heatmaps') {
    const grievance = desk.heatmaps.grievance;
    const solidarity = desk.heatmaps.solidarity;
    return (
      <View style={styles.stack}>
        <Metric label={t('Visible issue cells')} value={grievance.cells.filter((cell: any) => !cell.suppressed).length} />
        <Metric label={t('Issue cells hidden for privacy')} value={grievance.suppressedCount} />
        {solidarity.available === false
          ? <StateMessage title={t('Solidarity heatmap unavailable')} body={t('The current analytics do not include solidarity summaries yet.')} />
          : <>
            <Metric label={t('Visible solidarity cells')} value={solidarity.cells.filter((cell: any) => !cell.suppressed).length} />
            <Metric label={t('Solidarity cells hidden for privacy')} value={solidarity.suppressedCount} />
          </>}
      </View>
    );
  }
  if (tab === 'engagement') {
    return desk.engagement.enoughData
      ? (
        <View>
          <Metric label={t('Organization engagement mean')} value={desk.engagement.mean} />
          <Metric label={t('Published campaign cohorts')} value={desk.engagement.chapters.length} />
        </View>
      )
      : <StateMessage title={t('Hidden')} body={t('Hidden to protect a small group.')} />;
  }
  if (tab === 'health') {
    if (desk.workspace?.state !== 'ready') return <StateMessage title={t('Health tree unavailable')} body={t('Worker data for this view isn’t connected yet.')} />;
    return desk.workspace.chapters.length > 0
      ? desk.workspace.chapters.map((chapter: any) => <Card key={chapter.chapterId}>
        <Heading level={3}>{chapter.chapterName}</Heading>
        <Body muted>{chapter.health?.protected ? t('Hidden for privacy') : t('Health {score}', { score: chapter.health?.score ?? '—' })}</Body>
        <Body>{t('{count} authorized worker signals', { count: chapter.members.length })}</Body>
      </Card>)
      : <StateMessage title={t('No campaign health yet')} body={t('Campaign health appears once records exist.')} />;
  }
  if (tab === 'explorer') {
    if (desk.workspace?.state !== 'ready') return <StateMessage title={t('Explorer unavailable')} body={t('Worker data for this view isn’t connected yet.')} />;
    return <PaginatedMembers members={desk.workspace.members} />;
  }
  if (tab === 'studio') {
    if (desk.workspace?.state !== 'ready') return <StateMessage title={t('Charts studio unavailable')} body={t('Saved charts for this view aren’t connected yet.')} />;
    return <PaginatedLayouts key="studio" layouts={desk.workspace.layouts} emptyTitle={t('No saved layouts')} emptyBody={t('Create reusable layouts on the website; saved layouts appear here.')} />;
  }
  if (tab === 'chapter_charts') {
    if (desk.workspace?.state !== 'ready') return <StateMessage title={t('Campaign charts unavailable')} body={t('Saved charts for this view aren’t connected yet.')} />;
    return <PaginatedLayouts key="chapter-charts" layouts={desk.workspace.chapterCharts} emptyTitle={t('No campaign charts')} emptyBody={t('Shared campaign layouts appear after staff save them.')} chapter />;
  }
  if (desk.attendance.available === false) {
    return <StateMessage title={t('Attendance unavailable')} body={t('The current analytics do not include attendance summaries yet.')} />;
  }
  return desk.attendance.enoughData
    ? (
      <View style={styles.stack}>
        <Metric label={t('Meetings · 180 days')} value={desk.attendance.totals.events} />
        <Metric label={t('Check-ins')} value={desk.attendance.totals.suppressed ? t('Hidden') : desk.attendance.totals.checkIns} />
        <Metric label={t('Average per meeting')} value={desk.attendance.totals.suppressed ? t('Hidden') : desk.attendance.totals.averagePerEvent} />
        {/* Tooling ledger 1696: a held total says why (2.11); one small meeting can hold back a large total. */}
        {desk.attendance.totals.suppressed ? <Body muted>{t('Hidden to protect a small group.')}</Body> : null}
      </View>
    )
    : <StateMessage title={t('No attendance yet')} body={t('Attendance analytics stay empty until organization meetings record check-ins.')} />;
}

export function AnalyticsCoreScreen({
  actor,
  loadSnapshot,
  loadWorkspace,
  preview = false,
}: {
  actor: NativeOrganizationActor;
  loadSnapshot?: (() => Promise<AnalyticsSnapshot>) | null;
  loadWorkspace?: (() => Promise<AnalyticsSnapshot>) | null;
  preview?: boolean;
}) {
  const { catalogLabel, language, t } = useNativeUi();
  const copy = ANALYTICS_SCREEN_COPY[language];
  const theme = useTheme();
  // The ten tabs share one text size, at which every word fits its half of the
  // row ("Participació / n" at the largest text size).
  const tabLabels = ANALYTICS_DESK_TABS.map((item) => (language === 'es' ? ANALYTICS_ES_TAB_LABELS[item]
    : ANALYTICS_EN_TAB_NAMES[item]?.slice(ANALYTICS_EN_TAB_PREFIX.length)) ?? '');
  const tabChips = useFittedChips(tabLabels, manyChipColumns(ANALYTICS_DESK_TABS), {
    gap: spacing.sm, padding: styles.chip.paddingHorizontal, fontSize: styles.chipText.fontSize, lineHeight: styles.chipText.lineHeight,
  });
  const viewer = useMemo(() => toAnalyticsViewer(actor), [actor]);
  const gate = authorizeAnalyticsAccess(viewer);
  const [tab, setTab] = useState<(typeof ANALYTICS_DESK_TABS)[number]>('stats');
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null);
  const [workspace, setWorkspace] = useState<AnalyticsSnapshot | null>(null);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const loadPending = useRef(false);

  useEffect(() => {
    if (!gate.ok || !loadSnapshot) {
      loadPending.current = false;
      setRefreshing(false);
      setSnapshot(null);
      setWorkspace(null);
      setLoadState('idle');
      return undefined;
    }
    let active = true;
    loadPending.current = true;
    setLoadState('loading');
    void withReadDeadline(Promise.all([loadSnapshot(), loadWorkspace ? loadWorkspace() : Promise.resolve(null)])).then(([next, nextWorkspace]) => {
      if (!active) return;
      setSnapshot(next);
      setWorkspace(nextWorkspace);
      setLoadState('ready');
    }).catch(() => {
      if (!active) return;
      setSnapshot(null);
      setWorkspace(null);
      setLoadState('error');
    }).finally(() => {
      if (!active) return;
      loadPending.current = false;
      setRefreshing(false);
    });
    return () => { active = false; };
  }, [attempt, gate.ok, loadSnapshot, loadWorkspace, viewer.organizationId]);

  function refreshAnalytics() {
    if (loadPending.current) return;
    loadPending.current = true;
    setRefreshing(true);
    setAttempt((value) => value + 1);
  }

  const desk = useMemo(() => composeAnalyticsCore({ snapshot: snapshot as any, workspace: workspace as any, viewer }), [snapshot, workspace, viewer]);
  const status = !gate.ok ? 'Restricted'
    : loadState === 'loading' ? 'Loading'
      : loadState === 'error' ? 'Unavailable'
        : desk.state === 'ready' ? 'Ready' : 'Unset';

  return (
    <Screen>
      <Heading>{catalogLabel('Organization analytics')}</Heading>
      <Body muted>{copy.intro}</Body>
      {preview ? <StatusPill label="Sample data" /> : null}
      <Body muted>Organization staff see these totals. Workers see no organization analytics.</Body>
      <QuarterlySurveyGate>
      <Card>
        <View style={[styles.row, statusBelow]}>
          <Heading level={3}>{copy.totals}</Heading>
          <StatusPill label={copy.status[status]} state={statusStateForLabel(status)} />
        </View>
        <Body muted>{copy.privacy}</Body>
      </Card>
      {!gate.ok ? (
        <StateMessage
          title={gate.reason === 'no_organization' ? copy.noOrg : copy.staffRole}
          body={gate.reason === 'no_organization' ? copy.noOrgBody : copy.staffRoleBody}
        />
      ) : null}
      {gate.ok && loadState === 'loading' ? (
        <StateMessage loading title={copy.loading} body={copy.loadingBody} />
      ) : null}
      {gate.ok && loadState === 'error' ? (
        <StateMessage title={copy.unavailable} body={copy.unavailableBody}
          action={<Button label={t('Try again')} variant="secondary" onPress={refreshAnalytics} />} />
      ) : null}
      {gate.ok && loadState === 'idle' ? (
        <StateMessage
          title={MI1_ANALYTICS_NATIVE_PERSISTENCE.analyticsSnapshot ? copy.sessionRequired : copy.disconnected}
          body={copy.signIn}
        />
      ) : null}
      {gate.ok && loadState === 'ready' && desk.state === 'ready' ? <View style={styles.wrap} onLayout={tabChips.onLayout}>
        {ANALYTICS_DESK_TABS.map((item, index, tabs) => {
          const tabCell = analyticsTabCell(tabs);
          const englishName = ANALYTICS_EN_TAB_NAMES[item];
          const label = tabLabels[index];
          const accessibleLabel = language === 'es' ? `Analítica: ${label}` : englishName;
          return (
            <Pressable
              key={item}
              accessibilityRole="button"
              accessibilityLabel={accessibleLabel}
              accessibilityState={{ selected: tab === item }}
              onPress={() => { setTab(item); void haptics.select(); }}
              style={({ pressed }) => [styles.chip, tabCell, {
                backgroundColor: tab === item ? theme.primary : theme.secondary,
                opacity: pressed ? 0.82 : 1,
              }]}
            >
              <Text allowFontScaling={tabChips.allowFontScaling} style={[styles.chipText, tabChips.fitted, tabCell ? { textAlign: 'center' } : null, { color: tab === item ? theme.primaryForeground : theme.secondaryForeground }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View> : null}
      {gate.ok && loadState === 'ready' && desk.state === 'ready' ? (
        <View>
          <AnalyticsTab desk={desk} tab={tab} />
          <Body muted>{desk.exportAllowed ? copy.exportAllowed : copy.exportLimited}</Body>
        </View>
      ) : null}
      {gate.ok && (refreshing || (loadState === 'ready' && desk.state !== 'ready')) ? (
        <View>
          {refreshing ? null : (
            <StateMessage
              title={t(desk.state === 'unauthorized' ? 'Analytics authorization changed' : 'Analytics are not ready')}
              body={t('Refresh after your organization access and two-step verification are current. No earlier totals are shown.')}
            />
          )}
          <Button label={t('Refresh')} variant="secondary" onPress={refreshAnalytics} busy={refreshing} />
        </View>
      ) : null}
      </QuarterlySurveyGate>
    </Screen>
  );
}

// Record 12874, area 10 (ios-steward-016, ios-coordinator-060, ios-vp-026):
// the ten tabs are a grid two to a row instead of three ragged rows of chips.
function analyticsTabCell(tabs: readonly string[]): ViewStyle | null {
  return manyChipColumns(tabs) === null ? null : { flexGrow: 1, width: '48%', paddingVertical: spacing.xs };
}

// A status with no room beside its title takes the next line; at large text it ran off the card.
const statusBelow: ViewStyle = { flexWrap: 'wrap' };
