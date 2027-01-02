import { PublicDocumentShell } from "../components/PublicDocumentShell.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { usePageMetadata } from "../lib/pageMetadata.js";
import { mailtoRequest } from "../lib/mailtoRequest.js";
import "./publicPages.css";

// The free pilot page of the official site: what the pilot includes, how it
// works, who it is for, what is asked, questions, and the request. The public
// site is static (docs/contracts/demo-deploy.md), so the request is an email
// the visitor's own mail program sends, never a form.
const INCLUDES = ["1", "2", "3", "4", "5", "6"];
const STEPS = ["1", "2", "3", "4"];
const ASKS = ["1", "2", "3"];
const QUESTIONS = ["cost", "data", "spanish", "legal"];
const DEMO_HREF = "/m?demo=1";

export function PilotView() {
  const { t } = useLang();
  usePageMetadata("/pilot");
  const requestHref = mailtoRequest("sales", { subject: t("pilot.request.subject"), body: t("pilot.request.body") });
  const sections = [
    { id: "pilot-includes", heading: t("pilot.includes.title") },
    { id: "pilot-how", heading: t("pilot.how.title") },
    { id: "pilot-who", heading: t("pilot.who.title") },
    { id: "pilot-asks", heading: t("pilot.asks.title") },
    { id: "pilot-faq", heading: t("pilot.faq.title") },
    { id: "pilot-request", heading: t("pilot.request.title") },
  ];
  return (
    <PublicDocumentShell eyebrow={t("pilot.eyebrow")} title={t("pilot.title")} intro={t("pilot.intro")} notice={t("pilot.status")} sections={sections}>
      <div className="public-page-actions">
        {requestHref && <a className="public-page-action" href={requestHref}>{t("pilot.request.action")}</a>}
        <a className="public-page-action public-page-action--secondary" href={DEMO_HREF}>{t("publicSite.demo")}</a>
      </div>
      <section id="pilot-includes">
        <h2>{sections[0].heading}</h2>
        <ul>{INCLUDES.map((n) => <li key={n}>{t(`pilot.includes.${n}`)}</li>)}</ul>
      </section>
      <section id="pilot-how">
        <h2>{sections[1].heading}</h2>
        <ol className="public-page-steps">
          {STEPS.map((n) => <li key={n}><strong>{t(`pilot.how.${n}.title`)}</strong> {t(`pilot.how.${n}.body`)}</li>)}
        </ol>
      </section>
      <section id="pilot-who">
        <h2>{sections[2].heading}</h2>
        <p>{t("pilot.who.body")}</p>
      </section>
      <section id="pilot-asks">
        <h2>{sections[3].heading}</h2>
        <ol>{ASKS.map((n) => <li key={n}>{t(`pilot.asks.${n}`)}</li>)}</ol>
      </section>
      <section id="pilot-faq">
        <h2>{sections[4].heading}</h2>
        {QUESTIONS.map((id) => (
          <details className="public-page-faq" key={id}>
            <summary>{t(`pilot.faq.${id}.q`)}</summary>
            <p>{t(`pilot.faq.${id}.a`)}</p>
          </details>
        ))}
      </section>
      <section id="pilot-request">
        <h2>{sections[5].heading}</h2>
        <p>{t("publicSite.emailSafety")}</p>
        {requestHref && <a className="public-page-action" href={requestHref}>{t("pilot.request.action")}</a>}
      </section>
    </PublicDocumentShell>
  );
}
