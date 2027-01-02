// Member
// Home's hero on the website, the Vitals card. The person's points balance in
// the middle, ringed by meetings attended, votes cast and surveys answered this
// quarter (Eastern; src/lib/memberVitals.js, the rule the phone apps use).
// Each ring has its label and "n of m" in words beside it, in ink; its colour
// is only the ring (the first three series colours). Each opens what it
// counts, and the balance opens Rewards. An empty quarter reads "0 of 0"; a
// count that could not load says so and the rest still show. The rings sweep
// round once as the card arrives and again on each switch back to Home
// (ChartArrival, 2.10); under Reduce Motion they are drawn finished.
// The card is Home's own card surface, like every other card on Home: the glass over the drifting
// Home is built for all of Home's cards at once.
import { useId } from "react";
import { ChartArrival } from "../../components/ChartArrival.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { localeFor } from "../../lib/i18n/format.js";
import { meetingsVitals, surveysVitals, vitalsPercent, votesVitals } from "../../lib/memberVitals.js";
import { useMemberVitalsReads } from "./memberVitalsReads.js";
import "./memberVitalsHero.css";

const SIZE = 168;
const STROKE = 12;
const RADII = [76, 60, 44];

// Without the reads (the fixture previews) the snapshot is the source: its
// ballots (kept 14 days after an unvoted close) and its open surveys.
function snapshotBallots(data) {
  if (data.ballotReceiptsUnavailable || !Array.isArray(data.planItems)) return null;
  return data.planItems.filter((item) => item.kind === "ballot")
    .map((item) => ({ id: item.id, closesAt: item.closesAt ?? null, closed: Boolean(item.closed), participated: Boolean(item.participated || item.receiptCode) }));
}

function snapshotSurveys(data) {
  if (!Array.isArray(data.planItems) || data.organizationSurveysUnavailable) return null;
  return data.planItems.filter((item) => item.kind === "pulse")
    .map((item) => ({ id: item.id, closesAt: item.closesAt ?? null, closed: Boolean(item.closed), answered: Boolean(item.participated) }))
    .concat((data.organizationSurveys ?? []).map((item) => ({ id: item.id, closesAt: item.closesAt ?? null, closed: false, answered: Boolean(item.answered) })));
}

// The chapter's meetings only, as the phone reads them: Home's event list also
// carries organization-wide events and upcoming events nearby.
function chapterEvents(data) {
  if (data.eventsUnavailable || !Array.isArray(data.events)) return null;
  const chapterId = data.member?.chapterId;
  return chapterId ? data.events.filter((event) => event?.chapterId === chapterId) : null;
}

export function MemberVitalsHero({ data, api = null, onOpenEvents = null, onOpenVoting = null }) {
  const { t, lang } = useLang();
  const titleId = useId();
  const reads = useMemberVitalsReads(api, data.member?.id ?? null);
  const loading = Boolean(api) && reads === null;
  const now = Date.now();
  const rings = [
    { key: "meetings", label: t("fernHome.vitals.meetings"), count: meetingsVitals(chapterEvents(data), now), loading: false, open: onOpenEvents },
    { key: "votes", label: t("fernHome.vitals.votes"), count: api ? votesVitals(reads?.ballots ?? null, now) : votesVitals(snapshotBallots(data), now), loading, open: onOpenVoting },
    { key: "surveys", label: t("fernHome.vitals.surveys"), count: api ? reads?.surveys ?? null : surveysVitals(snapshotSurveys(data), now), loading, open: onOpenVoting },
  ];
  const number = new Intl.NumberFormat(localeFor(lang));
  return <section className="fern-home-card member-vitals" aria-labelledby={titleId}>
    <h2 id={titleId}>{t("fernHome.vitals.title")}</h2>
    <ChartArrival name="fern-home:vitals" className="member-vitals__body">
      <div className="member-vitals__dial" aria-hidden="true">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" focusable="false">
          {rings.map((ring, index) => {
            const radius = RADII[index];
            const percent = vitalsPercent(ring.count);
            return <g key={ring.key} className={`member-vitals__ring member-vitals__ring--${ring.key}`}>
              <circle className="member-vitals__track" cx={SIZE / 2} cy={SIZE / 2} r={radius} strokeWidth={STROKE} />
              {percent > 0 ? <circle className="member-vitals__arc" cx={SIZE / 2} cy={SIZE / 2} r={radius} strokeWidth={STROKE}
                pathLength="100" strokeDasharray={`${percent} 100`} transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
                style={{ "--vitals-pct": percent, "--arrive-i": index }} /> : null}
            </g>;
          })}
        </svg>
      </div>
      <ul className="member-vitals__legend">
        {rings.map((ring) => {
          const words = ring.loading ? t("fernHome.vitals.loading") : ring.count === null ? t("fernHome.vitals.failed")
            : t("fernHome.vitals.count", { done: number.format(ring.count.done), total: number.format(ring.count.total) });
          const Row = ring.open ? "button" : "div";
          return <li key={ring.key}>
            <Row className={`member-vitals__row member-vitals__row--${ring.key}`} {...(ring.open ? { type: "button", onClick: () => ring.open() } : {})}
              data-state={ring.loading ? "loading" : ring.count === null ? "failed" : "ready"}>
              <span className="member-vitals__swatch" aria-hidden="true" />
              <span className="member-vitals__words"><strong>{ring.label}</strong> <span>{words}</span></span>
            </Row>
          </li>;
        })}
      </ul>
    </ChartArrival>
  </section>;
}
