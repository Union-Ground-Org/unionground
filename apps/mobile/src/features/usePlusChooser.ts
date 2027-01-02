import { useRouter } from 'expo-router';
import { useCallback, useMemo, useRef } from 'react';

import { useChapterTaskTools } from '../lib/chapterTaskAccess';
import { explicitLiveStaffHat } from '../lib/hatFunctions';
import { memberCaseFilingScope, namesOwnCase, OPEN_CASE_LINK } from '../lib/memberCaseFilingAccess';
import { nativeDirectAudience } from '../services/stewardDirectInbox';
import {
  canLogCallFromPlus,
  canScheduleMeetingFromPlus,
  PLUS_CHOICE_ICONS,
  PLUS_FEEDBACK_CHOICE,
  plusChoiceSection,
  PLUS_CHOICE_WORDS,
  plusChoiceHandler,
  plusChoicesFor,
  plusTabFor,
  type PlusChoiceKey,
  type PlusChoicePlace,
  type PlusTab,
} from '../lib/plusChooser';
import { resumeDraftScopeOf } from '../lib/resumeDraftOwnership';
import { usePublishPlusTabs } from '../lib/tabBarAction';
import { useNativeUi } from '../lib/useNativeUi';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { useApp } from '../state/AppProvider';
import { appFeedbackScope, useFeedbackEntry } from './appFeedbackAccess';
import { usePersonalReminderOffered } from './personalReminderOffer';
import { weeklyCheckInCopy } from './weeklyCheckInCopy';
import { useWeeklyCheckInOpen } from './weeklyCheckInAccess';
import { useWorkplaceIssuesReleased } from './workplaceIssues/workplaceIssuesRelease';

export type PlusChoice = PlusChoicePlace & {
  label: string;
  /** Marks the screen's usual add. */
  subtitle?: string;
  icon: (typeof PLUS_CHOICE_ICONS)[PlusChoiceKey]['icon'];
  systemImage: string;
  /** App feedback is its own group, drawn past a thin line; absent means the things to add. */
  section?: 'add' | 'feedback';
};

/** Where a choice is taken when no page in focus takes it in place. */
const CHOICE_LINKS: Readonly<Partial<Record<PlusChoiceKey, { pathname: '/work' | '/messages' | '/feature/[key]'; params: Record<string, string> }>>> = {
  task: { pathname: '/work', params: { add: 'task' } },
  message: { pathname: '/messages', params: { compose: 'steward' } },
  case: OPEN_CASE_LINK,
};

/**
 * Which choices the person may make now. Task: the chapter quick-add sheet's
 * own gate (#13581). Meeting: staff roles allowed to schedule chapter meetings
 * with a confirmed chapter (#13762 area 4). Log a call: grievance coordinators
 * with a confirmed chapter (#13762 area 5). Message: the gate of Messages' New
 * message, which a staff briefing hat does not have (it has no composer).
 * Reminder: not while the server says the person's home clock is held.
 * Open a case: whoever may open their own case, in any hat, as on My cases;
 * a person with a staff role reads that it is their own (#15869).
 * Check in: the server has this week open for the member (WeeklyCheckInHost in
 * the tab layout reads it, #13762 area 7).
 * Ask Compass: every signed-in person, on every tab.
 * App feedback: the server has answered that it is released for the person's
 * current scope (AppFeedbackSheet in the tab layout reads it, #13905 area 2).
 */
export function usePlusAllowed(): ReadonlySet<PlusChoiceKey> {
  const app = useApp();
  const reminder = usePersonalReminderOffered();
  const {
    mode, session, sessionRestricted, dashboard, locked, privacyCovered, sampleHat,
    chosenStaffRole, authorizedRoles, organizationID, chapterMemberships,
  } = app;
  const { canCreate } = useChapterTaskTools();
  const authenticated = mode === 'authenticated';
  const directAudience = nativeDirectAudience({
    sampleHat: authenticated ? sampleHat : null,
    chosenStaffRole: authenticated ? chosenStaffRole : null,
    authorizedRoles: authenticated ? authorizedRoles : [],
  });
  const staffBriefingHat = directAudience === 'steward' ? 'steward' : authenticated ? explicitLiveStaffHat(authorizedRoles) : null;
  const message = !staffBriefingHat && mode !== 'signedOut' && mode !== 'mfaRequired' && !sessionRestricted && Boolean(dashboard);
  const task = canCreate && !locked && !privacyCovered && Boolean(dashboard?.member.chapterID);
  const scopeInput = {
    mode,
    userID: session?.user.id ?? null,
    sessionRestricted,
    locked,
    privacyCovered,
    organizationID,
    chapterID: dashboard?.member.chapterID,
    authorizedRoles,
    chapterMemberships,
  };
  const meeting = canScheduleMeetingFromPlus(scopeInput);
  const call = canLogCallFromPlus(scopeInput);
  // #14666 S3: the Steward hat with its chapter, once the tracker is released (the read checks both).
  const issue = useWorkplaceIssuesReleased() && !locked && !privacyCovered && !sessionRestricted;
  const ownCase = memberCaseFilingScope(app) !== null;
  // #13762 area 7: this week's check-in is open for this member (the server's answer).
  const checkin = useWeeklyCheckInOpen();
  const compass = authenticated && !sessionRestricted && !locked && !privacyCovered && Boolean(dashboard);
  const entry = useFeedbackEntry();
  const feedback = entry !== null && entry.key === appFeedbackScope(app)?.key;
  return useMemo(() => {
    const allowed = new Set<PlusChoiceKey>();
    if (task) allowed.add('task');
    if (meeting) allowed.add('meeting');
    if (reminder) allowed.add('reminder');
    if (call) allowed.add('call');
    if (issue) allowed.add('issue');
    if (ownCase) allowed.add('case');
    if (message) allowed.add('message');
    if (checkin) allowed.add('checkin');
    if (compass) allowed.add('compass');
    if (feedback) allowed.add(PLUS_FEEDBACK_CHOICE);
    return allowed;
  }, [task, meeting, reminder, call, issue, ownCase, message, checkin, compass, feedback]);
}

const PLUS_TABS: readonly PlusTab[] = ['home', 'work', 'campaign'];

/** The + chooser for a tab (and, for the tab layout, which tabs carry +): its choices, nearest the thumb first, and what taking one does. */
export function usePlusChooser(tabName: string | null): { choices: PlusChoice[]; choose: (key: PlusChoiceKey) => void } {
  const tab = plusTabFor(tabName);
  const { language, t } = useNativeUi();
  const router = useRouter();
  const allowed = usePlusAllowed();
  const entry = useFeedbackEntry();
  const feedbackSelection = useRequestGeneration(entry);
  const app = useApp();
  const ownCaseWords = namesOwnCase(app.authorizedRoles);
  // A delayed Task tap belongs to the selection that offered it, even if
  // the next selection also offers Task and has registered a new handler.
  const taskSelection = useRequestGeneration(allowed.has('task')
    ? JSON.stringify([resumeDraftScopeOf(app), app.sampleHat])
    : null);
  const choices = useMemo(() => (tab ? plusChoicesFor(tab, allowed) : []).map((place): PlusChoice => ({
    ...place,
    // The week's check-in, not a meeting's: Spanish has its own words for each.
    label: place.key === 'checkin' ? weeklyCheckInCopy[language].open
      : t(place.key === PLUS_FEEDBACK_CHOICE && entry?.draftOnly ? 'View feedback draft'
      : place.key === 'case' && ownCaseWords ? 'Open your own issue' : PLUS_CHOICE_WORDS[place.key]),
    subtitle: place.usual ? t('Usual here') : undefined,
    section: plusChoiceSection(place.key),
    ...PLUS_CHOICE_ICONS[place.key],
  })), [tab, allowed, entry, language, ownCaseWords, t]);
  usePublishPlusTabs(PLUS_TABS.filter((each) => plusChoicesFor(each, allowed).length > 0));
  const currentKeys = useRef<ReadonlySet<PlusChoiceKey>>(new Set());
  currentKeys.current = new Set(choices.map((choice) => choice.key));
  const choose = useCallback((key: PlusChoiceKey) => {
    if (!currentKeys.current.has(key)) return;
    if (key === 'task' && !taskSelection.capture().isCurrent()) return;
    if (key === PLUS_FEEDBACK_CHOICE && !feedbackSelection.capture().isCurrent()) return;
    const inPlace = plusChoiceHandler(key);
    if (inPlace) { inPlace(); return; }
    if (key === 'compass') { router.push({ pathname: '/compass', params: tab ? { from: tab } : {} }); return; }
    const link = CHOICE_LINKS[key];
    if (link) router.navigate(link as never);
  }, [router, tab, taskSelection, feedbackSelection]);
  return { choices, choose };
}
