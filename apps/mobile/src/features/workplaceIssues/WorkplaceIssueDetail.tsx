import * as Crypto from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { BottomSheet } from '../../components/BottomSheet';
import { InSight } from '../../components/InSight';
import { LengthCounter } from '../../components/LengthCounter';
import { TextInput } from '../../components/Text';
import { Body, Button, ButtonRow, Card, Group, GroupRow, Heading, Notice, StateMessage, StatusPill } from '../../components/ui';
import { parseDatabaseTimestamp } from '../../lib/evidenceTimestamp';
import { useFormWords, useSavedAfterAll, type EndSend, type FormWords } from '../../lib/formWords';
import { wrapMeta } from '../../lib/lineBreaks';
import { defineRetainedSurface, retainedWordsWait } from '../../lib/resumeDraftHolder';
import { useBusinessWriter } from '../../lib/useBusinessWriter';
import { useNativeUi } from '../../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../../lib/useSessionViewerTimeZone';
import { workplaceIssueWords } from '../../lib/workplaceIssuesCopy';
import {
  WORKPLACE_ISSUE_LIMITS, WORKPLACE_ISSUE_STATUSES, WorkplaceIssueError, addWorkplaceIssueUpdate, convertWorkplaceIssueToTask,
  getWorkplaceIssue, issueLost, setWorkplaceIssueStatus, type IssueEvent, type IssueRefusal, type WorkplaceIssue, type WorkplaceIssueStatus,
} from '../../services/workplaceIssues';
import { useTheme } from '../../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../theme/tokens';
import { StaffCaseIntake } from '../StaffCaseIntake';
import { TooLong, tooLongLine } from './TooLong';
import { WorkplaceIssueForm } from './WorkplaceIssueForm';
import { ISSUE_STATUS_TONES, issueDay, issueWorksiteLabel } from './WorkplaceIssuesSection';
import { formatZoneInstant } from '../../../../../src/lib/zoneTime.js';

// #14666 S3: one workplace issue on the
// phone, laid out in field rows like the task screen. Any Steward or staff
// member who covers the chapter changes it, with history. Status changes
// and Close (which asks for the closing note) are in the shared sheet; the
// history reads in order with who did each step. Turn into a grievance opens
// the case intake prefilled; Turn into a task makes a task with the title and
// a link only. A refused open names its reason.

type Sheet = 'edit' | 'status' | 'case' | 'task' | null;
type Read = { phase: 'loading' | 'ready' | 'error'; issue: WorkplaceIssue | null; reason: IssueRefusal | null };

// The update, the closing note and a changed task title outlive the page
// (../../lib/formWords.ts), each on its own. A retry carries the first
// attempt's key: the server adds nothing twice.
// `seen`: how often the history already held these words when they were sent.
// `failed`: the sentence of a try that had no answer, or was refused after the page went.
type Typed = { text: string | null; key: string | null; failed: string | null; seen: number };
const BLANK: Typed = { text: null, key: null, failed: null, seen: 0 };
const UNANSWERED = 'refused.failed';
const CHANGED = 'refused.changed';
const typedText = (form: Typed) => form.text?.trim() ?? '';
// The last status step that actually moved the status is this person's own, by the server's word (#16272, #16393).
const ownStatus = (issue: WorkplaceIssue) =>
  issue.history.filter((event) => event.toStatus !== null && event.fromStatus !== event.toStatus).at(-1)?.byYou === true;
const written = (form: Typed) => typedText(form) !== '' || form.failed !== null;
const surface = defineRetainedSurface<FormWords<Typed>>('workplace-issue-words');
/** Whether an update, a closing note or a task title for this issue is typed and not saved. */
export const issueWordsWait = (issueID: string): boolean => retainedWordsWait(surface, (item, kept) => item.startsWith(`${issueID}:`) && typedText(kept.form) !== '');

const refusalKey = (reason: IssueRefusal | null) => (reason === 'absent' ? 'refused.switch_off' : reason ? `refused.${reason}` : 'refused.failed');

// `frame` draws the page around the issue with its title: both come from the one
// read below, so they appear and go together (#16739). `accessEnded`: a role or a
// place this issue was read with is gone. `onRefused`: the server refused the
// issue, to a read or to a save, so the page around starts this one over with
// `refused`, the reason. An answer to a save pressed before then belongs to a
// page that is gone, and such a page reads nothing more.
export function WorkplaceIssueDetail({ issueID, accessEnded = false, refused = null, onRefused, frame = (_title, page) => page }: {
  issueID: string; accessEnded?: boolean; refused?: IssueRefusal | null; onRefused?: (reason: IssueRefusal) => void; frame?: (title: string | null, page: ReactNode) => ReactNode;
}) {
  const { language, locale } = useNativeUi();
  const w = useCallback((key: string, values?: Record<string, string | number>) => workplaceIssueWords(language, key, values), [language]);
  const theme = useTheme();
  const router = useRouter();
  const writer = useBusinessWriter();
  const { viewerZone } = useSessionViewerTimeZone();
  const [read, setRead] = useState<Read>(refused ? { phase: 'error', issue: null, reason: refused } : { phase: 'loading', issue: null, reason: null });
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // What was saved, told beside the buttons it came from and not at the top of a long page.
  const [notice, setNotice] = useState<{ where: 'update' | 'actions'; text: string } | null>(null);
  const [failure, setFailure] = useState<{ where: string; text: string } | null>(null);
  const [nextStatus, setNextStatus] = useState<WorkplaceIssueStatus | null>(null);
  const onRefusedRef = useRef(onRefused);
  onRefusedRef.current = onRefused;
  const generation = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  // The one place where a refusal takes the issue away, title and page in one drawing.
  const refuse = useCallback((reason: IssueRefusal) => {
    if (!live.current) return;
    generation.current += 1;
    setRead({ phase: 'error', issue: null, reason });
    onRefusedRef.current?.(reason);
  }, []);

  const load = useCallback(async (): Promise<WorkplaceIssue | null> => {
    if (!live.current) return null;
    const ticket = ++generation.current;
    setRead((current) => ({ ...current, phase: 'loading' }));
    try {
      const issue = await getWorkplaceIssue(writer, issueID);
      if (ticket !== generation.current || !live.current) return null;
      setRead({ phase: 'ready', issue, reason: null });
      return issue;
    } catch (error) {
      if (ticket !== generation.current || !live.current) return null;
      const reason = error instanceof WorkplaceIssueError ? error.reason : null;
      // A refused open takes the issue away and says why; a failed read keeps it with Try again.
      if (reason) refuse(reason);
      else setRead((current) => ({ phase: 'error', issue: current.issue, reason }));
      return null;
    }
  }, [issueID, writer, refuse]);

  // Started over by a refusal, it reads again when asked to or when the app comes
  // back, not by itself: it would be refused and start over without end.
  const told = useRef(refused !== null);
  useEffect(() => { if (told.current) told.current = false; else void load(); }, [load]);

  // An old send that ends on the page of a refusal starts no read either.
  const reload = () => { if (!read.reason) void load(); };
  const update = useFormWords(surface, `${issueID}:update`, 'organization', BLANK, written, reload);
  const closing = useFormWords(surface, `${issueID}:close`, 'organization', BLANK, written, reload);
  const task = useFormWords(surface, `${issueID}:task`, 'organization', BLANK, written, reload);
  const issue = read.issue;
  const inHistory = (fresh: WorkplaceIssue, note: string) => fresh.history.filter((event) => event.kind === 'update' && event.byYou && event.note === note).length;
  useSavedAfterAll(update.begin, issue !== null && !update.sending && update.form.failed === UNANSWERED && inHistory(issue, typedText(update.form)) > update.form.seen);
  const closingNoteSaved = issue?.status === 'closed' && !closing.sending && issue.closingNote === typedText(closing.form)
    && (closing.form.failed === UNANSWERED || (closing.form.failed === CHANGED && ownStatus(issue)));
  useSavedAfterAll(closing.begin, closingNoteSaved);
  useSavedAfterAll(task.begin, Boolean(issue?.taskId) && !task.sending && task.form.failed === UNANSWERED);
  const closingText = closing.form.text ?? '';
  const closingSending = closing.sending;
  const closingBegin = closing.begin;
  const updateText = update.form.text ?? '';
  const updateSending = update.sending;
  const updateEdit = update.edit;
  // Closed while a closing note was still unsaved here: the close form is no
  // longer shown. Another note moves into Add an update so nothing typed is
  // lost (#16393).
  useEffect(() => {
    if (!issue || issue.status !== 'closed' || busy !== null || closingSending || updateSending || closingNoteSaved) return;
    const note = closingText.trim();
    if (!note) {
      if (nextStatus === 'closed') setNextStatus(null);
      return;
    }
    const clear = closingBegin();
    if (!clear) return;
    const moved = note !== issue.closingNote;
    if (moved) updateEdit({ text: [updateText, closingText].filter((text) => text.trim()).join('\n'), key: null, failed: null });
    clear(null);
    setNextStatus(null);
    setSheet((openSheet) => (openSheet === 'status' ? null : openSheet));
    setFailure({ where: moved ? 'update' : 'status', text: w(moved ? 'alreadyClosedMoved' : 'alreadyClosed') });
    setNotice(null);
  }, [issue, busy, closingSending, updateSending, closingNoteSaved, closingText, closingBegin, updateText, updateEdit, nextStatus, w]);

  if (!issue) {
    if (accessEnded && !read.reason) return frame(null, (
      <Card>
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{w('refused.other_chapter')}</Body>
        {read.phase === 'error' ? <Body>{w('detailFailed')}</Body> : null}
        <Button label={w('tryAgain')} variant="secondary" busy={read.phase === 'loading'} onPress={() => { void load(); }} />
      </Card>
    ));
    if (read.phase !== 'error') return frame(null, <StateMessage loading title={w('detailLoading')} body={w('detailLoadingBody')} />);
    return frame(null, (
      <Card>
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{w(read.reason ? refusalKey(read.reason) : 'detailFailed')}</Body>
        {read.reason !== 'switch_off' && read.reason !== 'not_found' ? <Button label={w('tryAgain')} variant="secondary" onPress={() => { void load(); }} /> : null}
      </Card>
    ));
  }
  const current = issue;

  const settled = (fresh: WorkplaceIssue, text: string, where: 'update' | 'actions' = 'actions') => {
    if (!live.current) return;
    setRead({ phase: 'ready', issue: fresh, reason: null });
    setNotice({ where, text });
  };

  // A refusal that was read, or that a later change overtook. The words stay, and
  // so does the warning that a send had no answer.
  const letGo = (kept: Pick<typeof task, 'revise'>) => kept.revise((form) => (form.failed && form.failed !== UNANSWERED ? { ...form, failed: null } : form));
  // What another form was refused for is out of date once a change was saved,
  // also by the edit sheet or by turning the issue into a grievance (#15752).
  const letGoOthers = (own?: typeof task) => { for (const form of [update, closing, task]) if (form !== own) letGo(form); };

  // A refusal says why and re-reads when the issue moved; an unknown outcome
  // re-reads and settles on what it finds. So does a refusal as changed: an
  // earlier press whose answer was lost may be what changed it (#16272). A
  // refusal for a lasting reason takes the issue away, as a refused read does.
  // `end` settles the words that were sent, also when the page has gone meanwhile.
  async function act(where: string, run: () => Promise<WorkplaceIssue>, done: (fresh: WorkplaceIssue) => void,
    landed: (fresh: WorkplaceIssue, refused: boolean) => boolean, end: EndSend<Typed> | null,
    accepted?: (fresh: WorkplaceIssue) => boolean) {
    if (busy) { end?.((form) => form); return; }
    setBusy(where);
    setFailure(null);
    setNotice(null);
    const finish = (fresh: WorkplaceIssue) => {
      end?.(null);
      if (!live.current) return;
      letGoOthers(end ? { update, status: closing, task }[where] : undefined);
      done(fresh);
    };
    try {
      const fresh = await run();
      if (!accepted || accepted(fresh)) finish(fresh);
      else {
        end?.((form) => ({ ...form, failed: live.current ? null : CHANGED }));
        if (live.current) setRead({ phase: 'ready', issue: fresh, reason: null });
      }
    } catch (error) {
      const reason = error instanceof WorkplaceIssueError ? error.reason : null;
      const again = reason === 'changed' ? await load() : null;
      if (again && landed(again, true)) { finish(again); return; }
      if (reason) {
        // The task an earlier try made is gone: the next try makes a new one.
        const sentence = reason === 'practice' ? 'practice' : refusalKey(reason);
        end?.((form) => ({ ...form, key: reason === 'converted_task_removed' ? null : form.key, failed: sentence }));
        if (!live.current) return;
        const lost = issueLost(error);
        if (lost) { refuse(lost); return; }
        setFailure({ where, text: w(sentence, { max: WORKPLACE_ISSUE_LIMITS.members }) });
        if (reason === 'already_converted' || reason === 'closed' || reason === 'converted_task_removed') await load();
        return;
      }
      const fresh = await load();
      if (fresh && landed(fresh, false)) finish(fresh);
      else {
        end?.((form) => ({ ...form, failed: UNANSWERED }));
        if (live.current) setFailure({ where, text: w(UNANSWERED) });
      }
    } finally {
      if (live.current) setBusy(null);
    }
  }

  const closingTooLong = tooLongLine(language, closingText, WORKPLACE_ISSUE_LIMITS.note);
  const taskTooLong = tooLongLine(language, task.form.text ?? '', WORKPLACE_ISSUE_LIMITS.title);

  function changeStatus(status: WorkplaceIssueStatus) {
    if (status === 'closed' && current.status === 'closed') return;
    const note = status === 'closed' ? typedText(closing.form) : '';
    if (status === 'closed' && !note) { setFailure({ where: 'status', text: w('closingNoteRequired') }); return; }
    if (status === 'closed' && closingTooLong) return;
    const end = status === 'closed' ? closing.begin({ failed: null }) : null;
    if (status === 'closed' && !end) return;
    void act('status', () => setWorkplaceIssueStatus(writer, current, status, note || null), (fresh) => {
      setSheet(null);
      setNextStatus(null);
      settled(fresh, w('statusChanged', { status: w(`status.${fresh.status}`) }));
    }, (fresh, refused) => fresh.status === status && (status !== 'closed' || fresh.closingNote === note) && (!refused || ownStatus(fresh)), end,
    (fresh) => status !== 'closed' || fresh.status !== 'closed' || fresh.closingNote === note);
  }

  // A closing note that moved here can make the update longer than it may be
  // (#15752).
  const updateTooLong = tooLongLine(language, updateText, WORKPLACE_ISSUE_LIMITS.note, 'updateTooLong');

  function postUpdate() {
    const note = typedText(update.form);
    if (!note) { setFailure({ where: 'update', text: w('updateRequired') }); return; }
    if (updateTooLong) return;
    const key = update.form.key ?? Crypto.randomUUID();
    // A retry keeps the first count: the first try may have landed.
    const seen = update.form.key ? update.form.seen : inHistory(current, note);
    const end = update.begin({ key, failed: null, seen });
    if (!end) return;
    void act('update', () => addWorkplaceIssueUpdate(writer, current.id, note, key), (fresh) => { settled(fresh, w('updateSaved'), 'update'); },
      (fresh) => inHistory(fresh, note) > seen, end);
  }

  function makeTask() {
    if (taskTooLong) return;
    const title = typedText(task.form) || current.title;
    const key = task.form.key ?? Crypto.randomUUID();
    const end = task.begin({ key, failed: null });
    if (!end) return;
    void act('task', () => convertWorkplaceIssueToTask(writer, current.id, title, key), (fresh) => {
      setSheet(null);
      settled(fresh, w('taskMade'));
    }, (fresh) => fresh.taskId !== null, end);
  }

  const who = (event: Pick<IssueEvent, 'byYou' | 'actorName' | 'actorFormer'>) =>
    event.byYou ? w('whoYou') : event.actorName ?? w('whoFormer');
  const eventLine = (event: IssueEvent) => w(`event.${event.kind}`, {
    who: who(event),
    member: event.memberName ?? (event.memberFormer ? w('memberFormer') : w('memberHidden')),
    from: event.fromStatus ? w(`status.${event.fromStatus}`) : '',
    to: event.toStatus ? w(`status.${event.toStatus}`) : '',
  });
  const waitReason = w('busy');
  const open = current.status !== 'closed';
  // Also what an earlier visit to this page left without an answer.
  const failureAt = (where: string, form: Typed = BLANK) => {
    const text = failure?.where === where ? failure.text : form.failed ? w(form.failed, { max: WORKPLACE_ISSUE_LIMITS.members }) : null;
    return text ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{text}</Body> : null;
  };
  const savedAt = (where: 'update' | 'actions') => (notice?.where === where ? <InSight once={notice}><Notice tone="good" fitWords>{notice.text}</Notice></InSight> : null);
  const input = [styles.input, { borderColor: theme.border, color: theme.foreground, backgroundColor: theme.input }];
  const loggedBy = current.loggedByYou ? w('loggedByYou') : current.loggedByName ? w('loggedBy', { name: current.loggedByName }) : w('loggedByFormer');
  const members = current.members.length
    ? current.members.map((member) => member.name).join(', ')
    : current.membersCount ? `${current.membersCount === 1 ? w('membersOne') : w('membersMany', { count: current.membersCount })}. ${w('membersNoNames')}` : '';

  return frame(current.title, (
    <View style={styles.page}>
      <Heading>{current.title}</Heading>
      <StatusPill label={w(`status.${current.status}`)} tone={ISSUE_STATUS_TONES[current.status]} />
      {read.phase === 'error' ? <>
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{w('detailFailed')}</Body>
        <Button label={w('tryAgain')} variant="secondary" onPress={() => { void load(); }} />
      </> : null}
      <Group>
        <GroupRow><Body muted>{w('worksite')}</Body><Body>{issueWorksiteLabel(language, current)}</Body></GroupRow>
        <GroupRow><Body muted>{w('raised')}</Body><Body>{wrapMeta(issueDay(current.raisedOn, locale))}</Body></GroupRow>
        <GroupRow><Body muted>{w('status')}</Body><Body>{w(`status.${current.status}`)}</Body></GroupRow>
        {members ? <GroupRow><Body muted>{w('members')}</Body><Body>{members}</Body></GroupRow> : null}
        <GroupRow last><Body muted>{loggedBy}</Body></GroupRow>
      </Group>
      <Body muted>{w('description')}</Body>
      <Body muted={current.descriptionWithReport}>{current.descriptionWithReport ? w('descriptionWithReport') : current.description}</Body>
      {current.status === 'closed' && current.closingNote ? <>
        <Body muted>{w('closingNote')}</Body>
        <Body>{current.closingNote}</Body>
      </> : null}
      {current.caseLinked ? (
        <ButtonRow>
          <Body>{current.caseReference ? w('becameCase', { reference: current.caseReference }) : w('becameCaseHidden')}</Body>
          {current.caseId ? <Button fitWords variant="secondary" label={w('openCase')}
            onPress={() => router.push(`/issue/${encodeURIComponent(current.caseId!)}` as never)} /> : null}
        </ButtonRow>
      ) : null}
      {current.taskId ? (
        <ButtonRow>
          <Body>{w('taskLink', { title: current.taskTitle ?? '' })}</Body>
          <Button fitWords variant="secondary" label={w('openTask')}
            onPress={() => router.push(`/task/${encodeURIComponent(current.taskId!)}` as never)} />
        </ButtonRow>
      ) : null}
      <ButtonRow>
        <Button fitWords label={w('changeStatus')} disabled={busy !== null} disabledReason={waitReason}
          onPress={() => { setFailure(null); setNextStatus(null); setSheet('status'); }} />
        <Button fitWords variant="secondary" label={w('editIssue')} disabled={busy !== null} disabledReason={waitReason}
          onPress={() => { setFailure(null); setSheet('edit'); }} />
        {open && !current.caseLinked ? <Button fitWords variant="secondary" label={w('toCase')} disabled={busy !== null} disabledReason={waitReason}
          onPress={() => { setFailure(null); setSheet('case'); }} /> : null}
        {open && !current.taskId ? <Button fitWords variant="secondary" label={w('toTask')} disabled={busy !== null} disabledReason={waitReason}
          onPress={() => { setFailure(null); if (!typedText(task.form)) task.edit({ text: null }); setSheet('task'); }} /> : null}
      </ButtonRow>
      {failure && (failure.where === 'case' || failure.where === 'task' || failure.where === 'status') && sheet === null ? failureAt(failure.where) : null}
      {savedAt('actions')}
      <Body>{w('addUpdate')}</Body>
      <Body muted>{w('updateHint', { max: WORKPLACE_ISSUE_LIMITS.note })}</Body>
      <TextInput accessibilityLabel={w('addUpdate')} multiline editable={busy !== 'update' && !update.sending}
        keyboardAppearance={theme.appearance} selectionColor={theme.primary} value={update.form.text ?? ''}
        onChangeText={(next) => { update.edit({ text: next, key: null, failed: null }); if (failure?.where === 'update') setFailure(null); if (next && notice?.where === 'update') setNotice(null); }} style={[...input, styles.multiline]} />
      {updateTooLong ? <TooLong text={updateTooLong} /> : <LengthCounter value={updateText.trim()} max={WORKPLACE_ISSUE_LIMITS.note} codePoints />}
      {failureAt('update', update.form)}
      {savedAt('update')}
      <Button label={(failure?.where === 'update' || update.form.failed) && update.form.key ? w('retrySave') : w('postUpdate')} busy={busy === 'update' || update.sending}
        disabled={busy !== null || updateTooLong !== null} disabledReason={busy !== null ? waitReason : updateTooLong ?? undefined} onPress={postUpdate} />
      <Heading level={2}>{w('history')}</Heading>
      <Group>
        {current.history.map((event, index) => (
          <GroupRow key={`${event.at}:${index}`} last={index === current.history.length - 1}>
            <Body>{eventLine(event)}</Body>
            <Body muted>{wrapMeta(formatZoneInstant(parseDatabaseTimestamp(event.at), language, viewerZone))}</Body>
            {event.note ? <Body muted>{event.note}</Body> : null}
          </GroupRow>
        ))}
      </Group>
      <BottomSheet open={sheet === 'status'} title={w('changeStatus')} onClose={() => setSheet(null)} testID="workplace-issue-status">
        <View style={styles.sheet} accessibilityRole="radiogroup" accessibilityLabel={w('status')}>
          {WORKPLACE_ISSUE_STATUSES.filter((status) => status !== current.status).map((status) => (
            <Button key={status} fitWords variant={nextStatus === status ? 'primary' : 'secondary'} accessibilityRole="radio" selected={nextStatus === status}
              label={status === 'closed' ? w('close') : current.status === 'closed' ? w('reopen') + ` · ${w(`status.${status}`)}` : status === 'open' ? w('markOpen') : w('markInProgress')}
              disabled={busy !== null} disabledReason={waitReason}
              onPress={() => { setFailure(null); if (status === 'closed') setNextStatus('closed'); else { setNextStatus(null); changeStatus(status); } }} />
          ))}
          {nextStatus === 'closed' && open ? <>
            <Body>{w('closingNote')}</Body>
            <Body muted>{w('closingNoteHint', { max: WORKPLACE_ISSUE_LIMITS.note })}</Body>
            <TextInput accessibilityLabel={w('closingNote')} multiline editable={busy === null && !closing.sending}
              keyboardAppearance={theme.appearance} selectionColor={theme.primary} value={closing.form.text ?? ''}
              onChangeText={(next) => { closing.edit({ text: next, failed: null }); setFailure(null); }} style={[...input, styles.multiline]} />
            {closingTooLong ? <TooLong text={closingTooLong} /> : <LengthCounter value={closingText.trim()} max={WORKPLACE_ISSUE_LIMITS.note} codePoints />}
            <Button label={w('closeConfirm')} busy={busy === 'status' || closing.sending} disabled={busy !== null || !typedText(closing.form) || closingTooLong !== null}
              disabledReason={busy !== null ? waitReason : closingTooLong ?? w('closingNoteRequired')} onPress={() => changeStatus('closed')} />
          </> : null}
          {failureAt('status', nextStatus === 'closed' ? closing.form : undefined)}
        </View>
      </BottomSheet>
      <BottomSheet open={sheet === 'edit'} title={w('editIssue')} onClose={() => setSheet(null)} testID="workplace-issue-edit">
        {sheet === 'edit' ? (
          <WorkplaceIssueForm key={current.revision} chapterID={current.chapterId} issue={current} onCancel={() => setSheet(null)} onRefused={refuse}
            onRefresh={(fresh) => { setRead({ phase: 'ready', issue: fresh, reason: null }); setNotice(null); }}
            onSaved={(fresh) => { letGoOthers(); setSheet(null); settled(fresh, w('saved')); }} />
        ) : null}
      </BottomSheet>
      <BottomSheet open={sheet === 'case'} title={w('toCase')} onClose={() => setSheet(null)} testID="workplace-issue-case">
        {sheet === 'case' ? (
          <StaffCaseIntake role="steward" fromIssue={{
            issueId: current.id, title: current.title, description: current.description, raisedOn: current.raisedOn,
            members: current.members, intro: w('caseFromIssue'),
            onRefused: () => { void load(); },
            onConverted: () => { if (live.current) letGoOthers(); void load().then((fresh) => { if (fresh && live.current) setNotice({ where: 'actions', text: w('caseOpened') }); }); },
          }} />
        ) : null}
      </BottomSheet>
      <BottomSheet open={sheet === 'task'} title={w('toTask')} onClose={() => { letGo(task); setSheet(null); }} testID="workplace-issue-task">
        <View style={styles.sheet}>
          <Body>{w('taskTitle')}</Body>
          <Body muted>{w('taskHint')}</Body>
          <TextInput accessibilityLabel={w('taskTitle')} editable={busy === null && !task.sending}
            keyboardAppearance={theme.appearance} selectionColor={theme.primary} value={task.form.text ?? current.title}
            onChangeText={(next) => { task.edit({ text: next, failed: null }); setFailure(null); }} style={input} />
          {taskTooLong ? <TooLong text={taskTooLong} /> : null}
          {failureAt('task', task.form)}
          <Button label={w('makeTask')} busy={busy === 'task' || task.sending} disabled={busy !== null || taskTooLong !== null} disabledReason={busy !== null ? waitReason : taskTooLong ?? undefined} onPress={makeTask} />
        </View>
      </BottomSheet>
    </View>
  ));
}

const styles = StyleSheet.create({
  page: { gap: spacing.sm },
  sheet: { gap: spacing.sm },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, minHeight: minimumTouchTarget },
  multiline: { minHeight: minimumTouchTarget * 2, textAlignVertical: 'top' },
});
