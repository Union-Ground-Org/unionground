import { DocumentRelatedPages } from "../components/DocumentRelatedPages.jsx";
import { PublicContactLine, PublicDocumentShell } from "../components/PublicDocumentShell.jsx";
import { publicContact } from "../lib/publicContact.js";
import { LegalParagraphs } from "../components/LegalParagraphs.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { telemetry, AI_DISCLOSURE_CLAIMS } from "../lib/telemetryDisclosure.js";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";
import "../lib/i18n/features/subprocessorsStrings.js";
import "../lib/i18n/features/telemetryStrings.js";
import "./legalTables.css";

function InventoryTable({ t, rows }) {
  return <table className="legal-table legal-table--inventory" role="table">
    <thead role="rowgroup"><tr role="row">
      <th scope="col" role="columnheader">{t("telemetry.purpose")}</th>
      <th scope="col" role="columnheader">{t("telemetry.column.kept")}</th>
      <th scope="col" role="columnheader">{t("telemetry.key")}</th>
    </tr></thead>
    <tbody role="rowgroup">{rows.map((row) => <tr role="row" key={row.id} id={row.id}>
      <td role="cell" data-label={t("telemetry.purpose")}>
        {row.title ? <span className="legal-table__name">{row.title}</span> : null}
        <span className="legal-table__text">{row.purpose}</span>
      </td>
      <td role="cell" data-label={t("telemetry.column.kept")}>{row.kept}</td>
      <td role="cell" data-label={t("telemetry.key")}>
        <ul className="legal-table__keys">{row.keys.map((key) => <li key={key}><code className="legal-table__key">{breakableKey(key)}</code></li>)}</ul>
      </td>
    </tr>)}</tbody>
  </table>;
}

// Cookies with no purpose of their own share the inventory's default purpose;
// they are one row with every key, in inventory order.
function cookieRows(t) {
  const rows = [];
  let shared = null;
  telemetry.cookies.forEach((row, index) => {
    if (row.purpose) rows.push({ id: `cookie-${row.key}`, purpose: t(`telemetry.cookie.${index}.purpose`), kept: t("telemetry.cookieKept"), keys: [row.key] });
    else if (shared) shared.keys.push(row.key);
    else rows.push(shared = { id: `cookie-${row.key}`, purpose: t("telemetry.cookiePurpose"), kept: t("telemetry.cookieKept"), keys: [row.key] });
  });
  return rows;
}

// A storage key may break only after.: / - or }, never inside a word.
function breakableKey(key) {
  return key.split(/(?<=[.:/}_-])/).flatMap((part, index) => (index ? [<wbr key={index} />, part] : [part]));
}

// Related pages, in the catalogue entries their siblings already publish.
const RELATED = [
  ["/privacy", "legal.deletionRequest.links.privacy"],
  ["/subprocessors", "subprocessors.title"],
  ["/ai-disclosure", "legal.aiDisclosure.title"],
];

export function TelemetryDisclosureView() {
  const { t, lang } = useLang();
  const optOut = t("telemetry.optout");
  const attribution = t("telemetry.attribution");
  const sections = [
    ...["vendors", "inventory", "cookies", "ai"].map((id) => ({ id, heading: t(`telemetry.${id}`) })),
    { id: "legal-related", heading: t("legal.privacy.links.title") },
    { id: "legal-contact", heading: t("legal.contact.title") },
  ];
  return <PublicDocumentShell eyebrow={`Union Ground · ${t("legal.publicInformation")}`} title={t("telemetry.title")} intro={t("telemetry.intro")}
    notice={<>{t("subprocessors.status")} {t("subprocessors.date")}: <time dateTime={telemetry.reviewed}>{formatCalendarDay(telemetry.reviewed, lang) || telemetry.reviewed}</time>.</>} sections={sections}>
    <section id="vendors"><h2>{t("telemetry.vendors")}</h2>
      {/* Long disclosures read as paragraphs, word for word (LegalParagraphs). */}
      <LegalParagraphs text={t("telemetry.analytics")} /><LegalParagraphs text={t("telemetry.diagnostics")} />
      <LegalParagraphs text={t("telemetry.relay")} /><LegalParagraphs text={optOut} />
      <a href="/subprocessors">{t("telemetry.register")}</a>
    </section>
    {/* The storage and cookie inventories are one table
        format, the same columns in every row, keys in the code face; cookies
        that share the default purpose are one row. Every word is the reviewed
        inventory's. */}
    <section id="inventory"><h2>{t("telemetry.inventory")}</h2><p>{t("telemetry.storageNote")}</p>
      <InventoryTable t={t} rows={telemetry.storage.map((row) => {
        const copy = `telemetry.storage.${row.id.replaceAll("-", "_")}`;
        return { id: `storage-${row.id}`, title: t(`${copy}.title`), purpose: t(`${copy}.purpose`), kept: row.storage, keys: row.keys };
      })} />
    </section>
    <section id="cookies"><h2>{t("telemetry.cookies")}</h2><p>{t("telemetry.cookieNote")}</p>
      <InventoryTable t={t} rows={cookieRows(t)} />
    </section>
    <section id="ai"><h2>{t("telemetry.ai")}</h2>
      {attribution.includes("\n") ? <LegalParagraphs text={attribution} /> : <p>{attribution}</p>}
      {AI_DISCLOSURE_CLAIMS.map((key) => <LegalParagraphs key={key} text={t(`legal.aiDisclosure.${key}.body`)} />)}
    </section>
    {/* The disclosure ends like every
        document page, with its related pages, the support contact in the
        terms' own sentence, and then Back to top (the shell's). */}
    <DocumentRelatedPages links={RELATED} />
    <section id="legal-contact" className="legal-page__contact" aria-labelledby="legal-contact-title">
      <h2 id="legal-contact-title">{t("legal.contact.title")}</h2>
      <PublicContactLine body={t("legal.contact.supportBody")} contact={publicContact("support")} />
    </section>
  </PublicDocumentShell>;
}
