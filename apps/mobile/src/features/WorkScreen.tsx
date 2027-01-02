import { usePageWidth } from '../lib/sideTabTools';
import { useNativeUi } from "../lib/useNativeUi";
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useWindowMetrics } from '../lib/readingRegions';
import { Text } from '../components/Text';

import { DisplaySheet, type DisplayLabels } from '../components/DisplaySheet';
import { TaskQuickAdd, type TaskCreated } from '../components/TaskQuickAddSheet';
import { StaffQuickCapture } from '../components/StaffQuickCapture';
import { StaffRolePicker } from '../components/StaffRolePicker';
import { Body, Button, Card, Group, GroupRow, Heading, Screen, StateMessage } from '../components/ui';
import { useChannelStore } from '../data/useChannels';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useNativeTabContentInset } from '../lib/chrome';
import { barCarriesPageAction, useTabStripReserve } from '../lib/tabBarAction';
import { myWorkColumns, myWorkFirstStage, type MyWorkStage } from '../lib/myWorkBoard';
import { nativeChapterText } from '../lib/nativeUiCopy';
import { taskCreatedText } from '../lib/taskLabels';
import { workSurfaceState } from '../lib/workSurfaceState';
import { usePageReturns } from '../lib/workspaceReading';
import { useChapterTaskTools } from '../lib/chapterTaskAccess';
import { filterChapterRows, useMyWorkFilters } from '../lib/myWorkFilters';
import { WORK_DISPLAY_SURFACE, workDisplaySpec, type WorkGrouping, type WorkOrdering, type WorkProperty, type WorkView } from '../lib/workDisplay';
import { useDisplayPreference } from '../services/displayPreference';
import { LIVE_STAFF_ROLE_LABELS, WORK_WIDGET_KEYS, explicitLiveStaffHat, hatFunctionBlurb, staffDeskHomeRole, workItemsForHat, workItemsForRoles, workItemsWithRoleDeskFirst } from '../lib/hatFunctions';
import { useMemberChapterLabel, useMemberSwitchRead } from '../services/memberSwitches';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { NativeOrgStartGuide } from './guideLayers/GuideLayers';
import { NativeStaffGuides } from './guideLayers/StaffGuides';
import { NEURO_MAP_SWITCH_KEY } from './mi1/neuroMapSwitch';
import { MyWorkBoard } from './MyWorkBoard';
import { useNoticeInView } from '../components/useNoticeInView';
import { UnansweredBookingNotice } from './unansweredBookings';
import { MyWorkFilterBar, useWorkKindFilter } from './MyWorkFilterBar';
import { MyWorkList } from './MyWorkList';
import { MyWorkOpenCase } from './MyWorkOpenCase';
import { namesOwnCase } from '../lib/memberCaseFilingAccess';
import { useMyWork } from './useMyWork';
import { PlanTools, StewardActionPlanner } from '../components/StewardActionPlanner';
import { useStewardPlan } from './useStewardPlan';
import { useWorkplaceIssuesReleased, withoutHeldWorkplaceIssues } from './workplaceIssues/workplaceIssuesRelease';

import { typeface } from '../theme/typeface';
import { CaseRowPressable } from '../components/CaseRowPressable';
import { haptics } from '../services/haptics';
import { memberCaseStep } from '../lib/caseStepLabels';
const MEMBER_WORK_WIDGET_KEYS = new Set<string>(WORK_WIDGET_KEYS);

// #12813 and #14909: the desks under four headings. The case
// tools come first, under Cases; member desks (memberships, access,
// invitations, questions, member support and the People desk's organizing
// lists, #14829 area 3) are People; notices, messages, events and campaigns
// Communication; the rest Organization. Six show at first; "All desks" opens
// the rest.
const DESKS_SHOWN = 6;
// The case tools are eight desks: a steward's
// caseload, requests, appointments and forms; a coordinator's cases, deadlines
// and progress.
const CASE_DESKS = new Set(['steward-caseload', 'steward-requests', 'steward-appointments', 'steward-forms',
  'coordinator-cases', 'coordinator-deadlines', 'coordinator-funnel']);
const PEOPLE_DESKS = new Set(['coordinator-people', 'chapter-memberships', 'admin-access', 'chapter-invitations', 'qa', 'member-support']);
const COMMUNICATION_DESKS = new Set(['steward-messages', 'steward-broadcasts', 'chapter-notices', 'events-desk', 'admin-events', 'vp-events', 'campaigns', 'actions']);
type DeskGroup<T> = { key: 'cases' | 'people' | 'communication' | 'organization'; label: 'Issues' | 'People' | 'Communication' | 'Organization'; items: T[] };
function deskGroups<T extends { key: string }>(items: readonly T[]): DeskGroup<T>[] {
  const groups: DeskGroup<T>[] = [
    { key: 'cases', label: 'Issues', items: [] },
    { key: 'people', label: 'People', items: [] },
    { key: 'communication', label: 'Communication', items: [] },
    { key: 'organization', label: 'Organization', items: [] },
  ];
  for (const item of items) (CASE_DESKS.has(item.key) ? groups[0]! : PEOPLE_DESKS.has(item.key) ? groups[1]! : COMMUNICATION_DESKS.has(item.key) ? groups[2]! : groups[3]!).items.push(item);
  return groups;
}

// Inside the page, so it can bring itself into view: at the largest text the
// title and the first buttons fill the screen above it.
function CreatedLine({ created, onOpen }: { created: (TaskCreated & { late: boolean }) | null; onOpen: (task: TaskCreated) => void }) {
  const { t } = useNativeUi();
  const line = useNoticeInView(created, !created?.late);
  if (!created) return null;
  return <View ref={line} collapsable={false} style={styles.filterLine}>
    <Body>{taskCreatedText(t, created)}</Body>
    <Button label={t('Open')} variant="quiet" onPress={() => onOpen(created)} />
  </View>;
}

export default function WorkScreen() {
  const { t, language, catalogLabel } = useNativeUi();
  const router = useRouter();
  const theme = useTheme();
  const metrics = useWindowMetrics();
  const pageWidth = usePageWidth(metrics.width);
  const wideFollowUp = pageWidth >= 560 && metrics.fontScale < 1.4;
  const params = useLocalSearchParams<{ section?: string; view?: string; scope?: string; add?: string }>();
  const { dashboard, mode, refreshing, refresh, error, previewHat, authorizedRoles, chapterRoles, organizationRoles, coordinatorNotices, chosenStaffRole, staffRoleChoices, sessionRestricted, session, organizationID, locked, privacyCovered } = useApp();
  // The Organization map row names the Neuro Map only once a read says it is on.
  const neuroMapOn = useMemberSwitchRead(NEURO_MAP_SWITCH_KEY, true) === true;
  const channelStore = useChannelStore();
  useSyncExternalStore(channelStore.subscribe, channelStore.getVersion);
  // #13568, #13762: the iPhone accessory sits above the bar; the last item clears both.
  const tabInset = useNativeTabContentInset();
  // #13762: the board's column in view, where a new task starts.
  const [boardChoice, setBoardChoice] = useState<{ owner: string; stage: MyWorkStage } | null>(null);
  // #13570: List or Board, whether Done shows and what a row shows are the
  // person's Display choice, kept per person and changed only in the Display
  // sheet. A link that names a view (?view=board) still opens that view for
  // this visit without changing the saved choice.
  const [display, chooseDisplay, displayReady] = useDisplayPreference(workDisplaySpec, WORK_DISPLAY_SURFACE, session?.user.id);
  const [linkedView, setLinkedView] = useState<WorkView | null>(params.view === 'board' || params.view === 'list' ? params.view : null);
  const [allDesks, setAllDesks] = useState(false);
  useEffect(() => {
    if (params.view === 'board' || params.view === 'list') setLinkedView(params.view);
  }, [params.view]);
  const view = linkedView ?? display.view;
  const [displayOpen, setDisplayOpen] = useState(false);
  const displayButton = useRef<View>(null);
  const displayLabels: DisplayLabels<WorkView, WorkGrouping, WorkOrdering, WorkProperty> = {
    views: { list: t('List'), board: t('Board') },
    groupings: { due: t('By when it is due') },
    orderings: { due: t('By when it is due') },
    properties: { place: t('Kind and place'), due: t('Due day'), priority: t('Priority') },
    showDone: t('Show Done'),
  };
  const liveStaffHat = explicitLiveStaffHat(authorizedRoles);
  const workRole = staffDeskHomeRole({ mode, sessionRestricted, chosenStaffRole, authorizedRoles });
  const issuesReleased = useWorkplaceIssuesReleased();
  const workItems = withoutHeldWorkplaceIssues(mode === 'preview' ? workItemsForHat(previewHat) : workItemsForRoles(chapterRoles, organizationRoles, coordinatorNotices), issuesReleased);
  const showChapterTerm = workItems.some((item) => item.key === 'hub' || (item.key === 'chapter-notices' && language === 'en'));
  const chapterTerm = useMemberChapterLabel(!!dashboard && liveStaffHat !== null && showChapterTerm);
  // #9463: a failed refresh (AppProvider fetchDashboard's words) says the list
  // may be old; any other failure keeps its own words. Read out by the queue.
  const statusLine = dashboard && error
    ? (error === 'Your worker workspace could not be loaded securely. Check your connection and try again.' ? t('Some workspace records may be out of date. Refresh to recheck them.') : catalogLabel(error))
    : null;
  const announce = useAccessibilityAnnouncementQueue('work-tab-status');
  useEffect(() => (statusLine ? announce(statusLine) : undefined), [announce, statusLine]);
  // #13579 area 3: staff switch My work between Mine and Chapter on the page,
  // under the title. Chapter is offered to whoever could open the retired
  // Chapter tasks screen, and holds the chapter's tasks in the same rows; a
  // link to that screen opens it here (?scope=chapter). Its saved filters and
  // Archived open from the Display sheet under Chapter.
  const person = session?.user.id ?? null;
  const [filters, setFilters] = useMyWorkFilters(person);
  const chapterTools = useChapterTaskTools();
  const [created, setCreated] = useState<(TaskCreated & { owner: string; late: boolean }) | null>(null);
  const late = useRef(false);
  const createOwner = `${person}:${dashboard?.member.chapterID}`;
  const linkedChapter = params.scope === 'chapter';
  // The link's scope is spent once applied (ledger 1700): the tab stays mounted
  // with its params, so a later link with the same scope=chapter would not
  // change them and would leave My work on Mine.
  useEffect(() => {
    if (!linkedChapter || !chapterTools.canSeeChapter) return;
    setFilters({ scope: 'chapter' });
    router.setParams({ scope: undefined } as never);
    // setFilters and router are new each render; the link is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedChapter, chapterTools.canSeeChapter, person]);
  const scope = chapterTools.canSeeChapter ? filters.scope : 'mine';
  const chapterQuery = scope === 'chapter' ? filters.query.trim() : '';
  const focused = useIsFocused();
  const work = useMyWork(dashboard?.cases ?? [], dashboard !== null, scope, 'all', usePageReturns(focused));
  const retryWork = work.retry;
  const seenRevision = useRef(filters.revision);
  useEffect(() => {
    if (seenRevision.current === filters.revision) return;
    seenRevision.current = filters.revision;
    retryWork();
  }, [filters.revision, retryWork]);
  const compass = useMemberSwitchRead('features.ai_assistant.enabled', true);
  const planner = useStewardPlan(language, {
    enabled: compass && chapterTools.canSeeChapter, active: focused, refresh: retryWork,
    tasks: work.rows.flatMap(row => row.kind === 'task' ? [row.task] : []),
  });
  const planIds = planner.work.ids;
  const eligible = planIds ? work.rows.filter(row => row.kind === 'task' && planIds.has(row.task.id)) : work.rows;
  const scopedRows = chapterQuery ? filterChapterRows(eligible, chapterQuery, dashboard?.member.chapterID ?? null) : eligible;
  const { kind, strip, casesOffered } = useWorkKindFilter(dashboard ? scopedRows : [], createOwner, view === 'board', display.showDone, focused && !planner.open && !locked && !privacyCovered);
  const shownWork = { ...work, rows: kind === 'all' ? scopedRows : scopedRows.filter((row) => row.kind === kind) };
  const boardOwner = `${createOwner}:${organizationID}`;
  const selectedStage = boardChoice?.owner === boardOwner ? boardChoice.stage : null;
  const selectBoardStage = useCallback((stage: MyWorkStage) => setBoardChoice({ owner: boardOwner, stage }), [boardOwner]);
  const boardStage = selectedStage ?? (view === 'board' ? myWorkFirstStage(myWorkColumns(shownWork.rows), display.showDone) : 'to_do');
  // Don't spend a new add on the temporary List or empty Board shown on a first visit.
  const taskStartStatus = !(linkedView || displayReady) || (view === 'board' && selectedStage === null && work.tasksLoading)
    ? null : view === 'board' ? boardStage : undefined;
  useEffect(() => {
    if (view !== 'board' || !dashboard) setBoardChoice(null);
  }, [view, dashboard]);
  const phoneCarriesStrip = barCarriesPageAction() || Platform.OS === 'ios';
  const bottomInset = tabInset + useTabStripReserve('work', !!strip);
  const chapterLinks = scope === 'chapter' ? [
    ...(chapterTools.canKeepFilters ? [{ key: 'saved-filters', label: t('Saved filters'), onPress: () => router.push('/feature/tasks?view=filters' as never) }] : []),
    ...(chapterTools.canArchive ? [{ key: 'archived-tasks', label: t('Archived tasks'), onPress: () => router.push('/feature/tasks?view=archived' as never) }] : []),
  ] : [];

  if (!dashboard) {
    // A null dashboard is not proof of a signed-out session: an authenticated
    // session can be mid-load or recovering from a failed campaign refresh, and
    // that state gets recovery guidance with the existing refresh action —
    // never sign-in copy, and a disabled-while-refreshing Try again control so
    // repeated activation cannot stack refreshes or duplicate work items.
    const surfaceState = workSurfaceState({ mode, hasDashboard: false, refreshing });
    const recoveryMessage = surfaceState === 'loading'
      ? { title: t("Loading your work"), body: t("Your issues are on their way.") }
      : surfaceState === 'refreshFailed'
        ? { title: t("Work could not load"), body: t("Your issues did not load. Check your connection and try again.") }
        : surfaceState === 'mfaRequired'
          ? { title: t("Two-step verification is required"), body: t("Complete two-step verification to see your issues.") }
          : { title: t("No work to show"), body: t("Sign in to see your issues.") };
    // The recovery controls only work once bootstrap has finished: AppProvider
    // refresh() acts on a preview session or an established session, and a
    // cold-launch restore has neither, so offering them in the booting window
    // would be a dead control. The loading copy still renders while booting.
    const showRecovery = mode !== 'booting' && (surfaceState === 'loading' || surfaceState === 'refreshFailed');
    return (
      <Screen tabRoot bottomInset={bottomInset} refreshing={showRecovery ? refreshing : undefined} onRefresh={showRecovery ? () => { void refresh(); } : undefined}>
        <StateMessage
          title={recoveryMessage.title}
          body={recoveryMessage.body}
          action={showRecovery ? <Button label={t("Try again")} variant="secondary" disabled={refreshing} busy={refreshing} onPress={() => { void refresh(); }} /> : undefined}
        />
        <StaffQuickCapture />
      </Screen>
    );
  }

  // Open a case sits with the cases (#15869): under the Cases filter, and on a
  // member's whole list while there is no Cases filter to choose, the empty list
  // included. That is known once the first reads have landed, so the card never
  // comes and goes while they do, and it stands below that list, so it moves
  // nothing a finger is on. For staff only the filter has it, and +.
  const wholeListOpensCase = scope === 'mine' && kind === 'all' && !work.loading && !casesOffered && !namesOwnCase(authorizedRoles);
  if (planner.open) return <StewardActionPlanner planner={planner} fromTasks tabInset={bottomInset} />;
  const openCase = <MyWorkOpenCase card={wideFollowUp ? styles.wideFollowUpCard : null} words={wideFollowUp ? styles.wideFollowUpCopy : null}
    action={wideFollowUp ? styles.wideFollowUpAction : null} />;
  const headerRow = (
    <View style={styles.headerRow}>
      <Heading>{t("My work")}</Heading>
      {/* #13570: no switch on the working page (W7, W9); the view and the
          rest of the list's choices open in the Display sheet. */}
      <Button
        label={t('Display')}
        variant="quiet"
        icon={<Ionicons name="options-outline" size={18} color={theme.primary} accessibilityElementsHidden />}
        expanded={displayOpen}
        focusRef={displayButton}
        onPress={() => setDisplayOpen(true)}
        testID="work-display-button"
      />
    </View>
  );

  return (
    <>
    <Screen tabRoot bottomInset={bottomInset} refreshing={refreshing} onRefresh={() => { void refresh(); }}>
      {headerRow}
      <PlanTools planner={planner} />
      <TaskQuickAdd requested={params.add === 'task'} onRequested={() => router.setParams({ add: undefined } as never)}
        startStatus={taskStartStatus}
        namesUnanswered
        onLate={() => { late.current = true; }}
        onCreated={(result) => {
          setCreated({ ...result, owner: createOwner, late: late.current });
          late.current = false;
          // Spoken on both phones: a live region reaches TalkBack only (#10918).
          // The line on the page names the list and the task; said, it does not.
          announce(result.draftKept ? `${t('Task created.')} ${t('What you typed since then is still in New task.')}` : t('Task created.'));
          work.retry();
        }} />
      {focused ? <UnansweredBookingNotice /> : null}
      <CreatedLine created={created?.owner === createOwner ? created : null} onOpen={({ task }) => router.push(`/task/${task.id}` as never)} />
      {chapterTools.canSeeChapter ? (
        <MyWorkFilterBar
          scope={scope}
          onScope={(next) => setFilters({ scope: next })}
          chapterWord={chapterTerm ? nativeChapterText(t('Campaign'), chapterTerm, language) : undefined}
        />
      ) : null}
      {chapterQuery ? (
        <View style={styles.filterLine} testID="my-work-chapter-filter">
          <Body muted>{t('Showing campaign tasks that match “{query}”.', { query: chapterQuery })}</Body>
          <Button label={t('Reset filter')} variant="quiet" onPress={() => setFilters({ query: '' })} />
        </View>
      ) : null}
      {statusLine ? <Body muted>{statusLine}</Body> : null}
      <StaffRolePicker />
      {/* REQ-UG-LOVABLE-NATIVE-SCREENS-BATCH-C-PORT-20261103: the
          Batch C role Work names the role in use and leads with its desk.
          With several roles the picker above already names the choice.
          UX-UG-NATIVE-STAFF-WORK-TAB-BURIES-DESKS-UNDER-MEMBER-QUICK-CAPTURE-20261108:
          the desks come first, as every staff role's desk does on the web;
          quick capture and the feature guides follow the work. */}
      {workRole && staffRoleChoices.length < 2 ? <Body muted>{t('Working as {role}', { role: catalogLabel(LIVE_STAFF_ROLE_LABELS[workRole]) })}</Body> : null}
      {scope === 'mine' && kind === 'case' ? openCase : null}
      {view === 'board' ? (
        // #13660: tasks and issues by stage.
        <MyWorkBoard cases={dashboard.cases} showDone={display.showDone} shows={display.properties} work={shownWork}
          stageSelection={{ stage: boardStage, onSelect: selectBoardStage }} />
      ) : (
        <>
          {scope === 'mine' ? <Card style={wideFollowUp ? styles.wideFollowUpCard : null}>
            <View style={wideFollowUp ? styles.wideFollowUpCopy : styles.followUpCopy}>
              <Heading level={3}>{t("Questions and issue follow-up")}</Heading>
              {/* #12824 (ios-steward-581, ios-coordinator-209, ios-admin-458, ios-vp-048,
                  android-coordinator-024, android-advisor-017, android-admin-079,
                  android-steward-207): staff are not sent to "your private
                  steward conversation"; members keep it. */}
              <Body muted>{liveStaffHat !== null ? t("Ask about your own issues in Messages. A message does not change an issue record.") : t("Use your private committee conversation without changing an issue record.")}</Body>
            </View>
            {/* In the wide banner the button centres beside the copy; on its own
                a wide-card button would sit at the banner's top. */}
            <View style={wideFollowUp ? styles.wideFollowUpAction : null}>
              <Button label={t("Open messages")} variant="secondary" onPress={() => router.push('/messages')} />
            </View>
          </Card> : null}
          {/* #13579 area 1: the person's tasks and cases in one list, by when they
              are due, in quiet rows. */}
          <MyWorkList cases={dashboard.cases} showDone={display.showDone} shows={display.properties} work={shownWork} chapter={scope === 'chapter'} filtered={chapterQuery !== ''} />
        </>
      )}
      {wholeListOpensCase ? openCase : null}
      {/* #12813: the person's own work comes first;
          the desks follow as one short list of rows under four headings (Cases
          first since #14909), the
          role's own desk first, six at a time with the rest one press away.
          The list row Pay and Forms compose too, part for part (ledger 1424
          folds the three into one shared part once the phone Kit exists, 2.16). */}
      {liveStaffHat !== null ? (() => {
        const desks = workItemsWithRoleDeskFirst(workItems.filter((item) => !MEMBER_WORK_WIDGET_KEYS.has(item.key)), workRole);
        const ownDesk = desks[0] && desks[0].key === workRole ? desks[0] : null;
        const grouped = deskGroups(ownDesk ? desks.slice(1) : desks);
        const order = [...(ownDesk ? [ownDesk] : []), ...grouped.flatMap((group) => group.items)];
        const shown = new Set((allDesks ? order : order.slice(0, DESKS_SHOWN)).map((item) => item.key));
        const row = (item: (typeof desks)[number], last: boolean) => {
          const useNoticeTerm = item.key === 'chapter-notices' && language === 'en';
          const title = nativeChapterText(catalogLabel(item.label), item.key === 'hub' || useNoticeTerm ? chapterTerm : undefined, language);
          const blurb = hatFunctionBlurb(item, neuroMapOn);
          const description = blurb ? catalogLabel(blurb) : t("Staff work for your campaign.");
          const copy = useNoticeTerm ? nativeChapterText(description, chapterTerm, language) : description;
          return (
            <GroupRow key={item.key} last={last}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('Open {name}', { name: title })} accessibilityHint={copy} onPress={() => router.push(item.href as never)}
                style={({ pressed }) => [styles.listRow, { opacity: pressed ? 0.7 : 1 }]}>
                <View style={styles.listRowText}>
                  <Text style={[styles.listRowTitle, { color: theme.foreground }]}>{title}</Text>
                  <Body muted>{copy}</Body>
                </View>
                <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.listRowTitle, { color: theme.mutedForeground }]}>›</Text>
              </Pressable>
            </GroupRow>
          );
        };
        return (
          <View style={styles.section}>
            {/* #12824 (android-vp-021): the President is elected, not staff, so the
                heading names the desks, not a staff group. */}
            <Text style={[styles.sectionLabel, { color: theme.mutedForeground }]}>{t("Your desks")}</Text>
            {ownDesk ? <Group>{row(ownDesk, true)}</Group> : null}
            {grouped.map((group) => {
              const items = group.items.filter((item) => shown.has(item.key));
              if (!items.length) return null;
              return <View key={group.key} style={styles.deskGroup}>
                <Heading level={3}>{t(group.label)}</Heading>
                <Group>{items.map((item, index) => row(item, index === items.length - 1))}</Group>
              </View>;
            })}
            {order.length > DESKS_SHOWN ? <Button variant="quiet" expanded={allDesks}
              label={allDesks ? t('Show fewer desks') : t('All desks ({count})', { count: order.length })}
              onPress={() => setAllDesks((open) => !open)} /> : null}
          </View>
        );
      })() : null}
      <StaffQuickCapture />
      {/* REQ-UNIONGROUND-ONBOARDING-GUIDE-ENGINE-PORT-STEP3-20261029: guide 1
          for organization-wide roles; the server decides who sees it. */}
      {(organizationRoles ?? []).length > 0 ? <NativeOrgStartGuide /> : null}
      {/* REQ-UNIONGROUND-ONBOARDING-GUIDE-ENGINE-PORT-STEP4-20261029: guide 2
          for the staff hat worn; the server confirms the role. */}
      <NativeStaffGuides />
      <DisplaySheet
        open={displayOpen}
        onClose={() => setDisplayOpen(false)}
        returnFocusRef={displayButton}
        spec={workDisplaySpec}
        labels={displayLabels}
        value={{ ...display, view }}
        onChange={async (next) => { setLinkedView(null); await chooseDisplay(next); }}
        links={chapterLinks.length > 0 ? { title: t('Tasks'), items: chapterLinks } : undefined}
        testID="work-display-sheet"
      />
    </Screen>
    {strip && !phoneCarriesStrip ? <View pointerEvents="box-none" style={[styles.pageStrip, { bottom: tabInset }]}>{strip}</View> : null}
    </>
  );
}

const styles = StyleSheet.create({
  pageStrip: { position: 'absolute', left: spacing.md, right: spacing.md, alignItems: 'center' },
  filterLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  headerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  followUpCopy: { gap: spacing.xs },
  wideFollowUpCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  wideFollowUpAction: { alignSelf: 'center' },
  wideFollowUpCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  section: { gap: spacing.md },
  deskGroup: { gap: spacing.sm },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: minimumTouchTarget },
  listRowText: { flex: 1, minWidth: 0 },
  listRowTitle: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  sectionLabel: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong, letterSpacing: 0.4, textTransform: 'uppercase' },
});
