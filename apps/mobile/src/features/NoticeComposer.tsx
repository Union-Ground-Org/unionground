import { useBusinessWriter, useBusinessState } from '../lib/useBusinessWriter';
import { checkBusinessContinuation, settleBusinessWrite } from '../lib/businessWriteContinuation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type View as NativeView } from 'react-native';
import { ActionsWithDock } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { TextInput } from '../components/Text';

import { LengthCounter } from '../components/LengthCounter';
import { Body, Button, Card, Heading, Notice, StateMessage } from '../components/ui';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { nativeChapterText, type NativeUiKey } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { sameAudienceChoice } from '../../../../src/lib/noticeAudience.js';
import { isReadRefusal } from '../lib/readRefusal';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { readResumeDraft, resumeDraftIsCurrent, resumeDraftReadsConfirmed, useResumeDraftKey, retireResumeDraft, retireNoticeResumeDrafts, settleResumeDraft, useResumeDraft, writeResumeDraft } from '../lib/resumeDraftHolder';
import type { NoticeResumeDraft, ResumeDraftEntry } from '../lib/resumeDraftHolder';
import { useApp } from '../state/AppProvider';
import { beginNoticeSend, forgetNoticeSend, noticeSendIsCurrent, updateNoticeSend, useNoticeSendRetirement, usePendingNoticeSend, type NoticeAttempt } from './noticePendingSend';
import { haptics } from '../services/haptics';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { loadStewardNoticeAudiences, newNoticeOperationKey, sendChapterBroadcast, type NoticeAudience, type NoticeChoices, type NoticeLocale } from '../services/stewardDeskSections';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { LIVE_STAFF_ROLE_LABELS } from '../lib/hatFunctions';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { DECISION_GUIDE_LIMITS, newDecisionGuide, type DecisionGuide } from '../../../../src/lib/decisionGuide.js';
import { DecisionGuideButton } from '../components/DecisionGuideView';
import { countGuideNodes, decisionGuideProblem, GUIDE_SEND_INVALID, GUIDE_SEND_NOT_ATTACHED, GUIDE_SEND_UNAVAILABLE, normalizeDecisionGuide } from '../lib/decisionGuideChecks';
import { DecisionGuideEditorSheet } from './DecisionGuideEditor';
import { businessRpcProvenance } from '../services/businessWriters';

export type NoticeScope = { key: string; chapterID: string; role: string | null };

// The notice composer, moved out of the Steward desk's Broadcasts section so
// the Chapter notices screen (#9099, part 2 of 4) sends the same way: the
// audiences the worn role is granted (src/lib/noticeAudience.js, shared with
// the website), a title, a message and the notice's language (#9117),
// published through publish_member_broadcast or publish_chapter_office_notice.
// `onSent` lets the screen reload its list of sent notices (also the
// "Check the notices you sent" choice, which keeps the draft).
//
// A send whose answer never arrived may still have been published, and no
// notice in the sent list counts as proof (R-9219 R1: the same text sent to
// another unit, or sent earlier, would clear an unsent draft). The draft is
// then kept, locked and marked unconfirmed, with three choices: check the
// notices you sent, send again, or cancel. It is cleared only by a send that
// succeeds or by Cancel. Each draft carries one operation key from its first
// try (#9220), so "Send again" is the same operation: once the publishers
// take keys (20261119180000), the server answers it with the notice the lost
// try published instead of posting a second one.

// The send failures the service names, shown in the member's language
// (ledger 207); any other failure reads as not sent.
const BROADCAST_FAILURES: readonly NativeUiKey[] = [
  'Your notice audience is unavailable. Reload audiences before sending.',
  'A broadcast needs a title and a message.',
  'The broadcast was not sent. Try again.',
  GUIDE_SEND_INVALID,
  GUIDE_SEND_NOT_ATTACHED,
  GUIDE_SEND_UNAVAILABLE,
];
function broadcastFailure(error: unknown): NativeUiKey {
  if (error instanceof Error && 'code' in error && error.code === 'notice_audience_unavailable') {
    return 'Your notice audience is unavailable. Reload audiences before sending.';
  }
  const message = error instanceof Error ? error.message : '';
  return BROADCAST_FAILURES.find((key) => key === message) ?? 'The broadcast was not sent. Try again.';
}

/** A refusal proves only THIS try did not publish, never an earlier unknown try. */
function sendWasUncertain(error: unknown): boolean {
  if (isReadRefusal(error)) return false;
  if (!(error instanceof Error)) return true;
  if ('code' in error && error.code === 'notice_audience_unavailable') return false;
  if (error.message === 'A broadcast needs a title and a message.') return false;
  return !('serverAnswered' in error && error.serverAnswered === true);
}

// What an unconfirmed draft says. A keyed try (#9220) cannot post twice: the
// server answers Send again with the notice the lost try published. Only a try
// that went without the key, while the database had no keyed publisher yet,
// may still post twice, so only that one says so, and a draft that had such a
// try keeps saying so until it is sent or cancelled: a later keyed try cannot
// take back the copy the unkeyed one may have posted (ledger 553, final stage
// 375 of #9225).
const UNCONFIRMED: NativeUiKey = 'We could not confirm this notice was sent. Check the notices you sent first. Sending it again will not post it twice.';
const UNCONFIRMED_MAY_REPEAT: NativeUiKey = 'We could not confirm this notice was sent. Check the notices you sent first: sending it again may post it twice.';
function unconfirmedLine(error: unknown, earlier?: NativeUiKey): NativeUiKey {
  if (earlier === UNCONFIRMED_MAY_REPEAT) return UNCONFIRMED_MAY_REPEAT;
  return error instanceof Error && 'withoutKey' in error && error.withoutKey === true ? UNCONFIRMED_MAY_REPEAT : UNCONFIRMED;
}

// Each language is named in itself, as on the website's notice desk.
const NOTICE_LANGUAGES: readonly (readonly [NoticeLocale, string])[] = [['en', 'English'], ['es', 'Español']];
// Tooling ledger 1762: every notice publisher (publish_chapter_office_notice,
// publish_member_broadcast, publish_group_notice) refuses a trimmed title over
// 120 characters, as the website's field does; the phone allowed 160. A title
// typed before this limit (a restored draft) is never cut: the field keeps it
// whole and a new send waits until it is shortened. A held send's retry keeps
// its exact title and key, whatever its length.
const NOTICE_TITLE_MAX = 120;
const NOTICE_MESSAGE_MAX = 4000;
// The publishers count characters (code points) of the trimmed title.
const codePointCount = (value: string) => [...value].length;
const titleOverLimit = (value: string) => codePointCount(value.trim()) > NOTICE_TITLE_MAX;
// Ledger 1822 & 1840: enforce one 120 code-point budget for new title input and
// the announced counter so surrogate pairs (emoji) count as one character,
// matching the publishers. A restored draft already over 120 stays whole while
// being shortened and cannot grow longer; when a prepend or mid-string paste
// exceeds 120, trim only the newly inserted code points so the unchanged
// prefix and suffix are preserved.
function clampNoticeTitleInput(next: string, current: string): string {
  const nextPoints = [...next];
  if (nextPoints.length <= NOTICE_TITLE_MAX) return next;
  const currentPoints = [...current];
  if (currentPoints.length > NOTICE_TITLE_MAX) {
    return nextPoints.length <= currentPoints.length ? next : current;
  }
  let prefixLen = 0;
  while (prefixLen < currentPoints.length && prefixLen < nextPoints.length
    && currentPoints[prefixLen] === nextPoints[prefixLen]) {
    prefixLen += 1;
  }
  let suffixLen = 0;
  while (suffixLen < currentPoints.length - prefixLen && suffixLen < nextPoints.length - prefixLen
    && currentPoints[currentPoints.length - 1 - suffixLen] === nextPoints[nextPoints.length - 1 - suffixLen]) {
    suffixLen += 1;
  }
  let cut = prefixLen + (NOTICE_TITLE_MAX - prefixLen - suffixLen);
  while (cut > prefixLen && cutSplitsCharacter(nextPoints, cut)) cut -= 1;
  return [
    ...nextPoints.slice(0, cut),
    ...nextPoints.slice(nextPoints.length - suffixLen),
  ].join('');
}

// Ledger 1843: the cut must not leave part of a character drawn from several
// code points (a flag pair, joined emoji, skin tone, variation selector, tag
// or combining accent). Hermes has no Intl.Segmenter, so the cut steps back to
// the start of the character it would split.
const ZERO_WIDTH_JOINER = '‍';
const COMBINING_MARK = /^\p{M}$/u;
const pointIn = (point: string, low: number, high: number) => {
  const code = point.codePointAt(0) ?? 0;
  return code >= low && code <= high;
};
const isRegionalIndicator = (point: string) => pointIn(point, 0x1f1e6, 0x1f1ff);
const extendsCharacter = (point: string) => point === ZERO_WIDTH_JOINER || COMBINING_MARK.test(point)
  || pointIn(point, 0x1f3fb, 0x1f3ff) || pointIn(point, 0xe0020, 0xe007f);
function cutSplitsCharacter(points: string[], cut: number): boolean {
  const before = points[cut - 1] ?? '';
  const after = points[cut] ?? '';
  if (!before || !after) return false;
  if (before === ZERO_WIDTH_JOINER || extendsCharacter(after)) return true;
  if (!isRegionalIndicator(before) || !isRegionalIndicator(after)) return false;
  // Regional indicators pair from the start of their run: an odd run before
  // the cut means the cut falls inside a flag.
  let run = 0;
  while (isRegionalIndicator(points[cut - 1 - run] ?? '')) run += 1;
  return run % 2 === 1;
}

type PendingSend = NoticeAttempt;
// #16055: every demo visitor is the same person, so a notice sent in the
// shared demo would greet every later visitor. It is never sent.
const PRACTICE: NativeUiKey = 'Practice only. The demo did not keep this.';
const NOTICE_SENT_STALE: NativeUiKey = 'Notice sent. Refresh to see it in the list.';

type ComposerProps = { scope: NoticeScope; /** `posted`: a notice just went out, not only a check of the list. */ onSent: (posted?: boolean) => void; resumeItemID?: string; collapsible?: boolean };
export function NoticeComposer(props: ComposerProps) {
  const { session } = useApp();
  const retirement = useNoticeSendRetirement(session?.user.id ? `${session.user.id}|${props.scope.chapterID}` : '');
  return <NoticeComposerSession key={`${session?.user.id ?? ''}|${retirement}|${props.scope.key}|${props.resumeItemID ?? 'steward-broadcasts'}`} {...props} />;
}

function NoticeComposerSession({ scope, onSent, resumeItemID = 'steward-broadcasts', collapsible = false }: ComposerProps) {
  const writer = useBusinessWriter();
  const theme = useTheme();
  const reveal = useKeyboardRevealBlocks()('notice-composer', { dock: true });
  const { t, language, catalogLabel } = useNativeUi();
  const app = useApp();
  const userID = app.session?.user.id ?? '';
  // Unsent drafts follow the full resume scope. Attempted sends instead keep
  // their identity for the same person/chapter even through a hat change.
  const sendOwner = userID ? `${userID}|${scope.chapterID}` : '';
  const heldSend = usePendingNoticeSend(sendOwner);
  const scopeConfirmed = resumeDraftReadsConfirmed(app) && !app.refreshing;
  const chapterTerm = useMemberChapterLabel(scopeConfirmed && language === 'en');
  const chapterText = (copy: string) => nativeChapterText(copy, chapterTerm, language);
  const resumeKey = useResumeDraftKey(app, 'notice', resumeItemID);
  const owner = resumeKey?.id ?? scope.key;
  const localOwner = useRef(owner);
  const sameOwner = localOwner.current === owner;
  const [discarding, setDiscarding] = useBusinessState(false);
  // A collapsible composer opens on New broadcast (#12816, below).
  const [opened, setOpened] = useBusinessState(false);
  const [showHeldBody, setShowHeldBody] = useState(false);
  const [alreadyPosted, setAlreadyPosted] = useBusinessState(false);
  useAlertAnnouncement(alreadyPosted ? t('This notice was already posted.') : null);
  const [localTitle, setTitle] = useBusinessState('');
  const [localBody, setBody] = useBusinessState('');
  // #14696: the decision guide attached to this draft, kept with it like the
  // title and message; `reviewing` is the review step a guide needs before
  // Send, and any edit ends it.
  const [localGuide, setGuide] = useBusinessState<DecisionGuide | null>(null);
  const [reviewing, setReviewing] = useBusinessState(false);
  const [guideEditor, setGuideEditor] = useState(false);
  // Each opening starts the editor at the first thing to fix.
  const [guideEditorOpens, setGuideEditorOpens] = useState(0);
  const openGuideEditor = () => { setGuideEditorOpens((value) => value + 1); setGuideEditor(true); };
  const guideButton = useRef<NativeView>(null);
  // The resets below clear the guide with the title and message; a held send
  // restores the guide it sent and keeps the review open, so a refused send
  // can be sent again from it. A ref keeps the effects' dependency lists (and
  // the hook lint baseline) unchanged.
  const guideDraft = useRef({ clear: () => undefined as void, set: (_guide: DecisionGuide | null) => undefined as void });
  guideDraft.current = { clear: () => { setGuide(null); setReviewing(false); }, set: (next) => { setGuide(next); } };
  // The notice's language starts at the account's language, as on the
  // website's notice desk, and is stored with the notice (#9117).
  const [localLocale, setNoticeLocale] = useBusinessState<NoticeLocale>(language);
  const [localError, setActionError] = useBusinessState<NativeUiKey | null>(null);
  const [checkError, setCheckError] = useBusinessState<NativeUiKey | null>(null);
  // The send that may have been published; while set, the draft is locked.
  const [localPending, setPending] = useBusinessState<PendingSend | null>(null);
  // A second Send before React commits busy is refused here.
  const sending = useRef(false);
  // Every send of this visit has its answer brought into view, also when the
  // same words come again. A warning kept with an older draft moves nothing.
  const [sends, setSends] = useState(0);
  const canPostOrganization = (scope.role === 'admin' || scope.role === 'vp') && Boolean(app.organizationRoles?.includes(scope.role));
  // A refused lookup conceals local fields through subsequent loading and
  // offline states too. Only a successful read for this owner reveals them.
  const [concealed, setConcealed] = useState(false);
  const [needsChoice, setNeedsChoice] = useState(false);
  const [audienceReload, setAudienceReload] = useBusinessState(0);
  const [audienceState, setAudienceState] = useBusinessState<{ status: 'loading' | 'ready' | 'failed' | 'refused' | 'lost'; options: NoticeChoices }>({ status: 'loading', options: [] });
  const [localAudienceValue, setAudienceValue] = useBusinessState('');
  const [audienceOwner, setAudienceOwner] = useBusinessState<string | null>(null);
  const audienceGeneration = useRef(0);
  const audienceStatus = scopeConfirmed && audienceOwner === owner ? audienceState.status : 'loading';
  const audienceOptions: NoticeChoices = scopeConfirmed && audienceOwner === owner ? audienceState.options : [];
  const defaultAudience = audienceOwner === owner ? audienceState.options[0]?.value ?? '' : '';
  const freshAudience = audienceStatus === 'ready' || (audienceStatus === 'lost' && heldSend !== null);
  const stored = useResumeDraft(resumeKey, true);
  const written = useRef<ResumeDraftEntry<'notice'> | null>(null);
  const retained = freshAudience ? stored : null;
  const choiceRequired = retained?.value.needsChoice ?? needsChoice;
  // Fresh reads reveal this login's own held work. The current audience
  // projection controls resend versus the other-hat card, never lifetime.
  const changedOrganization = scopeConfirmed && Boolean(heldSend?.organizationID && app.organizationID && heldSend.organizationID !== app.organizationID);
  const visibleSend = freshAudience && !changedOrganization && heldSend && audienceOptions.some(option => sameAudienceChoice(option, heldSend.audience)) ? heldSend : null;
  const title = visibleSend?.title ?? retained?.value.title ?? (scopeConfirmed && sameOwner ? localTitle : '');
  const body = visibleSend?.body ?? retained?.value.body ?? (scopeConfirmed && sameOwner ? localBody : '');
  const noticeLocale = visibleSend?.locale ?? retained?.value.locale ?? (scopeConfirmed && sameOwner ? localLocale : language);
  const pending = visibleSend?.attempt ?? retained?.value.attempt ?? (scopeConfirmed && sameOwner ? localPending : null);
  // A held or attempted send shows the guide it sent; otherwise the draft's.
  const guide: DecisionGuide | null = visibleSend ? visibleSend.attempt?.guide ?? null : pending ? pending.guide ?? null
    : retained ? retained.value.guide ?? null : scopeConfirmed && sameOwner ? localGuide : null;
  const actionError = visibleSend?.error ?? retained?.value.warning ?? (scopeConfirmed && sameOwner ? localError : null);
  // Busy is the held send's ticket alone (#9361): no local
  // copy can outlive a request that answered while this composer was concealed
  // or its audience generation moved, so Discard is disabled only while a
  // request is in flight. Every send claims the holder before it starts.
  const busy = heldSend ? heldSend.busy : retained?.pending === true;
  // Without the dock the answer stands under Send, often below the screen's edge.
  const answerLine = useOutcomeInView(sends > 0 && !reveal.docked && actionError ? `${sends}:${actionError}` : null, busy, sends);
  const audienceValue = heldSend?.audience.value ?? retained?.value.audienceValue ?? (scopeConfirmed && sameOwner ? localAudienceValue : '');
  const audience = audienceOptions.find((option) => option.value === audienceValue);
  const draft = { title, body, locale: noticeLocale, audienceValue, audience, needsChoice: choiceRequired, attempt: pending, warning: actionError, guide };
  const latestWork = useRef<NoticeResumeDraft>(draft);
  latestWork.current = draft;
  const locked = (!changedOrganization && heldSend !== null) || pending !== null;
  // New text can still be typed while the initial audience loads, as on
  // Main. A remounted owner cannot overwrite a held draft before its read.
  const frozen = !scopeConfirmed || busy || locked || (!freshAudience && stored !== null && (!sameOwner || stored !== written.current));
  useEffect(() => {
    setNeedsChoice(false);
    localOwner.current = owner;
    written.current = null;
    sending.current = false;
    setSends(0);
    setTitle(''); setBody(''); guideDraft.current.clear(); setActionError(null); setPending(null);
  }, [scope.key, owner]);
  useEffect(() => {
    if (scopeConfirmed) return;
    // The holder owns the concealed work. A local copy must not reappear if
    // a refusal retires that entry while this normal Main tree stays mounted.
    written.current = null;
    setTitle(''); setBody(''); guideDraft.current.clear(); setPending(null); setActionError(null);
    setNoticeLocale(language); setAudienceValue(defaultAudience);
  }, [scopeConfirmed, language, defaultAudience]);
  useEffect(() => { setNoticeLocale(language); }, [scope.key, language]);
  useEffect(() => {
    if (!scopeConfirmed) return;
    const generation = ++audienceGeneration.current;
    setAudienceOwner(null);
    setActionError(null); setAudienceValue('');
    setAudienceState({ status: 'loading', options: [] });
    const loseAccess = () => {
      const entry = readResumeDraft(resumeKey);
      if (entry && !entry.pending && !entry.value.attempt) retireResumeDraft(resumeKey);
      written.current = null;
      setTitle(''); setBody(''); guideDraft.current.clear(); setPending(null); setNeedsChoice(false);
      setAudienceState({ status: 'lost', options: [] });
      setAudienceOwner(owner);
    };
    void loadStewardNoticeAudiences(scope.chapterID, scope.role, canPostOrganization).then((options) => {
      if (audienceGeneration.current !== generation) return;
      if (options.postingAccess === false) { loseAccess(); return; }
      const entry = readResumeDraft(resumeKey);
      const previous = entry?.value;
      // A changed or missing choice stays blank even if it later reappears.
      // Only a new draft (including typing during its first read) defaults.
      let selected = options[0];
      if (previous?.audienceValue) {
        const prior = previous.audience;
        selected = options.find(option => prior ? sameAudienceChoice(option, prior)
          : option.kind === 'chapter' && option.value === previous.audienceValue);
      }
      const owed = previous?.needsChoice ?? latestWork.current.needsChoice;
      const choose = owed || Boolean(previous?.audienceValue && !selected);
      if (choose) selected = undefined;
      if (entry && !entry.pending && !entry.value.attempt && (entry.value.audienceValue !== (selected?.value ?? '') || choose !== entry.value.needsChoice)) {
        const next = writeResumeDraft(resumeKey, { ...entry.value, audience: selected, audienceValue: selected?.value ?? '', needsChoice: choose, warning: null });
        if (written.current === entry) written.current = next;
      }
      setConcealed(false); setNeedsChoice(choose);
      setAudienceState({ status: 'ready', options });
      setAudienceOwner(owner);
      setAudienceValue(selected?.value ?? '');
    }).catch((error: unknown) => {
      if (audienceGeneration.current !== generation) return;
      if (error instanceof Error && 'accessMissing' in error && error.accessMissing === true) { loseAccess(); return; }
      if (isReadRefusal(error)) setConcealed(true);
      setAudienceState({ status: isReadRefusal(error) ? 'refused' : 'failed', options: [] });
      setAudienceOwner(owner);
    });
    return () => { audienceGeneration.current += 1; };
  }, [scope.key, scope.chapterID, scope.role, canPostOrganization, audienceReload, resumeKey, owner, scopeConfirmed]);
  const audienceLabel = (option: NoticeAudience) => option.kind === 'chapter' ? chapterText(t('My campaign')) : option.kind === 'organization' ? t('My organization')
    : option.kind === 'group' ? t('Everyone in {name} and its groups', { name: option.name }) : option.kind === 'unit' ? t('Unit: {name}', { name: option.name }) : t('Committee: {name}', { name: option.name });

  function change(patch: Partial<NoticeResumeDraft>) {
    if (frozen) return;
    setAlreadyPosted(false);
    // Several input/autofill events can arrive in one React batch. Each patch
    // builds on the last event, including before React commits the new fields.
    const next: NoticeResumeDraft = { ...latestWork.current, attempt: null, warning: null, ...patch };
    latestWork.current = next;
    setNeedsChoice(Boolean(next.needsChoice));
    setActionError(null);
    setReviewing(false);
    setTitle(next.title); setBody(next.body); setNoticeLocale(next.locale); setAudienceValue(next.audienceValue); setGuide(next.guide ?? null);
    if (next.title || next.body || next.guide) written.current = writeResumeDraft(resumeKey, next);
    else { retireResumeDraft(resumeKey); written.current = null; }
  }

  function dismissFailure() {
    setActionError(null);
    const current = readResumeDraft(resumeKey);
    if (current && !current.pending && current.value.attempt === null) {
      written.current = writeResumeDraft(resumeKey, { ...current.value, warning: null });
    }
  }

  // A notice that was there already says so above the form; only a new one is "sent".
  const sent = useCallback((posted: boolean) => {
    void haptics.success();
    onSent(posted);
  }, [onSent]);

  useEffect(() => {
    if (!heldSend) { setPending(null); return; }
    if (!scopeConfirmed || !freshAudience || changedOrganization) return;
    if (heldSend.confirmed) {
      // Acknowledgement is retained across remounts, but shared reads and
      // consuming its exact retry identity require available account proof.
      if (heldSend.attempt?.warning === NOTICE_SENT_STALE) return;
      retireNoticeResumeDrafts(userID, scope.chapterID);
      setAlreadyPosted(heldSend.alreadyPosted);
      setAudienceValue(defaultAudience); setNeedsChoice(false); setShowHeldBody(false);
      const consumed = forgetNoticeSend(sendOwner, heldSend.ticket);
      // Clear every observer's local fields, but notify only the ticket's
      // consuming instance. The async publisher already settled its resume ticket.
      setTitle(''); setBody(''); guideDraft.current.clear(); setNoticeLocale(language); setPending(null); setActionError(null);
      if (consumed) sent(!heldSend.alreadyPosted);
      return;
    }
    if (!visibleSend) return;
    setTitle(visibleSend.title); setBody(visibleSend.body); setNoticeLocale(visibleSend.locale);
    setAudienceValue(visibleSend.audience.value); setPending(visibleSend.attempt); setActionError(visibleSend.error); guideDraft.current.set(visibleSend.attempt?.guide ?? null);
    if (!visibleSend.busy && visibleSend.attempt === null) forgetNoticeSend(sendOwner, visibleSend.ticket);
  }, [heldSend, visibleSend, sendOwner, scopeConfirmed, freshAudience, changedOrganization, defaultAudience, language, sent, userID, scope.chapterID]);

  async function checkSent() {
    const generation = audienceGeneration.current;
    const proof = await checkBusinessContinuation(writer, () => audienceGeneration.current === generation
      && (!heldSend || noticeSendIsCurrent(heldSend)));
    if (proof === 'changed') return;
    if (proof === 'unavailable') { setCheckError('The notices could not be checked. Try again when your connection is available.'); return; }
    setCheckError(null);
    if (heldSend?.confirmed && heldSend.attempt?.warning === NOTICE_SENT_STALE) {
      retireNoticeResumeDrafts(userID, scope.chapterID);
      if (!forgetNoticeSend(sendOwner, heldSend.ticket)) return;
      setTitle(''); setBody(''); guideDraft.current.clear(); setPending(null); setActionError(null);
    }
    onSent();
  }

  function cancel() {
    if (busy) return;
    setCheckError(null);
    if (heldSend && !forgetNoticeSend(sendOwner, heldSend.ticket, true)) return;
    audienceGeneration.current += 1;
    retireNoticeResumeDrafts(userID, scope.chapterID);
    retireResumeDraft(resumeKey);
    written.current = null;
    setTitle(''); setBody(''); guideDraft.current.clear(); setNoticeLocale(language); setPending(null); setActionError(null);
  }

  async function send() {
    if (heldSend?.confirmed || pending?.warning === NOTICE_SENT_STALE) return;
    setCheckError(null);
    if (!scopeConfirmed || sending.current || busy || !audience || !freshAudience) return;
    // Only a new send is held for a long title; a retry resends its attempt unchanged.
    if (!heldSend && pending === null && titleOverLimit(title)) return;
    // A new send with a guide goes only from the review step, with a guide that passes its checks.
    if (!heldSend && pending === null && guide && (!reviewing || decisionGuideProblem(guide))) return;
    if (app.sampleHat || app.storeDemo || app.sharedDemoVisit) { setActionError(PRACTICE); setSends((count) => count + 1); return; }
    const generation = audienceGeneration.current;
    // Retry belongs to the first login too; a newly captured guard must never
    // authorize a previous login's operation. Capture before the UUID await.
    const login = heldSend?.login ?? { userID, isCurrent: app.captureAccountSessionGuard(userID || null) };
    const stillOwner = login.isCurrent;
    let attempt: PendingSend | null = pending;
    const work: NoticeResumeDraft = { ...draft, warning: null };
    const sendLifetime = beginNoticeSend(sendOwner, { title, body, locale: noticeLocale, postingRole: heldSend?.postingRole ?? scope.role, organizationID: app.organizationID }, audience, attempt, login);
    if (!sendLifetime) return;
    setSends((count) => count + 1);
    // Whether an EARLIER dispatched try left an unknown outcome, and whether
    // this try reached the publisher: possession of a key proves neither.
    const earlierUnknown = sendLifetime.outcomeUnknown;
    let dispatched = false;
    const ticket = writeResumeDraft(resumeKey, work, true);
    if (!heldSend && resumeKey && !ticket) { forgetNoticeSend(sendOwner, sendLifetime.ticket); return; }
    sending.current = true;
    setActionError(null);
    try {
      attempt ??= { title, body, locale: noticeLocale, operationKey: await newNoticeOperationKey(), guide: guide ? normalizeDecisionGuide(guide) : null };
      if (!stillOwner() || (!heldSend && ticket && !resumeDraftIsCurrent(ticket, true))) {
        const warning: NativeUiKey = 'The broadcast was not sent. Try again.';
        if (ticket && stillOwner()) settleResumeDraft(ticket, { ...work, attempt, warning });
        updateNoticeSend(sendLifetime, { attempt, busy: false, error: warning });
        return;
      }
      if (!noticeSendIsCurrent(sendLifetime)) return;
      dispatched = true;
      updateNoticeSend(sendLifetime, { attempt, outcomeUnknown: true });
      // A held retry keeps the original audience and guide, and cannot
      // substitute a broader grant for a coordinator's chapter permission.
      const outcome = await sendChapterBroadcast(writer, attempt.title, attempt.body, sendLifetime.audience, attempt.locale, attempt.operationKey, {
        chapterId: scope.chapterID, canPostOrganization,
        role: sendLifetime.postingRole === 'coordinator' ? 'coordinator' : scope.role,
        isCurrent: () => stillOwner() && noticeSendIsCurrent(sendLifetime) && audienceGeneration.current === generation,
      }, attempt.guide);
      if (!noticeSendIsCurrent(sendLifetime)) return;
      // Both holders settle before any stale-screen return. A retired resume
      // scope must not throw away an attempted send's acknowledgement or key.
      const acceptedAttempt = { ...attempt, warning: NOTICE_SENT_STALE };
      await settleBusinessWrite(writer, {
        current: () => noticeSendIsCurrent(sendLifetime),
        accepted: (proof) => {
          if (ticket) settleResumeDraft(ticket, proof === 'current' ? null : { ...work, attempt: acceptedAttempt, warning: NOTICE_SENT_STALE });
          updateNoticeSend(sendLifetime, { confirmed: true, alreadyPosted: outcome === 'already-posted', busy: true,
            attempt: proof === 'current' ? attempt : acceptedAttempt, error: proof === 'current' ? null : NOTICE_SENT_STALE });
        },
        stale: () => undefined,
      });
    } catch (nextError) {
      // A refusal proves only that THIS try did not publish. A never-dispatched
      // key whose first real try is refused stays known not sent.
      // Ledger 714: the writer's own refusal before sending, never a copied marker.
      const sessionRefused = nextError instanceof WriterSessionChanged && businessRpcProvenance(nextError) === null;
      const thisTryUnknown = dispatched && !sessionRefused && sendWasUncertain(nextError);
      const uncertain = attempt !== null && (earlierUnknown || thisTryUnknown);
      const warning = uncertain ? unconfirmedLine(nextError, attempt?.warning) : broadcastFailure(nextError);
      const failed: NoticeResumeDraft = { ...work, attempt: uncertain ? { ...attempt!, warning } : null, warning };
      const unavailable = nextError instanceof Error && 'code' in nextError && nextError.code === 'notice_audience_unavailable';
      const lost = unavailable && 'accessMissing' in nextError && nextError.accessMissing === true;
      const lookupFailed = unavailable && 'lookupFailed' in nextError && nextError.lookupFailed === true;
      if (!uncertain && unavailable && !lookupFailed) {
        failed.audienceValue = ''; failed.audience = undefined; failed.needsChoice = true;
      }
      if (ticket && stillOwner()) settleResumeDraft(ticket, lost && !uncertain ? null : failed);
      if (!uncertain) forgetNoticeSend(sendOwner, sendLifetime.ticket);
      else updateNoticeSend(sendLifetime, { attempt: failed.attempt, outcomeUnknown: true, error: warning, busy: false, retryError: earlierUnknown && !thisTryUnknown ? broadcastFailure(nextError) : null });
      if (!stillOwner()) return;
      if (audienceGeneration.current !== generation) return;
      setActionError(warning);
      if (!uncertain) setPending(null);
      if (unavailable) {
        if (lost || lookupFailed) {
          if (lost && !uncertain) {
            setTitle(''); setBody(''); guideDraft.current.clear(); setNeedsChoice(false); setAudienceValue('');
          }
          if (isReadRefusal(nextError)) setConcealed(true);
          setAudienceState({ status: lost ? 'lost' : isReadRefusal(nextError) ? 'refused' : 'failed', options: [] });
        } else if (!uncertain) {
          setNeedsChoice(true); setAudienceValue(''); setReviewing(false);
          setAudienceState({ status: 'ready', options: [] });
        } else setAudienceReload(value => value + 1);
      }
    } finally {
      updateNoticeSend(sendLifetime, { busy: false });
      sending.current = false;
    }
  }

  const role = heldSend?.postingRole;
  const postingHat = role === 'admin' || role === 'vp' || role === 'steward' || role === 'coordinator'
    ? catalogLabel(LIVE_STAFF_ROLE_LABELS[role]) : t('Your previous role');
  const heldAudience = heldSend ? audienceLabel(heldSend.audience) : '';
  // A retired resume ticket can prevent dispatch during the key await. Its
  // retained key is safe to retry, but no earlier publish needs confirmation:
  // the held send's own fact decides, never its error text.
  const neverSent = heldSend !== null && !heldSend.busy && !heldSend.outcomeUnknown;
  const heldSummary = heldSend?.confirmed ? t(NOTICE_SENT_STALE) : neverSent ? t('The broadcast was not sent. Try again.')
    : t('We could not confirm this notice was sent. You sent it as {hat} to {audience}. Check the notices you sent first.', { hat: postingHat, audience: heldAudience });
  const discardPrompt = t('Discard this notice? If it was already posted, it stays posted.');
  const discardActions = <>
    <Button label={t('Keep notice')} variant="secondary" onPress={() => setDiscarding(false)} />
    <Button label={t('Discard notice')} variant="danger" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={cancel} />
  </>;
  const discardConfirmation = discarding ? <Card>
    <Body>{discardPrompt}</Body>
    {discardActions}
  </Card> : null;
  if (!heldSend && (concealed || audienceStatus === 'lost')) return <Card>
    <Body accessibilityRole="alert">{t(audienceStatus === 'lost' ? 'This role can no longer post notices. Any unsent notice was cleared.' : 'Your notice audience could not be checked.')}</Body>
    <Button label={t('Reload audiences')} busy={audienceStatus === 'loading'} onPress={() => setAudienceReload(value => value + 1)} />
  </Card>;
  if (heldSend && (!scopeConfirmed || !freshAudience || changedOrganization)) return <>
    <StateMessage loading={audienceStatus === 'loading' && !changedOrganization} title={t('Checking your notice audience…')} body={audienceStatus !== 'loading' ? t('Your notice audience could not be checked.') : t('Getting the audiences this role can reach.')} />
    {scopeConfirmed ? <Button label={t('Reload audiences')} onPress={() => setAudienceReload(value => value + 1)} /> : null}
    <Button label={t('Discard')} variant="destructive" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setDiscarding(true)} />
    {discardConfirmation}
  </>;
  if (heldSend && !visibleSend) return <Card>
    {!heldSend.confirmed ? <Body>{neverSent ? t('The broadcast was not sent. Try again.') : t('Unconfirmed notice')}</Body> : null}
    <Body>{heldSend.title}</Body>
    <Body>{heldSummary}</Body>
    {showHeldBody ? <Body>{heldSend.body}</Body> : null}
    <Button label={showHeldBody ? t('Hide notice message') : t('Show notice message')} variant="secondary" onPress={() => setShowHeldBody(value => !value)} />
    {(role === 'admin' || role === 'vp' || role === 'steward' || role === 'coordinator') && role !== scope.role && app.staffRoleChoices?.includes(role)
      ? <Button label={t('Switch to {hat}', { hat: postingHat })} onPress={() => app.chooseStaffRole(role)} />
      : <Body>{chapterText(t("You can't send to {audience} with your current roles. Ask your campaign chair if this is wrong.")).replace('{audience}', () => heldAudience)}</Body>}
    <Button label={t('Reload audiences')} variant="secondary" onPress={() => setAudienceReload(value => value + 1)} />
    <Button label={t('Check the notices you sent')} variant="secondary" onPress={() => { void checkSent(); }} />
    {checkError ? <Body accessibilityRole="alert">{t(checkError)}</Body> : null}
    <Button label={t('Discard')} variant="destructive" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setDiscarding(true)} />
    {discardConfirmation}
  </Card>;
  const titleHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: NOTICE_TITLE_MAX });
  // Ledger 1762: a restored title over the limit stays whole until the person shortens it.
  const titleTooLong = !locked && titleOverLimit(title);
  const messageHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: NOTICE_MESSAGE_MAX });
  const guideProblem = guide ? decisionGuideProblem(guide) : null;
  const guideProblemText = guideProblem ? t(guideProblem.key, guideProblem.values) : null;
  const noticeHold = busy ? t('Wait for the current action to finish.') : locked ? t('Resolve the previous notice before making changes.') : t('The account or audience has not been verified yet.');
  const sendBlocked = !scopeConfirmed || busy || audienceState.status !== 'ready' || !audience || title.trim() === '' || body.trim() === '' || titleTooLong;
  const lockedFeedback = locked ? <>
    {heldSend ? <Body>{busy ? t('Sending…') : heldSummary}</Body> : null}
    {heldSend && !pending?.guide ? <Body muted>{t('This notice was sent without a guide. A guide can be added to a new notice once this one is confirmed or discarded.')}</Body> : null}
    {pending?.guide ? <Body>{t('This notice carries the decision guide “{title}”.', { title: pending.guide.title })}</Body> : null}
    {heldSend?.retryError ? <Body accessibilityRole="alert">{t('Not sent now: {reason}', { reason: t(heldSend.retryError) })}</Body> : null}
    {!busy && !heldSend?.confirmed ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(actionError ?? pending?.warning ?? UNCONFIRMED)}</Body> : null}
    {scopeConfirmed && sameOwner && checkError ? <Body accessibilityRole="alert">{t(checkError)}</Body> : null}
  </> : null;
  if (locked) return <Card>
    <Heading level={3} fitWords>{title}</Heading>
    {showHeldBody ? <Body>{body}</Body> : null}
    <Button label={showHeldBody ? t('Hide notice message') : t('Show notice message')} variant="secondary" onPress={() => setShowHeldBody(value => !value)} />

    {!reveal.docked ? <View ref={answerLine} collapsable={false} style={styles.form}>{lockedFeedback}</View> : null}
    <ActionsWithDock reveal={reveal} style={styles.actions} notice={discarding ? <Body>{discardPrompt}</Body> : lockedFeedback}>
      {discarding && reveal.docked ? discardActions : <>
        <Button label={t('Check the notices you sent')} variant="secondary" onPress={() => { void checkSent(); }} />
        {!heldSend?.confirmed ? <Button label={t('Send again')} busy={busy} disabled={!scopeConfirmed || busy || audienceState.status !== 'ready' || !audience}
          disabledReason={audienceState.status === 'failed' ? t('Your notice audience could not be checked.') : !scopeConfirmed || audienceState.status !== 'ready' ? t('Checking your notice audience…') : !audience ? t('Choose who receives this notice first.') : undefined} onPress={() => { void send(); }} /> : null}
        {!heldSend?.confirmed ? <Button label={t('Discard')} variant="destructive" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setDiscarding(true)} /> : null}
      </>}
    </ActionsWithDock>
    {!reveal.docked ? discardConfirmation : null}
  </Card>;
  const sendFailure = actionError ? t(actionError) : null;
  const dockNotice = sendFailure ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{sendFailure}</Body> : null;
  // #12802 (audit ios-admin-025, ios-vp-034): the form sits in a card, as the
  // Invitations form beside it does, instead of loose on the page.
  // UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816,
  // ios-steward-057; controller ruling, Dec 8): Broadcasts opened on the full
  // composer, ending in a disabled send, before the steward saw what was sent.
  // Where the screen asks for it, the composer waits behind New broadcast so
  // the sent list leads. It opens by itself whenever there is anything to
  // keep: a draft, an attempted or unconfirmed send, or a posted notice; and
  // while the audience is loading, missing or failed, so the reason shows.
  if (collapsible && !opened && audienceStatus === 'ready' && audienceOptions.length > 0 && !locked && !heldSend && !discarding && !alreadyPosted && !title && !body) {
    return <Button label={t('New broadcast')} onPress={() => setOpened(true)} />;
  }
  return (
    <Card>
      {alreadyPosted ? <Body>{t('This notice was already posted.')}</Body> : null}
      <Body muted>{t('Send a notice to the workers you can reach. Unread notices show on their Home.')}</Body>
      {audienceStatus === 'loading' ? <StateMessage loading skeletonRows={1} title={t('Checking notice audience')} body={t('Getting the audiences this role can reach.')} /> : null}
      {audienceStatus === 'failed' ? <Body muted>{t('Your notice audience could not be checked.')}</Body> : null}
      {audienceStatus === 'ready' && audienceOptions.length === 0 ? <Body muted>{chapterText(t('No notice audience is available for this role. Ask your campaign chair to check your unit assignment.'))}</Body> : null}
      {audienceOptions.length === 1 && audience ? <View style={[styles.audienceRow, { borderColor: theme.border }]}>
        <Body fitWords style={styles.audienceText}>{t('Audience: {name}', { name: audienceLabel(audience) })}</Body>
      </View> : null}
      {audienceOptions.ambiguousGroupNames?.length ? <View>
        <Body>{t('These groups are not offered because their names look alike, so a notice cannot reach the wrong one. Choose another audience.')}</Body>
        {audienceOptions.ambiguousGroupNames.map((name, index) => <Body key={index} fitWords>{name}</Body>)}
      </View> : null}
      {choiceRequired && audienceOptions.length > 0 ? <Body accessibilityRole="alert">{t('The audience you chose is no longer offered. Choose who receives this notice.')}</Body> : null}
      {audienceOptions.length > 1 || (audienceOptions.length === 1 && !audience) ? <View style={styles.actions} accessibilityRole="radiogroup" accessibilityLabel={t('Who receives it')}>{audienceOptions.map((option) => (
        <Button fitWords keepPill key={option.value} label={audienceLabel(option)} selected={option.value === audienceValue} variant={option.value === audienceValue ? 'primary' : 'secondary'} disabled={frozen} disabledReason={noticeHold} onPress={() => change({ audienceValue: option.value, audience: option, needsChoice: false })} />
      ))}</View> : null}
      {audienceStatus !== 'loading' && audienceOptions.length === 0 ? <Button label={t('Reload audiences')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setAudienceReload((value) => value + 1)} /> : null}
      <View {...reveal.block} style={styles.form}>
        <Body>{t('Title')}</Body>
        <TextInput
          {...reveal.fieldFor('title')}
          accessibilityLabel={t('Broadcast title')}
          accessibilityHint={titleHint}
          value={title}
          onChangeText={(value) => change({ title: clampNoticeTitleInput(value, latestWork.current.title) })}
          // #12809 (android-admin-266, android-vp-248): an example, not the
          // label again; the message field has its label and limit only.
          placeholder={t('For example, {value}', { value: t('Meeting moved to Thursday') })}
          placeholderTextColor={theme.quietForeground}
          keyboardAppearance={theme.appearance}
          editable={!frozen}
          style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
        />
        <Body muted>{titleHint}</Body>
        <LengthCounter value={title} max={NOTICE_TITLE_MAX} codePoints />
        <Body>{t('Message')}</Body>
        <TextInput
          {...reveal.fieldFor('message')}
          accessibilityLabel={t('Broadcast message')}
          accessibilityHint={messageHint}
          value={body}
          onChangeText={(value) => change({ body: value })}
          keyboardAppearance={theme.appearance}
          multiline
          maxLength={NOTICE_MESSAGE_MAX}
          editable={!frozen}
          style={[styles.input, styles.message, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
        />
        <Body muted>{messageHint}</Body>
        <LengthCounter value={body} max={NOTICE_MESSAGE_MAX} />
        <Body>{t('Notice language')}</Body>
        <View style={styles.actions} accessibilityRole="radiogroup" accessibilityLabel={t('Notice language')}>
          {NOTICE_LANGUAGES.map(([value, label]) => (
            <Button key={value} label={label} selected={noticeLocale === value} variant={noticeLocale === value ? 'primary' : 'secondary'} disabled={frozen} disabledReason={noticeHold} onPress={() => change({ locale: value })} />
          ))}
        </View>
        {/* #14696: a decision guide goes with the notice. Members read it as a Timeline or walk it
            one step at a time; it asks them for nothing. While a send is unconfirmed the draft key
            holds, and so does its guide: the server keeps separate receipts for guided and plain
            notices, so adding, changing or removing the guide then could post the notice twice. */}
        <Body>{t('Decision guide')}</Body>
        {guide ? <View style={[styles.guideBox, { borderColor: theme.border }]}>
          <Body>{guide.title.trim() || t('Untitled guide')}</Body>
          <Body muted>{t('{count} of {max} steps used.', { count: countGuideNodes(guide.steps), max: DECISION_GUIDE_LIMITS.nodes })}</Body>
          {guideProblemText ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t('To send it: {fix}', { fix: guideProblemText })}</Body> : null}
          <Button label={t('Edit guide')} variant="secondary" focusRef={guideButton} disabled={frozen} disabledReason={t('Wait for the current action to finish.')} onPress={openGuideEditor} />
        </View> : <>
          <Body muted>{t('Optional. Add a guide that walks workers through a decision. It never asks them to answer.')}</Body>
          <Button label={t('Add a decision guide')} variant="secondary" focusRef={guideButton} disabled={frozen} disabledReason={t('Wait for the current action to finish.')}
            onPress={() => { change({ guide: newDecisionGuide() }); openGuideEditor(); }} />
        </>}
        {guide ? <DecisionGuideEditorSheet key={guideEditorOpens} open={guideEditor} guide={guide} startPath={guideProblem?.path}
          onChange={(next) => change({ guide: next })}
          onRemove={() => { setGuideEditor(false); change({ guide: null }); }}
          onClose={() => setGuideEditor(false)} returnFocusRef={guideButton} /> : null}
        {reviewing && guide && audience ? <View style={[styles.guideBox, { borderColor: theme.primary }]}>
          <Heading level={3}>{t('Review before sending')}</Heading>
          <Body fitWords>{t('Audience: {name}', { name: audienceLabel(audience) })}</Body>
          <Body>{t('Title: {title}', { title: title.trim() })}</Body>
          <Body muted>{body.trim()}</Body>
          <Body>{t('Decision guide: {title}', { title: guide.title.trim() })}</Body>
          <Body muted>{t('Workers who can read this notice can open the guide. It never asks them for an answer and records nothing.')}</Body>
          <DecisionGuideButton guide={normalizeDecisionGuide(guide)} />
          <Button label={t('Keep editing')} variant="secondary" onPress={() => setReviewing(false)} />
        </View> : null}
          <ActionsWithDock reveal={reveal} notice={dockNotice}>
            {guide && !reviewing ? <Button label={t('Review notice and guide')} disabled={sendBlocked || guideProblemText !== null}
              disabledReason={guideProblemText !== null && !sendBlocked ? t('To send it: {fix}', { fix: guideProblemText }) : scopeConfirmed && audienceState.status === 'ready' && audience ? titleTooLong && title.trim() !== '' && body.trim() !== '' ? t('Shorten the title to {max} characters to send.', { max: NOTICE_TITLE_MAX }) : t('A broadcast needs a title and a message.') : undefined}
              onPress={() => setReviewing(true)} /> :
            <Button label={audience?.kind === 'unit' ? t('Send unit notice') : audience?.kind === 'committee' ? t('Send committee notice') : t('Send notice')} busy={busy} disabled={!scopeConfirmed || busy || audienceState.status !== 'ready' || !audience || title.trim() === '' || body.trim() === '' || titleTooLong}
              disabledReason={scopeConfirmed && audienceState.status === 'ready' && audience ? titleTooLong && title.trim() !== '' && body.trim() !== '' ? t('Shorten the title to {max} characters to send.', { max: NOTICE_TITLE_MAX }) : t('A broadcast needs a title and a message.') : undefined} onPress={() => { void send(); }} />}
            {reveal.docked && sendFailure && actionError !== PRACTICE ? <Button label={t('Try again')} variant="secondary" onPress={dismissFailure} /> : null}
          </ActionsWithDock>
          {!reveal.docked && sendFailure ? <View ref={answerLine} collapsable={false}>
            {actionError === PRACTICE ? <Notice>{sendFailure}</Notice> : <Failure message={sendFailure} onRetry={dismissFailure} />}
          </View> : null}
      </View>
    </Card>
  );
}

function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  return (
    <Card>
      <Body style={{ color: theme.destructive }}>{message}</Body>
      <Button label={t('Try again')} variant="secondary" onPress={onRetry} />
    </Card>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  audienceRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  audienceText: { flex: 1, flexShrink: 1, minWidth: 0 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
  message: { minHeight: 120, textAlignVertical: 'top' },
  guideBox: { borderWidth: 1, borderRadius: radii.md, padding: spacing.md, gap: spacing.sm },
});
