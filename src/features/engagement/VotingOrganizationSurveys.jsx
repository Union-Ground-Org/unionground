import { useContext, useId } from "react";
import { MyWorkLinkAccess } from "../../lib/myWorkLinkAccess.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatReaderMoment } from "../../lib/i18n/readerMoment.js";
import { itemTimeZone, useGroupTimeZones, viewerTimeZone } from "../../lib/groupTimeZones.js";
import { surveyPeriodLabel } from "./surveyPeriodLabel.js";
import "./votingOrganizationSurveys.css";

// People looked for the quarterly survey in the Voting tab and did not find it. The
// quarterly check-in and every other organization
// survey are answered in Be heard (MemberEngagement), where the answers,
// sections and saved progress live; Voting lists them so a member who looks
// for a survey under Voting finds it, and each card opens the survey there
// (/m/voice?survey=<id> scrolls to it). `surveys` comes from
// votingOrganizationSurveys: open only, the quarterly check-in first.
function surveyHref(id) {
  return `/m/voice?survey=${encodeURIComponent(id)}`;
}

export function VotingOrganizationSurveys({ surveys = [], onOpenSurvey = null, variant = "classic", headingLevel = 2 }) {
  const { t, lang } = useLang();
  const zones = useGroupTimeZones()?.zones;
  const idPrefix = useId();
  const canOpen = useContext(MyWorkLinkAccess);
  if (!surveys.length) return null;
  const Heading = `h${headingLevel}`;
  const alt = variant === "alt";
  return surveys.map((survey) => {
    const quarterly = survey.cadence === "quarterly";
    const titleId = `voting-org-survey-${survey.id}`;
    const actionId = `${idPrefix}-${survey.id}-action`;
    const closes = survey.closesAt ? formatReaderMoment(survey.closesAt, lang, viewerTimeZone(zones), itemTimeZone(zones, survey)) : "";
    const facts = [
      Number.isInteger(survey.questionCount) && survey.questionCount > 0
        ? t(survey.questionCount === 1 ? "voting.orgSurveyQuestionsOne" : "voting.orgSurveyQuestionsMany", { count: survey.questionCount })
        : null,
      closes ? t("voting.orgSurveyCloses", { date: closes }) : null,
    ].filter(Boolean).join(" · ");
    const period = quarterly ? surveyPeriodLabel(survey.periodKey, t) : "";
    const kind = quarterly
      ? (period ? t("voting.quarterlySurveyChipPeriod", { period }) : t("voting.quarterlySurveyChip"))
      : t("voting.orgSurveyChip");
    const href = surveyHref(survey.id);
    const blocked = canOpen && !canOpen("voice", href);
    const open = (event) => {
      if (!onOpenSurvey || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onOpenSurvey(survey.id, href);
    };
    return <article key={survey.id} id={`org-survey-${survey.id}`} aria-labelledby={titleId}
      className={alt ? "ug-panel ug-ta-ballot voting-org-survey voting-org-survey--alt" : "voting-card voting-org-survey"}
      data-survey-cadence={survey.cadence || undefined}>
      <div className="voting-org-survey__head">
        <span className={`voting-org-survey__chip${quarterly ? " voting-org-survey__chip--quarterly" : ""}`}>{kind}</span>
        {facts && <span className="voting-org-survey__meta">{facts}</span>}
      </div>
      <Heading id={titleId} className="voting-org-survey__title">{survey.title}</Heading>
      {survey.answered
        ? <p className="voting-org-survey__done"><span aria-hidden="true">✓</span> {t("voting.orgSurveyDone")}</p>
        : !blocked && <p className="voting-org-survey__where">{t("voting.orgSurveyWhere")}</p>}
      {/* The link's name is its action and the survey's title, so a list of
          links reads "Answer the survey, Quarterly check-in" and not the
          same words for every card. */}
      {blocked
        ? <p className="voting-org-survey__where" role="status">{t("voting.orgSurveyRole")}</p>
        : <a id={actionId} className={`voting-org-survey__action${survey.answered ? " voting-org-survey__action--quiet" : ""}`} href={href} onClick={open}
          aria-labelledby={`${actionId} ${titleId}`}>
          {t(survey.answered ? "voting.orgSurveyReview" : "voting.orgSurveyAnswer")}
        </a>}
    </article>;
  });
}
