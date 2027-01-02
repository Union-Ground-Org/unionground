import { useEffect, useState, useSyncExternalStore } from "react";
import { IdentityThemeScope } from "./IdentityThemeScope.jsx";
import { SiteFooter } from "./SiteFooter.jsx";
import { SiteHeader } from "./SiteHeader.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { scrollToFragment } from "../lib/scrollToFragment.js";
import "./publicDocumentShell.css";

// One published contact line: the address when Union Ground publishes one
// (src/lib/publicContact.js), and the plain "none published yet" sentence
// otherwise. No page invents a mailbox while none exists.
export function PublicContactLine({ body, contact }) {
  const { t } = useLang();
  const lead = body ? `${body} ` : "";
  // In a narrow card the address breaks after the @, never inside a word.
  const [mailbox, domain] = (contact?.email ?? "").split("@");
  return contact
    ? <p>{lead}<a href={contact.href}>{mailbox}@<wbr />{domain}</a></p>
    : <p>{lead}{t("legal.contact.none")}</p>;
}

// REQ-UG-LOVABLE-PUBLIC-SITE-BATCH-B-PORT-20261103 (WEB-PUB-04, -15,
// -24): on a phone the long contents list sat above the text as a crowded
// two-column block. At the width where the layout stacks (styles.css, 760px)
// it becomes one closed "On this page · N sections" control listing every
// section in one column; it closes again when a section is chosen. jsdom and
// wide screens keep the open side index.
const PHONE_CONTENTS = "(max-width: 760px)";

function subscribePhoneContents(onChange) {
  const query = globalThis.matchMedia?.(PHONE_CONTENTS);
  query?.addEventListener?.("change", onChange);
  return () => query?.removeEventListener?.("change", onChange);
}

const phoneContents = () => globalThis.matchMedia?.(PHONE_CONTENTS).matches === true;

// The contents list marks the section being read. The first indexed
// section whose top is in the upper part of the window, below the sticky
// header, is current; without IntersectionObserver nothing is marked.
function useCurrentSection(ids) {
  const [current, setCurrent] = useState(null);
  useEffect(() => {
    const Observer = globalThis.IntersectionObserver;
    const targets = ids.split(" ").map((id) => id && document.getElementById(id)).filter(Boolean);
    if (typeof Observer !== "function" || !targets.length) return undefined;
    const showing = new Set();
    const observer = new Observer((entries) => {
      entries.forEach((entry) => (entry.isIntersecting ? showing.add(entry.target) : showing.delete(entry.target)));
      const first = targets.find((target) => showing.has(target));
      setCurrent(first?.id ?? null);
    }, { rootMargin: "-96px 0px -55% 0px" });
    targets.forEach((target) => observer.observe(target));
    return () => observer.disconnect();
  }, [ids]);
  return current;
}

function followFoldedContents(event) {
  const link = event.target.closest?.("a[href^='#']");
  if (!link) return;

  // Closing the disclosure hides the focused link. Let native fragment
  // navigation focus the destination without making it a new Tab stop.
  const section = link.ownerDocument.getElementById(link.getAttribute("href").slice(1));
  if (section && !section.hasAttribute("tabindex")) section.tabIndex = -1;
  event.currentTarget.open = false;
}

// Only pages with
// five or more sections show an "On this page" index; shorter pages stay clean.
const MIN_INDEX_SECTIONS = 5;

export function PublicDocumentShell({ className, eyebrow, title, intro, notice, sections, indexSections = sections, signInHref, children }) {
  const { t } = useLang();
  const phone = useSyncExternalStore(subscribePhoneContents, phoneContents, () => false);
  const showIndex = indexSections.length >= MIN_INDEX_SECTIONS;
  // A union profile supplies its own heading. On phones the folded contents
  // stays at the top of the reading card, immediately above the title.
  const titleBand = !phone && !!title;
  // A link to a section (Home's walkthrough link to /press#video, a shared
  // /about#about-team) arrives before this lazily loaded page has drawn the
  // section, so the browser's own jump finds nothing. Jump once it is drawn.
  useEffect(() => {
    scrollToFragment(window.location.hash, document);
  }, []);
  const current = useCurrentSection(showIndex ? indexSections.map((section) => section.id).join(" ") : "");
  const currentHeading = phone && indexSections.find(section => section.id === current)?.heading;
  const index = showIndex ? <nav aria-label={t("legal.contents")}>
    {indexSections.map((section) => <a href={`#${section.id}`} key={section.id}
      aria-current={current === section.id ? "location" : undefined}>{section.heading}</a>)}
  </nav> : null;

  return (
    <IdentityThemeScope>
      {/* The site's shared header and footer (
          2026); the header marks this page's own link. */}
      <div className={className ? `public-document-shell site-page ${className}` : "public-document-shell site-page"}>
        <SiteHeader current={window.location.pathname} signInHref={signInHref} />
        {titleBand && (
          <div className="public-document-title" id="page-top" role="region" aria-labelledby="document-title" tabIndex={-1}>
            <div className="site-wrap">
              <p className="eyebrow">{eyebrow}</p>
              <h1 id="document-title">{title}</h1>
            </div>
          </div>
        )}
        <div className={showIndex ? "public-document-layout" : "public-document-layout public-document-layout--no-index"}>
          {/* The index name belongs to the nav alone. Naming the aside too put
              the same name on two nested landmarks back to back. */}
          {/* On a phone the folded contents are the first row of the page
              card, not a second box stacked on top of it. */}
          {showIndex && !phone && (
            <aside className="public-document-index">
              <strong>{t("legal.contents")}</strong>
              {index}
            </aside>
          )}
          <main className="legal-page" id={titleBand ? undefined : "page-top"} aria-labelledby={titleBand ? "document-title" : undefined}>
            {showIndex && phone && (
              <details className="public-document-index public-document-contents"
                onClick={followFoldedContents}>
                <summary>
                  <span>{t("publicDocument.contentsCount", { count: indexSections.length })}
                    {currentHeading && <span className="public-document-contents__current">{currentHeading}</span>}
                  </span>
                </summary>
                {index}
              </details>
            )}
            {!titleBand && <p className="eyebrow">{eyebrow}</p>}
            {!titleBand && title && <h1>{title}</h1>}
            {intro && <p className="legal-page__intro">{intro}</p>}
            {notice && <p className="legal-page__notice">{notice}</p>}
            {children}
            {/* No link row of footer pages here: it repeated the site footer
                directly above it. Each page ends the same way
                instead (inner-page rule 7): its related pages
                (DocumentRelatedPages.jsx), its contact and Back to top. */}
            <p className="doc-top"><a className="doc-top__link" href="#page-top">{t("publicDocument.backToTop")}</a></p>
          </main>
        </div>
        <SiteFooter />
      </div>
    </IdentityThemeScope>
  );
}
