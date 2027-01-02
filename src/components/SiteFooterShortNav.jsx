import { useLang } from "../lib/LanguageContext.jsx";

export const SHORT_FOOTER_LINKS = [
  { href: "/privacy", labelKey: "landing.privacy" },
  { href: "/terms", labelKey: "landing.terms" },
  { href: "/accessibility", labelKey: "landing.accessibility" },
  { href: "/contact", labelKey: "landing.contact" },
];

// Also used by the public card's fallback footer. Keep this independent of
// the chrome chunk so its links work even when that chunk cannot load.
export function SiteFooterShortNav() {
  const { t } = useLang();
  return <nav className="site-foot__short" aria-label={t("landing.footerNavLabel")}>
    {SHORT_FOOTER_LINKS.map(({ href, labelKey }) => <a href={href} key={href}>{t(labelKey)}</a>)}
  </nav>;
}
