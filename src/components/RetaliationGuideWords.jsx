import { useLang } from "../lib/LanguageContext.jsx";

// The rights guide's own words on retaliation, before a member
// files a case or a report. They open in place, not on the Rights page: leaving
// a half-written form would lose what was typed. The guide's description ends
// with its own "not legal advice" line. `guide` is qaRetaliationGuide's answer:
// null where the member's guides do not hold it, and then nothing shows.
export function RetaliationGuideWords({ guide = null, className }) {
  const { t } = useLang();
  if (!guide) return null;
  return (
    <details className={className}>
      <summary>{t("qaProtection.retaliationLink")}</summary>
      <p><strong>{guide.title}</strong></p>
      <p>{guide.description}</p>
      <ul>{(guide.steps ?? []).map((step) => <li key={step}>{step}</li>)}</ul>
    </details>
  );
}
