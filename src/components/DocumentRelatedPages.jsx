import { useLang } from "../lib/LanguageContext.jsx";

// A document page's related pages
// are one row of links under one heading, never a one-item bulleted list and
// never two link styles. Each link's words are the existing catalogue entries
// the page passes in (`labelKey`); nothing here writes new legal wording. The
// shell's "Back to top" follows it (PublicDocumentShell.jsx).
export function DocumentRelatedPages({ id = "legal-related", titleKey = "legal.privacy.links.title", links }) {
  const { t } = useLang();
  if (!links?.length) return null;
  const headingId = `${id}-title`;
  return (
    <section id={id} aria-labelledby={headingId}>
      <h2 id={headingId}>{t(titleKey)}</h2>
      <ul className="doc-related">
        {links.map(([href, labelKey]) => (
          <li className="doc-related__item" key={href}><a className="doc-related__link" href={href}>{t(labelKey)}</a></li>
        ))}
      </ul>
    </section>
  );
}
