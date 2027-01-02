import { useBusinessDraftState } from '../../lib/useBusinessDraftState';
import { parseString, useKeptDraftState, useKeptDraftsHold } from '../../lib/keptDrafts';
import { useBusinessOperation, useBusinessSubjectState } from '../../lib/useBusinessWriter';
import { checkBusinessContinuation, settleBusinessWrite } from '../../lib/businessWriteContinuation';
import { useNativeUi } from '../../lib/useNativeUi';
import { deviceCalendarDay } from '../../lib/evidenceTimestamp';
import type { NativeUiKey, NativeUiText } from '../../lib/nativeUiCopy';
import { useBusinessRequests, useBusinessWriter, useBusinessState } from '../../lib/useBusinessWriter';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Share, View } from 'react-native';
import { captureShare } from '../../lib/coveredShares';
import { usePageInFront } from '../../lib/outcomeAnnouncement';
import { useSpokenResult, type PlainSentence } from '../../lib/spokenResult';
import { resumeDraftReadsConfirmed } from '../../lib/resumeDraftOwnership';
import { Text, TextInput } from '../../components/Text';

import { buildMemberPickerOptions, type RelationshipMemberNode } from '../../components/optionPickerFilter';
import { BottomSheet } from '../../components/BottomSheet';
import { DateTimeField } from '../../components/DateTimeField';
import { Body, Button, Card, Group, GroupRow, Heading, InnerTile, OptionPicker, Screen, StateMessage, StatusPill } from '../../components/ui';
import {
  applyPreviewCollectiveActionJoin,
  buildDigitalActionParticipantCsv,
  canViewCollectiveActionGoalBreakdown,
  composeCollectiveActions,
  composeOrganizationIntelligence,
  DIGITAL_ACTION_KINDS,
  DIGITAL_ACTION_STATUSES,
  DIGITAL_ACTION_PARTICIPATION_KINDS,
  ORGANIZATION_INTELLIGENCE_STAFF_HATS,
  participationKindForAction,
  type OrganizationIntelligenceActor,
} from '../../lib/mi1OrganizationShared';
import {
  loadMobileCollectiveActions,
  loadMobileCollectiveActionGoalBreakdown,
  loadMobileOrganizationIntelligenceSnapshot,
  requestMobileCollectiveActionExport,
  saveMobileCollectiveAction,
  saveMobileOrganizationChartNode,
  saveMobileOrganizationRelationship,
  saveMobileOrganizationTimelineEvent,
  saveMobileOrganizationTopicProgress,
  toggleMobileCollectiveActionParticipation,
} from '../../services/supabase';
import { useMemberSwitchRead } from '../../services/memberSwitches';
import { NEURO_MAP_SWITCH_KEY } from './neuroMapSwitch';
import { useApp } from '../../state/AppProvider';
import { explicitLiveStaffHat } from '../../lib/hatFunctions';
import { useTheme } from '../../theme/ThemeProvider';
import { pulsePalette } from '../../theme/pulsePalette';
import { statusStateForLabel } from '../../theme/statusRamp';
import { mi1Styles as styles } from './mi1Styles';
import { organizationChartForest, type OrganizationChartNode } from '../../lib/organizationChartRows';
import { OrganizationChartGrid } from '../../components/OrganizationChartGrid';
import { SectionBeside, useSectionPair } from '../../components/SectionBeside';
import { spacing } from '../../theme/tokens';
import { COLLECTIVE_ACTION_GOAL_MAX, collectiveActionGoalSave, normalizeCollectiveActionGoalBreakdown, parseCollectiveActionGoal, type CollectiveActionGoalBreakdown as GoalBreakdownValue } from '../../lib/collectiveActionGoal';
import { nativeConnectionCopy } from '../../lib/connectionSuggestionsShared';
import { ConnectionSuggestionsPanel } from './ConnectionSuggestionsPanel';
import { useMemberOrganizationCurrency } from '../../services/memberSwitches';
import { formatMoney } from '../../../../../src/lib/money.js';
import { formatZoneInstant } from '../../../../../src/lib/zoneTime.js';
import { DIGITAL_ACTION_EXPORT_ROW_LIMIT } from '../../../../../src/features/organizationIntelligence/contract.js';
import { QA_RETALIATION_GUIDE_NATIVE_ROUTE } from '../../../../../src/features/qa/retaliationGuide.js';
import { useSessionViewerTimeZone } from '../../lib/useSessionViewerTimeZone';

type Snapshot = Record<string, unknown>;
type LoadState = 'loading' | 'ready' | 'error';
type CollectiveActionRow = {
  id: string;
  kind: string;
  status: string;
  title: string;
  summary: string;
  participantCount: number | null;
  targetCount: number;
  strengthPercent: number | null;
  viewerParticipation: string | null;
  viewerCanEdit?: boolean;
  // #9166: false when the join refuses this caller (another chapter's action).
  viewerCanJoin?: boolean;
  chapterId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
};

const previewOrganization = 'preview-organization-intelligence';
// REQ-UG-NEURO-MAP-ORGANIZATION-SWITCH-20261112: the organization
// switch for the Neuro Map tab. Default on, and on in the offline preview; the
// server also withholds the relationship graph when it is off.
export { NEURO_MAP_SWITCH_KEY };
// The server accepts both Join and Withdraw only inside the inclusive window.
function participationWindow(action: CollectiveActionRow, now = Date.now()) {
  if (action.startsAt && Date.parse(action.startsAt) > now) return 'upcoming';
  if (action.endsAt && Date.parse(action.endsAt) < now) return 'ended';
  return 'open';
}

const previewSnapshot: Snapshot = {
  organizationId: previewOrganization,
  generatedAt: '2026-08-28T12:00:00Z',
  chartNodes: [
    { id: 'union', chartKind: 'union', nodeKind: 'organization', label: 'Organizing campaign', sortOrder: 0 },
    { id: 'north', chartKind: 'union', nodeKind: 'chapter', parentId: 'union', label: 'North Shore Committee', subtitle: 'Regional organizing committee', sortOrder: 1 },
    { id: 'agency', chartKind: 'agency', nodeKind: 'organization', label: 'Human Services Agency', sortOrder: 0 },
    { id: 'division', chartKind: 'agency', nodeKind: 'division', parentId: 'agency', label: 'Community Programs', sortOrder: 1 },
  ],
  relationshipNodes: [
    { id: 'sam', label: 'Sam Okafor', roleLabel: 'Committee member' },
    { id: 'maya', label: 'Maya Chen', roleLabel: 'Campaign lead' },
    { id: 'luis', label: 'Luis Rivera', roleLabel: 'Worker organizer' },
  ],
  relationships: [
    { id: 'r1', sourceId: 'sam', targetId: 'maya', kind: 'works_with', strength: 4 },
    { id: 'r2', sourceId: 'sam', targetId: 'luis', kind: 'mentors', strength: 3 },
  ],
  topicProgress: [
    { memberId: 'luis', topicKey: 'workplace_mapping', topicLabel: 'Workplace mapping', state: 'developing', progress: 65 },
  ],
  timeline: [
    { id: 't1', kind: 'leadership_term', title: 'Committee leadership term', effectiveOn: '2024-01-01', endedOn: '2025-12-31' },
    { id: 't2', kind: 'payroll_snapshot', title: 'Annual payroll snapshot', effectiveOn: '2025-07-01', amountCents: 18450000, amountBasis: 'Annual aggregate', sourceLabel: 'Organization-provided payroll file', sourceAsOf: '2025-07-01' },
    { id: 't3', kind: 'leadership_term', title: 'New organizing committee seated', effectiveOn: '2026-03-15' },
  ],
};

const previewActions: Snapshot = {
  organizationId: previewOrganization,
  generatedAt: '2026-08-28T12:00:00Z',
  actions: [
    { id: 'a1', kind: 'petition', status: 'published', title: 'Safe staffing commitment', summary: 'Ask coworkers to support the campaign staffing proposal.', targetCount: 250, participantCount: 168, viewerParticipation: null },
    { id: 'a2', kind: 'rally', status: 'published', title: 'Budget hearing turnout', summary: 'Commit to attending the public budget hearing.', targetCount: 120, participantCount: 74, viewerParticipation: 'attendee' },
    { id: 'a3', kind: 'picket', status: 'closed', title: 'Respect the schedule', summary: 'Past action retained with its final aggregate.', targetCount: 90, participantCount: 91, viewerParticipation: null },
  ],
};

type OrganizationTimelineEvent = {
  id: string;
  kind: string;
  title: string;
  effectiveOn: string;
  amountCents?: number | null;
  amountBasis?: string | null;
  sourceLabel?: string | null;
  sourceAsOf?: string | null;
};

function useOrganizationActor(surface: 'intelligence' | 'actions'): { actor: OrganizationIntelligenceActor; mode: string } {
  const { mode, dashboard, previewHat, authorizedRoles, chapterMemberships, organizationID, organizationRoles } = useApp();
  const selected = chapterMemberships.find((entry) => entry.selected) ?? null;
  const roles = organizationRoles;
  const staffHats = (held: readonly string[]) => held.filter((role) => ORGANIZATION_INTELLIGENCE_STAFF_HATS.includes(role));
  // #9166: on collective actions the one hat the person holds or chose,
  // granted for the selected chapter, is worn too (get_collective_actions
  // answers its chapter scope); an organization-wide hat keeps precedence.
  const selectedHat = mode === 'preview' ? previewHat ?? 'member' : explicitLiveStaffHat(staffHats(roles))
    ?? (surface === 'actions' ? explicitLiveStaffHat(staffHats(authorizedRoles)) : null)
    ?? 'member';
  return { mode, actor: {
    userId: mode === 'preview' ? 'preview-member' : dashboard?.member.id ?? null,
    organizationId: mode === 'preview' ? previewOrganization : organizationID,
    chapterId: mode === 'preview' ? 'preview-chapter' : selected?.chapterID ?? dashboard?.member.chapterID ?? null,
    selectedHat,
    organizationRoles: [...roles],
    membershipStatus: 'active',
    // AppProvider exposes authenticated mode only after sessionNeedsMfa has
    // confirmed that the current session satisfies the required AAL.
    mfaSatisfied: mode === 'authenticated' || mode === 'preview',
  } };
}

function Field({ label, value, onChange, editable, keyboardType, multiline = false }: { label: string; value: string; onChange: (value: string) => void; editable: boolean; keyboardType?: 'default' | 'numeric'; multiline?: boolean }) {
  const theme = useTheme();
  return <View><Text style={[styles.fieldLabel, { color: theme.foreground }]}>{label}</Text><TextInput accessibilityLabel={label} value={value} editable={editable} onChangeText={onChange} keyboardType={keyboardType} multiline={multiline} style={[styles.input, multiline ? styles.multiline : null, { backgroundColor: theme.card, borderColor: theme.border, color: theme.foreground }]} /></View>;
}

function useSnapshot(loader: (() => Promise<Snapshot>) | null) {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const [snapshot, setSnapshot] = useBusinessDraftState<Snapshot | null>(null);
  const [state, setState] = useBusinessDraftState<LoadState>('loading');
  const sequence = useRef(0);
  const retry = useCallback(async () => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const at = ++sequence.current;
    if (!loader) { setState('error'); return; }
    setState('loading');
    try { const value = await loader(); if (at === sequence.current && ticket.isCurrent()) { setSnapshot(value); setState('ready'); return true; } }
    catch { if (at === sequence.current && ticket.isCurrent()) { setSnapshot(null); setState('error'); } }
    return false;
  }, [loader, requests, setState, setSnapshot]);
  useEffect(() => { void retry(); return () => { sequence.current += 1; }; }, [retry]);
  return { snapshot, state, retry, setSnapshot };
}

type OrganizationTopicProgress = {
  memberId: string;
  topicKey: string;
  topicLabel: string;
  progress: number;
  state: 'introduced' | 'developing' | 'ready';
};

type OrganizationRelationship = {
  id: string;
  source: string;
  target: string;
  kind: string;
  strength: number;
};

const ORGANIZATION_MAP_LABELS = {
  chartNode: new Map<string, NativeUiKey>([
    ['organization', 'Organization'],
    ['division', 'Division'],
    ['chapter', 'Campaign'],
    ['team', 'Team'],
    ['role', 'Role'],
    ['person', 'Person'],
  ]),
  relationship: new Map<string, NativeUiKey>([
    ['reports_to', 'Reports to'],
    ['works_with', 'Works with'],
    ['mentors', 'Mentors'],
    ['organizes_with', 'Organizes with'],
    ['trusted_contact', 'Trusted contact'],
  ]),
  topicState: new Map<string, NativeUiKey>([
    ['introduced', 'orgIntel.topicState.introduced'],
    ['developing', 'orgIntel.topicState.developing'],
    ['ready', 'orgIntel.topicState.ready'],
  ]),
  timelineEvent: new Map<string, NativeUiKey>([
    ['leadership_term', 'Leadership term'],
    ['payroll_snapshot', 'Payroll figures'],
  ]),
};

export function OrganizationIntelligenceScreen() {
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  // #9495 (#11278): payroll snapshots are integers in the
  // organization currency's minor unit, as the web timeline saves them.
  const currency = useMemberOrganizationCurrency();
  const writer = useBusinessWriter();
  const { actor, mode } = useOrganizationActor('intelligence');
  const connectionTr = nativeConnectionCopy(language);
  const mapLabel = (field: keyof typeof ORGANIZATION_MAP_LABELS, value: string) => {
    const key = ORGANIZATION_MAP_LABELS[field].get(value);
    return key ? t(key) : language === 'es' ? t('Not available') : 'Unavailable';
  };
  const loader = useMemo(() => mode === 'preview' ? async () => previewSnapshot : mode === 'authenticated' ? () => loadMobileOrganizationIntelligenceSnapshot(actor.selectedHat) : null, [actor.selectedHat, mode]);
  const { snapshot, state, retry } = useSnapshot(loader);
  const model: any = useMemo(() => composeOrganizationIntelligence({ snapshot: snapshot as any, actor } as any), [actor, snapshot]);
  const relationshipEdges: readonly OrganizationRelationship[] = model?.relationships?.edges ?? [];
  const topicProgress: readonly OrganizationTopicProgress[] = model?.relationships?.topics ?? [];
  const timelineEvents: readonly OrganizationTimelineEvent[] = model?.timeline ?? [];
  // Record 12818: the charts the shared card grid draws, typed where they leave the composed model.
  const chartModel: { byKind?: Partial<Record<'agency' | 'union', readonly OrganizationChartNode[]>>; nodes: readonly (OrganizationChartNode & { chartKind: string })[] } = model?.charts ?? { nodes: [] };
  const chapterNameById = useMemo(() => {
    const names = new Map<string, string>();
    const chartNodes: ReadonlyArray<{ nodeKind?: string; chapterId?: string | null; label: string }> = model?.charts?.nodes ?? [];
    for (const node of chartNodes) {
      if (node.nodeKind === 'chapter' && node.chapterId && !names.has(node.chapterId)) names.set(node.chapterId, node.label);
    }
    return names;
  }, [model]);
  // Role + campaign (chart label, else the snapshot campaign id) plus a stable
  // ordinal when that pair still collides, so two active profiles that share
  // full_name, role, and campaign never render as identical rows.
  const memberOptions = useMemo(() => {
    const relationshipNodes: RelationshipMemberNode[] = model?.relationships?.nodes ?? [];
    return buildMemberPickerOptions(relationshipNodes, chapterNameById);
  }, [model, chapterNameById]);
  const [pickedTab, setTab] = useBusinessDraftState<'charts' | 'relationships' | 'timeline' | 'connections'>('charts');
  const [chartPaths, setChartPaths] = useBusinessDraftState<Record<string, string[]>>({});
  const cachedSwitch = useMemberSwitchRead(NEURO_MAP_SWITCH_KEY, true);
  // The snapshot is read on every open, so it wins over the configuration,
  // which is cached per access token and can lag a change to the switch.
  // Signed in, neither the tab nor the subtitle names the Neuro Map until a
  // read says it is on, so nothing shows it while it is held for its release
  // day (BUG-UG-HELD-FEATURE-TRACES-PACKET-LIMIT-AND-MAP-SUBTITLE-20261113).
  const snapshotSwitch = snapshot?.neuroMapEnabled;
  const neuroMap = typeof snapshotSwitch === 'boolean' ? snapshotSwitch : mode === 'preview' || cachedSwitch === true;
  const tab = !neuroMap && pickedTab === 'relationships' ? 'charts' : pickedTab;
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, false);
  const [needsRefresh, setNeedsRefresh] = useBusinessSubjectState(JSON.stringify([actor.organizationId, actor.chapterId]), false);
  const [notice, setNotice] = useBusinessDraftState<PlainSentence | null>(null);
  // #15147: the unsent node, relationship, topic and event drafts survive a
  // return to the foreground (kept by the feature route, as Dues' are), and a
  // screen mounted while one of them is being saved takes it not back.
  const [label, setLabel] = useKeptDraftState('organization-map.label', '', parseString);
  const [pickedSource, setSource] = useKeptDraftState('organization-map.source', '', parseString);
  const [pickedTarget, setTarget] = useKeptDraftState('organization-map.target', '', parseString);
  const [topic, setTopic] = useKeptDraftState('organization-map.topic', '', parseString);
  const [timelineTitle, setTimelineTitle] = useKeptDraftState('organization-map.timelineTitle', '', parseString);
  const holdDrafts = useKeptDraftsHold();
  const held = async (fields: readonly string[], work: () => Promise<void>) => {
    const release = holdDrafts?.(fields.map((field) => `organization-map.${field}`)) ?? (() => undefined);
    try { await work(); } finally { release(); }
  };
  // A refresh can drop a picked member (for example, deactivated in another
  // session). The pickers, save guards, and payloads read only picks still on
  // the roster, in the same render that drops the worker, so no commit shows an
  // enabled save for a stale id; the effect then clears the stale pick so it
  // cannot come back if that worker returns in a later refresh.
  const memberIds = useMemo(() => new Set(memberOptions.map((option) => option.id)), [memberOptions]);
  const source = memberIds.has(pickedSource) ? pickedSource : '';
  const target = memberIds.has(pickedTarget) ? pickedTarget : '';
  const relationshipReason = !source || !target || source === target
    ? t(memberOptions.length < 2 ? 'At least two workers must be on the map to save a relationship.' : 'Choose two different workers to save a relationship.')
    : undefined;
  useEffect(() => {
    // #15147: only a loaded snapshot can say a pick is stale; before it loads
    // (a screen mounted after a resume) the kept picks wait for it.
    if (!snapshot) return;
    if (pickedSource && !memberIds.has(pickedSource)) setSource('');
    if (pickedTarget && !memberIds.has(pickedTarget)) setTarget('');
  }, [snapshot, memberIds, pickedSource, pickedTarget, setSource, setTarget]);
  const canWrite = mode === 'authenticated' && model?.writeAllowed === true && !needsRefresh;
  // The one value the pill draws and a screen reader hears: only on the tabs that
  // draw it, and only over a map the person may see.
  const mapShown: boolean = tab !== 'connections' && model.state === 'ready';
  const shownNotice = mapShown ? notice : null;
  const press = useSpokenResult(shownNotice);
  const requests = useBusinessRequests(writer);
  const mutate = useCallback(async (operation: () => Promise<void>) => {
    await operate(true, async () => {
      if (needsRefresh) return;
      const current = requests.capture().isCurrent;
      const answer = press();
      const tell = (next: PlainSentence) => { answer(next, () => { setNotice(next); }); };
      setNotice(null);
      try {
        await operation(); setNeedsRefresh(true); tell('Saved.');
        await settleBusinessWrite(writer, { current, accepted: () => {}, stale: () => tell('The change was saved. Tap Refresh to see it.'),
          refresh: async () => { const fresh = await retry(); if (fresh && current()) setNeedsRefresh(false); return fresh; } });
      } catch { tell('The change could not be saved.'); }
    });
  }, [needsRefresh, operate, press, retry, setNotice, setNeedsRefresh, writer, requests]);
  async function refreshView() {
    await operate(true, async () => {
      const current = requests.capture().isCurrent;
      if (await checkBusinessContinuation(writer, current) === 'current' && await retry() && current()) {
        setNeedsRefresh(false); setNotice(null);
      }
    });
  }

  // The sections sit beside the map on a wide iPhone.
  const sectionsBeside = useSectionPair() !== null;
  return <Screen wideLayout={sectionsBeside ? 'full' : 'readable'}>
    <Heading>{catalogLabel('Power map')}</Heading><Body muted>{t(neuroMap ? 'Agency and organization charts, relationship strength, topic readiness, and sourced leadership history.' : 'Agency and organization charts and sourced leadership history.')}</Body>
    {needsRefresh ? <Button label={t('Refresh')} disabled={busy} disabledReason={t('Wait for the current action to finish.')} variant="secondary" onPress={() => void refreshView()} /> : null}
    {needsRefresh && !notice ? <Body>{t('The change was saved. Tap Refresh to see it.')}</Body> : null}
    {/* Record 12818: equal segments across the full width. */}
    <SectionBeside testID="organization-map-sections" selected={tab} onSelect={setTab} options={[
      { key: 'charts', label: t('Charts') },
      ...(neuroMap ? [{ key: 'relationships' as const, label: t('Neuro Map') }] : []),
      { key: 'timeline', label: t('Timeline') },
      { key: 'connections', label: connectionTr('connectionsTab') },
    ]}>
      {tab === 'connections' ? <ConnectionSuggestionsPanel /> : null}
      {tab !== 'connections' && state === 'loading' ? <StateMessage loading title={t('Loading organization map')} body={t('Checking current organization access.')} /> : null}
      {tab !== 'connections' && state === 'error' ? <StateMessage title={t('Power map unavailable')} body={t('No earlier organization data is shown.')} action={<Button label={t('Try again')} variant="secondary" onPress={retry} />} /> : null}
      {tab !== 'connections' && state === 'ready' && model.state !== 'ready' ? <StateMessage title={t('Power map restricted')} body={t('Choose an authorized organization staff role to continue.')} /> : null}
      {mapShown ? <>
        {shownNotice ? <StatusPill label={t(shownNotice)} /> : null}
        {tab === 'charts' ? <>{(['agency', 'union'] as readonly ['agency', 'union']).map((kind) => <Card key={kind}><Heading level={3}>{t(kind === 'agency' ? 'Agency chart' : 'Organization chart')}</Heading><OrganizationChartGrid forest={organizationChartForest(chartModel.byKind?.[kind] ?? [], chartModel.nodes.filter((node) => node.chartKind === kind))} kindLabel={(nodeKind) => mapLabel('chartNode', nodeKind)} path={chartPaths[kind] ?? []} onPath={(next) => setChartPaths({ ...chartPaths, [kind]: next })} />{chartModel.nodes.filter((node) => node.chartKind === kind).length === 0 ? <Body muted>{t('No nodes yet.')}</Body> : null}</Card>)}</> : null}
        {tab === 'relationships' ? <><Card><Heading level={3}>{t('Relationships')}</Heading><Body muted>{t("Neuro Map lists working relationships between workers, each with a strength out of 5, and each worker's topic progress.")}</Body>
          {state === 'ready' && relationshipEdges.length === 0 ? <Body muted>{t('No working relationships yet.')}</Body> : null}
          {relationshipEdges.map((edge) => <Body key={edge.id}>{`${model.relationships.nodes.find((node: any) => node.id === edge.source)?.label ?? t('Worker')} → ${model.relationships.nodes.find((node: any) => node.id === edge.target)?.label ?? t('Worker')} · ${mapLabel('relationship', edge.kind)} · ${edge.strength}/5`}</Body>)}
          {state === 'ready' && topicProgress.length === 0 ? <Body muted>{t('No topic progress yet.')}</Body> : null}
          {topicProgress.map((entry) => (
            <Body key={`${entry.memberId}-${entry.topicKey}`}>{`${entry.topicLabel} · ${entry.progress}% · ${mapLabel('topicState', entry.state)}`}</Body>
          ))}
        </Card></> : null}
        {tab === 'timeline' && state === 'ready' && timelineEvents.length === 0 ? <Body muted>{t('No leadership meetings yet.')}</Body> : null}
        {tab === 'timeline' ? timelineEvents.map((event) => (
          <Card key={event.id}>
            <Body muted>{deviceCalendarDay(event.effectiveOn, locale, { dateOnly: true, regionalFormats }) ?? event.effectiveOn}</Body>
            <Heading level={3}>{event.title}</Heading>
            <Body>{mapLabel('timelineEvent', event.kind)}</Body>
            {event.amountCents != null ? (
              <Body>{currency
                ? [formatMoney(event.amountCents, currency, locale), event.amountBasis].filter(Boolean).join(' · ')
                : t('Amounts are unavailable')}</Body>
            ) : null}
            {event.sourceLabel ? <Body muted>{[event.sourceLabel, deviceCalendarDay(event.sourceAsOf, locale, { dateOnly: true, regionalFormats }) ?? event.sourceAsOf].filter(Boolean).join(' · ')}</Body> : null}
          </Card>
        )) : null}
        {canWrite && tab === 'charts' ? <Card><Heading level={3}>{t('Add top-level chart node')}</Heading><Field label={t('Label')} value={label} onChange={setLabel} editable={!busy} /><Button label={t('Save agency node')} busy={busy} disabled={!label.trim()} disabledReason={t('Enter a label to save this node.')} onPress={() => void mutate(() => held(['label'], async () => { await saveMobileOrganizationChartNode(writer, actor.selectedHat, { p_id: null, p_chart_kind: 'agency', p_node_kind: 'organization', p_parent_id: null, p_chapter_id: null, p_label: label, p_subtitle: null, p_position_x: 0, p_position_y: 0, p_sort_order: model.charts.nodes.length }); setLabel(''); }))} /></Card> : null}
        {canWrite && tab === 'relationships' ? <Card><Heading level={3}>{t('Add relationship or topic')}</Heading>{memberOptions.length > 0 ? <><OptionPicker label={t('Source worker')} t={t} value={source} options={memberOptions} onChange={setSource} /><OptionPicker label={t('Target worker')} t={t} value={target} options={memberOptions} onChange={setTarget} /><Button label={t('Save working relationship')} busy={busy} disabled={Boolean(relationshipReason)} disabledReason={relationshipReason} disabledReasonInline={false} onPress={() => void mutate(() => held(['source', 'target'], async () => { await saveMobileOrganizationRelationship(writer, actor.selectedHat, { p_id: null, p_source_user_id: source, p_target_user_id: target, p_relationship_kind: 'works_with', p_strength: 3 }); setSource(''); setTarget(''); }))} />{relationshipReason && !busy ? <Body muted>{relationshipReason}</Body> : null}<Field label={t('Topic label')} value={topic} onChange={setTopic} editable={!busy} /><Button label={t('Save topic progress')} busy={busy} disabled={!source || !topic} disabledReason={!source ? t('Choose a source worker first.') : t('Enter a topic label to save its progress.')} onPress={() => void mutate(() => held(['topic'], async () => { await saveMobileOrganizationTopicProgress(writer, actor.selectedHat, { p_member_user_id: source, p_topic_key: topic.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 80), p_topic_label: topic, p_progress_state: 'introduced', p_progress: 0 }); setTopic(''); }))} /></> : <Body muted>{t('Workers appear here once they are on the map. Until then, add relationships and topics from the web editor, which is the supported path.')}</Body>}</Card> : null}
        {canWrite && tab === 'timeline' ? <Card><Heading level={3}>{t('Add leadership meeting')}</Heading><Field label={t('Title')} value={timelineTitle} onChange={setTimelineTitle} editable={!busy} /><Button label={t('Save leadership meeting')} busy={busy} disabled={!timelineTitle.trim()} disabledReason={t('Enter a title to save this meeting.')} onPress={() => void mutate(() => held(['timelineTitle'], async () => { await saveMobileOrganizationTimelineEvent(writer, actor.selectedHat, { p_id: null, p_chapter_id: null, p_event_kind: 'leadership_term', p_title: timelineTitle, p_detail: null, p_effective_on: new Date().toISOString().slice(0, 10), p_ended_on: null, p_amount_cents: null, p_amount_basis: null, p_source_label: null, p_source_as_of: null }); setTimelineTitle(''); }))} /></Card> : null}
        {!canWrite ? <Body muted>{t('Advisor, Admin, or campaign chair access with two-step sign-in is required to edit.')}</Body> : null}
      </> : null}
    </SectionBeside>
  </Screen>;
}

// Audit MOB-COORDINATOR-11, MOB-ADVISOR-11: who can see that a member joined.
// request_digital_action_participant_export admits only the coordinator, admin
// and vp (president) hats of the organization, after two-step sign-in.
const ACTION_PARTICIPATION_READERS = 'Your organization’s campaign leads, Admins and campaign chair can export the list of who joined an action.';

// Withdrawing changes the member's recorded participation, so it confirms
// first (audit MOB-STEWARD-11, MOB-ADMIN-13). Joining stays one tap.
// #9502: the dialog speaks the member's language, as the screen does.
function confirmWithdraw(t: NativeUiText, withdrawing: boolean, run: () => void) {
  if (!withdrawing) { run(); return; }
  Alert.alert(t('Withdraw from this action?'), t('You will no longer be counted as joined. You can join again while the action is published.'), [
    { text: t('Stay joined'), style: 'cancel' },
    { text: t('Withdraw'), style: 'destructive', onPress: run },
  ]);
}

// #9166: the chapter a chapter-scoped manager writes for, as the server named
// it (the shared model's manageScope "chapter" and manageChapterId); null for
// everyone else, so an organization-wide officer still saves for the whole
// organization.
function chapterScopeOf(model: { manageScope?: unknown; manageChapterId?: unknown } | null | undefined): string | null {
  return model?.manageScope === 'chapter' && typeof model.manageChapterId === 'string' ? model.manageChapterId : null;
}

// The shortest title or summary Publish action accepts.
const COLLECTIVE_ACTION_TEXT_MIN = 3;

const COLLECTIVE_ACTION_CARD_COPY = {
  en: {
    kinds: new Map([['petition', 'Petition'], ['rally', 'Rally'], ['picket', 'Picket'], ['meeting', 'Meeting'], ['other', 'Other action']]),
    statuses: new Map([['draft', 'Draft'], ['published', 'Published'], ['closed', 'Closed'], ['cancelled', 'Cancelled']]),
    participation: new Map([
      ['signature', 'You joined as a signer.'],
      ['attendee', 'You joined as an attendee.'],
      ['volunteer', 'You joined as a volunteer.'],
    ]),
    unknownParticipation: 'Participation type unavailable',
    unknownKind: 'Type unavailable', unknownStatus: 'Status unavailable',
  },
  es: {
    kinds: new Map([['petition', 'Petición'], ['rally', 'Concentración'], ['picket', 'Piquete'], ['meeting', 'Reunión'], ['other', 'Otra acción']]),
    statuses: new Map([['draft', 'Borrador'], ['published', 'Publicada'], ['closed', 'Cerrada'], ['cancelled', 'Cancelada']]),
    participation: new Map([
      ['signature', 'Participas como firmante.'],
      ['attendee', 'Participas como asistente.'],
      ['volunteer', 'Participas como voluntario/a.'],
    ]),
    unknownParticipation: 'Tipo de participación no disponible',
    unknownKind: 'Tipo no disponible', unknownStatus: 'Estado no disponible',
  },
};

type ActionFields = {
  kind: string; status: string; title: string; summary: string; goal: string;
  startsAt: string | null; endsAt: string | null;
};
// #16042: `base` is the action the words were typed over, `closed` a sheet that
// was put away with words in it, `conflict` that the action changed meanwhile,
// `sent` what a save carried that never got an answer.
type ActionDraft = ActionFields & { base: ActionFields; closed: boolean; conflict: boolean; sent: ActionFields | null };
const ACTION_FIELDS: readonly (keyof ActionFields)[] = ['kind', 'status', 'title', 'summary', 'goal', 'startsAt', 'endsAt'];
function actionFields(action: CollectiveActionRow | undefined): ActionFields {
  return {
    title: action?.title ?? '', summary: action?.summary ?? '', goal: action ? String(action.targetCount) : '',
    kind: action?.kind ?? 'petition', status: action?.status ?? 'draft',
    startsAt: action?.startsAt ?? null, endsAt: action?.endsAt ?? null,
  };
}
function sentFields({ kind, status, title, summary, goal, startsAt, endsAt }: ActionFields): ActionFields {
  return { kind, status, title: title.trim(), summary: summary.trim(), goal, startsAt, endsAt };
}
// The list may write what was entered here another way: the moment ("Z" or
// "+00:00"), or a goal typed as "060".
function sameField(field: keyof ActionFields, one: ActionFields, other: ActionFields): boolean {
  if (field === 'goal' && parseCollectiveActionGoal(one.goal) !== null) return parseCollectiveActionGoal(one.goal) === parseCollectiveActionGoal(other.goal);
  const a = one[field], b = other[field];
  return a === b || ((field === 'startsAt' || field === 'endsAt') && a !== null && b !== null && Date.parse(a) === Date.parse(b));
}
function mergeActionFields(fallback: ActionFields, chosen: readonly (keyof ActionFields)[], source: ActionFields): ActionFields {
  const pick = (field: keyof ActionFields) => chosen.includes(field);
  return {
    kind: pick('kind') ? source.kind : fallback.kind,
    status: pick('status') ? source.status : fallback.status,
    title: pick('title') ? source.title : fallback.title,
    summary: pick('summary') ? source.summary : fallback.summary,
    goal: pick('goal') ? source.goal : fallback.goal,
    startsAt: pick('startsAt') ? source.startsAt : fallback.startsAt,
    endsAt: pick('endsAt') ? source.endsAt : fallback.endsAt,
  };
}
// Words that waited in a closed sheet, over the action as it is now: a field
// the person left alone shows what somebody else saved in it since.
function reopenedActionDraft(typed: ActionDraft, now: ActionFields): ActionDraft {
  const { base, conflict, sent } = typed;
  const own = ACTION_FIELDS.filter((field) => !sameField(field, typed, base) || (sent !== null && !sameField(field, typed, sent)));
  const nextSent = sent ? mergeActionFields(now, own, sent) : null;
  return {
    ...mergeActionFields(now, own, typed), base: now, closed: false,
    // The person's own save that landed after all is nobody else's change.
    conflict: conflict || own.some((field) => !sameField(field, now, base) && !sameField(field, now, typed) && !(nextSent && sameField(field, now, nextSent))),
    sent: nextSent && ACTION_FIELDS.every((field) => sameField(field, now, nextSent)) ? null : nextSent,
  };
}
// #15148: the open action editor's draft is kept by the feature route through
// a return to the foreground, per action (or a new one).
const collectiveActionDraftName = (actionID: string | undefined) => `collective-actions.draft.${actionID ?? 'new'}`;
function textAt(record: object, key: string): string | undefined {
  const field: unknown = Reflect.get(record, key);
  return typeof field === 'string' ? field : undefined;
}
function dateAt(record: object, key: string): string | null | undefined {
  const field: unknown = Reflect.get(record, key);
  return field === null ? null : typeof field === 'string' ? field : undefined;
}
// #15148: the inline participation goal being typed is kept the same way.
const collectiveActionGoalName = 'collective-actions.goal';
function parseGoalEdit(stored: unknown): { id: string; value: string } | undefined {
  if (!stored || typeof stored !== 'object') return undefined;
  const id = textAt(stored, 'id'), value = textAt(stored, 'value');
  return id !== undefined && value !== undefined ? { id, value } : undefined;
}
function parseActionFields(stored: unknown): ActionFields | undefined {
  if (!stored || typeof stored !== 'object') return undefined;
  const kind = textAt(stored, 'kind'), status = textAt(stored, 'status'), title = textAt(stored, 'title');
  const summary = textAt(stored, 'summary'), goal = textAt(stored, 'goal');
  const startsAt = dateAt(stored, 'startsAt'), endsAt = dateAt(stored, 'endsAt');
  return kind !== undefined && status !== undefined && title !== undefined && summary !== undefined && goal !== undefined
    && startsAt !== undefined && endsAt !== undefined ? { kind, status, title, summary, goal, startsAt, endsAt } : undefined;
}
function parseActionDraft(stored: unknown): ActionDraft | undefined {
  const fields = parseActionFields(stored);
  if (!fields || !stored || typeof stored !== 'object') return undefined;
  const base = parseActionFields(Reflect.get(stored, 'base'));
  return base && { ...fields, base, closed: Reflect.get(stored, 'closed') === true, conflict: Reflect.get(stored, 'conflict') === true, sent: parseActionFields(Reflect.get(stored, 'sent')) ?? null };
}

function ActionEditor({ action, viewerZone, busy, blocked, notice, onOpen, onSave }: {
  action?: CollectiveActionRow;
  viewerZone: string;
  busy: boolean;
  blocked?: string;
  notice: string;
  onOpen: () => void;
  onSave: (draft: ActionFields, goal: number, close: () => void, unanswered: () => void) => void;
}) {
  const { t, language } = useNativeUi();
  const copy = COLLECTIVE_ACTION_CARD_COPY[language];
  const opener = useRef<View | null>(null);
  const [draft, setDraft] = useKeptDraftState<ActionDraft | null>(collectiveActionDraftName(action?.id), null, parseActionDraft);
  const label = action ? t('Edit action') : t('Create action');
  const open = () => {
    onOpen();
    const now = actionFields(action);
    setDraft(draft ? reopenedActionDraft(draft, now) : { ...now, base: now, closed: false, conflict: false, sent: null });
  };
  const discard = () => setDraft(null);
  // However the sheet goes away, what was typed is there when it opens again.
  const putAway = () => setDraft(draft && (draft.sent !== null || ACTION_FIELDS.some((field) => draft[field] !== draft.base[field])) ? { ...draft, closed: true } : null);
  const update = (change: Partial<ActionFields>) => {
    if (!busy && draft) setDraft({ ...draft, ...change });
  };
  const goal = parseCollectiveActionGoal(draft?.goal ?? '');
  const titleLength = Array.from(draft?.title.trim() ?? '').length;
  const summaryLength = Array.from(draft?.summary.trim() ?? '').length;
  const reason = titleLength < COLLECTIVE_ACTION_TEXT_MIN ? t('Use at least {count} characters for the title.', { count: COLLECTIVE_ACTION_TEXT_MIN })
    : titleLength > 180 ? t('Use up to 180 characters for the title.')
    : summaryLength < COLLECTIVE_ACTION_TEXT_MIN ? t('Use at least {count} characters for the summary.', { count: COLLECTIVE_ACTION_TEXT_MIN })
    : summaryLength > 2000 ? t('Use up to 2000 characters for the summary.')
    : goal === null ? t('Enter the goal in digits only: a whole number from 1 to {max}, with no commas or words.', { max: COLLECTIVE_ACTION_GOAL_MAX })
    : draft?.startsAt && draft.endsAt && Date.parse(draft.endsAt) < Date.parse(draft.startsAt) ? t('The end cannot be before the start.')
    : undefined;
  const saveLabel = draft?.status === 'draft' ? t('Save draft')
    : draft?.status === 'published' && action?.status !== 'published' ? t('Publish action') : t('Save action');
  return <>
    <Button label={label} focusRef={opener} variant={action ? 'secondary' : 'primary'} onPress={open}
      disabled={Boolean(blocked)} disabledReason={blocked} />
    <BottomSheet open={draft?.closed === false} title={label} returnFocusRef={opener} onClose={() => { if (!busy) putAway(); }}>
      {draft?.closed === false ? <View style={styles.stack}>
        {draft.conflict ? <Body accessibilityRole="alert">{t('Someone else changed this action. What you typed is kept; check it before you save.')}</Body> : null}
        {draft.sent && !notice ? <Body accessibilityRole="alert">{t('We could not confirm this action was saved. Check the actions on this page before you save again.')}</Body> : null}
        <Field label={t('Title')} value={draft.title} onChange={title => update({ title })} editable={!busy} />
        <Field label={t('Summary')} value={draft.summary} onChange={summary => update({ summary })} editable={!busy} multiline />
        <OptionPicker label={t('Action type')} t={t} value={draft.kind} onChange={kind => update({ kind })}
          options={DIGITAL_ACTION_KINDS.map(id => ({ id, label: copy.kinds.get(id) ?? copy.unknownKind }))} />
        <OptionPicker label={t('Status')} t={t} value={draft.status} onChange={status => update({ status })}
          options={DIGITAL_ACTION_STATUSES.map(id => ({ id, label: copy.statuses.get(id) ?? copy.unknownStatus }))} />
        <Field label={t('Participation goal (people)')} keyboardType="numeric" value={draft.goal} onChange={value => update({ goal: value })} editable={!busy} />
        <Group>
          <GroupRow>
            <DateTimeField label={t('Starts')} timeZone={viewerZone} disabled={busy} value={draft.startsAt ? new Date(draft.startsAt) : null}
              onChange={value => update({ startsAt: value.toISOString() })} />
            {draft.startsAt ? <Button label={t('Clear start')} variant="quiet" onPress={() => update({ startsAt: null })} /> : null}
          </GroupRow>
          <GroupRow last>
            <DateTimeField label={t('Ends')} timeZone={viewerZone} disabled={busy} value={draft.endsAt ? new Date(draft.endsAt) : null}
              onChange={value => update({ endsAt: value.toISOString() })} />
            {draft.endsAt ? <Button label={t('Clear end')} variant="quiet" onPress={() => update({ endsAt: null })} /> : null}
          </GroupRow>
        </Group>
        {notice ? <StatusPill label={notice} /> : null}
        <Button label={saveLabel} busy={busy} disabled={Boolean(reason || blocked)} disabledReason={blocked ?? reason}
          onPress={() => { if (!reason && !blocked && goal !== null) onSave(draft, goal, discard, () => setDraft({ ...draft, sent: sentFields(draft) })); }} />
        <Button label={t('Cancel')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={discard} />
      </View> : null}
    </BottomSheet>
  </>;
}

type GoalBreakdownState = { phase: 'closed' | 'loading' } | { phase: 'ready'; value: GoalBreakdownValue }
  | { phase: 'error'; message: NativeUiKey; retry: boolean };

function goalBreakdownFailure(error: unknown): { message: NativeUiKey; retry: boolean } {
  const failure = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : {};
  const message = typeof failure.message === 'string' ? failure.message.toLowerCase() : '';
  if (failure.code === '42501') {
    if (message.includes('platform organization')) return { message: 'This organization keeps participation private.', retry: false };
    if (message.includes('mfa') || message.includes('full session')) return { message: 'Confirm your sign-in before viewing this breakdown.', retry: false };
    return { message: 'Only organization Admins can see this breakdown.', retry: false };
  }
  if (failure.code === 'P0002') return { message: 'This action is no longer available.', retry: false };
  return { message: 'The breakdown could not be loaded. Try again.', retry: true };
}

function CollectiveActionGoalBreakdown({ actionID }: { actionID: string }) {
  const { t } = useNativeUi();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, actionID);
  const [state, setState] = useState<GoalBreakdownState>({ phase: 'closed' });
  const generation = useRef(0);
  const read = async () => {
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return;
    const current = ++generation.current;
    setState({ phase: 'loading' });
    try {
      const value = normalizeCollectiveActionGoalBreakdown(await loadMobileCollectiveActionGoalBreakdown(actionID), actionID);
      if (current === generation.current && ticket.isCurrent()) setState({ phase: 'ready', value });
    } catch (error) {
      if (current === generation.current && ticket.isCurrent()) setState({ phase: 'error', ...goalBreakdownFailure(error) });
    }
  };
  const groups = (heading: NativeUiKey, rows: GoalBreakdownValue['byShift']) => <View>
    <Heading level={3} fitWords>{t(heading)}</Heading>
    {rows.map((row, index) => <View key={index} style={styles.row}>
      <Body fitWords style={{ flexShrink: 1 }}>{row.label ?? t('Not shared')}</Body>
      <Body>{row.suppressed ? t('Hidden') : row.count}</Body>
    </View>)}
    {rows.some(row => row.suppressed) ? <Body muted>{t('This breakdown is hidden to protect small groups. Each group needs at least 25 people.')}</Body> : null}
  </View>;
  return <View>
    <Button label={t('Progress by shift and classification')} variant="secondary" fitWords expanded={state.phase !== 'closed'}
      onPress={() => { if (state.phase === 'closed') void read(); else { generation.current += 1; setState({ phase: 'closed' }); } }} />
    {state.phase !== 'closed' ? <InnerTile>
      {state.phase === 'loading' ? <StateMessage loading title={t('Counting…')} body={t('Checking current organization access.')} /> : null}
      {state.phase === 'error' ? <StateMessage title={t(state.message)} body={t('No earlier action data is shown.')}
        action={state.retry ? <Button label={t('Try again')} variant="secondary" onPress={() => void read()} /> : undefined} /> : null}
      {state.phase === 'ready' ? <>
        <Body>{t('{count} of {target} toward the goal', { count: state.value.participantCount, target: state.value.targetCount })}</Body>
        {state.value.participantCount === 0 ? <Body>{t('No one has joined yet.')}</Body> : <>
          {groups('By shift', state.value.byShift)}
          {groups('By classification', state.value.byClassification)}
        </>}
        <Body muted>{t("Counts use a person's shift and classification only when they shared their profile details with Admins.")}</Body>
      </> : null}
    </InnerTile> : null}
  </View>;
}

// Drawn with the limit; aloud it is only the plain outcome.
const LIST_TOO_LONG = 'A participant list exceeds {limit} people. No participant list was shared.';
type ActionOutcome = PlainSentence | typeof LIST_TOO_LONG;
const plainAction = (outcome: ActionOutcome): PlainSentence => outcome === LIST_TOO_LONG ? 'The action could not be completed.' : outcome;

/** `inFront` is false while another page lies over this one (CollectiveActionsPage). */
export function CollectiveActionsScreen({ inFront = true }: { inFront?: boolean }) {
  const { catalogLabel, language, regionalFormats, t } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const cardCopy = COLLECTIVE_ACTION_CARD_COPY[language];
  const writer = useBusinessWriter();
  const { actor, mode } = useOrganizationActor('actions');
  const requests = useBusinessRequests(writer);
  const [previewValue, setPreviewValue] = useState(previewActions);
  // #9166: the server scopes the list and the form to the selected chapter, so
  // a chapter switch under the same hat reads the list again.
  const loader = useMemo(() => mode === 'preview' ? async () => previewValue : mode === 'authenticated' ? () => loadMobileCollectiveActions(actor.selectedHat) : null, [actor.selectedHat, actor.chapterId, mode, previewValue]);
  const { snapshot, state, retry, setSnapshot } = useSnapshot(loader);
  const model: any = useMemo(() => composeCollectiveActions({ snapshot: snapshot as any, actor } as any), [actor, snapshot]);
  const [now, setNow] = useState(Date.now);
  const actions: readonly CollectiveActionRow[] = model.actions ?? [];
  const boundaries = actions.flatMap(action =>
    [Date.parse(action.startsAt ?? ''), Date.parse(action.endsAt ?? '') + 1]);
  const nextBoundary = Math.min(...boundaries.filter(value => value > now));
  // One boundary timer rather than a repeating clock. Resume also catches a
  // boundary crossed while the OS suspended this screen.
  useEffect(() => {
    const timer = Number.isFinite(nextBoundary) ? setTimeout(() => setNow(Date.now()), Math.max(1, Math.min(nextBoundary - Date.now(), 2_147_483_647))) : undefined;
    const resume = AppState.addEventListener('change', state => { if (state === 'active') setNow(Date.now()); });
    return () => { clearTimeout(timer); resume.remove(); };
  }, [nextBoundary, now]);
  const [busy, setBusy] = useBusinessState('');
  const [operate] = useBusinessOperation<typeof busy>(setBusy, '');
  const [goalEdit, setGoalEdit] = useKeptDraftState<{ id: string; value: string } | null>(collectiveActionGoalName, null, parseGoalEdit);
  const [outcome, setNotice] = useBusinessDraftState<ActionOutcome | null>(null);
  // #16006: a participant list on its way when the phone locks. The unlock builds
  // this page again and the old request shares nothing, so the page says so: once,
  // when it is the page in front and nothing covers it any more, and only under
  // the grants it was asked with.
  const app = useApp();
  const grants = JSON.stringify([app.organizationRoles, app.chapterRoles, app.chosenStaffRole]);
  const [sharing, setSharing] = useKeptDraftState('collective-actions.sharing', '', parseString);
  const front = usePageInFront() && inFront;
  const interrupted = sharing !== '' && busy === '' && resumeDraftReadsConfirmed(app);
  const press = useSpokenResult(outcome && plainAction(outcome));
  useEffect(() => {
    if (!interrupted) return;
    if (sharing !== grants) setSharing('');
    else if (front) { setSharing(''); press()('No participant list was shared. Try again.', () => { setNotice('No participant list was shared. Try again.'); }); }
  }, [front, grants, interrupted, press, setNotice, setSharing, sharing]);
  const manage = state === 'ready' && mode === 'authenticated' && model?.manageAllowed === true;
  const chapterScope = chapterScopeOf(model);
  const goalRule = t('Enter the goal in digits only: a whole number from 1 to {max}, with no commas or words.', { max: COLLECTIVE_ACTION_GOAL_MAX });
  const notice = outcome === null ? '' : t(outcome, { limit: new Intl.NumberFormat(language).format(DIGITAL_ACTION_EXPORT_ROW_LIMIT) });
  const [acceptedActions, setAcceptedActions] = useBusinessState(() => new Set<string>());
  const run = async (key: string, operation: (current: () => boolean, tell: (outcome: ActionOutcome) => void) => Promise<void>, reload = true) => {
    await operate(key, async () => { const current = requests.capture().isCurrent; if (reload && acceptedActions.has(key)) return; const answer = press(); const tell = (next: ActionOutcome) => { answer(plainAction(next), () => { setNotice(next); }); }; setNotice(null); try { await operation(current, tell); if (reload) { setAcceptedActions(previous => new Set(previous).add(key)); tell('The change was saved.'); } const proof = await checkBusinessContinuation(writer, current); if (proof === 'changed') return; if (reload && proof === 'current' && await retry()) setAcceptedActions(previous => new Set([...previous].filter(value => value !== key))); if (reload && proof === 'unavailable') tell('The change was saved, but the view could not refresh. Pull down to try again.'); } catch (error) {
      if (!current()) return;
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      tell(key.startsWith('export-')
        ? code === '42501' ? 'Your current access does not allow sharing participants. No participant list was shared.'
          : code === '54000' ? LIST_TOO_LONG
            : 'No participant list was shared. Try again.'
        : code === '55000' ? 'This action isn’t accepting participation right now.'
          : code === 'P0002' ? 'This action is no longer available.' : 'The action could not be completed.');
    }
    });
  };
  const holdDrafts = useKeptDraftsHold();
  const editor = (action?: CollectiveActionRow) => {
    const key = action ? `goal-${action.id}` : 'create';
    const blocked = acceptedActions.has(key) ? t('The change was saved, but the view could not refresh. Pull down to try again.')
      : busy ? t('Wait for the current action to finish.') : undefined;
    return <ActionEditor key={JSON.stringify(['editor', actor.userId, actor.organizationId, actor.chapterId, actor.selectedHat, action?.id])}
      action={action} viewerZone={viewerZone} busy={busy === key} blocked={blocked} notice={notice}
      onOpen={() => { setNotice(null); setGoalEdit(null); }}
      onSave={(draft, goal, close, unanswered) => void run(key, async () => {
        // #15148: while the save is in flight, an editor a resume mounts takes
        // this draft not back, so it never shows the action being saved as unsent.
        const release = holdDrafts?.([collectiveActionDraftName(action?.id)]) ?? (() => undefined);
        try {
          await saveMobileCollectiveAction(writer, actor.selectedHat, collectiveActionGoalSave({
            ...draft, title: draft.title.trim(), summary: draft.summary.trim(),
            id: action?.id ?? null, chapterId: chapterScope ?? action?.chapterId ?? null,
          }, goal));
          close();
        } catch (error) {
          // An answer from the server carries its code; a lost one carries none.
          if (!(error && typeof error === 'object' && 'code' in error && error.code)) unanswered();
          throw error;
        } finally { release(); }
      })} />;
  };
  const refresh = () => void operate('refresh', async () => { const current = requests.capture().isCurrent; if (await checkBusinessContinuation(writer, current) === 'current' && await retry()) setAcceptedActions(new Set()); });
  return <Screen refreshing={state === 'loading' || busy !== ''} onRefresh={refresh}>
    <Heading>{catalogLabel('Collective actions')}</Heading>
    <Body muted>{t('Join petitions, rallies, pickets, meetings, and volunteer actions in your organization.')}</Body><Body muted>{t(ACTION_PARTICIPATION_READERS)}</Body>
    {actions.length > 0 && regionalFormats?.country === 'US' ? <>
      <Body muted>{t('The rights guide is general information, not legal advice.')}</Body>
      <Button label={t('Read what the rights guide says about retaliation')} variant="quiet" onPress={() => {
        void import('expo-router')
          .then(({ router }) => router.push(QA_RETALIATION_GUIDE_NATIVE_ROUTE as never))
          .catch(() => undefined); // swallow-ok: the member stays on the list and can retry without joining.
      }} />
    </> : null}
    {state === 'loading' ? <StateMessage loading title={t('Loading collective actions')} body={t('Checking current organization access.')} /> : null}
    {state === 'error' ? <StateMessage title={t('Collective actions unavailable')} body={t('No earlier action data is shown.')} action={<Button label={t('Try again')} variant="secondary" onPress={retry} />} /> : null}
    {notice ? <StatusPill label={notice} /> : null}
    {model.state === 'ready' && actions.length === 0 ? <StateMessage title={t('No active actions')} body={t('Published actions will appear here.')} /> : null}
    {model.state === 'ready' ? actions.map(action => {
      const window = participationWindow(action, now);
      return <Card key={action.id} hero={action.status === 'published'}><View style={styles.row}>{/* Record 12808 (android-advisor-341, android-member-312, android-steward-356, ios-vp-240): the action's type is a plain word, not a second status pill, and the catch-all "Other action" is left out. */}{action.kind !== 'other' ? <Body muted>{cardCopy.kinds.get(action.kind) ?? cardCopy.unknownKind}</Body> : null}<StatusPill label={cardCopy.statuses.get(action.status) ?? cardCopy.unknownStatus} state={statusStateForLabel(action.status)} /></View><Heading level={2}>{action.title}</Heading><Body>{action.summary}</Body>{/* #13103 (ios-member-330): the count and its progress describe one number,
        so they share one block; the card's 8 pt gap now separates that block
        from the summary above and the button below, instead of the same gap
        sitting between the two lines. */}<View testID="collective-action-progress"><Body muted>{`${action.participantCount === null ? t('Participation withheld') : t('{count} joined', { count: action.participantCount })} · ${t('{count} goal', { count: action.targetCount })}`}</Body>{/* Record 12808 (android-member-311, ios-admin-205): a reached goal is a pill, not a plain line. */}{action.strengthPercent !== null && action.participantCount !== null && action.targetCount > 0 && action.participantCount >= action.targetCount ? <StatusPill label={t('Goal reached')} tone="ok" /> : <Body>{action.strengthPercent === null ? t('Progress withheld') : t('{percent}% of goal', { percent: action.strengthPercent })}</Body>}{action.strengthPercent !== null ? <GoalTrack percent={action.strengthPercent} /> : null}</View>{state === 'ready' && canViewCollectiveActionGoalBreakdown(actor) ? <CollectiveActionGoalBreakdown key={JSON.stringify([actor.userId, actor.organizationId, actor.chapterId, actor.selectedHat, action.id])} actionID={action.id} /> : null}{action.viewerParticipation ? <Body>{cardCopy.participation.get(action.viewerParticipation) ?? cardCopy.unknownParticipation}</Body> : null}{manage && action.viewerCanEdit ? editor(action) : null}
      {manage && action.viewerCanEdit ? (goalEdit?.id === action.id
      ? <View><Field label={t('Participation goal')} keyboardType="numeric" value={goalEdit.value} onChange={(value) => setGoalEdit({ id: action.id, value })} editable={busy === ''} /><View style={styles.wrap}><Button label={t('Save goal')} busy={busy === `goal-${action.id}`} disabled={busy !== '' || acceptedActions.has(`goal-${action.id}`) || parseCollectiveActionGoal(goalEdit.value) === null} disabledReason={busy === '' && !acceptedActions.has(`goal-${action.id}`) ? goalRule : undefined} onPress={() => void run(`goal-${action.id}`, async () => {
        // #15148: held while in flight, so a screen a resume mounts never shows the goal being saved as unsent.
        const release = holdDrafts?.([collectiveActionGoalName]) ?? (() => undefined);
        try {
          await saveMobileCollectiveAction(writer, actor.selectedHat, collectiveActionGoalSave({ id: action.id, chapterId: action.chapterId ?? null, kind: action.kind, title: action.title, summary: action.summary, status: action.status, startsAt: action.startsAt ?? null, endsAt: action.endsAt ?? null }, parseCollectiveActionGoal(goalEdit.value) as number));
          setGoalEdit(null);
        } finally { release(); }
      })} /><Button label={t('Cancel')} variant="secondary" onPress={() => setGoalEdit(null)} /></View></View>
      : <Button label={t('Change goal')} disabled={busy !== '' || acceptedActions.has(`goal-${action.id}`)} disabledReason={acceptedActions.has(`goal-${action.id}`) ? t('The change was saved, but the view could not refresh. Pull down to try again.') : t('Wait for the current action to finish.')} variant="secondary" onPress={() => setGoalEdit({ id: action.id, value: String(action.targetCount) })} />) : null}{action.status === 'published' && !action.viewerParticipation && action.viewerCanJoin === false ? <Body muted>{t("Only workers of this action's campaign can join it.")}</Body> : null}{action.status === 'published' && (action.viewerParticipation || action.viewerCanJoin !== false) ? window === 'open'
      ? <Button label={action.viewerParticipation ? t('Withdraw') : t('Join action')} variant={action.viewerParticipation ? 'destructive' : 'primary'} busy={busy === action.id} disabled={busy !== '' || acceptedActions.has(action.id)} disabledReason={acceptedActions.has(action.id) ? t('The change was saved, but the view could not refresh. Pull down to try again.') : t('Wait for the current action to finish.')} onPress={() => confirmWithdraw(t, Boolean(action.viewerParticipation), () => void run(action.id, async () => {
        // Recheck after the confirmation, including a suspended/resumed app.
        if (participationWindow(action) !== 'open') { setNow(Date.now()); throw Object.assign(new Error('Participation window closed'), { code: '55000' }); }
        if (mode === 'preview') { setPreviewValue((current) => ({ ...current, actions: applyPreviewCollectiveActionJoin([...actions], action.id) })); return; }
        await toggleMobileCollectiveActionParticipation(writer, { actionId: action.id, participationKind: action.viewerParticipation ?? participationKindForAction(action.kind), joined: !action.viewerParticipation });
      }))} />
      : <Body muted>{window === 'upcoming' ? t('Opens {date}', { date: formatZoneInstant(action.startsAt, language, viewerZone, regionalFormats) ?? t('Time unavailable') }) : t('Participation closed')}</Body>
      : null}{model.exportAllowed && mode === 'authenticated' ? <View style={styles.wrap}>
      <Body muted>{t('Includes signatures, attendees and volunteers, up to {limit} people in each list.', { limit: new Intl.NumberFormat(language).format(DIGITAL_ACTION_EXPORT_ROW_LIMIT) })}</Body>
      <Button label={t('Share all participants')} variant="secondary" busy={busy === `export-${action.id}-all`}
        disabled={Boolean(busy)} disabledReason={t('Wait for the current action to finish.')}
        onPress={() => void run(`export-${action.id}-all`, async (current, tell) => {
          // Changing an action's kind preserves earlier participants. Use all
          // three existing audited exports, and share only a complete result.
          const present = captureShare();
          const payloads: Record<string, unknown>[] = [];
          setSharing(grants);
          try {
          for (const kind of DIGITAL_ACTION_PARTICIPATION_KINDS) {
            if (!(await writer.isCurrent()) || !current()) return;
            const payload = await requestMobileCollectiveActionExport(writer, actor.selectedHat, action.id, kind);
            if (!Array.isArray(payload.rows)) throw new Error('Participant export unavailable');
            payloads.push(payload);
          }
          if (!(await writer.isCurrent()) || !current()) return;
          const rows = payloads.flatMap(payload => payload.rows as unknown[]);
          if (!rows.length) { tell('Nobody has joined this action yet.'); return; }
          await present(() => { setSharing(''); return Share.share({ title: t('{title} participant list', { title: action.title }),
            message: buildDigitalActionParticipantCsv({ ...payloads[0], rows }, language) }); },
          async () => await writer.isCurrent() && current());
          // A page that is gone leaves the note for the one that replaces it.
          } finally { if (current()) setSharing(''); }
        }, false)} />
    </View> : null}</Card>;
    }) : null}
    {model.state === 'ready' && model.hasMore && mode === 'authenticated' ? <Button label={t('Load more actions')} variant="secondary" busy={busy === 'load-more'} onPress={() => void run('load-more', async () => {
      const next = await loadMobileCollectiveActions(actor.selectedHat, 25, model.nextOffset);
      setSnapshot((current) => ({ ...next, actions: [...((current?.actions as any[]) ?? []), ...((next.actions as any[]) ?? [])] }));
    }, false)} disabled={Boolean(busy)} disabledReason={t('Wait for the current action to finish.')} /> : null}
    {manage ? <Card>{chapterScope ? <Body muted>{t('Actions you create here are for your campaign.')}</Body> : null}{editor()}</Card> : null}
  </Screen>;
}

// Record 12818 (ios-member-149, ios-vp-088): a goal's progress was only words
// ("66% of goal"). A 0-100 track in the chart's first series colour now sits
// under them; a reached goal fills it.
function GoalTrack({ percent }: { percent: number }) {
  const theme = useTheme();
  const shown = Math.max(0, Math.min(100, percent));
  return <View style={[styles.goalTrack, { backgroundColor: theme.muted }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><View style={[styles.goalFill, { width: `${shown}%`, backgroundColor: pulsePalette(theme).series[0] }]} /></View>;
}
