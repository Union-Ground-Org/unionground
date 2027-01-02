import "./memberQaForum.css";
import { useOrganizationTranslator } from "../../lib/LanguageContext.jsx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { canAcceptQaAnswer, canAskQaQuestion, canFollowUpOnQa, canOfficialReplyOnQa, canVoteOnQa } from "./authorization.js";
import { QA_MAX_BODY_LENGTH, QA_MAX_TITLE_LENGTH, QA_MIN_BODY_LENGTH, QA_MIN_TITLE_LENGTH } from "./contract.js";
import { qaCountKey, qaQuestionStatusLabel, qaStatusLabel, qaText } from "./copy.js";
import { qaLengthHint, qaLengthMet } from "./lengthRule.js";
import { messageVisibilityCatalogue } from "../../lib/i18n/messageVisibility.js";
import { CaseTextLimit } from "../caseIntake/CaseTextLimit.jsx";
import { projectQaListItem } from "./store.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { useKeptSend } from "../../lib/keptSend.js";
import { useStepUpText } from "../../lib/stepUpText.js";
import { QaRemovalControl, QaRemovalNotice } from "./QaRemoval.jsx";
import { QaPostedAt } from "./QaPostedAt.jsx";
import { useLoneLastCard } from "../../lib/loneLastCard.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const buttonStyle = {
  minHeight: 48,
  minWidth: 48,
  padding: "0 16px",
  border: 0,
  borderRadius: 12,
  background: "var(--green, var(--primary))",
  color: "var(--primary-foreground, #fff)",
  font: "inherit",
  fontWeight: 800,
  cursor: "pointer",
};

// A held post button looks held, not full colour with a pointer.
// Held is the one disabled
// state of button.css, a quiet fill with a readable label and a soft line,
// not the flat mid-grey slab it was on the steward's Q&A queue.
export const blockedButton = {
  ...buttonStyle,
  background: "var(--muted)",
  color: "var(--sg-light-placeholder)",
  boxShadow: "inset 0 0 0 1px var(--sg-light-line)",
  cursor: "not-allowed",
};

// A field's unmet minimum, beside it and in its aria-describedby; not
// an alert, which would repeat per keystroke. The polite live region
// is always mounted and fills once, when typed text reaches the minimum; it
// has no status role, so a screen's own status notice stays the only one. It is
// a div: a kept question fills the title's and the body's line at once, and Orca
// says every live div but only the first of two live paragraphs.
export function LengthHint({ id, text, value, lang }) {
  return (
    <>
      {text && <p className="bevoice-composer__note" id={id}>{text}</p>}
      <div className="sr-only" aria-live="polite" aria-atomic="true" id={`${id}-met`}>{text || !value.trim() ? "" : qaLengthMet(lang)}</div>
    </>
  );
}

export function lengthProps(hint, id, value, others = "") {
  return {
    "aria-describedby": [hint ? id : value.trim() && `${id}-met`, others].filter(Boolean).join(" ") || undefined,
    "aria-invalid": (hint !== "" && value.trim() !== "") || undefined,
  };
}

// Before a member
// posts, under the who-reads line, the rights guide's "not legal advice" line
// and a link to its own words on retaliation. The caller passes onOpen only
// where the organization's rights guide holds that guide (United States
// organizations), so elsewhere nothing shows. Staff's official reply has none.
export function QaProtectionLine({ translate, onOpen }) {
  if (typeof onOpen !== "function") return null;
  return (
    <div className="qa-protection" data-qa-protection="">
      <p className="bevoice-composer__note">{translate("qaProtection.notLegalAdvice")}</p>
      <p className="bevoice-composer__note">
        <a href="/m/rights" onClick={(event) => { event.preventDefault(); onOpen(); }}>{translate("qaProtection.retaliationLink")}</a>
      </p>
    </div>
  );
}

function statusChip(lang, status) {
  return (
    <span className="cwk-chip qa-status" data-qa-status={status}>
      {status === "open" ? qaText(lang, "waiting") : qaQuestionStatusLabel(lang, status)}
    </span>
  );
}

function focusIsWithOpen(element, opener, loadingStatus) {
  return element === document.body || element === opener || element === loadingStatus;
}

export const qaTypedKey = (actor, questionId = null) => (questionId ? `qa-follow-up:${questionId}` : `qa-new:${actor?.chapterId || ""}`);

export function MemberQaForum({
  lang = "en",
  fern = false,
  actor,
  questions = [],
  selectedQuestion = null,
  state = "ready",
  error = null,
  voteRefusal = null,
  notice = null,
  noticeKey = 0,
  onSearch,
  onAsk,
  onOpen,
  onBack,
  onVote,
  onAccept,
  onFollowUp,
  onOfficialReply,
  onRetry,
  onArchive,
  onArchiveReply,
  onRemoveQuestion,
  onRemoveReply,
  archivePanel,
  onOpenRetaliationGuide = null,
  sendKeys = null,
}) {
  const translate = useOrganizationTranslator(lang);
  const t = (key, vars) => translate(`qa.${key}`, vars);
  // A lone last question spans its row.
  const loneLastRef = useLoneLastCard();
  // Kept out of qa.js: the native app reads that file, and its strings count
  // against the mobile catalogue budget (tests/mi1-member-qa-mobile-wiring).
  const audience = (messageVisibilityCatalogue[lang] || messageVisibilityCatalogue.en)["visibility.qa"];
  const [query, setQuery] = useState("");
  // Which notice stood when a person last searched, sorted or filtered: a newer
  // one means the list changed by itself.
  const [askedAt, setAskedAt] = useState(null);
  const [sort, setSort] = useState("newest");
  const [status, setStatus] = useState("all");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const activeQuestionId = selectedQuestion?.id ?? null;
  const [replyDraft, setReplyDraft] = useState(() => ({ questionId: activeQuestionId, body: "" }));
  // Treat a draft for another question as empty during render. The passive
  // cleanup below may run after the detail becomes interactive, so it must
  // never overwrite input that is already keyed to the current question.
  const activeReplyDraft = replyDraft.questionId === activeQuestionId ? replyDraft : null;
  const reply = activeReplyDraft?.body ?? "";
  const [working, setBusy] = useState(false);
  // Record 8435: the forum's writes share one synchronous lock, as they share
  // one busy state, so a second activation before busy commits is refused.
  const busyWriteRef = useRef(new Set());
  const [askOpen, setAskOpen] = useState(false);
  const [archiveConfirmation, setArchiveConfirmation] = useState(null);
  // The reply whose archive is waiting for its confirming press.
  const [replyArchiveConfirmation, setReplyArchiveConfirmation] = useState(null);
  const [askRefusal, setAskRefusal] = useState(null);
  // A menu press keeps the question and the reply being written, each with the
  // key it was sent under: sent again after a lost answer it is the same post
  // to the server (keptSend.js). An answer meant for an earlier visit reads
  // the page again.
  const keyOf = (operation) => sendKeys?.get(operation) ?? null;
  const keepKey = (operation, key) => { if (key) sendKeys?.set(operation, key); };
  const posted = (write) => async () => {
    let saved = false;
    const result = await write(() => { saved = true; });
    if (!saved && (result === false || result?.ok === false)) throw Object.assign(new Error("Not saved"), { refusal: result || null });
    return result;
  };
  const askSend = useKeptSend(onAsk ? "qa.ask" : null, {
    read: () => (title.trim() || body.trim() ? { title, body, open: askOpen, key: keyOf("ask") } : null),
    restore: (kept) => { setTitle(kept.title); setBody(kept.body); setAskOpen(kept.open); keepKey("ask", kept.key); },
    label: () => translate("qaProtection.leaveQuestion"),
    reset: () => { setTitle(""); setBody(""); setAskOpen(false); setAskRefusal(null); },
    same: (a, b) => a.title === b.title && a.body === b.body,
    ended: ({ saved, error }, value, elsewhere) => {
      if (!saved) { setAskRefusal(error.refusal?.message ?? (elsewhere ? t("writeUnconfirmed") : null)); return; }
      if (title === value.title && body === value.body) { setTitle(""); setBody(""); setAskOpen(false); }
      if (elsewhere) onRetry?.();
    },
  });
  // One box: an officer's official reply, or the member's own follow-up.
  const repliesOfficially = Boolean(onOfficialReply && selectedQuestion && canOfficialReplyOnQa(actor, selectedQuestion));
  const replyKey = `${repliesOfficially ? "official-reply" : "follow-up"}:${activeQuestionId}`;
  const replySend = useKeptSend((repliesOfficially || onFollowUp) && activeQuestionId ? `qa.reply:${activeQuestionId}` : null, {
    // A question somebody removed shows no box, so nobody could empty it.
    read: () => (reply.trim() && !selectedQuestion?.removedAt ? { questionId: activeQuestionId, body: reply, key: keyOf(replyKey) } : null),
    restore: ({ questionId, body: kept, key }) => { setReplyDraft({ questionId, body: kept }); keepKey(replyKey, key); },
    label: () => translate("qaProtection.leaveReply"),
    reset: () => setReplyDraft({ questionId: activeQuestionId, body: "" }),
    same: (a, b) => a.questionId === b.questionId && a.body === b.body,
    ended: ({ saved, error }, { questionId, body: sent }, elsewhere) => {
      setReplyDraft((current) => {
        if (current.questionId !== questionId || current.body !== sent) return current;
        return saved ? { questionId, body: "" } : { ...current, refusal: error.refusal?.message ?? (elsewhere ? t("writeUnconfirmed") : null) };
      });
      if (saved && elsewhere) onRetry?.();
    },
  });
  // MemberQaView's saves use the same two keys.
  useStepUpText(onAsk ? qaTypedKey(actor) : null, () => (title.trim() || body.trim() ? { title, body, open: askOpen } : null), (kept) => {
    setTitle(kept.title);
    setBody(kept.body);
    setAskOpen(kept.open);
  });
  useStepUpText(onFollowUp && activeQuestionId ? qaTypedKey(actor, activeQuestionId) : null, () => (reply.trim() ? reply : null),
    (kept) => setReplyDraft((current) => (current.questionId === activeQuestionId && current.body ? current : { questionId: activeQuestionId, body: kept })));
  const busy = working || askSend.waiting || replySend.waiting;
  const searchMounted = useRef(false);
  const searchInput = useRef(null);
  const detailHeading = useRef(null);
  const loadingStatus = useRef(null);
  const previousQuestionId = useRef(null);
  const pendingOpen = useRef(null);

  useLayoutEffect(() => {
    function rememberFocusMove(event) {
      const opening = pendingOpen.current;
      if (opening && !focusIsWithOpen(event.target, opening.opener, loadingStatus.current)) {
        opening.moved = true;
      }
    }
    document.addEventListener("focusin", rememberFocusMove);
    return () => document.removeEventListener("focusin", rememberFocusMove);
  }, []);

  useLayoutEffect(() => {
    const previous = previousQuestionId.current;
    const next = selectedQuestion?.id ?? null;
    previousQuestionId.current = next;
    if (state === "error") pendingOpen.current = null;
    if (next && next !== previous) {
      const opening = pendingOpen.current?.id === next ? pendingOpen.current : null;
      pendingOpen.current = null;
      // The list can unmount the control the member moved to, leaving body
      // focused. Check both the move during the read and the current focus.
      if (!opening?.moved && focusIsWithOpen(document.activeElement, opening?.opener, loadingStatus.current)) {
        detailHeading.current?.focus();
      }
    }
    if (!next && previous) searchInput.current?.focus();
  }, [selectedQuestion?.id, state]);

  useEffect(() => {
    // A draft belongs to one question. Never carry text into another
    // question after navigation or a stale-load recovery. If the member or
    // officer already typed for the new question, preserve that current-key
    // draft instead of letting delayed cleanup erase it.
    setReplyDraft((current) => current.questionId === activeQuestionId
      ? current
      : { questionId: activeQuestionId, body: "" });
  }, [activeQuestionId]);

  useEffect(() => {
    if (!searchMounted.current) {
      searchMounted.current = true;
      return undefined;
    }
    const timer = globalThis.setTimeout(() => {
      onSearch?.({ query, sort, status });
    }, 250);
    return () => globalThis.clearTimeout(timer);
  }, [onSearch, query, sort, status]);

  const titleHint = qaLengthHint(lang, title, QA_MIN_TITLE_LENGTH);
  const bodyHint = qaLengthHint(lang, body, QA_MIN_BODY_LENGTH);

  const filtered = useMemo(() => {
    // The server/store adapter owns search, status and ordering. Re-filtering
    // its projection here can erase legitimate matches found in official
    // reply bodies that are not present in the truncated list preview.
    return questions.map((question) => (
      question.preview ? question : projectQaListItem(question)
    ));
  }, [questions]);

  function run(action) {
    return runBusyWrite(busyWriteRef, "forum", () => runNow(action));
  }

  async function runNow(action) {
    setBusy(true);
    try {
      return await action();
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") {
    return <p ref={loadingStatus} className="qa-state" role="status">{t("loading")}</p>;
  }

  if (state === "error") {
    return (
      <section className="qa-state">
        <p role="alert">{error || t("unavailable")}</p>
        {onRetry && <button type="button" className="qa-control qa-control--primary" onClick={onRetry}>{t("retry")}</button>}
      </section>
    );
  }

  if (selectedQuestion) {
    if (selectedQuestion.removedAt) {
      return <article className="qa-forum qa-detail" data-qa-surface="detail">
        {onBack && <button type="button" className="qa-control" onClick={onBack}>{t("back")}</button>}
        <h1 ref={detailHeading} tabIndex="-1" className="qa-title qa-detail__title">{translate("qaRemoval.questionRemoved")}</h1>
        <div className="qa-detail__question"><QaRemovalNotice record={selectedQuestion} lang={lang} /></div>
      </article>;
    }
    const canOfficial = canOfficialReplyOnQa(actor, selectedQuestion);
    const canFollow = canFollowUpOnQa(actor) && selectedQuestion.authoredByMe === true;
    const canVote = canVoteOnQa(actor);
    const canArchive = onArchive && canAskQaQuestion(actor) && selectedQuestion.authoredByMe === true
      && selectedQuestion.chapterId === actor.chapterId && selectedQuestion.organizationId === actor.organizationId;
    const confirmingArchive = archiveConfirmation === selectedQuestion.id;
    const replyHint = qaLengthHint(lang, reply, QA_MIN_BODY_LENGTH);
    const replies = (selectedQuestion.replies ?? []).filter((item) => !item.deletedAt || (item.removedAt && item.authoredByMe));
    const refusal = voteRefusal?.questionId === selectedQuestion.id ? voteRefusal : null;
    const refusedVote = (kind, id) => canVote && onVote && refusal?.targetKind === kind && refusal.targetId === id;
    const questionVoteRefused = refusedVote("question", selectedQuestion.id);
    const topError = error || (!questionVoteRefused && !replies.some((item) => refusedVote("reply", item.id)) ? refusal?.message : null);

    return (
      <article className="qa-forum qa-detail" data-qa-surface="detail">
        {notice && <SpokenMessage key={noticeKey} className="bevoice-composer__note">{notice}</SpokenMessage>}
        {topError && <p className="bevoice-composer__note" role="alert">{topError}</p>}
        {onBack && (
          <button type="button" className="qa-control" onClick={() => { setArchiveConfirmation(null); setReplyArchiveConfirmation(null); onBack(); }}>{t("back")}</button>
        )}
        <div className="qa-detail__question">
          <header className={fern ? "qa-heading fern-help-hero" : "qa-heading"}>
            <h1 ref={detailHeading} tabIndex="-1" className="qa-title qa-detail__title">{selectedQuestion.title}</h1>
            <p className="qa-subtitle">{selectedQuestion.authorDisplayName}</p>
            <QaPostedAt value={selectedQuestion.createdAt} lang={lang} />
            {statusChip(lang, selectedQuestion.status)}
          </header>
          <p className="qa-detail__body">{selectedQuestion.body}</p>
          {canOfficial && onRemoveQuestion && <QaRemovalControl key={selectedQuestion.id} lang={lang} kind="question" pending={busy}
            onConfirm={(reason) => run(() => onRemoveQuestion({ questionId: selectedQuestion.id, reason }))} />}
          <div className="qa-actions">
            {canVote && onVote && (
              <BusyButton
                type="button"
                className="qa-control"
                aria-pressed={selectedQuestion.votedByMe === true}
                pending={busy}
                onClick={() => run(() => onVote({ targetKind: "question", targetId: selectedQuestion.id, voted: selectedQuestion.votedByMe !== true }))}
              >
                {selectedQuestion.votedByMe ? t("upvoted") : t("upvote")} · {t(qaCountKey("votes", selectedQuestion.upvoteCount), { count: selectedQuestion.upvoteCount ?? 0 })}
              </BusyButton>
            )}
            {canArchive && (
              <BusyButton
                type="button"
                className="qa-control"
                pending={busy}
                aria-describedby={confirmingArchive ? "qa-archive-explanation" : undefined}
                onClick={() => {
                  if (confirmingArchive) {
                    run(async () => {
                      if (await onArchive(selectedQuestion.id)) setArchiveConfirmation(null);
                    });
                  } else {
                    setArchiveConfirmation(selectedQuestion.id);
                  }
                }}
              >
                {translate(confirmingArchive ? "qaArchive.confirm" : "qaArchive.archive")}
              </BusyButton>
            )}
            {canArchive && confirmingArchive && (
              <BusyButton type="button" className="qa-control" pending={busy} onClick={() => setArchiveConfirmation(null)}>
                {t("cancel")}
              </BusyButton>
            )}
          </div>
          {canArchive && confirmingArchive && (
            <p className="bevoice-composer__note" id="qa-archive-explanation">{translate("qaArchive.explanation")}</p>
          )}
          {questionVoteRefused && <p className="bevoice-composer__note" role="alert">{refusal.message}</p>}
        </div>
        <ol className="qa-results">
          {replies.map((item) => item.removedAt ? (
            <li key={item.id} className="qa-detail__reply"><QaRemovalNotice record={item} lang={lang} /></li>
          ) : (
            <li key={item.id} className="qa-detail__reply" data-qa-reply-kind={item.kind}>
              <div>
                <p>{item.body}</p>
                <small>
                  {item.kind === "official" ? t("official") : t("followUp")}
                  {item.accepted ? ` · ${t("accepted")}` : ""}
                  {` · ${item.authorDisplayName}`}
                </small>
                <QaPostedAt value={item.createdAt} lang={lang} />
              </div>
              <div>
                <div className="qa-actions">
                  {canOfficial && onRemoveReply && <QaRemovalControl key={item.id} lang={lang} kind="reply" pending={busy}
                    onConfirm={(reason) => run(() => onRemoveReply({ replyId: item.id, reason }))} />}
                  {canVote && onVote && (
                    <BusyButton
                      type="button"
                      className="qa-control"
                      aria-pressed={item.votedByMe === true}
                      pending={busy}
                      onClick={() => run(() => onVote({ targetKind: "reply", targetId: item.id, voted: item.votedByMe !== true }))}
                    >
                      {item.votedByMe ? t("upvoted") : t("upvote")}
                    </BusyButton>
                  )}
                  {onArchiveReply && item.authoredByMe === true && (
                    <BusyButton
                      type="button"
                      className="qa-control"
                      pending={busy}
                      aria-describedby={replyArchiveConfirmation === item.id ? `qa-reply-archive-explanation-${item.id}` : undefined}
                      onClick={() => {
                        if (replyArchiveConfirmation === item.id) {
                          run(async () => {
                            if (await onArchiveReply(item.id)) setReplyArchiveConfirmation(null);
                          });
                        } else {
                          setReplyArchiveConfirmation(item.id);
                        }
                      }}
                    >
                      {translate(replyArchiveConfirmation === item.id ? "qaReplyArchive.confirm" : "qaReplyArchive.archive")}
                    </BusyButton>
                  )}
                  {onArchiveReply && item.authoredByMe === true && replyArchiveConfirmation === item.id && (
                    <BusyButton type="button" className="qa-control" pending={busy} onClick={() => setReplyArchiveConfirmation(null)}>
                      {t("cancel")}
                    </BusyButton>
                  )}
                  {item.kind === "official" && canAcceptQaAnswer(actor, selectedQuestion) && onAccept && (
                    <BusyButton
                      type="button"
                      className="qa-control qa-control--primary"
                      pending={busy}
                      onClick={() => run(() => onAccept({ questionId: selectedQuestion.id, replyId: item.id, accepted: item.accepted !== true }))}
                    >
                      {item.accepted ? t("unaccept") : t("accept")}
                    </BusyButton>
                  )}
                </div>
                {onArchiveReply && item.authoredByMe === true && replyArchiveConfirmation === item.id && (
                  <p className="bevoice-composer__note" id={`qa-reply-archive-explanation-${item.id}`}>{translate("qaReplyArchive.explanation")}</p>
                )}
                {refusedVote("reply", item.id) && <p className="bevoice-composer__note" role="alert">{refusal.message}</p>}
              </div>
            </li>
          ))}
        </ol>
        {repliesOfficially ? (
          <form
            className="qa-compose"
            onSubmit={(event) => {
              event.preventDefault();
              const text = reply.trim();
              if (!text) return;
              run(async () => {
                setReplyDraft((current) => ({ ...current, refusal: null }));
                await replySend.send({ questionId: activeQuestionId, body: reply }, posted((saved) => onOfficialReply({ questionId: selectedQuestion.id, body: text }, saved)));
              });
            }}
          >
            <label htmlFor="qa-official-reply">{t("replyOfficial")}</label>
            <p className="bevoice-composer__note" id="qa-official-reply-audience">{audience}</p>
            <textarea
              id="qa-official-reply"
              {...lengthProps(replyHint, "qa-official-reply-length", reply, "qa-official-reply-audience")}
              className="qa-field"
              rows={3}
              maxLength={QA_MAX_BODY_LENGTH}
              value={reply}
              onChange={(event) => setReplyDraft({ questionId: activeQuestionId, body: event.target.value })}
              placeholder={t("replyPlaceholder")}
            />
            <LengthHint id="qa-official-reply-length" text={replyHint} value={reply} lang={lang} />
            {/* blocked-control: LengthHint above shows how many characters the reply needs. */}
            <BusyButton type="submit" className="qa-control qa-control--primary" pending={busy} aria-describedby={replyHint ? "qa-official-reply-length" : undefined} disabled={Boolean(replyHint)}>
              {busy ? t("sending") : t("sendReply")}
            </BusyButton>
            {activeReplyDraft?.refusal && <p role="alert" className="composer-not-sent">{activeReplyDraft.refusal}</p>}
          </form>
        ) : canFollow && onFollowUp ? (
          <form
            className="qa-compose"
            onSubmit={(event) => {
              event.preventDefault();
              const text = reply.trim();
              if (!text) return;
              run(async () => {
                setReplyDraft((current) => ({ ...current, refusal: null }));
                await replySend.send({ questionId: activeQuestionId, body: reply }, posted((saved) => onFollowUp({ questionId: selectedQuestion.id, body: text }, saved)));
              });
            }}
          >
            <label htmlFor="qa-follow-up">{t("replyFollowUp")}</label>
            <p className="bevoice-composer__note">{t("memberCannotOfficial")}</p>
            <p className="bevoice-composer__note" id="qa-follow-up-audience">{audience}</p>
            <QaProtectionLine translate={translate} onOpen={onOpenRetaliationGuide} />
            <textarea
              id="qa-follow-up"
              {...lengthProps(replyHint, "qa-follow-up-length", reply, "qa-follow-up-audience")}
              className="qa-field"
              rows={3}
              maxLength={QA_MAX_BODY_LENGTH}
              value={reply}
              onChange={(event) => setReplyDraft({ questionId: activeQuestionId, body: event.target.value })}
              placeholder={t("followUpPlaceholder")}
            />
            <LengthHint id="qa-follow-up-length" text={replyHint} value={reply} lang={lang} />
            {/* blocked-control: LengthHint above shows how many characters the reply needs. */}
            <BusyButton type="submit" className="qa-control qa-control--primary" pending={busy} aria-describedby={replyHint ? "qa-follow-up-length" : undefined} disabled={Boolean(replyHint)}>
              {busy ? t("sending") : t("sendReply")}
            </BusyButton>
            {activeReplyDraft?.refusal && <p role="alert" className="composer-not-sent">{activeReplyDraft.refusal}</p>}
          </form>
        ) : (
          <p className="bevoice-composer__note">{t("memberCannotOfficial")}</p>
        )}
      </article>
    );
  }

  const resultCountKey = fern ? qaCountKey("results", filtered.length) : "results";
  // The count answers a search or a filter. After a saved change it moves beside
  // the notice, and Orca may say only one of the two.
  const asked = askedAt === noticeKey;
  const listStatus = <p className={fern && filtered.length ? "fern-help-figure" : "sr-only"} aria-live={asked ? "polite" : undefined} aria-atomic={asked ? "true" : undefined}>{t(resultCountKey, { count: filtered.length })}</p>;
  return (
    <section className="qa-forum" data-qa-surface="list">
      <header className={fern ? "qa-heading fern-help-hero" : "qa-heading"}>
        <h1 className="qa-title">{t("title")}</h1>
        <p className="qa-subtitle">{t("sub")}</p>
        {fern && listStatus}
      </header>
      {notice && <SpokenMessage key={noticeKey} className="bevoice-composer__note">{notice}</SpokenMessage>}
      {error && <p className="bevoice-composer__note" role="alert">{error}</p>}
      <div className="qa-search">
        <div className="qa-search__search">
          <label htmlFor="qa-search">{t("searchLabel")}</label>
          <span className="qa-field__hint" aria-hidden="true">{t("searchPlaceholder")}</span>
          <input
            ref={searchInput}
            id="qa-search"
            type="search"
            maxLength={120}
            className="qa-field"
            value={query}
            placeholder={t("searchPlaceholder")}
            onChange={(event) => {
              setAskedAt(noticeKey);
              setQuery(event.target.value);
            }}
          />
        </div>
        <div className="qa-search__sort">
          <label htmlFor="qa-sort">{t("sortLabel")}</label>
          <select
            id="qa-sort"
            className="qa-field"
            value={sort}
            onChange={(event) => {
              setAskedAt(noticeKey);
              setSort(event.target.value);
            }}
          >
            <option value="newest">{t("sortNewest")}</option>
            <option value="votes">{t("sortVotes")}</option>
            <option value="unanswered">{t("sortUnanswered")}</option>
          </select>
        </div>
        <div className="qa-search__statuses" role="group" aria-label={t("statusAll")}>
          {["all", "open", "replied", "accepted"].map((value) => (
            <button
              key={value}
              type="button"
              className="qa-control"
              aria-pressed={status === value}
              onClick={() => {
                setAskedAt(noticeKey);
                setStatus(value);
              }}
            >
              {value === "all" ? t("statusAll") : qaStatusLabel(lang, value)}
            </button>
          ))}
        </div>
      </div>
      {archivePanel}
      {!fern && listStatus}
      {canAskQaQuestion(actor) && onAsk && (
        askOpen ? (
          <form
            className="qa-compose"
            onSubmit={(event) => {
              event.preventDefault();
              run(async () => {
                setAskRefusal(null);
                await askSend.send({ title, body }, posted((saved) => onAsk({ title, body }, saved)));
              });
            }}
          >
            <h2>{t("askTitle")}</h2>
            <label htmlFor="qa-title">{t("titleLabel")}</label>
            <span className="qa-field__hint" aria-hidden="true">{t("titlePlaceholder")}</span>
            <input
              id="qa-title"
              className="qa-field"
              maxLength={QA_MAX_TITLE_LENGTH}
              minLength={QA_MIN_TITLE_LENGTH}
              {...lengthProps(titleHint, "qa-title-length", title, "qa-title-max")}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("titlePlaceholder")}
              required
            />
            <LengthHint id="qa-title-length" text={titleHint} value={title} lang={lang} />
            <CaseTextLimit id="qa-title-max" className="bevoice-composer__note" lang={lang} count={title.length} max={QA_MAX_TITLE_LENGTH} pasteHint />
            <label htmlFor="qa-body">{t("bodyLabel")}</label>
            <p className="bevoice-composer__note" id="qa-body-audience">{audience}</p>
            <QaProtectionLine translate={translate} onOpen={onOpenRetaliationGuide} />
            <textarea
              id="qa-body"
              {...lengthProps(bodyHint, "qa-body-length", body, "qa-body-audience")}
              className="qa-field"
              rows={4}
              maxLength={QA_MAX_BODY_LENGTH}
              minLength={QA_MIN_BODY_LENGTH}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder={t("bodyPlaceholder")}
              required
            />
            <LengthHint id="qa-body-length" text={bodyHint} value={body} lang={lang} />
            <div className="qa-actions">
              <button type="button" className="qa-control" onClick={() => { setAskRefusal(null); setAskOpen(false); }}>{t("cancel")}</button>
              {/* blocked-control: the title and body LengthHints state their unmet minimums. */}
              <BusyButton type="submit" className="qa-control qa-control--primary" pending={busy} aria-describedby={[titleHint && "qa-title-length", bodyHint && "qa-body-length"].filter(Boolean).join(" ") || undefined} disabled={Boolean(titleHint || bodyHint)}>
                {busy ? t("posting") : t("post")}
              </BusyButton>
            </div>
            {askRefusal && <p role="alert" className="composer-not-sent">{askRefusal}</p>}
          </form>
        ) : (
          <button type="button" className="qa-control qa-control--primary" onClick={() => setAskOpen(true)}>{t("askTitle")}</button>
        )
      )}
      {filtered.length === 0 ? (
        <p className="qa-state">{questions.length === 0 ? t("empty") : t("noneMatch")}</p>
      ) : (
        <div className="qa-results" ref={loneLastRef}>
          {filtered.map((question) => (
            <article className="qa-result" key={question.id}>
              {question.removedAt ? <div className="qa-detail__question"><QaRemovalNotice record={question} lang={lang} /></div> : <button
                type="button"
                className="qa-result__open"
                onClick={(event) => {
                  const opener = event.currentTarget;
                  pendingOpen.current = {
                    id: question.id, opener,
                    moved: !focusIsWithOpen(document.activeElement, opener, loadingStatus.current),
                  };
                  onOpen?.(question.id);
                }}
              >
                <strong>{question.title}</strong>
                <span className="qa-result__preview">{question.preview}</span>
                <QaPostedAt value={question.createdAt} lang={lang} />
                <small>
                  {statusChip(lang, question.status)}
                  {` · ${t(qaCountKey("votes", question.upvoteCount), { count: question.upvoteCount ?? 0 })}`}
                  {` · ${t(qaCountKey("replies", question.replyCount), { count: question.replyCount ?? 0 })}`}
                </small>
              </button>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
