import { useCallback, useEffect, useMemo, useState } from "react";
import { LanguageProvider } from "../lib/LanguageContext.jsx";
import { bootLanguage } from "../lib/bootLanguage.js";
import { languageLoaded, loadLanguage, loadPublicLanguage, publicLanguageLoaded } from "../lib/i18n.js";
import { DEFAULT_LANGUAGE, isShippedLanguage } from "../lib/languages.js";
import { SiteLanguageSwitchContext } from "../lib/siteLanguageSwitch.js";
import { useLoadedLanguage } from "../lib/useLoadedLanguage.js";

// UX-UG-STANDALONE-PAGES-NO-LANGUAGE-SWITCH-20261018: the standalone
// pages reached from an email or a link (invitation, password reset, request
// an invite, get the app) rendered in the browser's language with no way to
// change it, while the sign-in card offers English/Español. This shell owns
// the language for one standalone page: it starts from the same boot guess the
// shell uses, keeps the language already on screen until the other catalogue
// has loaded (useLoadedLanguage), and remembers a choice in unionground-lang exactly as
// the sign-in card does, so the next page and the member shell follow it.
// (C-1, C-2, C-3): every page under this shell offers the change to the site
// header inside it, so every signed-out page carries Home's EN ES toggle in the
// one header bar; a visitor who chose Spanish on Home can switch back on each
// of them. The single-card pages take that header too (SiteCardPage), so the
// separate language strip they had above the card is gone.
//
// The single-card pages. They start from the boot guess even when its
// catalogue is not registered yet, and fetch it on first paint, as the
// invitation, reset, request-invite and get-app pages did under the strip and
// /verify and /verify-card did with their own remembered language; the
// signup, stop-updates, contribute and claim cards now open the same way.
export const SITE_CARD_PAGE_PATHS = Object.freeze([
  "/invite", "/app/invite", "/reset-password", "/app/reset-password", "/get-app", "/request-invite",
  "/signup", "/signup/confirm", "/stop-updates", "/verify",
]);

// The pages that start from the boot guess even when its catalogue is not
// registered yet: the card pages, plus Free pilot and Ask your union, which did
// so under the strip before their switch moved into the header. Every other
// page keeps its first paint from before.
export const BOOT_LANGUAGE_STANDALONE_PATHS = Object.freeze([
  ...SITE_CARD_PAGE_PATHS,
]);

export function rememberLanguageChoice(next) {
  try {
    window.localStorage.setItem("unionground-lang", next);
    return true;
  } catch {
    // swallow-ok: storage can be blocked; the caller can keep the language in memory or in the URL.
    return false;
  }
}

// A public page needs only the public pages' words; `wholeLanguage` is for the
// one page here that shows member screens (the Component Kit).
export function StandaloneLanguageShell({ children, loadBootLanguage = false, wholeLanguage = false }) {
  const load = wholeLanguage ? loadLanguage : loadPublicLanguage;
  const loaded = wholeLanguage ? languageLoaded : publicLanguageLoaded;
  // A page that does not load the boot language keeps the shell's
  // long-standing first paint: the boot language only if main.jsx already
  // settled its catalogue, else English throughout, with no late fetch and
  // repaint (tests/web-shell-lazy-directory). Only a visitor's own choice in
  // its header fetches the other catalogue there.
  const [chosen, setChosen] = useState(() => {
    const boot = bootLanguage();
    return loadBootLanguage || loaded(boot) ? boot : DEFAULT_LANGUAGE;
  });
  // Advanced on every selection so a catalogue that failed to load is fetched
  // again when the visitor asks for that language once more.
  const [attempt, setAttempt] = useState(0);
  const { lang } = useLoadedLanguage(chosen, load, attempt, loaded);
  useEffect(() => {
    // Back/Forward can restore this shell without mounting it again. A
    // visitor may have changed language on the page they just left.
    function restoreChoice(event) {
      if (!event.persisted) return;
      try {
        const saved = window.localStorage.getItem("unionground-lang");
        if (isShippedLanguage(saved)) setChosen(saved);
      } catch { /* storage may be unavailable; keep the language on screen */ }
    }
    window.addEventListener("pageshow", restoreChoice);
    return () => window.removeEventListener("pageshow", restoreChoice);
  }, []);
  const change = useCallback((next) => {
    setChosen(next);
    setAttempt((count) => count + 1);
    rememberLanguageChoice(next);
  }, []);
  const siteSwitch = useMemo(() => ({ lang, change }), [lang, change]);
  return (
    <LanguageProvider lang={lang}>
      <SiteLanguageSwitchContext.Provider value={siteSwitch}>
        {children}
      </SiteLanguageSwitchContext.Provider>
    </LanguageProvider>
  );
}
