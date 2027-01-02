import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { DateTimeField } from '../components/DateTimeField';
import { LengthCounter } from '../components/LengthCounter';
import { SheetAnswer } from '../components/SheetAnswer';
import { Text, TextInput } from '../components/Text';
import { Body, Button, Notice } from '../components/ui';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { neutralCaseLine } from '../lib/caseStepLabels';
import { useClosedSheetWords } from '../lib/closedSheetWords';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { withReadDeadline } from '../lib/readDeadline';
import { isAuthoritativeReadRefusal } from '../lib/readRefusal';
import { callWordsSurface, useSheetSave } from '../lib/plusSheetDrafts';
import {
  defineRetainedSurface, readRetainedDraft, readSheetWords, settleRetainedDraft,
  subscribeResumeDrafts, useRetainedDraftKey, writeRetainedDraft,
} from '../lib/resumeDraftHolder';
import { needsStepUp } from '../lib/sessionRestriction';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { lookForSaved, type Looked } from '../lib/unansweredWrite';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useBusinessRequests, useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { CASE_ACCESS_FAILURE_COPY, recordCaseAccess } from '../services/caseAccessHistory';
import { loadChapterActiveCases, type ChapterCaseRow } from '../services/chapterCaseQueue';
import {
  CONTACT_DIRECTIONS,
  CONTACT_PARTIES,
  CONTACT_SUMMARY_MAX,
  CONTACT_TYPES,
  CoordinatorWriteError,
  coordinatorContactProblem,
  findOwnCaseContact,
  logCoordinatorCaseContact,
  type ContactDirection,
  type ContactParty,
  type ContactType,
  type CoordinatorWriteFailure,
  type OwnCaseContact,
} from '../services/coordinatorCaseWrites';
import { haptics } from '../services/haptics';
import { nativeRandomUUID } from '../services/nativeRandomUUID';
import { useOrganizationCaseTypes } from '../services/organizationCaseTypes';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';

const CASE_PICKER_PAGE = 20;

// #15869: a lock retires the entire form. Keep just the lookup instant of
// the attempted write and the random key it was sent under, never its words or
// choices. The key finds that one contact again, and a contact sent instead of
// it goes under the same key, so the two are never both stored. A new form's default
// time differs even if it shows the same minute. Normal scope retirement
// still invalidates the exact ticket, including a reply after sign-out.
const callAttempt = defineRetainedSurface<{ at: number; key: string }>('plus-call-attempt', { retireOnChapterSwitch: true });

export type PendingCallAccessReceipt = {
  scopeKey: string;
  caseID: string;
  subjectUserID: string | null | undefined;
  actorUserID: string;
  organizationID: string | null;
  notice: NativeUiKey;
};

type CaseCallDraft = {
  // With whom it was: asked, never preset (#15869).
  contactWith?: ContactParty | null;
  contactType: ContactType;
  direction: ContactDirection;
  contactedAt: Date | null;
  summary: string;
  detailsEdited?: boolean;
  // Discarding a re-entry corrects the fields, not the original save.
  reentered?: boolean;
  uncertain: boolean;
  errorText: string | null;
  // The save these words are in. It can end after the sheet was closed.
  saving?: symbol;
  // Names this one contact while its answer is open: Save again sends it under the same key.
  key?: string;
  // An earlier call that is stored with other details. It is named for as long as
  // these words wait, also after the sheet was closed, so nobody logs it twice.
  other?: OwnCaseContact;
};

// #16042: what was written goes with the sheet's state, so it is kept outside
// the sheet, for each case it was written for, until it is logged.
export type CallWords = { caseID: string | null; drafts: Record<string, CaseCallDraft> };
const NO_WORDS: CallWords = { caseID: null, drafts: {} };

function withoutDraft(words: CallWords, caseID: string): CallWords {
  const drafts = { ...words.drafts };
  delete drafts[caseID];
  return { ...words, drafts };
}

/** What stays when the sheet goes: only cases something was written for. */
function writtenWords(words: CallWords | null): CallWords | null {
  if (!words) return null;
  const drafts: CallWords['drafts'] = {};
  for (const [caseID, draft] of Object.entries(words.drafts)) {
    // Nobody saw how a running save ended, so its words come back as not confirmed.
    if (draft.saving) drafts[caseID] = { ...draft, uncertain: true };
    else if (draft.uncertain || draft.detailsEdited || draft.summary.trim()) drafts[caseID] = { ...draft, errorText: null };
  }
  if (Object.keys(drafts).length === 0) return null;
  return { caseID: words.caseID !== null && words.caseID in drafts ? words.caseID : null, drafts };
}

type LoadedCaseQueue = {
  own: ChapterCaseRow[];
  others: ChapterCaseRow[];
  capped: boolean;
};

function freshCaseDraft(): CaseCallDraft {
  return {
    contactWith: null,
    contactType: 'phone',
    direction: 'outbound',
    contactedAt: new Date(),
    summary: '',
    uncertain: false,
    errorText: null,
  };
}

// #13762 (area 5): Coordinator Log contact opened from the + chooser's "Log a
// call" choice inside the shared bottom sheet. Lists the coordinator's active
// cases of the chapter and of other chapters in paged sections, binds drafts per case ID, uses
// the resolved group time zone, and keeps updated_case access receipts alive
// through completion with receipt-only retry.
export function LogCallSheetBody({
  scopeKey,
  chapterID,
  userID,
  organizationID,
  pendingReceipt,
  onReceiptFailed,
  onReceiptCleared,
  onClose,
}: {
  scopeKey: string;
  chapterID: string;
  userID: string;
  organizationID: string | null;
  pendingReceipt: PendingCallAccessReceipt | null;
  onReceiptFailed: (receipt: PendingCallAccessReceipt) => void;
  onReceiptCleared: (caseID: string) => void;
  onClose: () => void;
}) {
  const { t, catalogLabel, language, locale, regionalFormats } = useNativeUi();
  const app = useApp();
  const caseTypes = useOrganizationCaseTypes(app);
  const { viewerZone } = useSessionViewerTimeZone();
  const theme = useTheme();
  const router = useRouter();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, scopeKey);

  const [queue, setQueue] = useState<LoadedCaseQueue | null>(null);
  const [casesError, setCasesError] = useState<NativeUiKey | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [ownVisible, setOwnVisible] = useState(CASE_PICKER_PAGE);
  const [othersVisible, setOthersVisible] = useState(CASE_PICKER_PAGE);

  const [words, changeWords] = useClosedSheetWords(callWordsSurface, 'sheet', 'chapter');
  const wordsKey = useRetainedDraftKey(app, callWordsSurface, 'sheet', 'chapter');
  const selectedCaseID = words?.caseID ?? null;
  const saveGuard = useSheetSave('call', selectedCaseID);
  const attemptKey = useRetainedDraftKey(app, callAttempt, JSON.stringify([scopeKey, selectedCaseID]), 'chapter');
  const attempt = useSyncExternalStore(subscribeResumeDrafts, () => readRetainedDraft(attemptKey), () => null);
  const draftsByCase = (words ?? NO_WORDS).drafts;
  useEffect(() => () => changeWords(writtenWords), [changeWords]);
  const [busy, setBusy] = useState(false);
  const [savedCaseID, setSavedCaseID] = useState<string | null>(null);
  // #16114: the contact found on the case after its answer was lost.
  const [foundContact, setFoundContact] = useState<OwnCaseContact | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [presses, setPresses] = useState(0);
  const [savedReceiptFailed, setSavedReceiptFailed] = useState<PendingCallAccessReceipt | null>(null);
  const [receiptRetryBusy, setReceiptRetryBusy] = useState(false);
  const writing = useRef(false);
  const receiptRetry = useRef<Promise<void> | null>(null);

  const selectCase = useCallback((caseID: string) => {
    changeWords((now) => ({ caseID, drafts: { [caseID]: freshCaseDraft(), ...now?.drafts } }));
  }, [changeWords]);

  useEffect(() => {
    let active = true;
    const ticket = requests.capture();
    setQueue(null);
    setCasesError(null);
    setOwnVisible(CASE_PICKER_PAGE);
    setOthersVisible(CASE_PICKER_PAGE);
    void withReadDeadline(loadChapterActiveCases(chapterID, userID))
      .then((result) => {
        if (!active || !ticket.isCurrent()) return;
        const loaded: LoadedCaseQueue = { own: result.rows, others: result.others, capped: result.capped };
        setQueue(loaded);
        const total = loaded.own.length + loaded.others.length;
        if (total === 1) {
          const single = loaded.own[0] ?? loaded.others[0];
          if (single) selectCase(single.id);
        }
      })
      .catch((error: unknown) => {
        if (!active || !ticket.isCurrent()) return;
        const refused = isAuthoritativeReadRefusal(error) && !needsStepUp(error);
        if (refused) changeWords(() => null);
        setCasesError(refused ? 'You no longer have permission to edit this draft.' : 'Issues could not be loaded.');
      });
    return () => { active = false; };
  }, [chapterID, userID, loadAttempt, requests, selectCase, changeWords]);

  const failureText = useCallback((reason: CoordinatorWriteFailure): string => {
    switch (reason) {
      case 'coordinatorRole': return t('Only a campaign lead can make this change, so nothing was saved.');
      case 'unavailable': return t('This issue is no longer available to you, so nothing was saved.');
      case 'mfa': return t('This change needs two-step verification on this account, so nothing was saved.');
      case 'stepUp': return t('Sign in with your password to change this issue. Nothing was saved.');
      case 'refused': return t('You can’t change this issue, so nothing was saved.');
      case 'contactInvalid': return t('Choose a contact type and direction and write a summary of 1 to 2,000 characters.');
      case 'contactTime': return t('Choose when the contact happened; it can’t be in the future.');
      case 'contactWith': return t('Choose with whom the contact was.');
      case 'contactInternalMember': return t('An internal contact is not with the worker. Change the direction or with whom it was.');
      case 'invalid': return t('That change was not accepted, so nothing was saved.');
      default: return t('The issue was not saved. Try again in a moment.');
    }
  }, [t]);

  const allCases = queue ? [...queue.own, ...queue.others] : null;
  const selectedCase = allCases?.find((item) => item.id === selectedCaseID) ?? null;
  const activeDraft: CaseCallDraft = selectedCase ? (draftsByCase[selectedCase.id] ?? freshCaseDraft()) : freshCaseDraft();
  const unconfirmed = selectedCase && attempt && !attempt.pending ? attempt : null;

  // What an earlier save left open asks for the details once more, so it stands
  // above them. One that comes while somebody writes the summary would push the
  // field away from them: that one stands by the button.
  const askAgain = unconfirmed !== null && !activeDraft.uncertain;
  const [summaryFocused, setSummaryFocused] = useState(false);
  // A field that goes with its form does not say that it lost the focus.
  if (summaryFocused && !selectedCase) setSummaryFocused(false);
  const [askPlace, setAskPlace] = useState<'top' | 'button' | null>(null);
  if (askAgain !== (askPlace !== null)) setAskPlace(askAgain ? summaryFocused ? 'button' : 'top' : null);
  const askLine = useOutcomeInView(askPlace === 'top' ? selectedCaseID : null, false, askPlace === 'top' ? selectedCaseID : null);

  const updateCaseDraft = useCallback((caseID: string, patch: Partial<CaseCallDraft>) => {
    changeWords((now) => {
      const { drafts } = now ?? NO_WORDS;
      return { caseID, drafts: { ...drafts, [caseID]: { ...(drafts[caseID] ?? freshCaseDraft()), ...patch } } };
    });
  }, [changeWords]);

  const clearCaseDraft = useCallback((caseID: string) => {
    changeWords((now) => now && withoutDraft(now, caseID));
  }, [changeWords]);

  // The end of one save, also after the sheet was closed or opened again.
  // Words discarded or saved again since then are not its words any more.
  const settleCaseDraft = useCallback((caseID: string, saving: symbol, left: Partial<CaseCallDraft> | null) => {
    changeWords((now) => {
      const draft = now?.drafts[caseID];
      if (!now || draft?.saving !== saving) return now;
      if (left) return { ...now, drafts: { ...now.drafts, [caseID]: { ...draft, ...left, saving: undefined } } };
      return { ...withoutDraft(now, caseID), caseID: now.caseID === caseID ? null : now.caseID };
    });
  }, [changeWords]);

  const retryAccessReceipt = useCallback((entry: PendingCallAccessReceipt) => {
    if (receiptRetry.current) return;
    const ticket = requests.capture();
    setReceiptRetryBusy(true);
    const work = (async () => {
      const outcome = await recordCaseAccess(writer, 'updated_case', {
        caseID: entry.caseID,
        subjectUserID: entry.subjectUserID,
        actorUserID: entry.actorUserID,
        organizationID: entry.organizationID,
      });
      if (outcome === 'recorded') {
        onReceiptCleared(entry.caseID);
        if (ticket.isCurrent()) setSavedReceiptFailed(null);
      } else {
        const failed: PendingCallAccessReceipt = {
          ...entry,
          notice: CASE_ACCESS_FAILURE_COPY.updated_case[outcome],
        };
        onReceiptFailed(failed);
        if (ticket.isCurrent()) setSavedReceiptFailed(failed);
      }
    })().finally(() => {
      if (receiptRetry.current !== work) return;
      receiptRetry.current = null;
      if (ticket.isCurrent()) setReceiptRetryBusy(false);
    });
    receiptRetry.current = work;
  }, [onReceiptCleared, onReceiptFailed, requests, writer]);

  async function submit() {
    if (!selectedCase || writing.current || busy) return;
    const targetCase = selectedCase;
    if (readRetainedDraft(attemptKey) !== attempt || attempt?.pending) return;
    const draft = draftsByCase[targetCase.id] ?? freshCaseDraft();
    setPresses((value) => value + 1);
    if (!draft.contactedAt) {
      updateCaseDraft(targetCase.id, { errorText: failureText('contactTime') });
      return;
    }
    const { contactWith } = draft;
    const problem = coordinatorContactProblem({ with: contactWith, direction: draft.direction, summary: draft.summary, contactedAt: draft.contactedAt });
    if (!contactWith || problem) {
      updateCaseDraft(targetCase.id, { errorText: failureText(problem ?? 'contactWith') });
      return;
    }
    const ticket = requests.capture();
    const finish = saveGuard.begin();
    if (!finish) return;
    writing.current = true;
    setBusy(true);
    const saving = Symbol('saving');
    // What an earlier save left open keeps its key, also after a lock took the words.
    const key = unconfirmed?.value.key ?? (draft.uncertain ? draft.key : undefined) ?? nativeRandomUUID();
    updateCaseDraft(targetCase.id, { errorText: null, saving, key, reentered: draft.reentered || (!!unconfirmed && !draft.uncertain) });
    const contact = { caseID: targetCase.id, key, with: contactWith, type: draft.contactType, direction: draft.direction, summary: draft.summary, contactedAt: draft.contactedAt };
    // #16114: looks for this contact on the case. One that is there is logged;
    // otherwise the words say so, and nothing is sent while it cannot be read.
    // A sheet that was closed looks nowhere: its words come back unconfirmed.
    const look = (contactedAt = contact.contactedAt) =>
      lookForSaved(writer, ticket.isCurrent, () => findOwnCaseContact(writer, { ...contact, contactedAt }));
    const unread = () => t('We could not confirm this contact was logged, and the issue’s contacts could not be read. When you are connected, Save again looks there first, so it is not logged twice.');
    const stayUnconfirmed = (result: 'absent' | 'unread') => {
      settleCaseDraft(targetCase.id, saving, { uncertain: true, errorText: !ticket.isCurrent() ? null : result === 'absent'
        ? t('We could not confirm this contact was logged. We read the issue’s contacts again and it is not there. Save again looks once more before it saves.')
        : unread() });
    };
    let mark = unconfirmed;
    try {
      let earlier: Looked<OwnCaseContact> = 'absent';
      if (mark || draft.uncertain) earlier = await look(mark ? new Date(mark.value.at) : contact.contactedAt);
      // After lock the details were entered afresh. Show a non-match before
      // accepting a new write; the next explicit retry checks once more.
      if (mark && !draft.uncertain && typeof earlier === 'string') {
        settleCaseDraft(targetCase.id, saving, {
          uncertain: earlier === 'absent',
          errorText: earlier === 'absent'
            ? t('No contact matched those details. Save again checks once more before logging a new contact.')
            : unread(),
        });
        return;
      }
      if (earlier === 'unread') { stayUnconfirmed(earlier); return; }
      // #15046: the save has no read deadline, as on the website and in the
      // member contact log (#15052): a timer that does not stop the request
      // could fail the sheet while the write still lands, and saving again
      // would log the call twice.
      if (earlier === 'absent') {
        if (mark && readRetainedDraft(attemptKey) !== mark) return;
        mark = writeRetainedDraft(attemptKey, { at: contact.contactedAt.getTime(), key }, true);
        try { await logCoordinatorCaseContact(writer, contact); }
        catch (error) {
          if (error instanceof CoordinatorWriteError && error.reason !== 'failed') {
            // Only this try was refused. The earlier call can still arrive.
            if (mark) settleRetainedDraft(mark, unconfirmed?.value ?? null);
            throw error;
          }
          earlier = await look();
          if (typeof earlier === 'string') {
            if (mark) settleRetainedDraft(mark, mark.value);
            stayUnconfirmed(earlier);
            return;
          }
        }
      }
      if (mark) settleRetainedDraft(mark, null);
      // The earlier contact is on the case, but these details are not its own. They
      // stay, open to change, and are sent only as another contact with another key.
      const other = typeof earlier === 'object' && earlier.entry.differs ? earlier.entry : null;
      const held = readSheetWords(wordsKey);
      const restoring = held?.caseID === targetCase.id && held.drafts[targetCase.id]?.saving === saving;
      settleCaseDraft(targetCase.id, saving, other && {
        uncertain: false, key: undefined, reentered: false, errorText: null, other,
      });
      if (!ticket.isCurrent() && restoring) saveGuard.saved(t('Contact logged.'));
      if (ticket.isCurrent() && !other) {
        setFoundContact(typeof earlier === 'object' ? earlier.entry : null);
        void haptics.success();
        setSavedCaseID(targetCase.id);
        setSavedReceiptFailed(null);
      }
      // #9120 / #13762 area 5: never skip updated_case access history if the
      // sheet dismissed while the contact write was in flight. recordCaseAccess
      // enforces the same-session writer check on its own.
      const receipt = await recordCaseAccess(writer, 'updated_case', {
        caseID: targetCase.id,
        subjectUserID: targetCase.ownerID,
        actorUserID: userID,
        organizationID,
      });
      if (receipt === 'recorded') {
        onReceiptCleared(targetCase.id);
        if (ticket.isCurrent()) setSavedReceiptFailed(null);
      } else {
        const failed: PendingCallAccessReceipt = {
          scopeKey,
          caseID: targetCase.id,
          subjectUserID: targetCase.ownerID,
          actorUserID: userID,
          organizationID,
          notice: CASE_ACCESS_FAILURE_COPY.updated_case[receipt],
        };
        onReceiptFailed(failed);
        if (ticket.isCurrent()) setSavedReceiptFailed(failed);
      }
    } catch (error) {
      if (error instanceof CoordinatorWriteError && ['coordinatorRole', 'mfa', 'refused', 'unavailable'].includes(error.reason)) {
        const held = readSheetWords(wordsKey);
        // A coordinator or MFA refusal covers the whole queue even when
        // another case is selected. A missing case concerns that case alone.
        if (held?.drafts[targetCase.id]?.saving !== saving) return;
        const wholeQueue = error.reason === 'coordinatorRole' || error.reason === 'mfa';
        if (wholeQueue) changeWords(() => null);
        else settleCaseDraft(targetCase.id, saving, null);
        if (wholeQueue || held.caseID === targetCase.id) saveGuard.denied(failureText(error.reason));
        return;
      }
      // A refusal logged nothing; what an earlier save left open stays open.
      settleCaseDraft(targetCase.id, saving, error instanceof CoordinatorWriteError && error.reason !== 'failed'
        ? { uncertain: draft.uncertain, errorText: failureText(error.reason) }
        : { uncertain: true, errorText: null });
    } finally {
      finish();
      writing.current = false;
      if (ticket.isCurrent()) { setBusy(false); setAttempts((value) => value + 1); }
    }
  }

  const caseLabel = (item: ChapterCaseRow) => {
    const title = item.title ?? neutralCaseLine(
      { caseType: item.caseType || catalogLabel('Issue'), step: item.step },
      catalogLabel,
      { catalog: caseTypes, language },
    );
    return [item.reference, title, item.chapterName].filter(Boolean).join(' · ');
  };
  const typeLabel = (value: ContactType) => ({ phone: t('Phone'), email: t('Email'), meeting: t('Meeting'), letter: t('Letter'), other: t('Other') })[value];
  const partyLabel = (value: ContactParty) => ({ member: t('The worker'), management: t('Management'), other: t('Someone else') })[value];
  const directionLabel = (value: ContactDirection) => ({ outbound: t('Outbound'), inbound: t('Inbound'), internal: t('Internal') })[value];
  const summaryHint = t('Enter a summary of up to {count} characters. Extra pasted text is cut.', { count: CONTACT_SUMMARY_MAX });
  const inputStyle = [styles.textInput, styles.multiline, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }];

  const loggedAs = (entry: OwnCaseContact) => ({
    type: typeLabel(entry.type as ContactType),
    when: formatZoneInstant(parseDatabaseTimestamp(entry.contactedAt), language, viewerZone, regionalFormats) ?? t('Time unavailable'),
  });
  const savedText = foundContact ? t('The contact was logged: {type}, {when}.', loggedAs(foundContact)) : t('Contact logged.');
  const saveRuns = busy || saveGuard.saving;
  const askText = t('We could not confirm the last contact was logged. Enter with whom it was and the same type, direction and summary. Save again checks the issue first.');
  const problemText = activeDraft.errorText ?? (activeDraft.uncertain && !busy
    ? t('We could not confirm this contact was logged. Save again looks in the issue’s contacts first, so it is not logged twice.')
    : activeDraft.other && !busy
      ? t('Your earlier contact was logged: {type}, {when}. What is entered here differs from it and was not logged. Log it only if it is another contact. If it is the same one, Discard removes only what is entered here.', loggedAs(activeDraft.other))
      : null);
  const askShown = problemText === null && !saveRuns;
  // Spoken on both phones: the sheet changes under the reader (#10918).
  useAlertAnnouncement(busy ? null : savedCaseID ? savedText : problemText ?? (askPlace && askShown ? askText : null), attempts);

  const receiptBanner = (entry: PendingCallAccessReceipt | null) => (
    entry ? (
      <View style={styles.form}>
        <Notice accessibilityRole="alert">{t(entry.notice)}</Notice>
        <Button
          label={t('Try again')}
          variant="secondary"
          busy={receiptRetryBusy}
          disabled={receiptRetryBusy}
          onPress={() => retryAccessReceipt(entry)}
        />
      </View>
    ) : null
  );

  if (savedCaseID) {
    const activeFailedReceipt = savedReceiptFailed ?? (pendingReceipt?.caseID === savedCaseID ? pendingReceipt : null);
    return (
      <View style={styles.form}>
        <SheetAnswer answer={savedCaseID}><Body>{savedText}</Body></SheetAnswer>
        {receiptBanner(activeFailedReceipt)}
        <Button
          label={t('Open issue')}
          onPress={() => {
            onClose();
            router.push(`/issue/${savedCaseID}` as never);
          }}
        />
        <Button label={t('Close')} variant="secondary" onPress={onClose} />
      </View>
    );
  }

  if (casesError) {
    return (
      <View style={styles.form}>
        {receiptBanner(pendingReceipt)}
        <Notice accessibilityRole="alert">{t(casesError)}</Notice>
        <Button label={t('Try again')} variant="secondary" onPress={() => setLoadAttempt((value) => value + 1)} />
      </View>
    );
  }

  if (queue === null || allCases === null) {
    return (
      <View style={styles.form}>
        {receiptBanner(pendingReceipt)}
        <Body muted>{t('Loading issues…')}</Body>
      </View>
    );
  }

  if (allCases.length === 0) {
    return (
      <View style={styles.form}>
        {receiptBanner(pendingReceipt)}
        <Body muted>{t('No active issues are available to log a contact on.')}</Body>
      </View>
    );
  }

  if (!selectedCase) {
    const ownShown = queue.own.slice(0, ownVisible);
    const othersShown = queue.others.slice(0, othersVisible);
    const totalCount = queue.own.length + queue.others.length;
    return (
      <View style={styles.form}>
        {receiptBanner(pendingReceipt)}
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Choose an issue')}</Text>
        {queue.capped ? (
          <View style={styles.form}>
            <Notice>
              {t('Showing the first {count} active issues. More issues may not be listed here.', {
                count: totalCount.toLocaleString(locale),
              })}
            </Notice>
            <Button
              label={t('Issue queue')}
              variant="secondary"
              onPress={() => {
                onClose();
                router.push('/feature/coordinator' as never);
              }}
            />
          </View>
        ) : null}
        {ownShown.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.mutedForeground }]}>{t('Active issues in this campaign')}</Text>
            {ownShown.map((item) => (
              <Button
                key={item.id}
                label={caseLabel(item)}
                variant="secondary"
                onPress={() => {
                  void haptics.select();
                  selectCase(item.id);
                }}
              />
            ))}
            {queue.own.length > ownVisible ? (
              <Button
                label={t('Show more')}
                variant="quiet"
                onPress={() => setOwnVisible((count) => count + CASE_PICKER_PAGE)}
              />
            ) : null}
          </View>
        ) : null}
        {othersShown.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.mutedForeground }]}>{t('Active issues in other campaigns')}</Text>
            <Body muted>{t('These issues are part of your Issue queue.')}</Body>
            {othersShown.map((item) => (
              <Button
                key={item.id}
                label={caseLabel(item)}
                variant="secondary"
                onPress={() => {
                  void haptics.select();
                  selectCase(item.id);
                }}
              />
            ))}
            {queue.others.length > othersVisible ? (
              <Button
                label={t('Show more')}
                variant="quiet"
                onPress={() => setOthersVisible((count) => count + CASE_PICKER_PAGE)}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  const blockedReason = busy
    ? t('Wait for the current action to finish.')
    : t('Check the details you entered before saving again.');

  return (
    <View style={styles.form}>
      {receiptBanner(pendingReceipt)}
      {askPlace === 'top' ? <View ref={askLine} collapsable={false}><Notice accessibilityRole="alert" announce={false}>{askText}</Notice></View> : null}
      <View style={styles.selectedRow}>
        <Body>{caseLabel(selectedCase)}</Body>
        {allCases.length > 1 ? (
          <Button
            label={t('Change issue')}
            variant="quiet"
            disabled={busy}
            disabledReason={blockedReason}
            onPress={() => changeWords((now) => now && { ...now, caseID: null })}
          />
        ) : null}
      </View>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('With whom')}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('With whom')} style={styles.options}>
        {CONTACT_PARTIES.map((value) => (
          <Button
            fitWords
            keepPill
            key={value}
            label={partyLabel(value)}
            variant={activeDraft.contactWith === value ? 'primary' : 'secondary'}
            selected={activeDraft.contactWith === value}
            disabled={busy || activeDraft.uncertain}
            disabledReason={blockedReason}
            onPress={() => updateCaseDraft(selectedCase.id, { contactWith: value, detailsEdited: true })}
          />
        ))}
      </View>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Contact type')}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('Contact type')} style={styles.options}>
        {CONTACT_TYPES.map((value) => (
          <Button
            fitWords
            keepPill
            key={value}
            label={typeLabel(value)}
            variant={activeDraft.contactType === value ? 'primary' : 'secondary'}
            selected={activeDraft.contactType === value}
            disabled={busy || activeDraft.uncertain}
            disabledReason={blockedReason}
            onPress={() => updateCaseDraft(selectedCase.id, { contactType: value, detailsEdited: true })}
          />
        ))}
      </View>
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Direction')}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('Direction')} style={styles.options}>
        {CONTACT_DIRECTIONS.map((value) => (
          <Button
            fitWords
            keepPill
            key={value}
            label={directionLabel(value)}
            variant={activeDraft.direction === value ? 'primary' : 'secondary'}
            selected={activeDraft.direction === value}
            disabled={busy || activeDraft.uncertain}
            disabledReason={blockedReason}
            onPress={() => updateCaseDraft(selectedCase.id, { direction: value, detailsEdited: true })}
          />
        ))}
      </View>
      <DateTimeField
        label={t('Contacted at')}
        value={activeDraft.contactedAt}
        timeZone={viewerZone}
        disabled={busy || activeDraft.uncertain}
        onChange={(value) => updateCaseDraft(selectedCase.id, { contactedAt: value, detailsEdited: true })}
      />
      <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Contact summary')}</Text>
      <Body muted>{summaryHint}</Body>
      <TextInput
        accessibilityLabel={t('Contact summary')}
        accessibilityHint={summaryHint}
        multiline
        maxLength={CONTACT_SUMMARY_MAX}
        editable={!busy && !activeDraft.uncertain}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={activeDraft.summary}
        onFocus={() => setSummaryFocused(true)}
        onBlur={() => setSummaryFocused(false)}
        onChangeText={(value) => updateCaseDraft(selectedCase.id, { summary: value })}
        style={inputStyle}
      />
      <LengthCounter value={activeDraft.summary} max={CONTACT_SUMMARY_MAX} />
      {problemText ? (
        <SheetAnswer answer={`${presses}:${attempts}`}><Notice accessibilityRole="alert" announce={false}>{problemText}</Notice></SheetAnswer>
      ) : askPlace === 'button' && askShown ? <Notice accessibilityRole="alert" announce={false}>{askText}</Notice> : null}
      <Button
        label={saveRuns ? t('Saving…') : activeDraft.uncertain || unconfirmed ? t('Save again') : t('Log contact')}
        busy={saveRuns}
        disabled={saveRuns}
        onPress={() => { void submit(); }}
      />
      {activeDraft.uncertain || activeDraft.other ? (
        <Button
          label={t('Discard')}
          variant="destructive"
          disabled={busy}
          disabledReason={t('Wait for the current action to finish.')}
          onPress={() => {
            // Beside an earlier call that is stored only these words go, never an open save.
            if (activeDraft.uncertain && unconfirmed && !activeDraft.reentered) settleRetainedDraft(unconfirmed, null);
            clearCaseDraft(selectedCase.id);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  section: { gap: spacing.xs },
  sectionLabel: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  selectedRow: { gap: spacing.xs },
  fieldLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  textInput: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22 },
  multiline: { minHeight: minimumTouchTarget * 2, paddingVertical: spacing.sm, textAlignVertical: 'top' },
});
