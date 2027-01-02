import { Fragment, useEffect, useId, useState } from "react";
import { ArrowUpRight, Bell, BriefcaseBusiness, Check, Megaphone, MessageSquare, Vote } from "lucide-react";
import { ArrivalCount, ChartArrival, arriveAt } from "../../components/ChartArrival.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { dateTimeFormatCore, localeFor } from "../../lib/i18n/format.js";
import { formatCalendarDay, formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { quorumTurnoutText } from "../../lib/quorumTurnout.js";
import { daysLeft, deadlineStatus, hoursAndMinutesLeft, nextDeadline } from "../../lib/nextDeadline.js";
import { caseDeadlineZones, currentNextDeadline } from "../../lib/caseNextDeadline.js";
import { useZoneCalendarDay } from "../../lib/useZoneCalendarDay.js";
import { MemberVitalsHero } from "./MemberVitalsHero.jsx";
import "./fernHome.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const BALLOT_PREVIEW_LIMIT = 6;
const formatNumber = (value, lang) => new Intl.NumberFormat(localeFor(lang)).format(value);

export function FernHomeHeading({ title, subtitle, children }) {
  return <header className="fern-home-heading">
    <h1>{title}</h1>
    {subtitle}
    {children ? <div className="fern-home-heading__actions">{children}</div> : null}
  </header>;
}

export function FernHomeActions({ ballot, onPlanAction, onContact }) {
  const { t } = useLang();
  return <>
    {ballot && onPlanAction ? <button className="fern-home-pill fern-home-pill--primary" type="button" onClick={() => onPlanAction(ballot)}>
      <Vote size={18} aria-hidden="true" />{t("fernHome.castVote")}
    </button> : null}
    {onContact ? <button className="fern-home-pill" type="button" onClick={onContact}>
      <MessageSquare size={18} aria-hidden="true" />{t("altShell.talkToSteward")}
    </button> : null}
  </>;
}

function Stat({ label, value, note, icon: Icon, onOpen, index }) {
  const Element = onOpen ? "button" : "div";
  return <Element
    className="fern-home-card fern-home-stat"
    style={{ "--fern-home-index": index }}
    {...(onOpen ? { type: "button", onClick: onOpen } : {})}
  >
    <span className="fern-home-stat__head">
      <span>{label}</span>
      <span className="fern-home-stat__icon" aria-hidden="true">
        {onOpen ? <ArrowUpRight size={19} /> : <Icon size={19} />}
      </span>
    </span>{" "}
    <strong><ArrivalCount value={value} index={index} /></strong>{" "}
    {note ? <span className="fern-home-stat__note">{note}</span> : null}
  </Element>;
}

function WeekBars({ days, weekly }) {
  const { t, lang } = useLang();
  const titleId = useId();
  const hasCounts = days.every((day) => Number.isSafeInteger(day.count) && day.count >= 0);
  const max = hasCounts ? Math.max(1, ...days.map((day) => day.count)) : 1;
  // The snapshot's series is Monday-first. These dates only name weekdays;
  // whether activity happened on them is already recorded in the snapshot.
  const long = dateTimeFormatCore(lang, { weekday: "long", timeZone: "UTC" }); // utc-day: synthetic weekday labels
  const short = dateTimeFormatCore(lang, { weekday: "short", timeZone: "UTC" }); // utc-day: synthetic weekday labels
  return <section className="fern-home-card fern-home-week" aria-labelledby={titleId}>
    <h2 id={titleId}>{t("fernHome.week")}</h2>
    <p>{t(hasCounts ? "fernHome.weekCountsHint" : "fernHome.weekHint")}</p>
    <ChartArrival as="ul" name="fern-home:week" className="fern-home-week__bars">
      {days.map((day, index) => {
        const weekday = new Date(Date.UTC(2024, 0, index + 1)); // Jan 1 was a Monday.
        const count = hasCounts ? day.count : (day.active ? 1 : 0);
        return <li key={index} aria-current={day.today ? "date" : undefined}>
          <span className="sr-only">{t(hasCounts ? "fernHome.dayCount" : day.active ? "fernHome.dayActive" : "fernHome.dayInactive",
            { day: long.format(weekday), count: formatNumber(count, lang) })}</span>
          <span className="fern-home-week__track" aria-hidden="true">
            {count > 0 ? <span className="fern-home-week__fill arrive-y" style={arriveAt(index, { height: `${100 * count / max}%` })} /> : null}
          </span>
          <span aria-hidden="true">{short.format(weekday)}</span>
          {hasCounts ? <span aria-hidden="true">{formatNumber(count, lang)}</span> : null}
        </li>;
      })}
    </ChartArrival>
    {weekly?.goal ? <p>{t("today.weeklyGoal")}: {weekly.done} / {weekly.goal}</p> : null}
  </section>;
}

// Applied under the owner's window
// (item 2): the card shows the newest
// announcement that Home's lead is not showing (the lead shows only the
// newest unread one, and only while it is switched on and its read
// succeeded), and is left out when there is no other announcement.
export function announcementForCard(broadcasts, leadBroadcastId = null) {
  let best = null;
  for (const row of Array.isArray(broadcasts) ? broadcasts : []) {
    const at = Date.parse(row?.publishedAt);
    if (!Number.isFinite(at)) continue;
    if (leadBroadcastId != null && String(row.id) === String(leadBroadcastId)) continue;
    if (!best || at > best.at) best = { row, at };
  }
  return best?.row ?? null;
}

function Announcement({ data, announcement, onOpen }) {
  const { t, lang } = useLang();
  return <section className="fern-home-card fern-home-announcement" aria-label={t("fernHome.announcement")}>
    <h2><Megaphone size={18} aria-hidden="true" />{t("fernHome.announcement")}</h2>
    <h3>{announcement.title}</h3>
    <p>{[announcement.sender, formatGroupMoment(announcement.publishedAt, lang, announcement.timeZone ?? data.member?.timeZone)].filter(Boolean).join(" · ")}</p>
    {onOpen ? <button className="fern-home-pill fern-home-pill--primary" type="button" onClick={() => onOpen(announcement)}>
      {t("fernHome.readAnnouncement")}
    </button> : null}
  </section>;
}

function BallotPreview({ ballots, onPlanAction, onOpenVoting }) {
  const { t } = useLang();
  return <section className="fern-home-card fern-home-ballots" aria-label={t("fernHome.openBallots")}>
    <div className="fern-home-card__head">
      <h2>{t("fernHome.openBallots")}</h2>
      {onOpenVoting ? <button className="fern-home-pill" type="button" onClick={onOpenVoting}>
        <Vote size={16} aria-hidden="true" />{t("nav.voting")}
      </button> : null}
    </div>
    <ChartArrival as="ul" name="fern-home:ballots" className="fern-home-ballots__rows">
      {ballots.slice(0, BALLOT_PREVIEW_LIMIT).map((item, index) => {
        const voted = Boolean(item.participated || item.receiptCode);
        const { totalVotes, quorumTarget } = item.quorum ?? {};
        const hasQuorum = Number.isFinite(totalVotes) && totalVotes >= 0 && Number.isFinite(quorumTarget) && quorumTarget > 0;
        const Row = onPlanAction ? "button" : "div";
        return <li key={item.id}>
          <Row className="fern-home-ballots__row" {...(onPlanAction ? { type: "button", onClick: () => onPlanAction(item) } : {})}>
            <span className="fern-home-ballots__icon" aria-hidden="true">{voted ? <Check size={18} /> : <Vote size={18} />}</span>
            <span className="fern-home-ballots__details">
              <strong>{item.title}</strong>{" "}
              {voted ? <small>{t("data.voted")}</small> : null}{" "}
              {hasQuorum ? <>
                <span className="fern-home-meter" aria-hidden="true">
                  <span className="fern-home-meter__fill arrive-meter" style={arriveAt(index, { width: `${Math.min(100, 100 * totalVotes / quorumTarget)}%` })} />
                </span>
                <small>{quorumTurnoutText(t, item.quorum)}</small>
              </> : null}
            </span>
            
          </Row>
        </li>;
      })}
    </ChartArrival>
  </section>;
}

// The person's next deadline, a case
// step, a vote they have not cast, a survey they have not answered, or their
// next unpaid dues date, counting down in rolling digits. Its one action opens
// the item; nothing here is a timer. A case or dues deadline is a civil date
// and shows days; a vote or survey closing within a day shows hours and minutes.
function RollingNumber({ value, lang, minimumDigits = 1 }) {
  // Minutes keep two digits in the person's locale (3:05, never 3:5).
  const text = new Intl.NumberFormat(localeFor(lang), { minimumIntegerDigits: minimumDigits }).format(value);
  return <>
    <span className="sr-only">{text}</span>
    {[...text].map((digit, index) => <span className="fern-home-digit" key={index} aria-hidden="true">
      <span className="fern-home-digit__roll" key={digit}>{digit}</span>
    </span>)}
  </>;
}

// Exported for a steward's Home, which counts down on the cases they handle.
export function NextDeadlineCard({ cases, ballots, surveys, unavailable, memberTimeZone, onOpenCase, onPlanAction, onRetry }) {
  const { t, lang } = useLang();
  const [, setNow] = useState(Date.now);
  const now = useZoneCalendarDay([memberTimeZone, ...(cases ?? []).flatMap(caseDeadlineZones)]).getTime();
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);
  const title = t("fernHome.nextDeadline");
  if (unavailable) {
    return <section className="fern-home-card fern-home-clock" aria-label={title}>
      <div className="fern-home-card__head"><h2>{title}</h2></div>
      <SpokenMessage>{t("fernHome.deadlinesUnavailable")}</SpokenMessage>
      {onRetry ? <button className="fern-home-pill" type="button" onClick={onRetry}>{t("app.tryAgain")}</button> : null}
    </section>;
  }
  const liveCases = (cases ?? []).map((item) => ({ ...item, nextDeadline: currentNextDeadline(item, new Date(now)) }));
  const current = nextDeadline({ cases: liveCases, ballots, surveys, now });
  if (!current) return null;
  const status = deadlineStatus(current);
  const clock = hoursAndMinutesLeft(current);
  const isCase = current.kind === "case";
  const civil = "dueOn" in current;
  const item = current.item;
  const label = isCase ? (item.nextDeadline?.label ?? null) : null;
  const name = isCase ? [item.reference, label].filter(Boolean).join(" · ")
    : item.title;
  const when = civil
    ? <time dateTime={current.dueOn}>{t("fernHome.caseDue", { date: formatCalendarDay(current.dueOn, lang) })}</time>
    : <time dateTime={current.closesAt}>{t(current.kind === "survey" ? "fernHome.surveyCloses" : "fernHome.voteCloses", { moment: formatGroupMoment(current.closesAt, lang, memberTimeZone) })}</time>;
  const days = daysLeft(current);
  return <section className="fern-home-card fern-home-clock" aria-label={title}>
    <div className="fern-home-card__head">
      <h2>{title}</h2>
      {status === "soon" ? <span className="fern-home-clock__soon">{t("fernHome.dueSoon")}</span> : null}
      {status === "late" ? <strong className="fern-home-clock__late">{t("fernHome.late")}</strong> : null}
    </div>
    {name ? <p className="fern-home-clock__name">{name}</p> : null}
    <p>{when}</p>
    {civil && days === 0 && !current.missed ? <strong className="fern-home-clock__status">{t("fernHome.dueToday")}</strong> : null}
    {status === "late" || (civil && days === 0) ? null : <div className="fern-home-clock__value">
      <strong>{clock
        ? <><RollingNumber value={clock.hours} lang={lang} /><span aria-hidden="true">:</span><RollingNumber value={clock.minutes} lang={lang} minimumDigits={2} /></>
        : <RollingNumber value={days} lang={lang} />}</strong>
      <span>{t(clock ? "fernHome.hoursMinutesLeft" : "fernHome.daysLeft")}</span>
    </div>}
    {isCase && onOpenCase ? <button className="fern-home-pill" type="button" onClick={() => onOpenCase(item.id)}>{t("fernHome.openCase")}</button> : null}
    {(current.kind === "ballot" || current.kind === "survey") && onPlanAction ? <button className="fern-home-pill" type="button" onClick={() => onPlanAction(item)}>{t(current.kind === "survey" ? "fernHome.answerSurvey" : "fernHome.castVote")}</button> : null}
  </section>;
}

// area B: each part of the the workspace layout dashboard as its own card, so Home can
// put them in the person's order. A part the person cannot see is null. A
// plain function (it takes t), so Home can call it after an early return.
export function fernHomeParts({ data, sessionRestricted, showRewards, leadBroadcastId = null, roster, onPlanAction, onOpenVoting, onOpenCase, onOpenNotices, onOpenAnnouncement, onRetryHome, onOpenEvents, vitalsApi }, t) {
  const cases = sessionRestricted ? [] : (data.cases ?? []).filter((item) => item.status === "active");
  const ballots = (data.planItems ?? []).filter((item) => item.kind === "ballot" && !item.closed);
  const canVote = ballots.filter((item) => !item.participated && !item.receiptCode).length;
  // Open surveys also feed the next-deadline card.
  // Chapter surveys (plan items) and organization surveys (answered in Voice,
  // as WhatMattersNowCard routes them) both count.
  const surveys = (data.planItems ?? []).filter((item) => item.kind === "pulse" && !item.closed && !item.participated && item.closesAt)
    .concat((data.organizationSurveys ?? []).filter((item) => !item.answered && item.closesAt)
      .map((item) => ({ id: item.id, kind: "organization_survey", title: item.title, closed: false, closesAt: item.closesAt })));
  const announcement = sessionRestricted ? null : announcementForCard(data.broadcasts, leadBroadcastId);
  const votes = Array.isArray(data.planItems) && !data.ballotReceiptsUnavailable;
  const caseCount = !sessionRestricted && Number.isSafeInteger(data.metrics?.openCases);
  const unread = !sessionRestricted && Number.isSafeInteger(data.member?.notificationCount);
  return {
    // The hero is the Vitals card, rings for this
    // quarter's meetings, votes and surveys, then at most three stat cards (2.12).
    overview: showRewards || votes || caseCount || unread ? <ChartArrival as="section" name="fern-home:stats" className="fern-home-stats" aria-label={t("fernHome.overview")}>
      {showRewards ? <MemberVitalsHero data={data} api={vitalsApi} onOpenEvents={onOpenEvents} onOpenVoting={onOpenVoting} /> : null}
      {votes ? <Stat label={t("fernHome.votesToCast")} value={canVote} icon={Vote} onOpen={onOpenVoting} index={1} /> : null}
      {caseCount ? <Stat label={t("today.openCases")} value={data.metrics.openCases} icon={BriefcaseBusiness} onOpen={onOpenCase ? () => onOpenCase() : null} index={2} /> : null}
      {unread ? <Stat label={t("fernHome.unread")} value={data.member.notificationCount} icon={Bell} onOpen={onOpenNotices} index={3} /> : null}
    </ChartArrival> : null,
    week: showRewards && data.weekDays?.length === 7 ? <WeekBars days={data.weekDays} weekly={data.weekly} /> : null,
    announcement: announcement ? <Announcement data={data} announcement={announcement} onOpen={onOpenAnnouncement} /> : null,
    ballots: ballots.length > 0 ? <BallotPreview ballots={ballots} onPlanAction={onPlanAction} onOpenVoting={onOpenVoting} /> : null,
    deadline: cases.length > 0 || ballots.length > 0 || surveys.length > 0 || data.stepDeadlinesUnavailable ? <NextDeadlineCard cases={cases}
        ballots={data.ballotReceiptsUnavailable ? [] : ballots} surveys={surveys}
        unavailable={!sessionRestricted && data.stepDeadlinesUnavailable === true} memberTimeZone={data.member?.timeZone}
        onOpenCase={onOpenCase} onPlanAction={onPlanAction} onRetry={onRetryHome} /> : null,
    team: !sessionRestricted && roster ? <div className="fern-home-team">{roster}</div> : null,
  };
}

const FERN_HOME_PARTS = Object.freeze(["week", "announcement", "ballots", "deadline", "team"]);

export default function FernHome(props) {
  const { t } = useLang();
  const parts = fernHomeParts(props, t);
  return <div className="fern-home">
    {parts.overview}
    <div className="fern-home-grid">
      {FERN_HOME_PARTS.map((key) => parts[key] ? <Fragment key={key}>{parts[key]}</Fragment> : null)}
    </div>
  </div>;
}
