import { useId } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { SHUT_OFF_RESPONSE_STEPS } from "../../lib/shutOffLegalThreat.js";
import "../../lib/i18n/features/caseIntakeStrings.js";
import "./case-intake.css";

// Calm 3-step response card shown when a member chooses or views an
// "Account shut off" or "Legal threat" case.
export function ShutOffResponseSteps({ onMessages = null }) {
  const { lang, t } = useLang();
  const headingId = useId();
  const copy = SHUT_OFF_RESPONSE_STEPS[lang === "es" ? "es" : "en"];
  return (
    <section className="case-intake__steps" aria-labelledby={headingId}>
      <h3 id={headingId} className="case-intake__steps-title">{copy.heading}</h3>
      <p className="case-intake__steps-intro">{copy.intro}</p>
      <ol className="case-intake__steps-list">
        {copy.steps.map((step) => (
          <li key={step.title}>
            <strong>{step.title}.</strong> {step.detail}
          </li>
        ))}
      </ol>
      {typeof onMessages === "function" && (
        <button type="button" className="cwk-btn cwk-btn--soft" onClick={onMessages}>
          {t("caseIntake.shutOffMessageSteward")}
        </button>
      )}
    </section>
  );
}
