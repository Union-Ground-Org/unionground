import { useId } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import "./rights-questions.css";
import "../../lib/i18n/features/rightsQuestionsStrings.js";

const MEMBER_QUESTIONS = [
  { key: "meetingNotes", sources: [] },
  { key: "contractQuestion", sources: [] },
  { key: "visa", sources: [["sourceStudyInTheStates", "https://studyinthestates.dhs.gov/"]] },
];

// Retain the sourced campaign guidance from finding 117 of
const ORGANIZING_QUESTIONS = [
  { key: "cardProtection", sources: [["sourceNlrbInterfering", "https://www.nlrb.gov/about-nlrb/rights-we-protect/the-law/interfering-with-employee-rights-section-7-8a1"]] },
  { key: "supervisorAsks", sources: [["sourceNlrbInterfering", "https://www.nlrb.gov/about-nlrb/rights-we-protect/the-law/interfering-with-employee-rights-section-7-8a1"]] },
  { key: "whoSees", sources: [["sourceNlrbForm", "https://www.nlrb.gov/about-nlrb/rights-we-protect/the-law/employees/your-right-to-form-a-union"]] },
  { key: "partTime", sources: [] },
];

export function RightsCommonQuestions({ onAskSteward = null }) {
  const { t } = useLang();
  const titleId = useId();
  const renderQuestions = (questions) => questions.map(({ key, sources }) => <details key={key} className="rights-questions__item">
    <summary>{t(`rightsQuestions.${key}.q`)}</summary>
    <p>{t(`rightsQuestions.${key}.a`)}</p>
    {sources.map(([label, href]) => <p key={href} className="rights-questions__source">
      {t("rightsQuestions.source")}: <a href={href} target="_blank" rel="noopener noreferrer">{t(`rightsQuestions.${label}`)}</a>
    </p>)}
  </details>);
  return <section className="rights-questions" aria-labelledby={titleId}>
    <h2 id={titleId}>{t("rightsQuestions.title")}</h2>
    <p className="rights-questions__sub">{t("rightsQuestions.sub")}</p>
    {/* This edition is for organizing: those questions come first, unfolded. */}
    {renderQuestions(ORGANIZING_QUESTIONS)}
    {renderQuestions(MEMBER_QUESTIONS)}
    <p className="rights-questions__referral">{t("rightsQuestions.referral")}</p>
    {onAskSteward && <button type="button" className="outline-pill" onClick={onAskSteward}>{t("rightsQuestions.askSteward")}</button>}
  </section>;
}
