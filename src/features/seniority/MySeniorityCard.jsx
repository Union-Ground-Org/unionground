// A member's
// own seniority entry, with a way to question it.
// and, for each chapter they belong to that keeps a list or runs
// bids, the chapter's seniority list in order and its bid rounds, so a member
// can see where they stand and who was given what they asked for, and why.
// Names show as the organization chose; the server decides what shows when.
// Shown only when there is something to show, so members of a chapter
// without a list see no empty card.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyTextarea } from "../../components/BusyControls.jsx";
import { useWorkspace, workspaceHref } from "../../components/WorkspacePages.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useGroupTimeZone, useViewerTimeZone } from "../../lib/groupTimeZones.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { formatCalendarDay, formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { formatReaderMoment, readOnBothClocks } from "../../lib/i18n/readerMoment.js";
import { sameBidChoice } from "./api.js";
import "../../lib/i18n/features/seniorityStrings.js";
import "./seniority.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// get_my_seniority's refusal (no organization) hides the card, as before.
const SENIORITY_REFUSAL_CODES = new Set(["42501"]);

const plural = (t, key, count) => t(`${key}.${count === 1 ? "one" : "other"}`, { count });
const day = (value, lang) => formatCalendarDay(value, lang) || value;

function SeniorityLink({ view, path, children, entryId }) {
  const workspace = useWorkspace();
  return <a className="dialog-secondary" href={workspaceHref(path)} onClick={(event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const entry = entryId && document.getElementById(entryId);
    if (entry) {
      event.preventDefault();
      entry.focus();
    } else if (workspace?.open) {
      event.preventDefault();
      workspace.open(path, view);
    }
  }}>{children}</a>;
}

function SeniorityRule() {
  const { t } = useLang();
  return <>
    <p>{t("seniority.contractRule")}</p>
    <div className="seniority-form__actions">
      <SeniorityLink view="rights" path="/m/rights">{t("nav.knowRights")}</SeniorityLink>
    </div>
  </>;
}

function QuestionForm({ entry, api, onSent }) {
  const { t } = useLang();
  const id = useId();
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState(null);
  // Record #9891 (audit W5-11): the send shows it is busy and cannot go twice
  // (the ref refuses a second submit before React paints the busy state), and
  // an empty press says what is missing instead of doing nothing.
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  return <form onSubmit={async (event) => {
    event.preventDefault();
    if (sendingRef.current) return;
    if (!note.trim()) {
      setNotice({ role: "alert", text: t("seniority.myQuestionEmpty") });
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setNotice(null);
    try {
      await api.question(entry.id, note.trim());
      setNote("");
      setNotice({ role: "status", text: t("seniority.myQuestionSent") });
      onSent();
    } catch {
      setNotice({ role: "alert", text: t("seniority.myQuestionError") });
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }}>
    <label htmlFor={id}>{t("seniority.myQuestionLabel")}</label>
    <BusyTextarea id={id} rows={2} maxLength={1000} value={note} pending={sending} onChange={(event) => setNote(event.target.value)} />
    <BusyButton type="submit" className="dialog-secondary" pending={sending}>{t("seniority.myQuestionSend")}</BusyButton>
    {notice && <p role={notice.role}>{notice.text}</p>}
  </form>;
}

// A place on the list: "4", or "4 (tied)" when others share the date.
function Place({ place, tied }) {
  const { t } = useLang();
  if (!Number.isInteger(place)) return <>{t("seniority.boardNotOnList")}</>;
  return <>{tied ? t("seniority.boardPlaceTied", { place }) : t("seniority.boardPlace", { place })}</>;
}

const mergeListPage = (items, page) => [...(items ?? []), ...(Array.isArray(page?.items) ? page.items : [])];
const mergeRoundPage = (items, page) => [...(items ?? []), ...(Array.isArray(page?.windows) ? page.windows : [])];

// One read at a time per list; only the newest settles it.
function usePaged(read) {
  const [state, setState] = useState({ phase: "loading", page: null, items: [], failed: false });
  const ticket = useRef(0);
  const load = useCallback((cursor = null, merge = null) => {
    const mine = ++ticket.current;
    if (!cursor) setState((current) => ({ ...current, failed: false }));
    return Promise.resolve().then(() => read(cursor)).then((page) => {
      if (mine !== ticket.current) return;
      setState((current) => ({ phase: "ready", page, items: cursor ? merge(current.items, page) : merge(null, page), failed: false, moreFailed: false }));
    }, () => {
      if (mine !== ticket.current) return;
      setState((current) => (cursor ? { ...current, moreFailed: true } : { ...current, phase: current.page ? "ready" : "error", failed: true }));
    });
  }, [read]);
  return [state, load];
}

function ListSection({ api, chapterId }) {
  const { t, lang } = useLang();
  const id = useId();
  const read = useCallback((cursor) => api.chapterList(chapterId, cursor), [api, chapterId]);
  const [state, load] = usePaged(read);
  const merge = mergeListPage;
  useEffect(() => { load(null, mergeListPage); }, [load]);
  const page = state.page;
  const names = page?.nameStyle !== "none";
  return <section aria-labelledby={`${id}-title`} className="my-seniority__list">
    <h4 id={`${id}-title`}>{t("seniority.boardListTitle")}</h4>
    {state.phase === "loading" && <p role="status">{t("seniority.loading")}</p>}
    {state.failed && <div role="alert"><p>{t("seniority.boardListFailed")}</p>
      <button type="button" className="dialog-secondary" onClick={() => load(null, merge)}>{t("seniority.retry")}</button></div>}
    {page && (page.me
      ? <p><strong>{page.me.tied
        ? t("seniority.boardYouTied", { place: page.me.place, total: page.total })
        : t("seniority.boardYou", { place: page.me.place, total: page.total })}</strong> {t("seniority.boardYourDate", { date: day(page.me.seniorityDate, lang) })}</p>
      : <p>{t("seniority.boardYouMissing")}</p>)}
    {page && state.items.length === 0 && <p>{t("seniority.boardListEmpty")}</p>}
    {state.items.length > 0 && <div className="seniority-scroll" role="region" tabIndex={0} aria-label={t("seniority.tableRegion", { title: t("seniority.boardListTitle") })}><table className="seniority-table">
      <thead><tr>
        <th scope="col">{t("seniority.colPosition")}</th>
        {names && <th scope="col">{t("seniority.colName")}</th>}
        <th scope="col">{t("seniority.colDate")}</th>
        <th scope="col">{t("seniority.colClassification")}</th>
      </tr></thead>
      <tbody>{state.items.map((row) => <tr key={row.key} aria-current={row.isMe ? "true" : undefined} className={row.isMe ? "my-seniority__me" : undefined}>
        <td><Place place={row.place} tied={row.tied} /></td>
        {names && <td>{row.isMe ? t("seniority.boardYouName", { name: row.name }) : row.name}</td>}
        <td>{day(row.seniorityDate, lang)}{!names && row.isMe ? ` · ${t("seniority.boardYouShort")}` : ""}</td>
        <td>{row.classification ?? ""}</td>
      </tr>)}</tbody>
    </table></div>}
    {page?.nextCursor && <button type="button" className="dialog-secondary" onClick={() => load(page.nextCursor, merge)}>{t("seniority.showMore")}</button>}
    {state.moreFailed && <p role="alert">{t("seniority.entriesMoreError")}</p>}
    <p>{t("seniority.boardTieRule")}</p>
  </section>;
}

// A round is its chapter's: every moment of it reads on the reader's clock, with
// the chapter's beside it when the two differ.
function roundStatus(t, round, now, when) {
  if (round.status === "cancelled") return t("seniority.boardRoundCancelled");
  if (round.status === "awarded") return round.postedAt ? t("seniority.boardRoundPosted", { when: when(round.postedAt) }) : t("seniority.boardRoundPostedUndated");
  if (now < Date.parse(round.opensAt)) return t("seniority.boardRoundOpens", { when: when(round.opensAt) });
  if (now < Date.parse(round.closesAt)) return t("seniority.boardRoundOpen", { when: when(round.closesAt) });
  return t("seniority.boardRoundClosed", { when: when(round.closesAt) });
}

function AwardNotes({ bid, when }) {
  const { t } = useLang();
  return <>
    {bid.awardReason ? <p>{t("seniority.boardReason", { reason: bid.awardReason })}</p> : null}
    {bid.correctedAt ? <p>{t(bid.postedAward ? "seniority.boardCorrected" : "seniority.boardCorrectedFromNone", { when: when(bid.correctedAt), posted: bid.postedAward ?? "" })}</p> : null}
    {bid.passedOver > 0 && !bid.awardReason ? <p>{plural(t, "seniority.boardPassedOverNoReason", bid.passedOver)}</p> : null}
  </>;
}

// What happened to the member's own bid, in plain words.
function MyBidOutcome({ round, entryId, when }) {
  const { t } = useLang();
  const mine = round.mine;
  if (!mine) return null;
  const posted = round.status === "awarded";
  const gotChoice = mine.award && sameBidChoice(mine.award, mine.choice);
  const winners = (Array.isArray(mine.choiceWentTo) ? mine.choiceWentTo : []).filter((winner) => !winner.isMe);
  // At most 20 winners are named, lower-placed
  // ones first; say how many more there are, and that they are all higher on
  // the list than the member only when every unnamed winner strictly is (a
  // tie, or two members off the list, is neither higher nor lower).
  const named = Array.isArray(mine.choiceWentTo) ? mine.choiceWentTo : [];
  const moreWinners = Number.isInteger(mine.choiceWentToCount) ? Math.max(0, mine.choiceWentToCount - named.length) : 0;
  const namedAbove = named.filter((winner) => !winner.isMe && Number.isInteger(winner.place)
    && (!Number.isInteger(mine.place) || winner.place < mine.place)).length;
  const allMoreAbove = Number.isInteger(mine.choiceWentToAboveCount) && mine.choiceWentToAboveCount - namedAbove >= moreWinners;
  // seniority.boardChoiceWentToMore.{one,other} or seniority.boardChoiceWentToMoreAbove.{one,other}.
  const moreKey = `seniority.boardChoiceWentToMore${allMoreAbove ? "Above" : ""}.${moreWinners === 1 ? "one" : "other"}`;
  // Where the winner stands against the member: lower (no place while the
  // member has one, or a later place), tied (the same place, so the same
  // date), higher, or not comparable (neither is on the list).
  const standing = (winner) => {
    const mineListed = Number.isInteger(mine.place);
    const theirsListed = Number.isInteger(winner.place);
    if (mineListed && (!theirsListed || winner.place > mine.place)) return "below";
    if (mineListed && winner.place === mine.place) return "tied";
    if (theirsListed) return "above";
    return "unlisted";
  };
  return <div className="my-seniority__mine">
    <p><strong>{t("seniority.boardYouBid", { choice: mine.choice })}</strong></p>
    {!posted && round.status !== "cancelled" && <p>{t("seniority.boardNotPostedYet")}</p>}
    {posted && gotChoice && <p>{t("seniority.boardYouGotChoice", { award: mine.award })}</p>}
    {posted && mine.award && !gotChoice && <p>{t("seniority.boardYouGotOther", { award: mine.award })}</p>}
    {posted && !mine.award && <p>{t("seniority.boardYouGotNothing")}</p>}
    {posted && mine.award && <AwardNotes bid={mine} when={when} />}
    {posted && !gotChoice && winners.length === 0 && <p>{t("seniority.boardChoiceToNobody", { choice: mine.choice })}</p>}
    {posted && !gotChoice && winners.map((winner, index) => <p key={index}>
      {t(winner.name ? "seniority.boardChoiceWentTo" : "seniority.boardChoiceWentToUnnamed", { choice: mine.choice, name: winner.name ?? "" })}{" "}
      ({Number.isInteger(winner.place) ? t(winner.tied ? "seniority.boardPlaceTiedShort" : "seniority.boardPlace", { place: winner.place }) : t("seniority.boardNotOnList")}).{" "}
      {standing(winner) === "below"
        ? (winner.awardReason ? t("seniority.boardBelowYouReason", { reason: winner.awardReason }) : t("seniority.boardBelowYouNoReason"))
        : standing(winner) === "tied" ? t("seniority.boardTiedWithYou")
          : standing(winner) === "above" ? t("seniority.boardAboveYou") : null}
    </p>)}
    {posted && !gotChoice && moreWinners > 0 && <p>{t(moreKey, { count: moreWinners, choice: mine.choice })}</p>}
    {posted && !gotChoice && <>
      <p>{t("seniority.nextSteps")}</p>
      <p>{t("seniority.checkEntry")}</p>
      <div className="seniority-form__actions">
        <SeniorityLink view="messages" path="/m/messages">{t("nav.messages")}</SeniorityLink>
        <SeniorityLink view="cases" path="/m/cases">{t("nav.myCases")}</SeniorityLink>
        <SeniorityLink view="settings" path="/m/settings/profile" entryId={entryId}>{t("seniority.myTitle")}</SeniorityLink>
      </div>
    </>}
  </div>;
}

function RoundCard({ api, chapterId, round, resultsShown, nameStyle, now, heading: Heading = "h5", entryId }) {
  const { t, lang } = useLang();
  const zone = useGroupTimeZone({ chapterId });
  const viewerZone = useViewerTimeZone();
  const when = (value) => formatReaderMoment(value, lang, viewerZone, zone);
  const posted = round.status === "awarded";
  const names = nameStyle !== "none";
  // A round arrives with its 500 most senior bids;
  // Show more bids reads the rest in the same order.
  const [more, setMore] = useState({ bids: [], failed: false, reading: false });
  const first = Array.isArray(round.bids) ? round.bids : [];
  const bids = [...first, ...more.bids.filter((bid) => !first.some((shown) => shown.key === bid.key))];
  const hasMore = round.bidsVisible && Number.isInteger(round.bidCount) && round.bidCount > bids.length;
  const readMore = () => {
    if (more.reading || !api?.chapterBidPage) return;
    setMore((current) => ({ ...current, reading: true, failed: false }));
    Promise.resolve().then(() => api.chapterBidPage(round.id, bids.length, 100)).then(
      (page) => setMore((current) => ({ bids: [...current.bids, ...(Array.isArray(page?.bids) ? page.bids : [])], failed: false, reading: false })),
      () => setMore((current) => ({ ...current, failed: true, reading: false })));
  };
  // A posted or cancelled round keeps the member's own result in view
  // and folds the round's whole table behind one summary.
  const folded = round.status === "awarded" || round.status === "cancelled";
  const roster = <>
    {hasMore && <SpokenMessage>{t("seniority.bidsShown", { shown: bids.length, count: round.bidCount })}</SpokenMessage>}
    <div className="seniority-scroll" role="region" tabIndex={0} aria-label={t("seniority.tableRegion", { title: round.subject })}><table className="seniority-table">
      <thead><tr>
        <th scope="col">{t("seniority.colPosition")}</th>
        {names && <th scope="col">{t("seniority.colName")}</th>}
        <th scope="col">{t("seniority.boardColBid")}</th>
        <th scope="col">{t("seniority.boardColAward")}</th>
      </tr></thead>
      <tbody>{bids.map((bid) => <tr key={bid.key} aria-current={bid.isMe ? "true" : undefined} className={bid.isMe ? "my-seniority__me" : undefined}>
        <td><Place place={bid.place} tied={bid.tied} /></td>
        {names && <td>{bid.isMe ? t("seniority.boardYouName", { name: bid.name }) : bid.name}</td>}
        <td>{bid.choice}{!names && bid.isMe ? ` · ${t("seniority.boardYouShort")}` : ""}</td>
        <td>{posted ? (bid.award || t("seniority.boardNoAward")) : t("seniority.boardAwardPending")}{posted && <AwardNotes bid={bid} when={when} />}</td>
      </tr>)}</tbody>
    </table></div>
    {hasMore && <BusyButton type="button" className="dialog-secondary" pending={more.reading} onClick={readMore}>{t("seniority.bidsMore")}</BusyButton>}
    {more.failed && <p role="alert">{t("seniority.bidsMoreError")}</p>}
  </>;
  return <article className="my-seniority__round" data-status={round.status}>
    <Heading>{round.subject}</Heading>
    <p>{roundStatus(t, round, now, when)} {readOnBothClocks((clock) => t("seniority.bidWindow", { opens: formatGroupMoment(round.opensAt, lang, clock), closes: formatGroupMoment(round.closesAt, lang, clock) }), viewerZone, zone)}</p>
    <MyBidOutcome round={round} entryId={entryId} when={when} />
    {!round.bidsVisible && round.status !== "cancelled" && <p>{t(resultsShown === "while_open" ? "seniority.boardBidsAfterOpen" : "seniority.boardBidsAfterClose")}</p>}
    {round.bidsVisible && bids.length === 0 && <p>{t("seniority.bidNone")}</p>}
    {round.bidsVisible && bids.length > 0 && (folded
      ? <details className="my-seniority__fold"><summary>{plural(t, "seniority.bidRoundBids", Number.isInteger(round.bidCount) ? round.bidCount : bids.length)}</summary>{roster}</details>
      : roster)}
  </article>;
}

function BidsBoard({ api, chapterId, now, entryId }) {
  const { t } = useLang();
  const id = useId();
  const read = useCallback((offset) => api.chapterBids(chapterId, offset ?? 0), [api, chapterId]);
  const [state, load] = usePaged(read);
  const merge = mergeRoundPage;
  useEffect(() => { load(null, mergeRoundPage); }, [load]);
  const page = state.page;
  if (state.phase === "ready" && !state.failed && state.items.length === 0) return null;
  return <section aria-labelledby={`${id}-title`} className="my-seniority__bids">
    <h4 id={`${id}-title`}>{t("seniority.boardBidsTitle")}</h4>
    {state.phase === "loading" && <p role="status">{t("seniority.boardBidsLoading")}</p>}
    {state.failed && <div role="alert"><p>{t("seniority.boardBidsFailed")}</p>
      <button type="button" className="dialog-secondary" onClick={() => load(null, merge)}>{t("seniority.retry")}</button></div>}
    {state.items.map((round) => <RoundCard key={round.id} api={api} chapterId={chapterId} round={round} resultsShown={page?.resultsShown} nameStyle={page?.nameStyle} now={now} entryId={entryId} />)}
    {Number.isInteger(page?.nextOffset) && <button type="button" className="dialog-secondary" onClick={() => load(page.nextOffset, merge)}>{t("seniority.showMore")}</button>}
    {state.moreFailed && <p role="alert">{t("seniority.bidWindowsMoreError")}</p>}
  </section>;
}

export function BidRoundNoticeCard({ api, noticeId, now = Date.now() }) {
  const { t } = useLang();
  const id = useId();
  const heading = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ phase: "loading" });
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    let current = true;
    const request = Promise.resolve().then(() => api.chapterBidNotice(noticeId));
    withLoadDeadline(request).then((page) => {
      if (!current) return;
      const round = page?.windows?.[0];
      setState(round ? { phase: "ready", page, round } : { phase: "unavailable" });
    }, (error) => {
      if (current) setState({ phase: SENIORITY_REFUSAL_CODES.has(String(error?.code ?? "")) ? "unavailable" : "error" });
    });
    return () => { current = false; };
  }, [api, noticeId, attempt]);
  const retry = () => {
    setState({ phase: "loading" });
    setAttempt((value) => value + 1);
  };
  return <section className="setin-card my-seniority" aria-labelledby={`${id}-title`}>
    <div className="setin-card__head">
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1}>{t("seniority.noticeTitle")}</h2>
    </div>
    {state.phase === "loading" && <p role="status">{t("seniority.boardBidsLoading")}</p>}
    {state.phase === "unavailable" && <p role="alert">{t("seniority.noticeUnavailable")}</p>}
    {state.phase === "error" && <div role="alert"><p>{t("seniority.boardBidsFailed")}</p>
      <button type="button" className="dialog-secondary" onClick={retry}>{t("seniority.retry")}</button></div>}
    {state.phase === "ready" && <>
      <SeniorityRule />
      <RoundCard api={api} chapterId={state.page.chapterId} round={state.round} resultsShown={state.page.resultsShown} nameStyle={state.page.nameStyle} now={now} heading="h3" />
    </>}
  </section>;
}

function ChapterBoard({ api, chapter, now, entryId }) {
  const { t } = useLang();
  const id = useId();
  return <section className="my-seniority__chapter" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t("seniority.boardChapterTitle", { chapter: chapter.chapterName })}</h3>
    <ListSection api={api} chapterId={chapter.chapterId} />
    <BidsBoard api={api} chapterId={chapter.chapterId} now={now} entryId={entryId} />
  </section>;
}

export function MySeniorityCard({ api, now = Date.now() }) {
  const { t, lang } = useLang();
  const id = useId();
  const [state, setState] = useState(null);
  const [pending, setPending] = useState(false);
  // Only the newest read (load, Try again, refresh after a question) writes.
  const ticket = useRef(0);
  const load = useCallback(() => {
    const current = ++ticket.current;
    setPending(true);
    Promise.resolve().then(() => api.mine())
      .then((value) => { if (current === ticket.current) setState({ entries: value?.entries ?? [], bids: value?.bids ?? [], chapters: value?.chapters ?? [], failed: false }); })
      // Record #9465 (W5-12): a failed read keeps what was shown and says so,
      // instead of hiding the card as if the member had no entry.
      .catch((error) => {
        if (current !== ticket.current) return;
        if (SENIORITY_REFUSAL_CODES.has(String(error?.code ?? ""))) setState({ entries: [], bids: [], chapters: [], failed: false });
        else setState((prev) => ({ entries: prev?.entries ?? [], bids: prev?.bids ?? [], chapters: prev?.chapters ?? [], failed: true }));
      })
      .finally(() => { if (current === ticket.current) setPending(false); });
  }, [api]);
  useEffect(() => { load(); return () => { ticket.current += 1; }; }, [load]);
  if (!state || (!state.failed && state.entries.length === 0 && state.bids.length === 0 && state.chapters.length === 0)) return null;
  // The open boards replace the one-line bid list for their chapters; it stays
  // for bids in a chapter the member can no longer open.
  const boardChapters = new Set(state.chapters.map((chapter) => chapter.chapterId));
  const entryIds = new Map(state.entries.map((entry, index) => [entry.chapterId, `${id}-entry-${index}`]));
  const otherBids = state.bids.filter((bid) => !bid.chapterId || !boardChapters.has(bid.chapterId));
  return <section className="setin-card my-seniority" aria-labelledby={`${id}-title`}>
    <div className="setin-card__head">
      <h2 id={`${id}-title`}>{t("seniority.myTitle")}</h2>
      <p>{t("seniority.myRule")}</p>
    </div>
    {state.failed && <div role="alert" className="my-seniority__failed">
      <p>{t("seniority.myLoadFailed")}</p>
      <BusyButton type="button" className="dialog-secondary" pending={pending} onClick={load}>{t("seniority.retry")}</BusyButton>
    </div>}
    <SeniorityRule />
    {state.entries.map((entry) => <div key={entry.id} id={entryIds.get(entry.chapterId)} tabIndex={-1} className="my-seniority__entry">
      <p><strong>{t("seniority.myEntry", { chapter: entry.chapterName, date: day(entry.seniorityDate, lang) })}</strong>{entry.classification ? ` · ${entry.classification}` : ""}</p>
      {entry.question?.status === "open" && <p>{t("seniority.questionOpen", { note: entry.question.note })}</p>}
      {entry.question?.status === "answered" && <p>{t("seniority.questionAnswered", { answer: entry.question.answer })}</p>}
      <QuestionForm entry={entry} api={api} onSent={load} />
    </div>)}
    {state.chapters.map((chapter) => <ChapterBoard key={chapter.chapterId} api={api} chapter={chapter} now={now} entryId={entryIds.get(chapter.chapterId)} />)}
    {otherBids.length > 0 && <>
      <h3>{t("seniority.myBids")}</h3>
      <ul className="seniority-rows">{otherBids.map((bid) => <li key={bid.id}>
        {t("seniority.myBid", { subject: bid.subject, choice: bid.choice })}
        {bid.award ? ` · ${t("seniority.awarded", { award: bid.award })}` : ""}
      </li>)}</ul>
    </>}
  </section>;
}
