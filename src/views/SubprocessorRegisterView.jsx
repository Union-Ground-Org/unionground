import { PublicContactLine, PublicDocumentShell } from "../components/PublicDocumentShell.jsx";
import { DocumentRelatedPages } from "../components/DocumentRelatedPages.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";
import { register, withoutReviewNote } from "../lib/subprocessorRegister.js";
import { publicContact } from "../lib/publicContact.js";
import "../lib/i18n/features/subprocessorsStrings.js";
import "../lib/i18n/features/telemetryStrings.js";
import "./legalTables.css";

// The register is a
// ruled table with the same columns in every row, a location that is not
// confirmed shows a status word beside it, and the change history is dated
// rows, newest first, showing what changed with the earlier wording one tap
// away. Every word still comes from the reviewed register.
function Day({ value, lang, className }) {
  return <time className={className} dateTime={value}>{formatCalendarDay(value, lang) || value}</time>;
}

// Related pages, in the catalogue entries their siblings already publish.
const RELATED = [
  ["/privacy", "legal.deletionRequest.links.privacy"],
  ["/telemetry", "telemetry.title"],
  ["/ai-disclosure", "legal.aiDisclosure.title"],
];

// The change labels the reviewed register's summaries open with, in English
// and Spanish, and the page's own "amended" label in both.
const SUMMARY_CHANGE_LABELS = Object.freeze([
  "Wording only", "Scope widened", "Scope amended", register.copy.en.amended,
  "Solo cambia la redacción", "Alcance ampliado", "Alcance modificado", register.copy.es.amended,
]);

export function SubprocessorRegisterView() {
  const { t, lang } = useLang();
  const templateNotice = (register.copy[lang] ?? register.copy.en).notOperative;
  // Use the public site name in the page; the reviewed register retains the exact scope and evidence.
  const providerName = (id) => register.providers.find((provider) => provider.id === id)?.name || id;
  // Some reviewed summaries already open with their own change label ("Scope
  // amended:", "Wording only:", "Scope widened:"); never chain a second one.
  // Only those known labels count, so a summary that opens with
  // a provider's name ("Resend: ...") still gets its "Scope amended:" label.
  const amendedText = (summary) => (SUMMARY_CHANGE_LABELS.some((label) => summary.startsWith(`${label}: `))
    ? summary : `${t("subprocessors.amended")}: ${summary}`);
  const sections = [
    { id: "providers", heading: t("subprocessors.providers") },
    { id: "internal-ai", heading: t("subprocessors.internal") },
    { id: "changes", heading: t("subprocessors.history") },
    { id: "objections", heading: t("subprocessors.contact") },
    { id: "legal-related", heading: t("legal.privacy.links.title") },
  ];
  return <PublicDocumentShell eyebrow={`Union Ground · ${t("legal.publicInformation")}`} title={t("subprocessors.title")} intro={t("subprocessors.intro")}
    notice={<>{templateNotice} {t("subprocessors.date")}: <Day value={register.reviewed} lang={lang} />.</>} sections={sections}>
    <section id="providers"><h2>{t("subprocessors.providers")}</h2>
      <table className="legal-table" role="table">
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">{t("subprocessors.column.provider")}</th>
          <th scope="col" role="columnheader">{t("subprocessors.country")}</th>
          <th scope="col" role="columnheader">{t("subprocessors.scope")}</th>
        </tr></thead>
        <tbody role="rowgroup">{register.providers.map((provider) => {
          const country = t(`subprocessors.provider.${provider.id}.country`);
          const unconfirmed = withoutReviewNote(country) !== country;
          return <tr role="row" key={provider.id} id={`provider-${provider.id}`}>
            <th scope="row" role="rowheader" data-label={t("subprocessors.column.provider")}>
              <span className="legal-table__name">{provider.name}</span>
              {provider.starts ? <span className="legal-table__meta">{t("subprocessors.starts")}: <Day value={provider.starts} lang={lang} /></span> : null}
            </th>
            <td role="cell" data-label={t("subprocessors.country")}>
              {unconfirmed ? <span className="legal-status">{t("subprocessors.locationUnconfirmed")}</span> : null}
              <span className="legal-table__text">{withoutReviewNote(country)}</span>
              {provider.sources?.length
                ? <ul className="legal-table__sources" aria-label={t("subprocessors.column.sources")}>{provider.sources.map((source, index) => <li key={source.url}>
                    <a href={source.url}>{t(`subprocessors.provider.${provider.id}.source.${index}`)}</a>
                    <span className="legal-table__meta">{t("subprocessors.sourceRead")}: <Day value={source.read} lang={lang} /></span>
                  </li>)}</ul>
                : null}
            </td>
            <td role="cell" data-label={t("subprocessors.scope")}>{t(`subprocessors.provider.${provider.id}.scope`)}</td>
          </tr>;
        })}</tbody>
      </table>
      <h3 className="legal-subheading">{t("subprocessors.pendingHeading")}</h3>
      <p>{t("subprocessors.pending")}</p>
    </section>
    <section id="internal-ai"><h2>{t("subprocessors.internal")}</h2><p>{t("subprocessors.mesh")}</p></section>
    <section id="changes"><h2>{t("subprocessors.history")}</h2><p>{t("subprocessors.notice")}</p>
      <ol className="legal-history">{register.history.map((event, index) => ({ event, index })).reverse().map(({ event, index }) =>
        <li key={`${event.announced}-${index}`}>
          <Day className="legal-history__date" value={event.announced} lang={lang} />
          <div className="legal-history__change">
            <p><strong>{event.providers.map(providerName).join(", ")}</strong>{". "}{event.kind === "baseline" ? t("subprocessors.baseline")
              : event.kind === "amendment" ? amendedText(event.summary[lang] ?? event.summary.en)
                : <>{t("subprocessors.starts")}: <Day value={event.starts} lang={lang} />.</>}</p>
            {event.kind === "amendment" ? <details className="legal-earlier">
              <summary>{t("subprocessors.previousScope")}</summary>
              <p>{event.previous[lang]?.scope ?? event.previous.en.scope}</p>
            </details> : null}
          </div>
        </li>)}</ol>
    </section>
    <section id="objections"><h2>{t("subprocessors.contact")}</h2><p>{t("subprocessors.remedy")}</p><p>{t("subprocessors.refund")}</p>
      <PublicContactLine body="" contact={publicContact("owner")} />
    </section>
    {/* The register ends like every document page,
        with its related pages and then Back to top (the shell's). */}
    <DocumentRelatedPages links={RELATED} />
  </PublicDocumentShell>;
}
