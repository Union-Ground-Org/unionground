import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { DateField, calendarDayDate, isoCalendarDay } from '../../components/DateField';
import { LengthCounter } from '../../components/LengthCounter';
import { SavedWorkCheckFailed } from '../../components/SavedWorkCheckFailed';
import { TextInput } from '../../components/Text';
import { Body, Button, ButtonRow, Heading, Notice } from '../../components/ui';
import { issueSurface, newIssueItem, useSheetSave } from '../../lib/plusSheetDrafts';
import { useRetainedDraft } from '../../lib/retainedDraft';
import {
  defineRetainedSurface, readRetainedDraft, retireRetainedDraft, settleRetainedDraft, subscribeResumeDrafts, useRetainedDraftKey, writeRetainedDraft,
} from '../../lib/resumeDraftHolder';
import { needsStepUp, STEP_UP_SHEET_TITLE } from '../../lib/sessionRestriction';
import { useAlertAnnouncement } from '../../lib/useAlertAnnouncement';
import { useBusinessWriter, useLoginID } from '../../lib/useBusinessWriter';
import { useNativeUi } from '../../lib/useNativeUi';
import { workplaceIssueWords } from '../../lib/workplaceIssuesCopy';
import { MEMBER_SEARCH_LIMIT, MEMBER_SEARCH_MAX, searchCaseMemberCandidates, type CaseCandidate } from '../../services/staffCaseIntake';
import {
  OTHER_WORKSITE, WORKPLACE_ISSUE_LIMITS, WorkplaceIssueError, getWorkplaceIssue, issueLost, listWorkplaceIssues, saveWorkplaceIssue,
  type IssueMember, type IssueRefusal, type WorkplaceIssue, type Worksite,
} from '../../services/workplaceIssues';
import { useApp } from '../../state/AppProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../theme/tokens';
import { useStaffCaseAccess } from '../useStaffCaseAccess';
import { TooLong, tooLongLine } from './TooLong';

// #14666 S3: log or edit a workplace issue in the
// shared sheet. Required fields say why beside the field; the date comes from
// the calendar; the worksite is one of the chapter's or Somewhere else typed;
// members are found among those the Steward covers. The typed
// draft waits through a session check for the same person and chapter
// (retainedDraft). A refused save keeps the text and says why; an unknown
// outcome locks Save until Check again settles it. A new issue's retry sends
// the same key, which the server answers with the issue it already made.

// A lock ends the new issue draft, including its retry key. Neither fresh
// words nor a matching title prove it is the same issue. Only a warning
// survives, shared by the + and list editors within this login and chapter.
const newIssueAttempt = defineRetainedSurface<true>('new-issue-attempt', { retireOnChapterSwitch: true });

function useNewIssueAttempt(chapterID: string, editing = false) {
  const app = useApp();
  const login = useLoginID();
  const key = useRetainedDraftKey(app, newIssueAttempt, JSON.stringify([login, chapterID]), 'chapter');
  const markKey = editing || !login ? null : key;
  const mark = useSyncExternalStore(subscribeResumeDrafts, () => readRetainedDraft(markKey), () => null);
  const covered = app.privacyCovered || app.locked || app.sessionRestricted || app.sessionRestrictionPending || app.signOutBusy;
  return { markKey, mark, covered };
}

// A draft that still has its request key belongs to Check again. Only a
// settled attempt whose draft was erased can be reviewed on the list.
export function useNewIssueReview(chapterID: string) {
  const { mark, covered } = useNewIssueAttempt(chapterID);
  const draftKey = useRetainedDraftKey(useApp(), issueSurface, newIssueItem(chapterID), 'chapter');
  const held = useSyncExternalStore(subscribeResumeDrafts, () => !!readRetainedDraft(draftKey), () => false);
  return { covered, review: !covered && mark && !mark.pending && !held ? mark : null };
}

export type IssueDraft = {
  title: string; description: string; worksite: string | null; worksiteOther: string; raisedOn: string;
  members: IssueMember[];
  // Keep the read that began this draft through a session check (#15225).
  revision: number | null;
  membersShown: string[];
  hidden: number;
};

function draftOf(issue: WorkplaceIssue | null): IssueDraft {
  if (!issue) return { title: '', description: '', worksite: null, worksiteOther: '', raisedOn: '', members: [], revision: null, membersShown: [], hidden: 0 };
  return {
    title: issue.title, description: issue.description,
    worksite: issue.worksiteUnitId ?? (issue.worksiteOther ? OTHER_WORKSITE : null),
    worksiteOther: issue.worksiteOther ?? '', raisedOn: issue.raisedOn, members: issue.members,
    revision: issue.revision, membersShown: issue.members.map((member) => member.userId),
    hidden: Math.max(0, issue.membersCount - issue.members.length),
  };
}

const sameMembers = (members: IssueMember[], ids: string[]) =>
  members.length === ids.length && members.every((member) => ids.includes(member.userId));

function refreshedDraft(draft: IssueDraft, issue: WorkplaceIssue) {
  const fresh = draftOf(issue);
  const selected = new Set(draft.members.map((member) => member.userId));
  const removed = draft.membersShown.filter((id) => !selected.has(id));
  const added = draft.members.filter(({ userId }) => !draft.membersShown.includes(userId) && !fresh.membersShown.includes(userId));
  const members = [...fresh.members.filter(({ userId }) => !removed.includes(userId)), ...added];
  const value = { ...draft, revision: fresh.revision, membersShown: fresh.membersShown, hidden: fresh.hidden, members };
  return { failed: 'refused.changed', afterRead: { value, basis: String(issue.revision) } };
}

const sameDraft = (draft: IssueDraft, issue: WorkplaceIssue, keepDescription: boolean) => {
  const saved = draftOf(issue);
  const selected = draft.members.map((member) => member.userId);
  return draft.title.trim() === saved.title && (keepDescription || draft.description.trim() === saved.description)
    && draft.worksite === saved.worksite && (draft.worksite !== OTHER_WORKSITE || draft.worksiteOther.trim() === saved.worksiteOther)
    && draft.raisedOn === saved.raisedOn
    && (sameMembers(draft.members, draft.membersShown)
      || (selected.every((id) => saved.membersShown.includes(id))
        && draft.membersShown.every((id) => selected.includes(id) || !saved.membersShown.includes(id))));
};

type Problems = Partial<Record<'title' | 'description' | 'worksite' | 'raisedOn', string>>;

function accessDenied(error: unknown) {
  return error instanceof WorkplaceIssueError && !needsStepUp(error)
    && ['auth', 'mfa', 'other_chapter', 'switch_off', 'absent'].includes(error.reason ?? '');
}

// A refusal that ends the issue goes to its page, once the draft has settled.
function tellPage(error: unknown, onRefused: WorkplaceIssueFormProps['onRefused']) {
  const lost = issueLost(error);
  if (lost) onRefused?.(lost);
}

type WorkplaceIssueFormProps = {
  chapterID: string;
  /** The issue being edited, as last read; null logs a new one. */
  issue?: WorkplaceIssue | null;
  /** The chapter's worksites when the caller has read them; otherwise the form reads them. */
  worksites?: Worksite[] | null;
  onSaved: (issue: WorkplaceIssue) => void;
  onRefresh?: (issue: WorkplaceIssue) => void;
  onCancel?: () => void;
  onReviewIssues?: () => void;
  onAccessLost?: () => void;
  /** The server refused the issue being edited, to the save or to a read made here: its page starts over (#16739). */
  onRefused?: (reason: IssueRefusal) => void;
};

export function WorkplaceIssueForm(props: WorkplaceIssueFormProps) {
  const login = useLoginID();
  const { language } = useNativeUi();
  // A new issue can also start outside the + sheet. Check before mounting
  // the staff access hook or starting the editor's worksite read.
  if (!props.issue && !login) return <Body accessibilityRole="alert">{workplaceIssueWords(language, 'refused.auth')}</Body>;
  return <WorkplaceIssueEditor {...props} />;
}

function WorkplaceIssueEditor({ chapterID, issue = null, worksites: givenWorksites = null, onSaved, onRefresh, onCancel, onReviewIssues, onAccessLost, onRefused }: WorkplaceIssueFormProps) {
  const { language, t } = useNativeUi();
  const w = (key: string, values?: Record<string, string | number>) => workplaceIssueWords(language, key, values);
  const theme = useTheme();
  const writer = useBusinessWriter();
  const { markKey, mark, covered } = useNewIssueAttempt(chapterID, !!issue);
  const { access } = useStaffCaseAccess('steward');
  const [worksites, setWorksites] = useState<Worksite[] | null>(givenWorksites);
  const [sitesFailed, setSitesFailed] = useState<string | null>(null);
  const [sitesTicket, setSitesTicket] = useState(0);
  const empty = useRef(draftOf(issue)).current;
  const draft = useRetainedDraft({
    surface: issueSurface, item: issue ? issue.id : newIssueItem(chapterID), empty, fresh: worksites !== null,
    basis: issue ? String(issue.revision) : null,
  });
  const value = draft.value;
  // A resumed editor may already have the newer read. An uncertain write
  // still needs Check again against the exact fields it sent.
  useEffect(() => {
    if (!draft.stale || draft.pending || !issue || value.revision === null || issue.revision <= value.revision) return;
    const attempt = draft.begin();
    if (attempt) attempt.settle(refreshedDraft(attempt.value, issue));
  }, [draft, issue, value.revision]);
  const [touched, setTouched] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ capped: boolean; rows: CaseCandidate[] } | null>(null);
  const [finding, setFinding] = useState(false);
  const [findFailed, setFindFailed] = useState(false);
  const live = useRef(true);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  // The worksites come with the list read; from the + choice the form reads them itself.
  useEffect(() => {
    if (givenWorksites) { setWorksites(givenWorksites); return undefined; }
    let active = true;
    setSitesFailed(null);
    listWorkplaceIssues(writer, chapterID, { status: null, worksite: null }, null, 1)
      .then((page) => { if (active) setWorksites(page.worksites); })
      .catch((error: unknown) => {
        if (!active) return;
        const reason = error instanceof WorkplaceIssueError ? error.reason : null;
        if (onAccessLost && needsStepUp(error)) { setSitesFailed('stepUp'); return; }
        if (accessDenied(error)) {
          retireRetainedDraft(markKey);
          onAccessLost?.();
        }
        tellPage(error, onRefused);
        setSitesFailed(reason && reason !== 'fields' && reason !== 'practice' ? `refused.${reason === 'absent' ? 'switch_off' : reason}` : 'loadFailed');
      });
    return () => { active = false; };
  }, [chapterID, givenWorksites, sitesTicket, writer, onAccessLost, onRefused, markKey]);

  const saveGuard = useSheetSave('issue', issue ? null : newIssueItem(chapterID));
  const busy = draft.pending === 'sending' || saveGuard.saving;
  const uncertain = draft.pending === 'uncertain';
  const warning = !covered && draft.shown && mark && !mark.pending && !busy && !uncertain ? w('reviewBeforeNew') : null;
  useAlertAnnouncement(warning);
  const editable = !busy && !uncertain;
  const today = isoCalendarDay(new Date());
  const problems: Problems = {};
  if (!value.title.trim()) problems.title = w('titleRequired');
  // Details tracked from a member's report this reader cannot read stay as
  // they are; the form leaves them out (#15117).
  const keepDescription = issue?.descriptionWithReport === true;
  if (!keepDescription && !value.description.trim()) problems.description = w('descriptionRequired');
  if (!value.worksite || (value.worksite === OTHER_WORKSITE && !value.worksiteOther.trim())) problems.worksite = w('worksiteRequired');
  if (!value.raisedOn) problems.raisedOn = w('raisedOnRequired');
  else if (!calendarDayDate(value.raisedOn)) problems.raisedOn = w('raisedOnTyped');
  else if (value.raisedOn > today) problems.raisedOn = w('raisedOnFuture');
  const blocked = Object.keys(problems).length > 0;
  // Only of what would be sent: a report's own details and a place that is not chosen stay out.
  const tooLong = {
    title: tooLongLine(language, value.title, WORKPLACE_ISSUE_LIMITS.title),
    description: keepDescription ? null : tooLongLine(language, value.description, WORKPLACE_ISSUE_LIMITS.description),
    worksiteOther: value.worksite === OTHER_WORKSITE ? tooLongLine(language, value.worksiteOther, WORKPLACE_ISSUE_LIMITS.worksiteOther) : null,
  };
  const held = tooLong.title ?? tooLong.description ?? tooLong.worksiteOther;
  const { hidden } = value;
  // Use the last saved total, including hidden members, even after a draft refresh.
  const memberLimit = Math.max(WORKPLACE_ISSUE_LIMITS.members, value.membersShown.length + hidden);
  const failed = draft.failed === 'stepUp' ? t(STEP_UP_SHEET_TITLE) : draft.failed ? w(draft.failed, { max: memberLimit }) : null;

  if (sitesFailed && worksites === null) {
    return (
      <View style={styles.form}>
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{sitesFailed === 'stepUp' ? t(STEP_UP_SHEET_TITLE) : w(sitesFailed)}</Body>
        <Button label={w('tryAgain')} variant="secondary" onPress={() => setSitesTicket((ticket) => ticket + 1)} />
      </View>
    );
  }
  if (!draft.shown) return draft.checkFailed ? <SavedWorkCheckFailed /> : <Body muted>{w('loading')}</Body>;
  if (mark && covered) return null;
  if (warning && mark) {
    return (
      <View style={styles.form}>
        <Notice accessibilityRole="alert" announce={false}>{warning}</Notice>
        {onReviewIssues ? <Button label={w('reviewIssues')} onPress={onReviewIssues} /> : null}
        {onCancel ? <Button label={w('cancel')} variant="quiet" onPress={onCancel} /> : null}
      </View>
    );
  }

  const set = (patch: Partial<IssueDraft>) => { setOutcome(null); draft.set(patch); };
  const fieldError = (name: keyof Problems) => (touched ? problems[name] : undefined);

  async function save() {
    if (busy || uncertain) return;
    setTouched(true);
    if (blocked || held) return;
    setOutcome(null);
    await beginSend();
  }

  async function beginSend() {
    if (readRetainedDraft(markKey) !== mark || mark?.pending || (mark && !uncertain)) return;
    const finish = saveGuard.begin();
    if (!finish) return;
    try {
      const attempt = draft.begin();
      if (attempt) await send(attempt);
    } finally { finish(); }
  }

  async function send(attempt: NonNullable<ReturnType<typeof draft.begin>>) {
    const fields = attempt.value;
    const ticket = writeRetainedDraft<true>(markKey, true, true);
    try {
      const saved = await saveWorkplaceIssue(writer, {
        issueId: issue?.id ?? null, chapterId: chapterID, revision: fields.revision, key: attempt.key,
        fields: {
          title: fields.title, description: fields.description, raisedOn: fields.raisedOn,
          worksiteUnitId: fields.worksite && fields.worksite !== OTHER_WORKSITE ? fields.worksite : null,
          worksiteOther: fields.worksite === OTHER_WORKSITE ? fields.worksiteOther : '',
        },
        keepDescription,
        membersShown: fields.membersShown,
        members: issue && sameMembers(fields.members, fields.membersShown)
          ? null : fields.members.map((member) => member.userId),
      });
      if (ticket) settleRetainedDraft(ticket, null);
      if (!attempt.settle('done')) return;
      // The list's new-issue editor can be dismissed while its write runs.
      // A later presentation owns navigation, even when it shares the draft.
      if (!issue && !live.current) {
        saveGuard.saved(w('saved'));
        return;
      }
      if (live.current) { setTouched(false); setOutcome(w('saved')); }
      onSaved(saved);
    } catch (error) {
      const reason = error instanceof WorkplaceIssueError ? error.reason : null;
      if (ticket) {
        const unknown = !accessDenied(error) && (uncertain || (!reason && !needsStepUp(error)));
        settleRetainedDraft(ticket, unknown ? true : null);
      }
      if (!issue && needsStepUp(error)) { attempt.settle({ failed: 'stepUp' }); return; }
      if (!issue && accessDenied(error)) {
        if (attempt.settle('done')) {
          const notice = w(`refused.${reason === 'absent' ? 'switch_off' : reason}`);
          if (!saveGuard.denied(notice) && live.current) setOutcome(notice);
        }
        return;
      }
      if (reason === 'practice') { attempt.settle({ failed: 'practice' }); return; }
      if (reason === 'changed' && issue) {
        let unread: unknown = null;
        const fresh = await getWorkplaceIssue(writer, issue.id).catch((failure: unknown) => { unread = failure; return null; });
        if (!fresh) { attempt.settle({ failed: 'detailFailed' }); tellPage(unread, onRefused); }
        // An earlier Save whose answer was lost: the issue holds exactly this (#16272).
        else if (sameDraft(fields, fresh, keepDescription)) {
          attempt.settle('done');
          if (live.current) onSaved(fresh);
        } else if (attempt.settle(refreshedDraft(fields, fresh)) && live.current) onRefresh?.(fresh);
        return;
      }
      attempt.settle(reason && reason !== 'absent' ? { failed: `refused.${reason}` } : reason === 'absent' ? { failed: 'refused.switch_off' } : 'uncertain');
      tellPage(error, onRefused);
    }
  }

  // An unknown outcome: a new issue is asked for again with the same key (the
  // server answers the issue it made, never a second one); an edit reads the
  // issue and settles on what it finds.
  async function checkAgain() {
    if (!uncertain || checking) return;
    setChecking(true);
    try {
      if (!issue) {
        await beginSend();
        return;
      }
      const attempt = draft.begin();
      if (!attempt) return;
      let unread: unknown = null;
      // An unreadable issue settles nothing; Save stays locked.
      const fresh = await getWorkplaceIssue(writer, issue.id).catch((failure: unknown) => { unread = failure; return null; });
      if (!fresh) { attempt.settle('uncertain'); if (live.current) setOutcome(w('checkFailed')); tellPage(unread, onRefused); return; }
      if (fresh.revision === attempt.value.revision) {
        attempt.settle({ failed: 'saveFailed', afterRead: { value: attempt.value, basis: String(fresh.revision) } });
      } else if (sameDraft(attempt.value, fresh, keepDescription)) {
        if (attempt.settle('done') && live.current) onSaved(fresh);
      } else if (attempt.settle(refreshedDraft(attempt.value, fresh)) && live.current) {
        onRefresh?.(fresh);
      }
    } finally {
      if (live.current) setChecking(false);
    }
  }

  async function find() {
    const needle = query.trim();
    if (!access || needle.length < 2 || needle.length > MEMBER_SEARCH_MAX || finding) return;
    const scope = access.capture();
    if (!scope.current()) return;
    setFinding(true);
    setFindFailed(false);
    setFound(null);
    try {
      const result = await searchCaseMemberCandidates(scope, needle);
      if (live.current && scope.current()) setFound(result);
    } catch { // swallow-ok: a failed search says so beside the field and offers Find again
      if (live.current) setFindFailed(true);
    } finally {
      if (live.current) setFinding(false);
    }
  }

  const input = [styles.input, { borderColor: theme.border, color: theme.foreground, backgroundColor: theme.input }];
  const field = (name: 'title' | 'description' | 'worksiteOther', label: string, hint: string, max: number, multiline = false) => (
    <View style={styles.field}>
      <Body>{label}</Body>
      <Body muted>{hint}</Body>
      <TextInput accessibilityLabel={label} accessibilityHint={hint} value={value[name]} editable={editable} multiline={multiline}
        keyboardAppearance={theme.appearance} selectionColor={theme.primary}
        onChangeText={(next) => set({ [name]: next })} style={[...input, multiline && styles.multiline]} />
      {tooLong[name] ? <TooLong text={tooLong[name]} /> : multiline ? <LengthCounter value={value[name].trim()} max={max} codePoints /> : null}
    </View>
  );
  const error = (text: string | undefined) => (text ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{text}</Body> : null);
  const sites = worksites ?? [];
  const chosen = new Set(value.members.map((member) => member.userId));
  const atLimit = value.members.length + hidden >= memberLimit;

  return (
    <View style={styles.form}>
      <Heading level={2}>{issue ? w('editIssue') : w('newIssue')}</Heading>
      {field('title', w('fieldTitle'), w('titleHint', { max: WORKPLACE_ISSUE_LIMITS.title }), WORKPLACE_ISSUE_LIMITS.title)}
      {error(fieldError('title'))}
      {keepDescription ? (
        <View style={styles.field}>
          <Body>{w('fieldDescription')}</Body>
          <Body muted>{w('refused.description_with_report')}</Body>
        </View>
      ) : field('description', w('fieldDescription'), w('descriptionHint', { max: WORKPLACE_ISSUE_LIMITS.description }), WORKPLACE_ISSUE_LIMITS.description, true)}
      {error(fieldError('description'))}
      <View style={styles.field}>
        <Body>{w('fieldWorksite')}</Body>
        <Body muted>{w('worksiteHint')}</Body>
        <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={w('fieldWorksite')}>
          {[...sites.map((site) => ({ id: site.id, name: site.name })), { id: OTHER_WORKSITE, name: w('worksiteOther') }].map((site) => (
            <Button key={site.id} fitWords keepPill accessibilityRole="radio" label={site.name} variant="secondary"
              selected={value.worksite === site.id} disabled={!editable} disabledReason={w('busy')}
              onPress={() => set({ worksite: site.id })} />
          ))}
        </ButtonRow>
      </View>
      {value.worksite === OTHER_WORKSITE
        ? field('worksiteOther', w('fieldWorksiteOther'), w('worksiteOtherHint', { max: WORKPLACE_ISSUE_LIMITS.worksiteOther }), WORKPLACE_ISSUE_LIMITS.worksiteOther)
        : null}
      {error(fieldError('worksite'))}
      <Body muted>{w('raisedOnHint')}</Body>
      <DateField label={w('fieldRaisedOn')} title={w('fieldRaisedOn')} value={value.raisedOn} maximumDate={today} editable={editable}
        clearable={false} error={fieldError('raisedOn') ?? null} onChange={(next) => set({ raisedOn: next })}
        fallback={<View style={styles.field}>
          <Body>{w('fieldRaisedOn')}</Body>
          <Body muted>{w('raisedOnTyped')}</Body>
          <TextInput accessibilityLabel={w('fieldRaisedOn')} value={value.raisedOn} editable={editable} keyboardAppearance={theme.appearance}
            selectionColor={theme.primary} onChangeText={(next) => set({ raisedOn: next.trim() })} style={input} />
          {error(fieldError('raisedOn'))}
        </View>} />
      <View style={styles.field}>
        <Body>{w('fieldMembers')}</Body>
        <Body muted>{w(memberLimit > WORKPLACE_ISSUE_LIMITS.members ? 'membersReturning' : 'membersHint', { max: memberLimit })}</Body>
        {hidden > 0 ? <Body muted>{w('membersKept', { count: hidden })}</Body> : null}
        {value.members.map((member) => (
          <Button key={member.userId} fitWords variant="secondary" label={w('membersRemove', { name: member.name })}
            disabled={!editable} disabledReason={w('busy')}
            onPress={() => set({ members: value.members.filter((each) => each.userId !== member.userId) })} />
        ))}
        {access ? <>
          <TextInput accessibilityLabel={w('membersFind')} accessibilityHint={w('membersFindHint')} value={query} editable={editable && !atLimit}
            keyboardAppearance={theme.appearance} selectionColor={theme.primary} placeholder={w('membersFind')} placeholderTextColor={theme.mutedForeground}
            onChangeText={(next) => { setQuery(next); setFound(null); setFindFailed(false); }} style={input} />
          <Button fitWords variant="secondary" label={w('membersSearch')} busy={finding}
            disabled={!editable || atLimit || query.trim().length < 2}
            disabledReason={atLimit ? w('membersLimit', { max: memberLimit }) : !editable ? w('busy') : w('membersFindHint')}
            onPress={() => { void find(); }} />
          {finding ? <Body muted>{w('membersSearching')}</Body> : null}
          {findFailed ? error(w('membersFailed')) : null}
          {found?.capped ? <Body muted>{w('membersNarrow', { max: MEMBER_SEARCH_LIMIT })}</Body> : null}
          {found && !found.capped && found.rows.length === 0 ? <Body muted>{w('membersNone')}</Body> : null}
          {found && !found.capped ? found.rows.filter((candidate) => !chosen.has(candidate.id)).map((candidate) => (
            <Button key={candidate.id} fitWords variant="secondary" label={w('membersAdd', { name: candidate.label })}
              disabled={candidate.ambiguous || atLimit || !editable}
              disabledReason={candidate.ambiguous ? w('membersAmbiguous') : atLimit ? w('membersLimit', { max: memberLimit }) : w('busy')}
              onPress={() => set({ members: [...value.members, { userId: candidate.id, name: candidate.label }] })} />
          )) : null}
        </> : null}
      </View>
      {failed ? error(draft.failed === 'practice' ? w('practice') : failed) : null}
      {uncertain ? error(w('unconfirmed')) : null}
      {outcome ? <Notice tone={outcome === w('saved') ? 'good' : 'bad'}>{outcome}</Notice> : null}
      {uncertain ? (
        <Button label={w('checkAgain')} variant="secondary" busy={checking} disabled={checking} disabledReason={w('busy')} onPress={() => { void checkAgain(); }} />
      ) : (
        <Button label={busy ? w('saving') : failed ? w('retrySave') : w('save')} busy={busy}
          disabled={busy || held !== null || (touched && blocked)} disabledReason={busy ? w('busy') : held ?? Object.values(problems)[0]}
          onPress={() => { void save(); }} />
      )}
      <ButtonRow>
        {onCancel ? <Button label={w('cancel')} variant="quiet" disabled={busy} disabledReason={w('busy')} onPress={onCancel} /> : null}
        {draft.value !== empty && !busy ? (
          <Button label={w('discard')} variant="quiet" onPress={() => {
            if (mark) settleRetainedDraft(mark, null);
            draft.discard(); setTouched(false); setOutcome(null);
          }} />
        ) : null}
      </ButtonRow>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  field: { gap: spacing.xs },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, minHeight: minimumTouchTarget },
  multiline: { minHeight: minimumTouchTarget * 2, textAlignVertical: 'top' },
});
