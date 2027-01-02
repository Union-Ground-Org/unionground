import { groupTimeZone } from '../../../../src/lib/zoneTime.js';
import { nativeHomeAttentionCopy, nativeCaseDeadlineCopy } from './nativeHomeCopy';
import { caseDeadlinePhrase } from '../../../../src/lib/caseNextDeadline.js';
import { safetyFilingCopy } from '../../../../src/lib/i18n/safetyFilingCopy.js';
import { type WhatMattersItem } from './whatMattersShared';
import { nativeCatalogLabel, nativeUiText, type NativeLanguage } from './nativeUiCopy';
import { caseRowStepLabel, caseStageLabel } from './caseStepLabels';
import { taskDiscussionLabel } from './taskDiscussions';
import { deviceCalendarDay, parseDatabaseTimestamp } from './evidenceTimestamp';
import { mobileScreenFormatter } from './organizationRegionalFormats';

// Where a member answers the surveys open to them on the phone.
export const MEMBER_SURVEYS_HREF = '/feature/voting';

export type WhatMattersCopy = { reason: string; line: string; detail?: string; meta: string | null; action: string | null; href: string | null };

/** The name a case goes by on screen: its number, else its title. */
export function whatMattersCaseName(value: { reference: string | null; title: string }, language: NativeLanguage = 'en'): string {
  return value.reference ?? (value.title || (nativeHomeAttentionCopy[language]['whatMatters.yourCase'] ?? ''));
}

export function whatMattersCopy(item: WhatMattersItem, language: NativeLanguage = 'en', { caseTitleFirst = false, timeZone = String(groupTimeZone(null)) }: { caseTitleFirst?: boolean; timeZone?: string } = {}): WhatMattersCopy {
  const catalogue: Record<string, string> = { ...nativeHomeAttentionCopy[language], ...nativeCaseDeadlineCopy[language] };
  const tr = (key: string, values: Record<string, unknown> = {}) => (catalogue[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
  const shortDate = (value: string | null, taskDate = false) => {
    if (!value) return '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
    return Number.isFinite(date.getTime()) ? mobileScreenFormatter(language === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: taskDate && date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }).format(date) : '';
  };
  const deadlineOn = (date: string | null, key = 'whatMatters.deadlineOn') => date ? tr(key, { date: shortDate(date, key === 'whatMatters.taskDueOn') }) : null;
  // A step deadline carries its step's stored name: same rule as stepText.
  const deadlineStep = (label: string | undefined) => (label ? caseStageLabel(label.trim(), (name) => nativeCatalogLabel(language, name)) : null);
  const stepOn = (value: { deadline: string | null; deadlineLabel?: string }) => value.deadline ? tr('whatMatters.stepDeadlineOn', { label: deadlineStep(value.deadlineLabel) || tr('caseSignals.deadline.stepFallback'), date: shortDate(value.deadline) }) : null;
  const caseName = (value: { reference: string | null; title: string }) => whatMattersCaseName(value, language);
  // #11607: the stored step is loaded content; name an app-known stage in the
  // language on screen and keep an organization's own step name as written.
  const stepText = (value: { step: string | null; stepLabel?: string }) => (value.step ? caseRowStepLabel(value, (label) => nativeCatalogLabel(language, label)) : value.step);
  switch (item.kind) {
    case 'filing_deadline': {
      if (item.deadlineKind === 'step' && item.deadline) return {
        reason: tr(item.days < 0 ? 'whatMatters.reasonStepPassed' : 'whatMatters.reasonStep'),
        line: tr('whatMatters.lineStep', { case: caseName(item.case), deadline: caseDeadlinePhrase(tr, { kind: 'step', label: deadlineStep(item.deadlineLabel), days: item.days, dueOn: item.deadline }, language) }),
        meta: [stepText(item.case), stepOn(item)].filter(Boolean).join(' · ') || null,
        action: tr('whatMatters.actionReviewCase'), href: `/issue/${item.action.caseId}`,
      };
      const when = tr(item.days < 0 ? Math.abs(item.days) === 1 ? 'whatMatters.daysOverdueOne' : 'whatMatters.daysOverdue' : item.days === 0 ? 'whatMatters.dueToday' : item.days === 1 ? 'whatMatters.dueTomorrow' : 'whatMatters.dueInDays', { count: Math.abs(item.days) });
      // BUG-UG-NATIVE-OVERDUE-FILING-DEADLINE-READS-COMING-UP-20261120:
      // a deadline already behind the member is passed, not coming up (the
      // native half of #7398, which fixed only the web card).
      return { reason: tr(item.days < 0 ? 'whatMatters.reasonFilingPassed' : 'whatMatters.reasonFiling'), line: tr('whatMatters.lineFiling', { when, case: caseName(item.case) }), meta: [stepText(item.case), deadlineOn(item.deadline)].filter(Boolean).join(' · ') || null, action: tr('whatMatters.actionReviewCase'), href: `/issue/${item.action.caseId}` };
    }
    case 'case_in_progress': {
      const deadline = item.deadlineKind === 'step' ? stepOn(item) : deadlineOn(item.deadline);
      if (!caseTitleFirst) return {
        reason: tr('whatMatters.reasonCase'),
        line: tr('whatMatters.lineCase', { case: caseName(item.case) }),
        meta: [stepText(item.case), deadline].filter(Boolean).join(' · ') || null,
        action: tr('whatMatters.actionReviewCase'), href: `/issue/${item.action.caseId}`,
      };
      const reference = item.case.reference?.trim();
      const title = item.case.title.trim() || reference || (language === 'es' ? 'Tu asunto' : 'Your issue');
      return {
        reason: tr('whatMatters.reasonCase'),
        line: title,
        detail: nativeUiText(language)('No issue deadline in the next three days.'),
        meta: [stepText(item.case), deadline, reference !== title ? reference : null].filter(Boolean).join(' · ') || null,
        action: tr('whatMatters.actionReviewCase'), href: `/issue/${item.action.caseId}`,
      };
    }
    case 'assigned_task': {
      const when = tr(item.days < 0 ? Math.abs(item.days) === 1 ? 'whatMatters.daysOverdueOne' : 'whatMatters.daysOverdue' : item.days === 0 ? 'whatMatters.dueToday' : item.days === 1 ? 'whatMatters.dueTomorrow' : 'whatMatters.dueInDays', { count: Math.abs(item.days) });
      const reference = item.task.taskNumber ? taskDiscussionLabel(item.task.taskNumber, nativeUiText(language)) : null;
      return {
        reason: tr(item.days < 0 ? 'whatMatters.reasonTaskOverdue' : 'whatMatters.reasonTask'),
        line: tr('whatMatters.lineTask', { task: item.task.title, when }),
        meta: [reference, deadlineOn(item.deadline, 'whatMatters.taskDueOn')].filter(Boolean).join(' · ') || null,
        action: tr('whatMatters.actionTask'),
        // "Open the task" opens the task's own screen (#13580); its
        // conversation stays one tap away, under More.
        href: `/task/${item.action.taskId}`,
      };
    }
    case 'open_vote': {
      const locale = language === 'es' ? 'es-US' : 'en-US';
      const close = parseDatabaseTimestamp(item.ballot.closesAt);
      const date = close
        ? mobileScreenFormatter(locale, { timeZone, month: 'short', day: 'numeric' }).format(close)
        : deviceCalendarDay(item.ballot.closesAt, locale, { dateOnly: true });
      return { reason: tr('whatMatters.reasonVote'), line: item.ballot.title, meta: date ? tr('whatMatters.closesOn', { date }) : null, action: tr('whatMatters.actionVote'), href: '/feature/voting' };
    }
    case 'rsvp':
      return { reason: tr('whatMatters.reasonRsvp'), line: item.event.title, meta: shortDate(item.event.startsAt), action: tr('whatMatters.actionRsvp'), href: '/feature/events' };
    case 'open_survey':
      return {
        reason: tr('whatMatters.reasonSurvey'),
        line: item.survey.title,
        meta: deadlineOn(item.survey.closesAt, 'whatMatters.closesOn'),
        action: tr('whatMatters.actionSurvey'),
        // The survey questions render under Voting (LiveSurveyHistory); a
        // signed-in /feature/voice is Be heard, which has no survey list
        // (BUG-UG-OPEN-SURVEY-UNREACHABLE-FROM-HOME-AND-PHONE-20261111).
        href: MEMBER_SURVEYS_HREF,
      };
    case 'unread_notice':
      return { reason: tr(item.unread === 1 ? 'whatMatters.reasonNoticeOne' : 'whatMatters.reasonNotice', { count: item.unread }), line: item.notice.title, meta: null, action: tr('whatMatters.actionNotice'), href: '/messages' };
    default:
      return { reason: language === 'es' ? tr('whatMatters.reasonCaughtUp') : 'You’re caught up', line: tr('whatMatters.lineCaughtUp'), meta: null, action: null, href: null };
  }
}
