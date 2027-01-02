import { useLang } from "../lib/LanguageContext.jsx";
import { DEFAULT_LANGUAGE, LANGUAGE_NAME_KEYS, SHIPPED_LANGUAGES, isShippedLanguage, nextLanguage } from "../lib/languages.js";

// The site's language toggle, one control for the site header and for
// the card pages' plain header while the site header loads or after it failed
// to. A tap advances through the shipped languages in order.
// Its look is .land-lang in src/styles.css (a 48px hit target), which every
// page already has.
export function SiteLanguageToggle({ lang, onChange }) {
  const { t } = useLang();
  const shownLang = isShippedLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  const target = nextLanguage(shownLang);
  const targetName = t(LANGUAGE_NAME_KEYS[target]);
  // One small toggle, not two pills. The filled half of the track is
  // the language on screen. The button's name starts with the visible "EN ES"
  // so voice control can say what it sees (WCAG 2.5.3), then names the
  // language it switches to, in that language.
  return (
    <button className="land-lang" type="button" title={targetName} onClick={() => onChange(target)}>
      <span className="land-lang-track">
        {SHIPPED_LANGUAGES.map((code) => (
          <span key={code} className="land-lang-option" data-current={code === shownLang ? "true" : undefined}>
            {code.toUpperCase()}
          </span>
        ))}
      </span>
      <span className="sr-only" lang={target}> {targetName}</span>
    </button>
  );
}
