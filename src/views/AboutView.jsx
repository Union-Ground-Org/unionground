import { DocumentRelatedPages } from "../components/DocumentRelatedPages.jsx";
import { PublicContactLine, PublicDocumentShell } from "../components/PublicDocumentShell.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { OFFICIAL_SITE } from "../lib/officialSite.js";
import { publishedCopyKey } from "../lib/publishedCopy.js";
import { publicContact } from "../lib/publicContact.js";
import { usePageMetadata } from "../lib/pageMetadata.js";

// The product as built, and who operates it. A deployment that publishes no
// company, website or mailbox says plainly that it does not.
const SECTIONS = [
  ["about.product.title", "about.product.body"],
  ["about.serves.title", "about.serves.body"],
  ["about.company.title", "about.company.body"],
  ["about.independence.title", "about.independence.body"],
];

const RELATED = [["/operator", "operator.title"], ["/privacy", "legal.deletionRequest.links.privacy"], ["/contact", "contact.title"]];

export function AboutView() {
  const { t } = useLang();
  usePageMetadata("/about");

  const sections = SECTIONS.map(([headingKey, bodyKey], index) => ({ id: `about-section-${index + 1}`, heading: t(publishedCopyKey(headingKey)), body: t(publishedCopyKey(bodyKey), { operator: OFFICIAL_SITE?.operator }) }));
  const contactSection = { id: "about-contact", heading: t("about.contact.title") };
  return (
    <PublicDocumentShell
      eyebrow={`Union Ground · ${t("legal.publicInformation")}`}
      title={t("about.title")}
      intro={t("about.intro")}
      notice={t("legal.summaryNotice")}
      sections={sections}
      indexSections={[...sections, { id: "about-related", heading: t("legal.privacy.links.title") }, contactSection]}
    >
      <dl className="company-page__identity">
        <div><dt>{t("about.productName")}</dt><dd>Union Ground</dd></div>
        <div><dt>{t("about.legalName")}</dt><dd>{OFFICIAL_SITE?.operator ?? t("about.notPublished")}</dd></div>
        <div><dt>{t("about.website")}</dt><dd>{OFFICIAL_SITE?.website ?? t("about.notPublished")}</dd></div>
      </dl>
      {sections.map((section) => (
        <section id={section.id} key={section.id}>
          <h2>{section.heading}</h2>
          <p>{section.body}</p>
        </section>
      ))}
      <DocumentRelatedPages id="about-related" links={RELATED} />
      <section id={contactSection.id} className="legal-page__contact" aria-labelledby="about-contact-title">
        <h2 id="about-contact-title">{contactSection.heading}</h2>
        <PublicContactLine body={t("about.contact.body")} contact={publicContact("owner")} />
      </section>
    </PublicDocumentShell>
  );
}
