import { assignmentNoticeText, assignmentUnknownText } from '../../../../src/lib/assignmentNoticeText.js';
import { assigneeRefusal, assigneeRefusalText, nobodyAssignableText, refusedAssigneeLabel, refusedAssigneesLabel, refusedAssignmentRole, refusedAssignmentText } from '../../../../src/lib/caseAssigneeRefusals.js';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { useBusinessWriter, useBusinessState, useBusinessRequests, useBusinessSubjectState, useBusinessOperationCache } from '../lib/useBusinessWriter';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { Fragment, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Body, Button, Card, Heading } from '../components/ui';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { useApp } from '../state/AppProvider';
import { withReadDeadline } from '../lib/readDeadline';
import { useKeptOnCasePage } from './casePageKept';
import { useStaffCaseRequest, useStaffCaseScope } from './staffCaseRequests';
import { useStaffCaseWords } from './staffCaseCopy';
import { assignCaseStaff, assignCaseSteward, safeAssignmentName, selectableAssignees, caseAssignmentRefusal, CaseAssignmentError, CaseAssignmentSignInRefusal, loadCaseAssignment, type CaseAssignmentCandidate, type CaseAssignmentRefusal, type CaseAssignmentState } from '../services/caseAssignment';

// What the server's refusal means, in the coordinator's language (
//  part 2); an unknown failure keeps the generic line.
const LOAD_REFUSAL_TEXT: Record<CaseAssignmentRefusal, NativeUiKey> = {
  'not-allowed': 'Your role or two-step verification doesn’t allow issue assignment right now. Work as Campaign lead with two-step verification complete, then try again.',
  'not-found': 'This issue is no longer available to you.',
  'out-of-scope': 'Eligible assignees couldn’t be loaded.',
  changed: 'Eligible assignees couldn’t be loaded.',
  'coordinator-changed': 'Eligible assignees couldn’t be loaded.',
  failed: 'Eligible assignees couldn’t be loaded.',
};
const SAVE_REFUSAL_TEXT: Record<CaseAssignmentRefusal, NativeUiKey> = {
  'not-allowed': 'This session can’t change the assignment for this issue. The assignment wasn’t saved.',
  'not-found': 'This issue is no longer available to you. Nothing was changed.',
  'out-of-scope': 'That committee member can’t take this issue right now. They may not cover this worker, may no longer be a committee member, or may not have set up two-step verification. Nothing was changed. Choose someone else.',
  changed: 'This issue has a different committee member since you opened it, so nothing was saved just now. Check who the committee member is now, then confirm and save again if you still want this change.',
  // Said with the new name instead (#16618).
  'coordinator-changed': 'This issue has a different committee member since you opened it, so nothing was saved just now. Check who the committee member is now, then confirm and save again if you still want this change.',
  failed: 'We couldn’t confirm the assignment. Your choice is still here: refresh the issue, then try again if it wasn’t saved.',
};

// What one save asked for. A role that was not changed is left out.
type AssignmentTry = { steward?: string | null; coordinator?: string | null };
const ASSIGNMENT_ROLES: (keyof AssignmentTry)[] = ['steward', 'coordinator'];
const asksTheSame = (earlier: AssignmentTry, now: AssignmentTry) => ASSIGNMENT_ROLES
  .every((role) => !(role in now) || (role in earlier && earlier[role] === now[role]));
const caseHas = (value: CaseAssignmentState, asked: AssignmentTry) =>
  (!('steward' in asked) || asked.steward === value.stewardUserID)
  && (!('coordinator' in asked) || asked.coordinator === (value.coordinatorUserID ?? null));

// #16739: a save sent again after a lost answer is answered without the people of the one that
// arrived before: only the lost answer said who was told. A part the answer names is known.
const ANSWER_PARTS: Record<keyof AssignmentTry, string[]> = { steward: ['steward', 'formerSteward'], coordinator: ['coordinator', 'formerCoordinator'] };
// Whoever changes from one role to the other in one save is named in the new role only. The member
// is named whenever the Steward changed in this save, so not when a lost save had taken them off before.
const namedInOtherRole = (role: keyof AssignmentTry, before: CaseAssignmentState, asked: AssignmentTry, answer: Record<string, unknown>) => (role === 'steward'
  ? !!before.stewardUserID && asked.coordinator === before.stewardUserID && 'coordinator' in answer && 'member' in answer
  : !!before.coordinatorUserID && asked.steward === before.coordinatorUserID && 'steward' in answer);
const toldInALostAnswer = (earlier: AssignmentTry[], before: CaseAssignmentState, asked: AssignmentTry, answer: Record<string, unknown> | null) => !!answer && ASSIGNMENT_ROLES
  .some((role) => role in asked && !ANSWER_PARTS[role].some((part) => part in answer) && !namedInOtherRole(role, before, asked, answer)
    && earlier.some((lost) => role in lost && lost[role] === asked[role]));

type AssigneeRole = 'steward' | 'coordinator';

// Who the save would refuse, out of reach, each with the reason (#15957).
function ClosedPeople({ people, role, selected }: { people: CaseAssignmentCandidate[]; role: AssigneeRole; selected: string | null }) {
  const { language } = useNativeUi();
  if (people.length === 0) return null;
  return <>
    <Body muted>{refusedAssigneesLabel(language)}</Body>
    {people.map((person) => {
      const reason = assigneeRefusalText(language, assigneeRefusal(person, role));
      // A choice draws its reason only after a press; this one stands under the name from the start.
      return <Fragment key={person.userId}>
        <Button fitWords keepPill label={person.fullName!} variant="secondary" selected={selected === person.userId}
          disabled disabledReason={reason} disabledReasonInline={false} onPress={() => {}} />
        <Body muted fitWords>{refusedAssigneeLabel(language, person.fullName!, assigneeRefusal(person, role))}</Body>
      </Fragment>;
    })}
  </>;
}

// BUG-UNIONGROUND-NATIVE-COORDINATOR-ROLE-SHOWS-NO-CASE-QUEUE-20261118 (#9098,
// part 2): the website's Case assignment form (CoordinatorView CaseAssignment)
// on the phone, for the steward: the eligible stewards the server lists, an
// explicit Unassigned choice and the same confirmation before saving. After a
// save, onSaved hands the case screen its updated_case access-history entry
// ('s recordCaseAccess), which the screen writes, reports and retries as
// it does for every staff change. Only the coordinator hat opens it; the
// server still decides who may write and whom.
// After a save, and after a read that can show a change made here or by somebody
// else, the case page reads the case again: its Overview names who is on it.
type AssignmentProps = { caseID: string; onSaved?: () => unknown; onRefresh?: () => unknown };
export function CaseStewardAssignment(props: AssignmentProps) {
  const { sampleHat } = useApp();
  // The request ticket also tracks workspace authorization. Keep the write
  // locked until it settles when only the permissions of this hat change.
  const scope = useStaffCaseScope(props.caseID, false);
  const w = useStaffCaseWords();
  if (sampleHat) return <Card><Heading level={2}>{w('Issue assignment', 'Asignación del asunto')}</Heading>
    <Body muted>{w('Demo practice only. No assignment will be sent.', 'Solo práctica de demostración. No se enviará ninguna asignación.')}</Body></Card>;
  return <Assignment key={scope} {...props} />;
}

function Assignment({ caseID, onSaved, onRefresh }: AssignmentProps) {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, caseID);
  const captureRequest = useStaffCaseRequest(writer);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const { t, language } = useNativeUi();
  const theme = useTheme();
  const w = useStaffCaseWords();
  // #15869: what was opened and picked here outlives a new drawing of the card, and so does a save
  // without an answer. The confirmation does not: it was given for the people on screen then.
  const [coordinatorOpen, setCoordinatorOpen] = useKeptOnCasePage(caseID, 'choose campaign lead', false);
  const [coordinatorChoice, chooseCoordinator] = useKeptOnCasePage<{ id: string | null; over: string | null } | null>(caseID, 'coordinator', null);
  const [uncertain, setUncertain] = useKeptOnCasePage(caseID, 'assignment unconfirmed', false);
  const [checked, setChecked] = useState(false);
  // Saves sent from here that got no answer. One of them may have arrived, or
  // still arrive, so a later refusal can be about this person's own save (#15965).
  const [unanswered, setUnanswered] = useKeptOnCasePage<AssignmentTry[]>(caseID, 'assignment tries', []);
  const [coordinatorRefused, setCoordinatorRefused] = useState(false);
  const [state, setState] = useBusinessSubjectState<{ caseID: string; value: CaseAssignmentState | null; refusal: CaseAssignmentRefusal | null }>(caseID, { caseID, value: null, refusal: null });
  const [accepted, setAccepted] = useBusinessSubjectState<CaseAssignmentState | null>(caseID, null);
  const reads = useBusinessOperationCache(`assignment-reads:${caseID}`, () => ({ current: 0 }));
  const [refreshing, setRefreshing] = useBusinessSubjectState(caseID, false);
  const [reload, setReload] = useBusinessState(0);
  const [choice, setChoice] = useKeptOnCasePage<{ caseID: string; steward: string | null; over: string | null } | null>(caseID, 'steward', null);
  const [confirmed, setConfirmed] = useBusinessSubjectState(caseID, false);
  const [busy, setBusy] = useBusinessState(false);
  const [message, setMessage] = useBusinessSubjectState<{ caseID: string; key: NativeUiKey; error: boolean; steward?: string | null; told?: string; reason?: string; coordinator?: true; both?: boolean } | null>(caseID, null);
  // Refuses a second press before React commits the busy state.
  const [writing] = useBusinessState(() => ({ current: false }));
  const sending = useRef<AssignmentTry | null>(null);
  // Its answer will not find this card any more: the next one says that it could not be confirmed.
  const leaveUnanswered = useEffectEvent(() => {
    if (!sending.current) return;
    const asked = sending.current;
    setUncertain(true); setUnanswered((earlier) => [...earlier, asked]);
  });
  useLayoutEffect(() => () => { leaveUnanswered(); }, []);
  const [cameBack, setCameBack] = useState(uncertain || choice !== null || coordinatorChoice !== null);
  const [lookedAgain, setLookedAgain] = useState(!uncertain);

  const returnAfterRead = useBusinessOperationCache<{ current: CaseAssignmentState | null }>(`assignment-result:${caseID}`, () => ({ current: null }));
  // `keep` leaves the card as it is when the read fails. Answers why the case could not be read.
  const read = useCallback(async (keep = false): Promise<CaseAssignmentRefusal | null> => {
    returnAfterRead.current = null;
    const generation = ++reads.current;
    const request = captureRequest(requests.capture().isCurrent);
    try {
      const value = await withReadDeadline(loadCaseAssignment(caseID, request.writer));
      if (generation !== reads.current || !request.isCurrent()) return null;
      await withReadDeadline(request.writer.session());
      if (generation !== reads.current || !request.isCurrent()) return null;
      setState({ caseID, value, refusal: null });
      setAccepted(null);
      // A choice the case has caught up with is no choice any more, as in pick().
      setChoice(current => current?.steward === value.stewardUserID ? null : current);
      returnAfterRead.current = value;
      setMessage(current => current?.caseID === caseID && current.key === 'Assignment saved. Refresh to see it.'
        ? { ...current, key: 'Assignment saved.' } : current);
      return null;
    } catch (error) {
      if (!keep && generation === reads.current && request.isCurrent()) setState({ caseID, value: null, refusal: caseAssignmentRefusal(error) });
      return caseAssignmentRefusal(error);
    }
  }, [caseID, reads, requests, captureRequest, setState, setAccepted, setChoice, setMessage, returnAfterRead]);
  useEffect(() => {
    setState({ caseID, value: null, refusal: null });
    void read();
    return () => { reads.current += 1; };
  }, [caseID, reload, read, reads, setState]);

  // Somebody else is on the case than when the choice was made, and it is not the person chosen.
  const newSteward = (fresh: CaseAssignmentState) => choice !== null && fresh.stewardUserID !== choice.over && fresh.stewardUserID !== choice.steward;
  // Said for each role it is true of, and once: the choice then stands over the people said.
  function sayMoved(fresh: CaseAssignmentState): boolean {
    const now = fresh.coordinatorUserID ?? null;
    const coordinator = coordinatorChoice !== null && now !== coordinatorChoice.over && now !== coordinatorChoice.id;
    const steward = newSteward(fresh);
    if (coordinator) showNewCoordinator(steward);
    else if (steward) setMessage({ caseID, error: true, key: SAVE_REFUSAL_TEXT.changed });
    if (steward) setChoice((current) => current && { ...current, over: fresh.stewardUserID });
    if (coordinator) chooseCoordinator((current) => current && { ...current, over: now });
    return coordinator || steward;
  }
  // The save without an answer is on the case: everything it asked for, and what is still chosen.
  const arrived = (fresh: CaseAssignmentState): boolean => {
    const asked = unanswered.at(-1);
    return (!asked || caseHas(fresh, asked)) && (!choice || choice.steward === fresh.stewardUserID)
      && (!coordinatorChoice || coordinatorChoice.id === fresh.coordinatorUserID);
  };
  // The first read of a card that was drawn again over a kept choice.
  const takeUpChoice = useEffectEvent((fresh: CaseAssignmentState) => {
    setCameBack(false);
    if (uncertain) {
      // Also where the card before this one left the save only as this one was drawn.
      const stored = arrived(fresh);
      setLookedAgain(stored);
      if (stored) confirmLateSave(fresh, false);
      else setMessage({ caseID, error: true, key: SAVE_REFUSAL_TEXT.failed });
      return;
    }
    sayMoved(fresh);
  });
  const firstRead = cameBack ? state.value : null;
  useEffect(() => { if (firstRead) takeUpChoice(firstRead); }, [firstRead]);

  function confirmLateSave(fresh: CaseAssignmentState, needsRefresh: boolean) {
    const key = needsRefresh ? 'Assignment saved. Refresh to see it.' : 'Assignment saved.';
    if (needsRefresh) setAccepted(fresh);
    // The person's own save that got no answer: only that answer said who was told.
    const told = unanswered.some((earlier) => caseHas(fresh, earlier)) ? assignmentUnknownText(language) : '';
    setMessage({ caseID, key, error: false, told });
    queueAccessibilityAnnouncement([t(key), told].filter(Boolean).join(' '));
    setChoice(null); chooseCoordinator(null); setConfirmed(false);
    setUncertain(false); setChecked(false); setUnanswered([]);
  }

  // #16618: somebody else is the Grievance coordinator by now. The choice stays, to be
  // confirmed again over the person the case has.
  function showNewCoordinator(both = false) {
    setConfirmed(false); setUncertain(false); setChecked(false);
    setCoordinatorOpen(true); setCoordinatorRefused(false);
    setMessage({ caseID, error: true, key: SAVE_REFUSAL_TEXT['coordinator-changed'], coordinator: true, both });
  }

  async function refresh() {
    if (writing.current || refreshing) return;
    const request = captureRequest(requests.capture().isCurrent);
    writing.current = true; setBusy(true);
    setRefreshing(true);
    try {
      if (await checkBusinessContinuation(request.writer, request.isCurrent) !== 'current') return;
      // A successful assignment read clears the saved receipt. Keep it while
      // Overview still shows the old name, without recording another write.
      if (accepted && !uncertain) {
        if (await onRefresh?.() === null || !request.isCurrent()) return;
        await read();
        return;
      }
      await read();
      const fresh = returnAfterRead.current;
      if (!request.isCurrent()) return;
      const overview = await onRefresh?.();
      if (!request.isCurrent() || !fresh || !uncertain) return;
      if (arrived(fresh)) {
        confirmLateSave(fresh, overview === null);
      } else if (confirmed && coordinatorChoice && state.value && (state.value.coordinatorUserID ?? null) !== (fresh.coordinatorUserID ?? null)) showNewCoordinator(newSteward(fresh));
      else if (confirmed) setChecked(true);
      else if (!lookedAgain) {
        // Sent before this card was drawn. It has not arrived: the choice is confirmed and saved again.
        setLookedAgain(true); setUncertain(false);
        if (!sayMoved(fresh)) setMessage(null);
      } else {
        // The save was refused as changed and the case could not be read then. It
        // can now, and it has somebody else: only a new confirmation replaces them.
        setUncertain(false);
        setMessage({ caseID, error: true, key: SAVE_REFUSAL_TEXT.changed });
      }
    } finally {
      writing.current = false;
      if (mounted.current) { setBusy(false); setRefreshing(false); }
    }
  }

  const current = state.caseID === caseID ? state : { caseID, value: null, refusal: null };
  const shownMessage = message?.caseID === caseID ? message : null;
  const newCoordinator = () => {
    const held = current.value;
    const name = safeAssignmentName(held?.coordinators?.find((person) => person.userId === held.coordinatorUserID)?.fullName ?? null);
    const now = !held ? '' : !held.coordinatorUserID ? w(' Nobody has that role on the issue now.', ' Ahora nadie tiene ese rol en el asunto.')
      : name ? ` ${w('It is now:', 'Ahora es:')} ${name}.` : w(' It is now someone outside your named list.', ' Ahora es alguien fuera de tu lista de nombres.');
    return `${w('This issue has a different campaign lead since you opened it, so nothing was saved just now.', 'Este asunto tiene otro líder de campaña desde que lo abriste, así que no se guardó nada en este momento.')}${now} ${w('If you still want this change, confirm and save again.', 'Si aún quieres este cambio, confirma y guarda de nuevo.')}`;
  };
  const messageText = shownMessage && (shownMessage.coordinator ? [newCoordinator(), shownMessage.both && t(SAVE_REFUSAL_TEXT.changed)].filter(Boolean).join(' ') : shownMessage.reason ? shownMessage.reason : coordinatorRefused && shownMessage.key === SAVE_REFUSAL_TEXT['out-of-scope']
    ? w('One of the people you chose can’t take this issue right now. They may not cover this worker, may no longer hold the role, or may not have set up two-step verification. Nothing was changed. Choose someone else.', 'Una de las personas que elegiste no puede llevar este asunto ahora. Puede que no cubra a este trabajador, que ya no tenga el rol o que no haya activado la verificación en dos pasos. No se cambió nada. Elige a otra persona.')
    : t(shownMessage.key));
  useAlertAnnouncement(shownMessage?.error ? messageText : null, shownMessage);
  const assignment = accepted ?? current.value;
  if (current.refusal && !assignment) {
    return <Card><Heading level={2}>{t('Issue assignment')}</Heading>
      <Body accessibilityRole="alert">{t(LOAD_REFUSAL_TEXT[current.refusal])}</Body>
      <Button label={t('Try again')} variant="secondary" onPress={() => setReload((value) => value + 1)} />
    </Card>;
  }
  if (!assignment) return <Card><Heading level={2}>{t('Issue assignment')}</Heading><Body muted>{t('Loading eligible assignees…')}</Body></Card>;
  const selected = choice?.caseID === caseID ? choice.steward : assignment.stewardUserID;
  const coordinators = assignment.coordinators ?? [];
  // #15957: only who the save accepts can be chosen. Everybody else stays in
  // view, closed, with the reason; whoever has the case now stays as they are.
  const isOpen = (person: CaseAssignmentCandidate, role: AssigneeRole) => !assigneeRefusal(person, role);
  const namedStewards = selectableAssignees(assignment.stewards);
  const namedCoordinators = selectableAssignees(coordinators);
  const eligibleCoordinators = namedCoordinators.filter((person) => isOpen(person, 'coordinator'));
  const eligibleStewards = namedStewards.filter((person) => isOpen(person, 'steward'));
  const closedStewards = namedStewards.filter((person) => !isOpen(person, 'steward') && person.userId !== assignment.stewardUserID);
  const closedCoordinators = namedCoordinators.filter((person) => !isOpen(person, 'coordinator') && person.userId !== assignment.coordinatorUserID);
  const people = assignment.people ?? [...assignment.stewards, ...coordinators];
  const noSteward = nobodyAssignableText(language, people, 'steward');
  const noCoordinator = nobodyAssignableText(language, people, 'coordinator');
  const selectedCoordinator = coordinatorChoice ? coordinatorChoice.id : assignment.coordinatorUserID ?? null;
  const stewardChanged = selected !== assignment.stewardUserID;
  const coordinatorChanged = selectedCoordinator !== (assignment.coordinatorUserID ?? null);
  const changed = stewardChanged || coordinatorChanged;
  const eligible = (!stewardChanged || selected === null || eligibleStewards.some((p) => p.userId === selected))
    && (!coordinatorChanged || selectedCoordinator === null || eligibleCoordinators.some((p) => p.userId === selectedCoordinator));
  const ambiguous = w('This name is missing or indistinguishable. Choose a clearly named person.', 'Falta el nombre o no se puede distinguir. Elige a una persona con nombre identificable.');
  const refusedLabel = (people: CaseAssignmentCandidate[], userId: string | null | undefined, role: AssigneeRole) => {
    const person = people.find((candidate) => candidate.userId === userId);
    const name = person && safeAssignmentName(person.fullName);
    return name && !isOpen(person, role) ? refusedAssigneeLabel(language, name, assigneeRefusal(person, role)) : null;
  };
  const stewardNow = refusedLabel(assignment.stewards, assignment.stewardUserID, 'steward');
  const coordinatorNow = refusedLabel(coordinators, assignment.coordinatorUserID, 'coordinator');
  const cannotSave = (stewardChanged ? refusedLabel(assignment.stewards, selected, 'steward') : null)
    ?? (coordinatorChanged ? refusedLabel(coordinators, selectedCoordinator, 'coordinator') : null) ?? ambiguous;
  const waiting = w('Refresh and check the assignment first.', 'Actualiza y comprueba primero la asignación.');
  const coordinatorName = coordinators.find((person) => person.userId === assignment.coordinatorUserID)?.fullName;
  const saveReason = !changed
    ? assignment.stewardUserID === null && noSteward
      ? t('No eligible committee members for this issue.')
      : t('Change the assignment before saving.')
    : t('Confirm the assignment above before saving.');
  const currentSteward = assignment.stewards.find((person) => person.userId === assignment.stewardUserID);
  const currentName = assignment.stewardUserID
    ? currentSteward ? safeAssignmentName(currentSteward.fullName) ?? t('Unnamed committee member') : t('A committee member outside your list')
    : t('Unassigned');
  // Picking the Steward the case already has is no choice: kept as one, a retry
  // after a refresh would put them back over somebody assigned meanwhile.
  const pick = (steward: string | null) => { setChoice(steward === assignment.stewardUserID ? null : { caseID, steward, over: assignment.stewardUserID }); setConfirmed(false); setMessage(null); setCoordinatorRefused(false); };
  // #12816 (ios-coordinator-138): the chosen steward and the given
  // confirmation are drawn by the shared Button's selected look.

  async function save() {
    if (writing.current || !changed || !confirmed || !eligible || (uncertain && !checked)) return;
    const ticket = requests.capture();
    const asked: AssignmentTry = { ...(stewardChanged ? { steward: selected } : {}), ...(coordinatorChanged ? { coordinator: selectedCoordinator } : {}) };
    let accepted = false;
    let canDispatch = true;
    const request = captureRequest(ticket.isCurrent, () => canDispatch);
    writing.current = true; setBusy(true); setMessage(null);
    sending.current = asked;
    try {
      queueAccessibilityAnnouncement(t('Saving assignment…'));
      const answer = await withReadDeadline(coordinatorChanged
        ? assignCaseStaff(request.writer, caseID, { ...(stewardChanged ? { stewardUserID: selected } : {}), coordinatorUserID: selectedCoordinator,
          expectedCoordinatorUserID: assignment!.coordinatorUserID ?? null,
          ...(assignment!.comparesSteward ? { expectedStewardUserID: assignment!.stewardUserID } : {}) })
        : assignCaseSteward(request.writer, caseID, selected, assignment!.comparesSteward ? assignment!.stewardUserID : undefined));
      const proof = await checkBusinessContinuation(request.writer, request.isCurrent);
      if (proof === 'changed') {
        // A permission update can retire this ticket while keeping the card
        // mounted. Reread with the current ticket rather than publish ours.
        if (mounted.current && !ticket.isCurrent() && request.loginCurrent()) setReload((value) => value + 1);
        return;
      }
      accepted = true;
      // Answered: what follows only reads the case again.
      sending.current = null;
      reads.current += 1;
      setUnanswered([]);
      setAccepted({ ...assignment!, stewardUserID: selected, coordinatorUserID: selectedCoordinator });
      // #15811: who was told, from the server's answer, never a guess.
      const told = [assignmentNoticeText(language, answer), toldInALostAnswer(unanswered, assignment!, asked, answer) ? assignmentUnknownText(language) : ''].filter(Boolean).join(' ');
      setMessage({ caseID, key: 'Assignment saved. Refresh to see it.', error: false, steward: selected, told });
      setChoice(null); chooseCoordinator(null); setConfirmed(false); setUncertain(false); setChecked(false);
      if (proof !== 'current') { queueAccessibilityAnnouncement([t('Assignment saved. Refresh to see it.'), told].filter(Boolean).join(' ')); return; }
      const overview = await onSaved?.();
      if (!request.isCurrent()) return;
      // The case page returns null for a failed or superseded read. The
      // caseload only records the write and returns no detail.
      if (overview === null) {
        queueAccessibilityAnnouncement([t('Assignment saved. Refresh to see it.'), told].filter(Boolean).join(' '));
        return;
      }
      setMessage({ caseID, key: 'Assignment saved.', error: false, told });
      queueAccessibilityAnnouncement([t('Assignment saved.'), told].filter(Boolean).join(' '));
      setChoice(null); setConfirmed(false); await read();
    } catch (error) {
      if (!request.isCurrent() || accepted) return;
      const refused = caseAssignmentRefusal(error);
      if (refused !== 'failed') sending.current = null;
      // Read first, so that the refusal names who the case has now. The people asked for
      // may be on it already: then this counts as saved. A case that is gone shows nothing more.
      const unseen = refused === 'not-found' && error instanceof CaseAssignmentError && !error.answer;
      const known = refused === 'changed' && unanswered.some((earlier) => asksTheSame(earlier, asked));
      if (refused === 'coordinator-changed' || unseen || (refused === 'changed' && !known)) {
        const unread = await read();
        if (!request.isCurrent()) return;
        // Who may no longer open the case hears only that, never that somebody changed it.
        if (unseen || unread === 'not-found' || unread === 'not-allowed') {
          setConfirmed(false); setUncertain(false); setChecked(false);
          if (!stewardChanged) setChoice(null);
          setMessage({ caseID, error: true, key: SAVE_REFUSAL_TEXT['not-found'] });
          void onRefresh?.();
          return;
        }
      }
      if (refused === 'coordinator-changed') {
        const fresh = returnAfterRead.current;
        const overview = await onRefresh?.();
        if (!request.isCurrent()) return;
        if (fresh && caseHas(fresh, asked)) { confirmLateSave(fresh, overview === null); return; }
        if (!stewardChanged) setChoice(null);
        showNewCoordinator(fresh !== null && stewardChanged && newSteward(fresh));
        return;
      }
      // The same try had no answer before, so this refusal may only say that it
      // arrived. Read the case first, then speak.
      if (known) {
        await read();
        if (!request.isCurrent()) return;
        const fresh = returnAfterRead.current;
        const overview = await onRefresh?.();
        if (!request.isCurrent()) return;
        if (!fresh) {
          setConfirmed(false); setUncertain(true); setChecked(false);
          setMessage({ caseID, error: true, key: SAVE_REFUSAL_TEXT.failed });
          return;
        }
        if (caseHas(fresh, asked)) {
          confirmLateSave(fresh, overview === null);
          return;
        }
        setConfirmed(false); setUncertain(false); setChecked(false);
        if (!stewardChanged) setChoice(null);
        setMessage({ caseID, error: true, key: SAVE_REFUSAL_TEXT.changed });
        return;
      }
      const key = error instanceof WriterSessionChanged
        ? 'We couldn’t verify your sign-in on this device, so the assignment wasn’t sent. Try again.'
        : error instanceof CaseAssignmentSignInRefusal
          ? 'The service couldn’t verify your sign-in. Sign in again to save the assignment.'
          : SAVE_REFUSAL_TEXT[caseAssignmentRefusal(error)];
      setCoordinatorRefused(coordinatorChanged && caseAssignmentRefusal(error) === 'out-of-scope');
      if (key === SAVE_REFUSAL_TEXT.failed) { setUncertain(true); setChecked(false); setUnanswered((earlier) => [...earlier, asked]); }
      // The server would refuse the earlier, unconfirmed try now too: the same
      // people, or a Steward it no longer expects. So nothing is pending, and the
      // form opens for another person or a new confirmation.
      else if (key === SAVE_REFUSAL_TEXT['out-of-scope'] || key === SAVE_REFUSAL_TEXT.changed) { setUncertain(false); setChecked(false); }
      // #15957: the server's own reason, with the name it is about. The choice
      // stays; the list is read again so that it says the same.
      const answer = error instanceof CaseAssignmentError ? error.answer : null;
      const role = refusedAssignmentRole(answer);
      const refusedPerson = role === 'coordinator' ? coordinators.find((person) => person.userId === selectedCoordinator)
        : assignment!.stewards.find((person) => person.userId === selected);
      const reason = refusedAssignmentText(language, answer, safeAssignmentName(refusedPerson?.fullName ?? null));
      setMessage({ caseID, error: true, key, ...(reason ? { reason } : {}) });
      if (reason) await read(true);
      // Show the Steward the case has now. A newly chosen person stays chosen,
      // to confirm again; a Steward nobody changed here follows the case, so
      // the next save never puts the earlier one back.
      if (caseAssignmentRefusal(error) === 'changed') {
        if (!stewardChanged) setChoice(null);
        setConfirmed(false); setUncertain(false); setChecked(false);
        void onRefresh?.();
      }
    } finally {
      canDispatch = false; writing.current = false; sending.current = null;
      if (mounted.current) setBusy(false);
    }
  }

  return <Card>
    <Heading level={2}>{t('Issue assignment')}</Heading>
    <Body>{t('Assigned committee member: {name}', { name: currentName })}</Body>
    {stewardNow ? <Body muted>{stewardNow}</Body> : null}
    <Heading level={3}>{t('Choose the committee member')}</Heading>
    <Button fitWords keepPill label={t('Unassigned')} variant="secondary" selected={selected === null} busy={busy} disabled={uncertain} disabledReason={waiting} onPress={() => pick(null)} />
    {assignment.stewards.filter((person) => !closedStewards.includes(person)).map((person) => {
      const reason = !namedStewards.some((candidate) => candidate.userId === person.userId) ? ambiguous : uncertain ? waiting : undefined;
      // Use the localized unnamed fallback for blank profiles, never an ID.
      if (!safeAssignmentName(person.fullName) && person.fullName) return null;
      return <Button fitWords keepPill key={person.userId} label={person.fullName ?? t('Unnamed committee member')} variant="secondary"
        selected={selected === person.userId} disabled={busy || !!reason} disabledReason={reason} onPress={() => pick(person.userId)} />;
    })}
    {namedStewards.length !== assignment.stewards.length ? <Body muted>{ambiguous}</Body> : null}
    {noSteward ? <Body>{noSteward}</Body> : null}
    <ClosedPeople people={closedStewards} role="steward" selected={selected} />
    {assignment.coordinators ? <Button fitWords label={w('Choose the campaign lead', 'Elegir líder de campaña')}
      variant="secondary" expanded={coordinatorOpen} onPress={() => setCoordinatorOpen(!coordinatorOpen)} /> : null}
    {assignment.coordinators && coordinatorOpen ? <>
      <Body>{w('Assigned campaign lead:', 'Líder de campaña asignado:')} {assignment.coordinatorUserID
        ? safeAssignmentName(coordinatorName ?? null) ?? w('A campaign lead outside your named list', 'Un líder de campaña fuera de tu lista de nombres') : t('Unassigned')}</Body>
      {coordinatorNow ? <Body muted>{coordinatorNow}</Body> : null}
      <Button fitWords keepPill label={w('No assigned campaign lead', 'Sin líder de campaña')} variant="secondary" selected={selectedCoordinator === null}
        busy={busy} disabled={uncertain} disabledReason={waiting} onPress={() => { chooseCoordinator({ id: null, over: assignment.coordinatorUserID ?? null }); setConfirmed(false); setMessage(null); }} />
      {namedCoordinators.filter((person) => !closedCoordinators.includes(person)).map((person) => <Button fitWords keepPill key={person.userId} label={person.fullName!} variant="secondary" selected={selectedCoordinator === person.userId}
        busy={busy} disabled={uncertain} disabledReason={waiting} onPress={() => { chooseCoordinator({ id: person.userId, over: assignment.coordinatorUserID ?? null }); setConfirmed(false); setMessage(null); }} />)}
      {namedCoordinators.length !== coordinators.length ? <Body muted>{ambiguous}</Body> : null}
      {noCoordinator ? <Body>{noCoordinator}</Body> : null}
      <ClosedPeople people={closedCoordinators} role="coordinator" selected={selectedCoordinator} />
    </> : null}
    {changed ? <Button fitWords keepPill label={t('I confirm this assignment is correct for this issue.')} variant="secondary" selected={confirmed}
      busy={busy} disabled={uncertain} disabledReason={waiting} onPress={() => setConfirmed((value) => !value)} /> : null}
    <Button fitWords label={busy && !refreshing ? t('Saving assignment…') : uncertain && checked ? w('Retry assignment', 'Volver a intentar la asignación') : t('Save assignment')}
      busy={busy} disabled={!changed || !confirmed || !eligible || (uncertain && !checked)}
      disabledReason={uncertain && !checked ? waiting : !eligible ? cannotSave : saveReason} onPress={() => { void save(); }} />
    {shownMessage ? <Body accessibilityRole={shownMessage.error ? 'alert' : undefined} style={shownMessage.error ? { color: theme.destructive } : undefined}>{messageText}</Body> : null}
    {shownMessage?.told ? <Body>{shownMessage.told}</Body> : null}
    {uncertain ? <Button fitWords label={w('Discard pending assignment', 'Descartar la asignación pendiente')} variant="secondary" busy={busy}
      onPress={() => { setUncertain(false); setChecked(false); setMessage(null); setChoice(null); chooseCoordinator(null); setConfirmed(false); }} /> : null}
    {current.refusal ? <Body accessibilityRole="alert">{t(LOAD_REFUSAL_TEXT[current.refusal])}</Body> : null}
    {accepted || uncertain ? <Button label={t('Refresh the issue')} variant="secondary" busy={refreshing} disabled={busy || refreshing} disabledReason={t('Wait for the current action to finish.')} onPress={() => { void refresh(); }} /> : null}
  </Card>;
}
