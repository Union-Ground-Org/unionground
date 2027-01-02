import { useId } from "react";
import { CalendarClock, Check } from "lucide-react";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatHistoryTimestamp } from "../lib/caseHistoryValue.js";
import { deadlineDayText } from "../lib/caseNextDeadline.js";
import { notePreview } from "../lib/notePreview.js";
import "./fern-case-cards.css";

function initials(name) {
  return name.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join("").toLocaleUpperCase();
}

function OpenCaseCard({ row, onOpen, timeZone }) {
  const { t, lang } = useLang();
  const titleId = useId();
  const { item, latest, deadline } = row;
  const when = latest ? formatHistoryTimestamp(latest.created_at, lang, timeZone) : null;
  const assigned = [[item.stewardName, "cases.stewardLabel"], [item.coordinatorName, "cases.coordinatorLabel"]]
    .filter(([name]) => name?.trim());

  return (
    <article className="fern-case" aria-labelledby={titleId}>
      <div className="fern-case__meta">
        {item.reference && <span className="fern-case__ref">{item.reference}</span>}
        <span className="fern-case__step">{t("mcases.openChip")}</span>
      </div>
      <h2 id={titleId}>
        <button type="button" className="fern-case__title" onClick={() => onOpen(item.id)}>{item.title}</button>
      </h2>
      {/* Every open case keeps its "Latest" slot, saying
          when there is no update yet, so the cards of a row read as a set
          instead of one leaving a 110px hole where the others show a note. */}
      {latest ? (
        <div className="fern-case__note">
          <p className="fern-case__note-label">{t("mcases.latest")}</p>
          <p>{notePreview(latest.body)}</p>
          {when && <time dateTime={when.dateTime}>{when.text}</time>}
        </div>
      ) : (
        <div className="fern-case__note fern-case__note--none">
          <p className="fern-case__note-label">{t("mcases.latest")}</p>
          <p>{t("mcases.latestNone")}</p>
        </div>
      )}
      <div className="fern-case__footer">
        {assigned.length > 0 && (
          <ul className="fern-case__people">
            {assigned.map(([name, role]) => (
              <li key={role}>
                <span className="fern-case__initials" aria-hidden="true">{initials(name)}</span>
                <span>{t(role)} <strong>{name}</strong></span>
              </li>
            ))}
          </ul>
        )}
        {deadline.text && <p className="fern-case__deadline" data-due={deadline.tone}>
          <CalendarClock size={16} aria-hidden="true" />{deadline.text}
        </p>}
        <button type="button" className="fern-case__open" aria-describedby={titleId} onClick={() => onOpen(item.id)}>{t("mcases.fullCase")}</button>
      </div>
    </article>
  );
}

// timeZone: the member's own group clock; closedTag(item): the closed case's
// month and year ("Mar 2025"), the same tag the other My cases layouts show.
export function FernCaseCards({ open, closed, next, onOpen, timeZone = undefined, closedTag = null }) {
  const { t, lang } = useLang();
  const closedTitleId = useId();
  if (!open.length && !closed.length) return null;
  return (
    <>
      <ChartArrival as="section" name="fern-cases:overview" className="fern-cases__overview" aria-label={t("mcases.fernOverview")}>
        <dl className="fern-cases__stats">
          <div className="fern-cases__stat fern-cases__stat--hero">
            <dt>{t("mcases.fernActive")}</dt>
            <dd><ArrivalCount value={open.length} /></dd>
          </div>
          {next && (
            <div className="fern-cases__stat">
              <dt>{t("mcases.fernNext")}</dt>
              <dd><ArrivalCount value={next.days} index={1} /></dd>
              <dd className="fern-cases__stat-ref">
                {next.reference && `${next.reference} · `}<time dateTime={next.dueOn}>{deadlineDayText(next.dueOn, lang, { year: true })}</time>
              </dd>
            </div>
          )}
          <div className="fern-cases__stat">
            <dt>{t("mcases.closedCases")}</dt>
            <dd><ArrivalCount value={closed.length} index={2} /></dd>
          </div>
        </dl>
      </ChartArrival>
      {open.length > 0 && (
        <div className="fern-cases__cards">
          {open.map((row) => <OpenCaseCard key={row.item.id} row={row} onOpen={onOpen} timeZone={timeZone} />)}
        </div>
      )}
      {closed.length > 0 && (
        <section className="fern-cases__closed fern-cases__stat" aria-labelledby={closedTitleId}>
          <h2 id={closedTitleId}>{t("mcases.closedCases")}</h2>
          <ul>
            {closed.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => onOpen(item.id)}>
                  <span className="fern-case__initials" aria-hidden="true">{item.status === "resolved" ? <Check size={18} /> : "—"}</span>
                  <span><strong>{item.title}</strong>{" "}<small>{[item.reference, t(item.status === "resolved" ? "mcases.resolvedChip" : "mcases.closed"), closedTag?.(item)].filter(Boolean).join(" · ")}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
