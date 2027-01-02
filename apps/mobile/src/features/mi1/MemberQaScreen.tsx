import { contentLanguageCopy } from '../../lib/contentLanguage';
import { useBusinessDraftState } from '../../lib/useBusinessDraftState';
import { KeptWordsLine, SavedWorkWaiting, keptWordsHint } from '../../components/SavedWorkCheckFailed';
import { defineRetainedSurface, useRetainedDraft, useSavedWorkFailure, type Held } from '../../lib/retainedDraft';
import {
  readRetainedDraft,
  retainedDraftKey,
  retainedDraftScopeIsActive,
  retireRetainedDraft,
  settleRetainedDraft,
  subscribeResumeDrafts,
  useRetainedDraftKey,
  writeRetainedDraft,
} from '../../lib/resumeDraftHolder';
import { useSentWords } from '../../lib/keptWords';
import { useUnansweredSends, type UnansweredSend } from '../../lib/unansweredSends';
import { UnansweredWords } from '../../components/UnansweredWords';
import { needsStepUp } from '../../lib/sessionRestriction';
import { provesNothingSaved } from '../../lib/typedTextStore';
import { useApp } from '../../state/AppProvider';
import * as Crypto from 'expo-crypto';
import { useIsFocused, useNavigation } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Text, TextInput } from '../../components/Text';

import { LengthCounter } from '../../components/LengthCounter';
import { ActionsWithDock } from '../../components/KeyboardActionDock';
import { useScreenKeyboardRevealBlocks } from '../../components/keyboardRevealBlocks';
import { BottomSheet } from '../../components/BottomSheet';
import { DisplaySheet } from '../../components/DisplaySheet';
import type { DisplaySpec } from '../../lib/displaySettings';
import { StatusPill } from '../../components/StatusPill';
import { qaStatusTone } from '../../lib/qaStatusTone';
import { ContextualPulseCard, useNativeContextualPulse } from '../ContextualPulseCard';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage, Group, GroupRow } from '../../components/ui';
import {
  canAcceptQaAnswer,
  canAskQaQuestion,
  canOfficialReplyOnQa,
  canSeeOfficerQaQueue,
  createQaRpcAdapter,
  QA_MAX_BODY_LENGTH,
  QA_MAX_SEARCH_LENGTH,
  QA_MAX_TITLE_LENGTH,
  QA_MIN_BODY_LENGTH,
  QA_MIN_TITLE_LENGTH,
  qaCountKey,
  qaFailureText,
  qaLengthHint,
  qaLengthMet,
  qaQuestionStatusLabel,
  qaText,
  isQaChapterRequired,
  QA_REMOVAL_REASON_LIMIT,
  qaRemovalReason,
  requireActiveQaMember,
  toQaActor,
  memberQaPreviewState,
  type NativeQaActor,
} from '../../lib/mi1QaShared';
import { haptics } from '../../services/haptics';
import { useAccessibilityAnnouncementQueue } from '../../lib/announce';
import { useScreenBackInterceptor } from '../../lib/screenBack';
import { getSupabaseClient } from '../../services/supabase';
import { bindBusinessApi } from '../../services/businessWriters';
import { useBusinessRequests, useBusinessWriter, useBusinessState, useBusinessSubjectState, useBusinessRequestOwner } from '../../lib/useBusinessWriter';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation, settleBusinessWrite } from '../../lib/businessWriteContinuation';
import { useTheme } from '../../theme/ThemeProvider';
import { mi1Styles as styles } from './mi1Styles';
import { nativeUiText, type NativeUiKey } from '../../lib/nativeUiCopy';
import { NoChapterYetMessage } from '../NoChapterYet';
import { compareCodeUnits } from '../../lib/compareText';
import { useSessionViewerTimeZone } from '../../lib/useSessionViewerTimeZone';
import { useNativeUi } from '../../lib/useNativeUi';
import { parseDatabaseTimestamp } from '../../lib/evidenceTimestamp';
import { formatZoneInstant } from '../../../../../src/lib/zoneTime.js';
import { mobileRegionalLocale } from '../../lib/organizationRegionalFormats';

type QaSort = 'newest' | 'votes' | 'unanswered';
type QaStatus = 'all' | 'open' | 'replied' | 'accepted';
type ArchiveKind = 'question' | 'reply';
type ArchiveCursor = { before: string; id: string };
type ArchivedRow = { id: string; title?: string; questionId?: string; questionTitle?: string; excerpt?: string };
const qaDisplaySpec: DisplaySpec<'list', 'none', QaSort, never> = {
  views: ['list'], groupings: ['none'], orderings: ['newest', 'votes', 'unanswered'], properties: [], hasDone: false,
  defaults: { view: 'list', grouping: 'none', ordering: 'newest', showDone: true, properties: [] },
};

type QaReply = {
  id: string;
  kind: 'official' | 'follow_up';
  body: string;
  accepted: boolean;
  upvoteCount: number;
  votedByMe: boolean;
  authorDisplayName: string;
  createdAt?: string | null;
  // #13844: the author's own removed reply comes back as a notice.
  authoredByMe?: boolean;
  deletedAt?: string | null;
  removedAt?: string | null;
  removalReason?: string;
};

type QaQuestion = {
  id: string;
  organizationId: string;
  chapterId: string;
  title: string;
  body: string;
  status: 'open' | 'replied' | 'accepted' | 'removed';
  authoredByMe?: boolean;
  // #13844: a removed question reaches only its author, as a notice.
  removedAt?: string | null;
  removalReason?: string;
  acceptedReplyId: string | null;
  upvoteCount: number;
  votedByMe: boolean;
  authorDisplayName: string;
  createdAt: string;
  updatedAt: string;
  replyCount: number;
  officialReplyCount: number;
  replies: QaReply[];
};

function rowsFrom(value: unknown): QaQuestion[] {
  return Array.isArray(value) ? value as QaQuestion[] : [];
}

type QaQueuePage = {
  questions: QaQuestion[];
  nextAfterCreatedAt: string | null;
  nextAfterId: string | null;
};

function queuePageFrom(value: unknown): QaQueuePage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { questions: [], nextAfterCreatedAt: null, nextAfterId: null };
  }
  const page = value as Record<string, unknown>;
  return {
    questions: rowsFrom(page.questions),
    nextAfterCreatedAt: typeof page.nextAfterCreatedAt === 'string' ? page.nextAfterCreatedAt : null,
    nextAfterId: typeof page.nextAfterId === 'string' ? page.nextAfterId : null,
  };
}

// #9460: say once, politely, when a typed field reaches its minimum; never per keystroke.
function useLengthMetAnnouncement(hint: string, value: string, message: string, announce: (message: string) => () => void) {
  const met = hint === '' && value.trim() !== '';
  const previous = useRef(met);
  useEffect(() => {
    const was = previous.current;
    previous.current = met;
    return met && !was ? announce(message) : undefined;
  }, [met, message, announce]);
}

type QaRemovalRecord = { id: string; removedAt?: string | null; removalReason?: string };

// #13844: in place of the author's removed post: who removed it, when (in the
// reader's group zone), and the reason. Other readers no longer see the post.
function QaRemovalNotice({ record, language, formatMoment }: { record: QaRemovalRecord; language: 'en' | 'es'; formatMoment: (value: unknown) => string | null }) {
  const t = nativeUiText(language);
  const when = formatMoment(record.removedAt);
  return <Card testID="qa-removal-notice">
    <Heading level={3}>{t('Removed by an officer')}</Heading>
    {when ? <Body muted>{when}</Body> : null}
    {record.removalReason ? <Body>{record.removalReason}</Body> : null}
  </Card>;
}

type UnconfirmedQaReply = {
  kind: 'official' | 'follow_up';
  body: string;
  knownReplyIds: readonly string[];
};

function replyLandedInQuestion(question: QaQuestion, pending: UnconfirmedQaReply): boolean {
  return question.replies.some((item) =>
    !item.deletedAt
    && !item.removedAt
    && item.kind === pending.kind
    && item.body.trim() === pending.body
    && !pending.knownReplyIds.includes(item.id)
    && item.authoredByMe !== false,
  );
}

const qaAskSurface = defineRetainedSurface<Held<{ title: string; body: string }>>('member-qa-ask');
// Record 17130: a question that was never answered, after the page was left. Its
// key goes with the words, so asked again it is stored once.
type SentQuestion = { title: string; body: string; operation: string; key: string };
const qaUnansweredAskSurface = defineRetainedSurface<readonly UnansweredSend<SentQuestion>[]>('member-qa-unanswered-ask');
const qaReplySurface = defineRetainedSurface<Held<{ body: string }>>('member-qa-reply');
const qaUnconfirmedReplySurface = defineRetainedSurface<readonly UnconfirmedQaReply[]>('member-qa-unconfirmed-reply');
const qaRemovalSurface = defineRetainedSurface<Held<{ reason: string }>>('member-qa-removal');
const QA_STATUS_CHOICES: readonly QaStatus[] = ['all', 'open', 'replied', 'accepted'];
const EMPTY_QA_ASK = { title: '', body: '' };
const EMPTY_QA_REPLY = { body: '' };
const EMPTY_QA_REMOVAL = { reason: '' };

// #13844: an officer's Remove opens a written reason the author will read;
// Confirm removal waits for a reason the server accepts and says why.
function QaRemovalControl({ language, kind, subject, draftScope, busy, reveal, failure, onConfirm }: {
  language: 'en' | 'es'; kind: 'question' | 'reply'; subject: string; draftScope: string; busy: boolean;
  reveal: ReturnType<ReturnType<typeof useScreenKeyboardRevealBlocks>['block']>;
  failure?: ReactNode;
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  const theme = useTheme();
  const t = nativeUiText(language);
  const [open, setOpen] = useBusinessDraftState(false, `qa-removal-open:${subject}`);
  const reasonDraft = useRetainedDraft({
    surface: qaRemovalSurface,
    item: JSON.stringify([draftScope, kind, subject]),
    empty: EMPTY_QA_REMOVAL,
    fresh: true,
    scope: 'organization',
  });
  const reason = reasonDraft.value.reason;
  const setReason = (next: string) => reasonDraft.set({ reason: next });
  const ready = qaRemovalReason(reason);
  // A removal without a clear answer says so itself.
  const waits = reason !== '' && !busy && !failure;
  const reasonCount = [...reason.trim().replace(/\s+/gu, ' ')].length;
  const { regionalFormats } = useNativeUi();
  const limit = new Intl.NumberFormat(mobileRegionalLocale(language, regionalFormats)).format(QA_REMOVAL_REASON_LIMIT);
  const hint = t('The author will see the reason. Removal cannot be undone.');
  if (!reasonDraft.shown) return null;
  if (!open && reason === '') {
    return <Button label={t(kind === 'reply' ? 'Remove reply' : 'Remove question')} variant="danger" busy={busy} onPress={() => setOpen(true)} />;
  }
  return <View {...reveal.block} style={styles.stack}>
    <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{t('Reason for removal')}</Text>
    <Body muted>{hint}</Body>
    <TextInput
      {...reveal.field}
      accessibilityLabel={t('Reason for removal')}
      accessibilityHint={keptWordsHint(t, waits && 'send', hint)}
      multiline
      keyboardAppearance={theme.appearance}
      selectionColor={theme.primary}
      value={reason}
      editable={!busy}
      onChangeText={setReason}
      placeholderTextColor={theme.quietForeground}
      style={[styles.input, styles.multiline, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
    />
    <Body muted>{t('{count} of {max} characters', { count: reasonCount, max: QA_REMOVAL_REASON_LIMIT })}</Body>
    <KeptWordsLine kept={waits && 'send'} />
    {!reveal.docked && failure}
    <ActionsWithDock reveal={reveal} notice={failure}>
      <Button label={t('Confirm removal')} variant="danger" busy={busy} disabled={ready === null}
        disabledReason={t('Enter a written reason of up to {limit} characters.', { limit })}
        onPress={() => { if (ready !== null) void onConfirm(ready).then((removed) => { if (removed) { setOpen(false); reasonDraft.discard(); } }); }} />
      <Button label={t('Cancel')} variant="secondary" busy={busy} onPress={() => { setOpen(false); reasonDraft.discard(); }} />
    </ActionsWithDock>
  </View>;
}

// #14158 (A5): onOpenRetaliationGuide opens the rights guide's retaliation
// guide. The caller passes it only for an organization in the United States,
// where the built-in guides exist; with null, the Ask and follow-up cards show
// no line about it.
export function MemberQaScreen({ actor, language = 'en', live = false, onOpenRetaliationGuide = null }: { actor: NativeQaActor; language?: 'en' | 'es'; live?: boolean; onOpenRetaliationGuide?: (() => void) | null }) {
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer);
  const confirmedOwner = useBusinessRequestOwner();
  const theme = useTheme();
  const { viewerZone } = useSessionViewerTimeZone();
  const { regionalFormats } = useNativeUi();
  // #13846: one shared, zone-labelled format on the list, queue and detail.
  // The reader's delivered unit clock wins over chapter/organization clocks;
  // missing legacy timestamps stay absent rather than becoming invented dates.
  const postedDate = (value: unknown): string => formatZoneInstant(parseDatabaseTimestamp(value), language, viewerZone, regionalFormats) ?? '';
  const postedAt = (value: unknown) => {
    const text = postedDate(value);
    return text ? <Body muted>{text}</Body> : null;
  };
  const qaActor = useMemo(() => toQaActor(actor), [actor]);
  const membership = requireActiveQaMember(qaActor);
  const officer: boolean = canSeeOfficerQaQueue(qaActor);
  // #13844: removal times on the same zone-labelled clock as the posted dates.
  const formatMoment = (value: unknown): string | null => postedDate(value) || null;
  const client = live ? getSupabaseClient() : null;
  const qa = useMemo(() => client ? bindBusinessApi(client, writer, createQaRpcAdapter, ['list_member_qa_questions', 'get_member_qa_question', 'search_member_qa_history', 'list_member_qa_officer_queue', 'list_my_archived_member_qa_questions', 'list_my_archived_member_qa_replies']) : createQaRpcAdapter(null), [client, writer]);
  const [questions, setQuestions] = useBusinessDraftState<QaQuestion[]>([], confirmedOwner.workspace);
  const [acceptedWrite, setAcceptedWrite] = useBusinessSubjectState<{ value: unknown; operation: string | null } | null>(confirmedOwner.workspace, null);
  const [queue, setQueue] = useBusinessDraftState<QaQuestion[]>([], confirmedOwner.workspace);
  const [queueCursor, setQueueCursor] = useBusinessDraftState<{ afterCreatedAt: string; afterId: string } | null>(null, confirmedOwner.workspace);
  // #9941 (carved from #9465): the officer queue read failed, so its empty
  // sentence would be false; the card says the questions could not be loaded.
  const [queueFailed, setQueueFailed] = useBusinessDraftState(false, confirmedOwner.workspace);
  // The member list may have loaded; only the waiting questions failed.
  const queueUnavailable: string = nativeUiText(language)('The waiting questions could not be loaded.');
  const queueRetry: string = qaText(language, 'retry');
  // #14665 area 4: the website queue's help line and its rows' Waiting chip.
  const queueQuestions: string = qaText(language, 'title');
  const queueReply: string = qaText(language, 'replyOfficial');
  const queueHelp = nativeUiText(language)('When a worker asks a question in {questions}, answer it here in the {reply} field.', { questions: queueQuestions, reply: queueReply });
  const queueWaiting: string = qaText(language, 'waiting');
  const sendReplyLabel: string = qaText(language, 'sendReply');
  const postQuestionLabel: string = qaText(language, 'post');
  const [selected, setSelected] = useBusinessDraftState<QaQuestion | null>(null, confirmedOwner.workspace);
  // REQ-UG-CONTEXTUAL-PULSE-PRODUCT-TRIGGERS-20261001: a question's detail
  // is a quick-check reading screen (live sessions only).
  const pulse = useNativeContextualPulse('qa.detail', live && Boolean(selected?.id), selected?.id ?? '');
  const app = useApp();
  const qaDraftScope = JSON.stringify([qaActor.organizationId ?? null, qaActor.chapterId ?? null, actor.selectedHat ?? null, app.chosenStaffRole ?? null]);
  const askKey = useRetainedDraftKey(app, qaAskSurface, qaDraftScope, 'organization');
  const askDraft = useRetainedDraft({
    surface: qaAskSurface,
    item: qaDraftScope,
    empty: EMPTY_QA_ASK,
    fresh: true,
    scope: 'organization',
  });
  const replyItem = JSON.stringify([qaDraftScope, selected?.id ?? 'none']);
  const replyKey = useRetainedDraftKey(app, qaReplySurface, replyItem, 'organization');
  const replyUnconfirmedKey = useRetainedDraftKey(app, qaUnconfirmedReplySurface, replyItem, 'organization');
  const draftLookup = useRef({ app, scope: qaDraftScope, userId: actor.userId ?? '', workspace: confirmedOwner.workspace ?? '' });
  draftLookup.current = { app, scope: qaDraftScope, userId: actor.userId ?? '', workspace: confirmedOwner.workspace ?? '' };
  const replyDraft = useRetainedDraft({
    surface: qaReplySurface,
    item: replyItem,
    empty: EMPTY_QA_REPLY,
    fresh: selected !== null,
    scope: 'organization',
  });
  const unconfirmedReplySnapshot = useCallback(
    () => (retainedDraftScopeIsActive(replyUnconfirmedKey) ? readRetainedDraft(replyUnconfirmedKey)?.value ?? null : null),
    [replyUnconfirmedKey],
  );
  const unconfirmedReplies = useSyncExternalStore(subscribeResumeDrafts, unconfirmedReplySnapshot, (): readonly UnconfirmedQaReply[] | null => null);
  const unconfirmedReply = unconfirmedReplies !== null && unconfirmedReplies.length > 0;
  // Said once for the question, the reply and the removals: each leaves its
  // fields out meanwhile, because words typed then could not be kept.
  const savedWorkFailure = useSavedWorkFailure('organization');
  const savedWorkNotice = savedWorkFailure ? <Card><SavedWorkWaiting failure={savedWorkFailure} /></Card> : null;
  const title = askDraft.value.title;
  const body = askDraft.value.body;
  const reply = replyDraft.value.body;
  const setTitle = useCallback((next: string) => askDraft.set({ title: next }), [askDraft]);
  const setBody = useCallback((next: string) => askDraft.set({ body: next }), [askDraft]);
  const setReply = useCallback((next: string) => replyDraft.set({ body: next }), [replyDraft]);
  const errorTarget = useRef<string | null>(null);
  const sendAskWords = useSentWords(askKey);
  const asks = useUnansweredSends(qaUnansweredAskSurface, qaDraftScope, 'organization');
  const askOperation = `ask:${JSON.stringify([title.trim(), body.trim()])}`;
  const lostAsk = asks.unanswered[0] ?? null;
  const sendAsk = <R extends { ok: boolean }>(work: () => Promise<R>, refused: { answer: (answer: R) => boolean }) => {
    const again = asks.unanswered.find((row) => row.sent.operation === askOperation) ?? null;
    // The same words can be under way twice, with one key: one yes ends both.
    const same = [...asks.unanswered, ...asks.sending].filter((row) => row.sent.operation === askOperation);
    return asks.during(asks.entryFor({ title, body, operation: askOperation, key: idempotencyKey(askOperation) }, again), () => sendAskWords(work, refused),
      { answer: (answer) => {
        if (!answer.ok) return refused.answer(answer) ? 'refused' : 'unanswered';
        for (const row of same) asks.forget(row.id);
        return 'saved';
      } }, again);
  };
  const rawSendReplyWords = useSentWords(replyKey);
  const sendReplyWords = <R extends { ok: boolean }>(
    work: () => Promise<R>,
    refused: { answer?: (answer: R) => boolean; error?: (error: unknown) => boolean } = {},
  ): Promise<R> => {
    const currentSelected = selected;
    const unconfirmedKey = replyUnconfirmedKey;
    const submittedBody = reply.trim();
    const submittedKind: 'official' | 'follow_up' = currentSelected && canOfficialReplyOnQa(qaActor, currentSelected) ? 'official' : 'follow_up';
    const knownReplyIds = currentSelected ? currentSelected.replies.map((item) => item.id) : [];
    const previousUnconfirmed = unconfirmedKey ? readRetainedDraft(unconfirmedKey)?.value ?? null : null;
    const nextUnconfirmed: readonly UnconfirmedQaReply[] = [
      ...(previousUnconfirmed ?? []),
      { kind: submittedKind, body: submittedBody, knownReplyIds },
    ];
    const pendingMark = currentSelected && unconfirmedKey && submittedBody
      ? writeRetainedDraft(unconfirmedKey, nextUnconfirmed)
      : null;
    const clearThisMark = () => {
      if (pendingMark) settleRetainedDraft(pendingMark, previousUnconfirmed);
    };
    return rawSendReplyWords(async () => {
      try {
        const answer = await work();
        if (answer.ok || refused.answer?.(answer)) {
          clearThisMark();
        }
        return answer;
      } catch (caught) {
        if (needsStepUp(caught) || provesNothingSaved(caught) || refused.error?.(caught)) {
          clearThisMark();
        }
        throw caught;
      }
    }, refused);
  };
  const askWaits = sendAskWords.waiting();
  const replyWaits = rawSendReplyWords.waiting();
  const qaWriteUnconfirmed: string = qaText(language, 'writeUnconfirmed');
  const provesNotPosted = { answer: (result: { ok: boolean }) => !result.ok && qaFailureText(language, result, null, 'writeUnconfirmed') !== qaWriteUnconfirmed };
  // #9460: what each field still needs, under it and as its spoken hint.
  const titleHint = qaLengthHint(language, title, QA_MIN_TITLE_LENGTH);
  const titleCapHint = nativeUiText(language)('Up to {count} characters. Pasted text beyond the limit is cut.', { count: QA_MAX_TITLE_LENGTH });
  const bodyHint = qaLengthHint(language, body, QA_MIN_BODY_LENGTH);
  const bodyCapHint = nativeUiText(language)('Up to {count} characters. Pasted text beyond the limit is cut.', { count: QA_MAX_BODY_LENGTH });
  const replyHint = qaLengthHint(language, reply, QA_MIN_BODY_LENGTH);
  // #13797: who reads a question or a reply, said on the Ask and reply cards
  // before Post, word for word the website's sentence ("visibility.qa" in
  // src/lib/i18n/messageVisibility.js, pinned by MemberQaAudience.screen.test).
  // It is carried in the native catalogue: the web visibility catalogue would
  // push the apps past their shared-register budget (scripts/lib/mobile-import-graph.mjs).
  const audience = nativeUiText(language)("Questions and replies in Q&A: everyone in your campaign and your organization's officers can read them, shown with your first name and last initial.");
  // #14158: the website's two lines, word for word (qaProtection.* in
  // src/lib/i18n/locales/en/voice.js), under the who-reads line.
  const protection = onOpenRetaliationGuide ? <>
    <Body muted>{nativeUiText(language)('The rights guide is general information, not legal advice.')}</Body>
    <Button label={nativeUiText(language)('Read what the rights guide says about retaliation')} variant="quiet" onPress={onOpenRetaliationGuide} />
  </> : null;
  // Record 11071: iOS lifts only a focused field above the keyboard. The search,
  // question and reply fields each lift their button with them; each limit
  // line sits above its field, read before typing, so the lifted block stays
  // short enough to fit; a button the lift cannot clear docks on the keyboard
  // (#11096). This component renders the Screen, so the relay goes
  // inside each Screen that holds one of these fields (#11076).
  const qaReveal = useScreenKeyboardRevealBlocks();
  const searchReveal = qaReveal.block('search', { dock: true });
  const questionReveal = qaReveal.block('question', { dock: true });
  const replyReveal = qaReveal.block('reply', { dock: true });
  const [query, setQuery] = useBusinessDraftState('', confirmedOwner.workspace);
  const [sort, setSort] = useBusinessDraftState<QaSort>('newest', confirmedOwner.workspace);
  const [status, setStatus] = useBusinessDraftState<QaStatus>('all', confirmedOwner.workspace);
  const [displayOpen, setDisplayOpen] = useBusinessDraftState(false, confirmedOwner.workspace);
  const [statusOpen, setStatusOpen] = useBusinessDraftState(false, confirmedOwner.workspace);
  const [archiveKind, setArchiveKind] = useBusinessDraftState<ArchiveKind | null>(null, confirmedOwner.workspace);
  const [archivedRows, setArchivedRows] = useBusinessDraftState<ArchivedRow[]>([], confirmedOwner.workspace);
  const [archiveCursor, setArchiveCursor] = useBusinessDraftState<ArchiveCursor | null>(null, confirmedOwner.workspace);
  const [archiveFailed, setArchiveFailed] = useBusinessDraftState<{ cursor: ArchiveCursor | null } | null>(null, confirmedOwner.workspace);
  const [archiveLoading, setArchiveLoading] = useBusinessDraftState(false, confirmedOwner.workspace);
  const [archiveError, setArchiveError] = useBusinessDraftState<string | null>(null, confirmedOwner.workspace);
  const [archiveConfirm, setArchiveConfirm] = useBusinessDraftState<{ kind: ArchiveKind; id: string } | null>(null, confirmedOwner.workspace);
  const archiveRequest = useRef(0);
  const displayButton = useRef<View>(null);

  const [loading, setLoading] = useBusinessDraftState(false, confirmedOwner.workspace);
  const [busy, setBusy] = useBusinessState(false);
  // #12782: Search shows busy only for a search the person started. The page's
  // own first load is shown by the page's refresh indicator, not by a spinner
  // inside a button nobody pressed.
  const [searchStarted, setSearchStarted] = useBusinessState(false);
  useEffect(() => { if (!loading) setSearchStarted(false); }, [loading, setSearchStarted]);
  const [control] = useBusinessState(() => ({ current: false }));
  const [error, setError] = useBusinessDraftState<string | null>(null, confirmedOwner.workspace);
  const [notice, setNotice] = useBusinessDraftState<string | null>(null, confirmedOwner.workspace);
  const [noticeVersion, setNoticeVersion] = useBusinessDraftState(0, confirmedOwner.workspace);
  const [errorVersion, setErrorVersion] = useBusinessDraftState(0, confirmedOwner.workspace);
  const queueAnnouncement = useAccessibilityAnnouncementQueue(
    `member-qa:${actor.userId ?? ''}:${actor.organizationId ?? ''}:${actor.chapterId ?? ''}:${actor.selectedHat ?? ''}:${actor.mfaSatisfied}:${language}`,
  );
  const latestRead = useRef({ query, sort, status, questionId: selected?.id ?? null });
  useLayoutEffect(() => { latestRead.current = { query, sort, status, questionId: selected?.id ?? null }; }, [query, sort, status, selected?.id]);
  const mounted = useRef(true);
  const loadRequest = useRef(0);
  const [idempotencyKeys] = useBusinessState(() => ({ current: new Map<string, string>() }));

  const closeQuestion = useCallback(() => {
    // The list is already loaded. A late response must not reopen the question.
    loadRequest.current += 1;
    latestRead.current = { ...latestRead.current, questionId: null };
    errorTarget.current = null;
    setLoading(false);
    setNotice(null);
    setError(null);
    setSelected(null);
    return true;
  }, [setLoading, setNotice, setError, setSelected]);
  const isFocused = useIsFocused();
  const navigation = useNavigation<{ setOptions: (options: { gestureEnabled: boolean }) => void }>();
  const questionOwnsBack = Boolean(isFocused && live && membership.ok && client && selected);
  useScreenBackInterceptor(questionOwnsBack ? closeQuestion : null);
  useEffect(() => {
    // iOS's stack swipe cannot run the list/detail interceptor.
    if (!questionOwnsBack || Platform.OS !== 'ios') return undefined;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [navigation, questionOwnsBack]);

  function idempotencyKey(operation: string) {
    const key = `${actor.userId ?? ''}|${confirmedOwner.workspace ?? ''}|${operation}`;
    const retained = idempotencyKeys.current.get(key);
    if (retained) return retained;
    const created = [...asks.unanswered, ...asks.sending].find((row) => row.sent.operation === operation)?.sent.key ?? Crypto.randomUUID();
    idempotencyKeys.current.set(key, created);
    return created;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      loadRequest.current += 1;
    };
  }, []);

  useLengthMetAnnouncement(titleHint, title, qaLengthMet(language), queueAnnouncement);
  useLengthMetAnnouncement(bodyHint, body, qaLengthMet(language), queueAnnouncement);
  useLengthMetAnnouncement(replyHint, reply, qaLengthMet(language), queueAnnouncement);

  useEffect(() => {
    if (notice) return queueAnnouncement(notice);
    return undefined;
  }, [notice, noticeVersion, queueAnnouncement]);

  // Failures are spoken with the same sentence the Notice renders. Every
  // failure bumps errorVersion, so a repeated identical failure is spoken
  // again instead of being skipped as an unchanged value.
  useEffect(() => {
    if (error) return queueAnnouncement(error);
    return undefined;
  }, [error, errorVersion, queueAnnouncement]);

  const readCurrent = useCallback(async (current: () => boolean) => {
    const proof = await checkBusinessContinuation(writer, current);
    if (proof === 'unavailable' && current()) {
      setError(language === 'es' ? 'No se pudieron actualizar las preguntas. Inténtalo de nuevo.' : 'Questions could not be refreshed. Try again.');
      setErrorVersion((value) => value + 1);
    }
    return proof === 'current';
  }, [writer, language, setError, setErrorVersion]);

  const load = useCallback(async (nextQuery = '', questionId: string | null = null, preserveNotice = false) => {
    if (!live || !membership.ok || !client) return false;
    const ticket = requests.capture();
    if (!ticket.isCurrent()) return false;
    const request = ++loadRequest.current;
    const current = () => mounted.current && ticket.isCurrent() && request === loadRequest.current;
    if (!(await readCurrent(current)) || !current()) { if (current()) setLoading(false); return false; }
    if (!preserveNotice) setNotice(null);
    setLoading(true);
    setError(null);
    const [listResult, queueResult] = await Promise.all([
      qa.list({ query: nextQuery, status: latestRead.current.status, sort: latestRead.current.sort }),
      officer ? qa.officerQueue() : Promise.resolve({ ok: true, value: [] }),
    ]);
    if (!current()) return false;
    if (!(await readCurrent(current)) || !current()) { if (current()) setLoading(false); return false; }
    if (!listResult.ok) {
      setQuestions([]);
      setQueue([]);
      setError(qaFailureText(language, listResult));
      setErrorVersion((value) => value + 1);
      setLoading(false);
      return false;
    }
    setQuestions(rowsFrom('value' in listResult ? listResult.value : []));
    setQueueFailed(!queueResult.ok);
    if (queueResult.ok) {
      const page = queuePageFrom('value' in queueResult ? queueResult.value : null);
      setQueue(page.questions);
      setQueueCursor(page.nextAfterCreatedAt && page.nextAfterId
        ? { afterCreatedAt: page.nextAfterCreatedAt, afterId: page.nextAfterId }
        : null);
    }
    if (questionId) {
      const detail = await qa.get(questionId);
      if (!current()) return false;
      if (!(await readCurrent(current)) || !current()) { if (current()) setLoading(false); return false; }
      if (detail.ok && 'value' in detail) {
        const freshQuestion = detail.value as QaQuestion;
        setSelected(freshQuestion);
        const lookup = draftLookup.current;
        const itemKey = JSON.stringify([lookup.scope, questionId]);
        const pendingKey = retainedDraftKey(lookup.app, qaUnconfirmedReplySurface, itemKey, 'organization');
        const pending = readRetainedDraft(pendingKey);
        if (pending) {
          const landed = pending.value.filter((attempt) => replyLandedInQuestion(freshQuestion, attempt));
          if (landed.length > 0) {
            for (const attempt of landed) {
              const op = `${attempt.kind === 'official' ? 'official-reply' : 'follow-up'}:${questionId}:${attempt.body}`;
              idempotencyKeys.current.delete(`${lookup.userId}|${lookup.workspace}|${op}`);
            }
            const remaining = pending.value.filter((attempt) => !replyLandedInQuestion(freshQuestion, attempt));
            if (remaining.length === 0) retireRetainedDraft(pendingKey);
            else writeRetainedDraft(pendingKey, remaining);
            const heldReplyKey = retainedDraftKey(lookup.app, qaReplySurface, itemKey, 'organization');
            const heldReply = readRetainedDraft(heldReplyKey);
            if (heldReply && landed.some((attempt) => heldReply.value.value.body.trim() === attempt.body)) {
              retireRetainedDraft(heldReplyKey);
            }
            errorTarget.current = null;
            setError(null);
            setNotice(language === 'es'
              ? 'Tu respuesta anterior ya se publicó y aparece arriba.'
              : 'Your earlier reply was already posted and appears above.');
            setNoticeVersion((value) => value + 1);
          }
        }
      } else {
        setSelected(null);
        setError(qaFailureText(language, detail));
        setErrorVersion((value) => value + 1);
        setLoading(false);
        return false;
      }
    }
    setLoading(false);
    return true;
  }, [client, idempotencyKeys, language, live, membership.ok, officer, qa, setNotice, setNoticeVersion, setLoading, setError, setQuestions, setQueue, setQueueFailed, setErrorVersion, setQueueCursor, setSelected, readCurrent, requests]);

  const openQuestion = useCallback((item: QaQuestion) => {
    latestRead.current = { ...latestRead.current, questionId: item.id };
    errorTarget.current = null;
    setError(null);
    setNotice(null);
    setLoading(true);
    setSelected(item);
    void load(query, item.id);
  }, [load, query, setError, setLoading, setNotice, setSelected]);

  async function refreshAccepted() {
    if (control.current) return;
    control.current = true;
    try {
    if (await load(query, selected?.id ?? null, Boolean(acceptedWrite))) {
      if (acceptedWrite) {
        const operation = acceptedWrite.operation;
        if (operation) idempotencyKeys.current.delete(`${actor.userId ?? ''}|${confirmedOwner.workspace ?? ''}|${operation}`);
        if (operation === 'ask' || operation?.startsWith('ask:')) { setTitle(''); setBody(''); }
        else if (operation?.startsWith('official-reply:') || operation?.startsWith('follow-up:')) setReply('');
        setAcceptedWrite(null);
      }
    }
    } finally { control.current = false; }
  }

  useEffect(() => {
    // Archive pages are server reads, not composing drafts. Re-entry must read
    // them afresh, including when returning to an earlier person or chapter.
    archiveRequest.current += 1;
    setArchiveKind(null); setArchivedRows([]); setArchiveCursor(null);
    setArchiveFailed(null); setArchiveLoading(false); setArchiveError(null);
    setArchiveConfirm(null); setDisplayOpen(false); setStatusOpen(false);
    setQuestions([]);
    setQueue([]);
    setQueueCursor(null);
    setSelected(null);
    void load();
  }, [actor.chapterId, actor.organizationId, load, setQuestions, setQueue, setQueueCursor, setSelected, setArchiveKind, setArchivedRows, setArchiveCursor, setArchiveFailed, setArchiveLoading, setArchiveError, setArchiveConfirm, setDisplayOpen, setStatusOpen]);

  async function loadMoreQueue() {
    if (control.current) return;
    control.current = true;
    try {
    if (!queueCursor || busy) return;
    const request = loadRequest.current;
    const ticket = requests.capture();
    const current = () => mounted.current && ticket.isCurrent() && request === loadRequest.current;
    if (!(await readCurrent(current)) || !current()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await qa.officerQueue(queueCursor);
      if (!current() || !(await readCurrent(current)) || !current()) return;
      if (!result.ok) {
        setError(qaFailureText(language, result));
        setErrorVersion((value) => value + 1);
        return;
      }
      const page = queuePageFrom('value' in result ? result.value : null);
      setQueue((current) => {
        const byId = new Map(current.map((question) => [question.id, question]));
        page.questions.forEach((question) => byId.set(question.id, question));
        return [...byId.values()]
          .filter((question) => question.status === 'open')
          .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)
            || compareCodeUnits(right.id, left.id));
      });
      setQueueCursor(page.nextAfterCreatedAt && page.nextAfterId
        ? { afterCreatedAt: page.nextAfterCreatedAt, afterId: page.nextAfterId }
        : null);
    } finally {
      if (mounted.current) setBusy(false);
    }

    } finally { control.current = false; setBusy(false); }
  }

  async function mutate(action: () => Promise<{ ok: boolean; value?: unknown; message?: string }>, success: string, operation: string | null = null) {
    const current = requests.capture().isCurrent;
    const startedQuestionId = latestRead.current.questionId;
    const sameView = () => current() && latestRead.current.questionId === startedQuestionId;
    if (busy || acceptedWrite || control.current) return false;
    control.current = true;
    setBusy(true);
    setError(null);
    try {
      let result: Awaited<ReturnType<typeof action>>;
      try { result = await action(); }
      catch {
        if (sameView()) {
          setNotice(null); setError(qaText(language, 'writeUnconfirmed')); setErrorVersion((value) => value + 1);
        }
        return false;
      }
      if (!result.ok) {
        if (sameView()) {
          setNotice(null);
          setError(qaFailureText(language, result, null, 'writeUnconfirmed'));
          setErrorVersion((value) => value + 1);
        }

        if (await writer.isCurrent() && sameView()) await haptics.warning();
        return false;
      }
      setAcceptedWrite({ value: result.value, operation }); setNotice(success); setNoticeVersion((value) => value + 1);
      if (operation === 'ask' || operation?.startsWith('ask:')) { setTitle(''); setBody(''); }
      else if (sameView() && (operation?.includes('reply:') || operation?.startsWith('follow-up:'))) setReply('');
      const proof = await settleBusinessWrite(writer, {
        current, accepted: () => {},
        stale: () => setNotice(language === 'es' ? 'El cambio se guardó. Vuelve a abrir esta pantalla para verlo.' : BUSINESS_SAVED_STALE),
        refresh: () => load(latestRead.current.query, latestRead.current.questionId ?? (operation?.startsWith('archive:') ? null : ((result.value as QaQuestion | undefined)?.id ?? null)), true),
      });
      if (!current()) return proof;

      if (proof === 'current') {
        if (operation && !sameView()) idempotencyKeys.current.delete(`${actor.userId ?? ''}|${confirmedOwner.workspace ?? ''}|${operation}`);
        setAcceptedWrite(null);
        if (await checkBusinessContinuation(writer, current) === 'current') await haptics.success();
      }
      return current() ? (sameView() ? proof : 'moved') : 'changed';
    } finally { control.current = false; setBusy(false); }
  }

  // #13862: server-owned filters and ordering; changing a display choice
  // invalidates earlier list reads, with search text kept across every choice.
  const listDisabledReason = busy ? nativeUiText(language)('Wait for the current action to finish.')
    : acceptedWrite ? nativeUiText(language)('Refresh the saved change before making another change.') : undefined;
  function chooseList(nextSort: QaSort, nextStatus: QaStatus) {
    if (listDisabledReason || control.current) return false;
    latestRead.current = { ...latestRead.current, sort: nextSort, status: nextStatus };
    setSort(nextSort); setStatus(nextStatus);
    void load(query);
    return true;
  }

  const archiveText = (kind: ArchiveKind, question: NativeUiKey, reply: NativeUiKey) => nativeUiText(language)(kind === 'question' ? question : reply);
  const archiveTitle = (kind: ArchiveKind) => archiveText(kind, 'Archived questions', 'Archived replies');
  const archiveLabel = (kind: ArchiveKind) => archiveText(kind, 'Archive question', 'Archive reply');
  const closeArchive = () => { archiveRequest.current += 1; setArchiveKind(null); setArchiveLoading(false); };

  async function loadArchive(kind: ArchiveKind, cursor: ArchiveCursor | null = null) {
    if (!live || !membership.ok || !client) return;
    const request = ++archiveRequest.current;
    const ticket = requests.capture();
    const current = () => mounted.current && ticket.isCurrent() && archiveRequest.current === request;
    if (!await readCurrent(current) || !current()) { if (current()) setArchiveFailed({ cursor }); return; }
    setArchiveLoading(true); setArchiveError(null);
    // JS's null defaults infer null-only arguments; the server contract takes
    // a timestamp/id cursor. Keep its bounded-page validation in the adapter.
    const readPage = (kind === 'question' ? qa.listArchivedQuestions : qa.listArchivedReplies) as
      (cursor?: { before?: string | null; id?: string | null }) => ReturnType<typeof qa.listArchivedQuestions>;
    const result = await readPage(cursor ?? undefined);
    if (!current()) return;
    if (!await readCurrent(current) || !current()) {
      if (current()) { setArchiveLoading(false); setArchiveFailed({ cursor }); }
      return;
    }
    setArchiveLoading(false);
    if (!result.ok || !('value' in result)) {
      const code = 'code' in result ? String(result.code) : '';
      const denied = ['forbidden', 'mfa_required', 'membership_revoked', 'unauthenticated'].includes(code);
      if (!cursor || denied) { setArchivedRows([]); setArchiveCursor(null); }
      setArchiveFailed({ cursor: denied ? null : cursor });
      setArchiveError(qaFailureText(language, result));
      return;
    }
    const page = result.value as { questions?: ArchivedRow[]; replies?: ArchivedRow[]; nextCursor: ArchiveCursor | null };
    const rows = kind === 'question' ? page.questions ?? [] : page.replies ?? [];
    setArchivedRows((before) => cursor ? [...before, ...rows.filter((row) => !before.some((item) => item.id === row.id))] : rows);
    setArchiveCursor(page.nextCursor); setArchiveFailed(null);
  }

  function openArchive(kind: ArchiveKind) {
    setArchiveKind(kind); setArchivedRows([]); setArchiveCursor(null); setArchiveFailed(null); setArchiveError(null);
    void loadArchive(kind);
  }

  async function setArchived(kind: ArchiveKind, id: string, archived: boolean) {
    const current = requests.capture().isCurrent;
    const success = archiveText(kind, archived ? 'Question archived.' : 'Question restored.', archived ? 'Reply archived.' : 'Reply restored.');
    const result = await mutate(async () => {
      const response = kind === 'question' ? await qa.setQuestionArchived({ questionId: id, archived }) : await qa.setReplyArchived({ replyId: id, archived });
      if (!current()) return response;
      if (!response.ok) {
        const code = 'code' in response ? String(response.code) : '';
        if (!archived) {
          if (['forbidden', 'mfa_required', 'membership_revoked', 'unauthenticated'].includes(code)) {
            setArchivedRows([]); setArchiveCursor(null); setArchiveFailed({ cursor: null });
          }
          setArchiveError(code === 'restore_forbidden'
            ? nativeUiText(language)("You can't restore this reply now. It needs the role or campaign membership you had when you wrote it.")
            : qaFailureText(language, response, null, 'writeUnconfirmed'));
        }
        return response;
      }
      if (archived && kind === 'question') {
        // Invalidate any read begun before the write receipt, leave detail and
        // remove it now: an archived question may not be read back.
        loadRequest.current += 1;
        latestRead.current = { ...latestRead.current, questionId: null };
        setSelected(null); setQuestions((rows) => rows.filter((row) => row.id !== id));
      }
      if (archived) setArchiveConfirm(null);
      else { setArchivedRows((rows) => rows.filter((row) => row.id !== id)); setArchiveError(null); }
      return response;
    }, success, `archive:${kind}:${id}:${archived}`);
    return result;
  }

  // #13844: the removed question leaves the officer's screen before the list is
  // read again; reading the removed question back would answer not found.
  async function removeQuestion(reason: string) {
    if (!selected) return false;
    const questionId = selected.id;
    const removed = await mutate(async () => {
      const result = await qa.removeQuestion({ questionId, reason });
      if (!result.ok) return result;
      loadRequest.current += 1;
      latestRead.current = { ...latestRead.current, questionId: null };
      setSelected(null);
      return { ok: true, value: null };
    }, nativeUiText(language)('Removed. The author can see the reason.'), `removal:${questionId}`);
    return removed !== false;
  }

  async function removeReply(replyId: string, reason: string) {
    if (!selected) return false;
    const removed = await mutate(async () => qa.removeReply({ replyId, reason }), nativeUiText(language)('Removed. The author can see the reason.'), `removal:${replyId}`);
    return removed !== false;
  }

  async function postQuestion() {
    const current = requests.capture().isCurrent;
    const operation = `ask:${JSON.stringify([title.trim(), body.trim()])}`;
    const posted = await mutate(
      () => sendAsk(() => qa.ask({ title, body, idempotencyKey: idempotencyKey(operation) }), provesNotPosted),
      qaText(language, 'posted'),
      operation,
    );
    if (posted === 'current' && current()) {
      idempotencyKeys.current.delete(`${actor.userId ?? ''}|${confirmedOwner.workspace ?? ''}|${operation}`);
      setTitle('');
      setBody('');
    }
  }

  async function postReply() {
    const current = requests.capture().isCurrent;
    if (!selected) return;
    const officialReply = canOfficialReplyOnQa(qaActor, selected);
    const operation = `${officialReply ? 'official-reply' : 'follow-up'}:${selected.id}:${reply.trim()}`;
    const posted = await mutate(
      () => sendReplyWords(() => officialReply
        ? qa.officialReply({ questionId: selected.id, body: reply, idempotencyKey: idempotencyKey(operation) })
        : qa.followUp({ questionId: selected.id, body: reply, idempotencyKey: idempotencyKey(operation) }), provesNotPosted),
      qaText(language, 'replyPosted'),
      operation,
    );
    if (posted === 'current' && current()) {
      idempotencyKeys.current.delete(`${actor.userId ?? ''}|${confirmedOwner.workspace ?? ''}|${operation}`);
      setReply('');
    }
  }

  if (!live) {
    const preview = memberQaPreviewState(language);
    return (
      <Screen>
        <Heading>{qaText(language, 'title')}</Heading>
        <StateMessage title={preview.title} body={preview.body} />
      </Screen>
    );
  }

  // #11708: no selected chapter is not a role refusal. Questions live in a
  // chapter (the server lists only the reader's chapter's questions).
  if (!membership.ok && isQaChapterRequired(membership)) {
    return (
      <Screen>
        <Heading>{qaText(language, 'title')}</Heading>
        <NoChapterYetMessage place="qa" language={language} />
      </Screen>
    );
  }

  if (!membership.ok) {
    return (
      <Screen>
        <Heading>{qaText(language, 'title')}</Heading>
        <StateMessage title={qaText(language, 'forbidden')} body={'message' in membership ? membership.message : qaText(language, 'unavailable')} />
      </Screen>
    );
  }

  if (!client) {
    return (
      <Screen>
        <Heading>{qaText(language, 'title')}</Heading>
        <StateMessage title={qaText(language, 'unavailable')} body={nativeUiText(language)('Questions are not available right now.')} />
      </Screen>
    );
  }

  const archiveConfirmationSheet = <BottomSheet open={Boolean(archiveConfirm)} title={archiveConfirm ? archiveLabel(archiveConfirm.kind) : ''}
    onClose={() => setArchiveConfirm(null)}>
    <Body>{archiveConfirm ? archiveText(archiveConfirm.kind,
      'Archiving hides this question and its replies from the campaign. You can restore it from Archived questions.',
      'Archiving hides your reply from this question. You can restore it from Archived replies.') : ''}</Body>
    {archiveConfirm && error ? <Notice>{error}</Notice> : null}
    <Button label={archiveConfirm ? archiveText(archiveConfirm.kind, 'Archive this question', 'Archive this reply') : ''}
      busy={busy} disabled={Boolean(acceptedWrite)} disabledReason={nativeUiText(language)('Refresh the saved change before making another change.')} onPress={() => { if (archiveConfirm) void setArchived(archiveConfirm.kind, archiveConfirm.id, true); }} />
    <Button label={qaText(language, 'cancel')} variant="secondary" onPress={() => setArchiveConfirm(null)} />
  </BottomSheet>;

  if (selected?.removedAt) {
    return (
      <Screen refreshing={loading} onRefresh={() => { void refreshAccepted(); }}>
        <Button label={qaText(language, 'back')} variant="secondary" onPress={closeQuestion} />
        <Heading>{nativeUiText(language)('Question removed')}</Heading>
        <QaRemovalNotice record={selected} language={language} formatMoment={formatMoment} />
      </Screen>
    );
  }

  if (selected) {
    const officialReply: boolean = canOfficialReplyOnQa(qaActor, selected);
    const detailError = error ? <Notice>{error}</Notice> : null;
    const replyFailure = errorTarget.current === 'reply' ? detailError : null;
    const questionRemovalFailure = errorTarget.current === `removal:${selected.id}` ? detailError : null;
    const topDetailError = !replyFailure && !questionRemovalFailure && !errorTarget.current?.startsWith('removal:') ? detailError : null;
    // #13844: other readers no longer see a removed reply; its author reads the notice.
    const replies = selected.replies.filter((item) => !item.deletedAt || (item.removedAt && item.authoredByMe));
    return (
      <Screen refreshing={loading} onRefresh={() => { errorTarget.current = null; void refreshAccepted(); }} onScrollProgress={pulse.onScrollProgress}>
        {qaReveal.relay}
        <Button label={qaText(language, 'back')} variant="secondary" onPress={() => { errorTarget.current = null; closeQuestion(); }} />
        <ContextualPulseCard pulse={pulse} />
        {/* Ledger 1697: the title row already holds the page title (the
            screen name), and a question title runs to 200 characters, so it is
            the screen's section heading: it wraps whole, and at the largest text
            size grows only while its longest word fits (the level 1 page-title
            scale stops at two lines and cut it, "Who approv…"). */}
        <Heading level={2} fitWords>{selected.title}</Heading>
        <Body muted>{selected.authorDisplayName}</Body>
        {postedAt(selected.createdAt)}
        <StatusPill label={qaQuestionStatusLabel(language, selected.status)} tone={qaStatusTone(selected.status)} />
        <Body>{selected.body}</Body>
        {canAskQaQuestion(qaActor) && selected.authoredByMe === true
          && selected.chapterId === qaActor.chapterId && selected.organizationId === qaActor.organizationId ? <Button label={archiveLabel('question')} variant="secondary" busy={busy} disabled={Boolean(acceptedWrite)} disabledReason={nativeUiText(language)('Refresh the saved change before making another change.')} onPress={() => { errorTarget.current = null; setArchiveConfirm({ kind: 'question', id: selected.id }); }} /> : null}
        {archiveConfirmationSheet}

        {officialReply ? <QaRemovalControl language={language} kind="question" subject={selected.id} draftScope={qaDraftScope} busy={busy}
          reveal={qaReveal.block(`removal:${selected.id}`, { dock: true })} failure={questionRemovalFailure}
          onConfirm={(reason) => { errorTarget.current = `removal:${selected.id}`; return removeQuestion(reason); }} /> : null}
        <View style={styles.wrap}>
          <Button
            label={`${selected.votedByMe ? qaText(language, 'upvoted') : qaText(language, 'upvote')} · ${selected.upvoteCount}`}
            variant="secondary"
            busy={busy}
            onPress={() => { errorTarget.current = null; void mutate(() => qa.toggleVote({ targetKind: 'question', targetId: selected.id, voted: !selected.votedByMe }), qaText(language, 'upvote')); }}
          />
        </View>
        {replies.map((item) => item.removedAt ? (
          <QaRemovalNotice key={item.id} record={item} language={language} formatMoment={formatMoment} />
        ) : (
          <Card key={item.id}>
            <View style={styles.row}>
              <View style={styles.rowTitle}><Heading level={3} fitWords>{item.kind === 'official' ? qaText(language, 'official') : qaText(language, 'followUp')}</Heading></View>
              {item.accepted ? <View style={styles.rowChip}><StatusPill label={qaText(language, 'accepted')} tone="ok" /></View> : null}
            </View>
            <Body>{item.body}</Body>
            {item.authoredByMe === true ? <Button label={archiveLabel('reply')} accessibilityLabel={`${archiveLabel('reply')}: ${[...item.body].slice(0, 60).join('')}`} variant="secondary" busy={busy} disabled={Boolean(acceptedWrite)} disabledReason={nativeUiText(language)('Refresh the saved change before making another change.')} onPress={() => { errorTarget.current = null; setArchiveConfirm({ kind: 'reply', id: item.id }); }} /> : null}
            <Body muted>{item.authorDisplayName}</Body>
            {postedAt(item.createdAt)}
            <View style={styles.wrap}>
              <Button
                label={`${item.votedByMe ? qaText(language, 'upvoted') : qaText(language, 'upvote')} · ${item.upvoteCount}`}
                variant="secondary"
                busy={busy}
                onPress={() => { errorTarget.current = null; void mutate(() => qa.toggleVote({ targetKind: 'reply', targetId: item.id, voted: !item.votedByMe }), qaText(language, 'upvote')); }}
              />
              {item.kind === 'official' && canAcceptQaAnswer(qaActor, selected) ? (
                <Button
                  label={item.accepted ? qaText(language, 'unaccept') : qaText(language, 'accept')}
                  busy={busy}
                  onPress={() => { errorTarget.current = null; void mutate(() => qa.accept({ questionId: selected.id, replyId: item.id, accepted: !item.accepted, expectedUpdatedAt: selected.updatedAt }), item.accepted ? qaText(language, 'unaccept') : qaText(language, 'accepted')); }}
                />
              ) : null}
            </View>
            {officialReply ? <QaRemovalControl language={language} kind="reply" subject={item.id} draftScope={qaDraftScope} busy={busy}
              reveal={qaReveal.block(`removal:${item.id}`, { dock: true })} failure={errorTarget.current === `removal:${item.id}` ? detailError : null}
              onConfirm={(reason) => { errorTarget.current = `removal:${item.id}`; return removeReply(item.id, reason); }} /> : null}
          </Card>
        ))}
        {savedWorkNotice}
        {officialReply || selected.authoredByMe ? <Card>
          <Heading level={3}>{officialReply ? qaText(language, 'replyOfficial') : qaText(language, 'replyFollowUp')}</Heading>
          {!officialReply ? <Body muted>{qaText(language, 'memberCannotOfficial')}</Body> : null}
          <Body muted>{audience}</Body>
          {!officialReply ? protection : null}
          <Body muted>{bodyCapHint}</Body>
          {replyDraft.shown ? <View {...replyReveal.block} style={styles.stack}>
          <TextInput
            {...replyReveal.field}
            accessibilityLabel={officialReply ? qaText(language, 'replyOfficial') : qaText(language, 'replyFollowUp')}
            multiline
            maxLength={QA_MAX_BODY_LENGTH}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            value={reply}
            editable={!busy && !acceptedWrite}
            onChangeText={setReply}
            accessibilityHint={keptWordsHint(nativeUiText(language), replyWaits && 'send', replyHint ? `${replyHint} ${bodyCapHint}` : bodyCapHint)}
            placeholder={officialReply ? qaText(language, 'replyPlaceholder') : qaText(language, 'followUpPlaceholder')}
            placeholderTextColor={theme.quietForeground}
            style={[styles.input, styles.multiline, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          />
          {replyHint ? <Body muted>{replyHint}</Body> : null}
          <LengthCounter value={reply} max={QA_MAX_BODY_LENGTH} />
          <KeptWordsLine kept={replyWaits && 'send'} />
          {unconfirmedReply && !replyFailure && !loading && !busy ? (
            <Notice>{language === 'es'
              ? 'Es posible que tu respuesta anterior ya se haya publicado. Revisa las respuestas de arriba antes de publicar de nuevo.'
              : 'Your earlier reply may already be posted. Check the replies above before posting again.'}</Notice>
          ) : null}
          {!replyReveal.docked && replyFailure}
          <ActionsWithDock reveal={replyReveal} notice={replyFailure}><Button label={sendReplyLabel} busy={busy} disabled={Boolean(acceptedWrite) || Boolean(replyHint)} disabledReason={listDisabledReason || replyHint || undefined} onPress={() => { errorTarget.current = 'reply'; void postReply(); }} /></ActionsWithDock>
          </View> : null}
        </Card> : null}
        {notice ? <View key={noticeVersion} accessibilityLiveRegion="polite"><Body style={{ color: theme.primary }}>{notice}</Body></View> : null}
        {topDetailError}
      </Screen>
    );
  }

  const listError = error ? <Notice>{error}</Notice> : null;
  const askFailure = errorTarget.current === 'ask' ? listError : null;
  const topListError = askFailure ? null : listError;

  return (
    <Screen refreshing={loading} onRefresh={() => { errorTarget.current = null; void refreshAccepted(); }}>
      {qaReveal.relay}
      <View style={styles.row}>
        <View style={styles.rowTitle}><Heading>{qaText(language, 'title')}</Heading></View>
        <View ref={displayButton}><Button label={nativeUiText(language)('Display')} variant="secondary" onPress={() => setDisplayOpen(true)} /></View>
      </View>
      <DisplaySheet open={displayOpen} onClose={() => setDisplayOpen(false)} returnFocusRef={displayButton}
        spec={qaDisplaySpec} value={{ ...qaDisplaySpec.defaults, ordering: sort }}
        labels={{ views: { list: '' }, groupings: { none: '' }, orderings: { newest: qaText(language, 'sortNewest'), votes: qaText(language, 'sortVotes'), unanswered: qaText(language, 'sortUnanswered') }, properties: {}, showDone: '' }}
        disabledReason={listDisabledReason}
        onChange={async (next) => { chooseList(next.ordering, status); }}
        links={{ title: nativeUiText(language)('Worker questions'), items: [
          { key: 'status', label: nativeUiText(language)('Status: {status}', { status: qaText(language, status === 'all' ? 'statusAll' : status === 'open' ? 'statusOpen' : status === 'replied' ? 'statusReplied' : 'statusAccepted') }), onPress: () => setStatusOpen(true) },
          { key: 'questions', label: archiveTitle('question'), onPress: () => openArchive('question') },
          { key: 'replies', label: archiveTitle('reply'), onPress: () => openArchive('reply') },
        ] }} />
      <BottomSheet open={statusOpen} title={nativeUiText(language)('Status')} onClose={() => setStatusOpen(false)} returnFocusRef={displayButton}>
        {listDisabledReason ? <Notice>{listDisabledReason}</Notice> : null}
        <Group>{QA_STATUS_CHOICES.map((value) => (
          <GroupRow key={value} last={value === 'accepted'}>
            {/* blocked-control: listDisabledReason is shown in the Notice above this group and in each choice’s hint. */}
            <Pressable accessibilityRole="button" accessibilityState={{ selected: status === value, disabled: Boolean(listDisabledReason), busy }}
              disabled={Boolean(listDisabledReason)} accessibilityHint={listDisabledReason}
              accessibilityLabel={qaText(language, value === 'all' ? 'statusAll' : value === 'open' ? 'statusOpen' : value === 'replied' ? 'statusReplied' : 'statusAccepted')}
              style={styles.noticeAction} onPress={() => { if (chooseList(sort, value)) setStatusOpen(false); }}>
              <Body>{qaText(language, value === 'all' ? 'statusAll' : value === 'open' ? 'statusOpen' : value === 'replied' ? 'statusReplied' : 'statusAccepted')}{status === value ? ' ✓' : ''}</Body>
            </Pressable>
          </GroupRow>
        ))}</Group>
      </BottomSheet>
      <BottomSheet open={Boolean(archiveKind)} title={archiveKind ? archiveTitle(archiveKind) : ''} onClose={closeArchive} returnFocusRef={displayButton}>
        {archiveError ? <Notice>{archiveError}</Notice> : null}
        {error && !archiveError ? <Notice>{error}</Notice> : null}
        {notice ? <Body>{notice}</Body> : null}
        {archiveLoading ? <Body muted>{qaText(language, 'loading')}</Body> : null}
        {!archiveLoading && !archiveError && archivedRows.length === 0 && !archiveCursor ? <Body>{archiveKind ? archiveText(archiveKind, 'No archived questions.', 'No archived replies.') : ''}</Body> : null}
        <Group>{archivedRows.map((row, index) => (
          <GroupRow key={row.id} last={index === archivedRows.length - 1}>
            <Body>{row.title ?? row.questionTitle}</Body>
            {row.excerpt ? <Body muted>{row.excerpt}</Body> : null}
            <Button label={nativeUiText(language)('Restore')} accessibilityLabel={archiveKind === 'question'
              ? nativeUiText(language)('Restore question: {title}', { title: row.title ?? '' })
              : nativeUiText(language)('Restore your reply to “{title}”: {excerpt}', { title: row.questionTitle ?? '', excerpt: [...(row.excerpt ?? '')].slice(0, 60).join('') })}
              busy={busy || archiveLoading} disabled={Boolean(acceptedWrite)} disabledReason={nativeUiText(language)('Refresh the saved change before making another change.')} variant="secondary" onPress={() => { if (archiveKind) void setArchived(archiveKind, row.id, false); }} />
          </GroupRow>
        ))}</Group>
        {archiveFailed ? <Button label={qaText(language, 'retry')} busy={archiveLoading || busy} variant="secondary" onPress={() => { if (archiveKind) void loadArchive(archiveKind, archiveFailed.cursor); }} />
          : archiveCursor ? <Button label={archiveKind ? archiveText(archiveKind, 'Load older archived questions', 'Load older archived replies') : ''} busy={archiveLoading || busy} variant="secondary" onPress={() => { if (archiveKind) void loadArchive(archiveKind, archiveCursor); }} /> : null}
        {acceptedWrite ? <Button label={qaText(language, 'retry')} busy={busy} onPress={() => { void refreshAccepted(); }} /> : null}
      </BottomSheet>
      <Body muted>{qaText(language, 'sub')}</Body>
      <View {...searchReveal.block} style={styles.stack}>
      <TextInput
        {...searchReveal.field}
        accessibilityLabel={qaText(language, 'searchLabel')}
        keyboardAppearance={theme.appearance}
        maxLength={QA_MAX_SEARCH_LENGTH}
        returnKeyType="search"
        value={query}
        onChangeText={setQuery}
        onSubmitEditing={() => { void load(query, null); }}
        placeholder={qaText(language, 'searchPlaceholder')}
        placeholderTextColor={theme.quietForeground}
        style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
      />
      <ActionsWithDock reveal={searchReveal}><Button label={qaText(language, 'searchLabel')} variant="secondary" busy={loading && searchStarted} onPress={() => { errorTarget.current = null; setSearchStarted(true); void load(query, null); }} /></ActionsWithDock>
      </View>
      {topListError}
      {acceptedWrite && !archiveKind ? <Button label={qaText(language, 'retry')} busy={busy} variant="secondary" onPress={() => { void refreshAccepted(); }} /> : null}
      {notice ? (
        <Pressable key={noticeVersion} style={styles.noticeAction} accessibilityLiveRegion="polite" accessibilityRole="button" accessibilityLabel={nativeUiText(language)('{notice}. Dismiss', { notice })} onPress={() => setNotice(null)}>
          <Body style={{ color: theme.primary }}>{notice}</Body>
        </Pressable>
      ) : null}
      {officer ? (
        <Card>
          <Heading level={2}>{qaText(language, 'queueTitle')}</Heading>
          {/* #14665 area 4: the website queue's help line (steward.qaQueueHelp). */}
          <Body muted>{queueHelp}</Body>
          <Body muted>{qaText(language, 'queueSub')}</Body>
          {queueFailed && !error && !loading ? <><Body>{queueUnavailable}</Body><Button label={queueRetry} variant="secondary" busy={busy || loading} onPress={() => { if (!loading) void load(query); }} /></> : null}
          {queue.length === 0 ? !error && !queueFailed ? <Body muted>{qaText(language, 'queueEmpty')}</Body> : null : queue.map((item) => (
            <View key={item.id}>
              <Button label={item.title} accessibilityLabel={[item.title, postedDate(item.createdAt)].filter(Boolean).join(', ')} variant="secondary" onPress={() => { openQuestion(item); }} />
              {/* Ledger 1717: the button already says the date; the grey line
                  under it is for the eye only, so TalkBack and VoiceOver do not
                  read the date a second time on the next swipe. */}
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{postedAt(item.createdAt)}</View>
              {/* #14665 area 4: each row says what the website queue's row (amber, as its chip)
                  says: that it waits for a steward, the question and who asked. */}
              <View style={styles.rowChip}><StatusPill label={queueWaiting} tone="due" /></View>
              {item.body ? <Body numberOfLines={4}>{item.body}</Body> : null}
              {item.authorDisplayName ? <Body muted>{item.authorDisplayName}</Body> : null}
            </View>
          ))}
          {queueCursor ? <Button label={qaText(language, 'queueMore')} variant="secondary" busy={busy} onPress={() => { void loadMoreQueue(); }} /> : null}
        </Card>
      ) : null}
      {savedWorkNotice}
      <Card>
        <Heading level={2}>{qaText(language, 'askTitle')}</Heading>
        {/* #13797: read first on the card, as on the reply card, so each field
            keeps its label, limit, field order (#12809). */}
        <Body muted>{audience}</Body>
        {protection}
        {lostAsk && askDraft.shown && !busy && !error ? <UnansweredWords entry={lostAsk} line={nativeUiText(language)('We couldn’t confirm that your question “{title}” was posted. Asked again, it is posted only once.', { title: lostAsk.sent.title })}
          onPutBack={title || body ? undefined : () => askDraft.set({ title: lostAsk.sent.title, body: lostAsk.sent.body })} onDiscard={() => asks.forget(lostAsk.id)} /> : null}
        {askDraft.shown || !live ? <View {...questionReveal.block} style={styles.stack}>
        {/* #12809 (ios-admin-326, android-admin-304, android-advisor-300,
            android-coordinator-265, android-steward-325, android-vp-318): both
            fields read the same way: label, limit, field, then the live hint
            and counter. The title's limit had sat below its field. */}
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{qaText(language, 'titleLabel')}</Text>
        <Body muted>{titleCapHint}</Body>
        <TextInput
          {...questionReveal.fieldFor('title')}
          accessibilityLabel={qaText(language, 'titleLabel')}
          keyboardAppearance={theme.appearance}
          maxLength={QA_MAX_TITLE_LENGTH}
          value={title}
          editable={!busy && !acceptedWrite}
          onChangeText={setTitle}
          accessibilityHint={keptWordsHint(nativeUiText(language), askWaits && 'send', titleHint ? `${titleHint} ${titleCapHint}` : titleCapHint)}
          placeholder={qaText(language, 'titlePlaceholder')}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        {titleHint ? <Body muted>{titleHint}</Body> : null}
        <LengthCounter value={title} max={QA_MAX_TITLE_LENGTH} />
        <Text style={[styles.fieldLabel, { color: theme.foreground }]}>{qaText(language, 'bodyLabel')}</Text>
        <Body muted>{bodyCapHint}</Body>
        <TextInput
          {...questionReveal.fieldFor('body')}
          accessibilityLabel={qaText(language, 'bodyLabel')}
          keyboardAppearance={theme.appearance}
          multiline
          maxLength={QA_MAX_BODY_LENGTH}
          value={body}
          editable={!busy && !acceptedWrite}
          onChangeText={setBody}
          accessibilityHint={keptWordsHint(nativeUiText(language), askWaits && 'send', bodyHint ? `${bodyHint} ${bodyCapHint}` : bodyCapHint)}
          placeholder={qaText(language, 'bodyPlaceholder')}
          placeholderTextColor={theme.quietForeground}
          style={[styles.input, styles.multiline, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
        />
        {bodyHint ? <Body muted>{bodyHint}</Body> : null}
        <LengthCounter value={body} max={QA_MAX_BODY_LENGTH} />
        <KeptWordsLine kept={askWaits && 'send'} />
        {!questionReveal.docked && askFailure}
        <ActionsWithDock reveal={questionReveal} notice={askFailure}><Button label={postQuestionLabel} busy={busy} disabled={Boolean(acceptedWrite) || Boolean(titleHint || bodyHint)} disabledReason={listDisabledReason || titleHint || bodyHint || undefined} onPress={() => { errorTarget.current = 'ask'; void postQuestion(); }} /></ActionsWithDock>
        </View> : null}
      </Card>
      {/* #12802 (audit ios-steward-380): the list says it is loading instead of ending at the composer. */}
      {questions.length === 0 && loading && !error ? <Body muted>{qaText(language, 'loading')}</Body> : null}
      {questions.length === 0 && !loading && !error ? (
        <StateMessage title={qaText(language, query.trim() || status !== 'all' ? 'noneMatch' : 'empty')} body={qaText(language, 'sub')} />
      ) : questions.map((item) => item.removedAt ? (
        <QaRemovalNotice key={item.id} record={item} language={language} formatMoment={formatMoment} />
      ) : (
        <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${[item.title, postedDate(item.createdAt)].filter(Boolean).join(', ')}${contentLanguageCopy(nativeUiText(language), language, item.title, item.body).spokenSuffix}`} onPress={() => { openQuestion(item); }}>
          <Card>
            <View style={styles.row}>
              <View style={styles.rowTitle}><Heading level={3} fitWords>{item.title}</Heading></View>
              <View style={styles.rowChip}><StatusPill label={qaQuestionStatusLabel(language, item.status)} tone={qaStatusTone(item.status)} /></View>
            </View>
            {postedAt(item.createdAt)}
            <Body>{item.body}</Body>
            <Body muted>{`${contentLanguageCopy(nativeUiText(language), language, item.title, item.body).prefix}${qaText(language, qaCountKey('votes', item.upvoteCount), { count: item.upvoteCount })} · ${qaText(language, qaCountKey('replies', item.replyCount), { count: item.replyCount })}`}</Body>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
