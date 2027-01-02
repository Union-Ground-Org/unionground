import { PublicContactLine, PublicDocumentShell } from "../components/PublicDocumentShell.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { usePageMetadata } from "../lib/pageMetadata.js";
import { publicContact } from "../lib/publicContact.js";
import "./publicPages.css";

// The official site's pricing page: no prices, plans or tiers. Nothing is
// charged during the preview, and the page says prices would be published here
// before anyone is charged.
export function PricingView() {
  const { t } = useLang();
  usePageMetadata("/pricing");
  const sections = [
    { id: "pricing-free", heading: t("pricing.free.title") },
    { id: "pricing-ask", heading: t("pricing.ask.title") },
  ];
  return (
    <PublicDocumentShell eyebrow={`Union Ground · ${t("legal.publicInformation")}`} title={t("pricing.title")} intro={t("pricing.intro")} sections={sections}>
      <section id="pricing-free">
        <h2>{sections[0].heading}</h2>
        <p>{t("pricing.free.body")}</p>
      </section>
      <section id="pricing-ask">
        <h2>{sections[1].heading}</h2>
        <PublicContactLine body={t("pricing.ask.body")} contact={publicContact("sales")} />
        <a className="public-page-action" href="/pilot">{t("publicSite.pilot")}</a>
      </section>
    </PublicDocumentShell>
  );
}
