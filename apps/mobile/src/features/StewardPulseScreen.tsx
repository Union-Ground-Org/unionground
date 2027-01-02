import { pulseCards } from '../components/AdaptiveCards';
import { AFTER_THE_CHARTS, Half, HalfColumns } from '../components/HalfColumns';
import { PulseSearchEmptyState, PulseSearchField } from '../components/PulseStrip';
import { usePulseStrip, usePulseStripControls } from './usePulseStripControls';
import { matchingSavedPulseCharts } from '../lib/pulseStrip';
import { workloadPeriodNote } from '../lib/workloadPeriod';
import { useNativeUi } from '../lib/useNativeUi';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';
import { Body, Button, Card, Heading, Screen, StateMessage, StatusPill } from '../components/ui';
import { PulseCatalogCard, PulseExpandSheet } from '../components/PulseCatalog';
import { PulseBandLegend } from '../components/PulseBandLegend';
import { useNativeTabContentInset } from '../lib/chrome';
import { useFittedChips } from '../components/useFittedChips';
import { usePillWrap } from '../components/usePillWrap';
import { evenChipColumns } from '../lib/lineBreaks';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { ReadDeadlineError, withReadDeadline } from '../lib/readDeadline';
import { nextStewardDeadline, pulseDeadlineLabel, pulseTier, pulseUpdated, sharedPulsePeriod, staffPulseHeading, type PulseCard, type PulsePeople } from '../lib/pulseCatalog';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { loadPulsePeople, loadStewardPulse, type StewardPulse } from '../services/stewardPulse';
import { useApp } from '../state/AppProvider';
import { neutralCaseLine } from '../lib/caseStepLabels';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { useTheme } from '../theme/ThemeProvider';
import { pulsePalette } from '../theme/pulsePalette';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { SavedChartRecovery } from './SavedChartRecovery';
import { SavedChartSlot, chartCardDetails } from './SavedPulseCharts';
import { WeeklyCheckInWeeks } from './WeeklyCheckInWeeks';
import { usePulseOpening } from './PulseOpeningPreference';
import { LayoutNotices, PulseAddChartCard, pulseSessionKey, useChapterPulseCards } from './LeadershipPulseScreen';

import { typeface } from '../theme/typeface';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
export default function StewardPulseScreen() {
  const app = useApp();
  // Every authorization boundary remounts all data, sheets and requests.
  return <StewardPulseContent key={pulseSessionKey(app)} />;
}

// #12782: one guard for both the read and the loading line (#12900).
function stewardReadDue(mode: ReturnType<typeof useApp>['mode'], session: ReturnType<typeof useApp>['session'], sessionRestricted: boolean): boolean {
  return mode === 'authenticated' && Boolean(session) && !sessionRestricted;
}
function StewardPulseContent() {
  const { catalogLabel, language, locale, regionalFormats, t } = useNativeUi();
  const { mode, session, dashboard, sessionRestricted } = useApp();
  const caseTypes = useOrganizationCaseTypes(useApp());
  const chapterTerm = useMemberChapterLabel(language === 'en' && !sessionRestricted);
  const chapterID = dashboard?.member.chapterID ?? null;
  const router = useRouter();
  const tabContentInset = useNativeTabContentInset();
  const [data, setData] = useState<StewardPulse | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { viewerZone } = useSessionViewerTimeZone(attempt);
  const [filter, setFilter] = useState<'all' | 'chapter' | 'cases' | 'meetings' | 'voice'>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const preference = usePulseOpening();
  const defaultWeekOpen = preference.failed || preference.value?.opening !== 'charts';
  const strip = usePulseStripControls({
    ready: Boolean(data),
    defaultWeekOpen,
  });
  const { resetWeekOverride } = strip;

  useFocusEffect(useCallback(() => {
    if (!stewardReadDue(mode, session, sessionRestricted) || !session) return;
    // The screen's scope and the read have separate signals, so a read that
    // passed its deadline is stopped without hiding the failure it shows (#8769).
    const controller = new AbortController(), read = new AbortController();
    setRefreshing(true); setFailed(false); setData(null); setExpanded(null); resetWeekOverride();
    void withReadDeadline(loadStewardPulse(session.user.id, chapterID, read.signal)).then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((error: unknown) => { if (error instanceof ReadDeadlineError) read.abort(); if (!controller.signal.aborted) setFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setRefreshing(false); });
    return () => { controller.abort(); read.abort(); setExpanded(null); };
  }, [resetWeekOverride, attempt, chapterID, mode, session, sessionRestricted]));

  const due = data ? nextStewardDeadline(data.cases, data.deadlines, data.updatedAt.getTime(), language, viewerZone) : null;
  // #12782 (audit android-coordinator-020): a load the screen is about to start, or
  // one waiting for the screen's focus, says so; the page is never blank meanwhile.
  const loadExpected = stewardReadDue(mode, session, sessionRestricted);
  const chapterCopy = (text: string) => nativeChapterText(catalogLabel(text), chapterTerm, language);
  const scopeLabel = chapterTerm && !chapterID ? chapterCopy('Committee · your campaign scope')
    : chapterCopy(chapterID ? 'Committee · your campaign' : 'Committee · your campaigns');
  const workloadNote = workloadPeriodNote(data?.workloadPeriod, language);
  const cards = data?.cards.map((card) => ({
    ...card, title: staffPulseHeading(card.title, language), period: staffPulseHeading(card.period, language),
    countedFrom: chapterCopy(card.countedFrom), notCounted: chapterCopy(card.notCounted),
    privacy: card.privacy && chapterCopy(card.privacy),
    message: card.id === 'workload' && workloadNote
      ? [workloadNote, card.message && chapterCopy(card.message)].filter(Boolean).join(' ')
      : card.message && chapterCopy(card.message),
  })) ?? [];
  const pulse = useChapterPulseCards('steward', attempt, cards);
  const listed = pulse.shown.filter((card) => filter === 'all' || card.category === filter);
  const bottomInset = tabContentInset;
  const shownPinned = strip.filterCards(pulse.pinned);
  const shownListed = strip.filterCards(listed);
  const pulseTools = usePulseStrip(strip, [...shownPinned, ...shownListed]);
  const matchingSaved = matchingSavedPulseCharts(pulse.charts ?? null, pulse.order, true, strip.query, locale, (chart) => chartCardDetails(chart, language));
  const chartsStatus = pulse.chartsStatus ?? 'known';
  const sharedPeriod = sharedPulsePeriod([...shownPinned, ...shownListed], strip.query.trim() ? matchingSaved.length : pulse.savedDrawn(true));
  return <Screen tabRoot wideLayout="full" bottomInset={bottomInset} refreshing={refreshing} onRefresh={() => setAttempt((value) => value + 1)}>
    {/* Record 12862 (android-steward-376): title, scope and stamp read as one header. */}
    <View style={{ gap: spacing.xs }}>
      <Heading>{catalogLabel('Pulse')}</Heading>
      <Body muted>{scopeLabel}</Body>
      {/* #12805 (ios-coordinator-198): the stamp line keeps its place and the figures load as skeleton cards, so the page does not jump when they arrive. */}
      {data ? <Body muted>{pulseUpdated(data.updatedAt, language, viewerZone, regionalFormats)}</Body> : failed ? null : <Body muted accessibilityElementsHidden importantForAccessibility="no-hide-descendants" numberOfLines={1}>{' '}</Body>}
      {/* The time frame every shown card shares shows once, here. */}
      {data && sharedPeriod ? <Body muted>{catalogLabel(sharedPeriod)}</Body> : null}
    </View>
    <SavedChartRecovery />
    {failed ? <StateMessage title={t('Pulse could not load')} body={t('Your figures didn’t load. Refresh to try again.')} action={<Button label={t('Try again')} onPress={() => setAttempt((value) => value + 1)} />} /> : null}
    {!data && !failed && (refreshing || loadExpected) ? <StateMessage loading title={t('Loading your figures…')} body={t('Your charts appear here once the figures arrive.')} /> : null}
    {data ? <>
      {pulseTools}
      {strip.searchOpen ? <PulseSearchField value={strip.query} onChangeText={strip.setQuery} onClose={strip.closeSearch} /> : null}
      <SavedChartSlot position="pinned" order={pulse.order} query={strip.query} />
      {shownPinned.length ? <><Heading level={2}>{t('Pinned on your Pulse')}</Heading>{pulseCards(shownPinned.map((card) => <PulseCatalogCard key={card.id} card={card} sharedPeriod={sharedPeriod} chartStyle={strip.chartStyle} onOpen={() => setExpanded(card.id)} />))}</> : null}
      {/* Record 15492: beside a fold or hinge the charts stand in
          both halves, the first of them next to these controls. */}
      <HalfColumns>
      <Half side="left" order={0}>
      <LayoutNotices layout={pulse.layout} />
      {pulse.customize ? <Button label={t('Customize your Pulse')} variant="quiet" focusRef={pulse.layout.target('customize')} onPress={() => pulse.layout.setOpen(true)} /> : null}
      {preference.failed ? <Body muted>{t('Your opening choice could not be checked. This week is shown first.')}</Body> : null}
      {!preference.failed && preference.value?.opening === 'charts' ? <Button label={strip.weekVisible ? t('Hide This week') : t('Show This week')} variant="secondary" onPress={strip.toggleWeek} /> : null}
      {strip.weekVisible ? <Card>
        <Heading level={2}>{t('This week')}</Heading>
        {!data.deadlinesAvailable ? <Body>{t('Some deadlines could not be checked. Open the Committee desk to review the complete queue.')}</Body> : due ? <>
          {/* Record 12808 (android-steward-375): a deadline that has already
              passed led the page in neutral text; it now carries Overdue (2.8). */}
          {data && due.stamp < data.updatedAt.getTime() ? <StatusPill label={t('Overdue')} tone="danger" /> : null}
          <Heading level={3}>{due.item.reference} · {due.item.neutralTitle ? neutralCaseLine(due.item, catalogLabel, { catalog: caseTypes, language }) : due.item.title}</Heading>
          <Body>{due.label} · {pulseDeadlineLabel(due.dueAt, language, viewerZone, regionalFormats, due.timeZone)}</Body>
        </> : <Body>{t('No recorded issue deadline is due in the next seven days. Your queues are below.')}</Body>}
        {due && data.deadlinesAvailable ? <Button label={t('Open {reference}', { reference: due.item.reference })} onPress={() => router.push(`/issue/${due.item.id}`)} />
          : <Button label={t('Open the Committee desk')} variant="secondary" onPress={() => router.push('/feature/steward')} />}
      </Card> : null}
      <PulsePills values={['all', 'chapter', 'cases', 'meetings', 'voice']} selected={filter} onSelect={setFilter} chapterTerm={chapterTerm} />
      {strip.query.trim() && shownPinned.length === 0 && shownListed.length === 0 && matchingSaved.length === 0 ? (
        <PulseSearchEmptyState
          query={strip.query}
          loading={chartsStatus === 'pending' || pulse.layout.reading || pulse.loading}
          incomplete={chartsStatus === 'failed' || pulse.layout.readFailed || pulse.incomplete}
          onReset={strip.clearSearch}
        />
      ) : null}
      </Half>
      {pulseCards(shownListed.map((card) => <PulseCatalogCard key={card.id} card={card} sharedPeriod={sharedPeriod} chartStyle={strip.chartStyle} onOpen={() => setExpanded(card.id)} />), true)}
      <Half side="right" order={AFTER_THE_CHARTS}><StewardPeople chapterTerm={chapterTerm} viewerZone={viewerZone} /></Half>
      <Half side="left" order={AFTER_THE_CHARTS}>
      <WeeklyCheckInWeeks attempt={attempt} hidden={Boolean(strip.query.trim()) || !(filter === 'all' || filter === 'chapter')} />
      <SavedChartSlot position="catalogue" order={pulse.order} customize={pulse.customize} query={strip.query} />
      {pulse.customize ? <PulseAddChartCard onPress={() => pulse.layout.setOpen(true)} /> : null}
      </Half>
      </HalfColumns>
      <PulseExpandSheet key={expanded ?? 'closed'} card={[...pulse.pinned, ...pulse.shown].find((card) => card.id === expanded) ?? null} chartStyle={strip.chartStyle} onClose={() => setExpanded(null)} />
    </> : null}
  </Screen>;
}

const PULSE_PILL_LABELS = { all: 'All', chapter: 'Campaign', cases: 'Issues', meetings: 'Meetings', voice: 'Voice', steward: 'Your workers', local: 'Local' } satisfies Record<string, NativeUiKey>;

function PulsePill({ label, accessibilityLabel, selected, onPress, cell, allowFontScaling, fitted }: {
  label: string; accessibilityLabel: string; selected: boolean; onPress: () => void;
} & Pick<ReturnType<typeof useFittedChips>, 'cell' | 'allowFontScaling' | 'fitted'>) {
  const theme = useTheme();
  const wrap = usePillWrap();
  return <Pressable accessibilityRole="radio" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected, checked: selected }} onPress={onPress} style={({ pressed }) => [styles.pill, cell, wrap.pill, { backgroundColor: selected ? theme.primary : theme.card, borderColor: theme.border, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
    <Text allowFontScaling={allowFontScaling} onTextLayout={wrap.onTextLayout} style={[{ color: selected ? theme.primaryForeground : theme.foreground, ...typeface.control }, cell ? styles.pillTextCentered : null, fitted]}>{label}</Text>
  </Pressable>;
}

// React Native's own size for a text that names none, as these pills draw.
const PULSE_PILL_TEXT = 14;

export function PulsePills<T extends keyof typeof PULSE_PILL_LABELS>({ values, selected, onSelect, chapterTerm }: { values: readonly T[]; selected: T; onSelect: (value: T) => void; chapterTerm?: string }) {
  const { language, t } = useNativeUi();
  const labels = values.map((value) => {
    const override = value === 'chapter' ? chapterTerm : undefined;
    return { value, override, label: nativeChapterText(t(PULSE_PILL_LABELS[value]), override, language) };
  });
  // #12874 area 7 (ios-member-025): five pills are an even grid, so Voice is
  // never left alone on a second row.
  const columns = evenChipColumns(labels.map(({ label }) => label));
  const { cell, onLayout, allowFontScaling, fitted } = useFittedChips(labels.map(({ label }) => label), columns,
    // The side padding of a pill whose words wrap (usePillWrap), so a fitted word is whole either way.
    { gap: spacing.sm, padding: spacing.lg + styles.pill.borderWidth, fontSize: PULSE_PILL_TEXT });
  return <View style={styles.pills} accessibilityRole="radiogroup" onLayout={onLayout}>
    {labels.map(({ value, override, label }) => {
      return <PulsePill key={value} label={label} accessibilityLabel={language === 'en' && value !== 'steward' && !override ? value : label}
        selected={value === selected} onPress={() => onSelect(value)} cell={cell} allowFontScaling={allowFontScaling} fitted={fitted} />;
    })}
  </View>;
}

function StewardPeople({ chapterTerm, viewerZone }: { chapterTerm?: string; viewerZone: string }) {
  const { language, regionalFormats, t } = useNativeUi();
  const theme = useTheme();
  const colors = pulsePalette(theme);
  const [level, setLevel] = useState<PulsePeople['level']>('steward');
  const [people, setPeople] = useState<PulsePeople | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(0);
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    setPeople(null); setFailed(false); setPage(0);
    void withReadDeadline(loadPulsePeople(level, controller.signal)).then((result) => { if (!controller.signal.aborted) setPeople(result); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt, level]));
  const current = people?.level === level ? people : null;
  const members = current?.members.slice(page * 25, (page + 1) * 25) ?? [];
  return <Card>
    <Heading level={2}>{t('People')}</Heading>
    <PulsePills values={['steward', 'chapter', 'local']} selected={level} onSelect={setLevel} chapterTerm={chapterTerm} />
    <Body muted fitWords>{t('Counted from protected activities, profile readiness and follow-through for the workers you cover. Page views and product analytics are excluded.')}</Body>
    {/* The band key inside this card, one row of five, each with its range. */}
    <PulseBandLegend language={language} />
    {failed ? <StateMessage title={t('People could not load')} body={t('Your worker list didn’t load.')} action={<Button label={t('Retry People')} variant="secondary" onPress={() => setAttempt((value) => value + 1)} />} /> : null}
    {!current && !failed ? <Body muted>{t('Loading People…')}</Body> : null}
    {current?.level === 'steward' ? <>
      {!current.members.length ? <Body>{t('No workers to show for the committee role right now.')}</Body> : null}
      {members.map((person) => {
        const tier = pulseTier(person.score, language);
        const lastActivity: string | null = person.scoreHidden ? null : formatZoneInstant(parseDatabaseTimestamp(person.lastActivity), language, viewerZone, regionalFormats ?? null);
        return <View key={person.id} style={[styles.person, { borderColor: theme.border }]}>
          <Heading level={3}>{person.name}</Heading>
          <View style={styles.band}>
            {tier.index >= 0 && !person.scoreHidden ? <View style={[styles.dot, { backgroundColor: colors.tiers[tier.index] }]} /> : null}
            <Body>{person.scoreHidden ? t('Score hidden') : person.score === null ? tier.label : `${person.score} · ${tier.label}`}</Body>
          </View>
          {!person.scoreHidden ? <Body muted>{lastActivity ? t('Last activity {date}', { date: lastActivity }) : t('No protected activity recorded in the past 180 days.')}</Body> : null}
        </View>;
      })}
      {page > 0 ? <Button label={t('Previous workers')} variant="secondary" onPress={() => setPage((value) => value - 1)} /> : null}
      {(page + 1) * 25 < current.members.length ? <Button label={t('Next workers')} variant="secondary" onPress={() => setPage((value) => value + 1)} /> : null}
      <Body muted>{t('Only workers you can see as a committee member. A worker can hide their score in Account. People cannot be shared or exported.')}</Body>
    </> : current ? <>
      {!current.groups.length ? <Body>{t('No groups to show for the committee role right now.')}</Body> : null}
      {current.groups.map((group) => <View key={group.id} style={[styles.person, { borderColor: theme.border }]}>
        <Heading level={3}>{group.name}</Heading>
        <Body>{group.withheld ? t('Withheld · group too small to share safely') : t('{count} workers', { count: String(group.count) })}</Body>
        {!group.withheld ? <Body muted>{group.score === null ? t('Score withheld · not enough visible scores to share safely') : `${group.score} · ${pulseTier(group.score, language).label}`}</Body> : null}
      </View>)}
      <Body muted>{nativeChapterText(t("Only groups you can see. No names are shown at campaign or organization level. Groups that do not meet the organization's privacy minimum are withheld."), chapterTerm, language)}</Body>
    </> : null}
  </Card>;
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: { minHeight: minimumTouchTarget, paddingHorizontal: spacing.md, borderRadius: radii.pill, borderWidth: 1, justifyContent: 'center' },
  pillTextCentered: { textAlign: 'center' },
  person: { paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.xs },
  band: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
