// The one list's reads and rows (#13579) for the My work tab's list and
// board, so both show the same rows in the same order.
// Each kind comes from the read its own screen makes; a read that fails is
// named, never shown as nothing to do.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { formatZoneInstant, zoneDay } from '../../../../src/lib/zoneTime.js';
import { onReminderSaved, readPersonalReminderClock, type PersonalReminderClock } from '../services/personalReminders';
import { usePersonalReminderAccess } from './usePersonalReminderAccess';
import { onTaskCreated } from '../lib/taskCreated';
import { onWorkChanged } from '../lib/workChanged';
import { appointmentSummaryLabels } from '../lib/appointmentCardAccessibility';
import { memberCaseLabels } from '../lib/caseStepLabels';
import { caseRow, keepReadAssignee, myWorkClockLabel, myWorkToday, taskRow, weekEndDay, type MyWorkReadKey, type MyWorkRow } from '../lib/myWorkList';
import {
  appointmentRow, formRow, formTitle, formToFinishWord, formsToFinish, openReminders, openVotes, reminderRow, upcomingAppointments, voteRow,
} from '../lib/myWorkKinds';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { withReadDeadline } from '../lib/readDeadline';
import { useMinute } from '../lib/useMinute';
import { useZoneCalendarDay } from '../lib/useZoneCalendarDay';
import { caseDeadlineZones } from '../lib/whatMattersShared';
import { useDashboardReading, useFailedReadRetry } from '../lib/workspaceReading';
import type { MemberCase } from '../models/member';
import { loadMyWorkKinds, type MyWorkKindsRead } from '../services/myWorkKinds';
import { loadChapterWorkTasks, loadMyWorkTasks, type MyWorkTask } from '../services/myWorkTasks';
import type { MyWorkScope } from '../lib/myWorkFilters';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { useApp } from '../state/AppProvider';

type KindReadKey = Exclude<MyWorkReadKey, 'tasks'>;
const KIND_READS: readonly KindReadKey[] = ['forms', 'reminders', 'personalReminders', 'ballots', 'appointments'];

type TaskRead = { owner: string; tasks: MyWorkTask[] } | { owner: string; failed: true } | null;
type KindsRead = { owner: string; kinds: MyWorkKindsRead } | null;
type PersonalClockRead = { owner: string; clock: PersonalReminderClock } | { owner: string; failed: true } | null;
// Chapter holds the chapter's tasks only (#13579 area 3): nothing else is read.
const NO_KINDS: MyWorkKindsRead = { forms: [], templates: [], reminders: [], personalReminders: [], ballots: [], appointments: [] };

export type MyWork = {
  rows: MyWorkRow[];
  // The person's today and the last day of their week, in their own zone.
  today: string;
  weekEnd: string;
  loading: boolean;
  tasksLoading: boolean;
  failedReads: MyWorkReadKey[];
  personalClockFailed?: boolean;
  retry: () => void;
  replaceTask: (next: MyWorkTask) => void;
};

// `enabled` false holds the reads until the page is first shown (Home's Work
// page reads only once the person opens it). `scope` 'chapter' (staff, #13579
// area 3) reads the chapter's tasks in place of the person's own work.
// `returns` counts the returns to the page (usePageReturns); each reads again.
export function useMyWork(cases: readonly MemberCase[], enabled = true, scope: MyWorkScope = 'mine',
  contents: 'all' | 'tasks-and-cases' = 'all', returns = 0): MyWork {
  const { t, language, locale, catalogLabel } = useNativeUi();
  const app = useApp();
  const { mode, session, dashboard, regionalFormats, chosenStaffRole } = app;
  const caseTypes = useOrganizationCaseTypes(app);
  const [attempt, setAttempt] = useState(0);
  const { viewerZone } = useSessionViewerTimeZone(attempt);
  const userID = session?.user.id ?? null;
  const chapterID = dashboard?.member.chapterID ?? null;
  const selectedChapterID = app.chapterMemberships?.find((entry) => entry.selected)?.chapterID ?? chapterID;
  const chapter = scope === 'chapter';
  // A detail beside its list needs neither the other five reads nor a
  // subscription to personal reminders. Keep their results out of this scope.
  const includeKinds = !chapter && contents === 'all';
  const personal = usePersonalReminderAccess(enabled && includeKinds);
  const personalScope = personal.scope;
  const personalWriter = personal.writer;
  const owner = JSON.stringify([userID, app.organizationID, chapterID, scope, contents, personalScope]);

  const [read, setRead] = useState<TaskRead>(null);
  const [kindsRead, setKindsRead] = useState<KindsRead>(null);
  const [personalClock, setPersonalClock] = useState<PersonalClockRead>(null);
  const requested = useRef(0);
  const reading = useDashboardReading(dashboard);

  useEffect(() => {
    if (!enabled || !includeKinds || !personalWriter) return;
    return onReminderSaved((person) => {
      if (person === userID) setAttempt((value) => value + 1);
    });
  }, [enabled, includeKinds, personalWriter, userID]);

  useEffect(() => {
    if (!enabled) return undefined;
    const readAgain = () => setAttempt((value) => value + 1);
    const stops = [onTaskCreated(readAgain), onWorkChanged(readAgain)];
    return () => { for (const stop of stops) stop(); };
  }, [enabled]);

  // A failed read is tried again with a later check for messages. The clock
  // counts only while a reminder needs it: it has none to give while group time
  // zones are held, and that is no lost connection.
  const clockFailed = personalClock !== null && 'failed' in personalClock && (kindsRead?.kinds.personalReminders?.length ?? 0) > 0;
  const readFailed = (read !== null && 'failed' in read) || clockFailed
    || (kindsRead !== null && (kindsRead.kinds.templates === null || KIND_READS.some((key) => kindsRead.kinds[key] === null)));
  const check = useFailedReadRetry(readFailed);

  // Re-read on every dashboard refresh (pull to refresh, foreground), change
  // of role and return to the page, as Home's task read does; a re-read keeps
  // the settled list until it lands.
  useEffect(() => {
    if (!enabled || mode !== 'authenticated' || !session || !userID || !reading) return undefined;
    let active = true;
    const request = ++requested.current;
    withReadDeadline(chapter ? loadChapterWorkTasks() : loadMyWorkTasks(userID, chapterID)).then(
      (tasks) => { if (active && request === requested.current) setRead({ owner, tasks }); },
      () => { if (active && request === requested.current) setRead({ owner, failed: true }); },
    );
    if (!includeKinds) {
      setKindsRead({ owner, kinds: NO_KINDS });
      setPersonalClock(null);
      return () => { active = false; };
    }
    // Each kind settles on its own inside; should the whole read fail, every
    // kind says so rather than reading as none.
    loadMyWorkKinds(userID, language, personalWriter).then(
      (kinds) => { if (active && request === requested.current) setKindsRead({ owner, kinds }); },
      () => { if (active && request === requested.current) setKindsRead({ owner, kinds: { forms: null, templates: [], reminders: null, personalReminders: null, ballots: null, appointments: null } }); },
    );
    if (personalWriter) {
      withReadDeadline(readPersonalReminderClock(personalWriter, selectedChapterID)).then(
        (clock) => { if (active && request === requested.current) setPersonalClock({ owner, clock }); },
        () => { if (active && request === requested.current) setPersonalClock({ owner, failed: true }); },
      );
    } else {
      setPersonalClock(null);
    }
    return () => { active = false; };
  }, [enabled, mode, session, userID, chapterID, selectedChapterID, owner, reading, returns, chosenStaffRole, attempt, check, language, chapter, includeKinds, personalWriter]);

  const settled = read && read.owner === owner ? read : null;
  const tasks = useMemo(() => (settled && 'tasks' in settled ? settled.tasks : []), [settled]);
  const taskReadFailed = settled !== null && 'failed' in settled;
  const kinds = kindsRead && kindsRead.owner === owner ? kindsRead.kinds : null;
  const settledClock = personalClock && personalClock.owner === owner ? personalClock : null;
  const confirmedClock = settledClock && 'clock' in settledClock ? settledClock.clock : null;
  const minute = useMinute();
  // An open list redraws at the first midnight among its deadlines' clocks and the
  // person's, and each case's date and day are taken again then (#9446).
  const zones = [...new Set([viewerZone, ...cases.flatMap(caseDeadlineZones)])].sort();
  const now = useZoneCalendarDay(zones);
  const days = zones.map((zone) => myWorkToday(now, zone)).join(' ');
  const today = myWorkToday(now, viewerZone);
  const weekEnd = weekEndDay(today, regionalFormats?.weekStart ?? 1);
  const rows = useMemo<MyWorkRow[]>(() => {
    // Taken when the reads land and once a minute after, so a vote that closes
    // and an appointment that ends leave the open page.
    void minute;
    void days;
    const nowMs = Date.now();
    const clock = (value: string) => myWorkClockLabel(value, locale, viewerZone);
    return [
      ...tasks.map(taskRow),
      // A closed case names its type, not a step it has left (#12808, as My cases).
      ...(chapter ? [] : cases).map((item) => {
        const labels = memberCaseLabels(item, catalogLabel, { catalog: caseTypes, language });
        return caseRow(item, item.status.toLowerCase() === 'active' ? labels.step : labels.type);
      }),
      ...formsToFinish(kinds?.forms ?? []).map((form) => formRow(form, formTitle(form, kinds?.templates ?? [], t('Form')), t(formToFinishWord(form.status)))),
      ...openReminders(kinds?.reminders ?? []).map((item) => reminderRow(
        item,
        // As the Reminders screen names one: its source, or that the source has gone.
        item.available ? item.title?.trim() || t('Reminder') : t('Original unavailable'),
        item.note?.trim() ?? '',
        viewerZone,
      )),
      ...(personalWriter && !chapter && confirmedClock ? kinds?.personalReminders ?? [] : []).map((item): MyWorkRow => {
        const instant = (zone: string) => formatZoneInstant(item.remindAt, language, zone, regionalFormats);
        const home = confirmedClock && confirmedClock.homeZone !== confirmedClock.viewerZone ? instant(confirmedClock.homeZone) : null;
        const rowViewerZone = confirmedClock ? confirmedClock.viewerZone : viewerZone;
        return {
          kind: 'reminder', key: 'personal:' + item.id, personal: true, href: '/work', title: item.title,
          place: [instant(rowViewerZone), home].filter(Boolean).join(' · '),
          due: zoneDay(item.remindAt, rowViewerZone), priority: null, status: 'open', done: false,
        };
      }),
      ...openVotes(kinds?.ballots ?? [], nowMs).map((ballot) => voteRow(
        ballot,
        language === 'es' && ballot.titleEs ? ballot.titleEs : ballot.title,
        t('Closes {time}', { time: clock(ballot.closesAt) }),
        viewerZone,
      )),
      ...upcomingAppointments(kinds?.appointments ?? [], nowMs).map((item) => appointmentRow(item, appointmentSummaryLabels(item, t).typeLabel, clock(item.startsAt), viewerZone)),
    ];
  }, [tasks, cases, chapter, kinds, catalogLabel, caseTypes, language, locale, t, viewerZone, confirmedClock, regionalFormats, personalWriter, minute, days]);
  const personalClockFailed = Boolean(personalWriter && !chapter && (kinds?.personalReminders?.length ?? 0) > 0 && settledClock !== null && 'failed' in settledClock);
  const failedReads = useMemo(() => {
    const failed: MyWorkReadKey[] = taskReadFailed ? ['tasks'] : [];
    if (kinds) failed.push(...KIND_READS.filter((key) => kinds[key] === null));
    if (personalClockFailed && !failed.includes('personalReminders')) failed.push('personalReminders');
    return failed;
  }, [taskReadFailed, kinds, personalClockFailed]);
  // Held reads count as loading, so a page shown before they start never says Nothing to do.
  const tasksLoading = mode === 'authenticated' && settled === null;
  const loading = tasksLoading || (mode === 'authenticated' && kinds === null) || (Boolean(personalWriter) && !chapter && settledClock === null);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  // A saved task keeps the assignee its own read gave it (ledger 1700): the save
  // returns the whole row, assignee included, but only the Chapter read names
  // one, so a task completed under Mine never gains initials.
  const replaceTask = useCallback((next: MyWorkTask) => {
    setRead((current) => current && 'tasks' in current
      ? { ...current, tasks: current.tasks.map((task) => (task.id === next.id ? keepReadAssignee(next, task) : task)) }
      : current);
  }, []);

  return { rows, today, weekEnd, loading, tasksLoading, failedReads, personalClockFailed, retry, replaceTask };
}
