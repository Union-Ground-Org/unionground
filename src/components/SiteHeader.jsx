import { useEffect, useId, useRef, useState } from "react";
import { SiteIcon } from "./SiteIcon.jsx";
import { BrandMark } from "./BrandMark.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { landingChrome } from "../lib/i18n/landingChromeCopy.js";
import { OFFICIAL_SITE } from "../lib/officialSite.js";
import { siteHomeHref } from "../lib/siteHomeHref.js";
import { useSiteLanguageSwitch } from "../lib/siteLanguageSwitch.js";
import { SiteLanguageToggle } from "./SiteLanguageToggle.jsx";
import "./siteChrome.css";

// The one header of the signed-out site:
// the same brand, links and Sign in on Home, the information pages and the
// request page, on the site's one page edge. The
// sign-in page takes it without the Sign in button. The stylesheet paints it
// pine or paper by the look on the document (src/lib/siteLook.js).
const SITE_LINKS = [
  ["/about", "landing.about"],
  ["/contact", "landing.contact"],
  ...(OFFICIAL_SITE ? [["/pilot", "publicSite.pilot"], ["/press", "publicSite.pressKit"]] : []),
];

// The mark is drawn twice and the stylesheet shows one: on its tile for the
// paper header, and with no tile (gold arrow, white bar) on pine, where a pine
// tile only shrinks the arrow. Both drawings are BrandMark.jsx's.
export function SiteMark({ size = 36 }) {
  return (
    <>
      <BrandMark size={size} className="site-mark site-mark--tile" />
      <BrandMark size={size} variant="plain" className="site-mark site-mark--on-dark" />
    </>
  );
}

export function SiteHeader({ current, lang, onLanguageChange, onSignIn, signInHref = "/auth", signIn = true, pageLinks = [], demoAction }) {
  const context = useLang();
  const { t } = context;
  // A page that passes no handler takes the switch of the signed-out page
  // shell around it (StandaloneLanguageShell), so every public page has the
  // same toggle in the same place ( C-1). The toggle marks the language
  // on screen, not only a language a page passed in.
  const siteSwitch = useSiteLanguageSwitch();
  const changeLanguage = onLanguageChange ?? siteSwitch?.change;
  const pageLang = lang ?? context.lang ?? "en";
  // Carry the header's displayed language to the public home, which cannot
  // read the demo's saved choice across origins.
  const homeHref = siteHomeHref(changeLanguage ? pageLang : undefined);
  const chrome = landingChrome(pageLang);
  const [open, setOpen] = useState(false);
  const headerRef = useRef(null);
  const menuRef = useRef(null);
  const navId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const header = headerRef.current;
    const menu = menuRef.current;
    const page = header.ownerDocument;
    const view = page.defaultView;
    const dismissOutside = (event) => {
      if (!header.contains(event.target)) setOpen(false);
    };
    const dismissOnWideLayout = () => {
      // The full navigation replaces the disclosure at desktop widths.
      if (view.getComputedStyle(menu).display === "none") setOpen(false);
    };
    // Let a tap dismiss the disclosure even when the page target takes no
    // focus. Capture the click without cancelling the target's own action.
    page.addEventListener("click", dismissOutside, true);
    view.addEventListener("resize", dismissOnWideLayout);
    return () => {
      page.removeEventListener("click", dismissOutside, true);
      view.removeEventListener("resize", dismissOnWideLayout);
    };
  }, [open]);

  return (
    <header ref={headerRef} className="site-head" onBlur={(event) => {
      // A folded menu must not cover the link that just received focus.
      // Ignore a blur with no destination, such as pressing its scrollbar.
      const next = event.relatedTarget;
      if (open && next && !event.currentTarget.contains(next)) setOpen(false);
    }} onKeyDown={(event) => {
      if (event.key === "Escape" && open) { setOpen(false); menuRef.current?.focus(); }
    }}>
      <div className="site-wrap site-head__row">
        <a className="site-head__brand" href={homeHref} aria-label={t("landing.homeLabel")}>
          <SiteMark />
          <span className="site-head__name">{t("landing.wordmark")}</span>
        </a>
        {/* On a phone the links and the language toggle open under the header
            from the menu button; choosing a link closes them again. The button
            comes before them in the page, so Tab goes from it into the links. */}
        <button className="site-head__menu" type="button" ref={menuRef} aria-label={chrome.menu} aria-expanded={open} aria-controls={navId} onClick={() => setOpen((shown) => !shown)}>
          <SiteIcon name="menu" />
        </button>
        <nav className={open ? "site-head__nav is-open" : "site-head__nav"} id={navId} aria-label={chrome.siteNav}
          onClick={(event) => {
            const link = event.target.closest?.("a");
            if (!link) return;
            const href = link.getAttribute("href");
            if (href?.startsWith("#")) {
              // Once the menu closes, let native fragment navigation focus
              // the destination without adding it to the tab order.
              const target = link.ownerDocument.getElementById(href.slice(1));
              if (target && !target.hasAttribute("tabindex")) target.tabIndex = -1;
            }
            setOpen(false);
          }}>
          <div className="site-head__links">
            {SITE_LINKS.map(([href, labelKey]) => (
              <a href={href} key={href} aria-current={current === href ? "page" : undefined}>{t(labelKey)}</a>
            ))}
            {pageLinks.map(({ href, label }) => <a className="site-head__jump" href={href} key={href}>{label}</a>)}
          </div>
          {changeLanguage && <SiteLanguageToggle lang={pageLang} onChange={changeLanguage} />}
        </nav>
        {signIn && (
          <div className="site-head__tools">
            {demoAction}
            {onSignIn
              ? <button className="site-head__signin" type="button" onClick={onSignIn}>{t("landing.signIn")}</button>
              : <a className="site-head__signin" href={signInHref}>{t("landing.signIn")}</a>}
          </div>
        )}
      </div>
    </header>
  );
}
