import { useEffect, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { Dialog } from "../../components/Dialog.jsx";
import { countKey } from "../../lib/i18n.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import "./catchUpPanel.css";
import {
  cardsLeft, catchUpTarget, currentCard, isCaughtUp, keepUnread, markReadFailed, markReadStarted, markReadSucceeded, reconcileCatchUp, startCatchUp,
} from "./catchUp.js";

// Area 3: the website's Catch up (look A) and Mark as unread (look B). The rules are in catchUp.js and
// the writes in App.jsx (handleCatchUpRead, handleUnreadConversation).

/**
 * The Catch up panel: one card at a time over Messages. The order and the
 * decisions are fixed when it opens; each card still to come follows its
 * conversation as it is now. Nothing flies off; a card changes in place.
 */
export function CatchUpDialog({ items, spaceNames, conversationsStale = false, channelsDegraded = false, channelSpacesRead = false, onRead, onClose }) {
  const { t } = useLang();
  const [state, setState] = useState(() => startCatchUp(items, spaceNames));
  // Channels that could not be read when the stack was dealt are left out, and the panel says so.
  const [channelsLeftOut, setChannelsLeftOut] = useState(channelsDegraded);
  // The same for conversations whose newest read got no answer: the cards are
  // the last good read's, so the stack never ends on All caught up.
  const [conversationsOld, setConversationsOld] = useState(conversationsStale);
  useEffect(() => { if (conversationsStale) setConversationsOld(true); }, [conversationsStale]);
  useEffect(() => {
    if (channelsDegraded) setChannelsLeftOut(true);
    setState((current) => reconcileCatchUp(current, items, spaceNames, { keepChannels: channelsDegraded, spacesRead: channelSpacesRead }));
  }, [items, spaceNames, channelsDegraded, channelSpacesRead]);
  const leftOutNotice = channelsLeftOut || conversationsOld ? <>
    {conversationsOld ? <p className="catch-up__notice">{t("toast.reloadFailed")}</p> : null}
    {channelsLeftOut ? <p className="catch-up__notice">{t("catchUp.channelsLeftOut")}</p> : null}
  </> : null;
  const lostFailureNotice = state.lostFailure ? <p className="catch-up__failed" role="alert">{t("catchUp.failedGone")}</p> : null;
  const card = currentCard(state);
  const pending = Boolean(state.pending);
  const ended = isCaughtUp(state) || !card;

  // A choice that moves on takes focus to what it moved to, the
  // next card or the ending, so a keyboard or screen-reader user is never left
  // on a button that changed meaning or, at the ending, on the page behind the
  // panel. Only the reader's own choices move the position; a refresh that
  // changes or removes a card to come never moves focus (a lost failure is
  // still said by its alert), except one that ends the stack, since the
  // buttons that held focus are gone. Focus lands on the card itself, whose
  // name is its sender, time and count, never on a live region holding the
  // message.
  const arrival = useRef(null);
  const view = ended ? "end" : `card:${state.position}`;
  const shownView = useRef(view);
  useEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    arrival.current?.focus();
  }, [view]);

  async function markRead() {
    const target = catchUpTarget(card);
    if (!card || !target?.id || pending) return;
    const key = card.key;
    setState((current) => markReadStarted(current));
    try {
      const outcome = await onRead(target);
      // Only a write that landed moves on; one that was not saved is a failure.
      if (outcome?.status === "committed") setState((current) => markReadSucceeded(current, key));
      else setState((current) => markReadFailed(current, key));
    } catch {
      setState((current) => markReadFailed(current, key));
    }
  }

  if (ended) {
    // With nothing kept, the line itself says that the newest read is missing.
    const staleLine = conversationsOld && !channelsLeftOut && state.kept === 0;
    const line = staleLine ? t("toast.reloadFailed")
      : state.kept > 0 ? t(countKey("catchUp.doneKept", state.kept), { n: state.kept })
        : t(channelsLeftOut ? "catchUp.doneNothingRead" : "catchUp.doneNothing");
    return (
      // Only a complete read ends on All caught up;
      // channels that could not be read end under "Some conversations couldn't load".
      <Dialog eyebrow={t("catchUp.title")} title={t(channelsLeftOut || conversationsOld ? "catchUp.doneIncompleteTitle" : "catchUp.doneTitle")} onClose={onClose}>
        <p ref={arrival} tabIndex={-1} className="catch-up__arrival">{line}</p>
        {staleLine ? null : leftOutNotice}
        {lostFailureNotice}
        <div className="dialog-actions catch-up__actions">
          <button type="button" className="dialog-primary" onClick={onClose}>{t("catchUp.back")}</button>
        </div>
      </Dialog>
    );
  }

  const left = cardsLeft(state);
  const unread = t(countKey("catchUp.unread", card.unread), { n: card.unread });
  return (
    <Dialog eyebrow={t("catchUp.title")} title={t(countKey("catchUp.left", left), { n: left })} onClose={onClose}>
      <p className="catch-up__intro">{t("catchUp.intro")}</p>
      {leftOutNotice}
      {lostFailureNotice}
{card.concealed ? (
        <article ref={arrival} tabIndex={-1} className="catch-up__card catch-up__arrival" aria-label={t("catchUp.hiddenTitle")}>
          <h3 className="catch-up__sender">{t("catchUp.hiddenTitle")}</h3>
          <p className="catch-up__preview">{t("catchUp.hiddenBody")}</p>
        </article>
      ) : card.unrefreshed ? (
        // A channel this refresh could not show: its name at most, no posts and
        // no count, since a good read may have changed them.
        <article ref={arrival} tabIndex={-1} className="catch-up__card catch-up__arrival" aria-label={card.title || t("catchUp.unrefreshedTitle")}>
          <h3 className="catch-up__sender">{card.title || t("catchUp.unrefreshedTitle")}</h3>
          <p className="catch-up__preview">{t("catchUp.unrefreshedBody")}</p>
        </article>
      ) : (
        <article ref={arrival} tabIndex={-1} className="catch-up__card catch-up__arrival" aria-label={[card.title, card.time, unread].filter(Boolean).join(", ")}>
          <header className="catch-up__head">
            <span className={`inbox-chip ${card.sourceType === "channel" ? "inbox-chip--topic" : "inbox-chip--person"}`} aria-hidden="true">
              {card.sourceType === "channel" ? "#" : card.initials || card.title?.slice(0, 1)}
            </span>
            <div className="catch-up__who">
              <h3 className="catch-up__sender">{card.title}</h3>
              <p className="catch-up__meta">{[card.meta, card.time].filter(Boolean).join(" · ")}</p>
            </div>
          </header>
          <p className="catch-up__unread">{unread}</p>
          <p className="catch-up__preview">{card.preview}</p>
        </article>
      )}
      {state.failed === card.key ? <p className="catch-up__failed" role="alert">{t("catchUp.failed")}</p> : null}
      <div className="dialog-actions catch-up__actions catch-up__actions--choices">
        <BusyButton type="button" className="dialog-secondary" disabled={pending} disabledReason={pending ? t("catchUp.marking") : null}
          onClick={() => setState((current) => keepUnread(current))}>{t("catchUp.keepUnread")}</BusyButton>
        <BusyButton type="button" className="dialog-primary" pending={pending} onClick={() => { void markRead(); }}>
          {pending ? t("catchUp.marking") : t("catchUp.markRead")}
        </BusyButton>
      </div>
    </Dialog>
  );
}

/**
 * Mark as unread in an open steward conversation's header. Once it lands the
 * conversation closes back to Messages (onMarked), since an open conversation
 * is read; a failure stays here and says why.
 */
export function MarkUnreadButton({ conversationId, onMarkUnread, onMarked, className, eligible = true, actionScope }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const active = useRef(true);
  const currentScope = useRef(actionScope);
  currentScope.current = actionScope;
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { setBusy(false); setProblem(null); }, [actionScope]);

  async function mark() {
    if (busy || !eligible) return;
    const scope = actionScope;
    setBusy(true);
    setProblem(null);
    try {
      const result = await onMarkUnread(conversationId);
      if (!active.current || currentScope.current !== scope) return;
      if (result === "nothing") setProblem("markUnread.nothing");
      else onMarked?.();
    } catch {
      if (active.current && currentScope.current === scope) setProblem("markUnread.failed");
    } finally {
      if (active.current && currentScope.current === scope) setBusy(false);
    }
  }

  if (!eligible && !busy && !problem) return null;
  return (
    <span className="mark-unread">
      {eligible || busy ? <BusyButton type="button" className={className || "inbox-head__action"} pending={busy} onClick={() => { void mark(); }}>
        {busy ? t("markUnread.marking") : t("markUnread.button")}
      </BusyButton> : null}
      {problem ? <span className="mark-unread__problem" role="alert">{t(problem)}</span> : null}
    </span>
  );
}
