import { Component, Suspense, useLayoutEffect, useRef } from "react";
import { IdentityThemeScope } from "./IdentityThemeScope.jsx";
import { SiteFooterShortNav } from "./SiteFooterShortNav.jsx";
import { SiteLanguageToggle } from "./SiteLanguageToggle.jsx";
import { captureViewError } from "../lib/deferredObservability.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { lazyView } from "../lib/lazyView.js";
import { siteHomeHref } from "../lib/siteHomeHref.js";
import { useSiteLanguageSwitch } from "../lib/siteLanguageSwitch.js";
import "./siteCardFooterFallback.css";

// The signed-out pages that are one centred card (invitation,
// reset, signup, request an invite, get the app, share documents, stop
// updates, the two verify pages, organization claim) had no site header or
// footer, so /contribute had no way home. The router puts each of them in
// this frame: the site's one header (brand linking home, links, the EN ES
// toggle of StandaloneLanguageShell, Sign in) and the short footer, as the
// sign-in page has. The card is the page's own main, unchanged.
//
// The header and footer are optional chrome around a card that is already on
// screen: they load in a chunk of their own, and while it loads, or if it
// fails, the card stays mounted and usable under a plain header with the
// brand link home and the same language toggle. Nothing here suspends, shows
// an error in place of the card, or reloads the page, so a card that holds
// state from its address (a scanned membership card, a reset or invitation
// token) keeps it.
const SiteCardHeader = lazyView(() => import("./SiteCardChrome.jsx").then((m) => ({ default: m.SiteCardHeader })));
const SiteCardFooter = lazyView(() => import("./SiteCardChrome.jsx").then((m) => ({ default: m.SiteCardFooter })));

// Shows its fallback when the chrome chunk cannot load; reports the failure
// and never retries by reloading.
export class ChromeBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    captureViewError(error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

// When the site header takes the plain header's place, a keyboard user who
// was on the plain header's Home link or toggle would otherwise be dropped to
// the top of the document. The plain header notes which of its two controls
// held focus as it leaves (a layout cleanup runs before its nodes go), and
// the site header moves focus to the matching control as it arrives
// (SiteCardChrome.jsx).
function PlainCardHeader({ focusHandOff }) {
  const { t, lang } = useLang();
  const siteSwitch = useSiteLanguageSwitch();
  const headerRef = useRef(null);
  useLayoutEffect(() => () => {
    const active = document.activeElement;
    if (!headerRef.current || !active || !headerRef.current.contains(active)) return;
    focusHandOff.current = active.classList.contains("land-lang") ? "toggle" : "home";
  }, [focusHandOff]);
  return (
    <header className="site-card-plain-head" ref={headerRef}>
      <a className="site-card-plain-head__brand" href={siteHomeHref(siteSwitch?.lang)} aria-label={t("landing.homeLabel")}>{t("landing.wordmark")}</a>
      {siteSwitch && <SiteLanguageToggle lang={siteSwitch.lang ?? lang} onChange={siteSwitch.change} />}
    </header>
  );
}

function PlainCardFooter({ space }) {
  const { t } = useLang();
  return <footer className="site-card-foot-fallback">
    {space}
    <div className="site-card-foot-fallback__body">
      <SiteFooterShortNav />
      <p>{t("landing.footerLine", { year: new Date().getFullYear() })}</p>
    </div>
  </footer>;
}

export function SiteCardPage({ children, fullFooter = false }) {
  const focusHandOff = useRef(null);
  const plainHeader = <PlainCardHeader focusHandOff={focusHandOff} />;
  // Reserve the short footer's height while it loads. If the chunk fails,
  // keep that space and offer the same links without the optional chrome.
  const footerSpace = <div className="site-card-foot-space" aria-hidden="true" />;
  return (
    <IdentityThemeScope>
      <div className="site-page site-card-page">
        <ChromeBoundary fallback={plainHeader}>
          <Suspense fallback={plainHeader}>
            <SiteCardHeader focusHandOff={focusHandOff} />
          </Suspense>
        </ChromeBoundary>
        {children}
        <ChromeBoundary fallback={<PlainCardFooter space={footerSpace} />}>
          <Suspense fallback={footerSpace}>
            <SiteCardFooter full={fullFooter} />
          </Suspense>
        </ChromeBoundary>
      </div>
    </IdentityThemeScope>
  );
}
