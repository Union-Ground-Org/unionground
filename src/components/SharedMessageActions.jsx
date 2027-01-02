import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BusyButton } from "./BusyControls.jsx";
import { messageActionChoices, messageActionLabelKey } from "../features/messaging/actions.js";
import { messageActionFailureKey } from "../features/messaging/messageActionFailure.js";
import { channelPostingErrorKey } from "../features/messaging/channelModeration.js";
import { aggregateMessageReactions, reconcileOwnReactions } from "../features/messaging/reactions.js";
import { MessageReactionPicker, MessageReactionSummary } from "./MessageReactions.jsx";
import { failSend } from "../features/messaging/draftSends.js";
import { useDropForms, useFormSends, useKeptAgain, useKeptForm, useKeptNames, useKeptScope } from "../lib/keptDrafts.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { isUnansweredWrite } from "../lib/outbox.js";
import { isSignInRefusal } from "../lib/rpcErrorText.js";
import { duringTypedTextWrite, useStepUpText } from "../lib/stepUpText.js";
import { ReminderTimePicker } from "./ReminderTimePicker.jsx";

const keyPart = (value) => encodeURIComponent(String(value ?? ""));

export function SharedMessageActions(props) {
  const { sourceKind, message, actorId, conversationId = null } = props;
  const keptScope = useKeptScope();
  const threadId = conversationId ?? message.conversation_id ?? message.thread_id ?? "";
  return <MessageActionComposer key={JSON.stringify([keptScope, sourceKind, threadId, message.id, actorId, Boolean(message.redacted_at)])} {...props} threadId={threadId} />;
}

// connectedActions / suppressReminder: see MessageActions. The slot is rendered
// whether or not the row's own capabilities have loaded, because the common
// control re-checks access itself when it opens. replyRefusal is the key of the
// sentence that says why this channel takes no post now: Reply is not offered then.
function MessageActionComposer({ sourceKind, threadId = "", message, actorId, api, onNotice, onMessageChange, onReply = () => {}, onAccessRefusal = null, connectedActions = null, suppressReminder = connectedActions != null, replyRefusal = "" }) {
  // UX-UG-SHARED-REACTIONS-RAW-ID-AND-DUP-GROUP: this menu named every
  // reaction by its contract id, so a member picked "solidarity" where the
  // non-shared menu offers "Solidarity" and Spanish offers "Solidaridad".
  // The label key travels with the kind, so both menus read the same.
  const { t } = useLang();
  const draftPrefix = `message-action:${keyPart(sourceKind)}:${keyPart(threadId)}:${keyPart(message.id)}:`;
  const waitingDrafts = useKeptNames(draftPrefix);
  // One key per reply, kept with its words until one is accepted or the
  // person drops them, so sending again after a lost answer is the same reply.
  const replySends = useFormSends()(`${draftPrefix}reply`);
  const dropForms = useDropForms();
  const waitingMode = !message.redacted_at
    ? waitingDrafts.map((name) => name.slice(draftPrefix.length)).filter((mode) => mode === "reply" || mode === "edit").at(-1) ?? null
    : null;
  const [capabilities, setCapabilities] = useState(null);
  const [row, setRow] = useState(message);
  const [busy, setBusy] = useState(false);
  // "edit" and "reply" open the text composer; "remind" opens the time chooser.
  // None of them sends anything until its own confirm control is pressed.
  const [compose, setCompose] = useState(() => waitingMode);
  const [draft, setDraft] = useState("");
  const [changedSince, setChangedSince] = useState(false);
  // #9466 W3b-12: a failure is also said under the row (a phone-width thread is
  // a dialog over the page notice) until the next action on the row replaces it.
  const [failure, setFailure] = useState("");
  const [inlineFeedbackKey, setInlineFeedbackKey] = useState("");
  const latestDraft = useRef(draft);
  const latestFailure = useRef(failure);
  useLayoutEffect(() => {
    latestDraft.current = draft;
    latestFailure.current = failure;
  });
  const reminderTrigger = useRef(null);
  const replyTrigger = useRef(null);
  const editTrigger = useRef(null);
  const composerField = useRef(null);
  // The control that opened the current chooser or composer. Reply and edit
  // stay mounted when their composer closes; remind and unremind share one ref
  // so a saved reminder still returns to "Remove reminders".
  const opener = useRef(waitingMode === "edit" ? editTrigger : replyTrigger);
  const wasComposing = useRef(waitingMode);
  // A reply or edit write disables its confirm button. A browser then moves
  // focus to the page body. This asks the effect to put focus back in the
  // field when that write fails and the draft is still there.
  const restoreField = useRef(false);
  const generation = useRef(0);
  const working = useRef(false);
  const readVersion = useRef(0);
  const currentRow = useRef(message);
  // Keep a half-typed Reply or Edit across conversation and menu
  // switches in page memory only, keyed by conversation, message, and mode.
  const draftKey = !message.redacted_at && (compose === "reply" || compose === "edit") ? `${draftPrefix}${compose}` : null;
  const kept = useKeptForm(draftKey, {
    read: () => {
      const text = latestDraft.current;
      if (!text.trim() || (compose === "edit" && text === currentRow.current.body)) return null;
      return latestFailure.current ? { text, failure: latestFailure.current } : text;
    },
    restore: (held) => {
      const text = typeof held === "string" ? held : held.text;
      const nextFailure = typeof held === "string" ? "" : (held.failure || "");
      latestDraft.current = text;
      latestFailure.current = nextFailure;
      setDraft(text);
      setFailure(nextFailure);
      setChangedSince(false);
    },
    label: () => t("leave.message"),
    reset: (stored) => {
      setChangedSince(false);
      if (stored) {
        latestFailure.current = "";
        setFailure("");
        setCompose(null);
        latestDraft.current = "";
        setDraft("");
      } else {
        const next = compose === "edit" ? currentRow.current.body : "";
        latestDraft.current = next;
        setDraft(next);
      }
    },
    over: compose === "edit" ? row.body : null,
    changed: compose === "edit" ? () => {
      if (latestDraft.current !== currentRow.current.body) setChangedSince(true);
    } : undefined,
  });
  const keptRef = useRef(kept);
  keptRef.current = kept;
  useKeptAgain(draftPrefix, ({ name, stored, answer }) => {
    if (!stored || !answer) return;
    if (name.endsWith(":reply")) {
      if (!answer.practice || sourceKind === "channel") onReply(answer);
    } else if (name.endsWith(":edit")) {
      const next = { ...currentRow.current, ...answer };
      if (answer.state) setCapabilities(answer.state);
      currentRow.current = next;
      setRow(next);
      onMessageChange(next);
    }
  });
  useEffect(() => {
    if (message.redacted_at) dropForms(draftPrefix);
  }, [dropForms, draftPrefix, message.redacted_at]);
  // The words come back when the member opens the same box again; an edit only
  // over the words it was typed over, so an edit that did land is not repeated.
  const typedKey = compose === "reply" || compose === "edit" ? `message-${compose}:${sourceKind}:${message.id}` : null;
  useStepUpText(typedKey, () => (draft.trim() && !(compose === "edit" && draft === row.body) ? { draft, over: row.body } : null),
    (restored) => { if (compose === "reply" || restored.over === row.body) { latestDraft.current = restored.draft; setDraft(restored.draft); } });
  useEffect(() => () => { generation.current += 1; }, []);
  useEffect(() => {
    const version = ++readVersion.current;
    currentRow.current = message;
    setRow(message);
    if (!message.redacted_at) void api.messageAction(sourceKind, message.id, "state").then((next) => {
      if (version === readVersion.current) setCapabilities(next);
    }).catch((error) => {
      // App hands over a new api whenever it renders, so this read runs again
      // right after a refused reply. One that only needs the password must not
      // take the reply away.
      if (version === readVersion.current && error?.code === "42501" && !isSignInRefusal(error)) {
        keptRef.current.gone();
        setCapabilities(null); setCompose(null); setDraft(""); setChangedSince(false);
        generation.current += 1; working.current = false; setBusy(false);
      }
    });
    return () => { readVersion.current += 1; };
  }, [message, api, sourceKind]);
  useEffect(() => {
    if (compose && capabilities && !messageActionChoices(capabilities).some((choice) => choice.id === compose)) {
      keptRef.current.gone();
      setCompose(null); setDraft(""); setChangedSince(false);
      generation.current += 1; working.current = false; setBusy(false);
    }
  }, [capabilities, compose]);
  // Closing a reply, edit, or reminder returns focus to the control that opened
  // it when the close left focus on the page body. A failed reply or edit keeps
  // the draft and, if focus fell on the body, puts it back in the field.
  // Switching composers, or moving on to another field, keeps that place.
  useEffect(() => {
    const focusLost = !document.activeElement || document.activeElement === document.body;
    const previous = wasComposing.current;
    if (previous && compose === null && focusLost) {
      const target = opener.current.current;
      if (target) target.focus();
    } else if (restoreField.current && focusLost && composerField.current) composerField.current.focus();
    if (!busy) restoreField.current = false;
    wasComposing.current = compose;
  }, [compose, busy]);

  async function run(action, value = null) {
    const isTextWrite = action === "reply" || action === "edit";
    if (working.current || (isTextWrite && kept.saving)) return;
    // Demo visitors can try these controls without changing the seeded
    // bookmark or reaction state for anyone who visits later.
    if ((action === "save" || action === "react") && api.practiceMessageAction) {
      setFailure("");
      setInlineFeedbackKey("rpcError.sharedDemoPracticeOnly");
      return;
    }
    if (isTextWrite) restoreField.current = true;
    const version = generation.current;
    const submittedDraft = latestDraft.current;
    const writeDraft = isTextWrite ? kept : null;
    working.current = true; setBusy(true); setFailure(""); setInlineFeedbackKey("");
    try {
      const act = () => (api.practiceMessageAction && isTextWrite
        ? api.practiceMessageAction(sourceKind, currentRow.current, action, value)
        : action === "reply" ? api.messageAction(sourceKind, message.id, action, value, replySends.begin(value))
          : api.messageAction(sourceKind, message.id, action, value));
      const tracked = () => (typedKey && action === "reply"
        ? duringTypedTextWrite(typedKey, act, { sent: (typed) => typed.draft.trim() === value }) : act());
      const result = await (writeDraft ? writeDraft.save(tracked) : tracked());
      if (action === "reply") replySends.confirm(value);
      // A reply goes out without the space around it, so a space added since changes nothing.
      const wasSent = (text) => text === submittedDraft || (action === "reply" && text?.trim() === value);
      if (writeDraft) writeDraft.forget((held) => wasSent(typeof held === "string" ? held : held?.text));
      if (version !== generation.current) return;
      readVersion.current += 1;
      if (action === "state") { setCapabilities(result); return; }
      // The textarea stays editable during a write. Its reply only confirms
      // the submitted text, so later typing must remain available to send.
      const draftUnchanged = wasSent(latestDraft.current);
      if (action === "reply") {
        if (!result.practice || sourceKind === "channel") onReply(result);
        if (draftUnchanged) { setCompose(null); setDraft(""); setChangedSince(false); }
      }
      else {
        const latest = currentRow.current;
        const next = action === "edit" ? { ...latest, ...result } : { ...latest,
          saved: result.state.saved, reminder: result.state.reminders[0] ?? null,
          reactions: [...(latest.reactions ?? []).filter((reaction) => reaction.actor_id !== actorId),
            ...result.state.reactions.map((reaction) => ({ reaction, actor_id: actorId }))] };
        if (result.state) setCapabilities(result.state);
        currentRow.current = next; setRow(next);
        if (action === "remind" || (action === "edit" && draftUnchanged)) { setCompose(null); setDraft(""); setChangedSince(false); }
        onMessageChange(next);
      }
      if (!result.practice) {
        if (action === "save") setInlineFeedbackKey(result.state.saved ? "inbox.saved" : "inbox.unsaved");
        else onNotice(t("inbox.actionSaved"));
      }
    } catch (error) {
      const again = action === "reply" && failSend(replySends, value, error);
      if (onAccessRefusal?.(error)) { writeDraft?.gone(); return; }
      // The channel takes no post now: that is no lost access. The words stay.
      const postingKey = channelPostingErrorKey(error);
      const failureKey = action === "reply" && isUnansweredWrite(error) ? "offline.unconfirmed" : postingKey || messageActionFailureKey(error, "inbox.actionNotConfirmed");
      // Tooling ledger 708 and 710: a failure is said once. While this row is
      // on screen its own alert says it; once the row has closed or moved on
      // (another thread, the conversation closed) the page notice says it, so
      // a late failure is never silent and never heard twice.
      if (version !== generation.current) {
        if (error?.code === "42501" && !postingKey && !isSignInRefusal(error)) writeDraft?.gone();
        else writeDraft?.told();
        onNotice(t(again ? "offline.unconfirmedMessage" : failureKey));
        return;
      }
      // A refusal is not always transient: a revoked role or an MFA lapse answers
      // 42501, and leaving the composer or chooser open would invite a retry the
      // server will keep refusing. Drop the capabilities so the row asks to load
      // them again instead. Any other failure keeps the member's draft or time.
      // A session that only needs the password has not lost its access.
      if (error?.code === "42501" && !postingKey && !isSignInRefusal(error)) {
        writeDraft?.gone();
        setCapabilities(null); setCompose(null); setDraft(""); setChangedSince(false);
      }
      setFailure(failureKey);
    }
    finally { if (version === generation.current) { working.current = false; setBusy(false); } }
  }

  if (message.redacted_at) return null;
  const loadedAggregate = aggregateMessageReactions(row.reactions, actorId);
  const aggregate = capabilities ? reconcileOwnReactions(loadedAggregate, capabilities.reactions) : loadedAggregate;
  const textBusy = busy || kept.saving;
  return <>
    <MessageReactionSummary aggregate={aggregate} busy={busy || !capabilities} onReact={(kind) => run("react", kind)} />
    <div className="inbox-msg-actions" role="group" aria-label={t("inbox.messageActions")}>
      {!capabilities ? <BusyButton type="button" pending={busy} onClick={() => run("state")}>{t("inbox.loadMessageActions")}</BusyButton> : messageActionChoices(capabilities).filter((choice) => !(suppressReminder && choice.id === "remind") && !(replyRefusal && choice.id === "reply")).map((choice) => choice.id === "react"
        ? <MessageReactionPicker key={choice.id} aggregate={aggregate} busy={busy} onReact={(kind) => run("react", kind)} />
        : <BusyButton key={choice.id} type="button" pending={busy}
          ref={choice.id === "reply" ? replyTrigger : choice.id === "edit" ? editTrigger : choice.id === "remind" || choice.id === "unremind" ? reminderTrigger : undefined}
          aria-expanded={choice.id === "remind" ? compose === "remind" : undefined}
          onClick={() => {
            setFailure("");
            setInlineFeedbackKey("");
            if (choice.id === "edit" || choice.id === "reply") {
              opener.current = choice.id === "reply" ? replyTrigger : editTrigger;
              if (compose === choice.id) { composerField.current?.focus(); return; }
              setCompose(choice.id); setDraft(choice.id === "edit" ? row.body : ""); setChangedSince(false);
            }
            else if (choice.id === "remind") { opener.current = reminderTrigger; setCompose((open) => (open === "remind" ? null : "remind")); setDraft(""); setChangedSince(false); }
            else void run(choice.id, null);
          }}>{t(messageActionLabelKey(choice))}</BusyButton>)}
      {connectedActions && <div className="inbox-msg-actions__connected">{connectedActions}</div>}
    </div>
    <p className={inlineFeedbackKey ? undefined : "sr-only"} aria-live="polite" aria-atomic="true">
      {inlineFeedbackKey && t(inlineFeedbackKey)}
    </p>
    {compose === "remind" ? <ReminderTimePicker busy={busy} onCancel={() => setCompose(null)} onConfirm={(remindAt) => { void run("remind", remindAt); }} /> : compose ? <div className="thread-composer" data-kept={draftKey || undefined}>
      {changedSince && <p className="inbox-msg-actions__changed" role="status">{t("leave.changedSince")}</p>}
      <label>{compose === "edit" ? t("inbox.editMessage") : t("inbox.replyToMessage")}<textarea ref={composerField} aria-label={compose === "edit" ? t("inbox.editMessage") : t("inbox.replyToMessage")} maxLength={4000} data-sending={textBusy} data-unsaved={Boolean(draft.trim()) && !(compose === "edit" && draft === row.body)} value={draft} onChange={(event) => { if (compose === "reply" && !event.target.value.trim()) replySends.clear(); latestDraft.current = event.target.value; setDraft(event.target.value); }} /></label>
      {compose === "reply" && replyRefusal && !failure && <p role="note">{t(replyRefusal)}</p>}
      <BusyButton type="button" pending={textBusy} disabledReason={t(compose === "edit" ? "inbox.editRequired" : replyRefusal || "inbox.messageRequired")} disabled={!draft.trim() || (compose === "reply" && Boolean(replyRefusal))} onClick={() => run(compose, draft.trim())}>{compose === "edit" ? t("inbox.saveEdit") : t("inbox.sendReply")}</BusyButton>
      <BusyButton type="button" pending={textBusy} onClick={() => { kept.gone(); replySends.clear(); setCompose(null); setDraft(""); setFailure(""); setChangedSince(false); }}>{t("inbox.cancel")}</BusyButton>
    </div> : null}
    {failure && <p className="case-files__error" role="alert">{t(failure === "offline.unconfirmed" && compose === "reply" && replySends.canRepeat(draft.trim()) ? "offline.unconfirmedMessage" : failure)}</p>}
  </>;
}
