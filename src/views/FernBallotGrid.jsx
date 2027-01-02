import { useId, useState } from "react";
import { BallotRetaliationNote } from "../components/BallotRetaliationNote.jsx";
import { Check, Clock, Lock } from "lucide-react";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import { RadioGroup } from "../components/RadioGroup.jsx";
import { OfficerRemovalSummary } from "../features/governance/OfficerRemovalEditor.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { quorumTurnoutText } from "../lib/quorumTurnout.js";
import { ballotMaxSelections } from "../lib/campaignOptions.js";
import "../lib/i18n/features/altTakePartStrings.js";
import { useLoneLastCard } from "../lib/loneLastCard.js";
import "./fern-voting.css";

const FILTERS = ["all", "open", "voted"];
const hasVoted = (item) => Boolean(item.participated || item.receiptCode);

function BallotCard({ item, demo, notice, countdown, renderReceipt, onCast, onDetail, onQuorum, onOpenRetaliationGuide = null }) {
  const { t, lang } = useLang();
  const id = useId();
  const [picked, setPicked] = useState(null);
  const voted = hasVoted(item);
  const options = item.options ?? [];
  const pick = options.find((option) => option.id === picked);
  // A ballot that lets each voter choose several options takes them in
  // the vote dialog, which states the limit before it is reached.
  const maxPicks = ballotMaxSelections(item);
  const many = maxPicks > 1;
  const needsPick = !many && options.length > 0 && !pick;
  const closeAt = formatGroupMoment(item.closesAt ?? item.closes_at, lang, item.timeZone);
  const quorum = item.quorum?.quorumTarget > 0 ? item.quorum : null;
  const pct = quorum ? Math.min(100, Math.round(100 * quorum.totalVotes / quorum.quorumTarget)) : null;

  return (
    <article className="fern-ballot" aria-labelledby={id}>
      <div className="fern-ballot__meta">
        <span className="fern-ballot__tag">{t("voting.secretBallot")}</span>
        {closeAt ? (
          <span className="fern-ballot__label"><Clock size={15} aria-hidden="true" />{t("voting.fernCloses", { when: closeAt })}</span>
        ) : item.meta ? <span>{item.meta}</span> : null}
        {countdown}
      </div>
      <h2 id={id}>{item.title}</h2>
      <div className="ug-legacy"><OfficerRemovalSummary chapterId={item.chapterId} detail={item.officerRemoval} /></div>
      {item.body && <p className="fern-ballot__body">{item.body}</p>}
      {quorum ? (
        <button type="button" className="fern-ballot__quorum" onClick={() => onQuorum(item)}>
          <ChartArrival as="span" name={`fern-vote-quorum:${item.id}`} className="fern-ballot__quorum-chart">
            <span className="fern-ballot__quorum-copy">
              <span>{t("voting.quorumLabel")} · {quorumTurnoutText(t, quorum)}</span>
              <strong><ArrivalCount value={`${pct}%`} /></strong>
            </span>
            <span className="fern-ballot__track" aria-hidden="true">
              <span className="fern-ballot__fill arrive-meter" style={{ width: `${pct}%` }} />
            </span>
            <span>{t(quorum.totalVotes >= Number(quorum.quorumTarget) ? "altTakePart.quorumReached" : "altTakePart.quorumNotYet")}</span>
          </ChartArrival>
        </button>
      ) : <p className="fern-ballot__body">{t("altTakePart.votesNoTurnout")}</p>}
      {voted ? (
        <div className="fern-ballot__actions">
          <div className="fern-ballot__receipt">
            <span className="fern-ballot__seal" aria-hidden="true"><Check size={20} /></span>
            <div>
              <strong>{notice || t("voting.ballotIn")}</strong>
              <p className="fern-ballot__label">
                {quorum ? t("voting.votedMeta", { turnout: quorumTurnoutText(t, quorum) }) : t("voting.votedMetaNoQuorum")}
              </p>
              {item.receiptCode && (
                <div>
                  {renderReceipt ? renderReceipt(item.receiptCode) : t(demo ? "voting.sampleReceiptCode" : "today.receipt", { code: item.receiptCode })}
                </div>
              )}
              {item.receiptCode && !demo && !renderReceipt && (
                <a href="/verify" target="_blank" rel="noopener">{t("voting.verifyReceipt")}</a>
              )}
            </div>
          </div>
          <button type="button" className="fern-ballot__button" onClick={() => onDetail(item)}>{t("voting.readSummary")}</button>
        </div>
      ) : (
        <form className="fern-ballot__actions" onSubmit={(event) => {
          event.preventDefault();
          if (many) onCast(item);
          else if (!options.length || pick) onCast(item, pick?.id);
        }}>
          {many && <p className="fern-ballot__label">{t("voting.chooseUpTo", { count: maxPicks })}</p>}
          {!many && options.length > 0 && (
            <RadioGroup className="fern-ballot__options" aria-labelledby={id} aria-describedby={needsPick ? `${id}-hint` : undefined}>
              {options.map((option) => (
                <button key={option.id} type="button" role="radio" className="fern-ballot__option"
                  aria-checked={pick?.id === option.id} onClick={() => setPicked(option.id)}>
                  {option.label}
                </button>
              ))}
            </RadioGroup>
          )}
          <p className="fern-ballot__label"><Lock size={15} aria-hidden="true" />{t("voting.anonNote")}</p>
          <BallotRetaliationNote t={t} onOpen={onOpenRetaliationGuide} className="fern-ballot__label" />
          <div className="fern-ballot__controls">
            <button type="button" className="fern-ballot__button" onClick={() => onDetail(item)}>{t("voting.readSummary")}</button>
            {/* blocked-control: the pick-first hint under the controls, linked by aria-describedby. */}
            <button type="submit" className="fern-ballot__button fern-ballot__button--primary"
              disabled={needsPick}
              aria-describedby={needsPick ? `${id}-hint` : undefined}>
              {t(options.length > 0 ? "voting.reviewSubmit" : "voting.castVote")}
            </button>
          </div>
          {needsPick && <p id={`${id}-hint`}>{t("voting.fernPickFirst")}</p>}
        </form>
      )}
    </article>
  );
}

export function FernBallotGrid({ ballots, demo, notice, renderCountdown, renderReceipt, onCast, onDetail, onQuorum, onOpenRetaliationGuide = null }) {
  const { t, lang } = useLang();
  const [filter, setFilter] = useState("all");
  // A lone last ballot spans its row.
  const loneLastRef = useLoneLastCard();
  const voted = ballots.filter(hasVoted).length;
  const counts = { all: ballots.length, open: ballots.length - voted, voted };
  const shown = filter === "all" ? ballots : ballots.filter((item) => hasVoted(item) === (filter === "voted"));
  const fmt = new Intl.NumberFormat(lang);

  if (!ballots.length) return null;
  const [beforeCast, afterCast] = t(ballots.length === 1 ? "voting.fernProgressCount.one" : "voting.fernProgressCount", {
    cast: "{cast}", total: fmt.format(ballots.length),
  }).split("{cast}");
  return (
    <div className="fern-voting">
      <section className="fern-voting__summary" aria-label={t("voting.fernProgress")}>
        <div>
          <h2>{t("voting.fernProgress")}</h2>
          <ChartArrival as="p" name={`fern-vote-progress:${ballots[0].id}`}>
            {beforeCast}<ArrivalCount value={voted} />{afterCast}
          </ChartArrival>
        </div>
        <ul className="fern-voting__markers" aria-hidden="true">
          {ballots.map((item) => <li key={item.id} className={hasVoted(item) ? "fern-voting__marker--voted" : undefined}>
            {hasVoted(item) ? <Check size={17} /> : <span />}
          </li>)}
        </ul>
      </section>
      <div className="fern-voting__filters" role="group" aria-label={t("voting.fernFilter")}>
        {FILTERS.map((value) => (
          <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
            {t(`voting.fernFilter.${value}`, { count: fmt.format(counts[value]) })}
          </button>
        ))}
      </div>
      {shown.length > 0 ? (
        <div className="fern-voting__grid" ref={loneLastRef}>
          {shown.map((item) => (
            <BallotCard key={item.id} item={item} demo={demo} notice={notice}
              countdown={renderCountdown(item)} renderReceipt={renderReceipt}
              onCast={onCast} onDetail={onDetail} onQuorum={onQuorum} onOpenRetaliationGuide={onOpenRetaliationGuide} />
          ))}
        </div>
      ) : <p className="fern-voting__empty">{t(filter === "open" ? "voting.fernNoUncast" : "voting.fernNoVoted")}</p>}
    </div>
  );
}
