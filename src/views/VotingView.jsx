import { useRoutedTab, RoutedTabLink } from "../components/WorkspacePages.jsx";
import { BallotRetaliationNote } from "../components/BallotRetaliationNote.jsx";
import { BallotReceiptsReadError, OrganizationSurveysReadError } from "../components/SnapshotReadError.jsx";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { FileText, MessageSquareText, Search, ShieldCheck } from "lucide-react";
import { Dialog } from "../components/Dialog.jsx";
import { ArrivalCount, ChartArrival, arriveAt } from "../components/ChartArrival.jsx";
import { RadioGroup } from "../components/RadioGroup.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { NoStewardNote } from "../components/NoStewardNote.jsx";
import { memberHasNoChapter, noStewardNamed } from "../lib/stewardConversations.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { createDraftSends } from "../features/messaging/draftSends.js";
import { OfficerRemovalSummary } from "../features/governance/OfficerRemovalEditor.jsx";
import { voiceAvailabilityLabel, votingOrganizationSurveys } from "../lib/voiceAvailability.js";
import { VotingOrganizationSurveys } from "../features/engagement/VotingOrganizationSurveys.jsx";
import { EarlierPollRounds } from "../features/voting/EarlierPollRounds.jsx";
import { groupPollRounds } from "../lib/pollRounds.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { FernHeadingText } from "../components/FernChrome.jsx";
import { FernBallotGrid } from "./FernBallotGrid.jsx";
import { VotesPage } from "../alt/takepart/VotesPage.jsx";
import { BallotNominations } from "../features/elections/BallotNominations.jsx";
import { BallotHistory } from "./BallotHistory.jsx";
import { PublishedPulseResults } from "./PublishedPulseResults.jsx";
import { missedQuorum, quorumTurnoutText } from "../lib/quorumTurnout.js";
import { Chip } from "../components/Chip.jsx";
import "./voting-past.css";
import "./votingTabMotion.css";
import { closedPollRecordedLine } from "../lib/pollRecordedCopy.js";
import { BusyButton } from "../components/BusyControls.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { ballotMaxSelections } from "../lib/campaignOptions.js";

// The Union Base prototype's Voting page ("Voice" in the member nav).
// Desktop mirrors pg.voting (tabbed Ballots / Past votes + info rail);
// phone mirrors mpg.voting (secret-ballot hero, surveys & polls, past
// results). Every ballot, pulse, receipt and quorum figure comes from the
// SAME plan items TodayView renders — one data shape, one vote flow: every
// cast goes through onPlanAction -> App's ChoiceDialog -> submit_ballot_vote,
// never a second submission path in this file.
//
// Vote-window states (prototype v:1 / v:c / v:0):
//   open    — at least one open ballot
//   closing — an open ballot carries a raw close timestamp within 2 hours
//             (the loader ships closes_at on ballot plan items; the countdown
//             reads item.closesAt ?? item.closes_at and shows a live clock
//             only inside that 2-hour band)
//   closed  — ballots exist but none are open (or none exist at all)
const CRUNCH_WINDOW_MS = 2 * 60 * 60 * 1000;
// setTimeout coerces delays above the 32-bit signed maximum to fire
// immediately, so a far-off close is waited out in slices of this size.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

function closesAtMs(item) {
  const raw = item?.closesAt ?? item?.closes_at ?? null;
  if (!raw) return null;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function countdownLabel(ms) {
  const clamped = Math.max(0, ms);
  const hours = Math.floor(clamped / 3600000);
  const minutes = String(Math.floor(clamped / 60000) % 60).padStart(2, "0");
  const seconds = String(Math.floor(clamped / 1000) % 60).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

function optionLabel(item, optionId) {
  return (item.options || []).find((option) => option.id === optionId)?.label || "";
}

function quorumPct(quorum) {
  if (!quorum?.quorumTarget) return 0;
  return Math.min(100, Math.round((quorum.totalVotes / quorum.quorumTarget) * 100));
}

// Published results (UB-VOTE-02): the loader attaches `results` only after a
// ballot closes — get_ballot_tally never emits per-option counts while voting
// is open — so a non-null array here is always safe to render. Percentages are
// of ballots cast (the option-count sum), not of quorum. On a ballot
// where each voter may choose several options the sum counts picks, so the
// percentages are of voters (the tally's totalVotes) instead.
function resultRows(results, voters = null) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const picks = results.reduce((sum, option) => sum + (option.votes || 0), 0);
  const cast = Number.isInteger(voters) && voters > 0 ? voters : picks;
  const top = Math.max(...results.map((option) => option.votes || 0));
  return results.map((option) => ({
    optionId: option.optionId,
    label: option.label,
    votes: option.votes || 0,
    pct: cast > 0 ? Math.round(((option.votes || 0) / cast) * 100) : 0,
    leading: cast > 0 && (option.votes || 0) === top,
  }));
}

// A closed ballot's result rows with one denominator everywhere they show
// (the Past votes list and the detail): voters on a ballot that lets each voter
// choose several options, ballots cast on a one-choice ballot.
function ballotResultRows(item) {
  return resultRows(item.results, ballotMaxSelections(item) > 1 ? item.quorum?.totalVotes ?? null : null);
}

// The one leading option of a closed ballot's published result, or null when
// there is none or the lead is tied (a tie must not crown the first-listed
// option:, finding 6).
function pastLeader(item) {
  const leaders = ballotResultRows(item)?.filter((row) => row.leading) ?? [];
  return leaders.length === 1 ? leaders[0] : null;
}

// The logo/role/bell/avatar chrome lives in the shell's global mobile top bar
// now, so the phone page opens with the prototype's own in-page title ("Voice",
// mpg.voting line 1) instead of a per-view ScreenHeader. Desktop keeps its
// richer .voting-ph header, which is likewise in-page.
export function VotingView({
  alt = false,
  onOpenHome = null,
  data,
  demo = false,
  sharedVoteNotice = null,
  desktop = false,
  onPlanAction,
  onMessageSteward,
  onSuggestPoll,
  stewardPresence = null,
  verifyReceipt = null,
  // REQ-UG-ELECTIONS-MINUTES-NOMINATIONS-FORMS-20261030: ballots
  // taking nominations, and for staff the way to the ballot tools.
  nominationsClient = null,
  // The signed-in session client for Past votes history. Null offline and
  // in the fixture demo, where no history read can run.
  ballotHistoryClient = null,
  onOpenCampaigns = null,
  campaignsSwitch = null,
  routeLocation = "",
  notificationOpenIntent = null,
  retrySnapshot = null,
  // Opens an organization survey where it is answered (Be heard).
  onOpenSurvey = null,
  // qaRetaliationGuideOpener's result, or null.
  onOpenRetaliationGuide = null,
}) {
  const { t, lang } = useLang();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const ballotsUnavailable = data.ballotReceiptsUnavailable === true;
  const planItems = useMemo(() => data.planItems ?? [], [data.planItems]);
  const ballots = useMemo(() => planItems.filter((item) => item.kind === "ballot"), [planItems]);
  const pulses = useMemo(() => planItems.filter((item) => item.kind === "pulse"), [planItems]);
  const pollById = useMemo(() => new Map(pulses.map((item) => [item.id, item])), [pulses]);
  // The quarterly check-in and the other organization surveys open to this
  // member, quarterly first. They are answered in Be heard. The
  // window is applied on every render, so the list and the header count read
  // the same clock (a survey past its close leaves both together).
  const organizationSurveys = votingOrganizationSurveys(data.organizationSurveys ?? []);
  // A failed read is said, with a retry, rather than looking like no surveys.
  const organizationSurveysError = data.organizationSurveysUnavailable === true;
  const openBallots = useMemo(() => ballots.filter((item) => !item.closed), [ballots]);
  // Newest first, by when each vote really ended (an early close included).
  const pastBallots = useMemo(() => ballots.filter((item) => Boolean(item.closed))
    .sort((a, b) => (Date.parse(b.endedAt ?? b.closesAt) || 0) - (Date.parse(a.endedAt ?? a.closesAt) || 0)), [ballots]);
  const primary = openBallots[0] ?? null;
  const extraOpen = openBallots.slice(1);
  // Voted state is receipt-derived only: choices are stored unlinkably
  // (20260808230000), so no ballot item carries a selectedOption and this
  // screen can never echo WHICH option a member picked — only that they voted.
  const primaryVoted = Boolean(primary && primary.receiptCode);
  const votedTitle = sharedVoteNotice || t("voting.votedTitle");

  // Countdown (prototype v:c). Ticks only while an open ballot carries a raw
  // close timestamp; without one the calm CLOSES chip renders instead.
  const crunchTarget = useMemo(() => {
    const stamps = openBallots.map(closesAtMs).filter((ms) => ms != null);
    return stamps.length ? Math.min(...stamps) : null;
  }, [openBallots]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // The per-second clock is what the crunch chip reads, so it may only run
  // while that chip is on screen: inside the 2-hour window and before the
  // close. A ballot closing next week arms a single wake-up timer instead of
  // 600k no-op re-renders, and the interval retires itself on the tick that
  // reaches the close.
  useEffect(() => {
    if (crunchTarget == null) return undefined;
    let tick;
    let wake;
    const arm = () => {
      const remaining = crunchTarget - Date.now();
      if (remaining <= 0) return;
      if (remaining > CRUNCH_WINDOW_MS) {
        wake = setTimeout(arm, Math.min(remaining - CRUNCH_WINDOW_MS, MAX_TIMEOUT_MS));
        return;
      }
      setNowMs(Date.now());
      tick = setInterval(() => {
        const now = Date.now();
        setNowMs(now);
        if (crunchTarget - now <= 0) clearInterval(tick);
      }, 1000);
    };
    arm();
    return () => {
      clearTimeout(wake);
      clearInterval(tick);
    };
  }, [crunchTarget]);
  const crunch = crunchTarget != null && crunchTarget - nowMs > 0 && crunchTarget - nowMs <= CRUNCH_WINDOW_MS;
  const countdown = crunch ? countdownLabel(crunchTarget - nowMs) : "";

  const [tab, setTab] = useRoutedTab("voting", "ballots");
  // Switching Ballots and Past votes fades the list in instead of a hard cut;
  // the a/b flip restarts the fade in votingTabMotion.css, and the page's
  // first load stays still.
  const [tabSwap, setTabSwap] = useState({ tab, parity: "" });
  if (tabSwap.tab !== tab) setTabSwap({ tab, parity: tabSwap.parity === "a" ? "b" : "a" });
  const tabSwapParity = tabSwap.parity || undefined;
  const [clickedDetail, setDetail] = useDeviceParityState("voting.detail", null); // { kind: "ballot" | "quorum", item }
  const [ballotPicks, setBallotPicks] = useState({});
  // Several picks on a ballot that allows them, up to its limit.
  const picksOf = (item) => (Array.isArray(ballotPicks[item.id]) ? ballotPicks[item.id] : ballotPicks[item.id] ? [ballotPicks[item.id]] : []);
  const pickOption = (item, optionId) => setBallotPicks((current) => {
    const max = ballotMaxSelections(item);
    if (max <= 1) return { ...current, [item.id]: optionId };
    const now = picksOf(item);
    if (now.includes(optionId)) return { ...current, [item.id]: now.filter((id) => id !== optionId) };
    return now.length >= max ? current : { ...current, [item.id]: [...now, optionId] };
  });
  const [dismissedBallotLink, setDismissedBallotLink] = useState(null);
  const linkedBallotId = new URLSearchParams(routeLocation.split("?")[1]?.split("#")[0]).get("ballot");
  const linkedBallot = linkedBallotId && ballots.find((item) => item.id === linkedBallotId);
  const linkKey = linkedBallotId && `${notificationOpenIntent?.id ?? 0}:${linkedBallotId}`;
  const showLinkedBallot = linkedBallot && dismissedBallotLink !== linkKey;
  const currentDetailItem = clickedDetail && ballots.find((item) => item.id === clickedDetail.item.id);
  const detail = showLinkedBallot ? { kind: "ballot", item: linkedBallot }
    : currentDetailItem ? { kind: clickedDetail.kind, item: currentDetailItem } : null;
  function closeDetail() {
    if (showLinkedBallot) setDismissedBallotLink(linkKey);
    setDetail(null);
  }
  const [pollDraft, storePollDraft] = useDeviceParityState("voting.pollDraft", "");
  // A suggestion goes to the Stewards as a message, under one key until
  // it is confirmed. The key lasts as long as the words in the box do, for the
  // open union only: a key kept from another one is answered with that union's
  // conversation, and these Stewards would never get the suggestion.
  // Each visit to the page has its own: a send that fails after its page closed
  // says nothing about what is written on the next one.
  const pollOwner = JSON.stringify([data.member?.id, data.member?.organizationId]);
  const pollStores = useRef(new Map());
  if (!pollStores.current.has(pollOwner)) pollStores.current.set(pollOwner, createDraftSends());
  const pollSends = pollStores.current.get(pollOwner);
  // The words in the box go with the member from union to union: emptied, they are over in each.
  // A send still on its way keeps its key, so the same words written again are not a second message.
  const pollShown = useRef(pollDraft);
  pollShown.current = pollDraft;
  const setPollDraft = (value) => { if (!value.trim()) for (const sends of pollStores.current.values()) sends.clear(); storePollDraft(value); };
  const [pollScope, setPollScope] = useDeviceParityState("voting.pollScope", "chapter");
  const [pollSent, setPollSent] = useDeviceParityState("voting.pollSent", false);
  const [pollBusy, setPollBusy] = useState(false);
  // A synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());

  // Item 3 A: one entry per poll title, earlier closed rounds
  // folded under the newest (src/lib/pollRounds.js).
  const pulseGroups = useMemo(() => groupPollRounds(pulses), [pulses]);
  const linkedSurvey = useMemo(() => {
    try { return new URLSearchParams(window.location.search).get("survey"); } catch { return null; } // swallow-ok: an unreadable address means no linked poll
  }, []);
  useEffect(() => {
    const surveyId = linkedSurvey;
    if (!surveyId || !pulses.some((item) => item.id === surveyId)) return;
    window.requestAnimationFrame(() => document.getElementById(`survey-${surveyId}`)?.scrollIntoView?.({ block: "center" }));
  }, [pulses, linkedSurvey]);

  // Tooling ledger 42: Voting counts only what it lists. It lists the
  // organization surveys too, so they are counted as their own
  // part of the line, as Home names them.
  const headerChip = voiceAvailabilityLabel(planItems, t, organizationSurveys, undefined, { ballotsUnavailable });

  //: a poll suggestion is a message to the chapter's stewards, so with
  // no steward named for the reader (stewardPresence) there is no box to send
  // it from and no Message a steward; the questions card says who can name one.
  const noSteward = noStewardNamed(stewardPresence);
  const canSuggest = !noSteward && Boolean(onSuggestPoll || onMessageSteward);

  function castThrough(item, optionId) {
    // Belt: closed items never reach the dialog; App re-checks anyway.
    if (!item || item.closed || (fern && item.kind === "ballot" && item.participated)) return;
    closeDetail();
    // A ballot with several picks carries the list (or opens the
    // dialog's own up-to-N choice); a one-choice ballot carries its option.
    if (item.kind === "ballot" && ballotMaxSelections(item) > 1) {
      onPlanAction?.(Array.isArray(optionId) && optionId.length ? { ...item, selectedOptions: optionId } : item);
      return;
    }
    // Carry the choice to the dialog without starting a write.
    onPlanAction?.(optionId ? { ...item, selectedOption: optionId } : item);
  }

  function submitPoll(event) {
    return runBusyWrite(busyWriteRef, "poll", () => submitPollNow(event), event);
  }

  async function submitPollNow(event) {
    event.preventDefault();
    const text = pollDraft.trim();
    if (!text || pollBusy) return;
    if (onSuggestPoll) {
      setPollBusy(true);
      // The sentence sent is in the page's language, so another language is another message.
      const intent = JSON.stringify([pollScope, lang, text]);
      try {
        await onSuggestPoll(text, pollScope, pollSends.begin(intent));
        // The handoff owns the text now; a stored draft would refill the
        // next suggestion with this one.
        if (pollShown.current.trim() === text || !pollShown.current.trim()) {
          pollSends.confirm(intent);
          setPollDraft("");
          setPollSent(true);
        } else {
          // Other words stay in the box: only this send is over, not the draft.
          pollSends.confirmOnly(intent);
        }
      } catch {
        // The app-level mutate() handler already toasts the failure.
        pollSends.refuse(intent);
      } finally {
        setPollBusy(false);
      }
      return;
    }
    // No suggestion backend wired: route the member to their steward, who is
    // the reviewer either way. The draft stays in the box — nothing is faked.
    onMessageSteward?.(text);
  }

  //  (D2-2): a member with no chapter sees no ballot at all, chapter or
  // organization-wide: member_ballots_read_eligible reads
  // private.current_member_organization(), which is found through the chapter.
  const rules = [t("voting.rule1"), t(memberHasNoChapter(data.member) ? "voting.rule2NoChapter" : "voting.rule2"), t("voting.rule3"), t("voting.rule4")];
  const questionsBody = noSteward ? <NoStewardNote presence={stewardPresence} className="voting-rail-dark__body" /> : (
    <>
      <p className="voting-rail-dark__body">{t("voting.questionsBody")}</p>
      <button type="button" className="voting-btn voting-btn--gold" onClick={() => onMessageSteward()}>{t("voting.messageSteward")}</button>
    </>
  );

  // ── shared fragments ──────────────────────────────────────────────────

  const quorumRow = (item, tone = "hero") => (
    item.quorum?.quorumTarget ? (
      <button
        type="button"
        className="voting-quorum-row"
        title={t("voting.quorumTitle")}
        onClick={() => setDetail({ kind: "quorum", item })}
      >
        <span className="voting-quorum-row__label">{t("voting.quorumLabel")}</span>
        <ChartArrival as="span" name={`voting:quorum:${item.id}`} className="voting-quorum-row__track" aria-hidden="true">
          <i className={`voting-quorum-row__fill voting-quorum-row__fill--${tone} arrive-meter`} style={{ width: `${quorumPct(item.quorum)}%` }} />
        </ChartArrival>
        <span className="voting-quorum-row__count">{quorumTurnoutText(t, item.quorum)}</span>
      </button>
    ) : null
  );

  // Demo receipts are minted locally (an 8-char sample, not the DB-backed
  // SG-XXXX-XXXX namespace) and the /verify RPC would honestly report them
  // not found — so in demo the strip labels the code a sample and the verify
  // affordance never renders. Verification is a live-vote promise only.
  const receiptStrip = (item) => (
    <div className="voting-receipt-strip">
      <span className="voting-receipt-strip__check" aria-hidden="true">✓</span>
      <span className="voting-receipt-strip__text">{t(demo ? "voting.submittedReceiptDemo" : "voting.submittedReceipt", { code: item.receiptCode || "—" })}</span>
      {demo
        ? <span className="voting-verify-link voting-verify-link--demo">{t("voting.sampleReceipt")}</span>
        : <a className="voting-verify-link" href="/verify" target="_blank" rel="noopener">{t("voting.verifyIt")}</a>}
    </div>
  );

  const fernBallotProps = fern && !ballotsUnavailable && primary ? {
    ballots: openBallots,
    demo,
    notice: sharedVoteNotice,
    onCast: castThrough,
    onDetail: (item) => setDetail({ kind: "ballot", item }),
    onQuorum: (item) => setDetail({ kind: "quorum", item }),
    onOpenRetaliationGuide,
  } : null;
  const fernBallots = fernBallotProps && !alt ? (
    <FernBallotGrid {...fernBallotProps} renderCountdown={(item) => (
      crunch && closesAtMs(item) === crunchTarget
        ? <span className="fern-ballot__countdown">{t("voting.closesIn", { time: countdown })}</span>
        : null
    )} />
  ) : null;

  // ── phone: mpg.voting ─────────────────────────────────────────────────

  const heroCard = primary && !primaryVoted && (
    <section className="voting-hero" aria-label={t("voting.secretBallot")}>
      <div className="voting-hero__badge">
        <span className="voting-hero__dot" aria-hidden="true" />
        <span className="voting-hero__badge-text">{t("voting.secretBallot")} · {primary.meta}</span>
        {crunch && <span className="voting-hero__countdown">{countdown}</span>}
      </div>
      <h2 className="voting-hero__title">{primary.title}</h2>
      <OfficerRemovalSummary chapterId={primary.chapterId} detail={primary.officerRemoval} />
      <p className="voting-hero__sub">{primary.body || t("voting.heroSub")}</p>
      <button type="button" className="voting-hero__docs" onClick={() => setDetail({ kind: "ballot", item: primary })}>
        <span aria-hidden="true"><FileText size={18} /></span>
        <span>{t("voting.fullProposal")}</span>
        <b aria-hidden="true">›</b>
      </button>
      <div className="voting-hero__actions">
        {/* Every configured option is reachable from the hero row — a third
            or later choice (e.g. Abstain) renders with the same neutral
            bordered treatment as the non-primary options. */}
        {(primary.options || []).map((option, index) => (
          <button
            key={option.id}
            type="button"
            className={index === 0 ? "voting-hero__approve" : "voting-hero__reject"}
            aria-label={t("voting.namedOption", { option: option.label, title: primary.title })}
            onClick={() => castThrough(primary, ballotMaxSelections(primary) > 1 ? undefined : option.id)}
          >
            {option.label}
          </button>
        ))}
        {ballotMaxSelections(primary) > 1 && <p className="voting-hero__sub">{t("voting.chooseUpTo", { count: ballotMaxSelections(primary) })}</p>}
        {(primary.options || []).length === 0 && (
          reviewButton(primary, "voting-hero__approve")
        )}
      </div>
      <p className="voting-hero__anon"><ShieldCheck size={16} aria-hidden="true" /> {t("voting.anonNote")}</p>
      <BallotRetaliationNote t={t} onOpen={onOpenRetaliationGuide} className="voting-hero__anon" />
    </section>
  );

  const votedCard = primary && primaryVoted && (
    <section className="voting-card voting-voted" aria-label={votedTitle}>
      <span className="voting-voted__seal" aria-hidden="true">✓</span>
      <h2 className="voting-voted__title">{sharedVoteNotice || t("voting.ballotIn")}</h2>
      {primary.receiptCode && <p className="voting-voted__code">{primary.receiptCode}</p>}
      <p className="voting-voted__meta">
        {primary.quorum?.quorumTarget
          ? t("voting.votedMeta", { turnout: quorumTurnoutText(t, primary.quorum) })
          : t("voting.votedMetaNoQuorum")}
      </p>
      {demo
        ? <span className="voting-voted__verify voting-voted__verify--demo">{t("voting.sampleReceipt")}</span>
        : <a className="voting-voted__verify" href="/verify" target="_blank" rel="noopener">{t("voting.verifyReceipt")}</a>}
    </section>
  );

  const electionCards = <>
    {nominationsClient && <BallotNominations client={nominationsClient} />}
    {(onOpenCampaigns || campaignsSwitch) && <section className="voting-card voting-run-ballot">
      <h2 className="voting-none__title">{t("voting.runBallotTitle")}</h2>
      <p className="voting-none__body">{t("voting.runBallotBody")}</p>
      {onOpenCampaigns
        ? <button type="button" className="voting-btn voting-btn--soft" onClick={onOpenCampaigns}>{t("voting.runBallotAction")}</button>
        : <button type="button" className="voting-btn voting-btn--soft" onClick={campaignsSwitch.onSwitch}>{t("voting.runBallotSwitch", { role: campaignsSwitch.label })}</button>}
    </section>}
  </>;

  const noOpenCard = !ballotsUnavailable && openBallots.length === 0 && (
    <section className="voting-card voting-none">
      <h2 className="voting-none__title">{t("voting.noOpenTitle")}</h2>
      <p className="voting-none__body">{t("voting.noOpenBody")}</p>
    </section>
  );

  const ballotOptions = (item) => (
    <div className="voting-extra__options">
      {ballotMaxSelections(item) > 1 && !item.receiptCode && <p className="voting-extra__hint">{t(picksOf(item).length >= ballotMaxSelections(item) ? "voting.choicesFull" : "voting.chooseUpTo", { count: ballotMaxSelections(item) })}</p>}
      {(item.options || []).map((option) => {
        const picked = !item.receiptCode && picksOf(item).includes(option.id);
        return (
          <button
            key={option.id}
            type="button"
            className={picked ? "voting-option voting-option--selected" : "voting-option"}
            aria-label={t("voting.namedOption", { option: option.label, title: item.title })}
            aria-pressed={item.receiptCode ? undefined : picked}
            onClick={() => item.receiptCode
              ? setDetail({ kind: "ballot", item })
              : pickOption(item, option.id)}
          >
            <span className="voting-option__dot" aria-hidden="true"></span>
            <span className="voting-option__label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );

  function reviewButton(item, className) {
    const picks = picksOf(item).filter((id) => (item.options || []).some((option) => option.id === id));
    const many = ballotMaxSelections(item) > 1;
    return <BusyButton
      type="button"
      className={className}
      disabled={picks.length === 0}
      disabledReason={t(item.options?.length ? "voting.pickAnswerFirst" : "voting.ballotOptionsUnavailable")}
      onClick={() => castThrough(item, many ? picks : picks[0])}
    >{t("voting.reviewSubmit")}</BusyButton>;
  }

  const extraOpenRows = () => extraOpen.map((item) => (
    <div className="voting-card voting-extra" key={item.id}>
      <div className="voting-extra__chips">
        <span className="voting-chip voting-chip--official">{t("voting.officialChip")}</span>
        <span className="voting-chip voting-chip--closes">{item.meta}</span>
      </div>
      {desktop
        ? <h2 className="voting-extra__title">{item.title}</h2>
        : <h3 className="voting-extra__title">{item.title}</h3>}
      <OfficerRemovalSummary chapterId={item.chapterId} detail={item.officerRemoval} />
      <p className="voting-extra__sub">{item.body || t(ballotMaxSelections(item) > 1 ? "voting.officialSubMany" : "voting.officialSub")}</p>
      {item.quorum?.quorumTarget ? <p className="voting-extra__sub">{quorumTurnoutText(t, item.quorum)}</p> : null}
      {ballotOptions(item)}
      <div className="voting-anon-strip"><span aria-hidden="true"><ShieldCheck size={16} /></span><span>{t("voting.anonMode")}</span></div>
      {!item.receiptCode && <BallotRetaliationNote t={t} onOpen={onOpenRetaliationGuide} className="voting-extra__sub" />}
      {item.receiptCode
        ? receiptStrip(item)
        : reviewButton(item, "voting-extra__submit")}
    </div>
  ));

  const pulseCards = pulseGroups.map(({ lead: item, earlier }) => {
    const answered = Boolean(item.selectedOption);
    return (
      <div className="voting-card voting-pulse" key={item.id} id={`survey-${item.id}`}>
        <div className="voting-pulse__head">
          <span className="voting-chip voting-chip--pulse">{t("voting.pulseChip")}</span>
          <span className="voting-pulse__meta">{item.meta}</span>
        </div>
        {desktop
          ? <h2 className="voting-pulse__title">{item.title}</h2>
          : <h3 className="voting-pulse__title">{item.title}</h3>}
        {item.body && <p className="voting-pulse__body">{item.body}</p>}
        {!answered && !item.closed && (
          <div className="voting-pulse__opts">
            {(item.options || []).map((option) => (
              <button key={option.id} type="button" className="voting-pulse__opt" aria-label={t("voting.namedOption", { option: option.label, title: item.title })} onClick={() => castThrough(item, option.id)}>
                {option.label}
              </button>
            ))}
          </div>
        )}
        {answered && (
          <div className="voting-done-strip">
            <span className="voting-done-strip__check" aria-hidden="true">✓</span>
            <span>{item.closed ? closedPollRecordedLine(lang, optionLabel(item, item.selectedOption)) : t("voting.pulseRecorded", { label: optionLabel(item, item.selectedOption) })}</span>
          </div>
        )}
        {!answered && item.closed && (
          <div className="voting-done-strip voting-done-strip--muted"><span>{t("voting.closedChip")}</span></div>
        )}
        <EarlierPollRounds rounds={earlier} lang={lang} t={t} resultsClient={ballotHistoryClient} openId={linkedSurvey} />
      </div>
    );
  });

  const suggestCardPhone = canSuggest && (
    <div className="voting-card voting-suggest">
      <div className="voting-pulse__head">
        <span className="voting-chip voting-chip--polls">{t("voting.pollsChip")}</span>
        <span className="voting-pulse__meta">{t("voting.pollsMeta")}</span>
      </div>
      <h3 className="voting-pulse__title">{t("voting.suggestTitle")}</h3>
      <p className="voting-pulse__body">{t("voting.suggestBody")}</p>
      {pollSent ? (
        <div className="voting-done-strip">
          <span className="voting-done-strip__check" aria-hidden="true">✓</span>
          <span>{t("voting.pollSent")}</span>
          <button type="button" className="voting-btn voting-btn--soft" onClick={() => setPollSent(false)}>{t("voting.suggestAnother")}</button>
        </div>
      ) : (
        <form className="voting-suggest__row" onSubmit={submitPoll}>
          <div className="voting-suggest__entry">
            <input
              className="voting-suggest__input"
              value={pollDraft}
              onChange={(event) => setPollDraft(event.target.value)}
              placeholder={t("voting.suggestPlaceholder")}
              aria-label={t("voting.suggestTitle")}
            />
            <BusyButton type="submit" className="voting-suggest__send" pending={pollBusy} disabled={!pollDraft.trim()} disabledReason={t("voting.submitReviewNeedsQuestion")}>{t("voting.send")}</BusyButton>
          </div>
          <RadioGroup className="voting-scope-row" aria-label={t("voting.suggestAudience")}>
            <button type="button" role="radio" aria-checked={pollScope === "chapter"} className={`voting-chip voting-scope${pollScope === "chapter" ? " voting-scope--on" : ""}`} onClick={() => setPollScope("chapter")}>{t("voting.myChapter")}</button>
            <button type="button" role="radio" aria-checked={pollScope === "local"} className={`voting-chip voting-scope${pollScope === "local" ? " voting-scope--on" : ""}`} onClick={() => setPollScope("local")}>{t("voting.wholeLocal")}</button>
          </RadioGroup>
        </form>
      )}
    </div>
  );

  const pastRows = pastBallots.map((item) => {
    // Summary line only when one option actually leads — tied ballots send
    // the reader to the dialog's full bars instead.
    const leader = pastLeader(item);
    return (
    <button key={item.id} type="button" className="voting-past-row" onClick={() => setDetail({ kind: "ballot", item })}>
      <span className="voting-past-row__copy">
        <strong>{item.title}</strong>
        {/* The outcome is its own line under
            the title; the date and quorum follow as items that wrap whole. */}
        {leader ? <span className="voting-past-row__result">{t("voting.resultLead", { label: leader.label, pct: leader.pct })}</span> : null}
        <small>
          <span className="voting-past-row__item">{item.meta}</span>
          {item.quorum?.quorumTarget ? <>{" · "}<span className="voting-past-row__item">{quorumTurnoutText(t, item.quorum)}</span></> : null}
        </small>
      </span>
      {/* Voted is a green chip and Closed a neutral
          one, and a vote that missed its quorum says so in red. */}
      <span className="voting-past-row__chips">
        <Chip tone={item.receiptCode ? "ok" : "neutral"} size="compact" className="voting-chip">
          {item.receiptCode ? t("voting.votedChip") : t("voting.closedChip")}
        </Chip>
        {missedQuorum(item.quorum) ? <Chip tone="danger" size="compact" className="voting-chip">{t("voting.noQuorumChip")}</Chip> : null}
      </span>
      <b className="voting-past-row__chev" aria-hidden="true">›</b>
    </button>
    );
  });

  // Closed ballots older than the Past votes window, paged back a
  // year. Keyed to the member so an account switch never shows the last
  // account's page; rows already listed above are not repeated.
  const historyScope = JSON.stringify([data.member?.id, data.member?.organizationId, data.member?.chapterId]);
  const ballotHistory = ballotHistoryClient && !ballotsUnavailable ? (
    <BallotHistory
      key={`ballots:${historyScope}`}
      client={ballotHistoryClient}
      chapterId={data.member?.chapterId}
      organizationId={data.member?.organizationId}
      excludeIds={pastBallots.map((item) => item.id)}
      lang={lang}
      t={t}
    />
  ) : null;
  const pulseResults = ballotHistoryClient
    ? <PublishedPulseResults key={`polls:${historyScope}`} client={ballotHistoryClient} lang={lang} t={t} pollById={pollById} />
    : null;

  /* Filter buttons, not ARIA tabs: the app has never implemented the tab
     keyboard model, so these follow the swept aria-pressed pattern
     (tests/aria-tab-sweep.test.js). Rendered at EVERY width: /m/voting/ballots
     and /m/voting/past are focused pages, and a phone that only advertised them
     from the desktop header left them reachable by typed URL alone (PR1815
     DISCOVERABLE_PARENT_REQUIRED at 390). */
  const tabStrip = (
    <div className="voting-tabs" role="group" aria-label={t("voting.desktopTitle")}>
      <RoutedTabLink group="voting" value={"ballots"} type="button" aria-pressed={tab === "ballots"} className={`voting-tab${tab === "ballots" ? " voting-tab--on" : ""}`} onClick={() => setTab("ballots")}>{t("voting.tabBallots")}</RoutedTabLink>
      <RoutedTabLink group="voting" value={"past"} type="button" aria-pressed={tab === "past"} className={`voting-tab${tab === "past" ? " voting-tab--on" : ""}`} onClick={() => setTab("past")}>{t("voting.tabPast")}</RoutedTabLink>
    </div>
  );

  const receiptsError = ballotsUnavailable && <div className="voting-card">
    <BallotReceiptsReadError retrySnapshot={retrySnapshot} />
  </div>;

  const phone = (
    <>
      <header className="protohead">
        <h1 className="protohead__title" aria-label={fern ? t("nav.voting") : undefined}><FernHeadingText>{t("nav.voting")}</FernHeadingText></h1>
        <p className="voting-ph__sub">{headerChip}</p>
        {tabStrip}
      </header>
      <div className="voting-stack" data-tab-swap={tabSwapParity}>
        {receiptsError}
        {tab === "ballots" && <>
        {fern ? fernBallots : <>{heroCard}{votedCard}</>}
        {noOpenCard}
        {electionCards}
        {!fern && primary && !primaryVoted && (
          <button type="button" className="voting-card voting-deal" onClick={() => setDetail({ kind: "ballot", item: primary })}>
            <span className="voting-deal__icon" aria-hidden="true"><Search size={18} /></span>
            <span className="voting-deal__copy">
              <strong>{t("voting.notSureTitle")}</strong>
              <small>{t("voting.notSureSub")}</small>
            </span>
            <b aria-hidden="true">›</b>
          </button>
        )}
        {!fern && extraOpenRows()}
        {(pulses.length > 0 || canSuggest || organizationSurveys.length > 0 || organizationSurveysError) && (
          <div>
            <p className="voting-kicker">{t("voting.surveysKicker")}</p>
            <div className="voting-substack">
              {organizationSurveysError && <OrganizationSurveysReadError retrySnapshot={retrySnapshot} />}
              <VotingOrganizationSurveys surveys={organizationSurveys} onOpenSurvey={onOpenSurvey} headingLevel={3} />
              {pulseCards}
              {suggestCardPhone}
            </div>
          </div>
        )}
        </>}
        {tab === "past" && !ballotsUnavailable && (
          <div>
            <p className="voting-kicker">{t("voting.pastKicker")}</p>
            {pastBallots.length === 0
              ? <p className="voting-none__body voting-pastlist__empty">{t("voting.pastEmpty")}</p>
              : <div className="voting-substack">{pastRows}</div>}
            {ballotHistory}
          </div>
        )}
        {tab === "past" && pulseResults}
        <div className="voting-substack voting-phone-info">
          <section className="voting-card">
            <h2 className="voting-rail__head">{t("voting.howTitle")}</h2>
            <ul className="voting-rules">
              {rules.map((rule) => <li key={rule}><span aria-hidden="true">✓</span><p>{rule}</p></li>)}
            </ul>
          </section>
          {(onMessageSteward || noSteward) && (
            <section className="voting-card voting-rail-dark">
              <h2 className="voting-rail__head voting-rail-dark__head">{t("voting.questionsTitle")}</h2>
              {questionsBody}
            </section>
          )}
        </div>
      </div>
    </>
  );

  // ── desktop: pg.voting ────────────────────────────────────────────────

  const desktopOpenVote = primary && !primaryVoted && (
    <section className="voting-stat voting-openvote" aria-label={t("voting.openVote")}>
      <div className="voting-openvote__chips">
        <span className="voting-chip voting-chip--open">{t("voting.openVote")}</span>
        {crunch
          ? <span className="voting-chip voting-chip--crunch"><span aria-hidden="true">⏳</span> {t("voting.closesIn", { time: countdown })}</span>
          : <span className="voting-chip voting-chip--closes">{primary.meta}</span>}
      </div>
      <button type="button" className="voting-openvote__title" title={t("voting.fullProposal")} onClick={() => setDetail({ kind: "ballot", item: primary })}>
        {primary.title}
      </button>
      <OfficerRemovalSummary chapterId={primary.chapterId} detail={primary.officerRemoval} />
      <p className="voting-openvote__sub">{t("voting.heroSub")}</p>
      {primary.body && <p className="voting-openvote__details">{primary.body}</p>}
      {quorumRow(primary, "hero")}
      {ballotOptions(primary)}
      <div className="voting-openvote__cta">
        {reviewButton(primary, "voting-btn voting-btn--green voting-openvote__cast")}
        <button type="button" className="voting-btn voting-btn--soft" onClick={() => setDetail({ kind: "ballot", item: primary })}>{t("voting.readSummary")}</button>
      </div>
    </section>
  );

  const desktopVoted = primary && primaryVoted && (
    <section className="voting-stat voting-openvote voting-openvote--voted" aria-label={votedTitle}>
      <div className="voting-voted-head">
        <span className="voting-voted-head__seal" aria-hidden="true">✓</span>
        <div>
          <h2 className="voting-voted-head__title">{votedTitle}</h2>
          <p className="voting-voted-head__sub">{primary.title} · {t("voting.votedSub")}</p>
        </div>
      </div>
      {quorumRow(primary, "success")}
      {primary.receiptCode ? receiptStrip(primary) : <p className="voting-openvote__sub">{t("voting.votedMetaNoQuorum")}</p>}
    </section>
  );

  const desktopNoOpen = !ballotsUnavailable && openBallots.length === 0 && (
    <section className="voting-stat voting-none">
      <h2 className="voting-none__title">{t("voting.noOpenTitle")}</h2>
      <p className="voting-none__body">{t("voting.noOpenBody")}</p>
    </section>
  );

  const desktopPast = (
    <section className="voting-stat voting-pastlist">
      <h2 className="voting-pastlist__head">{t("voting.pastTitle")}</h2>
      {pastBallots.length === 0
        ? <p className="voting-none__body voting-pastlist__empty">{t("voting.pastEmpty")}</p>
        : <div className="voting-pastlist__rows">{pastRows}</div>}
      {ballotHistory}
    </section>
  );

  const desktopRail = (
    <aside className="voting-rail" aria-label={t("voting.howTitle")}>
      <section className="voting-stat">
        <h2 className="voting-rail__head">{t("voting.howTitle")}</h2>
        <ul className="voting-rules">
          {rules.map((rule) => <li key={rule}><span aria-hidden="true">✓</span><p>{rule}</p></li>)}
        </ul>
      </section>
      {(onMessageSteward || noSteward) && (
        <section className="voting-stat voting-rail-dark">
          <h2 className="voting-rail__head voting-rail-dark__head">{t("voting.questionsTitle")}</h2>
          {questionsBody}
        </section>
      )}
      {canSuggest && (
        <section className="voting-stat voting-rail-suggest">
          <div className="voting-rail-suggest__head"><span aria-hidden="true"><MessageSquareText size={18} /></span><h2 className="voting-rail__head">{t("voting.suggestDesktopTitle")}</h2></div>
          <p className="voting-rail-suggest__body">{t("voting.suggestBody")}</p>
          {pollSent ? (
            <div className="voting-done-strip">
              <span className="voting-done-strip__check" aria-hidden="true">✓</span>
              <span>{t("voting.pollSent")}</span>
              <button type="button" className="voting-btn voting-btn--soft" onClick={() => setPollSent(false)}>{t("voting.suggestAnother")}</button>
            </div>
          ) : (
            <form onSubmit={submitPoll}>
              <input
                className="voting-suggest__input voting-rail-suggest__input"
                value={pollDraft}
                onChange={(event) => setPollDraft(event.target.value)}
                placeholder={t("voting.suggestPlaceholderDesktop")}
                aria-label={t("voting.suggestDesktopTitle")}
              />
              <RadioGroup className="voting-scope-row" aria-label={t("voting.suggestAudience")}>
                <button type="button" role="radio" aria-checked={pollScope === "chapter"} className={`voting-chip voting-scope${pollScope === "chapter" ? " voting-scope--on" : ""}`} onClick={() => setPollScope("chapter")}>{t("voting.myChapter")}</button>
                <button type="button" role="radio" aria-checked={pollScope === "local"} className={`voting-chip voting-scope${pollScope === "local" ? " voting-scope--on" : ""}`} onClick={() => setPollScope("local")}>{t("voting.wholeLocal")}</button>
              </RadioGroup>
              <BusyButton type="submit" className="voting-btn voting-btn--green voting-rail-suggest__submit" pending={pollBusy} disabled={!pollDraft.trim()} disabledReason={t("voting.submitReviewNeedsQuestion")}>{t("voting.submitReview")}</BusyButton>
            </form>
          )}
        </section>
      )}
    </aside>
  );

  const desktopBody = (
    <>
      <header className="voting-ph">
        <div>
          <h1 className="voting-ph__title" aria-label={fern ? t("nav.voting") : undefined}><FernHeadingText>{t("nav.voting")}</FernHeadingText></h1>
          <p className="voting-ph__sub">{t("voting.desktopSub")}</p>
        </div>
        {tabStrip}
        <span className="voting-count-chip">{headerChip}</span>
      </header>
      {/* The ballot cards
          sit at the top of the left column, so the side panel starts at the
          same height on every tab and switching to Past votes moves nothing. */}
      <div className="voting-columns">
        <div className="voting-main" data-tab-swap={tabSwapParity}>
          {receiptsError}
          {tab === "ballots" && (
            <>
              {fernBallots}
              {!fern && <>{desktopOpenVote}{desktopVoted}</>}
              {desktopNoOpen}
              {electionCards}
              {!fern && extraOpenRows()}
              {(pulses.length > 0 || organizationSurveys.length > 0 || organizationSurveysError) && (
                <section aria-label={t("voting.surveysKicker")}>
                  <p className="voting-kicker">{t("voting.surveysKicker")}</p>
                  <div className="voting-substack">
                    {organizationSurveysError && <OrganizationSurveysReadError retrySnapshot={retrySnapshot} />}
                    <VotingOrganizationSurveys surveys={organizationSurveys} onOpenSurvey={onOpenSurvey} />
                    {pulseCards}
                  </div>
                </section>
              )}
            </>
          )}
          {tab === "past" && !ballotsUnavailable && desktopPast}
          {tab === "past" && pulseResults}
        </div>
        {desktopRail}
      </div>
    </>
  );

  // ── tap-through detail dialogs (prototype dd:vote / dd:vote2 / dd:quorum) ─

  const detailResults = detail?.kind === "ballot" ? ballotResultRows(detail.item) : null;
  const detailDialog = detail && detail.kind === "ballot" && (
    <Dialog eyebrow={t("voting.detailEyebrow")} title={detail.item.title} onClose={closeDetail}>
      <div className="voting-detail">
        <p className="voting-detail__meta">{detail.item.meta}</p>
        <OfficerRemovalSummary chapterId={detail.item.chapterId} detail={detail.item.officerRemoval} />
        {detail.item.body && <p className="voting-detail__body">{detail.item.body}</p>}
        {detailResults ? (
          <>
            <p className="voting-kicker">{t("voting.resultsKicker")}</p>
            <ChartArrival name={`voting:results:${detail.item.id}`} className="voting-detail__results">
              {/* Per-option counts only — never WHO. The aggregate arrives from
                  get_ballot_tally after close; the member's own pick stays
                  unknowable (20260808230000) even on their voted ballot. */}
              {detailResults.map((row, index) => (
                <div key={row.optionId} className="voting-result-row">
                  <span className="voting-result-row__label">{row.label}</span>
                  <span className="voting-quorum-row__track" aria-hidden="true">
                    <i className={`voting-quorum-row__fill voting-quorum-row__fill--${row.leading ? "success" : "hero"} arrive-x`} style={arriveAt(index, { width: `${row.pct}%` })} />
                  </span>
                  <span className="voting-result-row__count">{t("voting.resultVotes", { votes: row.votes, pct: row.pct })}</span>
                </div>
              ))}
            </ChartArrival>
            {ballotMaxSelections(detail.item) > 1 && <p className="voting-extra__hint">{t("voting.resultOfVoters", { count: ballotMaxSelections(detail.item) })}</p>}
          </>
        ) : (detail.item.options || []).length > 0 && (
          <>
            <p className="voting-kicker">{t("voting.detailOptions")}</p>
            <div className="voting-detail__options">
              {/* Never a selected echo: a cast choice is stored unlinkably
                  (20260808230000), so the client does not know it and the
                  detail must not pretend to. Voted state is the receipt. */}
              {detail.item.options.map((option) => (
                <div key={option.id} className="voting-option">
                  <span className="voting-option__dot" aria-hidden="true"></span>
                  <span className="voting-option__label">{option.label}</span>
                </div>
              ))}
            </div>
          </>
        )}
        {detail.item.quorum?.quorumTarget ? (
          <div className="voting-detail__quorum">
            <p className="voting-kicker">{t("voting.quorumLabel")}</p>
            <ChartArrival as="span" name={`voting:quorum-detail:${detail.item.id}`} className="voting-quorum-row__track" aria-hidden="true">
              <i className="voting-quorum-row__fill voting-quorum-row__fill--hero arrive-meter" style={{ width: `${quorumPct(detail.item.quorum)}%` }} />
            </ChartArrival>
            <p className="voting-detail__meta">{quorumTurnoutText(t, detail.item.quorum)}</p>
          </div>
        ) : null}
        {detail.item.receiptCode && (
          <div className="voting-receipt-strip">
            <span className="voting-receipt-strip__check" aria-hidden="true">✓</span>
            <span className="voting-receipt-strip__text">{t(demo ? "voting.sampleReceiptCode" : "today.receipt", { code: detail.item.receiptCode })}</span>
            {demo
              ? <span className="voting-verify-link voting-verify-link--demo">{t("voting.sampleReceipt")}</span>
              : <a className="voting-verify-link" href="/verify" target="_blank" rel="noopener">{t("voting.verifyIt")}</a>}
          </div>
        )}
        <p className="voting-detail__anon"><ShieldCheck size={16} aria-hidden="true" /> {t("voting.anonMode")}</p>
        {!detail.item.closed && !detail.item.receiptCode && <BallotRetaliationNote t={t} onOpen={onOpenRetaliationGuide} className="voting-extra__sub" />}
        {!detail.item.closed && !detail.item.receiptCode && !(fern && detail.item.participated) && (
          <button type="button" className="dialog-primary" onClick={() => castThrough(detail.item)}>{t("voting.detailVote")}</button>
        )}
      </div>
    </Dialog>
  );

  const quorumDialog = detail && detail.kind === "quorum" && detail.item.quorum && (
    <Dialog eyebrow={t("voting.detailEyebrow")} title={t("voting.quorumTitle")} onClose={() => setDetail(null)}>
      <ChartArrival name={`voting:quorum-hero:${detail.item.id}`} className="voting-detail">
        <p className="voting-quorum-hero">
          <strong><ArrivalCount value={detail.item.quorum.totalVotes} /></strong>
          <span>{t("voting.quorumOf", { target: detail.item.quorum.quorumTarget, pct: quorumPct(detail.item.quorum) })}</span>
        </p>
        <span className="voting-quorum-row__track voting-quorum-row__track--tall" aria-hidden="true">
          <i className="voting-quorum-row__fill voting-quorum-row__fill--hero arrive-meter" style={{ width: `${quorumPct(detail.item.quorum)}%` }} />
        </span>
        <p className="voting-detail__meta">{t("voting.quorumExplain")}</p>
        <p className="voting-kicker">{t("voting.finePrint")}</p>
        <ul className="voting-rules">
          {rules.map((rule) => <li key={rule}><span aria-hidden="true">✓</span><p>{rule}</p></li>)}
        </ul>
        {!detail.item.closed && !detail.item.receiptCode && !(fern && detail.item.participated) && (
          <button type="button" className="dialog-primary" onClick={() => castThrough(detail.item)}>{t("voting.castVote")}</button>
        )}
      </ChartArrival>
    </Dialog>
  );

  // ── alternate shell: the prototype's Votes page (pages/votes.js) ───────
  // The same plan items, cast path, poll draft and detail dialogs, in the
  // design's markup (src/alt/takepart/VotesPage.jsx).
  if (alt) {
    return (
      <VotesPage
        demo={demo}
        sharedVoteNotice={sharedVoteNotice}
        fernBallotProps={fernBallotProps}
        primary={primary}
        primaryClose={primary ? closesAtMs(primary) : null}
        primaryQuorumPct={primary?.quorum?.quorumTarget ? quorumPct(primary.quorum) : null}
        extraOpen={extraOpen}
        surveys={pulseGroups.map(({ lead: item, earlier }) => ({ item, recorded: optionLabel(item, item.selectedOption), earlier: earlier.length
          ? <EarlierPollRounds rounds={earlier} lang={lang} t={t} resultsClient={ballotHistoryClient} openId={linkedSurvey} className="ug-ta-rounds" /> : null }))}
        past={pastBallots.map((item) => ({ item, leader: pastLeader(item) }))}
        pastExtra={<>{ballotHistory}{pulseResults}</>}
        rules={rules}
        poll={{ enabled: canSuggest, draft: pollDraft, setDraft: setPollDraft, scope: pollScope, setScope: setPollScope, sent: pollSent, setSent: setPollSent, busy: pollBusy, submit: submitPoll }}
        onCast={castThrough}
        onDetail={(item) => setDetail({ kind: "ballot", item })}
        onQuorum={(item) => setDetail({ kind: "quorum", item })}
        onMessageSteward={noSteward ? null : onMessageSteward}
        noStewardNote={noSteward ? <NoStewardNote presence={stewardPresence} className="ug-ta-muted" /> : null}
        onOpenHome={onOpenHome}
        verifyReceipt={verifyReceipt}
        onOpenRetaliationGuide={onOpenRetaliationGuide}
        focusPast={tab === "past"}
        receiptsError={ballotsUnavailable ? <BallotReceiptsReadError retrySnapshot={retrySnapshot} buttonClass="ug-btn ug-btn-dark" /> : null}
        dialogs={<>{detailDialog}{quorumDialog}</>}
        extra={electionCards}
        organizationSurveys={<>
          {organizationSurveysError && <OrganizationSurveysReadError retrySnapshot={retrySnapshot} buttonClass="ug-btn ug-btn-dark" />}
          <VotingOrganizationSurveys surveys={organizationSurveys} onOpenSurvey={onOpenSurvey} variant="alt" />
        </>}
        availability={headerChip}
      />
    );
  }

  return (
    <div className={`screen voting-screen${desktop ? " voting-screen--desktop" : ""}`}>
      {desktop ? desktopBody : phone}
      {detailDialog}
      {quorumDialog}
    </div>
  );
}
