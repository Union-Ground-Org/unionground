import { pulseCards } from '../components/AdaptiveCards';
import { AFTER_THE_CHARTS, Half, HalfColumns } from '../components/HalfColumns';
import { PulseSearchEmptyState, PulseSearchField } from '../components/PulseStrip';
import { usePulseStrip, usePulseStripControls } from './usePulseStripControls';
import { matchingSavedPulseCharts, pulseCardMetadataMatchesQuery, pulseTextMatchesQuery } from '../lib/pulseStrip';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useFocusEffect, useRouter } from 'expo-router';
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, Pressable, View } from 'react-native';
import { PulseCatalogCard, PulseExpandSheet } from '../components/PulseCatalog';
import { SheetRevealContext, type RevealInSheet } from '../components/sheetReveal';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage, StatusPill } from '../components/ui';
import { useNativeTabContentInset } from '../lib/chrome';
import { leadershipPulseForDisplay, portfolioLeadershipHat, type LeadershipHat, type LeadershipPulse } from '../lib/leadershipPulse';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { pulseUpdated, savedPulseChartsDrawn, sharedPulsePeriod, type PulseCard } from '../lib/pulseCatalog';
import { CASEWORK_CHARTS, caseworkTitle, isCaseworkKey } from '../lib/pulseCasework';
import type { SavedChart } from '../lib/savedPulseCharts';
import { loadLeadershipPulse } from '../services/leadershipPulse';
import { ReadDeadlineError, withReadDeadline } from '../lib/readDeadline';
import { loadPulseCasework, pulseCaseworkClient } from '../services/pulseCasework';
import { GLANCE_PARTS, glanceCard, type GlancePartKey } from '../services/pulseGlance';
import { isReadyPulseKey, loadReadyPulseChart, readyPulseCard, readyPulseGroup, readyPulseLegacyKey, readyPulseTitle, type ReadyPulseHat, type ReadyPulseKey } from '../services/pulseReadyCharts';
import { arrangePulse, cardLayoutKey, createPulseLayoutSession, layoutAsRead, layoutKind, layoutWithout, moveLayoutEntry, pulseLayoutClient, PulseLayoutSaveError, repeatPulseSteps, savedLayoutKey, stillUnplaced, standardLayoutEntries, standingPulseSteps, type PulseAct, type PulseLayout, type PulseLayoutEntry, type PulseLayoutSaveFailure, type PulseLayoutSession, type PulseStep, type SharedPulseLayout } from '../services/pulseLayout';
import { createCapturedSessionRpcClient } from '../services/supabase';
import { useMemberNavigationLabels } from '../services/memberSwitches';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { NoChapterYetMessage, useConfirmedNoChapter } from './NoChapterYet';
import { usePulseOpening } from './PulseOpeningPreference';
import { SavedChartRecovery } from './SavedChartRecovery';
import { SavedChartSlot, chartCardDetails, useSavedPulseCharts, useSavedPulseChartsStatus, type PulseBuildAction, type SavedPulseChartsStatus } from './SavedPulseCharts';
import { usePulseHistory } from './usePulseHistory';
import { WeeklyCheckInWeeks } from './WeeklyCheckInWeeks';

const READY_GROUPS: readonly ReturnType<typeof readyPulseGroup>[] = ['Meetings', 'Workers', 'Voice'];

const PULSE_ROLE_LABELS: Record<LeadershipHat, NativeUiKey> = {
  coordinator: 'Campaign lead',
  advisor: 'Advisor',
  admin: 'Admin',
  president: 'Campaign chair',
  vp: 'Campaign chair',
};

export function pulseSessionKey(app: ReturnType<typeof useApp>): string {
  return JSON.stringify([app.mode, app.session?.user.id, app.session?.access_token, app.organizationID, app.dashboard?.member.chapterID, app.sessionRestricted]);
}

export default function LeadershipPulseScreen({ hat }: { hat: LeadershipHat }) {
  const app = useApp();
  return <LeadershipPulseContent key={`${hat}:${pulseSessionKey(app)}`} hat={hat} />;
}
// #12782: one guard for both the read and the loading line (#12900).
function leadershipReadDue(mode: ReturnType<typeof useApp>['mode'], session: ReturnType<typeof useApp>['session'], organizationID: ReturnType<typeof useApp>['organizationID'], workspaceReady: boolean, hat: LeadershipHat, chapterID: string | null, sessionRestricted: boolean): boolean {
  return mode === 'authenticated' && Boolean(session) && Boolean(organizationID) && workspaceReady && (portfolioLeadershipHat(hat) || Boolean(chapterID)) && !sessionRestricted;
}
function LeadershipPulseContent({ hat }: { hat: LeadershipHat }) {
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const { mode, session, organizationID, dashboard, sessionRestricted } = useApp();
  const [readData, setData] = useState<LeadershipPulse | null>(null), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false), [attempt, retry] = useState(0);
  const { viewerZone } = useSessionViewerTimeZone(attempt);
  const data = useMemo(() => leadershipPulseForDisplay(readData, language), [readData, language]);
  const [expanded, setExpanded] = useState<string | null>(null), [rawPage, setPage] = useState(0);
  const preference = usePulseOpening(), router = useRouter(), tabInset = useNativeTabContentInset();
  const defaultWeekOpen = preference.failed || preference.value?.opening !== 'charts';
  const strip = usePulseStripControls({
    ready: Boolean(data),
    defaultWeekOpen,
  });
  const { resetWeekOverride } = strip;
  const workspaceReady = Boolean(dashboard), chapterID = dashboard?.member.chapterID ?? null;
  // #12782 (audit android-coordinator-020): a load the screen is about to start, or
  // one waiting for the screen's focus, says so; the page is never blank meanwhile.
  const loadExpected = leadershipReadDue(mode, session, organizationID, workspaceReady, hat, chapterID, sessionRestricted);
  // #9594: a person in no chapter has no chapter to select on Home. Say what
  // the figures need and who adds members to a chapter instead.
  const noChapter = useConfirmedNoChapter();
  const { chapterTerm, chaptersTerm } = useMemberNavigationLabels({ chapter: noChapter && language === 'en' });
  // History is per chapter; a chapterless advisor reads none rather than a failure.
  const history = usePulseHistory(hat, attempt, Boolean(chapterID));
  const charts = useSavedPulseCharts();
  const chartsStatus = useSavedPulseChartsStatus();
  // Adding or removing a built chart changes the keys the server offers, so
  // the layout is read again; a list still loading is no change.
  const layout = usePulseLayout(hat, attempt, charts ? charts.map((chart) => chart.id).sort().join(',') : null, chartsStatus);
  useFocusEffect(useCallback(() => {
    // #9459 M3-2: a hung read ends at the shared deadline, as on the other Pulse screens (#8769).
    const controller = new AbortController(), read = new AbortController(); setData(null); setExpanded(null); setFailed(false); setPage(0); resetWeekOverride();
    const load = () => {
      if (!leadershipReadDue(mode, session, organizationID, workspaceReady, hat, chapterID, sessionRestricted) || !session || !organizationID) return;
      setBusy(true);
      void withReadDeadline(loadLeadershipPulse(session, hat, organizationID, chapterID, read.signal))
        .then((value) => { if (!controller.signal.aborted) setData(value); })
        .catch((error: unknown) => { if (error instanceof ReadDeadlineError) read.abort(); if (!controller.signal.aborted) setFailed(true); })
        .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    };
    load();
    const listener = AppState.addEventListener('change', (state) => { if (state !== 'active') { controller.abort(); read.abort(); setData(null); setExpanded(null); setBusy(false); } else retry((value) => value + 1); });
    return () => { controller.abort(); read.abort(); listener.remove(); };
  }, [resetWeekOverride, mode, session, organizationID, workspaceReady, chapterID, sessionRestricted, hat, attempt]));
  const selected = useSelectedPulseCharts(layout.current, attempt, hat, data?.cards ?? []);
  const { fixed, ready } = selected;
  const weekHref = data?.week.href;
  const allCards = data ? [...fixed, ...history.cards, ...ready] : [];
  useEffect(() => { setPage(0); }, [strip.query]);
  const trimmedQuery = strip.query.trim();
  const rawHealth = fixed.find((item) => item.id === 'health') ?? null;
  const matchedHealthRows = rawHealth
    ? (!trimmedQuery || pulseCardMetadataMatchesQuery(rawHealth, trimmedQuery, locale)
      ? rawHealth.rows
      : rawHealth.rows.filter((row) => pulseTextMatchesQuery([row.label, catalogLabel(row.label)], trimmedQuery, locale)))
    : [];
  const healthCount = matchedHealthRows.length;
  const page = Math.min(rawPage, Math.max(0, Math.ceil(healthCount / 20) - 1));
  const pagedHealthRows = matchedHealthRows.slice(page * 20, page * 20 + 20);
  const cards = data ? [...fixed.map((item) => item.id === 'health' ? { ...item, rows: pagedHealthRows } : item), ...history.cards, ...ready] : [];
  // Without a saved layout this is the standard Pulse, unchanged. A saved
  // layout orders the cards, pins some above This week and skips any card
  // the person cannot see now.
  // A ready-made chart the person added always draws its card, with its
  // withheld or unavailable note when there are no figures to show.
  const arranged = arrangePulse(layout.current, allCards.map((card) => ({ id: card.id, drawable: card.rows.length > 0 || card.open === true || card.id.startsWith('ready:') })), (charts ?? []).map((chart) => chart.id));
  const customized = Boolean(layout.current?.customized);
  const pick = (ids: string[]) => ids.flatMap((id) => cards.filter((card) => card.id === id));
  const pinnedCards = pick(arranged.pinned), shownCards = pick(arranged.cards), drawnCards = [...pinnedCards, ...shownCards];
  const inset = tabInset;
  const filteredPinned = strip.filterCards(pinnedCards);
  const filteredShown = strip.filterCards(shownCards);
  const filteredDrawn = [...filteredPinned, ...filteredShown];
  const pulseTools = usePulseStrip(strip, filteredDrawn);
  const matchingSaved = matchingSavedPulseCharts(charts, arranged.saved, true, strip.query, locale, (chart) => chartCardDetails(chart, language));
  const sharedPeriod = sharedPulsePeriod(filteredDrawn, trimmedQuery ? matchingSaved.length : savedPulseChartsDrawn(charts, arranged.saved));
  const firstHistoryID = filteredDrawn.find((item) => history.cards.some((card) => card.id === item.id))?.id ?? null;
  const historyFooter = (id: string) => history.canLoadOlder && id === firstHistoryID ? { label: t('Load older weeks'), onPress: history.loadOlder, busy: history.busy } : null;
  const nothingOn = customized && !drawnCards.length && !arranged.saved?.length;
  const currentLayout = layout.current;
  return <Screen tabRoot wideLayout="full" bottomInset={inset} refreshing={busy} onRefresh={() => retry((value) => value + 1)}>
    {/* Record 12862 (ios-advisor-114, android-coordinator-133): title, scope and stamp read as one header. */}
    <View style={{ gap: spacing.xs }}>
      <Heading>{catalogLabel('Pulse')}</Heading><Body muted>{t(PULSE_ROLE_LABELS[hat])} · {catalogLabel('Campaign and organization totals')}</Body>
      {/* #12805 (ios-coordinator-198): the stamp line keeps its place and the figures load as skeleton cards, so the page does not jump when they arrive. */}
      {data ? <Body muted>{pulseUpdated(data.updatedAt, language, viewerZone, regionalFormats)}</Body> : failed ? null : <Body muted accessibilityElementsHidden importantForAccessibility="no-hide-descendants" numberOfLines={1}>{' '}</Body>}
      {/* The time frame every shown card shares shows once, here. */}
      {data && sharedPeriod ? <Body muted>{catalogLabel(sharedPeriod)}</Body> : null}
    </View>
    <SavedChartRecovery />
    {mode === 'authenticated' && (!session || !organizationID || !dashboard) ? <StateMessage title={t('Leadership records are getting ready')} body={t('Your current workspace must load before these figures can be checked.')} /> : null}
    {/* Every hat but the organization-wide advisor portfolio counts one selected chapter. */}
    {mode === 'authenticated' && session && organizationID && workspaceReady && !chapterID && !portfolioLeadershipHat(hat) ? (noChapter ? <NoChapterYetMessage place="pulse" language={language} chapterText={(text) => nativeChapterText(text, chapterTerm, language, chaptersTerm)} /> : <StateMessage title={t('Choose a campaign to see these figures')} body={t('Leadership figures for this role are counted for one campaign. Select your campaign on Home, then return to Pulse.')} />) : null}
    {!data && !failed && (busy || loadExpected) ? <StateMessage loading title={t('Checking your current role and reporting populations…')} body={t('Your charts appear here once the figures arrive.')} /> : busy ? <Body muted>{t('Checking your current role and reporting populations…')}</Body> : null}
    {failed ? <StateMessage title={t('Leadership Pulse could not load')} body={t('Leadership figures didn’t load. Try again.')} action={<Button label={t('Retry leadership Pulse')} onPress={() => retry((value) => value + 1)} />} /> : null}
    {data ? <>
      {pulseTools}
      {strip.searchOpen ? <PulseSearchField value={strip.query} onChangeText={strip.setQuery} onClose={strip.closeSearch} /> : null}
      <SavedChartSlot position="pinned" order={arranged.saved} query={strip.query} />
      {filteredPinned.length ? <><Heading level={2}>{t('Pinned on your Pulse')}</Heading>{pulseCards(filteredPinned.map((item) => <PulseCatalogCard key={item.id} card={item} sharedPeriod={sharedPeriod} chartStyle={strip.chartStyle} onOpen={() => setExpanded(item.id)} footerAction={historyFooter(item.id)} />))}</> : null}
      {/* Record 15492: beside a fold or hinge the charts stand in
          both halves, the first of them next to these controls. */}
      <HalfColumns>
      <Half side="left" order={0}>
      <LayoutNotices layout={layout} />
      {layout.current ? <Button label={t('Customize your Pulse')} variant="quiet" focusRef={layout.target('customize')} onPress={() => layout.setOpen(true)} /> : null}
      {preference.failed ? <Body muted>{t('Your opening choice could not be checked. This week is shown first.')}</Body> : null}
      {!preference.failed && preference.value?.opening === 'charts' ? <Button label={t(strip.weekVisible ? 'Hide This week' : 'Show This week')} variant="secondary" onPress={strip.toggleWeek} /> : null}
      {strip.weekVisible ? <Card>
        <Heading level={2}>{t('This week')}</Heading>
        {data.week.needsAttention ? <StatusPill label={t('Needs attention')} tone="due" /> : null}
        <Heading level={3}>{data.week.title}</Heading>
        <Body>{data.week.detail}</Body>
        {data.week.guidance ? <Body>{data.week.guidance}</Body> : null}
        {weekHref ? <Button label={t('Open your desk')} onPress={() => router.push(weekHref as never)} /> : null}
      </Card> : null}
      {history.failed ? <><Body muted>{t('Weekly history didn’t load. Refresh to try again.')}</Body><Button label={t('Retry weekly history')} variant="secondary" onPress={history.retry} /></> : null}
      {nothingOn ? <Body muted>{t('Your Pulse has no charts on it. Open Customize to add some.')}</Body> : null}
      {trimmedQuery && filteredDrawn.length === 0 && matchingSaved.length === 0 ? (
        <PulseSearchEmptyState
          query={strip.query}
          loading={chartsStatus === 'pending' || history.busy || layout.reading || selected.loading}
          incomplete={chartsStatus === 'failed' || history.failed || layout.readFailed || selected.incomplete}
          onReset={strip.clearSearch}
        />
      ) : null}
      </Half>
      {/* Load older weeks is a quiet text button in the foot of the first weekly history card. */}
      {pulseCards(filteredShown.map((item) => <PulseCatalogCard key={item.id} card={item} sharedPeriod={sharedPeriod} chartStyle={strip.chartStyle} onOpen={() => setExpanded(item.id)}
        footerAction={historyFooter(item.id)} />), true)}
      <Half side="left" order={AFTER_THE_CHARTS}>
      <WeeklyCheckInWeeks attempt={attempt} hidden={Boolean(trimmedQuery)} />
      {healthCount > 20 && filteredDrawn.some((item) => item.id === 'health') ? <View style={{ gap: spacing.sm }}><Body muted>{t('Campaign page {page} of {pages}', { page: page + 1, pages: Math.ceil(healthCount / 20) })}</Body><Button label={t('Previous campaigns')} variant="secondary" disabled={page === 0} disabledReason={t('This is the first page.')} onPress={() => { setExpanded(null); setPage((value) => value - 1); }} /><Button label={t('Next campaigns')} variant="secondary" disabled={(page + 1) * 20 >= healthCount} disabledReason={t('This is the last page.')} onPress={() => { setExpanded(null); setPage((value) => value + 1); }} /></View> : null}
      <PulseExpandSheet key={expanded ?? 'closed'} card={filteredDrawn.find((item) => item.id === expanded) ?? drawnCards.find((item) => item.id === expanded) ?? null} chartStyle={strip.chartStyle} onClose={() => setExpanded(null)} />
      <SavedChartSlot position="catalogue" order={arranged.saved} query={strip.query} customize={currentLayout ? {
        open: layout.open, close: () => layout.setOpen(false),
        render: (build) => <CustomizeContent layout={layout} current={currentLayout} cards={allCards} replaced={selected.replacedCards} charts={charts} build={build} />,
      } : undefined} />
      {currentLayout ? <PulseAddChartCard onPress={() => layout.setOpen(true)} /> : null}
      </Half>
      </HalfColumns>
    </> : null}
  </Screen>;
}

export function PulseAddChartCard({ onPress }: { onPress: () => void }) {
  const { t } = useNativeUi(), theme = useTheme();
  const [focused, setFocused] = useState(false);
  const label = t('Add a chart'), hint = t('Browse charts for your Pulse.');
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
    onPress={onPress} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => ({ minHeight: minimumTouchTarget, borderWidth: focused ? 2 : 1, borderStyle: focused ? 'solid' : 'dashed',
      borderColor: focused ? theme.ring : theme.border, backgroundColor: pressed ? theme.secondary : theme.card,
      borderRadius: radii.cardRadius, padding: spacing.md - (focused ? 1 : 0) })}>
    <Heading level={3}>{label}</Heading>
    <Body muted>{hint}</Body>
  </Pressable>;
}

// The ready-made charts on this person's saved layout, and the ones to read for
// them. At a glance (#13551) is drawn from three other charts' cards, so those
// are read for it, once, whether or not they are on the Pulse themselves.
const isLoadedPulseKey = (key: string) => isReadyPulseKey(key) && key !== 'ready:at-a-glance';
function pulseChartKeys(layout: PulseLayout | null) {
  const entries = layout?.customized ? layout.entries.map(({ key }) => key) : [];
  const drawn = entries.filter((key) => isCaseworkKey(key) || (isReadyPulseKey(key) && layout!.options.includes(key)));
  const read = [...new Set<string>([...drawn, ...(drawn.includes('ready:at-a-glance') ? GLANCE_PARTS : [])])].sort();
  return { drawn, casework: read.filter(isCaseworkKey).join(','), ready: read.filter(isLoadedPulseKey).join(',') };
}

// #8927 slice 3: the Casework charts to read, once per change of that set,
// refresh, focus or return to the app. Nothing is read for a chart the Pulse
// does not need, and a chart arrives once, when its read has answered; the
// standard Pulse reads none.
function useCaseworkCharts(keys: string, attempt: number) {
  const { mode, session, organizationID, dashboard, sessionRestricted } = useApp();
  const { language } = useNativeUi();
  const chapterID = dashboard?.member.chapterID ?? null;
  const [loaded, setLoaded] = useState<{ keys: string; language: typeof language; cards: PulseCard[] } | null>(null);
  const canRead = mode === 'authenticated' && session && organizationID && chapterID && !sessionRestricted;
  useFocusEffect(useCallback(() => {
    if (!keys || !canRead || !session || !chapterID) return;
    const controller = new AbortController();
    setLoaded(null);
    let client: ReturnType<typeof pulseCaseworkClient>;
    try { client = pulseCaseworkClient(session); } catch {
      setLoaded({ keys, language, cards: [] });
      return;
    }
    void loadPulseCasework(client, keys.split(','), chapterID, controller.signal, language).then((cards) => { if (!controller.signal.aborted) setLoaded({ keys, language, cards }); });
    const listener = AppState.addEventListener('change', (state) => { if (state !== 'active') { controller.abort(); setLoaded(null); } });
    return () => { controller.abort(); listener.remove(); };
  }, [keys, attempt, canRead, session, chapterID, language]));
  const cards = canRead && loaded?.keys === keys && loaded.language === language ? loaded.cards : null;
  return {
    cards: cards ?? [],
    loading: Boolean(keys && canRead && !cards),
    failed: Boolean(keys && (!canRead || cards?.length === 0)),
  };
}

// Each selected chart can finish independently. Layout removal, scope remount,
// backgrounding and a new refresh all stop an old response from drawing.
function useReadyPulseCharts(keys: string, attempt: number, hat: ReadyPulseHat) {
  const { mode, session, organizationID, dashboard, sessionRestricted } = useApp();
  const { language } = useNativeUi();
  const chapterID = dashboard?.member.chapterID ?? null;
  const signature = JSON.stringify([keys, attempt, language]);
  const [loaded, setLoaded] = useState<{ signature: string; cards: Partial<Record<ReadyPulseKey, PulseCard>> } | null>(null);
  const canRead = mode === 'authenticated' && session && organizationID && chapterID && !sessionRestricted;
  useFocusEffect(useCallback(() => {
    if (!keys || !canRead || !session || !organizationID || !chapterID) return;
    const controller = new AbortController();
    setLoaded(null);
    for (const key of keys.split(',').filter(isLoadedPulseKey)) {
      void loadReadyPulseChart(() => createCapturedSessionRpcClient(session), { chapterID, organizationID, callerID: session.user.id, hat }, key, language, controller.signal).then((card) => {
        if (!controller.signal.aborted) setLoaded((prior) => ({
          signature, cards: { ...(prior?.signature === signature ? prior.cards : {}), [key]: card },
        }));
      });
    }
    const listener = AppState.addEventListener('change', (state) => { if (state !== 'active') { controller.abort(); setLoaded(null); } });
    return () => { controller.abort(); listener.remove(); };
  }, [keys, signature, canRead, session, organizationID, chapterID, language, hat]));
  if (!canRead || !keys) return { cards: [], loading: false, failed: Boolean(keys) };
  const cards = loaded?.signature === signature ? loaded.cards : {};
  const selected = keys.split(',').filter(isLoadedPulseKey);
  return {
    cards: selected.map((key) => cards[key] ?? readyPulseCard(key, language, 'loading')),
    loading: selected.some((key) => !cards[key]),
    failed: false,
  };
}

// Check the sources before arrangement can drop a card with no rows and
// before search can filter out a loading placeholder or an unavailable card.
function useSelectedPulseCharts(layout: PulseLayout | null, attempt: number, hat: ReadyPulseHat, base: PulseCard[]) {
  const { language } = useNativeUi();
  const keys = pulseChartKeys(layout);
  const casework = useCaseworkCharts(keys.casework, attempt);
  const charts = useReadyPulseCharts(keys.ready, attempt, hat);
  const read = [...casework.cards, ...charts.cards];
  const part = (key: GlancePartKey) => read.find(({ id }) => id === key) ?? ((isCaseworkKey(key) ? casework : charts).loading ? 'loading' : 'unavailable');
  const glance = keys.drawn.includes('ready:at-a-glance') && !charts.failed ? [glanceCard({
    'ready:open-overdue': part('ready:open-overdue'), 'ready:meeting-turnout': part('ready:meeting-turnout'), 'ready:member-actions': part('ready:member-actions'),
  }, language)] : [];
  const ready = [...read.filter(({ id }) => keys.drawn.includes(id)), ...glance];
  const replaced = new Set(ready.map(({ id }) => isReadyPulseKey(id) ? readyPulseLegacyKey(id) : undefined));
  const fixed = base.filter(({ id }) => !replaced.has(cardLayoutKey(id)));
  const selected = fixed.filter(({ id }) => !layout?.customized || !layout.options.includes(cardLayoutKey(id))
    || layout.entries.some(({ key }) => key === cardLayoutKey(id)));
  return {
    fixed, ready, replacedCards: base.filter(({ id }) => replaced.has(cardLayoutKey(id))),
    loading: casework.loading || charts.loading,
    incomplete: casework.failed || charts.failed || [...selected, ...read].some((card) => card.unavailable),
    hasPoll: selected.some(({ id }) => id === 'poll'),
  };
}

// Member and steward surfaces use the same owner-only editor and read path as
// leadership. Prefer a selected ready chart over its fixed predecessor.
export function useChapterPulseCards(hat: 'member' | 'steward', attempt: number, fixed: PulseCard[]) {
  const charts = useSavedPulseCharts();
  const chartsStatus = useSavedPulseChartsStatus();
  const layout = usePulseLayout(hat, attempt, charts ? charts.map(({ id }) => id).sort().join(',') : null, chartsStatus);
  const selected = useSelectedPulseCharts(layout.current, attempt, hat, fixed);
  const catalogue = [...selected.fixed, ...selected.ready];
  const arranged = arrangePulse(layout.current, catalogue.map(({ id, rows, open }) => ({ id, drawable: rows.length > 0 || open === true || id.startsWith('ready:') })), (charts ?? []).map(({ id }) => id));
  const pick = (ids: string[]) => ids.flatMap((id) => catalogue.filter((card) => card.id === id));
  const pinned = pick(arranged.pinned);
  const current = layout.current;
  return {
    layout, pinned, shown: pick(arranged.cards), order: arranged.saved, charts, chartsStatus,
    loading: selected.loading, incomplete: selected.incomplete, hasPoll: selected.hasPoll,
    /** Saved charts the page draws; unpinned ones only while its catalogue slot shows (ledger 1496). */
    savedDrawn: (catalogueShown: boolean) => savedPulseChartsDrawn(charts, arranged.saved, catalogueShown),
    customize: current ? {
      open: layout.open, close: () => layout.setOpen(false),
      render: (build: PulseBuildAction | null) => <CustomizeContent layout={layout} current={current} cards={catalogue} replaced={selected.replacedCards} charts={charts} build={build} />,
    } : undefined,
  };
}

// place: where in Customize the change was made, so what it says shows there
// and not at the top of a sheet the person has scrolled past (#14614). page: it
// was made again from the Pulse page, which then says it as well.
type Undo = { message: string; label: string; expired: string; entries: PulseLayoutEntry[] | null; focus: string; expiredFocus: string; place: string; page?: boolean; until: number };
type UndoOffer = Omit<Undo, 'until'>;
// #16622: what was pressed since the last saved layout, with where focus went
// and the Undo it had, so a change that did not save is made again as it was made.
type MadeStep = PulseStep & { focus: string; offer?: UndoOffer };
type UnsavedStep = MadeStep & { change: number; until: number };
// A change that did not save, the layout it was made on and the presses it is
// made of. unplaced: the cards on it whose move could not be repeated. earlier:
// the Undo of the layout that is still saved.
type UnsavedChange = { entries: PulseLayoutEntry[] | null; base: PulseLayoutEntry[] | null; reason: PulseLayoutSaveFailure; steps: UnsavedStep[]; unplaced: string[]; earlier: Undo | null };
const UNPLACED: NativeUiKey = 'Your change was made again, but one chart could not be put in the place you chose.';
const heldEntries = (layout: PulseLayout) => (layout.customized ? layout.entries : null);
const heldLayout = (layout: PulseLayout) => JSON.stringify(heldEntries(layout));
type LayoutControl = ReturnType<typeof usePulseLayout>;
// A sheet line a remount would lose (a token refresh, a
// hat, chapter or organization change, a restriction) waits here for the next
// mount of the same person, organization, chapter and hat, and is cleared by
// a mount for anyone else or for no one. It holds only which line is owed and
// the withdrawn layout's keys, never figures. refused is the layout a
// didn't-save line is about, so a read showing the server holds it clears it.
// settling: per owner, the writes still out from screens that unmounted. No
// read may decide a carried line while it is above zero (#9405,
// R-9405S): every unmounted screen of the layout must have settled. Every
// call ends under the read deadline, so it always returns to zero, and it is
// keyed by the owner, so it never reaches another person or layout.
// #9409: newest is the outcome of the newest edit an old screen
// reported, by editOrder (it grows with every edit on every screen), never by
// arrival: failure is the notice owed for the newest edit. The layout under
// refused lets a later read clear the notice if it confirms that edit. A saved
// or pause-covered newest edit owes no notice and supersedes older outcomes.
type Outcome = { order: number; failure: PulseLayoutSaveFailure | null; refused: string | null };
type OwedLine = { person: string; newest: Outcome | null; maybe: string | null };
const owedLines = new Map<string, OwedLine>(), owedListeners = new Set<() => void>(), settling = new Map<string, number>();
let editOrder = 0;
const unsettled = (owner: string) => (settling.get(owner) ?? 0) > 0;
const newer = (a: Outcome | null | undefined, b: Outcome | null | undefined) => (!a || (b && b.order > a.order) ? b ?? null : a);
function oweLine(owner: string, line: OwedLine) {
  const before = owedLines.get(owner);
  owedLines.set(owner, { person: line.person, newest: newer(before?.newest, line.newest), maybe: line.maybe ?? before?.maybe ?? null });
  owedListeners.forEach((listener) => listener());
}
// #8927 slice 3: this person's Pulse layout for the selected chapter and the
// held hat. The session lives as long as this mount, and the screen remounts
// for another person, organization, chapter, hat or session state, so a layout
// is never shown or saved across them. A change shows at once and is written
// in order; a write that fails or runs out of time puts back the last saved
// layout and reads the server again before anything else is written.
function usePulseLayout(hat: ReadyPulseHat, attempt: number, chartIDs: string | null, chartStatus: SavedPulseChartsStatus) {
  const { mode, session, organizationID, dashboard, sessionRestricted } = useApp();
  const person = mode === 'authenticated' ? session?.user?.id ?? '' : '';
  const owner = JSON.stringify([person, organizationID, dashboard?.member.chapterID ?? null, hat]);
  const [store] = useState<PulseLayoutSession | null>(() => {
    const chapterID = dashboard?.member.chapterID;
    if (mode !== 'authenticated' || !session || !chapterID || sessionRestricted) return null;
    try { return createPulseLayoutSession(pulseLayoutClient(session), chapterID, hat); } catch { return null; } // swallow-ok: no secure backend means no layout; the standard Pulse shows
  });
  const [saved, setSaved] = useState<PulseLayout | null>(null);
  // #14614: what a share (true) or stop (false) asked for when its answer was
  // lost and could not be read back; null otherwise. It outlives the sheet.
  const [shareUnknown, setShareUnknown] = useState<boolean | null>(null), [sharing, setSharing] = useState(false);
  const [draft, setDraft] = useState<PulseLayoutEntry[] | null | undefined>(undefined);
  const [readFailed, setReadFailed] = useState(false), [saveFailure, setSaveFailure] = useState<PulseLayoutSaveFailure | null>(null), [reads, reread] = useState(0), [reading, setReading] = useState(false);
  const [undo, setUndo] = useState<Undo | null>(null), [expired, setExpired] = useState<{ text: string; place: string; page?: boolean } | null>(null), [unsaved, setUnsaved] = useState<UnsavedChange | null>(null), [open, setOpen] = useState(false), [focus, setFocus] = useState<string | null>(null);
  // The layout this screen last knew the server to hold, for a change that fails.
  const held = useRef<PulseLayoutEntry[] | null>(null);
  // The Undo that belongs to that layout, and the presses made since. unanswered:
  // a save of these got no answer, so a layout read back names no phone (#16622).
  const heldUndo = useRef<Undo | null>(null), steps = useRef<UnsavedStep[]>([]), unanswered = useRef(false);
  const [remark, setRemark] = useState<NativeUiKey[]>([]);
  // Each layout made since the last saved one, with the moved cards on it that are
  // not in the place chosen for them, until the person was told. A read that finds
  // one of these layouts saved tells them when the save's own answer did not.
  const misplaced = useRef(new Map<string, string[]>());
  // #14614: Customize lends its sheet's scroll; a change with an Undo, and the Undo, stay in view.
  const reveal = useRef<RevealInSheet>(() => undefined), follow = useRef(false);
  useLayoutEffect(() => { if (saved) held.current = heldEntries(saved); }, [saved]);
  const changes = useRef(0), ignoreBelow = useRef(0), live = useRef(false), targets = useRef(new Map<string, View>());
  useEffect(() => { live.current = true; return () => { live.current = false; store?.pause(); }; }, [store]);
  // builtOn is the built-chart set the newest landed read was built on.
  // From the first known set on, Customize is editable only while the chart
  // list is known and equal to it. A list that is reloading or failed (null)
  // or changed withdraws the controls in that same render, and a known,
  // different set is read again before they return. Never known and read on
  // nothing (both null) is equal: the entries then hold only the server's keys.
  const latestCharts = useRef<string | null>(null), currentCharts = useRef<string | null>(null), wasUnsettled = useRef(false);
  const [builtOn, setBuiltOn] = useState<string | null>(null), [owed, setOwed] = useState(false), [maybeUnsaved, setMaybeUnsaved] = useState(false);
  const withdrawn = useRef<string | null>(null), coveredBelow = useRef(0), lines = useRef<{ failure: PulseLayoutSaveFailure | null; maybe: boolean }>({ failure: null, maybe: false });
  // refused: the layout this mount's didn't-save line is about (null when the
  // line is the existing failed-save case). carried: the line came from an
  // earlier mount; once this mount has drawn its notices (drawn) it is not
  // carried again.
  const refused = useRef<string | null>(null), carried = useRef(false), drawn = useRef(false);
  // #9405: a carried line is decided only by a read that started
  // after every unmounted screen of this layout had no write out (readSeq
  // above verifyAfter, settling at zero). Until then a carried didn't-save waits in
  // pendingFail and a carried may-not-have-saved line is not cleared.
  // outstanding: this mount's writes still waiting for their answer.
  // pendingFail: the newest carried outcome that owes a line, still to be
  // decided; seen: the order of the newest carried outcome this mount took;
  // lineOrder: the edit a shown didn't-save line is about; mine: the outcome
  // of this mount's own latest edit once it settled (null while it is out).
  const outstanding = useRef(0), readSeq = useRef(0), verifyAfter = useRef(0), carriedMaybe = useRef(false), pendingFail = useRef<Outcome | undefined>(undefined);
  const seen = useRef(0), lineOrder = useRef(0), mine = useRef<Outcome | null>(null);
  const chartsUnsettled = chartIDs !== builtOn;
  // What this mount shows, so a remount can carry it; and the
  // line a remount left for this person, organization, chapter and hat. Any
  // other person's (or a signed-out) mount clears every line left for others.
  useLayoutEffect(() => { lines.current = { failure: saveFailure, maybe: maybeUnsaved }; });
  useEffect(() => {
    const take = () => {
      for (const [key, line] of owedLines) if (!person || line.person !== person) owedLines.delete(key);
      const line = store && live.current ? owedLines.get(owner) : undefined;
      if (!line) return;
      owedLines.delete(owner);
      // A change made on this mount is newer than the one the line is about.
      if (changes.current > 0) return;
      // Only an outcome newer than any this mount took counts. A newest edit
      // that saved, or that a pause line names, owes no didn't-save line.
      const outcome = line.newest;
      if (outcome && outcome.order > seen.current) {
        seen.current = outcome.order;
        if (outcome.failure) { pendingFail.current = outcome; carried.current = true; drawn.current = false; }
        else { pendingFail.current = undefined; refused.current = null; setSaveFailure(null); }
      }
      if (line.maybe !== null) { carried.current = true; drawn.current = false; withdrawn.current = line.maybe; carriedMaybe.current = true; setMaybeUnsaved(true); }
      // Every write of the screen that left it has settled: read again (unless the first read is still to start) and decide then.
      if (!unsettled(owner) && (pendingFail.current !== undefined || carriedMaybe.current)) { verifyAfter.current = readSeq.current; if (readSeq.current > 0) reread((value) => value + 1); }
    };
    take(); owedListeners.add(take);
    return () => {
      owedListeners.delete(take);
      if (store && outstanding.current > 0) settling.set(owner, (settling.get(owner) ?? 0) + outstanding.current);
      // The newest outcome this mount knows: its own latest edit's (none while
      // that edit is still out: its settle reports it), or else a carried one
      // still undecided, a carried line not yet drawn, or the order it took.
      const again = !(carried.current && drawn.current);
      const newest = changes.current > 0 ? mine.current
        : pendingFail.current ?? (lines.current.failure && again ? { order: lineOrder.current, failure: lines.current.failure, refused: refused.current } : seen.current > 0 ? { order: seen.current, failure: null, refused: null } : null);
      const maybe = lines.current.maybe && again ? withdrawn.current : null;
      if (store && (newest || maybe !== null)) oweLine(owner, { person, newest, maybe });
    };
  }, [store, owner, person]);
  // #9394: the moment a landed layout's chart set becomes unknown or
  // changes, writes still queued are dropped (pause), the draft and Undo are
  // withdrawn, and a read is owed before editing returns, even if the same set
  // comes back. A write already sent may still land, so an unconfirmed change
  // gets a line that is true either way, cleared if the owed read shows it
  // landed. A layout effect, so no queued write goes out before the pause.
  useLayoutEffect(() => {
    const now = chartsUnsettled && saved !== null;
    if (now && !wasUnsettled.current && store) {
      store.pause(); ignoreBelow.current = changes.current + 1; setOwed(true);
      // The writes this pause drops are named by that line (coveredBelow).
      if (draft !== undefined) { withdrawn.current = JSON.stringify(draft); setMaybeUnsaved(true); coveredBelow.current = ignoreBelow.current; carried.current = false; }
      setDraft(undefined); setUndo(null);
    }
    wasUnsettled.current = now;
  }, [chartsUnsettled, saved, store, draft]);
  useEffect(() => {
    currentCharts.current = chartIDs;
    if (chartIDs !== null) latestCharts.current = chartIDs;
    if (saved && !reading && !readFailed && chartIDs !== null && (chartIDs !== builtOn || owed)) { setReading(true); reread((value) => value + 1); }
  }, [chartIDs, builtOn, saved, reading, readFailed, owed]);
  useFocusEffect(useCallback(() => {
    if (!store) return;
    let current = true;
    // A read starts a new generation: Undo, unsaved changes and every
    // Customize control are withdrawn until it lands, and the session refuses
    // any write meanwhile, so nothing built on an older read is written.
    ignoreBelow.current = changes.current + 1; setReading(true); setDraft(undefined); setUndo(null); setExpired(null); setRemark([]);
    // A read that starts while the chart list is unknown does not settle a read owed for it.
    const basis = latestCharts.current, listKnown = currentCharts.current !== null, readNumber = ++readSeq.current;
    const deciding = () => readNumber > verifyAfter.current && !unsettled(owner);
    void store.load().then((value) => {
      if (!current) return;
      const now = Date.now();
      setUnsaved((change) => change?.earlier && now >= change.earlier.until ? { ...change, earlier: null } : change);
      setSaved(value); setShareUnknown(null); setBuiltOn(basis); if (listKnown) setOwed(false);
      const held = heldLayout(value), decides = deciding();
      if (decides && pendingFail.current !== undefined) {
        const outcome = pendingFail.current; pendingFail.current = undefined;
        if (outcome.refused === null || outcome.refused !== held) { refused.current = outcome.refused; lineOrder.current = outcome.order; drawn.current = false; setSaveFailure(outcome.failure); }
      }
      if (withdrawn.current === held && (decides || !carriedMaybe.current)) setMaybeUnsaved(false);
      if (decides) carriedMaybe.current = false;
      if (refused.current === held) {
        if (mine.current?.order === lineOrder.current) {
          mine.current = { order: lineOrder.current, failure: null, refused: null };
        }
        refused.current = null; setSaveFailure(null);
        // The same layout saved elsewhere looks the same, so its Undo is not given back.
        const last = standingPulseSteps(steps.current).at(-1);
        if (unanswered.current && last?.offer && now < last.until) setRemark(['This layout is saved. We couldn’t confirm that this phone saved it, so Undo isn’t available.']);
      }
      if (misplaced.current.get(held)?.length) setRemark((lines) => [...lines, UNPLACED]);
      misplaced.current.clear();
      unanswered.current = false;
      setReadFailed(false); setReading(false);
    }).catch(() => {
      if (!current) return;
      // A carried line that no read could check is shown.
      if (deciding() && pendingFail.current !== undefined) {
        const outcome = pendingFail.current;
        refused.current = outcome.refused; lineOrder.current = outcome.order; drawn.current = false;
        pendingFail.current = undefined; setSaveFailure(outcome.failure);
      }
      setReadFailed(true); setReading(false);
    });
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') return;
      // Queued writes are dropped; the read on return waits for any write already sent.
      current = false; store.pause(); ignoreBelow.current = changes.current + 1; setDraft(undefined); setUndo(null); setOpen(false);
    });
    return () => { current = false; listener.remove(); };
  }, [store, attempt, reads]));
  const current = useMemo(
    () => saved && draft !== undefined ? { ...saved, customized: draft !== null, entries: draft ?? [] } : saved,
    [saved, draft],
  );
  useEffect(() => {
    const node = focus ? targets.current.get(focus) : undefined;
    if (!focus) return;
    setFocus(null);
    const part = follow.current ? targets.current.get(focus === 'undo' ? 'notice' : focus) : undefined;
    follow.current = false;
    if (node) requestAnimationFrame(() => { if (part) reveal.current(part); AccessibilityInfo.sendAccessibilityEvent(node, 'focus'); });
  }, [focus, current]);
  // After unmount: one write of this screen settled; the owner's count left.
  function settle() { const left = (settling.get(owner) ?? 1) - 1; if (left > 0) settling.set(owner, left); else settling.delete(owner); return left; }
  // made: what was pressed, one press or the ones made again; its last one gives focus and Undo.
  // again: for presses made again, the moved cards that did not get their place.
  function change(next: PulseLayoutEntry[] | null, made: MadeStep[], again?: string[]) {
    if (!store || reading || chartsUnsettled || owed || readFailed) return;
    const id = ++changes.current, order = ++editOrder, until = Date.now() + 30_000, last = made.at(-1), offer = last?.offer, focusTo = last?.focus ?? 'undo';
    if (draft === undefined) { heldUndo.current = standing; steps.current = []; misplaced.current.clear(); }
    // An Undo goes back to a layout of before, and to what was said of it.
    const unplaced = again ?? (last?.act.kind === 'whole' ? misplaced.current.get(JSON.stringify(next)) ?? []
      : last ? stillUnplaced(misplaced.current.get(JSON.stringify(draft ?? null)) ?? [], last.act, next) : []);
    misplaced.current.set(JSON.stringify(next), unplaced);
    steps.current = [...steps.current, ...made.map((step) => ({ ...step, change: id, until }))]; unanswered.current = false;
    const given = offer ? { ...offer, until } : null;
    mine.current = null; refused.current = null; pendingFail.current = undefined; carriedMaybe.current = false; outstanding.current += 1; setDraft(next); setSaveFailure(null); setUnsaved(null); setMaybeUnsaved(false); setExpired(null); setRemark([]); setFocus(focusTo);
    setUndo(given); follow.current = offer !== undefined;
    void store.save(next).then(() => {
      outstanding.current -= 1;
      // #9405: the next screen for this layout waits for this.
      // #9409: this mount's latest edit saved, so no older edit's line is owed.
      const latest = id === changes.current;
      if (latest) mine.current = { order, failure: null, refused: null };
      if (!live.current) { if (settle() === 0 || latest) oweLine(owner, { person, newest: latest ? mine.current : null, maybe: null }); return; }
      if (id < ignoreBelow.current) return;
      setSaved((value) => value && { ...value, customized: next !== null, entries: next ?? [] });
      heldUndo.current = given;
      // What is still waiting is now made on this layout.
      steps.current = steps.current.filter((step) => step.change > id);
      if (latest && unplaced.length) setRemark([UNPLACED]);
      if (latest) { misplaced.current.clear(); setDraft(undefined); }
    }).catch((error: unknown) => {
      outstanding.current -= 1;
      const failure = error instanceof PulseLayoutSaveError ? error.reason : 'unconfirmed';
      const attempted = JSON.stringify(next);
      if (live.current && failure === 'unconfirmed') unanswered.current = true;
      if (live.current && id === changes.current) setUnsaved({ entries: next, base: held.current, reason: failure, steps: steps.current, unplaced, earlier: heldUndo.current });
      // Ledger 660: a change a fresh read, a pause or a remount
      // withdrew is refused by the session before it is sent, or its write
      // failed or ran out of time. It gets the existing line here, or on the
      // next mount for the same layout, unless the chart-list pause's line
      // already names it. The read that withdrew it waits behind the writes,
      // so this lands before that read does; a write that ran out of time may
      // still have landed, so a read that shows this layout clears the line.
      // #9402: the pause's line (carried with the mount) already names it.
      // Withdrawn edits owe at most one line, for the latest edit
      // of this mount. Queued edits coalesce into one write and an older
      // edit's refusal can arrive first, so an older edit owes nothing: if the
      // latest edit saved, every older one did too, and if it did not, its
      // own refusal names the layout the line is about.
      const owes = id >= coveredBelow.current && id === changes.current;
      // #9409: the latest edit's outcome, in edit order; one a pause line names owes no didn't-save.
      if (id === changes.current) mine.current = { order, failure: owes ? failure : null, refused: owes ? attempted : null };
      if (!live.current) {
        // #9405: an unmounted screen also says when its last write
        // settled, so the next screen decides its line on a read after that.
        const left = settle();
        if (id === changes.current || left === 0) oweLine(owner, { person, newest: id === changes.current ? mine.current : null, maybe: null });
        return;
      }
      if (id < coveredBelow.current || (id < ignoreBelow.current && !owes)) return;
      if (id < ignoreBelow.current) { refused.current = attempted; lineOrder.current = order; carried.current = false; setSaveFailure(failure); return; }
      ignoreBelow.current = changes.current + 1;
      refused.current = failure === 'unconfirmed' ? attempted : null; lineOrder.current = order; carried.current = false;
      if (id === changes.current) mine.current = { order, failure, refused: refused.current };
      setDraft(undefined); setUndo(null); setSaveFailure(failure); reread((value) => value + 1);
    });
  }
  function undoLast() {
    const offer = standing;
    if (!offer) return;
    setUndo(null); setUnsaved((value) => value && { ...value, earlier: null });
    // On the page, the controls of the closed sheet are not there to go back to. With the sheet open again they are.
    const onPage = offer.page && !open;
    if (Date.now() >= offer.until) { setExpired({ text: offer.expired, place: offer.place, page: offer.page }); setFocus(onPage ? 'expired' : offer.expiredFocus); }
    else { change(offer.entries, [{ act: { kind: 'whole' }, from: current?.entries ?? [], standard: !current?.customized, to: offer.entries, focus: onPage ? 'customize' : offer.focus }]); follow.current = true; if (draft === undefined) heldUndo.current = null; }
  }
  // A change that did not save can be made again in one press, with its Undo,
  // once a fresh read shows the layout it was made on is still the one saved.
  // If another device changed it meanwhile, sending the old list would undo
  // that, so nothing is offered. A card the server withdrew is no such change:
  // it is left out of both, and a refusal is worth sending again only then.
  const failed = store && saved && unsaved && unsaved.reason !== 'sign-in' && !reading && !chartsUnsettled && !owed && !readFailed
    && JSON.stringify(layoutAsRead(unsaved.base, saved.options)) === heldLayout(saved) ? { ...unsaved, saved } : null;
  const again = (() => {
    if (!failed || !saveFailure) return null;
    const { options } = failed.saved;
    if (failed.reason === 'refused' && layoutAsRead(failed.entries, options)?.length === failed.entries?.length) return null;
    const made = repeatPulseSteps(failed.steps, failed.saved), last = made?.steps.at(-1);
    if (!made || !last) return null;
    const { offer } = last, repeated = [...made.steps.slice(0, -1), offer ? { ...last, offer: { ...offer, entries: made.back, page: !open } } : last];
    const before = failed.unplaced.filter((key) => !made.unplaced.includes(key) && made.entries?.some((entry) => entry.key === key));
    return () => change(made.entries, repeated, [...made.unplaced, ...before]);
  })();
  // The change did not save, so the Undo of the layout still saved stays for the rest of its time.
  const earlier = failed?.earlier ? { ...failed.earlier, entries: layoutAsRead(failed.earlier.entries, failed.saved.options) } : null;
  const standing = undo ?? (earlier && failed && JSON.stringify(earlier.entries) !== heldLayout(failed.saved) ? earlier : null);
  const target = (name: string) => (node: View | null) => { if (node) targets.current.set(name, node); else targets.current.delete(name); };
  // #14614: share or stop sharing this layout row with the
  // chapter, and read what others share. Neither changes the entries; a use is
  // an ordinary change below (with Undo).
  async function share(next: boolean) {
    if (!store) throw new Error('Pulse layout sharing is unavailable.');
    setSharing(true);
    try {
      const value = await store.share(next);
      if (live.current) { setShareUnknown(null); setSaved((layout) => layout && { ...layout, shared: value }); }
      return value;
    } catch (error) {
      if (live.current && error instanceof PulseLayoutSaveError && error.reason === 'unconfirmed') setShareUnknown(next);
      throw error;
    } finally { if (live.current) setSharing(false); }
  }
  async function checkShare() {
    if (!store) throw new Error('Pulse layout sharing is unavailable.');
    const value = await store.sharedNow();
    if (live.current) { setShareUnknown(null); setSaved((layout) => layout && { ...layout, shared: value }); }
    return value;
  }
  const listShared = (): Promise<SharedPulseLayout[]> => (store ? store.listShared() : Promise.reject(new Error('Pulse layout sharing is unavailable.')));
  // The sheet's line while the chart list is not known names only what is on
  // screen: pending is bounded by the list's read deadline; failed shows Retry.
  const chartsLine: NativeUiKey | null = chartIDs === null && builtOn !== null ? chartStatus === 'failed' ? 'Your built charts didn’t load. Close this and choose Retry saved charts.' : 'Checking your built charts…' : null;
  return { current, reading: Boolean(store) && (reading || chartsUnsettled || owed), chartsLine, drew: () => { drawn.current = true; }, readFailed, saveFailure, again, maybeUnsaved, remark, undo: standing, expired, open, setOpen, change, undoLast, target, revealWith: (value: RevealInSheet) => { reveal.current = value; }, share, checkShare, shareUnknown, sharing, listShared, retry: () => reread((value) => value + 1) };
}

const layoutSaveCopy: Record<PulseLayoutSaveFailure, NativeUiKey> = {
  'not-saved': 'Your change didn’t save. Your last saved layout is shown.',
  'sign-in': 'Sign in again to change your Pulse layout. Your last saved layout is shown.',
  refused: 'This Pulse layout change was not allowed. Your last saved layout is shown.',
  unconfirmed: 'We couldn’t confirm your Pulse layout change. Your last saved layout is shown.',
};

export function LayoutNotices({ layout, editor = false }: { layout: LayoutControl; editor?: boolean }) {
  const { t } = useNativeUi();
  // #9402: a carried line counts as shown only once it has been drawn.
  useLayoutEffect(() => { layout.drew(); });
  return <>
    {layout.readFailed ? <><Body fitWords muted>{t(layout.current ? 'Your Pulse layout didn’t load. Your last saved layout is shown.' : 'Your Pulse layout didn’t load. The standard Pulse is shown.')}</Body><Button fitWords keepPill label={t('Retry your Pulse layout')} variant="secondary" onPress={layout.retry} /></> : null}
    {layout.saveFailure ? <Notice fitWords accessibilityRole="alert" announce={editor || !layout.open}>{t(layoutSaveCopy[layout.saveFailure])}</Notice> : null}
    {!editor && !layout.open && layout.undo?.page ? <><Body fitWords>{layout.undo.message}</Body><Button fitWords keepPill label={t('Undo')} accessibilityLabel={layout.undo.label} variant="secondary" focusRef={layout.target('undo')} onPress={layout.undoLast} /></>
      : !editor && !layout.open && layout.expired?.page ? <View ref={layout.target('expired')} accessible><Body fitWords>{layout.expired.text}</Body></View> : null}
    {layout.saveFailure && layout.again ? <Button fitWords keepPill label={t('Make this change again')} variant="secondary" onPress={layout.again} /> : null}
    {layout.maybeUnsaved ? <Body fitWords>{t('Your built charts were being checked, so your last change may not have saved. Your saved layout is shown.')}</Body> : null}
    {layout.remark.map((line) => <Notice key={line} fitWords tone="good" announce={editor || !layout.open}>{t(line)}</Notice>)}
  </>;
}

// Customize lists what is on the Pulse and what can be added, over the cards
// this screen already draws and the person's built charts, limited to the keys
// the server offers. Each change is one control (no drag), and focus returns
// to the control that follows it.
function CustomizeContent({ layout, current, cards, replaced, charts, build }: {
  layout: LayoutControl; current: PulseLayout; cards: PulseCard[]; replaced: PulseCard[]; charts: SavedChart[] | null; build: PulseBuildAction | null;
}) {
  const offered = (key: string) => current.options.includes(key);
  const { language, t } = useNativeUi();
  const revealInSheet = useContext(SheetRevealContext);
  useLayoutEffect(() => { layout.revealWith(revealInSheet); });
  const readyKeys = current.options.filter(isReadyPulseKey);
  const titles = new Map([...cards.filter((card) => !card.id.startsWith('ready:')).map((card): [string, string] => [cardLayoutKey(card.id), card.title]), ...CASEWORK_CHARTS.map((chart): [string, string] => [chart.key, caseworkTitle(chart.key, language)!]), ...readyKeys.map((key): [string, string] => [key, readyPulseTitle(key, language)]), ...(charts ?? []).map((chart): [string, string] => [savedLayoutKey(chart.id), chart.title])].filter(([key]) => offered(key)));
  const drawable = new Set([...cards.filter((card) => card.rows.length > 0 || card.open === true).map((card) => cardLayoutKey(card.id)), ...CASEWORK_CHARTS.map((chart) => chart.key), ...readyKeys]);
  // Built charts are always on (see arrangePulse); one the layout does not
  // list yet follows the listed ones, so moving it writes it into place.
  const entries = current.customized
    ? [...current.entries, ...(charts ?? []).map((chart) => ({ key: savedLayoutKey(chart.id), pinned: false })).filter((entry) => offered(entry.key) && !current.entries.some((item) => item.key === entry.key))]
    : standardLayoutEntries(cards.map((card) => card.id), (charts ?? []).map((chart) => chart.id), current.options);
  const visible = new Set(entries.filter((entry) => titles.has(entry.key)).map((entry) => entry.key));
  const listed = (kind: 'card' | 'saved') => entries.filter((entry) => visible.has(entry.key) && layoutKind(entry.key) === kind);
  const addable = [...titles.keys()].filter((key) => key.startsWith('fixed:') && !entries.some((entry) => entry.key === key)
    && !readyKeys.some((ready) => readyPulseLegacyKey(ready) === key));
  const addableCasework = [...titles.keys()].filter((key) => isCaseworkKey(key) && !entries.some((entry) => entry.key === key));
  const addableReady = readyKeys.filter((key) => !entries.some((entry) => entry.key === key));
  const press = (act: PulseAct, next: PulseLayoutEntry[] | null, focus: string, offer?: UndoOffer) => layout.change(next, [{ act, from: entries, standard: !current.customized, to: next, focus, ...(offer ? { offer } : {}) }]);
  function move(key: string, direction: -1 | 1) {
    const next = moveLayoutEntry(entries, key, direction, visible);
    if (next === entries) return;
    const group = next.filter((entry) => visible.has(entry.key) && layoutKind(entry.key) === layoutKind(key));
    const index = group.findIndex((entry) => entry.key === key);
    const stays = direction === -1 ? index > 0 : index < group.length - 1;
    const peers = group.map((entry) => entry.key);
    press({ kind: 'move', key, direction, above: peers.slice(0, index).reverse(), below: peers.slice(index + 1) }, next, `${key}:${(direction === -1) === stays ? 'up' : 'down'}`);
  }
  function row(entry: PulseLayoutEntry, index: number, count: number) {
    const title = titles.get(entry.key)!, fixed = layoutKind(entry.key) === 'card';
    return <Card key={entry.key}>
      <Heading fitWords level={3}>{title}</Heading>
      {entry.pinned && fixed ? <Body fitWords muted>{t('Pinned above This week.')}</Body> : null}
      {fixed && !drawable.has(entry.key) ? <Body fitWords muted>{t('It is not on your Pulse right now: there are no figures you may see.')}</Body> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Button fitWords keepPill label={t('Move up')} accessibilityLabel={t('Move {title} up', { title })} variant="secondary" disabled={index === 0} disabledReason={t('This is already first.')} focusRef={layout.target(`${entry.key}:up`)} onPress={() => move(entry.key, -1)} />
        <Button fitWords keepPill label={t('Move down')} accessibilityLabel={t('Move {title} down', { title })} variant="secondary" disabled={index === count - 1} disabledReason={t('This is already last.')} focusRef={layout.target(`${entry.key}:down`)} onPress={() => move(entry.key, 1)} />
        {fixed ? <Button fitWords keepPill label={t(entry.pinned ? 'Unpin' : 'Pin')} accessibilityLabel={t(entry.pinned ? 'Unpin {title}' : 'Pin {title} above This week', { title })} variant="secondary" focusRef={layout.target(`${entry.key}:pin`)} onPress={() => press({ kind: 'pin', key: entry.key, pinned: !entry.pinned }, entries.map((item) => item.key === entry.key ? { ...item, pinned: !item.pinned } : item), `${entry.key}:pin`)} /> : null}
        {fixed ? <Button fitWords keepPill label={t('Take off')} accessibilityLabel={t('Take {title} off your Pulse', { title })} variant="secondary" focusRef={layout.target(`${entry.key}:off`)} onPress={() => press({ kind: 'off', key: entry.key }, layoutWithout(entries, entry.key), 'undo', { message: t('{title} is off your Pulse. Undo is available for thirty seconds.', { title }), label: t('Put {title} back', { title }), expired: t('Undo expired. You can add the chart again.'), entries: current.customized ? entries : null, focus: `${entry.key}:off`, expiredFocus: `${entry.key}:add`, place: today[index + 1]?.key ?? 'last' })} /> : null}
      </View>
    </Card>;
  }
  const today = listed('card'), built = listed('saved');
  function addCard(key: string) {
    const title = titles.get(key)!;
    return <Card key={key}><Heading fitWords level={3}>{title}</Heading><Button fitWords keepPill label={t('Add')} accessibilityLabel={t('Add {title} to your Pulse', { title })} variant="secondary" focusRef={layout.target(`${key}:add`)} onPress={() => {
      const legacy = isReadyPulseKey(key) ? readyPulseLegacyKey(key) : undefined;
      const next = legacy ? layoutWithout(entries, legacy) : entries;
      press({ kind: 'add', key, ...(legacy ? { replaces: legacy } : {}) }, [...next, { key, pinned: false }], `${key}:off`);
    }} /></Card>;
  }
  // After the standard set, the first of today's cards is where an expired Undo leaves focus.
  const standardFirst = `${standardLayoutEntries(cards.map((card) => card.id), [], current.options).find((entry) => titles.has(entry.key))?.key ?? ''}:pin`;
  const canEditLayout = !layout.reading && !layout.readFailed;
  const [shares, setShares] = useState<SharedLayouts>({ status: 'idle', items: [] });
  // What this phone would draw after the copy: a layout from another role can
  // hold cards it never draws, and a fixed card comes back when the layout has
  // no ready chart in its place (arrangePulse and useSelectedPulseCharts).
  const returns = new Set(replaced.filter((card) => card.rows.length > 0 || card.open === true).map((card) => cardLayoutKey(card.id)));
  const drawnIn = (item: SharedPulseLayout) => {
    const inPlace = new Set(item.entries.map(({ key }) => isReadyPulseKey(key) ? readyPulseLegacyKey(key) : undefined));
    return item.entries.filter(({ key }) => offered(key) && (drawable.has(key) || returns.has(key)) && !inPlace.has(key)).length;
  };
  const shownShares = shares.items.filter((item) => drawnIn(item) > 0);
  // What the last change did, with its Undo, shows where it was made.
  const noticePlace = layout.undo?.place ?? layout.expired?.place;
  const noticeAt = (place: string) => place !== noticePlace ? null
    : layout.undo ? <View ref={layout.target('notice')} collapsable={false} style={{ gap: spacing.sm }}><Body fitWords>{layout.undo.message}</Body><Button fitWords keepPill label={t('Undo')} accessibilityLabel={layout.undo.label} focusRef={layout.target('undo')} onPress={layout.undoLast} /></View>
      : <Body fitWords>{layout.expired?.text}</Body>;
  const placed = noticePlace === 'last' || noticePlace === 'standard' || today.some((entry) => entry.key === noticePlace)
    || (current.shared !== undefined && shownShares.some((item) => `share:${item.share}` === noticePlace));
  return <>
    <Body fitWords>{t(layout.sharing || layout.shareUnknown !== null ? 'Choose which charts are on your Pulse and in what order.' : current.shared ? 'Choose which charts are on your Pulse and in what order. Your campaign can copy this layout; nobody else’s Pulse changes unless they choose it.' : 'Choose which charts are on your Pulse and in what order. Only you see this layout.')}</Body>
    <LayoutNotices layout={layout} editor />
    {layout.reading && !layout.readFailed ? <Body fitWords muted>{t(layout.chartsLine ?? 'Checking your Pulse layout…')}</Body> : null}
    {canEditLayout ? <>
    {noticePlace && !placed ? noticeAt(noticePlace) : null}
    <Heading fitWords level={2}>{t('On your Pulse')}</Heading>
    {today.length ? <><Heading fitWords level={3}>{t('Today’s charts')}</Heading>{today.map((entry, index) => <Fragment key={entry.key}>{noticeAt(entry.key)}{row(entry, index, today.length)}</Fragment>)}</> : null}
    {noticeAt('last')}
    {built.length ? <><Heading fitWords level={3}>{t('Your built charts')}</Heading><Body fitWords muted>{t('Built charts stay on your Pulse. Pin, show on Home or remove one from its own card.')}</Body>{built.map((entry, index) => row(entry, index, built.length))}</> : null}
    {!today.length && !built.length ? <Body fitWords muted>{t('No charts are on your Pulse.')}</Body> : null}
    <Heading fitWords level={2}>{t('Add to your Pulse')}</Heading>
    {addable.length ? addable.map(addCard) : null}
    {addableCasework.length ? <><Heading fitWords level={3}>{caseworkTitle('ready:casework', language)}</Heading>{addableCasework.map(addCard)}</> : null}
    {READY_GROUPS.map((group) => {
      const options = addableReady.filter((key) => readyPulseGroup(key) === group);
      return options.length ? <View key={group} style={{ gap: spacing.sm }}><Heading fitWords level={3}>{t(group)}</Heading>{options.map(addCard)}</View> : null;
    })}
    {addable.length || addableCasework.length || addableReady.length ? null : <Body fitWords muted>{t('Everything you can add is on your Pulse.')}</Body>}
    {current.shared === undefined ? null : <LayoutSharing layout={layout} press={press} current={current} entries={entries} shares={{ ...shares, items: shownShares }} sharedByOthers={shares.items.length > 0} setShares={setShares} drawnIn={drawnIn} draws={(key) => offered(key) && (drawable.has(key) || returns.has(key))} noticeAt={noticeAt} />}
    </> : null}
    {build ? <Button fitWords keepPill label={t(build.resume ? 'Resume chart save' : 'Build your own')} variant="secondary" onPress={build.open} /> : null}
    {canEditLayout && current.customized ? <Button fitWords keepPill label={t('Back to the standard set')} variant="secondary" focusRef={layout.target('standard')} onPress={() => press({ kind: 'whole' }, null, 'undo', { message: t('Your Pulse is back to the standard set. Undo is available for thirty seconds.'), label: t('Put your layout back'), expired: t('Undo expired. Customize your Pulse again to change it.'), entries, focus: 'standard', expiredFocus: standardFirst, place: 'standard' })} /> : null}
    {canEditLayout ? noticeAt('standard') : null}
  </>;
}

// #14614: share a layout as a copy. Sharing
// marks this person's layout row (the phone layout and the website board);
// a person who uses a shared layout gets the cards they may see, in its order
// with its pins, then their own built charts. Later changes by the sharer do
// not follow. Card widths stay a website setting.
type SharedLayouts = { status: 'idle' | 'loading' | 'ready' | 'failed'; items: SharedPulseLayout[] };
function LayoutSharing({ layout, press, current, entries, shares, sharedByOthers, setShares, drawnIn, draws, noticeAt }: {
  layout: LayoutControl; press: (act: PulseAct, next: PulseLayoutEntry[] | null, focus: string, offer?: UndoOffer) => void; current: PulseLayout; entries: PulseLayoutEntry[]; shares: SharedLayouts; sharedByOthers: boolean; setShares: (value: SharedLayouts) => void; drawnIn: (item: SharedPulseLayout) => number; draws: (key: string) => boolean; noticeAt: (place: string) => ReactNode;
}) {
  const { t } = useNativeUi();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle'), [wanted, setWanted] = useState(false), [notice, setNotice] = useState('');
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const shared = current.shared === true;
  const nameOf = (item: SharedPulseLayout) => item.name ? t('{name}’s layout', { name: item.name }) : t('A campaign worker’s layout');
  function share(next: boolean) {
    setState('busy'); setWanted(next); setNotice('');
    layout.share(next).then((value) => {
      if (!live.current) return;
      setState('idle'); setNotice(t(value ? 'Your layout is shared with your campaign.' : 'Your layout is no longer shared.'));
    }, () => { if (live.current) setState('failed'); });
  }
  function check() {
    const asked = layout.shareUnknown === true;
    setState('busy'); setWanted(asked);
    layout.checkShare().then((value) => {
      if (!live.current) return;
      if (value !== asked) { setState('failed'); return; }
      setState('idle'); setNotice(t(value ? 'Your layout is shared with your campaign.' : 'Your layout is no longer shared.'));
    }, () => { if (live.current) setState('idle'); });
  }
  function load() {
    setShares({ status: 'loading', items: [] });
    // The list belongs to the sheet, which outlives this section while a layout read is out.
    layout.listShared().then((items) => { setShares({ status: 'ready', items }); }, () => { setShares({ status: 'failed', items: [] }); });
  }
  function use(item: SharedPulseLayout) {
    const copied = item.entries.filter((entry) => current.options.includes(entry.key)), keys = new Set(copied.map((entry) => entry.key));
    const own = entries.filter((entry) => entry.key.startsWith('saved:') && !keys.has(entry.key)).map((entry) => ({ key: entry.key, pinned: false }));
    const name = nameOf(item), focus = `share:${item.share}`;
    press({ kind: 'copy', entries: copied, cards: copied.map((entry) => entry.key).filter(draws) }, [...copied, ...own], 'undo', { message: t('Your Pulse is now a copy of {layout}. Undo is available for thirty seconds.', { layout: name }), label: t('Put your layout back'), expired: t('Undo expired. Customize your Pulse again to change it.'), entries: current.customized ? entries : null, focus, expiredFocus: focus, place: focus });
  }
  return <View style={{ gap: spacing.sm }}>
    <Heading fitWords level={2}>{t('Share your layout')}</Heading>
    {layout.shareUnknown !== null ? <><Notice fitWords accessibilityRole="alert">{t('We couldn’t confirm whether your layout is shared.')}</Notice><Button fitWords keepPill label={t('Check again')} variant="secondary" busy={state === 'busy'} onPress={check} /></> : shared || current.customized
      ? <Button fitWords keepPill label={t(shared ? 'Stop sharing my layout' : 'Share my layout with my campaign')} variant="secondary" busy={state === 'busy'} onPress={() => share(!shared)} />
      : <Body fitWords muted>{t('Change your layout first to share it with your campaign.')}</Body>}
    {shared && layout.shareUnknown === null ? <Body fitWords muted>{t('Your phone Pulse layout and your website board are shared with your campaign as copies. Each person gets only the cards they may see, never your built charts, and copies already made do not follow your later changes. Sharing from another role stops sharing this one.')}</Body> : null}
    {state === 'failed' && layout.shareUnknown === null ? <><Notice fitWords accessibilityRole="alert">{t(wanted ? 'Your layout could not be shared. Nothing changed.' : 'Sharing could not be stopped. Your layout is still shared.')}</Notice><Button fitWords keepPill label={t('Try again')} variant="secondary" onPress={() => share(wanted)} /></> : null}
    {notice ? <Body fitWords>{notice}</Body> : null}
    {shares.status === 'idle' ? <Button fitWords keepPill label={t('Show layouts shared in your campaign')} variant="secondary" onPress={load} /> : null}
    {shares.status === 'loading' ? <Body fitWords muted>{t('Checking shared layouts…')}</Body> : null}
    {shares.status === 'failed' ? <><Notice fitWords accessibilityRole="alert">{t('Shared layouts could not be loaded.')}</Notice><Button fitWords keepPill label={t('Try again')} variant="secondary" onPress={load} /></> : null}
    {shares.status === 'ready' ? <>
      {shares.items.length ? shares.items.map((item) => <Card key={item.share}>
        <Heading fitWords level={3}>{nameOf(item)}</Heading>
        <Body fitWords muted>{t('Cards you can see: {count}', { count: String(drawnIn(item)) })}</Body>
        <Button fitWords keepPill label={t('Use this layout')} accessibilityLabel={t('Use {layout}', { layout: nameOf(item) })} variant="secondary" focusRef={layout.target(`share:${item.share}`)} onPress={() => use(item)} />
        {noticeAt(`share:${item.share}`)}
      </Card>) : <Body fitWords muted>{t(sharedByOthers ? 'The layouts shared in your campaign have no cards this phone can show you right now.' : 'No one else in your campaign is sharing a layout right now.')}</Body>}
      <Body fitWords muted>{t('Using a layout copies its cards, order and pins into your own Pulse, which you can then change. Later changes by the person who shared it do not follow.')}</Body>
    </> : null}
  </View>;
}
