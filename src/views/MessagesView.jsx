import { TASK_MESSAGE_MAX, taskMessageBlock, taskMessageLength } from "../lib/shared-core/taskMessageLimit.js";
import { ReplyThreadsList, useReplyThreadsCount } from '../features/messaging/ReplyThreads.jsx';
import { NoticeDecisionGuide } from "../features/decisionGuides/NoticeDecisionGuide.jsx";
import { ConversationItemAttach, ConversationItemCard, ConversationItemReadFailure, useConversationItems, useConversationAttachment } from "../features/conversationItems/ConversationItems.jsx";
import { conversationItemCopy } from "../features/conversationItems/copy.js";
import { ProfilePhoto } from "../features/profilePhoto/ProfilePhoto.jsx";
import { DEMO_MESSAGE_PRACTICE, demoConversationPreview } from "../features/messaging/demoPractice.js";
import { conversationDateLabel, languageListSource } from "../lib/memberApi.js";
import { MEMBER_ANNOUNCEMENT_LIMIT } from "../lib/memberHomeBootstrap.js";
import { announcementSearchTerm, loadMemberAnnouncements, revalidateMemberAnnouncements, searchMemberAnnouncements } from "../lib/memberAnnouncements.js";
import { PlatformAnnouncements, platformAnnouncementsShown } from "../features/platformAnnouncements/PlatformAnnouncements.jsx";
import { announcementCopy } from "../features/platformAnnouncements/copy.js";
import { applyMessageTombstone, isRedactedMessage } from "../features/messaging/bodyLifecycle.js";
import { announcementSearchSenders, noticeSenderLabel, withSystemSenderLabels } from "../features/messaging/systemLabels.js";
import { NoticeGlowLabels, noticeGlowAttributes } from "../features/chapterNotices/NoticeGlow.jsx";
import { noticeChaptersFor, noticeTileGlow } from "../features/chapterNotices/noticeGlow.js";
import { AlarmClock, Bot, CalendarClock, ChevronDown, Compass, Hash, Inbox, ListChecks, Link2, Mail, Megaphone, MessageCircle, MessagesSquare, Search, Star, Users } from "lucide-react";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FernHeadingText } from "../components/FernChrome.jsx";
import { READ_STATES, readResult } from "../lib/readResult.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { BusyButton, BusyInput, BusyTextarea } from "../components/BusyControls.jsx";
import { MessageBox } from "../features/messaging/MessageBox.jsx";
import { shownChannelPosts } from "../features/messaging/blockedChannelPosts.js";
import { findInMessages, olderMessagesNotLoaded } from "../features/messaging/loadedMessageSearch.js";
import { prepareBusyWrite, runBusyWrite } from "../lib/busyWrite.js";
import { createOperationKeys, operationIntent } from "../lib/operationKey.js";
import { Dialog } from "../components/Dialog.jsx";
import { CatchUpDialog, MarkUnreadButton } from "../features/messaging/CatchUpPanel.jsx";
import { usePeerReadState } from "../features/messaging/usePeerReadState.js";
import { catchUpQueue } from "../features/messaging/catchUp.js";
import { SourceTaskAction } from "../components/SourceTaskAction.jsx";
import { MessageActions } from "../components/MessageActions.jsx";
import { MessageEarlierVersions } from "../components/MessageEarlierVersions.jsx";
import { Icon as AltIcon } from "../alt/icons.jsx";
import { countKey } from "../lib/i18n.js";
import { useGroupTimeZones, zoneForGroup } from "../lib/groupTimeZones.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { groupTimeZone, zoneLabel } from "../lib/zoneTime.js";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../lib/localDateTime.js";
import { activeMentionQuery, completeMention, filterMentionCandidates } from "../lib/caseMentions.js";
import { foldForSearch } from "../lib/nameSearch.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { NoStewardNote } from "../components/NoStewardNote.jsx";
import { noStewardNamed } from "../lib/stewardConversations.js";
import { conversationUnionWords } from "../lib/memberUnions.js";
import { useKnownOrganizationName } from "../lib/organizationName.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { messageDraftRevision, messageDraftSendOnItsWay, addUnsentDraftSource, beginMessageDraftSend, confirmMessageDraftSend, markMessageDraftSendUnconfirmed, clearMessageDraftRevision, endMessageDraftSend, forgetOtherMembersDrafts, messageDraftKey, messageDraftOperations, messageDraftSendFailure, messageDraftSendPending, messageDraftSession, newMessageDraftId, onMessageDraftSessionEnd, readMessageDraft, recordMessageDraftSendFailure, restoreMessageDraftRevision, retireMessageDraftOperations, stepUpMessageKey, subscribeMessageDraft, taskMessageDraftKey, taskMessageSendKeys, writeMessageDraft } from "../lib/messageDrafts.js";
import { useStepUpText } from "../lib/stepUpText.js";
import { engagementApi, requestMessageBriefing } from "../features/engagement/api.js";
import { createDraftSends, endedScheduleKey, messageSendIntent, rowSendIntent } from "../features/messaging/draftSends.js";
import { chartReference, messageWords } from "../features/messaging/sharedChart.js";
import { SharedChart } from "../features/pulse/ui/SharedChart.jsx";
import { countUnreadInboxItems, inboxUnreadCount, isInboxItemUnread, projectMessageBody } from "../features/messaging/index.js";
import { memberInboxTaskThreads, memberInboxUnreadItems } from "../features/messaging/memberInboxUnreadItems.js";
import { canOfferSourceTask, isDeliveredMessage } from "../features/messaging/sourceTask.js";
import { useLandOnMessage } from "../features/messaging/useLandOnMessage.js";
import { useNewestInView } from "../features/messaging/useNewestInView.js";
import { useHasKeptDrafts, useKeptForm } from "../lib/keptDrafts.jsx";
import { useTypedTextGuard } from "../features/messaging/useTypedTextGuard.js";
import { MessageLengthHint } from "../features/messaging/MessageLengthHint.jsx";
import { LaterList } from "../features/messaging/LaterList.jsx";
import { laterCount } from "../features/messaging/laterList.js";
import { EARLIER_HISTORY_RECONCILE_MS, useEarlierHistory } from "../features/messaging/earlierHistory.js";
import { EarlierThreadHistory, usePrependAnchor, withCreatedAt } from "../features/messaging/EarlierThreadHistory.jsx";
import { useMessageArchive } from "../features/messaging/useMessageArchive.js";
import { ArchivedMessagesPanel } from "../features/messaging/ArchivedMessagesPanel.jsx";
import { applyTombstonesToLanded, isPermissionRefusal, isSourceGone, mergeLandedMessage, mergeLandedRows } from "../features/connectedWorkflows/landing.js";
import {
  findStewardConversation,
  groupMessageItems,
  limitMessageGroups,
  useMessageWorkflowPreference,
} from "../lib/messageWorkflow.js";
import { rpcErrorKeyStrict, rpcErrorTextAtRender, rpcRefusalKey } from "../lib/rpcErrorText.js";
import { isConfirmedRefusal, isUnansweredWrite, isUnconfirmedWrite } from "../lib/outbox.js";
import { conversationVisibility } from "../features/messaging/visibility.js";
import { sanitizePeerContactProjection } from "../lib/peerContactBridge.js";
import { closedConversationReasonKey, contactablePeople, mergeOfficerConversation } from "../features/messaging/officerContact.js";
import { leadershipRoleLine } from "../lib/chapterLeadership.js";
import { CrossChapterPeersSection } from "../features/messaging/CrossChapterPeersSection.jsx";
import { mergeCrossChapterConversations } from "../features/messaging/crossChapterPeers.js";
import { postBody, spaceName } from "../lib/bilingualContent.js";
import { notePreview } from "../lib/notePreview.js";
import { useFocusAfterDraw } from "../lib/useFocusAfterDraw.js";
import { Pager } from "../components/Pager.jsx";
import "./fern-inbox.css";
import { MessageDetails, useMessagePanes } from "./MessagePanes.jsx";

// A message, broadcast or request moment is shown on the reader's own
// group clock, with its zone named, never on a fixed Eastern clock: their unit
// clock when it belongs to the open chapter, else that chapter's, else the
// organization's. The page reads it once and hands it to every thread, so a
// list row and its open thread never disagree.
function useMessageZone(chapterId) {
  const zones = useGroupTimeZones()?.zones;
  const memberClock = zones?.memberClock;
  return memberClock && memberClock.chapterId === chapterId
    ? groupTimeZone(memberClock.timeZone) : zoneForGroup(zones, { chapterId });
}

function messageTime(value, lang, timeZone) {
  return formatGroupMoment(value, lang, timeZone);
}

// Desktop replaces each page; phone Show more keeps its incremental flow.
const INBOX_PAGE = 20;
const MESSAGE_BODY_MAX = 4000;

function ConversationPhoto({ conversation, children, inline = false }) {
  if (!conversation || (conversation.state && conversation.state !== "open")) return children;
  return <ProfilePhoto conversationId={conversation.id} name={conversation.peerName || conversation.sender} inline={inline}>
    {children}
  </ProfilePhoto>;
}

// First letters of the first two words of a real sender string — derived
// presentation, never seeded. "Chapter Steward" -> "CS".
function initialsOf(name) {
  return String(name || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");
}

function withAnnouncementSenderLabel(row, t) {
  const sender = noticeSenderLabel(row.sender, t);
  return withSystemSenderLabels(sender === row.sender ? row : { ...row, sender }, t);
}

// The list's own search rule for an announcement: the typed text, punctuation
// included, inside its title, text or the sender the member sees.
function announcementListMatches(row, lowered, t) {
  const { sender } = withAnnouncementSenderLabel(row, t);
  return foldForSearch(`${row.title} ${row.body} ${sender}`).includes(foldForSearch(lowered));
}

export const MESSAGE_FILTERS = ["all", "unread", "direct", "channel", "task", "announcement", "saved", "reminder", "threads"];
const filterIcons = { all: Inbox, unread: Mail, direct: MessageCircle, channel: Hash, task: ListChecks, announcement: Megaphone, saved: Star, reminder: AlarmClock, threads: MessagesSquare };

// SEC-UG-MESSAGE-BODY-LIFECYCLE: a redacted message arrives with an empty
// body and a tombstone. Every direct-message renderer goes through here so the
// removed-content notice is rendered in the reader's language rather than as a
// server-authored string, and so no renderer can forget.
function MessageBody({ message }) {
  const { t } = useLang();
  const projected = projectMessageBody(message);
  const chart = projected.redacted ? null : chartReference(message.body);
  if (chart) return <SharedChart id={chart} />;
  if (!projected.redacted) return <p className="inbox-msg__copy">{message.body}</p>;
  return <p className="inbox-msg__copy inbox-msg__redacted" data-redacted="true"><em>{t(projected.noticeKey)}</em></p>;
}

function timestampOf(...values) {
  for (const value of values) {
    if (!value) continue;
    const timestamp = new Date(value).getTime();
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return 0;
}

// A first message waits here while the inbox route unmounts and remounts (a
// slow reload shows the loading screen in its place), so a failed or
// interrupted Start conversation never costs the member their text. Memory
// only: a grievance draft is not written to device storage, and the key names
// the member so a second account in the same tab never sees it.
const firstMessageDrafts = new Map();
// First messages and their operation keys share the same member and recipient
// scope, for an officer and for a Steward too. Neither expires
// while an unchanged draft can still be retried. Each
// draft revision has its own key store, with one key per text: an edit that
// leaves text keeps them, so a lost answer's text edited and changed back
// replays the first message. The revision ends when the draft does: emptying
// the field discards it, and a confirmed start (which deletes the draft text)
// ends it, so the next blank form for that person starts a fresh revision
// and the same words written there are a new message. A retained draft
// reopened later keeps its revision.
const firstMessageOperations = new Map();
function firstMessageKeys(draftKey) {
  if (!firstMessageOperations.has(draftKey)) firstMessageOperations.set(draftKey, createDraftSends());
  return firstMessageOperations.get(draftKey);
}
// Ends a draft revision. With the store a send captured, only while it is
// still that draft's store, so a send that finishes late never ends a newer
// revision.
function endFirstMessageRevision(draftKey, keys) {
  if (keys && firstMessageOperations.get(draftKey) !== keys) return;
  firstMessageOperations.delete(draftKey);
}
// The words of a first message go into the message box of a conversation that
// exists by now. Sent from there, the same words are the message whose
// answer was lost, so its key goes with them.
function moveFirstMessage(first, reply, written) {
  const sends = firstMessageOperations.get(first);
  if (sends?.holds(written.trim()) && !readMessageDraft(reply).trim()) {
    retireMessageDraftOperations(reply);
    messageDraftOperations(reply, () => sends);
  }
  endFirstMessageRevision(first);
  writeMessageDraft(reply, [readMessageDraft(reply), written].filter((text) => text?.trim()).join("\n\n"));
  firstMessageDrafts.delete(first);
}
// The texts of a draft revision whose send got no answer. The server
// asks who may be written to before it looks for a stored first message, so a
// later "can't be messaged" about the same text does not say that the first try
// was not sent. Every other refusal comes after that look, or before anything is
// read (a missing sign-in step), and is said as it is.
const unansweredFirstMessages = new WeakMap();
function afterUnansweredTry(keys, body, failure) {
  const texts = unansweredFirstMessages.get(keys) ?? new Set();
  if (!peerSendUnconfirmed(failure)) return texts.has(body) && failure?.details === "officer_unavailable";
  unansweredFirstMessages.set(keys, texts.add(body));
  return true;
}
// A Start conversation by the same key: { pending } while it runs, then
// { settled } until a form for that key applies it. A form mounted while it
// runs stays disabled and settles with it, so the member can neither edit
// text the request is about to clear nor start twice, and an outcome that
// lands while no form is mounted waits for the next one.
const firstMessageStarts = new Map();
// The draft's key among all message drafts. A draftKey starts with the member id.
const firstMessageKey = (draftKey) => messageDraftKey(draftKey.slice(0, draftKey.indexOf(":")), "first", draftKey);
addUnsentDraftSource(() => [...firstMessageDrafts].filter(([key, text]) => text.trim() && !firstMessageStarts.get(key)?.pending)
  .map(([key, text]) => [firstMessageKey(key), text]));
// How many forms are mounted per key. A successful start that lands while no
// form for its key is mounted is taken by the Messages view instead, because
// once the inbox lists the new conversation the form that would apply it no
// longer renders (BUG-UG-FIRST-MESSAGE-START-NOT-SELECTED-AFTER-LEAVING-20261008).
const firstMessageForms = new Map();
// These first-message stores outlive the inbox route, not the
// session. A new session (sign-in, sign-out, an account switch anywhere in
// the app, which App reports through endMessageDraftSession) starts with no
// first-message drafts, keys or pending starts, so a later sign-in, even as
// the same member, never reopens the earlier text or replays its key. A
// start still running when its entry is cleared changes nothing when it ends.
onMessageDraftSessionEnd(() => {
  firstMessageDrafts.clear();
  firstMessageOperations.clear();
  firstMessageStarts.clear();
});

// Hands onStarted the conversation a settled start for this member opened,
// when no form for its key is mounted to apply it; a start still running is
// checked again once it settles. Keys begin with the member id, so another
// account in the same tab never takes it.
function takeUnclaimedStarts(memberId, onStarted, live) {
  if (!memberId || !live()) return;
  for (const [key, entry] of firstMessageStarts) {
    if (!key.startsWith(`${memberId}:`)) continue;
    if (entry.pending) {
      // Runs after the submit handler has stored the outcome or handed it to
      // a mounted form.
      entry.pending.then(() => takeUnclaimedStarts(memberId, onStarted, live));
    } else if (entry.settled?.conversationId && !firstMessageForms.get(key)) {
      firstMessageStarts.delete(key);
      onStarted(entry.settled.conversationId, key);
    }
  }
}

// Only a returned conversation id is a started conversation. Anything else,
// such as a start superseded by a newer session, keeps the draft.
function firstMessageOutcome({ result, failure }) {
  if (result?.practice && !result.conversationId) return { practice: result.message };
  if (result?.conversationId) return { conversationId: result.conversationId };
  return { failure: failure ?? new Error("The conversation was not started.") };
}

// `visibility` is the who-can-read sentence for this form's conversation (the
// steward statement unless the form addresses one person). `renderRefusal`
// offers a next step under a refusal the server explains; it gets the
// translated refusal key and the text still in the box.
function peerSendUnconfirmed(error) {
  return error?.status >= 500 || !error?.code && !["peer_session_changed", "officer_unavailable", "officer_contact_limit"].includes(error?.details);
}

// Which line a thrown Send-request failure gets. The session-bound
// writer stops the send before anything leaves when it cannot verify who
// is signed in; a server answer carrying a SQLSTATE wrote nothing (42501
// is its authentication refusal); a throw with no code is a lost reply and
// may have sent the request. Only the server's own requested:false answer
// keeps the uniform unavailable line, and it never reaches this helper.
function peerRequestFailureKey(error) {
  if (error?.name === "PeerSessionChanged" || ["peer_session_changed", "writer_session_changed"].includes(error?.details)) {
    return "inbox.peerRequestNotSent";
  }
  if (error?.code === "42501") return "inbox.peerRequestSignIn";
  return error?.code ? "inbox.peerRequestFailed" : "inbox.peerRequestUnconfirmed";
}

function FirstConversationForm({ onStart, onStarted, t, draftKey = "", keyedOfficer = false, visibility = null, renderRefusal = null, unavailableKey = null, renderUnavailable = null, existsKey = null, staffTo = null }) {
  const formId = useId();
  const [draft, setDraftState] = useState(() => (draftKey && firstMessageDrafts.get(draftKey)) || "");
  function setDraft(value) {
    setDraftState(value);
    if (!draftKey) return;
    if (!value.trim()) {
      endFirstMessageRevision(draftKey);
      if (error === "offline.unconfirmed") setError(false);
    }
    if (value) firstMessageDrafts.set(draftKey, value);
    else firstMessageDrafts.delete(draftKey);
  }
  // A step-up reads the store itself, whatever conversation is open.
  useStepUpText(draftKey ? stepUpMessageKey(firstMessageKey(draftKey)) : null, () => undefined, (kept) => { if (!draft) setDraft(kept); });
  const [busy, setBusy] = useState(() => Boolean(draftKey && firstMessageStarts.get(draftKey)?.pending));
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState(false);
  const [practice, setPractice] = useState(null);
  const mounted = useRef(false);
  const apply = useRef(null);
  apply.current = (outcome) => {
    setBusy(false);
    if (draftKey) setDraftState(firstMessageDrafts.get(draftKey) || "");
    else if (!outcome.failure) setDraftState("");
    // A refusal the server explains (such as no steward assigned yet) reads
    // as that explanation; anything else keeps the generic copy.
    if (outcome.failure) setError(outcome.unanswered || (keyedOfficer && peerSendUnconfirmed(outcome.failure))
      ? "inbox.peerMessageUnconfirmed"
      // With no answer the conversation may have started.
      : isUnansweredWrite(outcome.failure) ? "offline.unconfirmed"
      : existsKey && outcome.failure.code === "23505" ? existsKey
      : rpcErrorKeyStrict(outcome.failure, "inbox.startConversationError"));
    else if (outcome.practice) setPractice(outcome.practice);
    else onStarted(outcome.conversationId);
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!draftKey) return undefined;
    firstMessageForms.set(draftKey, (firstMessageForms.get(draftKey) || 0) + 1);
    return () => {
      const count = (firstMessageForms.get(draftKey) || 1) - 1;
      if (count) firstMessageForms.set(draftKey, count);
      else firstMessageForms.delete(draftKey);
    };
  }, [draftKey]);
  // Apply an outcome left for this key, or follow a start still running.
  useEffect(() => {
    if (!draftKey) return undefined;
    let live = true;
    const take = () => {
      const entry = firstMessageStarts.get(draftKey);
      if (!live || !entry?.settled) return;
      firstMessageStarts.delete(draftKey);
      apply.current(entry.settled);
    };
    const entry = firstMessageStarts.get(draftKey);
    if (entry?.pending) entry.pending.then(take);
    else take();
    return () => { live = false; };
  }, [draftKey]);
  return (
    <form className="inbox-first" onSubmit={(event) => runBusyWrite(busyWriteRef, "start", async () => {
      event.preventDefault();
      if (busy) return;
      const body = draft.trim();
      if (!body) return;
      setBusy(true);
      setError(false);
      const operationKeys = draftKey ? firstMessageKeys(draftKey) : null;
      const pending = new Promise((resolve) => resolve(operationKeys
        ? onStart(body, operationKeys.begin(body))
        : onStart(body)))
        .then((result) => ({ result }), (failure) => ({ failure }))
        .then(firstMessageOutcome);
      if (!draftKey) {
        const outcome = await pending;
        if (mounted.current) apply.current(outcome);
        return;
      }
      const entry = { pending };
      firstMessageStarts.set(draftKey, entry);
      const outcome = await pending;
      // A session that ended while this ran cleared its entry:
      // its outcome belongs to no one on this page and changes nothing.
      if (firstMessageStarts.get(draftKey) !== entry) {
        if (mounted.current) setBusy(false);
        return;
      }
      // Every form for this key was disabled while the request ran, so the
      // stored draft is still the submitted text: clear it only on success.
      if (outcome.failure) {
        if (!isConfirmedRefusal(outcome.failure)) markMessageDraftSendUnconfirmed(firstMessageKey(draftKey), body, messageDraftSession());
        if (isUnansweredWrite(outcome.failure)) operationKeys.lose(body);
        else operationKeys.refuse(body);
        if (keyedOfficer) outcome.unanswered = afterUnansweredTry(operationKeys, body, outcome.failure);
      } else {
        confirmMessageDraftSend(firstMessageKey(draftKey), body);
        firstMessageDrafts.delete(draftKey);
        endFirstMessageRevision(draftKey, operationKeys);
      }
      firstMessageStarts.set(draftKey, { settled: outcome });
      if (mounted.current) {
        firstMessageStarts.delete(draftKey);
        apply.current(outcome);
      }
    }, event)}>
      {/* #6876: said before the member writes when the server already knows
          nobody could read this message, with the same way out as a refusal. */}
      {unavailableKey && !error && (
        <div className="inbox-first__unavailable" role="status">
          <p id={`${formId}-unavailable`}>{t(unavailableKey)}</p>
          {renderUnavailable ? renderUnavailable(draft) : null}
        </div>
      )}
      {practice && <p role="status">{t(DEMO_MESSAGE_PRACTICE)} {practice.body}</p>}
      <label htmlFor={`${formId}-message`}>{staffTo ? t("inbox.firstMessageTo", { name: staffTo }) : t("inbox.firstMessageLabel")}</label>
      {/* Said before the first word is stored, not only once a thread exists. */}
      <p id={`${formId}-visibility`} className="inbox-visibility">{visibility ?? conversationVisibility(t, { kind: "steward" })}</p>
      <BusyTextarea id={`${formId}-message`} aria-describedby={`${unavailableKey && !error ? `${formId}-unavailable ` : ""}${formId}-visibility ${formId}-limit`} maxLength={MESSAGE_BODY_MAX} required value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={t(staffTo ? "inbox.firstMessageToPlaceholder" : "inbox.firstMessagePlaceholder")} pending={busy} />
      <MessageLengthHint id={`${formId}-limit`} value={draft} max={MESSAGE_BODY_MAX} />
      <BusyButton type="submit" className="dialog-primary" pending={busy}>{busy ? t("inbox.startingConversation") : t("inbox.startConversation")}</BusyButton>
      {error && <p role="alert">{rpcErrorTextAtRender(t, // Only the words sent before can go again as the same message.
        error === "offline.unconfirmed" && draftKey && firstMessageOperations.get(draftKey)?.canRepeat(draft.trim()) ? "offline.unconfirmedMessage" : error)}</p>}
      {error && renderRefusal ? renderRefusal(error, draft) : null}
    </form>
  );
}


// A reader's draft. The device-parity state still mirrors it to a
// paired device; the message-draft store keeps it after the reader unmounts,
// under the member and the conversation, and the reader starts from it.
function useMessageDraft(memberId, kind, conversationId) {
  const storeKey = messageDraftKey(memberId, kind, conversationId);
  const [draft, setDraft] = useDeviceParityState(`messages.${kind}.${memberId}.${conversationId}.draft`, () => readMessageDraft(storeKey));
  const [, setStoreVersion] = useState(0);
  // A step-up reads the store itself, which knows what is being sent.
  useStepUpText(memberId && conversationId ? stepUpMessageKey(storeKey) : null, () => undefined,
    (text) => setDraft((current) => current || text));
  useEffect(() => { writeMessageDraft(storeKey, draft); }, [storeKey, draft]);
  // A clear or restore made by a send that settled after its reader closed
  // reaches the reader on show through here, never through a detached setter.
  useEffect(() => subscribeMessageDraft(storeKey, () => {
    const stored = readMessageDraft(storeKey);
    setDraft((current) => (current === stored ? current : stored));
    setStoreVersion((version) => version + 1);
  }), [storeKey, setDraft]);
  return [draft, setDraft, storeKey];
}

function matchesInbox(item, filter, lowered) {
  if (filter === "unread" && !isInboxItemUnread(item)) return false;
  if (filter !== "all" && filter !== "unread" && item.type !== filter) return false;
  return !lowered || rowMatches(item, lowered) || Boolean(findInMessages(item, lowered));
}

// Accents and case aside: "reunion" finds "Reunión".
function rowMatches(item, lowered) {
  const typed = foldForSearch(lowered);
  // A lone accent mark is no word.
  return Boolean(typed) && foldForSearch(`${item.title} ${item.preview} ${item.meta}`).includes(typed);
}

// A result found inside the conversation shows the message that
// matched, and opens at it.
function foundMessage(item, lowered) {
  return lowered && !rowMatches(item, lowered) ? findInMessages(item, lowered) : null;
}

function focusComposer(workspace) {
  workspace.current?.querySelector('.inbox-composer [name="message"]')?.focus();
}

// Shown only when the keyboard reaches it: past the messages to the box.
function SkipToMessageBox() {
  const { t } = useLang();
  return <button type="button" className="message-skip" onClick={(event) => {
    event.currentTarget.closest(".app-dialog, .inbox-detail, .ug-msg-thread")?.querySelector('.inbox-composer [name="message"]')?.focus();
  }}>{t("inbox.skipToMessageBox")}</button>;
}

// Says who wrote a message where only its side and colour show it.
function MessageAuthor({ children }) {
  return <span className="sr-only">{children}: </span>;
}

function PausedReply({ draftKey, itemsApi, name, reading, onReturn }) {
  const { t } = useLang();
  // Delivery can finish after the reader closed. Never offer to resume a
  // sent message, or copy its contents into the list.
  const textState = useSyncExternalStore(
    useCallback((notify) => subscribeMessageDraft(draftKey, notify), [draftKey]),
    () => (messageDraftSendPending(draftKey) ? "pending" : readMessageDraft(draftKey).trim() ? "text" : "empty"),
  );
  // A task or form card waiting on its own is a draft too, so Resume
  // stays after another result opens.
  const [attached] = useConversationAttachment(draftKey, itemsApi);
  const hasDraft = textState === "text" || (textState === "empty" && Boolean(attached));
  if (reading && !hasDraft) return null;
  return (
    <div className="inbox-return" aria-live="polite">
      <button type="button" className="inbox-head__action" onClick={onReturn}>
        {name ? t(hasDraft ? "inbox.resumeDraft" : "inbox.returnTo", { name }) : t("inbox.returnConversation")}
      </button>
    </div>
  );
}

const PEER_LIST_WINDOW = 50;
// A full list shows only the most recent conversations. Its missing target
// may still exist, so report the list's limit and keep looking on refresh.
function peerLandingVerdict(list, id) {
  if (!list || list.unavailable === true || list.available !== true) return "failed";
  const conversations = list.conversations || [];
  if (conversations.some((item) => item.id === id)) return "found";
  return conversations.length >= PEER_LIST_WINDOW ? "notRecent" : "gone";
}

export function MessagesView({ conversationItemsApi = null, onOpenNamedItem = null, practiceMessages = null, practiceConversations = null, announcementContext = null, alt = false, onOpenHome = null, data: sourceData, onMessageRedacted = () => {}, onProfile, onAssistant, onSendMessage, onSendTaskMessage, onStartConversation = null, onStartStewardConversation = null, stewardMessageAvailable = null, memberUnions = null, conversationUnions = null, memberUnionsPending = false, stewardPresence = null, onReadConversation, onCatchUpRead = null, onMarkConversationUnread = null, onReadBroadcast, onOpenTopics, onOpenTasks, onOpenCases, onRequestSteward = null, messagingApi, peerContactApi = null, onPeerContactChange = null, officerDirectoryApi = null, coversRegion = false, onStartOfficerConversation = null, crossChapterApi = null, onNotice = () => {}, onCreateTaskFromSource = null, onResolveSourceTask = null, renderConnectedActions = null, onOpenTask = null, engagementSession = null, engagementClient = null, replyThreadsClient: threadsClient = undefined, focus = null, desktop = false, staffAccess = false, visitorMessageWorkflow = null, noticeDesk = null, onRetryNoticeAudience = null, personalReminders = null, notificationOpenIntent = null, onRetryChannels = null, onBlockChange = null, conversationsStale = false, connectedReminders = null }) {
  const { t, lang } = useLang();
  const messageZone = useMessageZone(sourceData?.member?.chapterId ?? null);
  // #9527: the page is named as the worn hat's rail names it (Inbox under a
  // staff hat, Messages for a member), so an organization's rename of either
  // reaches the heading and the tab too.
  const pageName = t(staffAccess ? "nav.inbox" : "nav.messages");
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const pageLede = t(staffAccess ? "altShell.msgLedeStaff" : "altShell.msgLede");
  const [tombstones, setTombstones] = useState([]);
  const [cancelledReminderIds, setCancelledReminderIds] = useState([]);
  const [reminderCancelFailures, setReminderCancelFailures] = useState(() => new Set());
  const [practicedReminderId, setPracticedReminderId] = useState(null);
  const [pendingSteward, setPendingSteward] = useState(null);
  // REQ-UG-MEMBER-OFFICER-MESSAGING-AND-VISIBILITY-20261030: the
  // officer the member chose to write to, before the first message exists.
  const [pendingOfficer, setPendingOfficer] = useState(null);
  // The first message to the Stewards of the open union, asked for by
  // a member whose general conversation belongs to another union.
  const [pendingGeneral, setPendingGeneral] = useState(false);
  const unionName = useKnownOrganizationName();
  const [officersOpen, setOfficersOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // The caller's
  // cross-chapter list, read once so the entry shows only to someone who
  // holds an enabled access level.
  const [crossChapter, setCrossChapter] = useState(null);
  const [crossChapterOpen, setCrossChapterOpen] = useState(false);
  // A link or search hit can name one exact message inside a conversation (or a
  // task conversation). It is a one-shot landing instruction, consumed by the
  // thread that shows it and dropped as soon as the member opens anything by hand.
  // { conversationId | taskId, messageId }
  const [landing, setLanding] = useState(null);
  // What the exact-source loader returned for a landing the loaded list could not
  // satisfy, and how that request stands. Peer notices can also be "notRecent".
  const [landed, setLanded] = useState(null);
  const [landingStatus, setLandingStatus] = useState(null);
  // The same for a task conversation (messagingApi.loadTaskLanding): the board's
  // window is not proof that a task or its message is absent.
  const [landedTask, setLandedTask] = useState(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [channelsRetrying, setChannelsRetrying] = useState(false);
  const landingRun = useRef(0);
  // The landing (object) already asked about. A replacement landing
  // for the same message is a new object and is asked again, so its own
  // answer (a refusal too) is honoured; a stale pass over the same landing is
  // not.
  const requestedLanding = useRef(null);
  // Announcements older than the boot's newest MEMBER_ANNOUNCEMENT_LIMIT,
  // paged in on request, and whole-history search matches. Kept for the member
  // they were read for, merged after the boot rows, never in place of them.
  // `cursor` is the last row the history read fetched (its next page starts
  // strictly after it); `startedFrom` is the boot's oldest time when paging
  // began; `verifying` hides every cached row while a refresh rechecks them.
  const [olderAnnouncements, setOlderAnnouncements] = useState(() => ({ memberId: sourceData.member?.id ?? null, items: [], searched: [], hasMore: true, loading: null, failed: null, searchedFor: "", cursor: null, startedFrom: null, verifying: false }));
  const announcementMemberId = sourceData.member?.id ?? null;
  const announcementHistory = olderAnnouncements.memberId === announcementMemberId ? olderAnnouncements : null;
  const announcementCacheRef = useRef(olderAnnouncements);
  announcementCacheRef.current = olderAnnouncements;
  // Each Messages refresh (a new boot list) starts a new generation: a read in
  // flight from an older one is dropped when it lands.
  const announcementGeneration = useRef(0);
  // The loaded list, not the one in the language on screen: a language switch
  // or an unrelated update rebuilds that one from the same boot list, and is
  // not a refresh.
  const bootBroadcasts = languageListSource(sourceData.broadcasts);
  const bootOldestAt = sourceData.broadcasts.reduce((oldest, row) => (!oldest || row.publishedAt < oldest ? row.publishedAt : oldest), null);
  // A refresh can follow a retraction or a
  // change to the member's chapter, unit or committee audience. Cached older
  // and searched rows are hidden at once and kept only if the session-bound,
  // unretracted table read still returns them; a failed recheck drops them all.
  useEffect(() => {
    announcementGeneration.current += 1;
    const generation = announcementGeneration.current;
    const cache = announcementCacheRef.current;
    const memberAtStart = announcementMemberId;
    const cachedIds = cache.memberId === memberAtStart ? [...new Set([...cache.items, ...cache.searched].map((row) => row.id))] : [];
    if (!cachedIds.length || !engagementClient) {
      setOlderAnnouncements((current) => (current.loading ? { ...current, loading: null } : current));
      return;
    }
    setOlderAnnouncements((current) => ({ ...current, verifying: true, loading: null }));
    const settle = (kept) => setOlderAnnouncements((current) => {
      if (announcementGeneration.current !== generation || current.memberId !== memberAtStart) return current;
      const keep = (rows) => (kept ? rows.filter((row) => kept.has(row.id)) : []);
      // A boot that moved past where paging began pages again from its new boundary.
      const restart = !kept || current.startedFrom !== bootOldestAt;
      return {
        ...current, items: keep(current.items), searched: keep(current.searched), verifying: false,
        ...(restart ? { cursor: null, startedFrom: null, hasMore: true } : {}),
        ...(kept ? {} : { searchedFor: "", searchCapped: false }),
      };
    });
    revalidateMemberAnnouncements(engagementClient, cachedIds).then(settle, () => settle(null));
  }, [bootBroadcasts]); // eslint-disable-line react-hooks/exhaustive-deps -- a new boot list is the refresh signal
  const openUnionId = sourceData?.member?.organizationId ?? null;
  const data = useMemo(() => tombstones.reduce(applyMessageTombstone, {
    ...sourceData,
    conversations: [
      ...(practiceConversations || []).filter((item) => item.ownerId === sourceData.member.id
        && item.organizationId === sourceData.member.organizationId
        && item.chapterId === sourceData.member.chapterId).map((item) => item.conversation),
      ...sourceData.conversations,
    ].map((row) => demoConversationPreview(withSystemSenderLabels(row, t), practiceMessages?.get(row.id),
      t("inbox.demoMessageLabel"), (date) => conversationDateLabel(date, lang))),
    broadcasts: [
      ...sourceData.broadcasts,
      ...(announcementHistory?.verifying ? [] : [...(announcementHistory?.items ?? []), ...(announcementHistory?.searched ?? [])])
        .filter((row, index, rows) => !sourceData.broadcasts.some((shown) => shown.id === row.id)
          && rows.findIndex((other) => other.id === row.id) === index),
    ].map((row) => withAnnouncementSenderLabel(row, t)),
  }), [tombstones, sourceData, t, lang, practiceMessages, practiceConversations, announcementHistory]);
  const unionScope = { openUnionId, unions: memberUnions };
  // Which union's Stewards a conversation is with, said only to a member of
  // more than one. Until the server has named another union of theirs, or on a
  // database that cannot yet, it reads "another union of yours".
  const unionFacts = useMemo(() => ({ unions: memberUnions, openUnionId, openName: unionName, openCanRead: stewardMessageAvailable, told: conversationUnions }),
    [conversationUnions, memberUnions, openUnionId, stewardMessageAvailable, unionName]);
  const unionNote = useCallback((row) => {
    const words = conversationUnionWords(row, unionFacts);
    if (!words) return "";
    if (words.standing === "left") return words.name ? t("inbox.unionLeftNamed", { union: words.name }) : t("inbox.unionLeft");
    if (words.name) return t("inbox.unionOpen", { union: words.name });
    return t(words.standing === "open" ? "inbox.unionOpenUnnamed" : "inbox.unionOther");
  }, [unionFacts, t]);
  function reconcileMessage(message) {
    if (!message.redacted_at) return;
    setTombstones((current) => [...current.filter((row) => row.id !== message.id), message]);
    onMessageRedacted(message);
  }
  // onProfile/onAssistant stay in the signature (App passes them via {...shared});
  // the global mobile top bar owns those controls now, so this view renders no
  // top chrome of its own. Referenced here so the contract is explicit.
  void onProfile; void onAssistant;
  const [query, setQuery] = useDeviceParityState("messages.query", "");
  const [filter, setFilter] = useDeviceParityState("messages.filter", "all");
  const [conversationId, setConversationId] = useDeviceParityState("messages.conversationId", null);
  // Opening read acknowledgments per conversation, not yet sent or on their way.
  const openingReads = useRef(new Map());
  // The opening reads that landing openers (a link or search
  // result with a message, Return, a Later open) queued, each under its
  // landing's key, so a refusal of that landing cancels only its own reads:
  // never a manual open's, never another landing's.
  // A receipt whose exact message is not loaded yet is held until the
  // landing's read confirms that message, and never sent if it is refused. A
  // confirmed receipt (its message loaded or confirmed) is immune to a later
  // refusal of another opening of the same message.
  const landingReads = useRef([]);
  const landingReadKey = (next) => [next.conversationId ?? "", next.taskId ?? "", next.messageId ?? ""].join("\u001f");
  const queueLandingRead = (next, id, options) => {
    const loaded = !next.messageId || data.conversations.find((item) => item.id === id)?.messages?.some((item) => item.id === next.messageId);
    // A new opening supersedes every earlier one still held (one landing at a
    // time), so a superseded hold is never sent later.
    const kept = landingReads.current.filter((item) => !item.held && !item.entry.sent && !item.entry.cancelled);
    landingReads.current = [...kept, loaded
      ? { key: landingReadKey(next), id, entry: sendOpeningRead(id, options), confirmed: true }
      : { key: landingReadKey(next), id, options, held: true, landing: next }];
  };
  // The conversation selected as of the last render, for a confirmation that
  // arrives later: a receipt goes only while its conversation is still open.
  const selectedConversation = useRef(conversationId);
  selectedConversation.current = conversationId;
  // Drops held receipts (all of them, or those for conversations other than
  // the one still open); confirmed ones stay.
  const dropHeldLandingReads = (keepFor = null) => {
    landingReads.current = landingReads.current.filter((item) => !item.held || (keepFor !== null && item.id === keepFor));
  };
  // Leaving a conversation (Back, another selection) retires
  // the receipts held for it, so reopening it later cannot revive them.
  useEffect(() => { dropHeldLandingReads(conversationId ?? "\u0000"); }, [conversationId]);
  // The landing's exact message was confirmed: the receipt this same opening
  // held goes now, if its conversation is still open; otherwise it is
  // dropped. (Through a ref, so the landing read effect needs no extra
  // dependency.)
  const confirmLandingReads = useRef(null);
  confirmLandingReads.current = (opening) => {
    landingReads.current = landingReads.current.flatMap((item) => {
      if (!item.held || item.landing !== opening) return [item];
      if (selectedConversation.current !== item.id) return [];
      return [{ key: item.key, id: item.id, entry: sendOpeningRead(item.id, item.options), confirmed: true }];
    });
  };
  const [broadcastId, setBroadcastId] = useDeviceParityState("messages.broadcastId", null);
  // REQ-UG-CHAPTER-NOTICE-GLOW-COLOURS-20261113 (#8627): the chapter
  // and glow colour of each chapter notice, read the first time an
  // announcement is opened in a session (only its reading tile glows) and
  // again only for announcements that read did not cover, so the inbox list
  // and a return to Messages issue no reads. The fixture app has no client and
  // brings its own map. A failed read (an older database, a refused session)
  // leaves every tile without a glow.
  const [loadedNoticeChapters, setLoadedNoticeChapters] = useState(null);
  const broadcastIdList = sourceData.broadcasts.map((item) => item.id).join("\n");
  const readingBroadcast = Boolean(broadcastId) && sourceData.broadcasts.some((item) => item.id === broadcastId);
  useEffect(() => {
    if (!engagementClient || !readingBroadcast) return undefined;
    let active = true;
    const memberId = data.member?.id || null;
    noticeChaptersFor(engagementClient, broadcastIdList.split("\n"), memberId).then((value) => { if (active) setLoadedNoticeChapters({ memberId, value }); }, () => {});
    return () => { active = false; };
  }, [engagementClient, readingBroadcast, broadcastIdList, data.member?.id]);
  // Colours read for one member are never shown to
  // another; a changed member waits for their own read.
  const noticeChapters = (loadedNoticeChapters?.memberId === (data.member?.id || null) ? loadedNoticeChapters.value : null)
    ?? sourceData.noticeChapters ?? null;
  const [taskThreadId, setTaskThreadId] = useDeviceParityState("messages.taskThreadId", null);
  const [peerConversationId, setPeerConversationId] = useDeviceParityState("messages.peerConversationId", null);
  const [writtenPeers, setPeerWorkspace] = useDeviceParityState("messages.peerWorkspace", () => data.peerContact || null);
  // Whoever wrote the list, a chat that is held blocked is shown blocked.
  const peerWorkspace = peerContactApi?.keepBlocks?.(writtenPeers) ?? writtenPeers;
  const [contactsOpen, setContactsOpen] = useState(false);
  // Catch up opens over Messages with the unread
  // steward conversations and channels; its button carries their count.
  const [catchUpOpen, setCatchUpOpen] = useState(false);
  // A dialog over the reading pane (Contacts, Catch up, Write to an
  // officer, Other chapters) hides an announcement selected under it.
  const paneCovered = contactsOpen || catchUpOpen || officersOpen || crossChapterOpen;
  // Which Announcements
  // task the desktop reading pane shows while nothing is open in it.
  const [announcementTask, setAnnouncementTask] = useState(null);
  const memberId = data.member?.id || "";
  const replyThreadScope = JSON.stringify([memberId, data.member?.organizationId, data.member?.chapterId, data.roles, staffAccess]);
  // The App hands Threads its own client (a shared demo persona's marks stay in
  // the visit); without one Threads reads as engagement does.
  const replyThreadsClient = threadsClient === undefined ? engagementClient : threadsClient;
  const [replyThreadCount, setReplyThreadCount] = useReplyThreadsCount(replyThreadsClient, replyThreadScope);

  // Later's counts for the filter chip, as the Later list last read
  // them (undefined: not read yet, so no number; null: they could not be read,
  // so a dash). Nothing is read until Later is opened.
  const [laterCounts, setLaterCounts] = useState(undefined);
  useEffect(() => { setLaterCounts(undefined); }, [memberId]);
  // Another member's unsent replies leave the page's draft store.
  useEffect(() => { forgetOtherMembersDrafts(memberId); }, [memberId]);
  // Read-state changes do not change every other inbox timestamp. Cache the
  // rendered dates within this member/language's mounted inbox, keeping the
  // shared formatter's locale, clock and time-zone behavior intact.
  const inboxDate = useMemo(() => {
    const dates = new Map();
    return (value) => {
      if (!dates.has(value)) dates.set(value, messageTime(value, lang, messageZone));
      return dates.get(value);
    };
  // Reset even when the next account happens to carry the same timestamps.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId, lang, messageZone]);
  const inboxTitleCompare = useMemo(() => new Intl.Collator(lang).compare, [lang]);
  const accountWorkflow = useMessageWorkflowPreference(visitorMessageWorkflow ? "" : memberId);
  const [workflow] = visitorMessageWorkflow ?? accountWorkflow;
  // Below the desktop split the list has no bounded pane of its own, so it
  // shows a page at a time; a new filter, search or layout starts over.
  const [narrowWindow, setNarrowWindow] = useState({ key: null, count: INBOX_PAGE });
  const [desktopWindow, setDesktopWindow] = useState({ key: null, page: 1 });
  const inboxListRef = useRef(null);
  const focusPage = useRef(false);
  // A first conversation that started while its form was gone (the member
  // left Messages, or the new conversation already replaced the empty inbox)
  // is still the one to open.
  useEffect(() => {
    let live = true;
    // StrictMode cleans up and replays effects before microtasks run. Leave
    // the start for the live setup, after device-parity state is registered.
    const onStarted = (id, key = "") => {
      // Consume the start, but keep an explicit URL/search destination. Its
      // landing effect runs before this deferred claim (or a pending result).
      const params = new URLSearchParams(window.location.search);
      // A filtered list (a notice's ?filter= landing) and a two-person
      // conversation link are destinations too.
      if (params.get("conversation") || params.get("broadcast") || params.get("taskThread") || params.get("task")
        || params.get("peerConversation") || MESSAGE_FILTERS.includes(params.get("filter"))
        || focus?.conversationId || focus?.broadcastId || focus?.startStewardUserId || focus?.startOfficerUserId) return;
      // An officer conversation is a two-person conversation, not a steward thread.
      if (key.includes(":officer:")) {
        setPeerConversationId(id);
        setConversationId(null);
        return;
      }
      setConversationId(id);
      setPeerConversationId(null);
    };
    queueMicrotask(() => takeUnclaimedStarts(memberId, onStarted, () => live));
    return () => { live = false; };
  }, [memberId, data.conversations, setConversationId, setPeerConversationId, focus]);
  const [briefingExpanded, setBriefingExpanded] = useState(false);

  // A real server refresh replaces the shared snapshot once. Both paired trees
  // run this effect, but the shared setter computes the same value and never
  // depends on the local peer state, so it cannot form a reset loop.
  useEffect(() => setPeerWorkspace(data.peerContact || null), [data.peerContact, setPeerWorkspace]);

  // Links are applied when the view mounts, and again when the address changes
  // underneath it: the app's navigate() does not remount a view that is already on
  // screen (a reminder's source link followed from Messages itself), and an address
  // that did not change is never applied twice unless a notice opens it again.
  const routeSearch = typeof window === "undefined" ? "" : window.location.search;
  // A link or search result that would close
  // the open task conversation waits while a send from that dialog is
  // pending, so a refusal or an unconfirmed answer still shows in the dialog
  // that holds the text and its retry key. The send and the held navigation
  // belong to the dialog that started the send (its owner token): only that
  // dialog's send can end the wait, a confirmed send follows the held
  // navigation, and closing the dialog follows it and forgets the send. Any
  // newer link or search result that applies replaces or clears it.
  const taskSendOwnerRef = useRef(null);
  const heldNavigationRef = useRef(null);
  const [released, setReleased] = useState({ link: 0, focus: 0 });
  // A navigation already waiting on the dialog's newer draft holds
  // the next one too, with no send in flight.
  // The dialog whose confirmed send released a navigation, until that
  // replay is handled. Text typed after the confirmation, before the replay
  // commits, makes the replay wait like text typed during the send. (class,): a hold and its replay belong to the reader
  // who made them, and a replay token lives for one pass of its own handler.
  const replayingRef = useRef(null);
  const readerNow = useRef(memberId);
  readerNow.current = memberId;
  // A queued replay made for another reader: that pass of the link or result
  // handler does nothing when the replay is all it carries (the reader
  // changed before it ran). A new link or result for the new reader
  // in the same pass still applies; the stale replay is dropped either way.
  const replayForOtherReader = (fresh) => {
    const token = replayingRef.current;
    if (!token || token.reader === readerNow.current) return false;
    replayingRef.current = null;
    return !fresh;
  };
  const linkInputs = useRef(null);
  const focusInput = useRef(null);
  const holdForTaskSend = (kind) => {
    // The first handler that leaves the task takes the replay, whichever kind
    // of navigation it is; an unused token expires after both handlers run.
    const token = replayingRef.current;
    replayingRef.current = null;
    const replaying = token?.reader === readerNow.current ? token.owner : null;
    const held = heldNavigationRef.current;
    // A navigation waiting on kept text holds a new one only while that text
    // is still unsent: once it is erased, the reader's new choice applies.
    const waiting = held?.forDraft && held.reader === readerNow.current && held.owner.unsent?.() ? held.owner
      : (replaying?.unsent?.() ? replaying : null);
    const owner = taskSendOwnerRef.current || waiting;
    // A replay that goes ahead closes its dialog; text typed after
    // this check is kept for the task's next opening.
    if (!taskThreadId || !owner) {
      if (replaying) replaying.replayApplied = true;
      return false;
    }
    heldNavigationRef.current = { owner, kind, forDraft: !taskSendOwnerRef.current, reader: readerNow.current };
    return true;
  };
  const releaseHeldNavigation = (owner, replay = false) => {
    const held = heldNavigationRef.current;
    if (!held || held.owner !== owner) return;
    heldNavigationRef.current = null;
    // Another reader's held navigation is dropped, never replayed for them.
    if (held.reader !== readerNow.current) { replayingRef.current = null; return; }
    replayingRef.current = replay ? { owner, kind: held.kind, reader: held.reader } : null;
    setReleased((current) => ({ ...current, [held.kind]: current[held.kind] + 1 }));
  };
  const taskSend = {
    started: (owner) => {
      taskSendOwnerRef.current = owner;
      if (heldNavigationRef.current?.owner === owner) heldNavigationRef.current.forDraft = false;
    },
    // A confirmed send whose dialog still holds newer text the reader
    // typed meanwhile keeps the navigation held, until that text is sent or
    // the dialog is closed, so the replay never discards it.
    ended: (owner, confirmed, newerDraft = false) => {
      if (taskSendOwnerRef.current !== owner) return;
      taskSendOwnerRef.current = null;
      if (confirmed && !newerDraft) releaseHeldNavigation(owner, true);
      else if (confirmed && heldNavigationRef.current?.owner === owner) heldNavigationRef.current.forDraft = true;
    },
    closed: (owner) => {
      if (taskSendOwnerRef.current === owner) taskSendOwnerRef.current = null;
      // A token queued for the reader who just left stays, so the handler's
      // pass can tell it is stale and skip it.
      if (replayingRef.current?.owner === owner && replayingRef.current.reader === readerNow.current) replayingRef.current = null;
      releaseHeldNavigation(owner);
    },
  };
  // #9173: each notice opened into Messages is applied again even when
  // its address is the one already shown (a second notice for the same
  // conversation after the member chose another by hand).
  // An open of another screen leaves the last one in place.
  const openedIntoMessages = typeof notificationOpenIntent?.path === "string"
    && notificationOpenIntent.path.startsWith("/m/messages") ? notificationOpenIntent.id : null;
  const [messagesOpenIntent, setMessagesOpenIntent] = useState(openedIntoMessages);
  if (openedIntoMessages !== null && openedIntoMessages !== messagesOpenIntent) setMessagesOpenIntent(openedIntoMessages);
  const [pendingPeerLanding, setPendingPeerLanding] = useState(null);
  // The loader's two-person list when the notice was opened. A
  // list that arrives after it and lacks the conversation is judged by
  // peerLandingVerdict: a failed read offers Try again, a full window explains
  // that the conversation was not in the recent list,
  // and only a loaded shorter list says the message is no longer available.
  const peerLandingBase = useRef(null);
  // This view's own update of the two-person list (a send, a read
  // state) comes back from the app as data. It is not a fresh read: it never
  // says a pending link is gone and never retires a Try again read. The app
  // hands back the exact object it publishes (onPeerContactChange), so only
  // that object counts as an echo; every loader read is a new object.
  const localPeerEcho = useRef(null);
  // Counts this view's own updates of the list, so a Try again answer read
  // before one of them never replaces what it confirmed.
  const localPeerRevision = useRef(0);
  // The newest two-person list from a read (not an echo) and the pending
  // landing, for a Try again read that settles later: its answer counts only
  // while both are still the ones it started from.
  const latestPeerContact = useRef(data.peerContact);
  if (data.peerContact !== localPeerEcho.current) latestPeerContact.current = data.peerContact;
  const latestPendingPeer = useRef(pendingPeerLanding);
  latestPendingPeer.current = pendingPeerLanding;
  useEffect(() => {
    if (!pendingPeerLanding) return;
    // Something else chosen meanwhile wins over a landing still waiting.
    if (conversationId || broadcastId || taskThreadId) { setPendingPeerLanding(null); return; }
    if (!(peerWorkspace?.conversations || []).some((item) => item.id === pendingPeerLanding)) {
      const reread = data.peerContact;
      if (!reread) return;
      const verdict = peerLandingVerdict(reread, pendingPeerLanding);
      if (reread === localPeerEcho.current) peerLandingBase.current = reread;
      if (reread === peerLandingBase.current) {
        // The list already on screen can explain its limit while the notice's
        // refresh runs. Only a fresh read can say the target is gone.
        if (verdict === "notRecent") setLandingStatus((current) => current ?? "notRecent");
        return;
      }
      // Each list that arrives is judged once.
      peerLandingBase.current = reread;
      if (verdict === "failed") setLandingStatus("failed");
      else if (verdict === "notRecent") setLandingStatus("notRecent");
      else if (verdict === "gone") { setPendingPeerLanding(null); setLandingStatus("unavailable"); }
      return;
    }
    setPeerConversationId(pendingPeerLanding);
    setPendingPeerLanding(null);
    setLandingStatus(null);
  }, [pendingPeerLanding, peerWorkspace, data.peerContact, conversationId, broadcastId, taskThreadId, setPeerConversationId]);
  useEffect(() => {
    const lastLink = linkInputs.current;
    linkInputs.current = { routeSearch, messagesOpenIntent };
    const freshLink = !lastLink || lastLink.routeSearch !== routeSearch || lastLink.messagesOpenIntent !== messagesOpenIntent;
    if (replayForOtherReader(freshLink)) return;
    let params;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const conversation = params.get("conversation");
    const broadcast = params.get("broadcast");
    // `taskThread` is the connected-workflow route; `task` remains its alias.
    const taskConversation = params.get("taskThread") || params.get("task");
    // #9173: a private two-person message notice opens its conversation.
    const peerConversation = params.get("peerConversation");
    const message = params.get("message");
    const leavesTask = Boolean(conversation || broadcast || peerConversation || MESSAGE_FILTERS.includes(params.get("filter"))
      || (taskConversation && taskConversation !== taskThreadId));
    if (leavesTask && holdForTaskSend("link")) return;
    if (leavesTask || taskConversation) heldNavigationRef.current = null;
    // A link applied to a view that is already showing something supersedes any
    // landing still in hand (and, with it, an answer still on its way).
    if (conversation || broadcast || taskConversation || peerConversation) cancelLanding({ keepDeferredRead: true });
    const known = conversation && data.conversations.some((item) => item.id === conversation);
    // A conversation this loader never carried is still opened when the surface
    // can hydrate it exactly (messagingApi.loadSourceLanding); without that the
    // unknown id leaves the ordinary surface intact, as before.
    if (known || (conversation && messagingApi?.loadSourceLanding)) {
      retireDeferredRead();
      setFilter("all");
      setConversationId(conversation);
      // One selection at a time: a direct-conversation link closes an open
      // peer or task thread, so no surface pairs one recipient's header with
      // another's composer.
      setBroadcastId(null);
      setPeerConversationId(null);
      setTaskThreadId(null);
      const next = message || !known ? { conversationId: conversation, messageId: message || null } : null;
      if (next) setLanding(next);
      if (known && next) queueLandingRead(next, conversation);
      else if (known) sendOpeningRead(conversation);
    } else if (broadcast && data.broadcasts.some((item) => item.id === broadcast)) {
      retireDeferredRead();
      setFilter("all");
      setBroadcastId(broadcast);
      setConversationId(null);
      setPeerConversationId(null);
      setTaskThreadId(null);
      acknowledgeAnnouncement(broadcast);
    } else if (taskConversation && ((data.tasks || []).some((item) => item.id === taskConversation) || messagingApi?.loadTaskLanding)) {
      // A task's own conversation. An id the board window does not carry is asked
      // of the server (loadTaskLanding), never assumed absent.
      const knownTask = (data.tasks || []).some((item) => item.id === taskConversation);
      retireDeferredRead();
      setFilter("all");
      setConversationId(null);
      setBroadcastId(null);
      setPeerConversationId(null);
      setTaskThreadId(taskConversation);
      if (message || !knownTask) setLanding({ taskId: taskConversation, messageId: message || null });
    } else if (peerConversation) {
      // The member's own conversations only: the id is opened once the
      // two-person list (re-read when the notice arrived or was opened)
      // carries it; the landing state describes what the list can tell us.
      retireDeferredRead();
      setFilter("all");
      setConversationId(null);
      setBroadcastId(null);
      setTaskThreadId(null);
      // The pending link is the only selection while it waits. A
      // two-person conversation left open beside it would let a search that
      // matches it keep it, so the link was neither paused nor cancelled and
      // later opened and marked itself read without an explicit action. A link
      // to the conversation already open and loaded keeps it as it is, so an
      // in-flight Mark as unread, Details and the composer are not reset.
      const alreadyOpen = peerConversation === peerConversationId
        && (peerWorkspace?.conversations || []).some((item) => item.id === peerConversation);
      if (!alreadyOpen) setPeerConversationId(null);
      peerLandingBase.current = data.peerContact;
      setPendingPeerLanding(peerConversation);
    } else if (MESSAGE_FILTERS.includes(params.get("filter"))) {
      // REQ-UG-DEAD-IN-APP-LINKS-404-20261030: /m/announcements
      // redirects here with ?filter=announcement, so the typed address opens
      // the Announcements filter rather than the whole inbox.
      // A notice lands here too (reminders, and chapter channels) on
      // an inbox that may already show a reader or a search. The landing
      // shows the filtered list itself: close every reader (its unsent reply
      // stays in the message-draft store), drop a landing still in hand,
      // clear the search and close Details.
      cancelLanding();
      setConversationId(null);
      setBroadcastId(null);
      setPeerConversationId(null);
      setTaskThreadId(null);
      setQuery("");
      setFilter(params.get("filter"));
    }
    // Source links contain opaque ids and select only records already present
    // in this authorized loader; unknown ids leave the ordinary surface intact.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSearch, messagesOpenIntent, released.link]);

  // An announcement opened from a result while a task dialog is in
  // front (desktop) waits for that dialog to close before it is acknowledged
  // as read, for the reader who opened it. On the phone it opens on top.
  const deferredBroadcastRead = useRef(null);
  const taskInFront = useRef(false);
  // The announcement's text as rendered (desktop pane or phone
  // dialog). An inert ancestor means something covers it (a dialog here, or
  // the shell's command palette, Notifications or Profile).
  const announcementShown = useRef(null);
  const [coverChanged, setCoverChanged] = useState(0);
  // The observer watching for the cover to lift, while a request waits.
  const deferredCoverWatch = useRef(null);
  // Retires a waiting announcement read, and stops watching for it.
  const retireDeferredRead = () => {
    deferredBroadcastRead.current = null;
    deferredCoverWatch.current?.disconnect();
    deferredCoverWatch.current = null;
  };
  // What is selected now, and what was selected when a first message
  // started.
  const selectionNow = useRef("");
  selectionNow.current = [conversationId, broadcastId, peerConversationId, taskThreadId].map((value) => value ?? "").join("\u001f");
  const startedFrom = useRef(null);
  // Search deep-link: land on the item itself, mirroring a tap on it (the
  // open marks it read, like the click handlers below do). focus.tab remains
  // accepted for compatibility with older search results; the unified inbox
  // returns to All so the selected record is visible in context.
  useEffect(() => {
    const freshFocus = focusInput.current !== focus;
    focusInput.current = focus;
    if (replayForOtherReader(freshFocus)) return;
    if (!focus) return;
    const leavesTask = Boolean(focus.conversationId || focus.startOfficerUserId
      || (focus.startStewardUserId && findStewardConversation(data.conversations, focus.startStewardUserId, unionScope)));
    if (leavesTask && holdForTaskSend("focus")) return;
    if (leavesTask) heldNavigationRef.current = null;
    // A result that opens something else retires a waiting
    // announcement read at once (an announcement result sets its own below).
    if (leavesTask) retireDeferredRead();
    // A result that opens something supersedes a two-person link still
    // waiting, with its notice and any Try again read on its way. A direct
    // landing in hand is left alone: a result for the same message must not
    // lose the read that is fetching it.
    if (latestPendingPeer.current && (focus.conversationId || focus.startStewardUserId || focus.startOfficerUserId || focus.broadcastId)) cancelLanding();
    // A result naming an announcement as well opens the announcement
    // only, so the conversation it would hide is never marked read.
    if (focus.conversationId && !focus.broadcastId) {
      setFilter("all");
      setConversationId(focus.conversationId);
      setBroadcastId(null);
      setPeerConversationId(null);
      setTaskThreadId(null);
      if (focus.messageId) {
        const next = { conversationId: focus.conversationId, messageId: focus.messageId };
        setLanding(next);
        queueLandingRead(next, focus.conversationId);
      } else {
        // This opening sends its own read; an earlier opening
        // still held is superseded and never sent.
        dropHeldLandingReads();
        sendOpeningRead(focus.conversationId);
      }
    }
    // Contact pressed on a Steward. A conversation with them already in the
    // list opens (contacted, below); only without one does the
    // member write a first message, the one way such a conversation starts.
    if (focus.startStewardUserId) {
      setFilter("all");
      setConversationId(null);
      setPeerConversationId(null);
      setBroadcastId(null);
      setPendingOfficer(null);
      setPendingGeneral(false);
      setPendingSteward({ id: focus.startStewardUserId, name: focus.stewardName ?? null });
    }
    // Message pressed beside an officer under Who runs this chapter.
    if (focus.startOfficerUserId) {
      setFilter("all");
      setConversationId(null);
      setPeerConversationId(null);
      setBroadcastId(null);
      setTaskThreadId(null);
      setPendingSteward(null);
      setPendingGeneral(false);
      setPendingOfficer({ id: focus.startOfficerUserId, name: focus.officerName ?? null });
    }
    // The announcement is the one on screen before it is marked read.
    // A direct or two-person conversation would show instead, so both close
    // (and a landing in one ends). A task open in front stays, with any send
    // and draft it holds; the announcement is acknowledged once it closes.
    if (focus.broadcastId) {
      if (landing?.conversationId) cancelLanding();
      setFilter("all");
      setBroadcastId(focus.broadcastId);
      setConversationId(null);
      setPeerConversationId(null);
      // Covered by a task dialog (desktop, or the alternate
      // shell on a phone) or by Contacts, it waits until it is on screen.
      if (((desktop || alt) && taskInFront.current) || paneCovered) {
        retireDeferredRead();
        deferredBroadcastRead.current = { id: focus.broadcastId, memberId };
      }
      else {
        retireDeferredRead();
        acknowledgeAnnouncement(focus.broadcastId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers are inline props re-created every App render; including them would re-fire the mark-read write for the same focus on every render.
  }, [focus, released.focus]);
  // Declared after both handlers, so a replay token neither of
  // them took in this pass (one that returned to the same task) expires here.
  useEffect(() => { replayingRef.current = null; }, [released]);

  // Cold links. A link can name a conversation the loader never carried, or a
  // message older than what a loaded thread holds. When the surface can hydrate
  // (messagingApi.loadSourceLanding) the exact source is read under the member's
  // own scope and merged into what is visible; without it the view keeps its old
  // behaviour. One attempt per instruction however often `data` refreshes; a new
  // instruction, a manual open or an unmount supersedes the attempt, and a
  // superseded answer is dropped.
  const landingKey = landing ? [landing.conversationId ?? "", landing.taskId ?? "", landing.messageId ?? ""].join("\u001f") : null;

  // The API wrapper is recreated on ordinary app renders. Compare the
  // semantic reader instead, and only retire a selection opened via Later.
  const savedScope = JSON.stringify([memberId, messagingApi?.pollScope, staffAccess,
    data.member?.organizationId, data.member?.chapterId, data.member?.membershipStatus]);
  const retireSaved = useCallback((interrupted = false, told = false) => {
    if (!landing?.savedScope || (interrupted && landing.pausedTask)) return;
    landingRun.current += 1;
    // Effects from this same render must not request the retired ID.
    requestedLanding.current = landing;
    // Later stopped listing a save whose message was still being read: the
    // press is answered in words, unless the reader was told already.
    const gone = landingStatus === "loading" && !interrupted && !told && landing.savedScope === savedScope;
    setLandingStatus(gone ? "unavailable" : null);
    setLanded(null);
    setLandedTask(null);
    if (landing.conversationId && conversationId === landing.conversationId) setConversationId(null);
    const openTask = landing.taskId && taskThreadId === landing.taskId;
    if (openTask) setTaskThreadId(null);
    if (gone) return;
    // A failed refresh is not proof the task was revoked. Preserve only the
    // mounted composer's identity; no detail or automatic reopen on retry.
    setLanding(interrupted && openTask && landing.savedScope === savedScope
      ? { pausedTask: landing.taskId, savedScope, savedId: landing.savedId, laterRow: landing.laterRow } : null);
  }, [landing, landingStatus, conversationId, taskThreadId, savedScope, setConversationId, setTaskThreadId]);
  useLayoutEffect(() => {
    if (!landing?.savedScope) return;
    // A close ends the exact read even if the next list still has that save.
    // A suspended composer has neither active target; keep it through retry.
    const closed = (landing.taskId && landing.taskId !== taskThreadId)
      || (landing.conversationId && landing.conversationId !== conversationId);
    if (landing.savedScope !== savedScope || (closed && landingStatus !== "unavailable")) retireSaved(false, true);
  }, [landing, savedScope, retireSaved, conversationId, taskThreadId, landingStatus]);

  // Hydrated rows are private content fetched for one reader. When the signed-in
  // member changes, whatever is in flight is void and nothing hydrated for the
  // previous reader may be shown to the next.
  const readerRef = useRef(memberId);
  useEffect(() => {
    if (readerRef.current === memberId) return;
    readerRef.current = memberId;
    landingRun.current += 1;
    // None of the previous reader's queued or held receipts is sent.
    for (const entries of openingReads.current.values()) for (const entry of entries) if (!entry.sent) entry.cancelled = true;
    landingReads.current = [];
    // The previous reader's held navigation and replay go with them.
    heldNavigationRef.current = null;
    replayingRef.current = null;
    // Only the previous reader's deferred announcement read goes; one
    // the new reader asked for in this same moment stays.
    if (deferredBroadcastRead.current?.memberId !== memberId) retireDeferredRead();
    // The previous reader's instruction is void. Marking it as already asked keeps
    // the hydration effects below, which run in this same commit with the old
    // instruction still in hand, from asking for it again as the new reader.
    requestedLanding.current = landing;
    setLanding(null);
    setLanded(null);
    setLandedTask(null);
    setLandingStatus(null);
  }, [memberId, landing]);
  useEffect(() => {
    landingRun.current += 1;
    requestedLanding.current = null;
    setLandingStatus(null);
  }, [landingKey]);
  useEffect(() => () => { landingRun.current += 1; }, []);
  useEffect(() => {
    if (!landing?.conversationId || requestedLanding.current === landing) return;
    const loaded = data.conversations.find((item) => item.id === landing.conversationId);
    if (landing.messageId ? loaded?.messages?.some((item) => item.id === landing.messageId) : loaded) return;
    if (!messagingApi?.loadSourceLanding) return;
    requestedLanding.current = landing;
    const run = ++landingRun.current;
    const { conversationId: target, messageId } = landing;
    setLandingStatus("loading");
    // The opening reads this landing's openers queued
    // are not sent once the exact read refuses it. Only those: a manual open's
    // read, or another landing's, still goes.
    const refusedKey = landingReadKey(landing);
    const cancelOpeningReads = () => {
      for (const item of landingReads.current) if (item.key === refusedKey && !item.confirmed && item.entry && !item.entry.sent) item.entry.cancelled = true;
      landingReads.current = landingReads.current.filter((item) => item.key !== refusedKey || item.confirmed);
    };
    messagingApi.loadSourceLanding({ conversationId: target, messageId: messageId ?? null }).then((result) => {
      if (run !== landingRun.current) return;
      if (!result?.message && !result?.conversation) {
        cancelOpeningReads();
        setLandingStatus("unavailable");
        setConversationId((current) => (current === target ? null : current));
        return;
      }
      setLanded({ conversationId: target, conversation: result.conversation ?? null, message: result.message ?? null });
      setLandingStatus(null);
      confirmLandingReads.current(landing);
    }).catch((error) => {
      if (run !== landingRun.current) return;
      const refused = isPermissionRefusal(error) || isSourceGone(error);
      setLandingStatus(refused ? "unavailable" : "failed");
      if (refused) {
        cancelOpeningReads();
        setConversationId((current) => (current === target ? null : current));
      }
    });
  }, [landing, landingKey, data.conversations, messagingApi, retryNonce, setConversationId]);
  useEffect(() => {
    if (!landing?.taskId || requestedLanding.current === landing) return;
    const { taskId, messageId } = landing;
    const loadedTask = (data.tasks || []).find((item) => item.id === taskId);
    const loadedMessages = (data.taskMessages || []).filter((item) => item.taskId === taskId && [item.senderId, item.recipientId].includes(memberId));
    if (messageId ? loadedMessages.some((item) => item.id === messageId) : loadedTask) return;
    if (!messagingApi?.loadTaskLanding) return;
    requestedLanding.current = landing;
    const run = ++landingRun.current;
    setLandingStatus("loading");
    messagingApi.loadTaskLanding({ taskId, messageId: messageId ?? null }).then((result) => {
      if (run !== landingRun.current) return;
      // Only this reader's own task messages, and only for the source asked for:
      // an answer for another task, or that omits the named message, is not this
      // link's source.
      const messages = (result?.messages || []).filter((item) => item.taskId === taskId && [item.senderId, item.recipientId].includes(memberId));
      if (result?.task?.id !== taskId || (messageId && !messages.some((item) => item.id === messageId))) {
        setLandingStatus("unavailable");
        setTaskThreadId((current) => (current === taskId ? null : current));
        return;
      }
      setLandedTask({ taskId, task: result.task, messages });
      setLandingStatus(null);
    }).catch((error) => {
      if (run !== landingRun.current) return;
      const refused = isPermissionRefusal(error) || isSourceGone(error);
      setLandingStatus(refused ? "unavailable" : "failed");
      if (refused) setTaskThreadId((current) => (current === taskId ? null : current));
    });
  }, [landing, landingKey, data.tasks, data.taskMessages, memberId, messagingApi, retryNonce, setTaskThreadId]);

  // Try again on a two-person notice: read the list once more and judge it the
  // same way as a list the loader brings.
  function retryPeerLanding(attempt = 0) {
    // A button passes its click event; only a re-read passes a count.
    const tries = Number.isInteger(attempt) ? attempt : 0;
    const target = latestPendingPeer.current;
    if (!target) return;
    const startedWith = latestPeerContact.current;
    const startedRevision = localPeerRevision.current;
    const run = ++landingRun.current;
    // Dismissed, superseded, or overtaken by a newer list: drop the answer.
    const current = () => run === landingRun.current && latestPendingPeer.current === target && latestPeerContact.current === startedWith;
    const dropped = {};
    setLandingStatus("loading");
    Promise.resolve().then(() => (current() ? peerContactApi.list() : dropped)).then((value) => {
      if (value === dropped || !current()) return;
      const next = sanitizePeerContactProjection(value);
      const verdict = peerLandingVerdict(next, target);
      if (verdict === "failed") { setLandingStatus("failed"); return; }
      if (localPeerRevision.current !== startedRevision) {
        // A send or read state confirmed during this read is newer
        // than its answer, so the answer is read again, never applied over it
        // or patched. After two more reads, Try again is offered instead.
        if (tries < 2) retryPeerLanding(tries + 1);
        else setLandingStatus("failed");
        return;
      }
      updatePeerWorkspace(next);
      if (verdict === "gone") { setPendingPeerLanding(null); setLandingStatus("unavailable"); }
      else setLandingStatus(verdict === "notRecent" ? "notRecent" : null);
    }, () => { if (current()) setLandingStatus("failed"); });
  }

  function cancelLanding({ keepDeferredRead = false } = {}) {
    landingRun.current += 1;
    // Any link, reminder or opener that moves the reader on
    // retires a waiting announcement read at once, before the release effect
    // could see the old selection in the same render. A link does so
    // only once it applies a new selection.
    if (!keepDeferredRead) retireDeferredRead();
    setLanding(null);
    // A two-person conversation still waiting to open from a notice yields too.
    setPendingPeerLanding(null);
    setLandingStatus(null);
  }

  // Dismiss on a link that could not open also lets go of a
  // two-person selection whose conversation is not in the loaded list, so a
  // later list that restores it never reopens it and marks it read unasked.
  function dismissLanding() {
    cancelLanding();
    const loaded = new Set((peerWorkspace?.conversations || []).map((item) => item.id));
    setPeerConversationId((current) => (current && !loaded.has(current) ? null : current));
  }

  // A Return to an interrupted two-person link reads the list afresh.
  // Declared after the landing reset above, so it runs after that reset in the
  // same commit and its read is not retired by it. When no fresh read is
  // possible it says so (dismissible) rather than staying silent.
  const [peerReturnRead, setPeerReturnRead] = useState(null);
  useEffect(() => {
    if (!peerReturnRead) return;
    setPeerReturnRead(null);
    const { target } = peerReturnRead;
    if (latestPendingPeer.current !== target) return;
    if ((peerWorkspace?.conversations || []).some((item) => item.id === target)) return;
    if (peerContactApi?.list) retryPeerLanding();
    else setLandingStatus("failed");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per Return; retryPeerLanding reads the latest list and pending link through refs.
  }, [peerReturnRead]);

  const lowered = query.trim().toLowerCase();
  // Search only words that survive the server's literal matching (or a
  // translated system sender), and count the matches the list itself shows.
  const announcementSearchable = Boolean(announcementSearchTerm(query)) || announcementSearchSenders(lowered, t).length > 0;
  const searchedShownCount = (announcementHistory?.searched ?? []).filter((row) => announcementListMatches(row, lowered, t)).length;
  const loadedConversation = data.conversations.find((item) => item.id === conversationId);
  // Confirmed removals reach the hydrated copy too: the tombstone pass over
  // `data` never sees it, and a re-merge must not restore a removed body.
  const landedFor = useMemo(
    () => (landed?.conversationId === conversationId ? applyTombstonesToLanded(landed, tombstones) : null),
    [landed, conversationId, tombstones],
  );
  // The selected thread, with the exact message a link named merged into its
  // visible history in chronological position (a conversation the loader never
  // carried arrives whole from the hydration). Same object when nothing merges.
  const conversation = useMemo(() => {
    const base = loadedConversation ?? landedFor?.conversation ?? undefined;
    if (!base) return undefined;
    const messages = mergeLandedMessage(base.messages, landedFor?.message);
    const labelled = withSystemSenderLabels(messages === base.messages ? base : { ...base, messages }, t);
    return loadedConversation ? labelled : demoConversationPreview(labelled, practiceMessages?.get(base.id),
      t("inbox.demoMessageLabel"), (date) => conversationDateLabel(date, lang));
  }, [loadedConversation, landedFor, lang, practiceMessages, t]);
  const broadcast = data.broadcasts.find((item) => item.id === broadcastId);
  const broadcastChapter = broadcast ? noticeChapters?.[broadcast.id] ?? null : null;
  const broadcastGlow = broadcast ? noticeTileGlow(broadcast, broadcastChapter) : null;
  const stewardConversation = findStewardConversation(data.conversations, null, unionScope);
  // A general conversation of another union never stands in for this one's.
  const generalElsewhere = stewardConversation ? null : findStewardConversation(data.conversations);
  const taskThreads = useMemo(() => memberInboxTaskThreads(data.tasks, data.taskMessages, memberId), [data.tasks, data.taskMessages, memberId]);
  const loadedTaskThread = taskThreads.find((item) => item.task.id === taskThreadId)
    || ((data.tasks || []).find((task) => task.id === taskThreadId) ? {
      task: data.tasks.find((task) => task.id === taskThreadId),
      messages: (data.taskMessages || []).filter((message) => message.taskId === taskThreadId && [message.senderId, message.recipientId].includes(memberId)),
    } : null);
  // The board's window may not carry the task or the message a link named; the
  // hydrated copy fills exactly that in, in chronological position.
  const landedTaskFor = landedTask?.taskId === taskThreadId ? landedTask : null;
  const taskThreadBase = loadedTaskThread ?? (landedTaskFor ? { task: landedTaskFor.task, messages: [] } : null);
  const taskThreadMessages = taskThreadBase ? mergeLandedRows(taskThreadBase.messages, landedTaskFor?.messages, { timeKey: "createdAt" }) : null;
  const taskThread = taskThreadBase && (taskThreadMessages === taskThreadBase.messages ? taskThreadBase : { ...taskThreadBase, messages: taskThreadMessages });
  taskInFront.current = Boolean(taskThread);
  // Release a deferred announcement read once no task dialog is in
  // front, only for the reader who asked and only while that announcement is
  // still loaded and the one on screen.
  // An announcement still selected but missing from a refresh keeps
  // its request until it is loaded again; one the reader left is dropped.
  useEffect(() => {
    const deferred = deferredBroadcastRead.current;
    if (!deferred) return;
    // The request is made in the same pass that selects the announcement, so
    // it counts as "another selection" only once its own selection has landed.
    if (broadcastId === deferred.id) deferred.selected = true;
    // Dropped once the reader is elsewhere: another reader, another selection,
    // or the Threads view in place of the inbox.
    if (deferred.memberId !== memberId || (deferred.selected && broadcastId !== deferred.id) || conversationId || peerConversationId || filter === "threads") {
      retireDeferredRead();
      return;
    }
    // Waits while something covers the pane (a task dialog on desktop or in
    // the alternate shell, or a dialog such as Contacts or Catch up) or while
    // the announcement is not loaded.
    if (!deferred.selected || ((desktop || alt) && taskThread) || paneCovered || broadcast?.id !== deferred.id) {
      deferred.ready = false;
      return;
    }
    // Only when its rendered text is actually visible: while anything inerts
    // it, wait, and look again when an inert attribute changes anywhere.
    const shown = announcementShown.current;
    if (!shown || shown.closest("[inert]")) {
      deferred.ready = false;
      if (typeof MutationObserver !== "function") return;
      const observer = new MutationObserver(() => setCoverChanged((value) => value + 1));
      observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["inert"] });
      deferredCoverWatch.current = observer;
      return () => {
        observer.disconnect();
        if (deferredCoverWatch.current === observer) deferredCoverWatch.current = null;
      };
    }
    // Two passes: everything holds now, so look once more after one more
    // render, which carries any navigation queued in this same pass (a link,
    // a search result, a reminder). Only then is it acknowledged.
    if (!deferred.ready) {
      deferred.ready = true;
      setCoverChanged((value) => value + 1);
      return;
    }
    acknowledgeAnnouncement(deferred.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- acknowledgeAnnouncement calls onReadBroadcast, an inline prop re-created every App render; including it would re-fire the read.
  }, [taskThread, broadcast, broadcastId, conversationId, peerConversationId, memberId, desktop, alt, paneCovered, filter, coverChanged]);
  const peerConversation = (peerWorkspace?.conversations || []).find((item) => item.id === peerConversationId) || null;
  const peerReadState = usePeerReadState({ memberId, api: peerContactApi, conversation: peerConversation,
    workspace: peerWorkspace, onChange: updatePeerWorkspace, practice: practiceMessages !== null });
  const selectedFilter = MESSAGE_FILTERS.includes(filter) ? filter : "all";

  // Selecting a thread changes the reading pane, not the source inbox. Keep
  // its full derivation out of that interaction; server and language changes
  // still rebuild the searchable result and every unread count.
  const inboxItems = useMemo(() => {
    const unreadItems = memberInboxUnreadItems(data, taskThreads, peerWorkspace);
    const savedMessages = data.savedMessages || [];
    const messageReminders = (data.messageReminders || []).filter((item) => !cancelledReminderIds.includes(item.id));
    // REQ-UG-REMIND-HERE-20261001: channel staff reminders from boot data;
    // the server re-checks access per read.
    const channelReminders = data.channelReminders || [];
    return [
    ...unreadItems.direct.map(({ source: item, unread }) => ({
      key: `direct-${item.id}`,
      type: "direct",
      sourceType: "conversation",
      source: item,
      title: item.sender,
      preview: messageWords(item.preview, t) || t(isRedactedMessage(item.messages?.at(-1)) ? "inbox.redacted.short" : "data.startConversation"),
      meta: unionNote(item) ? `${t("inbox.privateConversation")} · ${unionNote(item)}` : t("inbox.privateConversation"),
      unionNote: unionNote(item),
      time: inboxDate(item.updatedAt || item.messages?.at(-1)?.createdAt || item.messages?.at(-1)?.created_at) || item.dateLabel,
      timestamp: timestampOf(item.updatedAt, item.messages?.at(-1)?.createdAt, item.messages?.at(-1)?.created_at),
      unread,
      initials: item.initials || initialsOf(item.sender),
    })),
    ...unreadItems.peers.map(({ source: item, unread }) => ({
      key: `peer-${item.id}`,
      type: "direct",
      sourceType: "peer",
      source: item,
      title: item.peerName,
      preview: item.messages?.at(-1)?.body || t(item.unconfirmed ? "inbox.peerNotLoaded" : "inbox.peerConversationEmpty"),
      meta: t("inbox.peerPrivate"),
      time: item.updatedAt ? inboxDate(item.updatedAt) : "",
      timestamp: timestampOf(item.updatedAt, item.messages?.at(-1)?.createdAt, item.messages?.at(-1)?.created_at),
      unread,
      initials: item.peerInitials || initialsOf(item.peerName),
    })),
    ...unreadItems.channels.map(({ source: item, unread }) => {
      // A post by a person the reader blocked is no preview and no count.
      const posts = shownChannelPosts(item.posts);
      const newest = posts.at(-1) || shownChannelPosts([item.latestUnreadPost].filter(Boolean)).at(-1);
      return {
        key: `channel-${item.id}`,
        type: "channel",
        sourceType: "channel",
        source: item,
        title: item.title,
        preview: messageWords(postBody(newest, lang), t) || t(countKey("inbox.replies", posts.length), { kind: item.kind, n: posts.length }),
        meta: t("inbox.channels"),
        time: newest?.createdAt || newest?.created_at
          ? inboxDate(newest?.createdAt || newest?.created_at)
          : "",
        timestamp: timestampOf(item.updatedAt, newest?.createdAt, newest?.created_at),
        unread,
      };
    }),
    ...unreadItems.tasks.map(({ source: { task, messages }, unread }) => ({
      key: `task-${task.id}`,
      type: "task",
      sourceType: "task",
      source: { task, messages },
      title: task.title,
      preview: messages.at(-1)?.body || t(countKey("inbox.taskReplies", messages.length), { n: messages.length }),
      meta: t("inbox.taskConversation"),
      time: messages.at(-1)?.createdAt || messages.at(-1)?.created_at
        ? inboxDate(messages.at(-1).createdAt || messages.at(-1).created_at)
        : "",
      timestamp: timestampOf(task.updatedAt, messages.at(-1)?.createdAt, messages.at(-1)?.created_at),
      unread,
    })),
    ...unreadItems.announcements.map(({ source: item, unread }) => ({
      key: `announcement-${item.id}`,
      type: "announcement",
      sourceType: "broadcast",
      source: item,
      title: item.title,
      preview: item.body,
      meta: item.sender,
      time: item.publishedAt ? inboxDate(item.publishedAt) : "",
      timestamp: timestampOf(item.publishedAt),
      unread,
      initials: initialsOf(item.sender),
      contentLanguage: item.locale,
      languageLabel: item.locale && item.locale !== lang ? t(item.locale === "en" ? "inbox.inEnglish" : "inbox.inSpanish") : null,
    })),
    ...savedMessages.map((item) => ({
      key: `saved-${item.id}`,
      type: "saved",
      sourceType: "activity",
      source: item,
      title: item.available
        ? (item.redacted ? t(item.noticeKey || "inbox.redacted.short") : (messageWords(item.preview, t) || t("inbox.savedMessage")))
        : t("inbox.sourceUnavailable"),
      preview: t(`inbox.source.${item.sourceKind}`),
      meta: t("inbox.savedMessages"),
      time: item.savedAt ? inboxDate(item.savedAt) : "",
      timestamp: timestampOf(item.savedAt),
      unread: inboxUnreadCount("saved", item.unread),
      disabled: !item.available,
    })),
    ...messageReminders.map((item) => ({
      key: `reminder-${item.id}`,
      type: "reminder",
      sourceType: "activity",
      source: item,
      title: item.available
        ? (item.redacted ? t(item.noticeKey || "inbox.redacted.short") : (messageWords(item.preview, t) || t("inbox.messageReminder")))
        : t("inbox.sourceUnavailable"),
      preview: t(`inbox.source.${item.sourceKind}`),
      meta: t("inbox.reminders"),
      time: item.remindAt ? inboxDate(item.remindAt) : "",
      timestamp: timestampOf(item.remindAt),
      unread: inboxUnreadCount("reminder", item.unread),
      disabled: !item.available,
    })),
    ...channelReminders.map((item) => ({
      key: `channel-reminder-${item.id}`,
      type: "reminder",
      sourceType: "channelReminder",
      source: item,
      title: item.mine
        ? t("remindHere.inboxMine", { channel: item.spaceName })
        : t("remindHere.inboxTitle", { name: item.authorName, channel: item.spaceName }),
      preview: item.note,
      meta: t("remindHere.inboxMeta"),
      time: item.deliveredAt ? inboxDate(item.deliveredAt) : "",
      timestamp: timestampOf(item.deliveredAt),
      unread: 0,
    })),
  ].sort((a, b) => b.timestamp - a.timestamp || inboxTitleCompare(a.title, b.title));
  }, [data, taskThreads, peerWorkspace, cancelledReminderIds, inboxDate, inboxTitleCompare, lang, t, unionNote]);

  // Ledger 1532 and 1541 (c): when a channel read failed (the spaces, threads,
  // posts or read cursors;'s flag), the list holds no channel and the
  // unread count leaves theirs out. Those two counts are not known, so they
  // read as a dash, as Catch up's does, never as a zero.
  const channelsDegraded = Boolean(data.product?.channelsDegraded);
  const filterCounts = useMemo(() => Object.fromEntries(MESSAGE_FILTERS.map((key) => [key, key === "all"
    ? inboxItems.length
    : (channelsDegraded && (key === "unread" || key === "channel")) || (conversationsStale && key === "unread")
      ? "–"
      : key === "unread"
        ? countUnreadInboxItems(inboxItems)
        : inboxItems.filter((item) => item.type === key).length])), [inboxItems, channelsDegraded, conversationsStale]);
  // The Saved filter is Later. Where the account
  // can read Later, its three parts and rows replace the filter's list; a search
  // still reads every inbox row, saved ones included.
  const laterActive = selectedFilter === "saved" && !lowered && typeof messagingApi?.listLater === "function";
  const visibleItems = useMemo(() => laterActive ? [] : inboxItems.filter((item) => matchesInbox(item, selectedFilter, lowered)),
    [inboxItems, selectedFilter, lowered, laterActive]);
  const workflowGroups = useMemo(() => groupMessageItems(visibleItems, workflow), [visibleItems, workflow]);
  const narrowWindowKey = `${selectedFilter}\n${lowered}\n${workflow}`;
  const narrowCount = narrowWindow.key === narrowWindowKey ? narrowWindow.count : INBOX_PAGE;
  const narrowGroups = limitMessageGroups(workflowGroups, narrowCount);
  const showMoreNarrow = () => setNarrowWindow({ key: narrowWindowKey, count: narrowCount + INBOX_PAGE });
  const desktopPage = Math.min(desktopWindow.key === narrowWindowKey ? desktopWindow.page : 1, Math.max(1, Math.ceil(visibleItems.length / INBOX_PAGE)));
  const desktopGroups = limitMessageGroups(workflowGroups, INBOX_PAGE, (desktopPage - 1) * INBOX_PAGE);
  useLayoutEffect(() => {
    if (!focusPage.current) return;
    focusPage.current = false;
    const first = inboxListRef.current?.querySelector('.inbox-row:not(:disabled), .ug-msg-item:not(:disabled)');
    first?.focus();
    first?.scrollIntoView?.({ block: 'nearest' });
  }, [desktopPage]);
  const inboxPager = visibleItems.length <= INBOX_PAGE ? null : !desktop
    ? <Pager className="inbox-pager" total={visibleItems.length} shown={Math.min(narrowCount, visibleItems.length)} onShowMore={showMoreNarrow} />
    : <Pager className="inbox-pager" total={visibleItems.length} page={desktopPage} pageSize={INBOX_PAGE} onPageChange={(page) => {
    focusPage.current = true;
    setDesktopWindow({ key: narrowWindowKey, page });
  }} />;
  const unreadBriefingCount = countUnreadInboxItems(inboxItems);
  // A channel's card stands for its space (catchUp.js), named as the space.
  const catchUpSpaceNames = useMemo(() => new Map((data.product?.spaces || []).map((space) => [space.id, spaceName(space, lang)])), [data.product?.spaces, lang]);
  const catchUpCount = useMemo(() => catchUpQueue(inboxItems, catchUpSpaceNames).length, [inboxItems, catchUpSpaceNames]);
  // The button's count is unknown while channels or the conversations' newest read are missing.
  const catchUpChannelsDegraded = channelsDegraded || conversationsStale;
  const catchUpSpacesRead = Boolean(data.product?.channelSpacesRead);
  // A confirmed change of organization or chapter deals a fresh stack.
  const catchUpScope = `${data.member?.organizationId ?? ""}:${data.member?.chapterId ?? ""}`;
  // Look B: Mark as unread in an open steward conversation, never on a practice thread.
  const markUnreadFor = (item, className) => (onMarkConversationUnread && item && !String(item.id).startsWith("local-practice-")
    // Keyed by member and conversation, so a pending or failed state never
    // carries to another conversation, and its completion closes only the
    // conversation it marked.
    ? <MarkUnreadButton key={`mark-unread:${data.member?.id ?? ""}:${item.id}`} conversationId={item.id} onMarkUnread={markUnreadAfterOpeningReads}
      onMarked={() => setConversationId((current) => (current === item.id ? null : current))} className={className} /> : null);
  const markPeerUnreadFor = (item, className) => (practiceMessages === null && peerContactApi?.markUnread && item && !item.unconfirmed
    ? <MarkUnreadButton key={`peer-mark-unread:${memberId}:${item.id}`} conversationId={item.id} onMarkUnread={peerReadState.markUnread}
      onMarked={() => setPeerConversationId((id) => id === item.id ? null : id)} className={className} /> : null);
  const readCatchUp = (target) => target.kind === "peer" ? peerReadState.markRead(target.id) : onCatchUpRead(target);
  const waitingBriefingCount = inboxItems.filter((item) => !isInboxItemUnread(item) && ["direct", "task"].includes(item.type)).length;
  const selectedKey = conversation ? `direct-${conversation.id}`
    : peerConversation ? `peer-${peerConversation.id}`
      : broadcast ? `announcement-${broadcast.id}`
        : taskThread ? `task-${taskThread.task.id}`
          : null;
  // Pause only on a deliberate change of results. A read receipt
  // removing an opened row from Unread must not interrupt a reply.
  const [paused, setPaused] = useState(null);
  const pausedRow = paused && inboxItems.find((item) => item.key === paused.key);
  const canReturn = paused && paused.scope === replyThreadScope && paused.reader === savedScope
    && paused.key !== selectedKey && Boolean(pausedRow || (paused.link?.conversationId && messagingApi?.loadSourceLanding)
      || paused.link?.peerConversationId);
  if (paused && !canReturn) setPaused(null);
  useEffect(() => onMessageDraftSessionEnd(() => setPaused(null)), []);

  function changeResults(nextQuery, nextFilter) {
    const term = nextQuery.trim().toLowerCase();
    if (nextQuery !== query) setQuery(nextQuery);
    if (nextFilter !== selectedFilter) setFilter(nextFilter);
    if (term === lowered && nextFilter === selectedFilter) return;
    if (!term && nextFilter === "all") return;
    if (!conversationId && !peerConversationId && !pendingPeerLanding) return;
    const row = inboxItems.find((item) => item.key === selectedKey);
    if (row && matchesInbox(row, nextFilter, term)) return;
    if (selectedKey) {
      // Retain only an identity, never a recipient label or private body.
      // A linked conversation outside the list must be read afresh on return.
      setPaused({
        key: selectedKey, scope: replyThreadScope, reader: savedScope,
        draftKey: messageDraftKey(memberId, peerConversation ? "peer" : "steward", peerConversationId || conversationId),
        link: !row && conversationId ? { conversationId, messageId: landing?.messageId } : null,
      });
    } else if (pendingPeerLanding || (conversationId && landing?.conversationId === conversationId)) {
      // A linked conversation the search interrupted before it opened.
      // Only its identity is kept; Return reads it afresh under this reader
      // and never opens it on its own.
      const peer = Boolean(pendingPeerLanding);
      const target = peer ? pendingPeerLanding : conversationId;
      setPaused({
        key: `${peer ? "peer" : "direct"}-${target}`, scope: replyThreadScope, reader: savedScope,
        draftKey: messageDraftKey(memberId, peer ? "peer" : "steward", target),
        link: peer ? { peerConversationId: target } : { conversationId: target, messageId: landing?.messageId ?? null },
      });
    }
    cancelLanding();
    setLanded(null);
    setConversationId(null);
    setPeerConversationId(null);
  }

  // The row a press opened, until its conversation is drawn and its
  // heading has the focus; and the row to give it back to on Back to the list.
  const openedByPress = useRef(null);
  const closedRow = useRef(null);
  const [peerFound, setPeerFound] = useState(null);
  function focusThreadHeading() {
    panes.grid.ref.current?.querySelector("[data-thread-heading]")?.focus({ preventScroll: true });
  }
  const returning = useRef(null);
  function returnToReply() {
    setQuery("");
    setFilter("all");
    setPaused(null);
    returning.current = paused.key;
    // A link that names a message lands on it even when its row has since
    // loaded, so an older message outside the loaded history is still read.
    if (pausedRow && !paused.link?.messageId) openInboxItem(pausedRow, { resume: true });
    else if (paused.link.peerConversationId) {
      // The two-person list is checked again before it opens: the
      // list on screen may already have been judged (a failed refresh the
      // search cleared), so Return asks for one fresh read once this reset has
      // committed (peerReturnRead below) and is never silent.
      const target = paused.link.peerConversationId;
      cancelLanding();
      setConversationId(null);
      setBroadcastId(null);
      setTaskThreadId(null);
      setPeerConversationId(null);
      // As the link handler does: the list on screen is the base, so only a
      // fresh read (the one asked for here) can say the target is gone.
      peerLandingBase.current = data.peerContact;
      setPendingPeerLanding(target);
      setPeerReturnRead({ target });
    } else {
      const { conversationId: target } = paused.link;
      cancelLanding();
      setPeerConversationId(null);
      setBroadcastId(null);
      setTaskThreadId(null);
      setConversationId(target);
      setLanding(paused.link);
      // A loaded row is acknowledged as read on opening, as openSavedMessage does.
      if (data.conversations.some((item) => item.id === target)) queueLandingRead(paused.link, target, { afterPaint: true });
    }
  }
  const returnAction = canReturn ? (
    <PausedReply draftKey={paused.draftKey} itemsApi={conversationItemsApi} name={pausedRow?.title} reading={Boolean(selectedKey)} onReturn={returnToReply} />
  ) : null;

  // A
  // different item opening in the reading pane fades in instead of a hard
  // cut. The pane is not remounted (a draft survives); flipping a/b restarts
  // the fade in fern-inbox.css, and the first item keeps the pane's own rise.
  const [paneSwap, setPaneSwap] = useState({ key: selectedKey, parity: "" });
  if (paneSwap.key !== selectedKey) setPaneSwap({ key: selectedKey, parity: paneSwap.parity === "a" ? "b" : "a" });

  // The rows under a long list (Later pages by 50) sit far below the notice, so
  // a saved message that did not open brings its notice into view.
  const landingNoticeRef = useRef(null);
  const savedRefused = Boolean(landing?.savedId) && (landingStatus === "unavailable" || landingStatus === "failed");
  useEffect(() => {
    if (savedRefused) landingNoticeRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [savedRefused]);

  // A row in Later opens its message, not only the conversation around it: the saved message becomes the landing, as a link to it
  // would, so an older conversation the inbox has not loaded is read for this
  // reader (loadSourceLanding, loadTaskLanding) and the thread lands on the
  // message. Without a way to read the source, the conversation opens as before.
  // `laterRow` names the row in Later (its save and part) that opened the
  // conversation, which closes when that part no longer lists it. A save pressed under Details may sit in a
  // part of Later that is not loaded, so it never takes that place.
  function openSavedMessage(item, laterPart = null) {
    const id = item?.targetId;
    if (!id) return;
    const laterRow = laterPart ? { id: item.id, part: laterPart } : landing?.conversationId === id ? landing.laterRow : undefined;
    if (item.sourceKind === "private") {
      const known = data.conversations.some((conversation) => conversation.id === id);
      if (!known && !messagingApi?.loadSourceLanding) return;
      cancelLanding();
      setConversationId(id);
      setBroadcastId(null);
      setPeerConversationId(null);
      setTaskThreadId(null);
      const opening = { savedId: item.id, laterRow, savedScope, conversationId: item.targetId, messageId: item.messageId ?? null };
      setLanding(opening);
      if (known) queueLandingRead(opening, id, { afterPaint: true });
    } else if (item.sourceKind === "task") {
      const known = (data.tasks || []).some((task) => task.id === id);
      if (!known && !messagingApi?.loadTaskLanding) return;
      cancelLanding();
      setTaskThreadId(id);
      setConversationId(null);
      setBroadcastId(null);
      setPeerConversationId(null);
      setLanding({ savedId: item.id, laterRow, savedScope, taskId: item.targetId, messageId: item.messageId ?? null });
    } else if (item.sourceKind === "channel") {
      // The hub lands on the saved post, reading an older one the first page of
      // its thread lacks through loadChannelLanding.
      onOpenTopics(id, item.messageId ?? null);
    }
  }

  function openActivity(item) {
    if (!item.available) return;
    if (item.sourceKind === "private") openConversation(item.targetId);
    else if (item.sourceKind === "channel") onOpenTopics(item.targetId);
    else if (item.sourceKind === "task") openTaskThread(item.targetId);
  }

  const practiceReminderCancellation = Boolean(messagingApi?.practiceMessageAction);

  async function cancelReminder(reminder) {
    if (!messagingApi?.cancelReminder || !reminder?.id) return;
    const { id } = reminder;
    if (practiceReminderCancellation) {
      setPracticedReminderId(id);
      return;
    }
    setReminderCancelFailures((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    try {
      await messagingApi.cancelReminder(id);
      setCancelledReminderIds((current) => current.includes(id) ? current : [...current, id]);
      onNotice(t("inbox.reminderCancelled"));
    } catch {
      setReminderCancelFailures((current) => new Set(current).add(id));
    }
  }

  function reminderCancelFeedback(id) {
    if (practiceReminderCancellation) return <div aria-live="polite">
      {practicedReminderId === id && t("rpcError.sharedDemoPracticeOnly")}
    </div>;
    return reminderCancelFailures.has(id)
      ? <p role="alert" className="composer-not-sent">{t("inbox.actionFailed")}</p>
      : null;
  }

  // One detail surface at a time: on desktop the split pane shows whichever
  // was opened last, so each opener clears the other kind's selection. The
  // phone dialogs never showed two at once either — this just makes it a rule.
  function openConversation(id, messageId = null) {
    cancelLanding();
    // A search result found inside the conversation opens at that message.
    if (messageId) setLanding({ conversationId: id, messageId });
    setConversationId(id);
    setBroadcastId(null);
    setPeerConversationId(null);
    setTaskThreadId(null);
    // Let the thread paint before the read acknowledgment refreshes the shell.
    // A transition around this async handler loses its priority after await.
    sendOpeningRead(id, { afterPaint: true });
  }

  // Every opening of a conversation (a click, a link or a search result) sends
  // its read acknowledgment through here, so Mark as unread can cancel it
  // before it is sent or wait for it once it is.
  function sendOpeningRead(id, { afterPaint = false } = {}) {
    const pending = { cancelled: false, sent: null };
    openingReads.current.set(id, [...(openingReads.current.get(id) || []), pending]);
    const settle = () => {
      const left = (openingReads.current.get(id) || []).filter((entry) => entry !== pending);
      if (left.length) openingReads.current.set(id, left);
      else openingReads.current.delete(id);
    };
    const read = () => {
      if (pending.cancelled) { settle(); return; }
      // Sent at once; its failure is the handler's to report.
      pending.sent = (async () => { try { await onReadConversation(id); } catch { /* reported by the handler */ } })().finally(settle);
    };
    if (afterPaint) window.requestAnimationFrame(() => { window.setTimeout(read, 0); });
    else read();
    return pending;
  }

  // Opening a conversation and Mark as unread
  // are opposite writes on it. Mark as unread cancels an opening read not yet
  // sent and waits for one already sent, so a late read never undoes it.
  async function markUnreadAfterOpeningReads(id) {
    // A receipt still held for its landing's confirmation is dropped too.
    landingReads.current = landingReads.current.filter((item) => !(item.held && item.id === id));
    const pending = openingReads.current.get(id) || [];
    for (const entry of pending) entry.cancelled = true;
    await Promise.all(pending.map((entry) => entry.sent));
    return onMarkConversationUnread(id);
  }

  // Every opening of an announcement acknowledges it the same way: its
  // row in the older announcements shows as read, one read receipt goes, and a
  // deferred receipt for the same announcement is retired (no second one).
  function acknowledgeAnnouncement(id) {
    if (deferredBroadcastRead.current?.id === id) retireDeferredRead();
    setOlderAnnouncements((current) => {
      const read = (rows) => rows.map((row) => (row.id === id && row.unread ? { ...row, unread: false } : row));
      return current.items.some((row) => row.id === id) || current.searched.some((row) => row.id === id)
        ? { ...current, items: read(current.items), searched: read(current.searched) } : current;
    });
    Promise.resolve(onReadBroadcast(id)).catch(() => {}); // swallow-ok: a read receipt is best effort; the announcement stays on screen either way
  }

  function openBroadcast(id) {
    cancelLanding();
    setBroadcastId(id);
    setConversationId(null);
    setPeerConversationId(null);
    setTaskThreadId(null);
    acknowledgeAnnouncement(id);
  }

  // Read one more page of older announcements, or search them all.
  function readAnnouncements(kind) {
    // A page or search that lands during a recheck would
    // be judged against the ids captured before it, so neither starts until the
    // recheck settles (the buttons show busy meanwhile).
    if (!engagementClient || !announcementMemberId || announcementHistory?.verifying) return;
    const term = query.trim();
    const senders = announcementSearchSenders(lowered, t);
    if (kind === "search" && !announcementSearchTerm(term) && !senders.length) return;
    const generation = announcementGeneration.current;
    const memberAtStart = announcementMemberId;
    const history = announcementHistory;
    const from = !history?.cursor && bootOldestAt ? { publishedAt: bootOldestAt } : null;
    setOlderAnnouncements((current) => ({ ...(current.memberId === memberAtStart ? current : { memberId: memberAtStart, items: [], searched: [], hasMore: true, searchedFor: "", cursor: null, startedFrom: null, verifying: false }), loading: kind, failed: null }));
    const current = (state) => announcementGeneration.current === generation && state.memberId === memberAtStart;
    const request = kind === "older"
      ? loadMemberAnnouncements(engagementClient, { userId: memberAtStart, after: history?.cursor ?? null, from })
      : searchMemberAnnouncements(engagementClient, { userId: memberAtStart, query: term, senders, matches: (row) => announcementListMatches(row, term.toLowerCase(), t) });
    request.then((page) => setOlderAnnouncements((state) => {
      if (!current(state)) return state;
      if (kind !== "older") return { ...state, searched: page.items, searchedFor: term, searchCapped: page.capped, searchPartial: page.partial, searchScanned: page.scanned, loading: null };
      // Rows already shown (the boot, an earlier page) are dropped on the way in.
      const known = new Set([...sourceData.broadcasts, ...state.items].map((row) => row.id));
      return {
        ...state,
        items: [...state.items, ...page.items.filter((row) => !known.has(row.id))],
        cursor: page.items.at(-1) ? { publishedAt: page.items.at(-1).publishedAt, id: page.items.at(-1).id } : state.cursor,
        startedFrom: state.startedFrom ?? from?.publishedAt ?? null,
        hasMore: page.hasMore,
        loading: null,
      };
    }), () => setOlderAnnouncements((state) => (current(state) ? { ...state, loading: null, failed: kind } : state)));
  }

  // A first message's new thread opens as before, and a
  // two-person link still waiting (its notice and any Try again read) ends.
  // Whatever else the reader opened meanwhile (a task, its draft) stays.
  // A start that settles after the reader opened something else (an
  // announcement, a chat, a task, another conversation) does not take over the
  // screen; its new thread is in the list.
  function showStartedConversation(id) {
    if (latestPendingPeer.current) cancelLanding();
    const movedOn = startedFrom.current !== null && startedFrom.current !== selectionNow.current;
    startedFrom.current = null;
    if (!movedOn) setConversationId(id);
  }
  // Contact on a Steward this member already writes to opens that
  // conversation, never a second "first message". The list can land after this
  // view does, so it is asked again then. Words already in the first message
  // move into the reply, and a first message already sent keeps its form,
  // which says what became of it.
  const triedSteward = useRef(null);
  // A first message, its words and its key belong to one union: the server finds
  // a repeated start by its key in any of the member's conversations.
  const firstMessageDraftKey = (who) => `${memberId}:${who}:${data.member?.organizationId ?? ""}`;
  const contacted = pendingSteward && !memberUnionsPending && !taskThreadId && triedSteward.current !== pendingSteward
    ? findStewardConversation(data.conversations, pendingSteward.id, unionScope) : null;
  useLayoutEffect(() => {
    if (!contacted) return;
    const first = firstMessageDraftKey(`steward:${pendingSteward.id}`);
    if (firstMessageStarts.has(first)) return;
    const written = firstMessageDrafts.get(first);
    if (written?.trim()) moveFirstMessage(first, messageDraftKey(memberId, "steward", contacted.id), written);
    setPendingSteward(null);
    returning.current = `direct-${contacted.id}`;
    openConversation(contacted.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one opening per Contact; openConversation is remade every render.
  }, [contacted?.id, pendingSteward]);
  // An older conversation with the Steward pressed may be another union's, so
  // the first message is not offered before the memberships are read.
  const contactWaits = Boolean(pendingSteward && memberUnionsPending && findStewardConversation(data.conversations, pendingSteward.id));
  // The box is what a press on Contact, Write to an officer or a name asked for.
  const startFormsRef = useRef(null);
  useLayoutEffect(() => {
    if ((pendingSteward || pendingOfficer || pendingGeneral) && !contacted) startFormsRef.current?.querySelector("textarea, [data-no-steward-heading]")?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one move per press, never because the list was read again.
  }, [pendingSteward, pendingOfficer, pendingGeneral, contactWaits]);
  // The server answers that this union's conversation already exists: one this
  // list has not read yet. Nothing here says which row that is, so none is
  // taken for it: the list is read again and the words stay in the form.
  async function startGeneralConversation(body, operationKey) {
    try {
      return await onStartConversation(body, operationKey);
    } catch (failure) {
      if (failure?.code === "23505") void messagingApi?.reloadConversations?.();
      throw failure;
    }
  }
  const beginStart = (start) => (...args) => {
    startedFrom.current = selectionNow.current;
    return start(...args);
  };

  function openPeerConversation(id, messageId = null) {
    cancelLanding();
    setPeerFound(messageId ? { conversationId: id, messageId } : null);
    setPeerConversationId(id);
    setConversationId(null);
    setBroadcastId(null);
    setTaskThreadId(null);
  }

  function openTaskThread(id, messageId = null) {
    cancelLanding();
    if (messageId) setLanding({ taskId: id, messageId });
    setTaskThreadId(id);
    setConversationId(null);
    setBroadcastId(null);
    setPeerConversationId(null);
  }

  // Focus follows a press into the conversation it opens. In the classic shell
  // at phone width that is a dialog, which moves the focus itself.
  function focusFollowsPress(key) {
    if (!desktop && !alt) return;
    if (key && key === selectedKey) focusThreadHeading();
    else openedByPress.current = key;
  }
  // A press made while the memberships are being read waits for them (at most
  // three seconds) when the conversation at hand has no union recorded. It ends
  // when the member opens or starts something else meanwhile.
  const [pressWaits, setPressWaits] = useState(null);
  const pressedOver = [selectionNow.current, pendingSteward?.id ?? "", pendingOfficer?.id ?? "", paneCovered].join("\u001f");
  useLayoutEffect(() => {
    if (pressWaits === null) return;
    if (pressWaits !== pressedOver) setPressWaits(null);
    else if (!memberUnionsPending) {
      setPressWaits(null);
      openStewardByPress();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per press, when the answer is there; openStewardByPress is remade every render.
  }, [pressWaits, pressedOver, memberUnionsPending]);
  function openStewardByPress() {
    if (memberUnionsPending && !stewardConversation?.organizationId) {
      setPressWaits(pressedOver);
      return;
    }
    if (!stewardConversation) {
      setPendingSteward(null);
      setPendingOfficer(null);
      setPendingGeneral(true);
      // Later and a search fill the place the form opens in.
      changeResults("", "all");
      cancelLanding();
      setConversationId(null);
      setPeerConversationId(null);
      setBroadcastId(null);
      setTaskThreadId(null);
      return;
    }
    const first = firstMessageDraftKey("chapter");
    const written = pendingGeneral && !firstMessageStarts.has(first) ? firstMessageDrafts.get(first) : "";
    if (written?.trim()) moveFirstMessage(first, messageDraftKey(memberId, "steward", stewardConversation.id), written);
    setPendingGeneral(false);
    focusFollowsPress(`direct-${stewardConversation.id}`);
    openConversation(stewardConversation.id);
  }

  // `resume`: back to a reply the reader left; its message box takes the focus
  // and the search that interrupted it chooses no message.
  function openInboxItem(item, { resume = false } = {}) {
    if (item.disabled) return;
    const found = resume ? null : foundMessage(item, lowered)?.id ?? null;
    // A message it opens at takes the focus itself (useLandOnMessage).
    if (!resume) focusFollowsPress(found ? null : item.key);
    if (item.sourceType === "conversation") openConversation(item.source.id, found);
    else if (item.sourceType === "peer") openPeerConversation(item.source.id, found);
    else if (item.sourceType === "broadcast") openBroadcast(item.source.id);
    else if (item.sourceType === "channel" && found) onOpenTopics(item.source.id, found);
    else if (item.sourceType === "channel") onOpenTopics(item.source.id);
    else if (item.sourceType === "task") openTaskThread(item.source.task.id, found);
    else if (item.sourceType === "activity") openActivity(item.source);
    else if (item.sourceType === "channelReminder") onOpenTopics();
  }

  function updatePeerConversation(conversationIdValue, message) {
    updatePeerWorkspace((current) => current ? {
      ...current,
      conversations: (current.conversations || []).map((item) => {
        if (item.id !== conversationIdValue || item.messages?.some((existing) => existing.id === message.id)) return item;
        const messages = [...(item.messages || []), message].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
        return { ...item, updatedAt: messages.at(-1)?.createdAt || item.updatedAt, messages };
      }),
    } : current);
  }

  // A send refused as closed never replaces the viewer's own block: a slow
  // send can come back after the viewer blocked (#9189).
  function updatePeerConversationState(conversationIdValue, state, { keepOwnBlock = false } = {}) {
    updatePeerWorkspace((current) => current ? {
      ...current,
      conversations: (current.conversations || []).map((item) => item.id === conversationIdValue
        && !(keepOwnBlock && item.state === "blocked_by_viewer") ? { ...item, state } : item),
    } : current);
    // The reader's own block also decides what chapter channels show.
    if (!keepOwnBlock) onBlockChange?.();
    // Refused as closed, or found closed when the own block was taken back.
    if (state === "closed") readClosedReason(conversationIdValue);
  }

  // Who reads this page, as one object for as long as they do: null once it is left.
  const pageReader = useRef(null);
  useLayoutEffect(() => {
    pageReader.current = { memberId };
    return () => { pageReader.current = null; };
  }, [memberId]);

  // A refused send says only that the conversation is closed. The list
  // knows why, so it is read once; only the reason of this row is taken over,
  // never anything a later press here has already changed, and nothing at all once
  // this page is gone or another member is signed in.
  function readClosedReason(conversationIdValue) {
    if (!peerContactApi?.list) return;
    const reader = pageReader.current;
    if (!reader || reader.memberId !== memberId) return;
    Promise.resolve().then(() => peerContactApi.list()).then((value) => {
      if (pageReader.current !== reader) return;
      const row = sanitizePeerContactProjection(value)?.conversations.find((item) => item.id === conversationIdValue);
      if (row?.state !== "closed" || !row.closedReason) return;
      updatePeerWorkspace((current) => current ? {
        ...current,
        conversations: (current.conversations || []).map((item) => item.id === conversationIdValue && item.state === "closed"
          ? { ...item, closedReason: row.closedReason } : item),
      } : current);
    }, () => undefined);
  }

  // The answer to Block or Unblock was lost, so it may be stored. The
  // reader's blocks and this chat are read again; the state read is given back,
  // null when it could not be read. It may hide the chat here, never open it.
  async function rereadPeerBlock(conversationIdValue) {
    onBlockChange?.();
    const reader = pageReader.current;
    if (!peerContactApi?.list || !reader || reader.memberId !== memberId) return null;
    const counts = peerContactApi.startOwnRead?.(conversationIdValue);
    try {
      const value = await peerContactApi.list();
      const row = sanitizePeerContactProjection(value)?.conversations.find((item) => item.id === conversationIdValue);
      if (!row?.state || pageReader.current !== reader) return null;
      if (counts && !counts(row.state)) return row.state;
      updatePeerWorkspace((current) => current ? {
        ...current,
        conversations: (current.conversations || []).map((item) => item.id === conversationIdValue
          ? { ...item, state: row.state, closedReason: row.closedReason } : item),
      } : current);
      peerContactApi.confirmBlockState?.(conversationIdValue, row.state, row.closedReason ?? null);
      return row.state;
    } catch {
      return null; // swallow-ok: the chat says that the answer could not be confirmed
    }
  }

  // Mutations update the paired surfaces immediately and hand the same
  // authoritative projection to App. App owns it across lazy route unmounts;
  // a later server refresh can still replace it through the effect above.
  function updatePeerWorkspace(nextValue) {
    setPeerWorkspace((current) => {
      const next = typeof nextValue === "function" ? nextValue(current) : nextValue;
      localPeerRevision.current += 1;
      const echoed = onPeerContactChange?.(next);
      if (echoed && typeof echoed === "object") localPeerEcho.current = echoed;
      return next;
    });
  }

  // The officer route: the server's leadership list says who the member may
  // write to, and start_officer_conversation opens a two-person conversation.
  const canWriteOfficer = Boolean(officerDirectoryApi?.load && onStartOfficerConversation);
  const officerReach = { api: officerDirectoryApi, region: coversRegion, ownChapterId: sourceData?.member?.chapterId ?? null };

  useEffect(() => {
    if (!crossChapterApi?.load) { setCrossChapter(null); return undefined; }
    let live = true;
    Promise.resolve().then(() => crossChapterApi.load())
      .then((loaded) => { if (live) setCrossChapter(loaded?.available ? loaded : null); })
      .catch(() => { if (live) setCrossChapter(null); });
    return () => { live = false; };
  }, [crossChapterApi]);

  // A refused steward message carries its text over to the officer form.
  function pickOfficer(person, draft = "") {
    const key = `${memberId}:officer:${person.id}`;
    if (draft.trim() && !firstMessageDrafts.get(key)) firstMessageDrafts.set(key, draft);
    setOfficersOpen(false);
    setPendingSteward(null);
    setPendingGeneral(false);
    // The form lives in the list pane, which the narrow alternate shell hides
    // while a thread is open: close every open thread so the form shows.
    cancelLanding();
    setConversationId(null);
    setPeerConversationId(null);
    setBroadcastId(null);
    setTaskThreadId(null);
    setPendingOfficer({ id: person.id, name: person.name ?? null });
  }

  async function startOfficerConversation(officerId, body, operationId) {
    // App runs this under the member session guard: a response superseded by
    // an account change resolves to nothing and is never merged.
    const result = await onStartOfficerConversation(officerId, body, operationId);
    if (result?.practice) return result;
    if (!result?.conversation?.id || !result?.message?.id) throw new Error("Message not confirmed.");
    updatePeerWorkspace((current) => mergeOfficerConversation(current, result));
    return { conversationId: result.conversation.id };
  }

  // "Your chapter has no steward assigned yet": the message was not sent, so
  // offer the chapter's officers instead of a dead end.
  const officerFallback = canWriteOfficer
    ? (errorKey, draft) => errorKey === "rpcError.no_steward_assigned"
      ? <OfficerContactSection {...officerReach} title={t("officerContact.noStewardTitle")} body={t("officerContact.noStewardBody")} onPick={(person) => pickOfficer(person, draft)} />
      : null
    : null;

  // The chapter steward form's message is refused (no_steward_assigned). A
  // named steward's is stored in a conversation bound to them, which no
  // steward can open until one can read again, so it waits unread.
  const stewardUnavailableKey = stewardMessageAvailable === false ? "inbox.stewardUnavailable" : null;
  const namedStewardUnavailableKey = stewardMessageAvailable === false ? "inbox.stewardUnavailableNamed" : null;
  // The same officers, offered before anything is sent: the notice above
  // already says why, so no refusal heading.
  const officerUpfront = canWriteOfficer
    ? (draft) => <OfficerContactSection {...officerReach} onPick={(person) => pickOfficer(person, draft)} />
    : null;

  // #9595: with no steward named for the reader (stewardPresence), the empty
  // Direct list opens no first-message box to a steward and offers no steward
  // appointment; it says who can name one and offers the officers instead.
  const noSteward = noStewardNamed(stewardPresence);
  const startsGeneral = Boolean(generalElsewhere && onStartConversation && !noSteward);
  const canMessageSteward = Boolean(stewardConversation) || startsGeneral;

  // Shared between the classic inbox and the alternate shell's
  // layout: one copy of each block.
  const contactRequests = (peerWorkspace?.incoming || []).length;
  const contactActions = <>
      {peerWorkspace && (
        <button
          type="button"
          className="inbox-head__action"
          onClick={() => setContactsOpen(true)}
        >
          <Users size={15} aria-hidden="true" />
          <span>{contactRequests > 0
            ? t(countKey("inbox.contactsWithRequests", contactRequests), { n: contactRequests })
            : t("inbox.contacts")}</span>
        </button>
      )}
      {canWriteOfficer && (
        <button type="button" className="inbox-head__action" onClick={() => setOfficersOpen(true)}>
          <span>{t("officerContact.title")}</span>
        </button>
      )}
      {crossChapter && (
        <button type="button" className="inbox-head__action" onClick={() => setCrossChapterOpen(true)}>
          <span>{t("crossChapter.button")}</span>
        </button>
      )}
  </>;
  // At phone width conversations come first, so Contacts, the other
  // ways to write to someone and All reminders wait behind one More button. It
  // still says when a contact request waits.
  const hasMore = !desktop && Boolean(peerWorkspace || canWriteOfficer || crossChapter || connectedReminders);
  const moreActions = hasMore && <>
    <button type="button" className="inbox-head__action inbox-more-toggle" aria-expanded={moreOpen} aria-controls={moreOpen ? "inbox-more" : undefined}
      aria-label={contactRequests > 0 ? t(countKey("inbox.moreWithRequests", contactRequests), { page: pageName, n: contactRequests }) : t("inbox.moreIn", { page: pageName })}
      onClick={() => setMoreOpen((open) => !open)}>
      <span>{t("nav.more")}</span>
      {contactRequests > 0 && <b className="inbox-count" aria-hidden="true">{contactRequests}</b>}
      <ChevronDown size={16} aria-hidden="true" className={moreOpen ? "compass-briefing__chevron--open" : undefined} />
    </button>
    {moreOpen && <div id="inbox-more" className="inbox-more">
      {contactActions}
      {connectedReminders}
      <p className="message-workflow-current">{t("inbox.workflow.settingsHint")}</p>
    </div>}
  </>;
  const headActions = (
    <div className="inbox-head__actions">
      {onCatchUpRead && (
        <button type="button" className="inbox-head__action" onClick={() => setCatchUpOpen(true)}>
          <span className="sr-only">{catchUpChannelsDegraded ? t("catchUp.buttonUnknown") : t(countKey("catchUp.buttonCount", catchUpCount), { n: catchUpCount })}</span>
          <span aria-hidden="true">{t("catchUp.button")}</span>
          {/* Standards 3.3: a count that could not be read is a dash, never a zero. */}
          <b className="inbox-count" aria-hidden="true">{catchUpChannelsDegraded ? "–" : catchUpCount}</b>
        </button>
      )}
      {desktop && contactActions}
      {canMessageSteward && (
        <button type="button" className="inbox-head__action inbox-head__action--primary" onClick={openStewardByPress}>{t("inbox.messageSteward")}</button>
      )}
    </div>
  );
  // Later's In progress count, read once the inbox opens where Later can be read
  // (undefined until then; null when it could not be read: the chip shows a dash).
  const laterView = laterActive ? (
    <LaterList api={messagingApi} t={t} lang={lang} formatTime={inboxDate}
      onOpen={openSavedMessage} onMissing={retireSaved}
      selected={landingStatus === "unavailable" ? null : landing?.laterRow}
      onNotice={onNotice} onCounts={setLaterCounts} />
  ) : null;
  const filtersBar = (
    <div className="inbox-filters" role="toolbar" aria-label={t("inbox.filterLabel")}>
      {MESSAGE_FILTERS.filter((key) => key !== "threads" || replyThreadsClient).map((key) => {
        const FilterIcon = filterIcons[key];
        const count = key === "threads" ? replyThreadCount ?? "…"
          : key !== "saved" || typeof messagingApi?.listLater !== "function" ? filterCounts[key]
          : laterCounts === undefined ? "" : (laterCount(laterCounts, "in_progress") ?? "–");
        return (
          <button type="button" key={key} aria-pressed={selectedFilter === key} aria-describedby={typeof count === "number" ? `inbox-filter-count-${key}` : undefined} onClick={() => changeResults(query, key)}>
            <FilterIcon size={17} aria-hidden="true" />
            <span>{t(`inbox.filter.${key}`)}</span>
            {count === "" ? null : <b id={`inbox-filter-count-${key}`} aria-hidden="true">{count}</b>}
          </button>
        );
      })}
    </div>
  );
  const announcementTab = selectedFilter === "announcement" && !lowered;
  const detailOpen = Boolean(peerConversation || conversation || broadcast);
  // Only the classic desktop split has a reading pane for them; the alternate
  // shell keeps its own layout.
  const announcementPane = desktop && !alt;
  // Keep the selection prompt when a member has chapter announcements to
  // read. Officers still start in the composer, and either task can be picked.
  const updatesShown = platformAnnouncementsShown(announcementContext, lang);
  const paneTasks = [noticeDesk ? "notice" : null, updatesShown ? "updates" : null].filter(Boolean);
  const defaultPaneTask = noticeDesk || visibleItems.length === 0 ? paneTasks[0] ?? null : null;
  const paneTask = announcementPane && announcementTab && !detailOpen
    ? (paneTasks.includes(announcementTask) ? announcementTask : defaultPaneTask)
    : null;
  const openAnnouncementTask = (task) => {
    setConversationId(null);
    setBroadcastId(null);
    setPeerConversationId(null);
    setAnnouncementTask(task);
  };
  // A link or a saved message this view cannot show says so, instead of
  // leaving the ordinary inbox (or Later) up as if the press had worked.
  const landingNotice = landingStatus ? (
    <section ref={landingNoticeRef} className="inbox-empty inbox-empty--results" role={landingStatus === "loading" || landingStatus === "notRecent" ? "status" : "alert"}>
      <strong>{t(landing?.taskId ? `linkedSource.${landingStatus}` : `linkedMessage.${landingStatus}`)}</strong>
      {landingStatus !== "loading" && (
        <div className="inbox-empty__alternatives">
          {(landingStatus === "failed" || landingStatus === "notRecent") && (pendingPeerLanding ? peerContactApi?.list : true) && <button type="button" className="dialog-secondary" onClick={pendingPeerLanding ? retryPeerLanding : () => { requestedLanding.current = null; setLandingStatus(null); setRetryNonce((value) => value + 1); }}>{t("linkedMessage.retry")}</button>}
          <button type="button" className="dialog-secondary" onClick={dismissLanding}>{t("linkedMessage.dismiss")}</button>
        </div>
      )}
    </section>
  ) : null;
  // A first message to a named Steward or officer. It is written where the
  // conversation will open: the reading pane beside the list, when nothing
  // else fills that pane. With something open there it waits in the list.
  const writingTo = (pendingSteward && onStartStewardConversation && !contactWaits && `steward-${pendingSteward.id}`)
    || (pendingOfficer && canWriteOfficer && `officer-${pendingOfficer.id}`)
    || (pendingGeneral && (onStartConversation || noSteward) && "general") || null;
  const startInPane = Boolean(writingTo) && desktop && !laterActive && !detailOpen && !paneTask;
  const startForms = writingTo && <div ref={startFormsRef} className="inbox-start">
    {pendingSteward && onStartStewardConversation && !contactWaits && (
      <section className="inbox-empty inbox-empty--start" aria-labelledby="inbox-start-steward">
        <h2 id="inbox-start-steward">
          {t("inbox.startWithSteward", { name: pendingSteward.name ?? t("inbox.chapterSteward") })}
        </h2>
        <FirstConversationForm
          key={firstMessageDraftKey(`steward:${pendingSteward.id}`)}
          onStart={beginStart((body, operationKey) => { triedSteward.current = pendingSteward; return onStartStewardConversation(pendingSteward.id, body, operationKey); })}
          onStarted={(id) => { setPendingSteward(null); showStartedConversation(id); }}
          t={t}
          draftKey={practiceMessages ? "" : firstMessageDraftKey(`steward:${pendingSteward.id}`)}
          renderRefusal={officerFallback}
          unavailableKey={namedStewardUnavailableKey}
          renderUnavailable={officerUpfront}
          staffTo={staffAccess ? pendingSteward.name ?? t("inbox.chapterSteward") : null}
        />
        <div className="inbox-empty__alternatives">
          <button type="button" className="dialog-secondary" onClick={() => setPendingSteward(null)}>
            {t("inbox.startWithStewardCancel")}
          </button>
        </div>
      </section>
    )}
    {writingTo === "general" && (
      <section className="inbox-empty inbox-empty--start" aria-labelledby="inbox-start-general">
        {/* A press that waited for the memberships can end here with no Steward
            named in the open union: that is said, never an empty page. */}
        {noSteward ? <>
          <h2 id="inbox-start-general" tabIndex={-1} data-no-steward-heading="">{t("inbox.messageSteward")}</h2>
          <NoStewardNote presence={stewardPresence} />
          {officerUpfront?.("")}
        </> : <>
          <h2 id="inbox-start-general">{unionName ? t("inbox.unionStart", { union: unionName }) : t("inbox.unionStartUnnamed")}</h2>
          <p>{t("inbox.unionStartWhy")}</p>
          <FirstConversationForm
            key={firstMessageDraftKey("chapter")}
            onStart={beginStart(startGeneralConversation)}
            existsKey="inbox.unionStartKept"
            onStarted={(id) => { setPendingGeneral(false); showStartedConversation(id); }}
            t={t}
            draftKey={practiceMessages ? "" : firstMessageDraftKey("chapter")}
            renderRefusal={officerFallback}
            unavailableKey={stewardUnavailableKey}
            renderUnavailable={officerUpfront}
          />
        </>}
        <div className="inbox-empty__alternatives">
          <button type="button" className="dialog-secondary" onClick={() => setPendingGeneral(false)}>{t("inbox.startWithStewardCancel")}</button>
        </div>
      </section>
    )}
    {pendingOfficer && canWriteOfficer && (
      <section className="inbox-empty inbox-empty--start" aria-labelledby="inbox-start-officer">
        <h2 id="inbox-start-officer">
          {t("officerContact.startTitle", { name: pendingOfficer.name ?? t("visibility.otherPerson") })}
        </h2>
        <FirstConversationForm
          key={`${memberId}:officer:${pendingOfficer.id}`}
          onStart={(body, operationId) => startOfficerConversation(pendingOfficer.id, body, operationId)}
          onStarted={(id) => { setPendingOfficer(null); openPeerConversation(id); }}
          t={t}
          draftKey={practiceMessages ? "" : `${memberId}:officer:${pendingOfficer.id}`}
          keyedOfficer
          staffTo={staffAccess ? pendingOfficer.name ?? t("visibility.otherPerson") : null}
          visibility={conversationVisibility(t, { kind: "personal", name: pendingOfficer.name })}
        />
        <div className="inbox-empty__alternatives">
          <button type="button" className="dialog-secondary" onClick={() => { setPendingOfficer(null); setOfficersOpen(true); }}>
            {t("officerContact.cancel")}
          </button>
        </div>
      </section>
    )}
  </div>;
  const panes = useMessagePanes({ desktop, reading: detailOpen, writing: startInPane ? writingTo : null, threadKey: selectedKey, showingThreads: selectedFilter === "threads" });
  // An open conversation covers the list on a phone and in a narrow window
  // (the panes' one-column layout), so there it carries the notice itself.
  const listCovered = !desktop || panes.grid["data-layout"] === "stack";
  const threadNotice = listCovered && conversation && landing?.conversationId === conversation.id ? landingNotice : null;
  // A task conversation opens over the list at every width.
  const taskNotice = taskThread && landing?.taskId === taskThread.task.id ? landingNotice : null;
  const listNotice = threadNotice || taskNotice ? null : landingNotice;
  const listPreamble = laterActive ? <>{listNotice}{laterView}</> : (
    <>
    {listNotice}
    {!startInPane && startForms}
    <div className={`inbox-feed__head${selectedFilter === "all" && !lowered ? " inbox-feed__head--all" : ""}`}>
      <h2>{t(`inbox.workflow.${workflow}.title`)}</h2>
      <span aria-live="polite">{visibleItems.length === 1
        ? t("inbox.resultCountOne")
        : t("inbox.resultCount", { n: visibleItems.length })}</span>
    </div>
    {!data.conversations.length && ["all", "direct"].includes(selectedFilter) && !lowered && visibleItems.length === 0 && !staffAccess && (
      <div className="inbox-empty inbox-empty--start">
        {noSteward ? <NoStewardNote presence={stewardPresence} /> : <p>{t("inbox.directEmpty")}</p>}
        {noSteward ? officerUpfront?.("") : onStartConversation && !writingTo && <FirstConversationForm key={firstMessageDraftKey("chapter")} onStart={beginStart(onStartConversation)} onStarted={showStartedConversation} t={t} draftKey={practiceMessages ? "" : firstMessageDraftKey("chapter")} renderRefusal={officerFallback} unavailableKey={stewardUnavailableKey} renderUnavailable={officerUpfront} />}
        <div className="inbox-empty__alternatives">
          {onOpenCases && <button type="button" className="dialog-secondary" onClick={onOpenCases}>{t("inbox.directEmptyCases")}</button>}
          {/* REQ-UG-NAVIGATION-HELP-AND-SETUP-COPY-20261030 (finding 64):
              opens the steward appointment request, not the mid-meeting alert
              on Know your rights. */}
          {onRequestSteward && !noSteward && <button type="button" className="dialog-secondary" onClick={onRequestSteward}>{t("inbox.directEmptyRights")}</button>}
        </div>
      </div>
    )}
    {/* REQ-UG-OFFICER-NOTICES-WITH-READ-RECEIPTS-20261030: the
        officer's notice composer (or the offer to act in a role that posts)
        sits on the tab members read notices in. */}
    {/* Hidden, not unmounted, while another filter or a search is showing,
        so an unsent notice survives them. */}
    {/* On the desktop split both open in the reading pane instead, from
        these entry points (REQ-UG-MESSAGES-COMPOSER-LAYOUT-20261102). */}
    {announcementTab && onRetryNoticeAudience && <div className="inbox-empty">
      <p role="alert">{t("notices.audienceLoadFailed")}</p>
      <button type="button" className="dialog-secondary" onClick={onRetryNoticeAudience}>{t("notices.reloadAudiences")}</button>
    </div>}
    {announcementPane && announcementTab && paneTasks.length ? <div className="inbox-pane-tasks" role="group" aria-label={t("inbox.announcementTasks")}>
      {noticeDesk ? <button type="button" className="inbox-head__action" aria-pressed={paneTask === "notice"} onClick={() => openAnnouncementTask("notice")}>{t("notices.title")}</button> : null}
      {updatesShown ? <button type="button" className="inbox-head__action" aria-pressed={paneTask === "updates"} onClick={() => openAnnouncementTask("updates")}>{announcementCopy(lang).title}</button> : null}
    </div> : null}
    {noticeDesk && !announcementPane ? <div hidden={!announcementTab}>{noticeDesk}</div> : null}
    {announcementTab && !announcementPane ? <PlatformAnnouncements context={announcementContext} locale={lang} /> : null}
    {selectedFilter === "announcement" && data.broadcasts.length > 0 && (sourceData.broadcasts.length < MEMBER_ANNOUNCEMENT_LIMIT || !engagementClient
      ? <div className="inbox-empty" role="status"><p>{t("inbox.announcementWindow", { n: MEMBER_ANNOUNCEMENT_LIMIT })}</p></div>
      : <div className="inbox-empty inbox-announcement-history">
        {lowered
          ? (announcementHistory?.searchedFor === query.trim() && announcementHistory.loading !== "search" && !announcementHistory.verifying
            ? <p role="status">{announcementHistory.searchCapped
              ? t("inbox.announcementSearchCapped", { n: searchedShownCount })
              : announcementHistory.searchPartial
                ? t("inbox.announcementSearchPartial", { n: searchedShownCount, m: announcementHistory.searchScanned })
                : t(countKey("inbox.announcementSearchFound", searchedShownCount), { n: searchedShownCount })}</p>
            : announcementSearchable
              ? <BusyButton type="button" className="dialog-secondary" pending={announcementHistory?.loading === "search" || Boolean(announcementHistory?.verifying)} onClick={() => readAnnouncements("search")}>{t("inbox.announcementSearchAll")}</BusyButton>
              : null)
          : announcementHistory?.hasMore === false
            ? <p role="status">{t("inbox.announcementHistoryEnd")}</p>
            : <BusyButton type="button" className="dialog-secondary" pending={announcementHistory?.loading === "older" || Boolean(announcementHistory?.verifying)} onClick={() => readAnnouncements("older")}>{t("inbox.announcementShowOlder")}</BusyButton>}
        {announcementHistory?.failed ? <p role="alert">{t(announcementHistory.failed === "search" ? "inbox.announcementSearchFailed" : "inbox.announcementOlderFailed")}</p> : null}
      </div>)}
    {/* REQ-UG-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030: the
        member's own one-off and repeating reminders. */}
    {selectedFilter === "reminder" && !lowered ? personalReminders : null}
    {/* A search reads the messages this page has; it never lets an
        absent result read as "there is none" while older ones exist. */}
    {lowered && olderMessagesNotLoaded(inboxItems, selectedFilter) ? <div className="inbox-empty" role="status"><p>{t("inbox.searchOlderNotSearched")}</p></div> : null}
    {/* Ledger 1532 and 1541 (c): a failed channel read says so where the
        channels would be listed, with a way to read them again, instead of a
        list that looks as if there were none. */}
    {channelsDegraded && ["all", "unread", "channel"].includes(selectedFilter) ? <div className="inbox-empty inbox-channels-unavailable" role="status">
      {/* A failed refresh can keep earlier channel
          rows on screen, so the line says they may be missing or out of
          date; with none shown it says they are not in the list. */}
      <p>{t(inboxItems.some((item) => item.type === "channel") ? "inbox.channelsStale" : "inbox.channelsUnavailable")}</p>
      {data.product?.channelBlocksUnknown && <p>{t("channelBlocks.unknown")}</p>}
      {onRetryChannels ? <BusyButton type="button" className="dialog-secondary" pending={channelsRetrying} onClick={() => {
        setChannelsRetrying(true);
        Promise.resolve(onRetryChannels()).finally(() => setChannelsRetrying(false));
      }}>{t("app.tryAgain")}</BusyButton> : null}
    </div> : null}
    </>
  );
  // #9596 (D1-12): with nothing listed to open, the reading pane does not ask
  // the reader to select something: under a search with no match it says what
  // to search for instead, otherwise what will open there.
  const detailEmptyTitle = t(canReturn ? "inbox.replyPaused" : "inbox.detailEmptyTitle");
  const detailEmptyBodyKey = canReturn ? "inbox.chooseOrReturn"
    : visibleItems.length > 0 ? "inbox.detailEmptyBody"
    : lowered ? "inbox.noSearchResultsBody" : "inbox.detailNothingBody";
  // On Channels, a failed channel read is said above; "no channels" would not be true.
  const emptyResults = !laterActive && visibleItems.length === 0 && !(channelsDegraded && selectedFilter === "channel" && !lowered)
    && (data.conversations.length > 0 || !["all", "direct"].includes(selectedFilter) || lowered || staffAccess) ? (
    <div className="inbox-empty inbox-empty--results">
      <strong>{lowered ? t("inbox.noSearchResults") : t(`inbox.noFilterResults.${selectedFilter}`)}</strong>
      <p>{lowered ? t("inbox.noSearchResultsBody") : t("inbox.noFilterResultsBody")}</p>
      {(selectedFilter !== "all" || lowered) && <button type="button" className="dialog-secondary" onClick={() => { setFilter("all"); setQuery(""); }}>{t("inbox.showAllMessages")}</button>}
    </div>
  ) : null;
  const contactsDialog = contactsOpen && peerWorkspace ? (
      // On a phone the panel is a full-height sheet: a short dialog left the
      // message box showing beneath it, and a tap there only closed the panel.
      <Dialog eyebrow={pageName} title={t("inbox.peerTitle")} onClose={() => setContactsOpen(false)} size={desktop ? "default" : "detail"}>
        {peerWorkspace.available ? (
          <PeerContactSection messageZone={messageZone} workspace={peerWorkspace} api={peerContactApi} onChange={updatePeerWorkspace} onOpen={(id) => { setContactsOpen(false); openPeerConversation(id); }} showHeading={false} />
        ) : <p className="peer-contact__load-error" role="status">{t("inbox.peerLoadUnavailable")}</p>}
      </Dialog>
  ) : null;
  const officersDialog = officersOpen && canWriteOfficer ? (
      <Dialog eyebrow={pageName} title={t("officerContact.title")} onClose={() => setOfficersOpen(false)} size={desktop ? "default" : "detail"}>
        <OfficerContactSection {...officerReach} body={t("officerContact.body")} onPick={(person) => pickOfficer(person)} />
        {/* A Steward or another colleague without an office title is not on
            the list; a contact request by code reaches them. Offered only to those who can send one. */}
        {peerWorkspace?.available && peerWorkspace.canRequest && peerContactApi?.request && <section className="officer-contact" aria-label={t("officerContact.othersTitle")}>
          <h3>{t("officerContact.othersTitle")}</h3>
          <p className="peer-contact__privacy">{t("officerContact.othersBody")}</p>
          <button type="button" className="peer-contact__action peer-contact__action--secondary" onClick={() => { setOfficersOpen(false); setContactsOpen(true); }}>{t("officerContact.othersOpen")}</button>
        </section>}
      </Dialog>
  ) : null;
  const crossChapterDialog = crossChapterOpen && crossChapter ? (
      <MessageWindow eyebrow={pageName} title={t("crossChapter.title")} onClose={() => setCrossChapterOpen(false)} size={desktop ? "default" : "detail"}>
        <CrossChapterPeersSection
          api={crossChapterApi}
          onSent={(result) => updatePeerWorkspace((current) => mergeCrossChapterConversations(current, result))}
          onOpen={(id) => { setCrossChapterOpen(false); openPeerConversation(id); }}
        />
      </MessageWindow>
  ) : null;
  // One dialog per member and task. A link that
  // switches the open reader to another task closes the old task's draft, so
  // its own dialog retires that draft's send keys and its text never lands
  // in the next task's composer.
  const catchUpDialog = catchUpOpen && onCatchUpRead
    ? <CatchUpDialog key={catchUpScope} items={inboxItems} spaceNames={catchUpSpaceNames} conversationsStale={conversationsStale} channelsDegraded={channelsDegraded} channelSpacesRead={catchUpSpacesRead} onRead={readCatchUp} onClose={() => setCatchUpOpen(false)} /> : null;
  const dialogTaskId = taskThread?.task.id ?? landing?.pausedTask
    ?? (landing?.savedId && landing.taskId === taskThreadId ? taskThreadId : null);
  const taskDialog = dialogTaskId ? <TaskConversationDialog notice={taskNotice} key={`${memberId}:${dialogTaskId}`} taskId={dialogTaskId} messageZone={messageZone} item={taskThread} memberId={memberId} messagingApi={messagingApi} engagementSession={engagementSession} staffAccess={staffAccess} onNotice={onNotice} onClose={() => setTaskThreadId(null)} onOpenTasks={onOpenTasks} onSend={onSendTaskMessage} sendWait={taskSend} renderConnectedActions={renderConnectedActions} focusMessageId={landing?.taskId === dialogTaskId ? landing.messageId : null} focusRequest={landing} /> : null;

  const threadKind = peerConversation ? "peer" : conversation ? "direct" : broadcast ? "announcement" : null;
  const threadTitle = peerConversation ? peerConversation.peerName : conversation ? conversation.sender : broadcast ? broadcast.title : "";
  const conversationSub = conversation && unionNote(conversation) ? `${t("inbox.privateConversation")} · ${unionNote(conversation)}` : t("inbox.privateConversation");
  // What the message box and a refusal say in one of several unions' conversations.
  const threadUnion = conversation ? conversationUnionWords(conversation, unionFacts) : null;
  const inUnion = (named, unnamed) => threadUnion.name ? t(named, { union: threadUnion.name }) : t(unnamed);
  const unionWords = threadUnion && {
    // The privacy sentence names "your chapter's Stewards", who are another union's here.
    readers: threadUnion.standing === "open" ? "" : t("inbox.unionReaders"),
    before: threadUnion.before === "left" ? t("inbox.unionLeftBefore")
      : threadUnion.before === "waits" ? inUnion("inbox.unionWaits", "inbox.unionWaitsUnnamed")
        : threadUnion.before === "refused" ? inUnion("inbox.unionNoReader", threadUnion.standing === "open" ? "inbox.unionNoReaderUnnamed" : "inbox.unionNoReaderThere") : "",
    refused: inUnion("inbox.unionRefused", "inbox.unionRefusedUnnamed"),
  };
  const threadSub = peerConversation ? t("inbox.peerPrivate") : conversation ? conversationSub : broadcast ? broadcast.sender : "";
  const threadMessages = peerConversation ? peerConversation.messages || [] : conversation ? conversation.messages || [] : [];
  const canSkip = threadKind === "direct" || (threadKind === "peer" && (peerConversation.state ?? "open") === "open");
  const closeThread = () => {
    closedRow.current = selectedKey;
    setConversationId(null);
    setBroadcastId(null);
    setPeerConversationId(null);
  };

  useLayoutEffect(() => {
    if (!returning.current || !selectedKey) return;
    if (returning.current === selectedKey) focusComposer(panes.grid.ref);
    returning.current = null;
  }, [selectedKey, panes.grid.ref, panes.open]);
  useLayoutEffect(() => {
    const workspace = panes.grid.ref.current;
    if (openedByPress.current && openedByPress.current === selectedKey) {
      openedByPress.current = null;
      workspace?.querySelector("[data-thread-heading]")?.focus({ preventScroll: true });
    }
    if (closedRow.current && !selectedKey) {
      const row = [...(workspace?.querySelectorAll("[data-inbox-row]") ?? [])].find((node) => node.dataset.inboxRow === closedRow.current);
      closedRow.current = null;
      row?.focus();
    }
  }, [selectedKey, panes.grid.ref]);
  const lastDelivered = panes.open && !peerConversation && conversation && onCreateTaskFromSource
    ? threadMessages.findLast((message) => isDeliveredMessage(message) && canOfferSourceTask(message)) : null;
  const latest = threadMessages.findLast((message) => !message.pending && !message.practice);
  const activityAt = threadKind === "announcement" ? broadcast.publishedAt : latest?.created_at ?? latest?.createdAt;
  // Never infer a start date or a total from the bounded history. Only
  // link to a saved message still in this reader's current, authorized page.
  const savedHere = threadKind === "direct" && (panes.open || (!desktop && !alt))
    ? (data.savedMessages || []).filter((item) => item.available && !item.redacted
      && item.sourceKind === "private" && item.targetId === conversation.id
      && threadMessages.some((message) => message.id === item.messageId && isDeliveredMessage(message) && !isRedactedMessage(message)))
    : [];
  const detailsAudience = peerConversation ? conversationVisibility(t, { kind: "personal", name: peerConversation.peerName })
    : conversation ? conversationVisibility(t, { kind: "steward" }) : null;
  const detailsBody = (panes.open || (!desktop && !alt && detailOpen)) && (
    <>
      {panes.overlay && detailsAudience && <p>{detailsAudience}</p>}
      {threadKind === "announcement" && <p>{t("altShell.msgAnnouncementAudience")}</p>}
      {panes.open && (threadKind === "direct" || (peerConversation && (peerConversation.state ?? "open") === "open")) && (
        <div className="message-detail-actions">
          <button type="button" className="inbox-head__action" onClick={() => {
            if (!panes.overlay) {
              focusComposer(panes.grid.ref);
              return;
            }
            // The drawer hides the composer until the next layout pass.
            returning.current = selectedKey;
            panes.detailsProps.dismiss();
          }}>{t("replyThreads.reply")}</button>
        </div>
      )}
      {activityAt && <dl className="message-facts">
        <dt>{t("altShell.msgLatest")}</dt><dd>{messageTime(activityAt, lang, messageZone)}</dd>
      </dl>}
      {savedHere.length > 0 && <div className="message-saved">
        <strong>{t("inbox.savedMessages")}</strong>
        {savedHere.map((item) => <button key={item.id} type="button" className="inbox-head__action" onClick={() => {
          if (panes.overlay) panes.detailsProps.dismiss();
          openSavedMessage(item);
        }}>{messageWords(item.preview, t) || t("inbox.savedMessage")}</button>)}
      </div>}
      {lastDelivered ? (
        <div className="ug-msg-info-acts">
          <SourceTaskAction variant="message" sourceKind="message" sourceId={lastDelivered.id} onCreate={onCreateTaskFromSource} onResolve={onResolveSourceTask} onOpenTask={onOpenTask ? (task) => onOpenTask(task, { sourceKind: "message", sourceId: lastDelivered.id, conversationId: conversation.id }) : null} />
        </div>
      ) : null}
    </>
  );
  const details = panes.open && (
    <MessageDetails {...panes.detailsProps} title={threadTitle} subtitle={threadSub}
      initials={peerConversation?.peerInitials || conversation?.initials || initialsOf(threadTitle)}>
      {detailsBody}
    </MessageDetails>
  );
  const phoneDetails = <details className="message-phone-info">
    <summary>{t("altShell.msgDetails")}</summary>
    {detailsBody}
  </details>;
  const back = (
    <button type="button" className="message-list-back" onClick={closeThread}>{t("altShell.msgBack")}</button>
  );
  const inboxTools = (
    <>
    {!hasMore && <p className="message-workflow-current">{t("inbox.workflow.settingsHint")}</p>}
    {staffAccess && (
      <section className="compass-briefing" aria-labelledby="compass-briefing-title">
        <button
          type="button"
          className="compass-briefing__toggle"
          aria-expanded={briefingExpanded}
          aria-controls="compass-briefing-body"
          onClick={() => setBriefingExpanded((value) => !value)}
        >
          <span><strong id="compass-briefing-title"><Compass size={14} aria-hidden="true" className="compass-briefing__icon" />{t("inbox.compassBriefing.title")}</strong>{briefingExpanded && <small>{t("inbox.compassBriefing.body")}</small>}</span>
          {/* A labelled action with a chevron, not a lone "+". */}
          <span aria-hidden="true" className="compass-briefing__action">{t(briefingExpanded ? "inbox.compassBriefing.hide" : "inbox.compassBriefing.show")}<ChevronDown size={16} className={briefingExpanded ? "compass-briefing__chevron--open" : undefined} /></span>
          <span className="sr-only">{t(briefingExpanded ? "inbox.compassBriefing.collapse" : "inbox.compassBriefing.expand")}</span>
        </button>
        {briefingExpanded && <div id="compass-briefing-body" className="compass-briefing__body">
          <div><strong>{t("inbox.compassBriefing.changed")}</strong><p>{t("inbox.compassBriefing.changedValue", { n: inboxItems.length })}</p></div>
          <div><strong>{t("inbox.compassBriefing.needsYou")}</strong><p>{t("inbox.compassBriefing.needsYouValue", { n: unreadBriefingCount })}</p></div>
          <div><strong>{t("inbox.compassBriefing.waiting")}</strong><p>{t("inbox.compassBriefing.waitingValue", { n: waitingBriefingCount })}</p></div>
          <div><strong>{t("inbox.compassBriefing.delivery")}</strong><p>{t("inbox.compassBriefing.deliveryValue")}</p></div>
        </div>}
      </section>
    )}
    </>
  );
  const navigation = (
    <header className="message-navigation inbox-head__row inbox-head__row--workspace">
      {alt && onOpenHome && (
        <nav className="ug-crumbs" aria-label={t("altShell.crumbs")}>
          <a href="/m" onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onOpenHome();
          }}>{t("altShell.now")}</a>
          <AltIcon name="right" /><span aria-current="page">{pageName}</span>
        </nav>
      )}
      <h1 className="inbox-title" aria-label={pageName}>{fern ? <FernHeadingText>{pageName}</FernHeadingText> : pageName}</h1>
      {moreActions}
      {headActions}
      {filtersBar}
      {inboxTools}
    </header>
  );
  if (selectedFilter === "threads") return (
    <div className="screen reply-threads-page">
      <header className="inbox-head"><h1 className="inbox-title">{pageName}</h1>{filtersBar}</header>
      {returnAction}
      <ReplyThreadsList key={replyThreadScope} client={replyThreadsClient} scope={replyThreadScope}
        onCount={setReplyThreadCount} formatWhen={inboxDate}
        onOpen={(row, reply) => onOpenTopics(row.threadId, row.rootId, { replyRootId: row.rootId, readyToReply: reply })} />
    </div>
  );

  if (alt) {
    const selectedItem = selectedKey ? inboxItems.find((item) => item.key === selectedKey) ?? null : null;
    // The people in the open conversation other than the member: its title
    // (the steward) and every named sender.
    const identitiesByName = new Map();
    for (const [name, id] of [
      [conversation?.sender, conversation?.stewardUserId],
      ...threadMessages.filter((message) => message.sender_kind !== "member" && message.sender_name).map((message) => [message.sender_name, message.sender_id]),
    ]) {
      if (!name || !id) continue;
      const ids = identitiesByName.get(name) || new Set();
      ids.add(id);
      identitiesByName.set(name, ids);
    }
    const namesake = (name) => identitiesByName.get(name)?.size > 1;
    // Keep the original name-based choices unless distinct known identities
    // collide. An unbound title is no extra person in an ambiguous roster.
    const mentionPeople = !peerConversation && conversation ? [...new Map([
      [namesake(conversation.sender) ? conversation.stewardUserId : conversation.sender, { id: conversation.stewardUserId || `title-${conversation.id}`, fullName: conversation.sender, sub: t("inbox.privateConversation") }],
      ...threadMessages.filter((message) => message.sender_kind !== "member" && message.sender_name).map((message) => [namesake(message.sender_name) ? message.sender_id : message.sender_name, { id: message.sender_id || `sender-${message.sender_name}`, fullName: message.sender_name, sub: "" }]),
    ].filter(([key]) => Boolean(key))).values()] : [];
    const tile = (item) => item.type === "direct" || item.type === "announcement"
      ? <span className={`ug-person${item.type === "announcement" ? " ug-person-org" : ""}`} aria-hidden="true">
        <ConversationPhoto inline conversation={item.type === "direct" ? item.source : null}>{item.initials || initialsOf(item.title)}</ConversationPhoto>
      </span>
      : <span className="ug-ch-tile" aria-hidden="true">{item.type === "channel" ? "#" : item.type === "task" ? <AltIcon name="check" /> : item.type === "saved" ? <Star size={16} /> : item.type === "reminder" ? <AlarmClock size={16} /> : <AltIcon name="megaphone" />}</span>;
    return (
      <div className={`ug-msg-page${fern ? ` fern-inbox${threadKind ? " fern-inbox--reading" : ""}` : ""}`}>
        <section className="ug-wrap ug-msg-wrap">
          <div {...panes.grid} className={`ug-msg-app message-panes${panes.open ? " ug-info-open" : ""}`}>
            {navigation}
            <div className="ug-msg-list" ref={inboxListRef}>
              {desktop && connectedReminders}
              <div className="ug-msg-list-top">
                <label className="ug-msg-find">
                  <AltIcon name="search" /><span className="ug-sr">{t("inbox.searchPlaceholder")}</span>
                  <input type="search" value={query} onChange={(event) => changeResults(event.target.value, selectedFilter)} placeholder={t("inbox.searchPlaceholder")} autoComplete="off" />
                </label>
                {canMessageSteward ? (
                  <button className="ug-icon-btn ug-msg-new" type="button" aria-label={t("inbox.messageSteward")} title={t("inbox.messageSteward")} onClick={openStewardByPress}><AltIcon name="edit" /></button>
                ) : null}
              </div>
              {returnAction}
              <nav className="ug-msg-groups" aria-label={t("altShell.msgConversations")}>
                {listPreamble}
                {(desktop ? desktopGroups : narrowGroups).map((group) => (
                  <div key={group.key} role="group" aria-labelledby={`ug-msg-group-${group.key}`}>
                    <h3 className={group.key === "newest" ? "ug-sr" : "ug-msg-label"} id={`ug-msg-group-${group.key}`}>{t(`inbox.workflow.group.${group.key}`)}</h3>
                    {group.items.map((item) => (
                      <div className="ug-msg-row" key={item.key}>
                        {/* blocked-control: an unavailable saved message or reminder is titled "Source unavailable" inside this row. */}
                        <button
                          type="button"
                          data-inbox-row={item.key}
                          className={`ug-msg-item${item.type === "channel" ? " ug-topic" : ""}${isInboxItemUnread(item) ? " ug-unread" : ""}`}
                          disabled={item.disabled}
                          aria-current={selectedKey === item.key ? "true" : undefined}
                          onClick={() => openInboxItem(item)}
                        >
                          {tile(item)}
                          <span className="ug-mi-main">
                            <span className="ug-mi-top"><b lang={item.contentLanguage}>{item.title}</b>{item.languageLabel ? <span className="ug-mi-lang">{item.languageLabel}</span> : null}<time>{item.time}</time></span>
                            {(fern || item.type === "direct") && <span className={item.type === "direct" ? "ug-sr" : "fern-inbox__kind"}>{item.meta}</span>}
                            {item.unionNote && <span className="inbox-row__sub inbox-row__union" aria-hidden="true">{item.unionNote}</span>}
                            <span className="ug-mi-prev" lang={item.contentLanguage}>{notePreview(foundMessage(item, lowered)?.text ?? item.preview)}</span>
                          </span>
                          {isInboxItemUnread(item) ? (item.type === "announcement"
                            ? <span className="ug-mi-n ug-mi-dot" aria-label={t("inbox.unread")} />
                            : <span className="ug-mi-n" aria-label={t("inbox.unreadCount", { n: item.unread })}>{item.unread}</span>) : null}
                        </button>
                        {item.type === "reminder" && item.sourceType === "activity" && !item.disabled && messagingApi?.cancelReminder ? (
                          <>
                            <button type="button" className="ug-link-btn ug-msg-cancel" onClick={() => cancelReminder(item.source)}>{t("inbox.cancelReminder")}</button>
                            {reminderCancelFeedback(item.source.id)}
                          </>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ))}
                {inboxPager}
                {emptyResults}
              </nav>
            </div>
            {panes.divider}
            <section className="ug-msg-thread" aria-labelledby={threadKind ? "ug-msg-title" : undefined} aria-label={threadKind ? undefined : t("inbox.detailRegion")}>
              {threadKind ? (
                <>
                  <div className="ug-msg-head">
                    <button className="ug-icon-btn ug-msg-back message-list-back" type="button" aria-label={t("altShell.msgBack")} onClick={closeThread}><AltIcon name="left" /></button>
                    <ConversationPhoto conversation={peerConversation || conversation}>
                      {selectedItem ? tile(selectedItem) : null}
                    </ConversationPhoto>
                    <div className="ug-msg-who"><h2 id="ug-msg-title" data-thread-heading="" tabIndex={-1} lang={broadcast?.locale}>{threadTitle}</h2><p>{threadSub}</p>{canSkip && <SkipToMessageBox />}</div>
                    {threadKind === "direct" ? markUnreadFor(conversation, "ug-btn ug-btn-soft ug-btn-xs") : threadKind === "peer" ? markPeerUnreadFor(peerConversation, "ug-btn ug-btn-soft ug-btn-xs") : null}
                    {panes.toggle}
                  </div>
                  {/* One precedence for header, body and send handler: the peer
                      thread first, as the header above and the classic desktop
                      pane choose. */}
                  {peerConversation ? (
                    <div className="ug-msg-host">
                      <PeerConversationThread focusRequest={peerFound} conversationItemsApi={conversationItemsApi} onOpenNamedItem={onOpenNamedItem} staffAccess={staffAccess} messageZone={messageZone} key={`${memberId}:${peerConversation.id}:${conversationItemsApi?.scopeKey || ""}`} memberId={memberId} conversation={peerConversation} api={peerContactApi} onMessage={updatePeerConversation} onState={updatePeerConversationState} onUnconfirmedBlock={rereadPeerBlock} practiceBlock={practiceMessages !== null} channelBlocks={data.product?.channelBlocks} />
                    </div>
                  ) : conversation ? (
                    <div className="ug-msg-host">
                      {threadNotice}
                      <ConversationThread unionWords={unionWords} conversationItemsApi={conversationItemsApi} onOpenNamedItem={onOpenNamedItem} messageZone={messageZone} key={`${memberId}:${conversation.id}:${conversationItemsApi?.scopeKey || ""}`} mentionCandidates={mentionPeople} conversation={conversation} onMessageChange={reconcileMessage} memberId={memberId} documents={data.product?.documents || []} messagingApi={messagingApi} engagementSession={engagementSession} engagementClient={engagementClient} staffAccess={staffAccess} onNotice={onNotice} onSend={onSendMessage} onCreateTaskFromSource={onCreateTaskFromSource} onResolveSourceTask={onResolveSourceTask} renderConnectedActions={renderConnectedActions} onOpenTask={onOpenTask} focusMessageId={landing?.conversationId === conversation.id ? landing.messageId : null} focusRequest={landing} />
                    </div>
                  ) : (
                    <>
                      <div className="ug-msg-body" role="log" aria-labelledby="ug-msg-title" tabIndex={0}>
                        <div className="ug-msg-day"><span>{messageTime(broadcast.publishedAt, lang, messageZone)}</span></div>
                        <div className={`ug-bub${broadcastGlow ? " notice-glow" : ""}`} {...noticeGlowAttributes(broadcastGlow)}><NoticeGlowLabels notice={broadcast} chapter={broadcastChapter} /><b className="ug-bub-by">{broadcast.sender}</b><p ref={announcementShown} lang={broadcast.locale}>{broadcast.body}</p></div>
                        <NoticeDecisionGuide key={broadcast.id} client={engagementClient} noticeId={broadcast.id} />
                        {onCreateTaskFromSource ? <SourceTaskAction sourceKind="broadcast" sourceId={broadcast.id} onCreate={onCreateTaskFromSource} onResolve={onResolveSourceTask} onOpenTask={onOpenTask} /> : null}
                      </div>
                      <p className="ug-msg-ro"><AltIcon name="lock" />{t("altShell.msgReadOnly")}</p>
                    </>
                  )}
                </>
              ) : startInPane ? (
                <div className="inbox-detail__task">{startForms}</div>
              ) : (
                <p className="ug-msg-empty"><AltIcon name="msg" /><b>{detailEmptyTitle}</b>{t(detailEmptyBodyKey)}</p>
              )}
            </section>
            {details}
          </div>
        </section>
        {contactsDialog}
        {officersDialog}
        {crossChapterDialog}
        {catchUpDialog}
        {taskDialog}
      </div>
    );
  }

  const headingAndActions = <>
    {fern ? (
      <div>
        <h1 className="inbox-title" aria-label={pageName}><FernHeadingText>{pageName}</FernHeadingText></h1>
        <p className="fern-inbox__lede">{pageLede}</p>
      </div>
    ) : <h1 className="inbox-title">{pageName}</h1>}
    {moreActions}
    {headActions}
  </>;
  return (
    <>
    <div {...(desktop ? panes.grid : {})} className={`screen inbox-screen${desktop ? " inbox-screen--split message-panes" : ""}${fern ? " fern-inbox" : ""}`}>
      {desktop && navigation}
      <div className="inbox-panel">
        <header className="inbox-head">
          {!desktop && <div className="inbox-head__row">{headingAndActions}</div>}
          {desktop && connectedReminders}
          <label className="inbox-search">
            <Search size={15} aria-hidden="true" />
            <input value={query} onChange={(event) => changeResults(event.target.value, selectedFilter)} placeholder={t("inbox.searchPlaceholder")} aria-label={t("inbox.searchPlaceholder")} />
          </label>
          {!desktop && filtersBar}
          {!desktop && inboxTools}
          {returnAction}
        </header>
        <div className="inbox-scroll" ref={inboxListRef}>
          {listPreamble}
          {(desktop ? desktopGroups : narrowGroups).map((group) => (
            <section className="message-workflow-group" aria-labelledby={`message-workflow-group-${group.key}`} key={group.key}>
              <h3 className={group.key === "newest" ? "sr-only" : undefined} id={`message-workflow-group-${group.key}`}>{t(`inbox.workflow.group.${group.key}`)}</h3>
              {group.items.map((item) => (
                <div className="inbox-row-cluster" key={item.key}>
                {/* blocked-control: an unavailable saved message or reminder is titled "Source unavailable" inside this row. */}
                <button
                  type="button"
                  data-inbox-row={item.key}
                  className={`inbox-row${selectedKey === item.key ? " inbox-row--selected" : ""}${fern && isInboxItemUnread(item) ? " inbox-row--unread" : ""}`}
                  disabled={item.disabled}
                  aria-pressed={selectedKey === item.key}
                  onClick={() => openInboxItem(item)}
                >
                  <span className={`inbox-chip${["channel", "task", "saved", "reminder"].includes(item.type) ? " inbox-chip--topic" : item.type === "announcement" ? " inbox-chip--org" : " inbox-chip--person"}`} aria-hidden="true">
                    <ConversationPhoto inline conversation={item.type === "direct" ? item.source : null}>
                      {item.type === "channel" ? "#" : item.type === "task" ? "✓" : item.type === "saved" ? <Star size={16} /> : item.type === "reminder" ? <AlarmClock size={16} /> : item.initials}
                    </ConversationPhoto>
                  </span>
                  <span className="inbox-row__main">
                    <span className="inbox-row__top">
                      <strong className="inbox-row__name" lang={item.contentLanguage} title={typeof item.title === "string" ? item.title : undefined}>{item.title}</strong>
                      {item.languageLabel && <span className="inbox-lang-chip">{item.languageLabel}</span>}
                      {item.time && <time className="inbox-row__time">{item.time}</time>}
                    </span>
                    <span className={item.type === "direct" ? "sr-only" : "inbox-row__sub"}>{item.meta}</span>
                    {item.unionNote && <span className="inbox-row__sub inbox-row__union" aria-hidden="true">{item.unionNote}</span>}
                    <span className="inbox-row__line">
                      <span className={`inbox-row__preview${item.unread > 0 ? " inbox-row__preview--unread" : ""}`} lang={item.contentLanguage}>{notePreview(foundMessage(item, lowered)?.text ?? item.preview)}</span>
                      {isInboxItemUnread(item) && (item.type === "announcement"
                        // aria-label on a role-less <i> is dropped by the
                        // accessibility tree, so the dot announced nothing;
                        // role="img" gives the label something to name.
                        ? <i className="inbox-dot" role="img" aria-label={t("inbox.unread")} />
                        : <b className="inbox-count" aria-label={t("inbox.unreadCount", { n: item.unread })}>{item.unread}</b>)}
                    </span>
                  </span>
                </button>
                {item.type === "reminder" && item.sourceType === "activity" && !item.disabled && messagingApi?.cancelReminder && (
                  <div className="inbox-row__reminder-action">
                    <button
                      type="button"
                      className="inbox-row__cancel"
                      onClick={() => cancelReminder(item.source)}
                    >
                      {t("inbox.cancelReminder")}
                    </button>
                    {reminderCancelFeedback(item.source.id)}
                  </div>
                )}
                </div>
              ))}
            </section>
          ))}
          {inboxPager}
          {emptyResults}
        </div>
      </div>
      {desktop && panes.divider}
      {desktop && (
        <section className="inbox-detail" aria-label={t("inbox.detailRegion")} data-pane-swap={paneSwap.parity && selectedKey ? paneSwap.parity : undefined}>
          {/* Hidden, not unmounted, while anything else fills the pane, so an
              unsent notice survives opening a message or another filter. */}
          {noticeDesk ? <div className="inbox-detail__task" hidden={paneTask !== "notice"}>{noticeDesk}</div> : null}
          {peerConversation ? (
            <>
              <header className="inbox-detail__head">
                {back}
                <ConversationPhoto conversation={peerConversation}>
                  <span className="inbox-chip inbox-chip--person" aria-hidden="true">{peerConversation.peerInitials}</span>
                </ConversationPhoto>
                <div className="inbox-detail__head-text">
                  <strong className="inbox-detail__head-name" role="heading" aria-level={2} data-thread-heading="" tabIndex={-1}>{peerConversation.peerName}</strong>
                  <span className="inbox-detail__head-sub">{t("inbox.peerPrivate")}</span>
                  {canSkip && <SkipToMessageBox />}
                </div>
                {markPeerUnreadFor(peerConversation)}
                {panes.toggle}
              </header>
              <div className="inbox-detail__body">
                <PeerConversationThread focusRequest={peerFound} conversationItemsApi={conversationItemsApi} onOpenNamedItem={onOpenNamedItem} staffAccess={staffAccess} messageZone={messageZone} key={`${memberId}:${peerConversation.id}:${conversationItemsApi?.scopeKey || ""}`} memberId={memberId} conversation={peerConversation} api={peerContactApi} onMessage={updatePeerConversation} onState={updatePeerConversationState} onUnconfirmedBlock={rereadPeerBlock} practiceBlock={practiceMessages !== null} channelBlocks={data.product?.channelBlocks} />
              </div>
            </>
          ) : conversation ? (
            <>
              <header className="inbox-detail__head">
                {back}
                <ConversationPhoto conversation={conversation}>
                  <span className="inbox-chip inbox-chip--person" aria-hidden="true">{conversation.initials}</span>
                </ConversationPhoto>
                <div className="inbox-detail__head-text">
                  <strong className="inbox-detail__head-name" role="heading" aria-level={2} data-thread-heading="" tabIndex={-1}>{conversation.sender}</strong>
                  <span className="inbox-detail__head-sub">{conversationSub}</span>
                  {canSkip && <SkipToMessageBox />}
                </div>
                {markUnreadFor(conversation)}
                {panes.toggle}
              </header>
              {/* Keyed by thread: switching conversations must not carry a
                  half-typed draft into the other steward's thread. */}
              <div className="inbox-detail__body">
                {threadNotice}
                <ConversationThread unionWords={unionWords} conversationItemsApi={conversationItemsApi} onOpenNamedItem={onOpenNamedItem} messageZone={messageZone} key={`${memberId}:${conversation.id}:${conversationItemsApi?.scopeKey || ""}`} conversation={conversation} onMessageChange={reconcileMessage} memberId={memberId} documents={data.product?.documents || []} messagingApi={messagingApi} engagementSession={engagementSession} engagementClient={engagementClient} staffAccess={staffAccess} onNotice={onNotice} onSend={onSendMessage} onCreateTaskFromSource={onCreateTaskFromSource} onResolveSourceTask={onResolveSourceTask} renderConnectedActions={renderConnectedActions} onOpenTask={onOpenTask} focusMessageId={landing?.conversationId === conversation.id ? landing.messageId : null} focusRequest={landing} />
              </div>
            </>
          ) : broadcast ? (
            <>
              <header className="inbox-detail__head">
                {back}
                <span className="inbox-chip inbox-chip--org" aria-hidden="true">{initialsOf(broadcast.sender)}</span>
                <div className="inbox-detail__head-text">
                  <strong className="inbox-detail__head-name" role="heading" aria-level={2} data-thread-heading="" tabIndex={-1} lang={broadcast.locale}>{broadcast.title}</strong>
                  <span className="inbox-detail__head-sub">{broadcast.sender}{broadcast.locale && broadcast.locale !== lang && <> · {t(broadcast.locale === "en" ? "inbox.inEnglish" : "inbox.inSpanish")}</>}</span>
                </div>
                {panes.toggle}
              </header>
              <article className={`broadcast-detail inbox-detail__broadcast${broadcastGlow ? " notice-glow" : ""}`} {...noticeGlowAttributes(broadcastGlow)}>
                <NoticeGlowLabels notice={broadcast} chapter={broadcastChapter} />
                <p ref={announcementShown} lang={broadcast.locale}>{broadcast.body}</p>
                <time>{messageTime(broadcast.publishedAt, lang, messageZone)}</time>
                <NoticeDecisionGuide key={broadcast.id} client={engagementClient} noticeId={broadcast.id} />
                {onCreateTaskFromSource && <SourceTaskAction sourceKind="broadcast" sourceId={broadcast.id} onCreate={onCreateTaskFromSource} onResolve={onResolveSourceTask} onOpenTask={onOpenTask} />}
              </article>
            </>
          ) : startInPane ? (
            <div className="inbox-detail__task">{startForms}</div>
          ) : paneTask === "updates" ? (
            <div className="inbox-detail__task"><PlatformAnnouncements context={announcementContext} locale={lang} /></div>
          ) : paneTask === "notice" ? null : (
            <div className="inbox-detail__empty">
              <span className="inbox-detail__empty-icon" aria-hidden="true">✉</span>
              <strong>{detailEmptyTitle}</strong>
              <p>{t(detailEmptyBodyKey)}</p>
            </div>
          )}
        </section>
      )}
      {desktop && details}
    </div>
      {/* Fixed dialogs share the workspace with the list instead of forcing
          its flex layout to resolve their position when focus enters. */}
      {peerConversation && !desktop && (
        <MessageWindow key={peerConversation.id} eyebrow={t("inbox.peerPrivate")} title={peerConversation.peerName} onClose={() => setPeerConversationId(null)} size="detail">
          <PeerConversationThread focusRequest={peerFound} lead={<>{canSkip && <SkipToMessageBox />}<ConversationPhoto conversation={peerConversation} />{markPeerUnreadFor(peerConversation)}{phoneDetails}</>} conversationItemsApi={conversationItemsApi} onOpenNamedItem={onOpenNamedItem} staffAccess={staffAccess} messageZone={messageZone} key={`${memberId}:${peerConversation.id}:${conversationItemsApi?.scopeKey || ""}`} memberId={memberId} conversation={peerConversation} api={peerContactApi} onMessage={updatePeerConversation} onState={updatePeerConversationState} onUnconfirmedBlock={rereadPeerBlock} practiceBlock={practiceMessages !== null} channelBlocks={data.product?.channelBlocks} />
        </MessageWindow>
      )}
      {contactsDialog}
      {officersDialog}
      {crossChapterDialog}
      {catchUpDialog}
      {conversation && !desktop && <ConversationDialog unionWords={unionWords} eyebrow={conversationSub} details={<>{threadNotice}{phoneDetails}</>} conversationItemsApi={conversationItemsApi} onOpenNamedItem={onOpenNamedItem} markUnread={markUnreadFor(conversation)} messageZone={messageZone} conversation={conversation} onMessageChange={reconcileMessage} memberId={memberId} documents={data.product?.documents || []} messagingApi={messagingApi} engagementSession={engagementSession} engagementClient={engagementClient} staffAccess={staffAccess} onNotice={onNotice} onClose={() => setConversationId(null)} onSend={onSendMessage} onCreateTaskFromSource={onCreateTaskFromSource} onResolveSourceTask={onResolveSourceTask} renderConnectedActions={renderConnectedActions} onOpenTask={onOpenTask} focusMessageId={landing?.conversationId === conversation.id ? landing.messageId : null} focusRequest={landing} />}
      {taskDialog}
      {broadcast && !desktop && <Dialog eyebrow={broadcast.locale && broadcast.locale !== lang ? `${broadcast.sender} · ${t(broadcast.locale === "en" ? "inbox.inEnglish" : "inbox.inSpanish")}` : broadcast.sender} title={<span lang={broadcast.locale}>{broadcast.title}</span>} onClose={() => setBroadcastId(null)}>{phoneDetails}<article className={`broadcast-detail${broadcastGlow ? " notice-glow" : ""}`} {...noticeGlowAttributes(broadcastGlow)}><NoticeGlowLabels notice={broadcast} chapter={broadcastChapter} /><p ref={announcementShown} lang={broadcast.locale}>{broadcast.body}</p><time>{messageTime(broadcast.publishedAt, lang, messageZone)}</time><NoticeDecisionGuide key={broadcast.id} client={engagementClient} noticeId={broadcast.id} />{onCreateTaskFromSource && <SourceTaskAction sourceKind="broadcast" sourceId={broadcast.id} onCreate={onCreateTaskFromSource} onResolve={onResolveSourceTask} onOpenTask={onOpenTask} />}</article></Dialog>}
    </>
  );
}

// REQ-UG-MEMBER-OFFICER-MESSAGING-AND-VISIBILITY-20261030: the
// officers and administrators of the member's chapter the server says they
// may write to (get_chapter_leadership canMessage). Picking one opens the
// first-message form addressed to that person.
// A Regional rep (region) also chooses a chapter of the region and sees
// the officers its own members see. Their own chapter comes first; a rep without
// one starts at the first chapter of the region and never asks for an own list.
function OfficerContactSection({ api, title = null, body: ownBody = null, region = false, ownChapterId = null, onPick }) {
  const { t } = useLang();
  const headingId = useId();
  const [state, setState] = useState({ phase: "loading", people: [] });
  const [chapters, setChapters] = useState([]);
  const [regionPhase, setRegionPhase] = useState("loading");
  const [reads, setReads] = useState(0);
  const readsRegion = region && typeof api.regionOfficers === "function";
  // "" is the reader's own chapter; null is a rep without one, and without a
  // chapter of the region to show yet.
  const [chosen, setChosen] = useState(readsRegion && !ownChapterId ? null : "");
  useEffect(() => {
    if (!readsRegion) return undefined;
    let live = true;
    setRegionPhase("loading");
    Promise.resolve().then(() => api.regionOfficers(null))
      .then((loaded) => {
        if (!live) return;
        const others = (loaded?.chapters ?? []).filter((chapter) => chapter.id !== ownChapterId);
        setRegionPhase("ready");
        setChapters(others);
        // A chapter that has left the region is not asked for again.
        setChosen((current) => (current && others.some((chapter) => chapter.id === current) ? current : ownChapterId ? "" : others[0]?.id ?? null));
      })
      .catch((error) => {
        if (!live) return;
        // A database without this list yet leaves the own chapter as it was.
        // Without one there is nothing to show: a failed read, not an empty region.
        // A session without its second sign-in step is refused every time, so
        // it is told which step is missing instead of being offered another try.
        setRegionPhase(ownChapterId && ["PGRST202", "42883"].includes(error?.code) ? "ready" : error?.code === "42501" ? "denied" : "failed");
      });
    return () => { live = false; };
  }, [api, readsRegion, ownChapterId, reads]);
  useEffect(() => {
    if (chosen === null) return undefined;
    let live = true;
    setState({ phase: "loading", people: [] });
    Promise.resolve().then(() => (chosen ? api.regionOfficers(chosen) : api.load()))
      .then((loaded) => { if (live) setState({ phase: "ready", people: contactablePeople(loaded) }); })
      .catch(() => { if (live) setState({ phase: "error", people: [] }); });
    return () => { live = false; };
  }, [api, chosen, reads]);
  const covered = Boolean(chosen);
  const list = chosen === null ? { phase: "none", people: [] } : state;
  const body = chosen === null ? null : covered && ownBody && !title ? t("officerContact.regionBody") : ownBody;
  const regionFailed = readsRegion && regionPhase === "failed";
  const retry = <button type="button" className="peer-contact__action peer-contact__action--secondary" onClick={() => setReads((count) => count + 1)}>{t("officerContact.retry")}</button>;
  return (
    <section className="officer-contact" aria-labelledby={title ? headingId : undefined} aria-label={title ? undefined : t("officerContact.title")}>
      {title && <h3 id={headingId}>{title}</h3>}
      {body && <p className="peer-contact__privacy">{body}</p>}
      {chapters.length > 0 && (
        <label className="officer-contact__chapter">
          <span>{t("officerContact.chapter")}</span>
          <select value={chosen ?? ""} onChange={(event) => setChosen(event.target.value)}>
            {ownChapterId && <option value="">{t("officerContact.ownChapter")}</option>}
            {chapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
          </select>
        </label>
      )}
      {regionFailed && <><p role="alert">{t("officerContact.chaptersError")}</p>{retry}</>}
      {readsRegion && regionPhase === "denied" && <p role="alert">{t("regional.coverageDenied")}</p>}
      {chosen === null && regionPhase === "ready" && <p className="peer-contact__quiet">{t("officerContact.regionWithoutChapter")}</p>}
      {chosen === null && regionPhase === "loading" && <p role="status">{t("officerContact.chaptersLoading")}</p>}
      {list.phase === "loading" && <p role="status">{t(covered ? "officerContact.regionLoading" : "officerContact.loading")}</p>}
      {list.phase === "error" && <p role="alert">{t(covered ? "officerContact.regionError" : "officerContact.error")}</p>}
      {list.phase === "error" && covered && !regionFailed && retry}
      {list.phase === "ready" && list.people.length === 0 && <p className="peer-contact__quiet">{t(covered ? "officerContact.regionEmpty" : "officerContact.empty")}</p>}
      {list.phase === "ready" && list.people.length > 0 && (
        <ul className="officer-contact__list" aria-label={t("officerContact.pick")}>
          {list.people.map((person) => (
            <li key={person.id}>
              <button type="button" className="peer-contact__conversation" aria-label={t("officerContact.write", { name: person.name })} onClick={() => onPick(person)}>
                <span className="inbox-chip inbox-chip--person" aria-hidden="true">{initialsOf(person.name)}</span>
                <span><strong>{person.name}</strong><small>{leadershipRoleLine(person, t)}</small></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PeerContactSection({ messageZone, workspace, api, onChange, onOpen, showHeading = true }) {
  const { t, lang } = useLang();
  const instanceId = useId();
  const titleId = `${instanceId}-peer-contact-title`;
  const ownCodeId = `${instanceId}-peer-own-code`;
  const requestCodeId = `${instanceId}-peer-contact-code`;
  const [code, setCode] = useState("");
  // Record 8435 (slice 9 review): a request and an answer are independent
  // writes, each with its own lock and pending mark, so a slow answer to one
  // member never holds back a request to another.
  const [requesting, setRequesting] = useState(false);
  const [answering, setAnswering] = useState(null);
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  // The request (and copy) and the answers each keep their own
  // notice, so one never replaces the other's alert.
  const [notice, setNotice] = useState(null);
  const [answerNotice, setAnswerNotice] = useState(null);
  const submitting = useRef(false);

  function requestContact(event) {
    event.preventDefault();
    return runBusyWrite(busyWriteRef, "request", (unlock) => requestContactNow(unlock), event);
  }

  async function requestContactNow(unlock) {
    if (submitting.current || !api?.request) return;
    submitting.current = true;
    setRequesting(true);
    setNotice(null);
    // `sent` turns true once the server confirmed this request, so a later
    // throw is not told as a failed send (as the answer path below).
    let sent = false;
    try {
      const result = await api.request(code);
      // The server's one neutral refusal: it wrote nothing, and every
      // eligibility or code refusal reads this same sentence by design.
      if (!result?.requested) {
        setNotice({ kind: "alert", text: t("inbox.peerUnavailable") });
        return;
      }
      sent = true;
      onChange((current) => ({
        ...current,
        outgoing: [{ id: result.id, status: "pending", createdAt: result.createdAt }, ...(current.outgoing || [])],
      }));
      setCode("");
      setNotice({ kind: "status", text: t("inbox.peerRequestSent") });
    } catch (error) {
      if (sent) {
        setCode("");
        setNotice({ kind: "alert", text: t("inbox.peerRequestSentNotShown") });
      } else {
        setNotice({ kind: "alert", text: t(peerRequestFailureKey(error)) });
      }
    } finally {
      submitting.current = false;
      setRequesting(false);
      unlock();
    }
  }

  function respond(request, accept) {
    return runBusyWrite(busyWriteRef, "answer", (unlock) => respondNow(request, accept, unlock));
  }

  async function respondNow(request, accept, unlock) {
    if (answering || !api?.respond) return;
    setAnswering(request.id);
    setAnswerNotice(null);
    // W8-7 (#9462): say only what is known. `saved` turns true once the server
    // confirmed this answer, so a later throw is not told as a failed answer.
    let saved = false;
    try {
      const result = await api.respond(request.id, accept);
      // The server returned a refusal and wrote nothing. Its one reason
      // ("unavailable") covers an expired request and a pair that may still
      // decline, so the line says only that this answer was not saved.
      if (accept ? !result?.accepted : !result?.declined) {
        setAnswerNotice({ kind: "alert", text: t("inbox.peerAnswerRefused") });
        return;
      }
      saved = true;
      onChange((current) => ({
        ...current,
        incoming: (current.incoming || []).filter((item) => item.id !== request.id),
        conversations: result?.conversation
          ? [result.conversation, ...(current.conversations || []).filter((item) => item.id !== result.conversation.id)]
          : (current.conversations || []),
      }));
      if (result?.conversation) onOpen(result.conversation.id);
    } catch (error) {
      // A server error with a SQLSTATE did not commit; a throw with no code
      // (a lost reply) may have, so it is told as unconfirmed.
      const key = saved ? "inbox.peerAnswerSavedNotShown" : error?.code ? "inbox.peerAnswerFailed" : "inbox.peerAnswerUnconfirmed";
      setAnswerNotice({ kind: "alert", text: t(key) });
    } finally {
      setAnswering(null);
      unlock();
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(workspace.code);
      setNotice({ kind: "status", text: t("inbox.peerCopied") });
    } catch {
      setNotice({ kind: "status", text: t("inbox.peerCopyFallback") });
    }
  }

  return (
    <section className="peer-contact" aria-labelledby={showHeading ? titleId : undefined} aria-label={showHeading ? undefined : t("inbox.peerTitle")}>
      {showHeading && <div className="inbox-sect">
        <h2 id={titleId} className="inbox-sect__label">{t("inbox.peerTitle")}</h2>
      </div>}
      <div className="peer-contact__body">
        <p className="peer-contact__privacy">{t("inbox.peerPrivacy")}</p>
        <div className="peer-contact__code-row">
          <label htmlFor={ownCodeId}>{t("inbox.peerYourCode")}</label>
          <div>
            <input id={ownCodeId} value={workspace.code || ""} readOnly />
            <button type="button" className="peer-contact__action peer-contact__action--secondary" onClick={copyCode}>{t("inbox.peerCopy")}</button>
          </div>
        </div>
        {workspace.canRequest ? (
          <form className="peer-contact__request" onSubmit={requestContact}>
            <label htmlFor={requestCodeId}>{t("inbox.peerOtherCode")}</label>
            <BusyInput id={requestCodeId} value={code} onChange={(event) => setCode(event.target.value)} maxLength={23} autoCapitalize="characters" autoComplete="off" spellCheck="false" placeholder="UG-…" pending={requesting} required />
            <BusyButton type="submit" className="peer-contact__action" pending={requesting}>{requesting ? t("inbox.peerSending") : t("inbox.peerSendRequest")}</BusyButton>
          </form>
        ) : <p className="peer-contact__quiet">{t("inbox.peerLocked")}</p>}
        {notice && <p role={notice.kind} className={`peer-contact__notice peer-contact__notice--${notice.kind}`}>{notice.text}</p>}
        {answerNotice && <p role={answerNotice.kind} className={`peer-contact__notice peer-contact__notice--${answerNotice.kind}`}>{answerNotice.text}</p>}

        <h3>{t("inbox.peerIncoming")}</h3>
        {(workspace.incoming || []).map((request) => (
          <div className="peer-contact__request-row" role="group" aria-label={t("inbox.peerRequestFrom", { name: request.requesterName })} key={request.id}>
            <span className="inbox-chip inbox-chip--person" aria-hidden="true">{request.requesterInitials}</span>
            <span><strong>{request.requesterName}</strong><small>{messageTime(request.createdAt, lang, messageZone)}</small></span>
            <div>
              <BusyButton type="button" className="peer-contact__action" pending={answering !== null} onClick={() => respond(request, true)}>{t("inbox.peerAccept")}</BusyButton>
              <BusyButton type="button" className="peer-contact__action peer-contact__action--secondary" pending={answering !== null} onClick={() => respond(request, false)}>{t("inbox.peerDecline")}</BusyButton>
            </div>
          </div>
        ))}
        {(workspace.incoming || []).length === 0 && <p className="peer-contact__quiet">{t("inbox.peerIncomingEmpty")}</p>}

        <h3>{t("inbox.peerConversations")}</h3>
        {(workspace.conversations || []).map((conversation) => (
          <button type="button" className="peer-contact__conversation" key={conversation.id} onClick={() => onOpen(conversation.id)}>
            <span className="inbox-chip inbox-chip--person" aria-hidden="true"><ConversationPhoto inline conversation={conversation}>{conversation.peerInitials}</ConversationPhoto></span>
            <span><strong>{conversation.peerName}</strong><small>{conversation.messages?.at(-1)?.body || t(conversation.unconfirmed ? "inbox.peerNotLoaded" : "inbox.peerConversationEmpty")}</small></span>
          </button>
        ))}
        {(workspace.conversations || []).length === 0 && <p className="peer-contact__quiet">{t("inbox.peerConversationsEmpty")}</p>}

        {(workspace.outgoing || []).length > 0 && <>
          <h3>{t("inbox.peerOutgoing")}</h3>
          {(workspace.outgoing || []).map((request) => <p className="peer-contact__outgoing" key={request.id}>{t(`inbox.peerStatus.${request.status}`)} · {messageTime(request.createdAt, lang, messageZone)}</p>)}
        </>}
      </div>
    </section>
  );
}

// What the chat says after Unblock, until the lists were read (blockRule.js):
// which list could not be read again, and what this page still hides because of it.
const UNREAD_LISTS = { nothing: "inbox.peerUnread.nothing", chat: "inbox.peerUnread.chat", channels: "inbox.peerUnread.channels" };
const STILL_HIDDEN = { nothing: "inbox.peerHidden.nothing", chat: "inbox.peerHidden.chat", channels: "inbox.peerHidden.channels" };
function unblockLine(t, unread, name, { chat, channels }) {
  if (unread === "loading") return t("inbox.peerUnblockedLoading");
  const hidden = [unread !== "channels" && chat && "chat", unread !== "chat" && channels && "channels"].filter(Boolean);
  const still = hidden.length && STILL_HIDDEN[hidden.length > 1 ? "nothing" : hidden[0]];
  return `${t(UNREAD_LISTS[unread], { name })}${still ? ` ${t(still)}` : ""}`;
}
const NO_BLOCKS = () => () => {};

// The server says whether either person may still write. "closed"
// (a person left, or the other person blocked) never says which; the person
// who blocked sees their own block and can lift it. An older server sends no
// state, which means open.
function PeerConversationThread({ conversationItemsApi = null, onOpenNamedItem = null, staffAccess = false, messageZone, conversation, api, onMessage, onState = () => {}, onUnconfirmedBlock = async () => null, practiceBlock = false, channelBlocks = null, memberId = "", lead = null, focusRequest = null }) {
  const { t, lang } = useLang();
  const visibilityId = useId();
  const closedReasonKey = closedConversationReasonKey(conversation);
  const focusMessageId = focusRequest?.conversationId === conversation.id ? focusRequest.messageId : null;
  const [draft, setDraft, draftKey] = useMessageDraft(memberId, "peer", conversation.id);
  const [attachedItem, setAttachedItem] = useConversationAttachment(draftKey, conversationItemsApi);
  const sendPending = messageDraftSendPending(draftKey);
  // Kept with the draft, so a retry from a reopened reader reuses the
  // operation ID of an unconfirmed send. One key per text: an edit that leaves
  // text keeps them, so a lost answer's text edited and changed back replays
  // the first message; emptying the field discards the draft and retires them;
  // a confirmed send settles only its own text's key.
  const operations = messageDraftOperations(draftKey, () => createOperationKeys(undefined, { maxAgeMs: Infinity }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const shownError = error || messageDraftSendFailure(draftKey);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [blockError, setBlockError] = useState(null);
  const [blockPracticed, setBlockPracticed] = useState(false);
  const submitting = useRef(false);
  // Tooling ledger 1123: a confirmed send empties the draft, so Send turns
  // natively disabled (no text) once its pending ends and focus would fall to
  // the page. A send pressed from Send returns focus to the composer instead.
  const composerRef = useRef(null);
  const sendRef = useRef(null);
  const returnFocusToComposer = useRef(false);
  useEffect(() => {
    if (busy || !returnFocusToComposer.current) return;
    returnFocusToComposer.current = false;
    const active = document.activeElement;
    if (!active || active === document.body || active === sendRef.current) composerRef.current?.focus();
  }, [busy]);
  const [practiceReplies, setPracticeReplies] = useState([]);
  const messages = [...(conversation.messages || []), ...practiceReplies];
  const itemRead = useConversationItems(conversationItemsApi, "peer", messages.map((row) => row.id));
  const threadListRef = useRef(null);
  const expectOwnMessage = useNewestInView(threadListRef, messages, { focusMessageId });
  useLandOnMessage(focusMessageId, visibilityId, messages, focusRequest);
  const state = conversation.state || "open";
  const ownBlock = state === "blocked_by_viewer";
  // Once the chat shows that it is blocked, or is no longer, the question before a
  // Block and the line about a lost answer are settled. Neither comes back by itself.
  const [seenBlock, setSeenBlock] = useState(ownBlock);
  if (seenBlock !== ownBlock) {
    setSeenBlock(ownBlock);
    setConfirmBlock(false);
    setBlockError(null);
  }

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || !api?.send || state !== "open") return;
    const body = draft.trim();
    if (!body) return;
    // The draft revision this send carries. A reader reopened while
    // it is in flight shows it pending and cannot send the same draft again.
    const sentRevision = beginMessageDraftSend(draftKey);
    if (!sentRevision) return;
    const sentSession = messageDraftSession();
    submitting.current = true;
    const pressedFromSend = document.activeElement === sendRef.current;
    setBusy(true);
    setError(false);
    expectOwnMessage();
    try {
      const intent = attachedItem ? JSON.stringify(["named-item", body, attachedItem.kind, attachedItem.id]) : body;
      const result = attachedItem ? await conversationItemsApi.send({ kind: "peer", conversationId: conversation.id, body, item: attachedItem, operationId: operations.keyFor(intent) })
        : await api.send(conversation.id, body, operations.keyFor(intent));
      if (!result?.message?.id) throw new Error("Message not confirmed.");
      operations.settle(intent);
      confirmMessageDraftSend(draftKey, body);
      setAttachedItem(null);
      itemRead.reload();
      if (result.message.practice) setPracticeReplies((current) => [...current, result.message]);
      else onMessage(conversation.id, result.message);
      // Clear only the draft this send carried; mounted readers hear it.
      clearMessageDraftRevision(draftKey, sentRevision);
      returnFocusToComposer.current = pressedFromSend;
    } catch (failure) {
      expectOwnMessage(false);
      // Closed while the page was open: show it closed, not a send failure.
      if (failure?.details === "peer_conversation_closed") onState(conversation.id, "closed", { keepOwnBlock: true });
      else {
        const failureKey = attachedItem || peerSendUnconfirmed(failure) ? "inbox.peerMessageUnconfirmed" : "inbox.peerMessageError";
        if (!isConfirmedRefusal(failure)) markMessageDraftSendUnconfirmed(draftKey, body, sentSession);
        setError(failureKey);
        recordMessageDraftSendFailure(draftKey, sentRevision, failureKey);
      }
    } finally {
      endMessageDraftSend(draftKey, sentRevision);
      submitting.current = false;
      setBusy(false);
    }
  }

  async function setBlock(blocked) {
    if (blocking || !api?.setBlock) return;
    setBlockError(null);
    if (practiceBlock) {
      setConfirmBlock(false);
      setBlockPracticed(true);
      return;
    }
    const before = api.heldSince?.(conversation.id);
    setBlocking(true);
    try {
      const result = await api.setBlock(conversation.id, blocked);
      if (!result?.state) throw new Error("unavailable");
      // The write is done. The list status guards the button from here: a
      // newer Block can arrive while the channel read is still outstanding.
      if (result.waiting) return result.waiting;
      onState(conversation.id, result.state);
      setConfirmBlock(false);
    } catch (error) {
      if (!isUnansweredWrite(error)) { setBlockError("inbox.peerBlockError"); return; }
      // Read as asked for: it was stored after all. Anything else stays
      // unconfirmed, because the write can still land after this read.
      const found = await onUnconfirmedBlock(conversation.id);
      const held = blocked && api.heldState?.(conversation.id) === "blocked_by_viewer";
      if (held || (found && (found === "blocked_by_viewer") === blocked)) {
        setConfirmBlock(false);
        // Unblock was stored: only the lists can show the chat again.
        if (!blocked) return api.unblocked?.(conversation.id, before);
      }
      else setBlockError("inbox.peerBlockUnconfirmed");
    } finally {
      setBlocking(false);
    }
  }

  const recovery = useSyncExternalStore(api?.onBlocks ?? NO_BLOCKS, () => api?.unblockState?.(conversation.id) ?? "");
  const retryChannels = recovery === "blockedChannels" || recovery === "retryChannels";
  const unblocking = retryChannels ? "" : recovery;
  // Taken from what is on screen, never from the read that failed.
  const hiddenNow = { chat: ownBlock || Boolean(conversation.unconfirmed), channels: Boolean(channelBlocks?.people?.includes(api?.unblockedPerson?.(conversation.id))) };
  const tryAgain = Boolean(unblocking) && (unblocking !== "loading" || api.askedAgain(conversation.id));
  function askAgain() {
    setBlockError(null);
    void api.askAgain(conversation.id);
  }
  const alertRef = useAlertInView(shownError || blockError);
  return <div className="message-thread peer-thread">
    {lead && <div className="message-thread__lead">{lead}</div>}
    <div className="message-thread__scroll">
      <div ref={threadListRef} className="inbox-thread" aria-live="polite">
        {messages.map((message) => <article key={message.id} id={`${visibilityId}-message-${message.id}`} tabIndex={message.id === focusMessageId ? -1 : undefined} className={`inbox-msg inbox-msg--${message.sentByMe ? "out" : "in"}`}><MessageAuthor>{message.sentByMe ? t("inbox.archive.you") : conversation.peerName}</MessageAuthor><p className="inbox-msg__copy">{message.body}</p>{message.practice && <small>{t("inbox.demoMessageLabel")}</small>}<time>{messageTime(message.createdAt, lang, messageZone)}</time>
          {(itemRead.cards.get(message.id) || []).filter((item) => item.kind !== "task" || staffAccess).map((item) => <ConversationItemCard key={`${item.kind}:${item.id}`} item={item} onOpen={onOpenNamedItem} />)}
        </article>)}
        {messages.length === 0 && state === "open" && <p className="peer-contact__quiet">{t("inbox.peerConversationEmpty")}</p>}
      </div>
      <ConversationItemReadFailure read={itemRead} />
      {/* The line after Unblock stands in a region that is always here, so a screen reader hears each change of it once. */}
      <div className={ownBlock || unblocking ? "peer-thread__safety" : undefined}>
        <div aria-live="polite">{unblocking && <p className="peer-contact__notice">{unblockLine(t, unblocking, conversation.peerName, hiddenNow)}</p>}</div>
        {ownBlock && !unblocking && <p role="status" className="peer-contact__notice">{t("inbox.peerBlockedByYou", { name: conversation.peerName })}</p>}
        {api?.setBlock && (ownBlock || tryAgain) && <BusyButton type="button" className="peer-contact__action peer-contact__action--secondary" pending={blocking || unblocking === "loading"} onClick={() => (tryAgain ? askAgain() : setBlock(false))}>{t(unblocking === "loading" ? "inbox.peerChecking" : tryAgain ? "app.tryAgain" : "inbox.peerUnblock")}</BusyButton>}
        {retryChannels && <>
          <p className="peer-contact__notice">{t("channelBlocks.unknown")}</p>
          <BusyButton type="button" className="peer-contact__action peer-contact__action--secondary" pending={blocking || recovery === "retryChannels"} onClick={askAgain}>{t("app.tryAgain")}</BusyButton>
        </>}
      </div>
      {!ownBlock && !conversation.unconfirmed && api?.setBlock && (confirmBlock
        ? <div className="peer-thread__safety" role="group" aria-label={t("inbox.peerBlock", { name: conversation.peerName })}>
          <p className="peer-contact__notice">{t("inbox.peerBlockConfirm", { name: conversation.peerName })}</p>
          {channelBlocks && <p className="peer-contact__notice">{t("inbox.peerBlockConfirmChannels")}</p>}
          <BusyButton type="button" className="peer-contact__action" pending={blocking} onClick={() => setBlock(true)}>{t("inbox.peerBlockYes")}</BusyButton>
          <BusyButton type="button" className="peer-contact__action peer-contact__action--secondary" pending={blocking} onClick={() => setConfirmBlock(false)}>{t("inbox.peerBlockCancel")}</BusyButton>
        </div>
        : <div className="peer-thread__safety">
          <button type="button" className="peer-contact__action peer-contact__action--secondary" onClick={() => { setBlockPracticed(false); setConfirmBlock(true); }}>{t("inbox.peerBlock", { name: conversation.peerName })}</button>
        </div>)}
      {practiceBlock && <div aria-live="polite">
        {blockPracticed && <p className="peer-contact__notice">{t("rpcError.sharedDemoPracticeOnly")}</p>}
      </div>}
    </div>
    <div className="message-thread__foot">
      <p id={visibilityId} className="inbox-visibility">{conversationVisibility(t, { kind: "personal", name: conversation.peerName })}</p>
      {state === "open" && <form className="inbox-composer" onSubmit={submit}>
        <div className="inbox-composer__fields">
          <MessageBox ref={composerRef} value={draft} onChange={(event) => {
            if (!event.target.value.trim()) operations.clear();
            setDraft(event.target.value);
          }} aria-label={t("inbox.peerComposer")} aria-describedby={`${visibilityId} ${visibilityId}-limit`} placeholder={t("inbox.peerComposerPlaceholder")} maxLength={MESSAGE_BODY_MAX} autoComplete="off" pending={busy || sendPending} />
          <MessageLengthHint id={`${visibilityId}-limit`} value={draft} max={MESSAGE_BODY_MAX} />
          <ConversationItemAttach api={conversationItemsApi} item={attachedItem} onChange={setAttachedItem} staffAccess={staffAccess} pending={busy || sendPending} />
        </div>
        <BusyButton ref={sendRef} type="submit" className="inbox-send" pending={busy || sendPending} disabled={!draft.trim()} disabledReason={t("inbox.messageRequired")}>{busy || sendPending ? t("inbox.sending") : t("inbox.send")}</BusyButton>
      </form>}
      {state === "closed" && !conversation.unconfirmed && <p role="status" className="peer-contact__notice">{t("inbox.peerClosed")}{closedReasonKey ? ` ${t(closedReasonKey)}` : ""}</p>}
      <div ref={alertRef}>
        {shownError && <p role="alert" className="peer-contact__notice peer-contact__notice--alert">{t(shownError)}</p>}
        {blockError && <p role="alert" className="peer-contact__notice peer-contact__notice--alert">{t(blockError)}</p>}
      </div>
    </div>
  </div>;
}

// The newest message from the other side that arrived while this conversation
// was open, for the line that tells a screen reader. Never the ones it opened
// with, the reader's own, or earlier ones loaded above.
function useArrivedMessage(rows) {
  const newest = rows.findLast((row) => row.sender_kind !== "member" && !row.pending) ?? null;
  const [seen, setSeen] = useState({ newest, arrived: null });
  if (newest?.id !== seen.newest?.id) {
    const later = newest && (!seen.newest || newest.created_at > seen.newest.created_at);
    setSeen({ newest, arrived: later ? newest : null });
  }
  return seen.arrived;
}

// A send's failure is always brought into view, also where a small screen or
// open tools leave the foot of the conversation taller than its panel.
function useAlertInView(shown) {
  const ref = useRef(null);
  useEffect(() => { if (shown) ref.current?.scrollIntoView?.({ block: "nearest" }); }, [shown]);
  return ref;
}

// /api/guide refuses a briefing in classes it already names with a code, and
// src/features/engagement/api.js carries that code (plus the HTTP status for
// the three branches that predate the codes) on the thrown error. The English
// sentence the endpoint sends is server copy, so the notice is looked up here
// instead: a Spanish steward reads a Spanish refusal, and the class stays
// visible rather than collapsing into one generic failure.
const BRIEFING_FAILURE_KEY_BY_CODE = {
  session_expired: "inbox.compassBriefFailure.signedOut",
  unauthorized: "inbox.compassBriefFailure.staffRole",
  shared_rate_limit: "inbox.compassBriefFailure.sharedLimit",
  role_rate_limit: "inbox.compassBriefFailure.roleLimit",
  compass_paused: "inbox.compassBriefFailure.paused",
  compass_privacy_unavailable: "inbox.compassBriefFailure.privacy",
  invalid_ai_result: "inbox.compassBriefFailure.invalidResult",
  persistence_unavailable: "inbox.compassBriefFailure.notSaved",
  governance_unavailable: "inbox.compassBriefFailure.unavailable",
  gateway_unavailable: "inbox.compassBriefFailure.unavailable",
  gateway_timeout: "inbox.compassBriefFailure.unavailable",
  retrieval_unavailable: "inbox.compassBriefFailure.unavailable",
};
const BRIEFING_FAILURE_KEY_BY_STATUS = {
  400: "inbox.compassBriefFailure.invalidThread",
  401: "inbox.compassBriefFailure.signedOut",
  403: "inbox.compassBriefFailure.staffRole",
  404: "inbox.compassBriefFailure.threadUnavailable",
};

export function briefingFailureKey(error) {
  return BRIEFING_FAILURE_KEY_BY_CODE[error?.code]
    || BRIEFING_FAILURE_KEY_BY_STATUS[error?.status]
    || "inbox.compassBriefFailed";
}

// The thread + composer, shared by the phone dialog and the desktop detail
// pane — one send path, one pending-bubble contract, whichever surface hosts
// it.
function MessageBriefingAction({ session, client = null, actionSourceId = null, sourceKind, targetId, onNotice }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [deciding, setDeciding] = useState(false);
  const decidingRef = useRef(false);
  const [briefing, setBriefing] = useState(null);
  const [action, setAction] = useState(null);
  const [failure, setFailure] = useState("");
  const [preparing, setPreparing] = useState(false);
  // Tooling ledger 739: a failure is said once. While this section is on
  // screen its own alert says it; after it has gone (a new message remounts
  // it, the thread closed) the page notice says it instead.
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const sayFailure = (key) => { if (mounted.current) setFailure(key); else onNotice(t(key)); };
  if (!session?.access_token || !targetId) return null;
  const stateLine = action?.state === "confirmed" ? t("inbox.compassStateConfirmed") : action?.state === "rejected" ? t("inbox.compassStateRejected") : t("inbox.compassStateUnknown");
  async function decide(verdict) {
    if (decidingRef.current) return;
    decidingRef.current = true;
    setDeciding(true);
    setFailure("");
    try {
      const decided = await engagementApi.decideAction(client, action.id, verdict);
      setAction(decided);
      if (verdict === "confirm") onNotice(decided.state === "confirmed" ? t("inbox.compassTaskCreated") : t("inbox.compassTaskNotCreated"));
      else onNotice(t("inbox.compassTaskDismissed"));
    } catch {
      sayFailure("inbox.compassDecisionFailed");
    } finally {
      decidingRef.current = false;
      setDeciding(false);
    }
  }
  return <section className="inbox-briefing" aria-label={t("inbox.compassBriefing")}>
    <BusyButton type="button" className="outline-pill" pending={busy} onClick={() => runBusyWrite(busyWriteRef, "briefing", async (unlock) => {
      setBusy(true);
      setFailure("");
      try {
        const result = await requestMessageBriefing(session, sourceKind, targetId);
        setBriefing(result.briefing);
        onNotice(t(result.briefing?.id === null ? "rpcError.sharedDemoPracticeOnly" : "inbox.compassBriefSaved"));
      } catch (error) { sayFailure(briefingFailureKey(error)); }
      finally { setBusy(false); unlock(); }
    })}><Bot size={15} aria-hidden="true" /> {busy ? t("inbox.compassBriefBusy") : t("inbox.compassBriefIdle")}</BusyButton>
    {briefing && <article className="inbox-briefing__result"><strong>{t("inbox.compassBriefing")}</strong><p>{briefing.summary}</p>{briefing.actionItems?.length > 0 && <ul>{briefing.actionItems.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>}{client && actionSourceId && !action && briefing.actionItems?.[0] && <BusyButton type="button" className="outline-pill" pending={preparing} onClick={() => runBusyWrite(busyWriteRef, "prepare", async (unlock) => {
      // Tooling ledger 739: one Prepare task request at a time, so a late
      // failure of a first press cannot follow a second press that succeeded.
      setPreparing(true);
      setFailure("");
      try { setAction(await engagementApi.proposeAction(client, "message", actionSourceId, briefing.actionItems[0])); onNotice(t("inbox.compassTaskPrepared")); }
      catch { sayFailure("inbox.compassTaskPrepareFailed"); }
      finally { if (mounted.current) setPreparing(false); unlock(); }
    })}>{t("inbox.compassPrepareTask")}</BusyButton>}{action?.state === "proposed" && <div className="inbox-briefing__decision"><p><strong>{t("inbox.compassDecisionPrompt")}</strong> {action.title}</p><BusyButton type="button" className="outline-pill" pending={deciding} onClick={() => decide("confirm")}>{t("inbox.compassCreateTask")}</BusyButton><BusyButton type="button" className="outline-pill" pending={deciding} onClick={() => decide("reject")}>{t("inbox.compassDismiss")}</BusyButton></div>}{action && action.state !== "proposed" && <p role="status">{stateLine}</p>}</article>}
    {failure && <p role="alert" className="composer-not-sent">{t(failure)}</p>}
  </section>;
}

function pendingScheduledRows(rows) {
  return (rows || []).filter((row) => row.status === "pending" && !row.redacted_at && row.body?.trim());
}

// A cancelled send whose text
// survives can go back into the message box. It is never sent or scheduled again.
// Only rows the author's own read returned with text are offered.
function cancelledScheduledRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => row.status === "cancelled" && !row.redacted_at && row.body?.trim());
}

function ConversationThread({ lead = null, unionWords = null, conversationItemsApi = null, onOpenNamedItem = null, messageZone, mentionCandidates = null, conversation, onMessageChange = () => {}, memberId, documents, messagingApi, engagementSession, engagementClient = null, staffAccess = false, onNotice, onSend, onCreateTaskFromSource = null, onResolveSourceTask = null, renderConnectedActions = null, onOpenTask = null, focusMessageId = null, focusRequest = null }) {
  const { t, lang } = useLang();
  const threadDomId = useId();
  const [busy, setBusy] = useState(false);
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  // Tooling ledger 739: a failure this thread shows in its own alert is not
  // also sent to the page notice; once the thread has closed, the page notice
  // is the only place left to say it.
  const threadMounted = useRef(true);
  useEffect(() => { threadMounted.current = true; return () => { threadMounted.current = false; }; }, []);
  const [draft, setDraft, draftKey] = useMessageDraft(memberId, "steward", conversation.id);
  const [attachedItem, setAttachedItem] = useConversationAttachment(draftKey, conversationItemsApi);
  const [namedFailure, setNamedFailure] = useState("");
  const sends = messageDraftOperations(draftKey, createDraftSends);
  const [messageState, setMessageState] = useState(() => conversation.messages || []);
  const [scheduled, setScheduled] = useState(() => pendingScheduledRows(conversation.scheduled));
  const [cancelledScheduled, setCancelledScheduled] = useState([]);
  const [cancelledFailed, setCancelledFailed] = useState(false);
  const cancelledRequest = useRef(0);
  const [scheduleFor, setScheduleFor] = useState("");
  const [resourceId, setResourceId] = useState("");
  const inputRef = useRef(null);
  const formRef = useRef(null);
  // A send that failed says so beside the composer until the next attempt; a
  // toast alone vanished and left the member unsure the message went through.
  const [notSent, setNotSent] = useState(false);
  // The cause of a failed send is said here in every layout.
  const [sendFailure, setSendFailure] = useState("");
  // A press refused again is a new alert, so a screen reader says it again.
  const [refusedPresses, setRefusedPresses] = useState(0);
  const missingMessage = sendFailure === "inbox.messageRequired";
  // A message with an item, sent before this conversation was opened
  // again, is still on its way. The line goes when its answer comes.
  const earlierOnItsWay = messageDraftSendOnItsWay(draftKey);
  useEffect(() => { if (!earlierOnItsWay) setSendFailure((current) => (current === "inbox.earlierOnItsWay" ? "" : current)); }, [earlierOnItsWay]);
  // "your chapter" would name the wrong one in another union's conversation.
  // Only what was sent when no answer came can go again as the same
  // message; anything else in the box, or an item attached since, is a new one.
  const resend = sendFailure === "offline.unconfirmed" && !attachedItem && sends.canRepeat(messageSendIntent(draft.trim(), resourceId, scheduleFor ? zonedDateTimeInputToIso(scheduleFor, messageZone) : null));
  const failureText = sendFailure === "rpcError.no_steward_assigned" && unionWords ? unionWords.refused
    : t(resend ? "offline.unconfirmedMessage" : sendFailure);
  const clearMissingMessage = () => { if (missingMessage) setSendFailure(""); };
  // The reader who checked and emptied or replaced the text is done with it.
  const clearUnconfirmed = () => { if (sendFailure === "offline.unconfirmed" || sendFailure.startsWith("inbox.scheduleAlready")) setSendFailure(""); };
  const [cancelFailure, setCancelFailure] = useState(null);
  // REQ-UG-ALT-PORT-MESSAGES-20261030: the alternate shell's @mention
  // picker (pages/ws-messages.js), a keyboard listbox over the thread's people
  // built on the case-note mention rules (src/lib/caseMentions.js). The name
  // goes into the message text; a private message carries no mention record or
  // reminder today (#6527).
  const [mention, setMention] = useState({ open: false, sel: 0, hits: [] });
  const scanMention = (value, caret) => {
    if (!mentionCandidates?.length) return;
    const active = activeMentionQuery(value, caret);
    const hits = active ? filterMentionCandidates(mentionCandidates, active.query).slice(0, 6) : [];
    setMention((current) => ({ open: hits.length > 0, hits, sel: Math.min(current.sel, Math.max(0, hits.length - 1)) }));
  };
  const pickMention = (index) => {
    const person = mention.hits[index];
    const input = inputRef.current;
    if (!person || !input) return;
    const next = completeMention(draft, input.selectionStart ?? draft.length, person.fullName);
    setDraft(next.body);
    setMention({ open: false, sel: 0, hits: [] });
    window.requestAnimationFrame(() => { input.focus(); input.setSelectionRange?.(next.caret, next.caret); });
  };
  const mentionKeyDown = (event) => {
    if (!mention.open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setMention((current) => ({ ...current, sel: (current.sel + step + current.hits.length) % current.hits.length }));
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      pickMention(mention.sel);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setMention({ open: false, sel: 0, hits: [] });
    }
  };
  const scheduledRevision = useRef(0);
  const [scheduledFailed, setScheduledFailed] = useState(false);
  // Anchor for the Compass briefing's proposed task only. The briefing is a
  // thread-level aid with its own explicit approval step; a task shortcut on a
  // message is per exact message (SourceTaskAction on each row below) and never
  // guesses a "latest" one.
  const briefingAnchorMessage = [...conversation.messages].reverse().find((message) => message.sender_kind === "member" && !message.pending);
  const shareableDocuments = (documents || []).filter((document) => document.status === "published");
  useEffect(() => setMessageState(conversation.messages || []), [conversation.messages]);
  useLandOnMessage(focusMessageId, threadDomId, messageState, focusRequest);
  // #9526: when the member load's window cut older messages off, the
  // conversation carries an earlier cursor and its earlier messages open above
  // the loaded ones, as a channel thread's do (ProductHubView.jsx).
  const loadEarlierMessages = messagingApi?.loadEarlierPrivateMessages;
  const loadEarlierRef = useRef(loadEarlierMessages);
  loadEarlierRef.current = loadEarlierMessages;
  const newestPage = useMemo(() => (conversation.earlierCursor && loadEarlierMessages
    ? { messages: messageState.map(withCreatedAt), earlierCursor: conversation.earlierCursor }
    : null), [conversation.earlierCursor, loadEarlierMessages, messageState]);
  const history = useEarlierHistory({
    scopeKey: JSON.stringify([conversation.id, memberId]),
    thread: newestPage,
    load: async (before) => {
      const page = await loadEarlierRef.current({ conversationId: conversation.id, before });
      return { messages: page.messages.map(withCreatedAt), earlierCursor: page.earlierCursor };
    },
    revalidateMs: EARLIER_HISTORY_RECONCILE_MS,
  });
  const shownMessages = newestPage && history.started ? history.messages : messageState;
  const itemRead = useConversationItems(conversationItemsApi, "private", shownMessages.filter((row) => !isRedactedMessage(row)).map((row) => row.id));
  const threadListRef = useRef(null);
  // The reader's recent window and Archived list. Archive by hand is
  // offered only when the server says this person may (members).
  const archive = useMessageArchive({ api: messagingApi, messages: shownMessages, scopeKey: `${memberId}:${conversation.id}`, focusMessageId });
  const expectOwnMessage = useNewestInView(threadListRef, archive.visible, { focusMessageId });
  const showEarlier = usePrependAnchor(threadListRef, shownMessages, history);
  const archiveToggleRef = useRef(null);
  const focusAfterDraw = useFocusAfterDraw();
  const archiveMessage = archive.canArchive ? async (messageId) => {
    const result = await archive.archive(messageId);
    // The row leaves the conversation; focus moves to the Archived list's control.
    focusAfterDraw(() => archiveToggleRef.current?.focus());
    return result;
  } : null;
  useEffect(() => {
    scheduledRevision.current += 1;
    // The loader snapshot replaces local acknowledgements, including absent,
    // empty-body and no-longer-pending drafts. Never merge old body copies back.
    setScheduled(pendingScheduledRows(conversation.scheduled));
    setScheduledFailed(false);
  }, [conversation.scheduled]);
  // The pending sends as the server holds them. A failed read says so
  // and keeps the rows that were read before. Only the newest read counts.
  const scheduledReads = useRef({ count: 0, open: false });
  async function readScheduled() {
    const revision = scheduledRevision.current;
    const read = ++scheduledReads.current.count;
    scheduledReads.current.open = true;
    const result = await readResult(() => messagingApi.listScheduled(conversation.id));
    if (read !== scheduledReads.current.count) return;
    scheduledReads.current.open = false;
    if (revision !== scheduledRevision.current || !readerMountedRef.current) return;
    setScheduledFailed(result.state === READ_STATES.failed);
    if (result.state !== READ_STATES.failed) setScheduled(pendingScheduledRows(result.value));
  }
  // A message cancelled or scheduled while the list is being read is not in
  // that answer: the list is asked again.
  const afterScheduledChange = () => { if (scheduledReads.current.open) void readScheduled(); };
  // The author's cancelled sends are read for this conversation alone, newest
  // first, from the server: on open, after a cancel, after a removal and on
  // retry, never on an unrelated parent render (the API wrappers are rebuilt
  // each render, so the read method is taken from a ref). A failed read says
  // so (it is never shown as "none"); the rows already shown keep their count
  // and times beside that notice but not their text or Put back, since a
  // retention sweep may have cleared it. Only the newest read publishes rows.
  const cancelledReadRef = useRef(null);
  cancelledReadRef.current = messagingApi?.listCancelledScheduled || null;
  const readerMountedRef = useRef(false);
  const readerConversationRef = useRef(conversation.id);
  readerConversationRef.current = conversation.id;
  useEffect(() => {
    readerMountedRef.current = true;
    return () => { readerMountedRef.current = false; };
  }, []);
  const hasCancelledRead = Boolean(messagingApi?.listCancelledScheduled);
  const loadCancelledScheduled = useCallback(async () => {
    const read = cancelledReadRef.current;
    if (!read) return;
    const request = cancelledRequest.current + 1;
    cancelledRequest.current = request;
    const result = await readResult(() => read(conversation.id));
    if (request !== cancelledRequest.current) return null;
    if (result.state === READ_STATES.failed) { setCancelledFailed(true); return null; }
    const rows = cancelledScheduledRows(result.value);
    setCancelledFailed(false);
    setCancelledScheduled(rows);
    return rows;
  }, [conversation.id]);
  useEffect(() => { if (hasCancelledRead) void loadCancelledScheduled(); }, [loadCancelledScheduled, hasCancelledRead]);
  // Put back re-reads first and copies only text the server still returns for
  // that row (a retention sweep may have removed it since the list was shown),
  // and waits for no write: a send's own reset could erase what was put back.
  // The read can answer after this reader closed, the conversation changed
  // or the session ended (sign-out, another account). Then nothing is
  // applied, and nothing is said: the draft store outlives this reader, so a
  // late answer would otherwise land over a newer draft without the replace
  // prompt, or refill a draft that sign-out cleared.
  async function putCancelledBack(item) {
    if (busy || busyWriteRef.current.size || cancelledFailed) return;
    const session = messageDraftSession();
    const conversationId = conversation.id;
    const stillHere = () => readerMountedRef.current && readerConversationRef.current === conversationId
      && messageDraftSession() === session && Boolean(inputRef.current);
    const rows = await loadCancelledScheduled();
    if (!rows || !stillHere()) return;
    const fresh = rows.find((row) => row.id === item.id);
    if (!fresh) { onNotice(t("inbox.cancelledScheduledGone")); return; }
    if (busyWriteRef.current.size) return;
    // The text in the box now, not the draft as it was at the click.
    const typed = inputRef.current.value;
    if (typed.trim() && typed !== fresh.body && !window.confirm(t("inbox.cancelledScheduledReplace"))) return;
    if (!stillHere()) return;
    setDraft(fresh.body);
    setScheduleFor("");
    clearMissingMessage();
    onNotice(t("inbox.cancelledScheduledRestored"));
    inputRef.current?.focus();
  }
  function submit(event) {
    event.preventDefault();
    return prepareBusyWrite(busyWriteRef, "reply", () => {
      if (busy) return undefined;
      if (messageDraftSendOnItsWay(draftKey)) {
        setNotSent(false);
        setSendFailure("inbox.earlierOnItsWay");
        setRefusedPresses((count) => count + 1);
        return undefined;
      }
      const body = draft.trim();
      if (!body && !resourceId) {
        setNotSent(false);
        setSendFailure("inbox.messageRequired");
        setRefusedPresses((count) => count + 1);
        inputRef.current?.focus();
        return undefined;
      }
      // The time typed is read in the zone the scheduled list
      // shows; one that zone does not have is refused before anything is saved.
      if (scheduleFor && !zonedDateTimeInputToIso(scheduleFor, messageZone)) {
        setNotSent(false);
        setSendFailure("inbox.scheduleTimeInvalid");
        return undefined;
      }
      return (unlock) => submitNow(body, unlock);
    }, event);
  }

  async function submitNow(body, unlock) {
    const sentSession = messageDraftSession();
    if (attachedItem && conversationItemsApi) {
      const sentRevision = beginMessageDraftSend(draftKey);
      if (!sentRevision) { unlock(); return; }
      const intent = JSON.stringify(["named-item", body, attachedItem.kind, attachedItem.id]);
      setBusy(true); setNamedFailure(""); setNotSent(false); setSendFailure("");
      expectOwnMessage();
      try {
        const result = await conversationItemsApi.send({ kind: "private", conversationId: conversation.id, body, item: attachedItem, operationId: sends.begin(intent) });
        if (!result?.message?.id) throw new Error("unconfirmed");
        // The sent words go, also when they were changed and typed back meanwhile.
        const held = readMessageDraft(draftKey).trim();
        const unchanged = held === body && messageDraftSession() === sentSession;
        if (held && !unchanged) sends.confirmOnly(intent);
        else sends.confirm(intent);
        confirmMessageDraftSend(draftKey, body);
        setMessageState((rows) => [...rows.filter((row) => row.id !== result.message.id), result.message]);
        clearMessageDraftRevision(draftKey, unchanged ? messageDraftRevision(draftKey) : sentRevision);
        setAttachedItem(null);
        itemRead.reload();
      } catch (failure) {
        sends.refuse(intent);
        expectOwnMessage(false);
        if (!isConfirmedRefusal(failure)) markMessageDraftSendUnconfirmed(draftKey, body, sentSession);
        setNamedFailure(failure?.code === "42501" ? conversationItemCopy(lang).itemGone : conversationItemCopy(lang).sendFailed);
      } finally { endMessageDraftSend(draftKey, sentRevision); setBusy(false); unlock(); }
      return;
    }
    setBusy(true);
    setNotSent(false);
    setSendFailure("");
    const revision = scheduledRevision.current;
    const scheduling = Boolean(scheduleFor);
    const scheduledAt = scheduleFor ? zonedDateTimeInputToIso(scheduleFor, messageZone) : null;
    // One key for this text, document and time until the server answers.
    const intent = messageSendIntent(body, resourceId, scheduledAt);
    const repeated = sends.canRepeat(intent);
    const operationKey = sends.begin(intent);
    const typedDraft = draft;
    // Clear as soon as the pending bubble carries the text. A refusal can
    // restore the failed text only if the draft has not changed since this
    // clear (compare and set, so a reply typed after the reader
    // closed and reopened is never overwritten).
    setDraft("");
    const clearedRevision = writeMessageDraft(draftKey, "");
    try {
      if (scheduleFor) {
        const result = await messagingApi.schedule(conversation.id, body, scheduledAt, operationKey);
        const ended = endedScheduleKey(result);
        if (ended) {
          // The first one is over, so nothing is scheduled. The words stay, and
          // sent again they are a new message.
          sends.end(intent);
          confirmMessageDraftSend(draftKey, body);
          restoreMessageDraftRevision(draftKey, clearedRevision, typedDraft);
          setSendFailure(ended);
          void messagingApi.reloadConversations?.();
          void loadCancelledScheduled();
          return;
        }
        // A repeated send answers with the first one, which may have been changed
        // since in another window: its words and time come from the server, never
        // from this draft.
        if (!result?.practice && repeated && messagingApi.listScheduled) void readScheduled();
        else if (!result?.practice && revision === scheduledRevision.current) {
          setScheduled((current) => [...current.filter((row) => row.id !== result?.id), { id: result?.id || `local-schedule-${Date.now()}`, conversation_id: conversation.id, body, scheduled_for: scheduledAt, status: "pending" }]);
          afterScheduledChange();
        }
        setScheduleFor("");
        if (!result?.practice) onNotice(t("inbox.scheduled"));
      } else if (resourceId) {
        const document = shareableDocuments.find((item) => item.id === resourceId);
        expectOwnMessage();
        const result = await messagingApi.sendResource(conversation.id, resourceId, body, operationKey);
        if (result?.practice) expectOwnMessage(false);
        // The App confirms a real share into the conversation itself; this
        // local copy covers an api that does not, and never doubles it.
        if (!result?.practice) setMessageState((current) => current.some((message) => result?.messageId && message.id === result.messageId) ? current : [...current, {
          id: result?.messageId || `local-resource-${Date.now()}`,
          conversation_id: conversation.id,
          user_id: memberId,
          sender_kind: "member",
          sender_name: "Member",
          body: body || t("inbox.sharedResource"),
          created_at: new Date().toISOString(),
          reactions: [], saved: false,
          resource: { documentId: resourceId, title: document?.title || "", documentType: document?.document_type || "document" },
        }]);
        setResourceId("");
        if (!result?.practice) onNotice(t("inbox.resourceShared"));
      } else {
        expectOwnMessage();
        await onSend(conversation.id, body, false, null, operationKey);
      }
      // Other words written meanwhile stay in the box: only this send is over, so
      // an earlier message whose answer was lost keeps its key.
      if (readMessageDraft(draftKey).trim()) sends.confirmOnly(intent);
      else sends.confirm(intent);
      confirmMessageDraftSend(draftKey, body);
    } catch (failure) {
      expectOwnMessage(false);
      // This refusal happens before the scheduler inserts a row. A refresh
      // of the scheduled list cannot confirm a send the server refused.
      const missingSteward = failure?.code === "22023" && failure?.details === "no_steward_assigned";
      const restore = Boolean(body) && (!scheduling || revision === scheduledRevision.current || missingSteward)
        && restoreMessageDraftRevision(draftKey, clearedRevision, typedDraft);
      if (!isConfirmedRefusal(failure)) markMessageDraftSendUnconfirmed(draftKey, body, sentSession);
      const directApi = scheduling || resourceId;
      // With no answer the message may have gone through, so the line
      // says it could not be confirmed, never "Not sent". Send again goes under
      // the key above, which keeps it one message.
      const unconfirmed = isUnansweredWrite(failure);
      if (unconfirmed) sends.lose(intent);
      else sends.refuse(intent);
      const refusalKey = unconfirmed ? "offline.unconfirmed"
        : directApi ? rpcErrorKeyStrict(failure, "") : rpcRefusalKey(failure, "");
      if (directApi && refusalKey && !threadMounted.current) onNotice(t(refusalKey));
      setNotSent(restore && !unconfirmed);
      setSendFailure(refusalKey || (restore ? "" : "inbox.actionFailed"));
      // After the text is back in the box: a new list retires this restore.
      if (directApi && unconfirmed) void messagingApi.reloadConversations?.();
    } finally { setBusy(false); unlock(); }
  }
  // A restored attachment can fill the rest of a short window. Keep the
  // refusal beside Send and bring it back on each press, even for the same text.
  const waitingNotice = sendFailure === "inbox.earlierOnItsWay";
  const alertRef = useAlertInView(waitingNotice ? refusedPresses : namedFailure || sendFailure || notSent);
  const arrived = useArrivedMessage(archive.visible);
  return (
    <div className="message-thread">
      <p className="sr-only" aria-live="polite">{arrived && <span key={arrived.id}>{t("inbox.messageArrived", { name: arrived.sender_name || t("inbox.chapterSteward") })}</span>}</p>
      {lead && <div className="message-thread__lead">{lead}</div>}
      <div className="message-thread__scroll">
      {/* #9526: a conversation the newest 1,000 messages cut opens its earlier ones here; with no earlier read it says older ones may not show. */}
      {newestPage ? <EarlierThreadHistory t={t} history={history} onShowEarlier={showEarlier} /> : conversation.earlierCursor && <p className="inbox-visibility">{t("inbox.olderNotShown")}</p>}
      <ArchivedMessagesPanel ref={archiveToggleRef} archive={archive} t={t} formatTime={(value) => messageTime(value, lang, messageZone)} senderName={(message) => message.sender_kind === "member" ? t("inbox.archive.you") : message.sender_name} />
      <div ref={threadListRef} className="inbox-thread">{archive.visible.map((message) => {
        // The common connected-workflow control for THIS exact row. A callback
        // that returns nothing for it leaves the row on its standalone controls.
        const connected = renderConnectedActions && isDeliveredMessage(message) ? renderConnectedActions("private_message", message) : null;
        return (
        <article key={message.id} id={`${threadDomId}-message-${message.id}`} tabIndex={message.id === focusMessageId ? -1 : undefined} className={`inbox-msg inbox-msg--${message.sender_kind === "member" ? "out" : "in"}${message.pending ? " inbox-msg--pending" : ""}`}>
          {message.sender_kind !== "member" ? <strong className="inbox-msg__who">{message.sender_name}</strong> : <MessageAuthor>{t("inbox.archive.you")}</MessageAuthor>}
          <MessageBody message={message} />
          {!isRedactedMessage(message) && (itemRead.cards.get(message.id) || []).filter((item) => item.kind !== "task" || staffAccess).map((item) => <ConversationItemCard key={`${item.kind}:${item.id}`} item={item} onOpen={onOpenNamedItem} />)}
          {message.practice && <small>{t("inbox.demoMessageLabel")}</small>}
          {!isRedactedMessage(message) && message.resource && <a className="inbox-resource" href={`/m/organize?document=${encodeURIComponent(message.resource.documentId)}`}><Link2 size={14} aria-hidden="true" /><span><strong>{message.resource.title}</strong><small>{message.resource.documentType}</small></span></a>}
          <time id={`${threadDomId}-sent-${message.id}`}>{message.pending ? t("inbox.sending") : messageTime(message.created_at, lang, messageZone)}</time>
          <MessageEarlierVersions message={message} api={messagingApi} timeZone={messageZone} />
          {!message.pending && <MessageActions sourceKind="private" conversationId={conversation.id} message={message} onReply={(reply) => setMessageState((rows) => [...rows.filter((row) => row.id !== reply.id), reply].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)))} onMessageChange={(next) => { if (next.redacted_at || next.body !== message.body) sends.end(rowSendIntent(message)); setMessageState((rows) => rows.map((row) => row.id === next.id ? next : row)); if (next.redacted_at) { scheduledRevision.current += 1; setScheduled([]); setCancelledScheduled([]); void loadCancelledScheduled(); } onMessageChange(next); }} actorId={memberId} api={messagingApi} onNotice={onNotice} connectedActions={connected} onArchive={archiveMessage} />}
          {/* The task belongs to this exact message, not to whichever one is newest.
              The parent withholds onCreateTaskFromSource from a Member hat, so
              this renders for an authorized staff hat only, and only while no
              common connected control (which carries the task shortcut) is offered. */}
          {!connected && onCreateTaskFromSource && canOfferSourceTask(message) && (
            <SourceTaskAction
              variant="message"
              sourceKind="message"
              sourceId={message.id}
              describedBy={`${threadDomId}-sent-${message.id}`}
              onCreate={onCreateTaskFromSource}
              onResolve={onResolveSourceTask}
              onOpenTask={onOpenTask ? (task) => onOpenTask(task, { sourceKind: "message", sourceId: message.id, conversationId: conversation.id }) : null}
            />
          )}
        </article>
        );
      })}</div>
      {scheduledFailed && <p className="inbox-scheduled" role="alert">{t("inbox.scheduledLoadFailed")} <button type="button" className="inbox-scheduled__cancel" onClick={() => void readScheduled()}>{t("inbox.scheduledRetry")}</button></p>}
      {scheduled.length > 0 && <section className="inbox-scheduled" aria-label={t("inbox.scheduledMessages")}><CalendarClock size={15} aria-hidden="true" /><div><strong>{t("inbox.scheduledMessages")}</strong>{scheduled.map((item) => (
        <div className="inbox-scheduled__row" key={item.id}>
          <p>{messageTime(item.scheduled_for, lang, messageZone)} · {item.body}</p>
          {messagingApi?.cancelScheduled && (
            <BusyButton
              type="button"
              className="inbox-scheduled__cancel"
              pending={busy}
              onClick={() => runBusyWrite(busyWriteRef, "reply", async (unlock) => {
                if (busy) return;
                setBusy(true);
                setCancelFailure(null);
                try {
                  await messagingApi.cancelScheduled(item.id);
                  // cancelled, it no longer answers for the same words.
                  sends.end(rowSendIntent(item));
                  setScheduled((current) => current.filter((row) => row.id !== item.id));
                  afterScheduledChange();
                  void loadCancelledScheduled();
                  onNotice(t("inbox.scheduledCancelled"));
                } catch {
                  if (threadMounted.current) setCancelFailure(item.id);
                  else onNotice(t("inbox.actionFailed"));
                } finally {
                  setBusy(false);
                  unlock();
                }
              })}
            >
              {t("inbox.cancelScheduled")}
            </BusyButton>
          )}
          {cancelFailure === item.id && <p role="alert" className="composer-not-sent">{t("inbox.actionFailed")}</p>}
        </div>
      ))}</div></section>}
      {cancelledFailed && <p className="inbox-cancelled__failed" role="alert">{t("inbox.cancelledScheduledLoadFailed")} <button type="button" className="inbox-cancelled__putback" onClick={() => { void loadCancelledScheduled(); }}>{t("inbox.scheduledRetry")}</button></p>}
      {cancelledScheduled.length > 0 && <details className="inbox-cancelled">
        <summary>{t("inbox.cancelledScheduled", { count: cancelledScheduled.length })}</summary>
        <p className="inbox-cancelled__help">{t("inbox.cancelledScheduledHelp")}</p>
        {cancelledScheduled.map((item) => <div className="inbox-cancelled__row" key={item.id}>
          <p>{messageTime(item.scheduled_for, lang, messageZone)}{cancelledFailed ? "" : ` · ${item.body}`}</p>
          {!cancelledFailed && <BusyButton type="button" className="inbox-cancelled__putback" pending={busy} onClick={() => { void putCancelledBack(item); }}>{t("inbox.cancelledScheduledPutBack")}</BusyButton>}
        </div>)}
      </details>}
      {/* Quick replies (owner Rev 2 sign-off, 2026-08-08): the Compass chip
          contract — tapping FILLS the draft, never sends, so the member
          always confirms with the send button. Focus moves into the composer
          so the change of context is announced and typing continues where
          the filled text landed (sol LOW on 7f558d177). */}
      <div className="inbox-quick" role="group" aria-label={t("inbox.quickLabel")}>
        {["inbox.quickOnMyWay", "inbox.quickReschedule", "inbox.quickThanks"].map((key) => (
          <button key={key} type="button" className="inbox-quick__chip" onClick={() => { setDraft(t(key)); setNotSent(false); clearMissingMessage(); clearUnconfirmed(); inputRef.current?.focus(); }}>{t(key)}</button>
        ))}
      </div>
      {staffAccess && <MessageBriefingAction key={`${conversation.id}:${(conversation.messages || []).map(message => `${message.id}:${message.redacted_at || message.redactedAt || ""}`).join(",")}`} session={engagementSession} client={engagementClient} actionSourceId={briefingAnchorMessage?.id || null} sourceKind="private" targetId={conversation.id} onNotice={onNotice} />}
      <ConversationItemReadFailure read={itemRead} />
      </div>
      <div className="message-thread__foot">
      {/* Who else reads a "private" conversation, said where the member
          writes, in the words the Privacy page uses (features/messaging/visibility.js). */}
      <p id={`${threadDomId}-visibility`} className="inbox-visibility">{unionWords?.readers || conversationVisibility(t, { kind: "steward" })}</p>
      {unionWords?.before && <p id={`${threadDomId}-union`} role="status" className="inbox-thread-union">{unionWords.before}</p>}
      <form ref={formRef} className="inbox-composer" onSubmit={submit}>
        <div className="inbox-composer__fields">
          {mention.open ? (
            <div className="ug-mention-pop" role="listbox" id={`${threadDomId}-mentions`} aria-label={t("altShell.msgMentionList")}>
              {mention.hits.map((person, index) => (
                <div key={person.id} role="option" id={`${threadDomId}-mention-${index}`} aria-selected={index === mention.sel} onMouseDown={(event) => { event.preventDefault(); pickMention(index); }}>
                  <span className="ug-person ug-person-xs" aria-hidden="true">{initialsOf(person.fullName)}</span><span><b>{person.fullName}{mentionCandidates.some((other) => other.id !== person.id && other.fullName === person.fullName) ? ` (${person.id})` : ""}</b>{person.sub ? <small>{person.sub}</small> : null}</span>
                </div>
              ))}
            </div>
          ) : null}
          <MessageBox ref={inputRef} placeholder={t("inbox.composerPlaceholder")} aria-label={t("inbox.composerPlaceholder")} aria-describedby={`${unionWords?.before ? `${threadDomId}-union ` : ""}${threadDomId}-visibility ${threadDomId}-limit${missingMessage ? ` ${threadDomId}-send-failure` : ""}`} aria-invalid={missingMessage || undefined} maxLength={MESSAGE_BODY_MAX} autoComplete="off" value={draft} onChange={(event) => { setDraft(event.target.value); if (event.target.value.trim()) clearMissingMessage(); else { clearUnconfirmed(); sends.clear(); } scanMention(event.target.value, event.target.selectionStart); }} {...(mentionCandidates ? { role: "combobox", "aria-autocomplete": "list", "aria-expanded": mention.open, "aria-controls": mention.open ? `${threadDomId}-mentions` : undefined, "aria-activedescendant": mention.open ? `${threadDomId}-mention-${mention.sel}` : undefined, onKeyDown: mentionKeyDown, onClick: (event) => scanMention(event.target.value, event.target.selectionStart) } : {})} />
          <MessageLengthHint id={`${threadDomId}-limit`} value={draft} max={MESSAGE_BODY_MAX} />
          {waitingNotice && !busy && <p key={refusedPresses} ref={alertRef} id={`${threadDomId}-send-failure`} role="alert" className="composer-not-sent">{failureText}</p>}
          {!resourceId && !scheduleFor && <ConversationItemAttach api={conversationItemsApi} item={attachedItem} onChange={setAttachedItem} staffAccess={staffAccess} pending={busy || messageDraftSendPending(draftKey)} />}
          {attachedItem && <p role="status">{conversationItemCopy(lang).sendsNow}</p>}
          {messagingApi && <details className="inbox-compose-extra">
            <summary>{t("inbox.composeExtra")}{(resourceId || scheduleFor) && <strong> · {resourceId ? t("inbox.shareResource") : t("inbox.scheduleFor")}</strong>}</summary>
            <div className="inbox-composer-tools">
              <label><Link2 size={14} aria-hidden="true" /><span>{t("inbox.shareResource")}</span><select value={resourceId} onChange={(event) => { setResourceId(event.target.value); if (event.target.value) clearMissingMessage(); else if (!draft.trim()) { clearUnconfirmed(); sends.clear(); } }} disabled={Boolean(scheduleFor || attachedItem)} aria-label={t("inbox.shareResource")}><option value="">{t("inbox.none")}</option>{shareableDocuments.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}</select></label>
              <label><CalendarClock size={14} aria-hidden="true" /><span>{t("inbox.scheduleForZone", { zone: zoneLabel((scheduleFor && zonedDateTimeInputToIso(scheduleFor, messageZone)) || Date.now(), messageZone) || messageZone })}</span><input type="datetime-local" value={scheduleFor} onChange={(event) => { setScheduleFor(event.target.value); if (sendFailure === "inbox.scheduleTimeInvalid") setSendFailure(""); }} disabled={Boolean(resourceId || attachedItem)} min={zonedDateTimeInputValue(Date.now() + 60_000, messageZone)} /></label>
              {/* #9460 W4-8: why the other tool is dimmed. */}
              {(resourceId || scheduleFor) && <p role="status" style={{ flexBasis: "100%", margin: 0, fontSize: 12, color: "var(--muted-foreground)" }}>{t(resourceId ? "inbox.resourceSendsNow" : "inbox.scheduledNoResource")}</p>}
            </div>
          </details>}
        </div>
        <BusyButton className="inbox-send" pending={busy}>{busy ? t("inbox.sending") : t("inbox.send")}</BusyButton>
      </form>
      <div ref={waitingNotice ? null : alertRef}>
      {namedFailure && <p role="alert" className="composer-not-sent">{namedFailure}</p>}
      {/* The alert says the text is still in the box, so it is never shown over an empty one. */}
      {notSent && !busy && draft.trim() && <p role="alert" className="composer-not-sent">{sendFailure && <span>{failureText} </span>}{t("inbox.notSent")} <button type="button" className="composer-not-sent__retry" onClick={() => formRef.current?.requestSubmit()}>{t("inbox.notSentRetry")}</button></p>}
      {!(notSent && draft.trim()) && !busy && sendFailure && !waitingNotice && <p key={missingMessage ? refusedPresses : undefined} id={`${threadDomId}-send-failure`} role="alert" className="composer-not-sent">{failureText}{resend && <> <button type="button" className="composer-not-sent__retry" onClick={() => formRef.current?.requestSubmit()}>{t("inbox.notSentRetry")}</button></>}</p>}
      </div>
      </div>
    </div>
  );
}

function ConversationDialog({ unionWords = null, eyebrow, details, conversationItemsApi = null, onOpenNamedItem = null, markUnread = null, messageZone, conversation, onMessageChange, memberId, documents, messagingApi, engagementSession, engagementClient = null, staffAccess = false, onNotice, onClose, onSend, onCreateTaskFromSource = null, onResolveSourceTask = null, renderConnectedActions = null, onOpenTask = null, focusMessageId = null, focusRequest = null }) {
  return (
    <MessageWindow key={conversation.id} eyebrow={eyebrow} title={conversation.sender} onClose={onClose} size="detail">
      <ConversationThread lead={<><SkipToMessageBox /><ConversationPhoto conversation={conversation} />{markUnread}{details}</>} unionWords={unionWords} conversationItemsApi={conversationItemsApi} onOpenNamedItem={onOpenNamedItem} messageZone={messageZone} key={`${memberId}:${conversation.id}:${conversationItemsApi?.scopeKey || ""}`} conversation={conversation} onMessageChange={onMessageChange} memberId={memberId} documents={documents} messagingApi={messagingApi} engagementSession={engagementSession} engagementClient={engagementClient} staffAccess={staffAccess} onNotice={onNotice} onSend={onSend} onCreateTaskFromSource={onCreateTaskFromSource} onResolveSourceTask={onResolveSourceTask} renderConnectedActions={renderConnectedActions} onOpenTask={onOpenTask} focusMessageId={focusMessageId} focusRequest={focusRequest} />
    </MessageWindow>
  );
}

// A window of Messages that asks before it drops typed text nothing keeps: a
// reply to or an edit of one message, or a message to other chapters.
function MessageWindow({ children, ...dialog }) {
  const guard = useTypedTextGuard(dialog.onClose);
  return <Dialog {...dialog} {...guard.dialog}>{guard.question}{children}</Dialog>;
}

function TaskConversationDialog({ notice = null, messageZone, item, taskId, memberId, messagingApi, engagementSession, staffAccess = false, onNotice, onClose, onOpenTasks, onSend, sendWait = null, renderConnectedActions = null, focusMessageId = null, focusRequest = null }) {
  const { t, lang } = useLang();
  const threadDomId = useId();
  const [messages, setMessages] = useState(item?.messages || []);
  // Outside the shell a held link's replay still uses the session store.
  const shared = useHasKeptDrafts();
  const keptKey = messageDraftKey(memberId, "task-kept", taskId);
  const [draft, setDraft] = useState(() => shared ? "" : readMessageDraft(keptKey));
  // The text in the box now, for a send that settles after more was
  // typed. Also written on each input, before React commits it.
  const draftText = useRef("");
  draftText.current = draft;
  // Every edit counts, whatever its text: the count when the last
  // confirmed send left, so a later edit (even one retyping the same message)
  // is new.
  const edits = useRef(0);
  const sentAt = useRef(-1);
  const unsent = () => Boolean(draftText.current.trim()) && edits.current !== sentAt.current;
  const closedOnPurpose = useRef(false);
  const [sendingHere, setBusy] = useState(false);
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState("");
  // This draft's send keys (taskMessageDraftKey in
  // messageDrafts.js). The Work task dialog's drafts never share its keys.
  // A menu press keeps the draft; emptying it, explicitly closing the
  // dialog or a confirmed send retires them. The key store is read at send
  // time, so a session that ended while this stayed open is never carried
  // into the next one.
  const draftRef = useRef(null);
  draftRef.current = { id: draftRef.current?.id || "", storeKey: (draftId) => taskMessageDraftKey(memberId, taskId, draftId) };
  const retireDraft = (draftId = draftRef.current.id, operations = undefined) => {
    if (!draftId) return;
    retireMessageDraftOperations(draftRef.current.storeKey(draftId), operations);
    if (draftRef.current.id === draftId) draftRef.current.id = "";
  };
  const keptTask = useKeptForm(keptKey, {
    read: () => unsent() ? { text: draftText.current, draftId: draftRef.current.id } : null,
    restore: ({ text, draftId }) => { draftRef.current.id = draftId; setDraft(text); },
    reset: () => { retireDraft(); setDraft(""); setError(""); },
    canDiscard: () => !sendingHere,
    label: () => t("leave.message"),
  });
  // A refused landing can replace the dialog while its send is pending.
  // Hold the original request on return, but let a new edit own new keys.
  const busy = sendingHere || (keptTask.saving && Boolean(draftRef.current.id));
  function changeDraft(event) {
    edits.current += 1;
    draftText.current = event.target.value;
    setDraft(event.target.value);
    if (busy || !event.target.value.trim()) retireDraft();
  }
  // This dialog's identity for the reader's link hold. It
  // also says whether the box holds text not yet sent, for a replay.
  const ownerRef = useRef({});
  ownerRef.current.unsent = unsent;
  const sendWaitRef = useRef(sendWait);
  sendWaitRef.current = sendWait;
  const keptKeyRef = useRef(keptKey);
  keptKeyRef.current = keptKey;
  useEffect(() => {
    // The owner object is this dialog's for its whole life.
    const owner = ownerRef.current;
    // Kept text belongs to this draft session only: after a sign-out it is
    // never written into the next one.
    const session = messageDraftSession();
    // The kept text is in the box now; the store no longer needs it.
    if (!shared) writeMessageDraft(keptKeyRef.current, "");
    return () => {
      const draft = draftRef.current;
      if (draft.id && (!shared || closedOnPurpose.current || !owner.unsent())) retireMessageDraftOperations(draft.storeKey(draft.id));
      if (!shared && !closedOnPurpose.current && owner.replayApplied && owner.unsent() && messageDraftSession() === session) {
        writeMessageDraft(keptKeyRef.current, draftText.current);
      }
      sendWaitRef.current?.closed(owner);
    };
  }, [shared]);
  // A replay that went ahead without closing this dialog (it stayed mounted
  // through the next commit) no longer marks it.
  useEffect(() => { ownerRef.current.replayApplied = false; });
  const closeOnPurpose = () => {
    closedOnPurpose.current = true;
    onClose();
  };
  // Closing drops the text, so it asks first. A link inside Messages
  // already waits for this dialog (sendWait), so only leaving the page asks.
  const closeGuard = useTypedTextGuard(closeOnPurpose, { restored: Boolean(draft), leaves: (path) => !/^\/m\/messages(?:[/?#]|$)/.test(path) });
  useEffect(() => setMessages(item?.messages || []), [item?.messages]);
  useLandOnMessage(focusMessageId, threadDomId, messages, focusRequest);
  const threadListRef = useRef(null);
  const composerRef = useRef(null);
  const expectOwnMessage = useNewestInView(threadListRef, messages, { focusMessageId, endRef: composerRef });

  const taskLength = taskMessageLength(draft);
  const taskBlock = taskMessageBlock(draft);
  const taskReason = taskBlock === "tooLong" ? t("tasks.messageTooLong", { max: TASK_MESSAGE_MAX, over: taskLength - TASK_MESSAGE_MAX })
    : taskBlock === "empty" ? t("tasks.messageNeedsText") : null;

  function submit(event) {
    return runBusyWrite(busyWriteRef, "taskMessage", (unlock) => submitNow(event, unlock), event);
  }

  async function submitNow(event, unlock) {
    event.preventDefault();
    const body = draft.trim();
    if (taskBlock || busy || !onSend) return;
    setBusy(true);
    setError("");
    // The reader holds a link that would close this dialog until this
    // dialog's send ends, and follows it only after a confirmed one.
    let confirmed = false;
    let newerDraft = false;
    const sending = edits.current;
    sendWait?.started(ownerRef.current);
    expectOwnMessage();
    try {
      const intent = operationIntent("send_chapter_task_message", { taskId: item.task.id, body });
      const draftId = draftRef.current.id || newMessageDraftId();
      draftRef.current.id = draftId;
      const keys = taskMessageSendKeys(draftRef.current.storeKey(draftId));
      const created = await keptTask.save(() => onSend(item.task.id, body, keys.keyFor(intent)));
      keptTask.forget((value) => value.draftId === draftId && value.text === draft);
      retireDraft(draftId, keys);
      if (created?.id) setMessages((current) => current.some((message) => message.id === created.id) ? current : [...current, created]);
      // Tooling ledger 1025: the box stays editable while a send waits. Clear
      // only the text that was sent; text typed meanwhile stays, as a new
      // draft with a new key (retireDraft above ended the sent one).
      // By edits, not by text: an edit made while it was sending stays.
      const editedSince = edits.current !== sending;
      if (!editedSince) draftText.current = "";
      setDraft((current) => (editedSince ? current : ""));
      sentAt.current = sending;
      newerDraft = unsent();
      confirmed = true;
    } catch (error) {
      expectOwnMessage(false);
      setError(isUnconfirmedWrite(error) ? "offline.unconfirmed" : rpcRefusalKey(error, "inbox.peerMessageError"));
    } finally {
      setBusy(false);
      unlock();
      sendWait?.ended(ownerRef.current, confirmed, newerDraft);
    }
  }

  if (!item) return null;
  return <Dialog eyebrow={t("inbox.taskConversation")} title={item.task.title} onClose={closeOnPurpose} wide {...closeGuard.dialog}>
    {closeGuard.question}
    <p className="inbox-task-bridge">{t("inbox.taskConversationSub")}</p>
    {notice}
    <div ref={threadListRef} className="thread-list">{messages.map((message) => <article key={message.id} id={`${threadDomId}-message-${message.id}`} tabIndex={message.id === focusMessageId ? -1 : undefined} className={`thread-message thread-message--${message.senderId === memberId ? "member" : "steward"}`}><p>{message.body}</p>{message.practice && <small>{t("inbox.demoMessageLabel")}</small>}<time>{messageTime(message.createdAt, lang, messageZone)}</time><MessageActions sourceKind="task" message={message} actorId={memberId} api={messagingApi} onNotice={onNotice} connectedActions={renderConnectedActions && isDeliveredMessage(message) ? renderConnectedActions("task_message", message) : null} /></article>)}</div>
    {staffAccess && <MessageBriefingAction session={engagementSession} sourceKind="task" targetId={item.task.id} onNotice={onNotice} />}
    <form ref={composerRef} className="thread-composer" onSubmit={submit}>
      <textarea data-kept={keptKey} name="body" data-sending={busy} data-unsaved={Boolean(draft.trim())} value={draft} onChange={changeDraft} aria-label={t("inbox.taskComposer")} aria-describedby={`${threadDomId}-limit`} aria-invalid={taskBlock === "tooLong" || undefined} placeholder={t("inbox.taskComposer")} required />
      <MessageLengthHint id={`${threadDomId}-limit`} value={draft} max={TASK_MESSAGE_MAX} count={taskLength} />
      <BusyButton className="dialog-primary" pending={busy} disabled={!onSend || Boolean(taskBlock)} disabledReason={!onSend ? t("inbox.taskSendUnavailable") : taskReason}>{busy ? t("inbox.sending") : t("inbox.send")}</BusyButton>
    </form>
    {error && <p role="alert">{t(error)}</p>}
    {onOpenTasks && <button type="button" className="outline-pill" onClick={() => onOpenTasks(item.task.id)}>{t("inbox.openTaskBoard")}</button>}
  </Dialog>;
}
