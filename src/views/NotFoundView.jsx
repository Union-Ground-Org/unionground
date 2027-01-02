import { useState } from "react";
import { IdentityThemeScope } from "../components/IdentityThemeScope.jsx";
import { SiteFooter } from "../components/SiteFooter.jsx";
import { SiteHeader } from "../components/SiteHeader.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { siteHomeHref } from "../lib/siteHomeHref.js";
import "./notFoundView.css";

// The
// not-found page keeps the site's header and footer in the day's look, with
// one sentence and two ways out, Home and back to where the person was
// (docs/contracts/standards-index.md, 3.6). Production serves this page for
// every unknown address: the build writes it as dist/404.html
// (scripts/public-route-metadata.mjs). With no earlier page in the tab there
// is nowhere to go back to, so the second way out is Contact instead of a
// Back button that would do nothing.
export function NotFoundView() {
  const { lang, t } = useLang();
  const [canGoBack] = useState(() => (globalThis.history?.length ?? 0) > 1);
  return (
    <IdentityThemeScope>
      <div className="site-page site-missing">
        <SiteHeader />
        <main className="site-missing__main">
          <div className="site-missing__card">
            <h1>{t("notFound.title")}</h1>
            <p className="site-missing__body">{t("notFound.body")}</p>
            <div className="site-missing__actions">
              <a className="site-missing__home" href={siteHomeHref(lang)}>{t("notFound.home")}</a>
              {canGoBack
                ? <button className="site-missing__other" type="button" onClick={() => globalThis.history.back()}>{t("notFound.back")}</button>
                : <a className="site-missing__other" href="/contact">{t("landing.contact")}</a>}
            </div>
          </div>
        </main>
        <SiteFooter />
      </div>
    </IdentityThemeScope>
  );
}
