import { useState } from "react";
import { normalizeMemberReportCard } from "../parity.js";
import { useOrganizationTranslator } from "../../../lib/LanguageContext.jsx";
import "../analyticsCore.css";

// The report-card RPC sends stable English labels for these engagement signals.
const PROTECTED_ACTIVITIES_SIGNAL = "Protected activities (180 days)";
const PARTICIPATION_RECENCY_SIGNAL = "Days since last activity";

const LABELS = {
  en: {
    title: "Participation report card",
    sub: "Your own activity only. Workload submissions are counted separately. Issue volume never lowers this score.",
    overall: "Overall",
    participation: "Participation",
    profileReadiness: "Profile readiness",
    followThrough: "Follow-through",
    nextStep: "Next step: Take part in a campaign activity, such as voting or signing up for a meeting.",
    participationRecency: "Days since your last recorded participation",
    staffDifference: "When you share your score, a staff report can show profile readiness points before your own report is ready.",
    protectedActivities: "Protected activities (180 days)",
    loadFailed: "Your participation report card could not be loaded.",
    retry: "Try again",
  },
  es: {
    title: "Reporte de participación",
    sub: "Solo tu propia actividad. Tus registros de carga se cuentan por separado. La cantidad de asuntos nunca reduce esta puntuación.",
    overall: "General",
    participation: "Participación",
    profileReadiness: "Preparación del perfil",
    followThrough: "Seguimiento",
    nextStep: "Próximo paso: participa en una actividad de la campaña, como votar o inscribirte en una reunión.",
    participationRecency: "Días desde tu última participación registrada",
    staffDifference: "Cuando compartes tu puntuación, un reporte del personal puede mostrar puntos de preparación del perfil antes de que tu propio reporte esté listo.",
    protectedActivities: "Actividades protegidas (180 días)",
    loadFailed: "No se pudo cargar tu reporte de participación.",
    retry: "Intentar de nuevo",
  },
};

export function MemberReportCard({ value, unavailable = false, onRetry = null, lang = "en", children = null }) {
  const [retrying, setRetrying] = useState(false);
  const copy = LABELS[lang] || LABELS.en;
  const t = useOrganizationTranslator(lang);
  const report = normalizeMemberReportCard(value);
  async function retry() {
    // The button exists only with onRetry and is disabled during this read.
    setRetrying(true);
    try { await onRetry(); } catch { /* Keep the unavailable state for another try. */ }
    finally { setRetrying(false); }
  }
  return (
    <section className="plane-card ach-card mi1-report-card" aria-labelledby="member-report-card-title">
      <div>
        <h2 id="member-report-card-title" className="ach-card__title">{copy.title}</h2>
        <p className="mi1-ana__note">{copy.sub}</p>
      </div>
      {unavailable ? <div>
        <p className="mi1-ana__note" role="alert">{copy.loadFailed}</p>
        {onRetry && <button type="button" className="outline-pill mi1-ana__tab" disabled={retrying} aria-busy={retrying} onClick={() => void retry()}>{copy.retry}</button>}
      </div> : report.state === "empty" ? <><p className="mi1-ana__note">{t("analytics.memberReportEmpty")}</p><p className="mi1-ana__note">{copy.staffDifference}</p></> : (
        <>
          <div className="mi1-report-card__overall">
            <strong>{report.overall}</strong>
            <span>{copy.overall}</span>
          </div>
          <div className="mi1-ana__grid">
            {report.components.map((component) => (
              <div key={component.id} className="mi1-ana-score">
                <span>{copy[component.id]}</span><strong>{component.score}</strong>
              </div>
            ))}
          </div>
          <p className="mi1-ana__note">{copy.nextStep}</p>
          {report.signals.length ? (
            <div className="mi1-report-card__signals" aria-label={copy.title}>
              {report.signals.map((signal) => (
                <span key={signal.label}>
                  {signal.label === PARTICIPATION_RECENCY_SIGNAL ? copy.participationRecency : signal.label === PROTECTED_ACTIVITIES_SIGNAL ? copy.protectedActivities : signal.label}: <strong>{signal.value}</strong>
                </span>
              ))}
            </div>
          ) : null}
        </>
      )}
      {children}
    </section>
  );
}
