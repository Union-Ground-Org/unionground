import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { SourceLine } from "../../components/SourceLine.jsx";
import { sanitizePublicMarkdown } from "../../lib/sanitizePublicMarkdown.js";
import { demoteMailboxLinks, loadFederalLawIndex, loadRegulationsIndex, loadRightsLawAgencies, loadRightsLawDocuments, markdownBlocks, recordsOf, splitMarkdown, whereToFileWords } from "./rightsLawLibrary.js";
import "./rightsLawLibrary.css";

// The labor-rights reference
// library on the Rights page, behind features.rights.law_library.
// Everything shown comes from data/reference/labor-rights/ and renders its
// SourceLine; a row whose record is missing says so instead of passing as
// sourced. General information, not legal advice: every situation routes to
// the member's steward. The agency pages and guides (documents.json) load only
// when the member opens them, so the first paint fetches only the indexes.

// The site carries no "509" in its own copy, and the inputs the
// line lists include the source library's repository coordinates. The record
// keeps every input; the line lists the provenance records it can resolve.
function displayProvenance(provenance) {
  if (!Array.isArray(provenance?.derived_from)) return provenance;
  return { ...provenance, derived_from: provenance.derived_from.filter((reference) => String(reference).startsWith("prov-")) };
}

// `title` replaces the record's own when a card's title is shown in Spanish:
// the line repeats it.
function Sourced({ item, inputs, title = null }) {
  const provenance = displayProvenance(item.provenance);
  return <SourceLine provenance={title && provenance ? { ...provenance, source: { ...provenance.source, title } } : provenance} inputs={inputs} className="rights-library__source" />;
}

// Somebody at a federal agency or the Postal Service can open the state they
// work in and take its number for their own. This stands before the first
// state and is always open. The phones hold the same words.
function FilingFederalNotice({ t }) {
  const titleId = useId();
  return <aside className="rights-library__note" aria-labelledby={titleId}>
    <p><strong id={titleId}>{t("rightsLibrary.filingFederalTitle")}</strong> {t("rightsLibrary.filingFederalRule")}</p>
    <ul>
      {["filingFederalPostal", "filingFederalOther", "filingFederalLabor"].map((key) => <li key={key} dangerouslySetInnerHTML={{ __html: inlineMarkdown(t(`rightsLibrary.${key}`)) }} />)}
    </ul>
  </aside>;
}

// A place can have two safety rows with different steps (South Carolina: a
// lawsuit, and a complaint for private-sector workers). `remedy` tells them
// apart; a row without one is a plain complaint.
const filingRuleKey = ({ kind, remedy }) => remedy ? `${kind}_${remedy}` : kind;

function FilingJurisdictions({ jurisdictions, lang, t }) {
  // Show only human-reviewed rules in the live Rights & Law Library. Unreviewed
  // wage, retaliation and fair-employment windows stay behind the held
  // features.cases.wage_claim_deadlines switch on cases until reviewed/released.
  const reviewedJurisdictions = (jurisdictions ?? [])
    .map((place) => ({
      ...place,
      rules: (place.rules ?? []).filter((rule) => rule.provenance?.review?.status === "reviewed"),
    }))
    .filter((place) => place.rules.length > 0);
  if (!reviewedJurisdictions.length) return null;
  const countryNames = new Intl.DisplayNames(lang, { type: "region" });
  return <div>
    <h3>{t("rightsLibrary.filingJurisdictions")}</h3>
    <p>{t("rightsLibrary.filingJurisdictionsIntro")}</p>
    <FilingFederalNotice t={t} />
    <ul className="rights-library__concepts">
      {reviewedJurisdictions.map(({ country, subdivision, name, rules }) => <li key={`${country}-${subdivision ?? "federal"}`}>
        <details>
          <summary>{t("rightsLibrary.filingJurisdictionName", { name, country: countryNames.of(country) })}</summary>
          {rules.map((rule) => <div key={filingRuleKey(rule)}>
            <h4>{t(`rightsLibrary.filingRule.${filingRuleKey(rule)}`)}</h4>
            <p>
              <strong>{rule.period
                ? new Intl.NumberFormat(lang, {
                  style: "unit", unit: rule.period.unit, unitDisplay: "long",
                }).format(rule.period.value)
                : t("rightsLibrary.checkWithAgency")}</strong>
              {rule.agency ? <>{" · "}<span lang="en">{rule.agency}</span></> : null}
            </p>
            <p>{lang === "es" ? rule.es : rule.en}</p>
            <Sourced item={rule} />
            {rule.related_sources?.map((source) => <Sourced key={source.provenance.provenance_id} item={source} />)}
          </div>)}
        </details>
      </li>)}
    </ul>
  </div>;
}

function Deadline({ deadline, inputs, t, words }) {
  const period = words(deadline.period_text);
  const trigger = deadline.trigger && words(deadline.trigger);
  return (
    <li className="rights-library__deadline" id={`rights-deadline-${deadline.id}`}>
      <p className="rights-library__claim" lang="en">{deadline.claim}</p>
      <dl>
        <dt>{t("rightsLibrary.howLong")}</dt><dd lang={period.lang}>{period.text}</dd>
        {trigger ? <><dt>{t("rightsLibrary.trigger")}</dt><dd lang={trigger.lang}>{trigger.text}</dd></> : null}
        {deadline.extension ? <><dt>{t("rightsLibrary.extension")}</dt><dd lang="en">{deadline.extension}</dd></> : null}
        {deadline.statute ? <><dt>{t("rightsLibrary.law")}</dt><dd lang="en">{deadline.statute}</dd></> : null}
      </dl>
      {deadline.library_note ? <LibraryNote note={deadline.library_note} id={`deadline-${deadline.id}`} inputs={inputs} /> : null}
      <blockquote cite={deadline.evidence_url} aria-label={t("rightsLibrary.quote")} lang="en">{deadline.quote}</blockquote>
      <Sourced item={deadline} inputs={inputs} />
    </li>
  );
}

// One table cell through the public sanitizer, without its paragraph wrapper.
function inlineMarkdown(cell) {
  return sanitizePublicMarkdown(cell).replace(/^<p>([\s\S]*)<\/p>$/, "$1");
}

// A guide table. When it does not fit (large text on a phone) its box scrolls sideways; only then is the box a named stop
// for the keyboard, so nobody meets a stop that does nothing.
function GuideTable({ rows, title }) {
  const { t } = useLang();
  const box = useRef(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const node = box.current;
    const measure = () => setScrolls(node.scrollWidth > node.clientWidth + 1);
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className="rights-library__table" {...(scrolls ? { role: "region", tabIndex: 0, "aria-label": t("rightsLibrary.tableRegion", { title }) } : {})}>
      <table>
        <thead><tr>{rows[0].map((cell, column) => <th key={column} scope="col" dangerouslySetInnerHTML={{ __html: inlineMarkdown(cell) }} />)}</tr></thead>
        <tbody>{rows.slice(1).map((row, rowIndex) => (
          <tr key={rowIndex}>{row.map((cell, column) => <td key={column} dangerouslySetInnerHTML={{ __html: inlineMarkdown(cell) }} />)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// The heading a table stands under names it.
const headingAbove = (blocks, index, fallback) => blocks.slice(0, index).flatMap((block) => (block.kind === "markdown" ? block.text.match(/^#{1,6}\s+.+$/gm) ?? [] : [])).at(-1)?.replace(/^#+\s+/, "").replaceAll("*", "") ?? fallback;

function DocumentBody({ document }) {
  // The shared public sanitizer escapes everything and allows only headings,
  // lists, emphasis and https links; long pages are rendered in sections so
  // its length cap never cuts the text, and tables are built here, each cell
  // through the same sanitizer.
  const blocks = markdownBlocks(demoteMailboxLinks(document.body_md));
  return (
    <div className="rights-library__doc" lang="en">
      {blocks.flatMap((block, index) => (block.kind === "table" ? [
        <GuideTable key={`t${index}`} rows={block.rows} title={headingAbove(blocks, index, document.title)} />,
      ] : block.kind === "ordered" ? [
        <ol key={`o${index}`}>{block.items.map((item, itemIndex) => <li key={itemIndex} value={item.number} dangerouslySetInnerHTML={{ __html: inlineMarkdown(item.text) }} />)}</ol>,
      ] : splitMarkdown(block.text).map((part, partIndex) => (
        <div key={`m${index}-${partIndex}`} dangerouslySetInnerHTML={{ __html: sanitizePublicMarkdown(part) }} />
      ))))}
    </div>
  );
}

// Dial the base number; an extension ("ext. 1") stays in the visible text.
function telNumber(value) {
  return value.split(/\s*(?:ext\.?|extension|x)\s*\d/i)[0].replace(/[^\d+]/g, "");
}

// UX-UG-RIGHTS-LIBRARY-AGENCY-EXCERPT-DEADLINE-NOTE-20261022: an
// agency excerpt stays verbatim; where its deadline wording differs from the
// library's cards, the library's own note sits beside it, labelled as the
// library's, and links each card it restates. A deadline can carry one too. A note that has Spanish is shown in it to a Spanish reader.
function LibraryNote({ note, deadlines = [], id, inputs }) {
  const { lang } = useLang();
  const spanish = lang === "es" && note.text_es;
  const titleId = `rights-note-${id}`;
  return (
    <aside className="rights-library__note" aria-labelledby={titleId} lang={spanish ? "es" : "en"}>
      <p><strong id={titleId}>{spanish ? note.title_es : note.title}</strong></p>
      <p dangerouslySetInnerHTML={{ __html: inlineMarkdown(spanish || note.text) }} />
      {note.deadline_ids?.length ? (
        <ul lang="en">
          {note.deadline_ids.map((deadlineId) => (
            <li key={deadlineId}><a href={`#rights-deadline-${deadlineId}`}>{deadlines.find((deadline) => deadline.id === deadlineId)?.claim ?? deadlineId}</a></li>
          ))}
        </ul>
      ) : null}
      <Sourced item={note} inputs={inputs} />
    </aside>
  );
}

function DocumentItem({ document, deadlines = [], inputs, t }) {
  return (
    <details className="rights-library__page" id={`rights-doc-${document.id}`}>
      <summary lang="en">{document.title}</summary>
      <Sourced item={document} inputs={inputs} />
      {document.library_note ? <LibraryNote note={document.library_note} deadlines={deadlines} id={document.id} inputs={inputs} /> : null}
      <DocumentBody document={document} />
      {/* The authored guides live on this page; only agency pages link out. */}
      {document.agency_id ? <p><a href={document.url} target="_blank" rel="noopener noreferrer">{t("rightsLibrary.readPage")}</a></p> : null}
    </details>
  );
}

// Opening the disclosure is what asks for documents.json; until it arrives
// the panel says so, and a failed load says so too, with Try again (#9890).
function DocumentsPanel({ summary, documents, onOpen, t, children }) {
  return (
    <details className="rights-library__pages" onToggle={(event) => { if (event.currentTarget.open) onOpen(); }}>
      <summary>{summary}</summary>
      {documents.status === "ready" ? children(documents.file)
        : documents.status === "failed" ? <p role="alert">{t("rightsLibrary.loadFailed")} <button type="button" className="xus-btn" onClick={() => onOpen()}>{t("rightsLibrary.retry")}</button></p>
          : documents.status === "loading" ? <p aria-busy="true">{t("rightsLibrary.loading")}</p> : null}
    </details>
  );
}

// BUG-UG-RIGHTS-PAGE-RENDERS-WHOLE-LIBRARY-20261106: every agency
// and concept opened in full made the page about 14,600 px tall, so each card
// starts collapsed to its name; a situation's jump link opens the card it
// names.
function AgencyCard({ agency, documents, onOpenDocuments, inputs, documentInputs, t, words }) {
  const { lang } = useLang();
  const statute = words(agency.primary_statute);
  return (
    <details className="rights-library__agency" id={`rights-agency-${agency.id}`}>
      <summary><h4 lang="en">{agency.name}{agency.abbreviation ? ` (${agency.abbreviation})` : ""}</h4></summary>
      <div className="rights-library__agency-body">
        <p className="rights-library__statute" lang={statute.lang}>{statute.text}</p>
        <Sourced item={agency} inputs={inputs} />
        {agency.use_for?.length ? (
          <>
            <h5>{t("rightsLibrary.handles")}</h5>
            <ul className="rights-library__uses" lang="en">{agency.use_for.map((use) => <li key={use}>{use}</li>)}</ul>
          </>
        ) : null}
        <h5>{t("rightsLibrary.deadlines")}</h5>
        {agency.deadlines.length
          ? <ul className="rights-library__deadlines">{agency.deadlines.map((deadline) => <Deadline key={deadline.id} deadline={deadline} inputs={inputs} t={t} words={words} />)}</ul>
          : <p>{t("rightsLibrary.noDeadlines")}</p>}
        {agency.contact?.length ? (
          <>
            <h5>{t("rightsLibrary.contact")}</h5>
            <ul className="rights-library__contact">
              {agency.contact.map((row) => {
                // A label with Spanish says whom the contact is for. It is part of the link's name, after the
                // number or address, so a screen reader's list of links has it as well.
                const labelLang = row.label_es && (lang === "es" ? "es" : "en");
                const label = labelLang === "es" ? row.label_es : row.label;
                const named = labelLang ? { "aria-label": `${row.value}. ${label}`, lang: labelLang } : {};
                return (
                  <li key={`${row.field}:${row.value}`} lang="en">
                    {label ? <><span lang={labelLang}>{label}</span>{label.endsWith(".") ? " " : ": "}</> : null}
                    {row.field === "phone" ? <a href={`tel:${telNumber(row.value)}`} {...named}>{row.value}</a>
                      : row.field === "email" ? <a href={`mailto:${row.value}`}>{row.value}</a>
                        : /^https:\/\//.test(row.value) ? <a href={row.value} target="_blank" rel="noopener noreferrer" {...named}>{row.value}</a>
                          : row.value}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
        {agency.documents?.length ? (
          <DocumentsPanel summary={t("rightsLibrary.pagesCount", { count: agency.documents.length })} documents={documents} onOpen={onOpenDocuments} t={t}>
            {(file) => file.documents.filter((document) => document.agency_id === agency.id)
              .map((document) => <DocumentItem key={document.id} document={document} deadlines={agency.deadlines} inputs={documentInputs} t={t} />)}
          </DocumentsPanel>
        ) : null}
      </div>
    </details>
  );
}

// A closed card would leave the jump at a bare heading; open it first and let
// the browser follow the link.
function openAgency(id) {
  const card = globalThis.document?.getElementById(`rights-agency-${id}`);
  if (card) card.open = true;
}

// A small file that loads once, the first time its panel opens.
function useLazyFile(load) {
  const [file, setFile] = useState({ status: "idle", file: null });
  const requested = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const open = useCallback(() => {
    if (requested.current) return;
    requested.current = true;
    setFile({ status: "loading", file: null });
    load().then(
      (value) => { if (live.current) setFile({ status: "ready", file: value }); },
      () => {
        requested.current = false;
        if (live.current) setFile({ status: "failed", file: null });
      },
    );
  }, [load]);
  return [file, open];
}

// REQ-UG-RIGHTS-LIBRARY-FEDERAL-TEXT-TO-OFFICIAL-LINKS-20261110: one
// line per federal act and per regulation part, each linked to its official
// text. Opening the section loads the two small indexes.
function FederalAct({ act, parts, t }) {
  return (
    <li className="rights-library__federal-act" id={`rights-act-${act.id}`}>
      <span lang="en">{act.name}{act.abbreviation ? ` (${act.abbreviation})` : ""}, {act.citation}.</span>{" "}
      <a href={act.url} target="_blank" rel="noopener noreferrer">{t("rightsLibrary.readOfficial")}</a>
      {parts.length ? (
        <ul aria-label={t("rightsLibrary.regulations")}>
          {parts.map((part) => (
            <li key={part.id} id={`rights-cfr-${part.id}`}>
              <span lang="en">{part.citation}, {part.heading}.</span>{" "}
              <a href={part.url} target="_blank" rel="noopener noreferrer">{t("rightsLibrary.readEcfr")}</a>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function FederalLaw({ loadIndex, loadRegulations, t }) {
  const [index, openIndex] = useLazyFile(loadIndex);
  const [regulations, openRegulations] = useLazyFile(loadRegulations);
  const open = useCallback(() => { openIndex(); openRegulations(); }, [openIndex, openRegulations]);
  // The section shows once both indexes are in: an act is never listed with
  // an empty part list while the regulations are loading or after they failed.
  // Reopening the panel retries a failed load.
  const both = index.status === "failed" || regulations.status === "failed" ? { status: "failed", file: null }
    : index.status === "ready" && regulations.status === "ready" ? { status: "ready", file: { index: index.file, parts: regulations.file.parts } }
      : index.status === "idle" && regulations.status === "idle" ? { status: "idle", file: null } : { status: "loading", file: null };
  return (
    <>
      <h3>{t("rightsLibrary.federalLaw")}</h3>
      <p className="rights-library__statute">{t("rightsLibrary.federalLawIntro")}</p>
      <DocumentsPanel summary={t("rightsLibrary.openFederalLaw")} documents={both} onOpen={open} t={t}>
        {({ index: file, parts }) => (
          <>
            <p className="rights-library__statute" lang="en">{file.disclaimer}</p>
            <ul className="rights-library__federal">
              {file.acts.map((act) => <FederalAct key={act.id} act={act} parts={parts.filter((part) => part.act === act.id)} t={t} />)}
            </ul>
          </>
        )}
      </DocumentsPanel>
    </>
  );
}

export function RightsLawLibrary({ onAskSteward = null, loadAgencies = loadRightsLawAgencies, loadDocuments = loadRightsLawDocuments, loadFederalIndex = loadFederalLawIndex,
  loadRegulations = loadRegulationsIndex }) {
  const { t, lang } = useLang();
  const [state, setState] = useState({ status: "loading", agencies: null });
  const [documents, setDocuments] = useState({ status: "idle", file: null });
  const live = useRef(true);
  // #9890: Try again on a failed agencies read runs the same read again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    live.current = true;
    let current = true;
    loadAgencies(lang).then(
      (agencies) => { if (current) setState({ status: "ready", agencies }); },
      () => { if (current) setState({ status: "failed", agencies: null }); },
    );
    return () => { current = false; live.current = false; };
  }, [loadAgencies, attempt, lang]);
  const retryAgencies = useCallback(() => {
    setState({ status: "loading", agencies: null });
    setAttempt((value) => value + 1);
  }, []);

  // One request at a time; a failed load may be retried by opening again.
  const documentsRequested = useRef(false);
  const openDocuments = useCallback(() => {
    if (documentsRequested.current) return;
    documentsRequested.current = true;
    setDocuments({ status: "loading", file: null });
    loadDocuments().then(
      (file) => { if (live.current) setDocuments({ status: "ready", file }); },
      () => {
        documentsRequested.current = false;
        if (live.current) setDocuments({ status: "failed", file: null });
      },
    );
  }, [loadDocuments]);

  const agencies = state.agencies;
  const words = (text) => whereToFileWords(text, lang, agencies);
  const inputs = useMemo(() => recordsOf(agencies), [agencies]);
  const documentInputs = useMemo(() => recordsOf(agencies, documents.file), [agencies, documents.file]);
  const agencyName = useMemo(() => new Map((agencies?.agencies ?? []).map((agency) => [agency.id, agency.abbreviation || agency.name])), [agencies]);

  if (state.status === "loading") return <section className="rights-library" aria-busy="true"><p>{t("rightsLibrary.loading")}</p></section>;
  if (state.status === "failed") return <section className="rights-library"><p role="alert">{t("rightsLibrary.loadFailed")} <button type="button" className="xus-btn" onClick={retryAgencies}>{t("rightsLibrary.retry")}</button></p></section>;

  return (
    <section className="rights-library" aria-labelledby="rights-library-title">
      <header>
        <h2 id="rights-library-title">{t("rightsLibrary.title")}</h2>
        <p>{t("rightsLibrary.subtitle")}</p>
      </header>
      <div className="rights-library__disclaimer" role="note">
        <strong>{t("rightsLibrary.disclaimerTitle")}</strong>
        <p lang="en">{agencies.disclaimer}</p>
        {onAskSteward ? <button type="button" className="rights-library__steward" onClick={onAskSteward}>{t("rightsLibrary.askSteward")}</button> : null}
        {lang !== "en" ? <p lang={lang}>{t("rightsLibrary.englishOnly")}</p> : null}
      </div>
      <FilingJurisdictions jurisdictions={agencies.filingJurisdictions} lang={lang} t={t} />

      {/* The situation cards are written in English and Spanish. The rest of the
          content is English; the headings and labels around it follow the page
          language, so lang="en" sits on those content nodes only. A right to
          know whose summary says how long somebody has is in Spanish too. */}
      <div>
        <h3>{t("rightsLibrary.situations")}</h3>
        <ul className="rights-library__situations">
          {agencies.scenarios.map((scenario) => (
            <li key={scenario.id}>
              <details>
                <summary lang={lang === "es" ? "es" : "en"}>{lang === "es" ? scenario.title_es : scenario.title}</summary>
                <p lang={lang === "es" ? "es" : "en"}>{lang === "es" ? scenario.summary_es : scenario.summary}</p>
                <p className="rights-library__urgency" lang={lang === "es" ? "es" : "en"} dangerouslySetInnerHTML={{ __html: inlineMarkdown(lang === "es" ? scenario.urgency_text_es : scenario.urgency_text) }} />
                {[scenario.primary_agency, ...scenario.also_see].filter((id) => agencyName.has(id)).map((id) => (
                  <a key={id} className="rights-library__jump" href={`#rights-agency-${id}`} onClick={() => openAgency(id)}>{t("rightsLibrary.openAgency", { agency: agencyName.get(id) })}</a>
                ))}
                <Sourced item={scenario} inputs={inputs} title={lang === "es" ? scenario.title_es : null} />
              </details>
            </li>
          ))}
        </ul>

        <h3>{t("rightsLibrary.concepts")}</h3>
        <ul className="rights-library__concepts">
          {agencies.concepts.map((concept) => (
            <li key={concept.id}>
              <details>
                <summary lang="en">{concept.name}</summary>
                <p lang={lang === "es" && concept.summary_es ? "es" : "en"}>{(lang === "es" && concept.summary_es) || concept.summary}</p>
                <Sourced item={concept} inputs={inputs} />
              </details>
            </li>
          ))}
        </ul>

        <h3>{t("rightsLibrary.agencies")}</h3>
        {agencies.agencies.map((agency) => <AgencyCard key={agency.id} agency={agency} documents={documents} onOpenDocuments={openDocuments} inputs={inputs} documentInputs={documentInputs} t={t} words={words} />)}
        {agencies.excluded.length ? <p className="rights-library__excluded">{t("rightsLibrary.excluded", { names: agencies.excluded.map((row) => row.name).join(", ") })}</p> : null}

        <FederalLaw loadIndex={loadFederalIndex} loadRegulations={loadRegulations} t={t} />

        <h3>{t("rightsLibrary.guides")}</h3>
        <DocumentsPanel summary={t("rightsLibrary.openGuides")} documents={documents} onOpen={openDocuments} t={t}>
          {(file) => file.documents.filter((document) => !document.agency_id)
            .map((document) => <DocumentItem key={document.id} document={document} inputs={documentInputs} t={t} />)}
        </DocumentsPanel>

      </div>
    </section>
  );
}
