import { usePageWidth } from '../lib/sideTabTools';
import { pulseCards } from '../components/AdaptiveCards';
import { AFTER_THE_CHARTS, Half, HalfColumns } from '../components/HalfColumns';
import { PulseSearchEmptyState, PulseSearchField } from '../components/PulseStrip';
import { usePulseStrip, usePulseStripControls } from './usePulseStripControls';
import { matchingSavedPulseCharts } from '../lib/pulseStrip';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useWindowMetrics } from '../lib/readingRegions';
import { Text } from '../components/Text';
import { PressableScale } from '../components/PressableScale';
import { PulseCatalogCard, PulseExpandSheet } from '../components/PulseCatalog';
import { Body, Button, Card, Heading, Screen, StateMessage } from '../components/ui';
import { useChannelStore } from '../data/useChannels';
import { useNativeTabContentInset } from '../lib/chrome';
import { useFittedChips } from '../components/useFittedChips';
import { usePillWrap } from '../components/usePillWrap';
import { evenChipColumns } from '../lib/lineBreaks';
import { memberPollCard } from '../lib/memberPulse';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { pulseUpdated, sharedPulsePeriod, type PulseCard } from '../lib/pulseCatalog';
import { MEMBER_SURVEYS_HREF, whatMattersCaseName, whatMattersCopy, type WhatMattersCopy } from '../lib/whatMattersCopy';
import { useZoneCalendarDay } from '../lib/useZoneCalendarDay';
import { ReadDeadlineError, withReadDeadline } from '../lib/readDeadline';
import { caseDeadlineZones, type WhatMattersItem } from '../lib/whatMattersShared';
import { groupTimeZone, zoneDay } from '../../../../src/lib/zoneTime.js';
import { loadMemberPulse, type MemberPulse } from '../services/memberPulse';
import { cardLayoutKey } from '../services/pulseLayout';
import { isReadyPulseKey, readyPulseLegacyKey } from '../services/pulseReadyCharts';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { elevation } from '../theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { NativeFeatureGuide } from './guideLayers/GuideLayers';
import { LayoutNotices, PulseAddChartCard, pulseSessionKey, useChapterPulseCards } from './LeadershipPulseScreen';
import { usePulseOpening } from './PulseOpeningPreference';
import { SavedChartRecovery } from './SavedChartRecovery';
import { SavedChartSlot, chartCardDetails, useSavedPulseChartCount, useSavedPulseChartWritePending } from './SavedPulseCharts';
import { usePulseHistory } from './usePulseHistory';
import { WeeklyCheckInWeeks } from './WeeklyCheckInWeeks';

import { typeface } from '../theme/typeface';
// Saved charts join this catalogue in #6692; no empty Your charts control.
// The filters are the Pulse design's Mock A (#8926): Voice holds the chapter poll.
const FILTERS: readonly { id: string; label: NativeUiKey }[] = [
  { id: 'all', label: 'All' }, { id: 'chapter', label: 'Campaign' }, { id: 'cases', label: 'Issues' },
  { id: 'meetings', label: 'Meetings' }, { id: 'voice', label: 'Voice' },
];
const YOUR_CHARTS: { id: string; label: NativeUiKey } = { id: 'your charts', label: 'Your charts' };

export default function MemberPulseScreen({ customCards = [] }: { customCards?: PulseCard[] }) {
  const app = useApp();
  return <MemberPulseContent key={pulseSessionKey(app)} customCards={customCards} />;
}

// #12782: one guard for both the read and the loading line (#12900).
function memberReadDue(mode: ReturnType<typeof useApp>['mode'], session: ReturnType<typeof useApp>['session'], dashboard: ReturnType<typeof useApp>['dashboard']): boolean {
  return mode === 'authenticated' && Boolean(session) && Boolean(dashboard);
}
function MemberPulseContent({ customCards }: { customCards: PulseCard[] }) {
  const { mode, session, dashboard, refresh, error, sessionRestricted } = useApp();
  // Read again when a day begins on the zone a group reads by default, or on the
  // clock of one of the member's own case deadlines (#9446).
  const defaultZone: string = groupTimeZone(null);
  const zones: string[] = [...new Set([defaultZone, ...(dashboard?.cases ?? []).flatMap(caseDeadlineZones)])].sort();
  const now = useZoneCalendarDay(zones);
  const day = zones.map((zone): string => zoneDay(now, zone) ?? '').join(' ');
  const preference = usePulseOpening();
  const hasSavedCharts = useSavedPulseChartCount() > 0 || customCards.length > 0;
  const chartWritePending = useSavedPulseChartWritePending();
  const theme = useTheme();
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const chapterTerm = useMemberChapterLabel(language === 'en' && !sessionRestricted);
  const router = useRouter();
  const tabContentInset = useNativeTabContentInset();
  const store = useChannelStore();
  useSyncExternalStore(store.subscribe, store.getVersion);
  const [data, setData] = useState<MemberPulse | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { viewerZone } = useSessionViewerTimeZone(attempt);
  const [filter, setFilter] = useState('all');
  const [expandedID, setExpanded] = useState<string | null>(null);
  const [allWeek, setAllWeek] = useState(false);
  const history = usePulseHistory('member', attempt);
  const weekFirst = preference.value?.opening !== 'charts';
  const strip = usePulseStripControls({
    ready: Boolean(data),
    defaultWeekOpen: weekFirst,
  });
  // BUG-UNIONGROUND-MEMBER-PULSE-RESETS-ON-CONVERSATION-POLL-20261102: the
  // conversation poll republishes the dashboard every 30 s with only its
  // conversations replaced. Pulse reads the member, cases and weekly actions,
  // so only those (or a retry) reload it; the latest dashboard is read here.
  const dashboardRef = useRef(dashboard);
  dashboardRef.current = dashboard;
  const member = dashboard?.member, dashboardCases = dashboard?.cases, weeklyActions = dashboard?.weeklyActions;
  // #9446: a day that begins while the page is open reads the figures again in
  // place. What the member opened, chose or typed stays; only the line and the
  // surveys of the day before are withheld until the new ones are there: a survey
  // may have closed at midnight, and only its title is kept here (#15725).
  const lastRead = useRef<{ inputs: readonly unknown[]; day: string } | null>(null);
  useFocusEffect(useCallback(() => () => { lastRead.current = null; setExpanded(null); setAllWeek(false); }, []));
  useFocusEffect(useCallback(() => {
    const dashboard = dashboardRef.current;
    if (!memberReadDue(mode, session, dashboard) || !session || !dashboard) return;
    // The screen's scope and the read have separate signals, so a read that
    // passed its deadline is stopped without hiding the failure it shows (#8769).
    const controller = new AbortController(), read = new AbortController();
    const inputs = [mode, session, member, dashboardCases, weeklyActions, attempt, language], last = lastRead.current;
    const dayBegan = last !== null && last.day !== day && inputs.every((value, index) => value === last.inputs[index]);
    lastRead.current = { inputs, day };
    if (!dayBegan) { setData(null); setExpanded(null); setAllWeek(false); }
    setRenewing(dayBegan); setFailed(false); setBusy(true);
    void withReadDeadline(loadMemberPulse(session, dashboard, read.signal, language)).then((next) => { if (!controller.signal.aborted) setData(next); })
      .catch((error: unknown) => { if (error instanceof ReadDeadlineError) read.abort(); if (controller.signal.aborted) return; setFailed(true); setData((shown) => shown && { ...shown, next: null, nextAvailable: false, surveys: [] }); })
      .finally(() => { if (!controller.signal.aborted) { setBusy(false); setRenewing(false); } });
    return () => { controller.abort(); read.abort(); };
  }, [mode, session, member, dashboardCases, weeklyActions, attempt, day, language]));
  // #12782 (audit android-coordinator-020): a load the screen is about to start, or
  // one waiting for the screen's focus, says so; the page is never blank meanwhile.
  const loadExpected = memberReadDue(mode, session, dashboard);
  const nextAvailable = Boolean(data?.nextAvailable);
  const next = nextAvailable && !renewing && data?.next ? whatMattersCopy(data.next, language, { timeZone: viewerZone }) : null;
  const nextAction = next?.action ?? null;
  const poll = store.poll();
  const pollStatus = store.status();
  const pollCard = memberPollCard(poll, pollStatus, language);
  const pulse = useChapterPulseCards('member', attempt, data ? [...data.cards, ...history.cards, pollCard, ...customCards] : []);
  const cards = [...pulse.pinned, ...pulse.shown];
  // This week (Mock A): one gold action for the most urgent item and See all
  // with the week's items, counted from the same ranking inputs the card lists:
  // the headline, each open survey and the unread notices. A headline that is
  // itself a survey or a notice is already counted in those.
  const kind = data?.next?.kind;
  const surveys = renewing ? [] : data?.surveys ?? [];
  const weekCount = surveys.length + (data?.notice ? 1 : 0)
    + (next?.action && kind !== 'open_survey' && kind !== 'unread_notice' ? 1 : 0);
  const surveyLine = surveys.length ? t(surveys.length === 1 ? '{count} survey to answer · {title}' : '{count} surveys to answer · {title}', { count: surveys.length, title: surveys[0]! }) : null;
  const noticeLine = data?.notice ? t(data.notice.unread === 1 ? (data.notice.limited ? 'At least {count} unread notice · {title}' : '{count} unread notice · {title}') : (data.notice.limited ? 'At least {count} unread notices · {title}' : '{count} unread notices · {title}'), { count: data.notice.unread, title: data.notice.title }) : null;
  // Both safety actions stay visible. Only surveys and notices can be folded.
  const canExpandWeek = weekCount > 1 && Boolean(surveyLine || noticeLine);
  const filters = hasSavedCharts ? [...FILTERS, YOUR_CHARTS] : FILTERS;
  const filterLabels = filters.map((item) => ({ id: item.id, label: item.id === 'chapter' ? nativeChapterText(t(item.label), chapterTerm, language) : t(item.label) }));
  // #12874 area 7 (ios-member-025): five or six filters are an even grid, so
  // Voice is never left alone on a second row. On wide unfolded Duo, all five
  // fit comfortably in one single row without wrapping.
  const metrics = useWindowMetrics();
  const pageWidth = usePageWidth(metrics.width);
  const wideHeader = pageWidth >= 600 && metrics.fontScale < 1.4;
  const wideSingleFilterRow = pageWidth >= 680 && metrics.fontScale < 1.4;
  const filterColumns = evenChipColumns(filterLabels.map(({ label }) => label));
  const effectiveFilterColumns = wideSingleFilterRow ? null : filterColumns;
  const filterChips = useFittedChips(filterLabels.map(({ label }) => label), effectiveFilterColumns,
    { gap: spacing.sm, padding: spacing.lg + styles.pill.borderWidth, fontSize: styles.pillText.fontSize, lineHeight: styles.pillText.lineHeight });
  const channels = store.channels();
  const pollChannel = channels.find((channel) => channel.messages.some((message) => message.poll));
  // A failed tally flags its channel even when the poll post is outside the loaded window.
  const pollTallyUnavailable = pulse.hasPoll && channels.some((channel) => channel.pollUnavailable);
  const retry = () => { setAttempt((value) => value + 1); void refresh('user-refresh'); void store.refresh(); };
  // #8927: the ready-made Meeting night poll takes the fixed poll's place,
  // so it keeps the action that opens the chapter poll for voting.
  const opensPoll = (id: string) => id === pollCard.id || (isReadyPulseKey(id) && readyPulseLegacyKey(id) === cardLayoutKey(pollCard.id));
  const listed = pulse.shown.filter((card) => filter === 'all' || (filter === 'your charts' ? customCards.some(({ id }) => id === card.id) : card.category === filter));
  const bottomInset = tabContentInset;
  const shownPinned = strip.filterCards(pulse.pinned);
  const shownListed = strip.filterCards(listed);
  const pulseTools = usePulseStrip(strip, [...shownPinned, ...shownListed]);
  // The catalogue slot of saved charts shows only under these filters (below);
  // a chart it hides does not hold the shared frame back (ledger 1496).
  const catalogueShown = filter === 'all' || filter === 'your charts' || pulse.layout.open;
  const matchingSaved = matchingSavedPulseCharts(pulse.charts ?? null, pulse.order, catalogueShown, strip.query, locale, (chart) => chartCardDetails(chart, language));
  const chartsStatus = pulse.chartsStatus ?? 'known';
  const sharedPeriod = sharedPulsePeriod([...shownPinned, ...shownListed], strip.query.trim() ? matchingSaved.length : pulse.savedDrawn(catalogueShown));
  // Load older weeks is a quiet text button in the foot of the first weekly history card shown,
  // pinned cards first, in the order they are drawn (#13699 r1: a pinned history card kept no Load older weeks).
  const shownHistoryID = [...shownPinned, ...shownListed].find((card) => history.cards.some((item) => item.id === card.id))?.id ?? null;
  const drawCard = (card: PulseCard) => {
    const footerAction = history.canLoadOlder && card.id === shownHistoryID ? { label: t('Load older weeks'), onPress: history.loadOlder, busy: history.busy } : null;
    if (!opensPoll(card.id)) return <PulseCatalogCard key={card.id} card={card} sharedPeriod={sharedPeriod} chartStyle={strip.chartStyle} onOpen={() => setExpanded(card.id)} footerAction={footerAction} />;
    return <View key={card.id} style={styles.pollGroup}>
      <PulseCatalogCard card={card} sharedPeriod={sharedPeriod} chartStyle={strip.chartStyle} onOpen={() => setExpanded(card.id)} />
      {poll ? <View style={styles.pollAction}>
        <Button label={nativeChapterText(t('Open campaign poll'), chapterTerm, language)} variant="secondary" onPress={() => router.push(pollChannel ? `/channel/${pollChannel.id}` : '/messages')} />
      </View> : null}
    </View>;
  };
  return <Screen tabRoot wideLayout="full" bottomInset={bottomInset} refreshing={busy} onRefresh={retry}>
    {/* Record 12862: title, scope and stamp read as one header, as on the staff Pulse. */}
    <View style={wideHeader ? styles.wideHeaderRow : styles.headerStack}>
      <View style={styles.headerCopy}>
        <Heading>{t('Pulse')}</Heading>
        <Body muted>{nativeChapterText(t('Your campaign and your own participation'), chapterTerm, language)}</Body>
        {/* #12805 (ios-coordinator-198): the stamp line keeps its place and the figures load as skeleton cards, so the page does not jump when they arrive. */}
        {data ? <Body muted>{pulseUpdated(data.updatedAt, language, viewerZone, regionalFormats)}</Body> : failed ? null : <Body muted accessibilityElementsHidden importantForAccessibility="no-hide-descendants" numberOfLines={1}>{' '}</Body>}
        {/* The time frame every shown card shares shows once, here. */}
        {data && sharedPeriod ? <Body muted>{catalogLabel(sharedPeriod)}</Body> : null}
      </View>
      {wideHeader && data && pulse.customize ? (
        <Button
          label={t('Customize your Pulse')}
          variant="quiet"
          focusRef={pulse.layout.target('customize')}
          icon={<Ionicons name="options-outline" size={18} color={theme.primary} accessibilityElementsHidden />}
          onPress={() => pulse.layout.setOpen(true)}
        />
      ) : null}
    </View>
    <SavedChartRecovery />
    {mode === 'preview' ? <StateMessage title="No preview records" body="This catalogue uses the signed-in workspace’s recorded figures. No statistics are invented for the preview." /> : null}
    {mode === 'authenticated' && !dashboard ? <StateMessage title={t('Pulse is getting ready')} body={t('Your worker records have not loaded yet.')} action={<Button label={t('Retry worker records')} onPress={retry} />} /> : null}
    {error ? <Body muted>{t('Some workspace records may be out of date. Refresh to recheck them.')}</Body> : null}
    {failed ? <StateMessage title={t('Pulse could not load')} body={t('Your figures didn’t load. Refresh to try again.')} action={<Button label={t('Retry Pulse')} onPress={retry} />} /> : null}
    {!data && !failed && (busy || loadExpected) ? <StateMessage loading title={t('Loading your figures…')} body={t('Your charts appear here once the figures arrive.')} /> : null}
    {preference.failed ? <StateMessage title={t('Opening choice unavailable')} body={t('This week is shown first until your saved choice can be checked.')} action={<Button label={t('Retry opening choice')} onPress={preference.retry} variant="secondary" />} /> : null}
    <NativeFeatureGuide feature="pulse" blocksPractice={chartWritePending} />
    {data ? <>
      {pulseTools}
      {strip.searchOpen ? <PulseSearchField value={strip.query} onChangeText={strip.setQuery} onClose={strip.closeSearch} /> : null}
      <SavedChartSlot position="pinned" order={pulse.order} query={strip.query} catalogueShown={catalogueShown} />
      {shownPinned.length ? <><Heading level={2}>{t('Pinned on your Pulse')}</Heading>{pulseCards(shownPinned.map(drawCard))}</> : null}
      {/* Record 15492: beside a fold or hinge the charts stand in
          both halves, the first of them next to these controls. */}
      <HalfColumns>
      <Half side="left" order={0}>
      <LayoutNotices layout={pulse.layout} />
      {!wideHeader && pulse.customize ? <Button label={t('Customize your Pulse')} variant="secondary" focusRef={pulse.layout.target('customize')} onPress={() => pulse.layout.setOpen(true)} /> : null}
      {!weekFirst ? <Button label={strip.weekVisible ? t('Hide This week') : t('Show This week')} variant="secondary" onPress={strip.toggleWeek} /> : null}
      {strip.weekVisible ? <Card>
        <Text accessibilityRole="header" style={[styles.kicker, { color: theme.mutedForeground }]}>{t('This week')}</Text>
        {renewing ? <Body muted>{t('Loading your figures…')}</Body> : !nextAvailable ? <><Body>{t('Your next action didn’t load. Try again before treating the week as caught up.')}</Body><Button label={t('Retry next action')} onPress={retry} /></> : next ? <>
          <Text style={[styles.weekLine, { color: theme.foreground }]}>{next.line}</Text>
          {next.meta ? <Body muted>{next.meta}</Body> : null}
        </> : <Body>{t('No action is due from your recorded issues, votes and meetings.')}</Body>}
        {(nextAvailable && next?.href && next.action) || canExpandWeek ? <View style={styles.weekActions}>
          {nextAvailable && next?.href && nextAction ? <WeekAction gold label={nextAction} onPress={() => router.push(next.href as never)} /> : null}
          {canExpandWeek ? <WeekAction label={allWeek ? t('Show fewer') : t('See all {count}', { count: weekCount })} expanded={allWeek} onPress={() => setAllWeek((value) => !value)} /> : null}
        </View> : null}
        {/* Folded, the week's other items are a short list; See all opens each one's action. */}
        {surveyLine ? <WeekItem line={surveyLine}>{allWeek || weekCount <= 1 ? <Button label={t('Open surveys')} variant="secondary" onPress={() => router.push(MEMBER_SURVEYS_HREF)} /> : null}</WeekItem> : null}
        {noticeLine ? <WeekItem line={noticeLine}>{allWeek || weekCount <= 1 ? <Button label={t('Open notices')} variant="secondary" onPress={() => router.push('/messages')} /> : null}</WeekItem> : null}
      </Card> : null}
      <View style={styles.pills} accessibilityRole="radiogroup" onLayout={filterChips.onLayout}>
        {filterLabels.map(({ id, label }) => {
          return <FilterChip key={id} label={label} checked={filter === id} onPress={() => setFilter(id)} chips={filterChips} />;
        })}
      </View>
      {history.failed ? <><Body muted>{t('Weekly history didn’t load. Refresh to try again.')}</Body><Button label={t('Retry weekly history')} variant="secondary" onPress={history.retry} /></> : null}
      {data.statisticsLocked ? (
        <View style={wideHeader ? styles.wideInlineAction : null}>
          <Button label={t('Complete the quarterly survey')} variant="secondary" onPress={() => router.push(MEMBER_SURVEYS_HREF)} />
        </View>
      ) : null}
      {strip.query.trim() && shownPinned.length === 0 && shownListed.length === 0 && matchingSaved.length === 0 ? (
        <PulseSearchEmptyState
          query={strip.query}
          loading={chartsStatus === 'pending' || history.busy || pulse.layout.reading || pulse.loading || (pulse.hasPoll && pollStatus !== 'ready')}
          incomplete={chartsStatus === 'failed' || history.failed || pulse.layout.readFailed || pulse.incomplete || pollTallyUnavailable}
          onReset={strip.clearSearch}
        />
      ) : null}
      </Half>
      {pulseCards(shownListed.map(drawCard), true)}
      <PulseExpandSheet key={expandedID ?? 'closed'} card={cards.find((card) => card.id === expandedID) ?? null} chartStyle={strip.chartStyle} onClose={() => setExpanded(null)} />
      <Half side="left" order={AFTER_THE_CHARTS}>
      <WeeklyCheckInWeeks attempt={attempt} hidden={Boolean(strip.query.trim()) || !(filter === 'all' || filter === 'chapter')} />
      {catalogueShown
        ? <SavedChartSlot position="catalogue" order={pulse.order} customize={pulse.customize} query={strip.query} /> : null}
      {pulse.customize ? <PulseAddChartCard onPress={() => pulse.layout.setOpen(true)} /> : null}
      </Half>
      </HalfColumns>
    </> : null}
  </Screen>;
}

function FilterChip({ label, checked, onPress, chips }: { label: string; checked: boolean; onPress: () => void; chips: ReturnType<typeof useFittedChips> }) {
  const theme = useTheme();
  const wrap = usePillWrap();
  const filterCell = chips.cell;
  return <Pressable accessibilityRole="radio" accessibilityLabel={label}
    accessibilityState={{ checked }} onPress={onPress}
    style={[styles.pill, filterCell, wrap.pill, { backgroundColor: checked ? theme.primary : theme.card, borderColor: checked ? theme.primary : theme.border }]}>
    <Text allowFontScaling={chips.allowFontScaling} onTextLayout={wrap.onTextLayout} style={[styles.pillText, filterCell ? styles.pillTextCentered : null, chips.fitted, { color: checked ? theme.primaryForeground : theme.foreground }]}>{label}</Text>
  </Pressable>;
}

/** This week's two actions (Mock A): the one gold action on the screen, and quiet ones. */
function WeekAction({ label, onPress, gold = false, expanded }: { label: string; onPress: () => void; gold?: boolean; expanded?: boolean }) {
  const theme = useTheme();
  return <PressableScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={expanded === undefined ? undefined : { expanded }} onPress={onPress}
    testID={gold ? 'pulse-week-gold-action' : undefined} resting={elevation.level1} pressedOpacity={0.82}
    style={[styles.weekAction, { backgroundColor: gold ? theme.accent : theme.secondary }]}>
    <Text style={[styles.weekActionText, { color: gold ? theme.accentForeground : theme.secondaryForeground }]}>{label}</Text>
  </PressableScale>;
}

function WeekItem({ line, children }: { line: string; children?: ReactNode }) {
  const theme = useTheme();
  return <View style={styles.weekItem}>
    <View style={styles.weekItemLine}><View style={[styles.dot, { backgroundColor: theme.mutedForeground }]} /><Text style={[styles.weekItemText, { color: theme.mutedForeground }]}>{line}</Text></View>
    {children}
  </View>;
}

const styles = StyleSheet.create({
  headerStack: { gap: spacing.xs },
  wideHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  headerCopy: { flex: 1, gap: spacing.xs },
  kicker: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong, letterSpacing: 1, textTransform: 'uppercase' },
  weekLine: { fontSize: 18, lineHeight: 24, ...typeface.control },
  weekActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  weekAction: { minHeight: minimumTouchTarget, borderRadius: radii.sm + 4, paddingHorizontal: 18, justifyContent: 'center', alignItems: 'center' },
  weekActionText: { fontSize: 16, lineHeight: 20, ...typeface.controlStrong, textAlign: 'center' },
  weekItem: { gap: spacing.sm },
  weekItemLine: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  dot: { width: 4, height: 4, borderRadius: 2, marginTop: 8 },
  weekItemText: { flex: 1, fontSize: 14, lineHeight: 20 },
  // Record 12862 (android-member-035): the poll's action sits a section gap under the card, not jammed against it.
  pollGroup: { gap: spacing.lg },
  pollAction: { alignSelf: 'flex-start' },
  wideInlineAction: { alignSelf: 'flex-start' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: { minHeight: minimumTouchTarget, paddingHorizontal: spacing.lg, borderRadius: radii.pill, borderWidth: 1, justifyContent: 'center' },
  pillText: { fontSize: 16, lineHeight: 20, ...typeface.control },
  pillTextCentered: { textAlign: 'center' },
});
