import { SiteMark } from "./SiteHeader.jsx";
import { OperatorLink, SourceAttribution } from "./ServiceIdentity.jsx";
import { SHORT_FOOTER_LINKS, SiteFooterShortNav } from "./SiteFooterShortNav.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { isBuildTimeDemoSurface } from "../lib/demoOrigin.js";
import { OFFICIAL_SITE } from "../lib/officialSite.js";
import { publicContact } from "../lib/publicContact.js";
import { landingChrome } from "../lib/i18n/landingChromeCopy.js";
import "./siteChrome.css";

// The one footer of the signed-out site. FOOTER_LINKS is the one list of
// footer pages; each group names hrefs from it. The request and sign-in pages
// take the short form: the brand and four links, with no columns. Union
// Ground's footer names the operator of this deployment and links its source
// (AGPL-3.0). The official site adds its own pages, mailboxes and social
// accounts (src/lib/officialSite.js); a copy has none of them.
const FOOTER_LINKS = [
  ...SHORT_FOOTER_LINKS,
  { href: "/about", labelKey: "landing.about" },
  { href: "/ai-disclosure", labelKey: "landing.aiDisclosure" },
  { href: "/retention", labelKey: "landing.retention" },
  { href: "/subprocessors", labelKey: "publicSite.subprocessors" },
  { href: "/get-app", labelKey: "publicSite.getApp" },
  // Looking a receipt up needs a server, and the static public site has none.
  ...(isBuildTimeDemoSurface() ? [] : [{ href: "/verify", labelKey: "landing.verify" }]),
  ...(OFFICIAL_SITE ? [
    { href: "/press", labelKey: "publicSite.pressKit" },
    { href: "/pilot", labelKey: "publicSite.pilot" },
    { href: "/pricing", labelKey: "pricing.footerLink" },
  ] : []),
];
const FOOTER_GROUPS = [
  { id: "company", labelKey: "footerCompany", hrefs: ["/about", "/contact", "/press"] },
  { id: "product", labelKey: "footerProduct", hrefs: ["/pilot", "/pricing", "/get-app", "/verify"] },
  { id: "legal", labelKey: "footerLegal", hrefs: ["/privacy", "/terms", "/accessibility", "/ai-disclosure", "/retention", "/subprocessors"] },
];
const CONTACT_ROLES = [["support", "landing.contactSupport"], ["sales", "landing.contactSales"], ["owner", "publicSite.contactCompany"]];
const footerLink = (href) => FOOTER_LINKS.find((link) => link.href === href);

// `legalLink` is one more entry at the end of the Privacy and legal group
// (Home's Stop public updates); `children` sit under the columns (the form
// that link opens). `independence` adds the independent-company sentence to
// the closing line, on pages whose own text does not already say it. The
// landing page passes its own language (it renders outside the member
// language state); the other pages read the provider's.
export function SiteFooter({ short = false, badges = false, lang, independence = false, legalLink = null, children = null }) {
  const context = useLang();
  const { t } = context;
  const chrome = landingChrome(lang ?? context.lang ?? "en");

  return (
    <footer className={short ? (badges ? "site-foot site-foot--short site-foot--badges" : "site-foot site-foot--short") : "site-foot"}>
      <div className="site-wrap">
        <div className="site-foot__grid">
          <div className="site-foot__brand">
            {/* The header's brand is the one link home; this one is a label. */}
            <p className="site-foot__home">
              <SiteMark />
              <span className="site-foot__name">{t("landing.wordmark")}</span>
            </p>
            {!short && <p className="site-foot__about">{t(OFFICIAL_SITE ? "publicSite.fictional" : "landing.companyBody")}</p>}
          </div>
          {short ? (
            <SiteFooterShortNav />
          ) : (
            <nav className="site-foot__links" aria-label={t("landing.footerNavLabel")}>
              {FOOTER_GROUPS.map((group) => (
                <div className={`site-foot__group site-foot__group--${group.id}`} role="group" aria-labelledby={`site-foot-${group.id}`} key={group.id}>
                  <p className="site-foot__heading" id={`site-foot-${group.id}`}>{chrome[group.labelKey]}</p>
                  {group.hrefs.map(footerLink).filter(Boolean).map((link) => <a href={link.href} key={link.href}>{t(link.labelKey)}</a>)}
                  {group.id === "legal" && legalLink}
                </div>
              ))}
              <div className="site-foot__group site-foot__group--contact" role="group" aria-labelledby="site-foot-contact">
                <p className="site-foot__heading" id="site-foot-contact">{chrome.footerContact}</p>
                {CONTACT_ROLES.map(([role, labelKey]) => [role, labelKey, publicContact(role)]).filter(([, , contact]) => contact).map(([role, labelKey, contact]) => (
                  <a className="site-foot__contact" href={contact.href} key={role}>
                    <span className="site-foot__contact-label">{t(labelKey)}</span>{" "}<span className="site-foot__address">{contact.email}</span>
                  </a>
                ))}
                <OperatorLink />
                <SourceAttribution />
              </div>
            </nav>
          )}
        </div>
        {children}
        {!short && OFFICIAL_SITE && (
          <div className="site-foot__follow" role="group" aria-labelledby="site-foot-follow">
            <p className="site-foot__heading" id="site-foot-follow">{chrome.followRow}</p>
            {OFFICIAL_SITE.socialAccounts.map((account) => (
              <a href={account.href} rel="noopener noreferrer" aria-label={chrome.followOn.replace("{network}", account.network)} key={account.id}>{account.handle ? `${account.network} ${account.handle}` : account.network}</a>
            ))}
          </div>
        )}
        <div className="site-foot__legal">
          {OFFICIAL_SITE && <p>{t("publicSite.operatedBy", { operator: OFFICIAL_SITE.operator })}</p>}
          {independence && <p>{t("landing.companyIndependence")}</p>}
          <p>{t("landing.footerLine", { year: new Date().getFullYear() })}</p>
        </div>
      </div>
    </footer>
  );
}
