import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { SourceLine } from "../../components/SourceLine.jsx";
import {
  WHERE_TO_FILE_CATEGORIES,
  formatFilingPeriod,
  loadWhereToFileDirectory,
  recordsOf,
  courtActionProvenance,
  resolveRouteProvenance,
  whereToFileAgencies,
  whereToFileWords,
} from "./rightsLawLibrary.js";
import "./whereToFile.css";

// Rights → "Pay and proof" → "Where to file", behind features.rights.where_to_file
// (held with release_at = 'infinity' until owner release).
// Federal + all 50 states + DC government agencies plus each
// state bar's official lawyer referral service only; facts marked null / not
// verified stay null and display as "Check with the agency".

const FEDERAL_IDS = Object.freeze(["us-dol-whd", "nlrb", "osha", "eeoc", "ftc", "irs"]);

const COURT_KEYS = Object.freeze({
  "superior court": "whereToFile.courtSuperior",
  "state court": "whereToFile.courtState",
});

// Who the cited law leaves out, only for the rules this catalogue names.
const LEAVES_OUT = new Set(["public_employees", "public_beyond_minimum_wage", "public_and_small_employers", "written_contract", "direct_public_employees_pay_rules"]);

function displayProvenance(provenance) {
  if (!Array.isArray(provenance?.derived_from)) return provenance;
  return { ...provenance, derived_from: provenance.derived_from.filter((ref) => String(ref).startsWith("prov-")) };
}

function telNumber(value) {
  return String(value || "").split(/\s*(?:ext\.?|extension|x)\s*\d/i)[0].replace(/[^\d+]/g, "");
}

function Words({ text, language, file }) {
  const words = whereToFileWords(text, language, file);
  return <span lang={words.lang}>{words.text}</span>;
}

function agencyLinks(agency) {
  const contacts = Array.isArray(agency?.contact) ? agency.contact : [];
  const portal = contacts.find((c) => c.field === "filingPortal" && /^https?:\/\//.test(c.value))?.value || null;
  const website = contacts.find((c) => c.field === "url" && /^https?:\/\//.test(c.value))?.value || null;
  const phone = contacts.find((c) => c.field === "phone")?.value || null;
  return { website, portal: portal && portal !== website ? portal : null, phone };
}

function RouteCard({ category, stateName, route, agencyById, file, inputs, focused, lang, t }) {
  const isBar = category === "lawyer_referral";
  const barVerified = isBar && route?.verified === true;
  const primaryAgency = route?.agency_id ? agencyById.get(route.agency_id) : null;
  const federalAgency = route?.federal_agency_id ? agencyById.get(route.federal_agency_id) : null;
  const secondaryFederal = route?.secondary_federal_agency_id ? agencyById.get(route.secondary_federal_agency_id) : null;
  const provenance = resolveRouteProvenance(route, agencyById);
  const displayAgency = primaryAgency || federalAgency;
  const links = agencyLinks(displayAgency);
  const windowData = route?.filing_window;
  const windowVerified = windowData?.verified === true;
  const formattedPeriod = windowVerified ? formatFilingPeriod(windowData.period, lang) : null;
  const windowText = windowVerified && windowData.period_text !== formattedPeriod ? windowData.period_text : null;
  // A separate court route with its own period (Massachusetts public-employee
  // safety retaliation: two years under M.G.L. c.149 s.185), shown beside the
  // agency window rather than folded into it. A court
  // period is never the filing window of the agency on the card.
  const courtData = route?.court_action;
  // Shown only with a structured period and a court this catalogue names in
  // both languages, so no English fragment reaches a Spanish reader.
  const courtPeriod = courtData?.verified === true ? formatFilingPeriod(courtData.period, lang) : null;
  const courtKey = COURT_KEYS[courtData?.court];
  const courtName = courtKey ? t(courtKey) : null;
  const courtVerified = Boolean(courtPeriod && courtName);
  const courtSource = courtVerified ? courtActionProvenance(route, provenance, file) : null;
  const unreviewed = provenance?.review?.status === "unreviewed";
  const actionWebsite = isBar ? (barVerified ? route.url : null) : links.website;
  // The agency's own contact is one dialable number, as on the phones; a bar
  // route's text can hold two numbers or a menu option.
  const actionPhone = isBar ? (barVerified ? links.phone : null) : links.phone;

  return (
    <article
      className={`where-to-file__card${focused ? " where-to-file__card--focused" : ""}`}
      data-category={category}
    >
      <div className="where-to-file__card-head">
        <span className="where-to-file__category">{t(`whereToFile.category.${category}`)}</span>
        {unreviewed ? <span className="where-to-file__review-tag">{t("whereToFile.unreviewedNote")}</span> : null}
      </div>

      {isBar ? (
        <>
          <h4 className="where-to-file__agency" lang="en">{route.bar_name}</h4>
          <p className="where-to-file__scope">
            {t(route.has_statewide_lrs ? "whereToFile.statewideLrs" : "whereToFile.barDirectory")}
          </p>
          <p className="where-to-file__muted">{t("whereToFile.barOnlyNote")}</p>
          {!barVerified ? <p className="where-to-file__muted">{t("whereToFile.checkWithAgency")}</p> : null}
        </>
      ) : (
        <>
          {primaryAgency ? (
            <h4 className="where-to-file__agency" lang="en">
              {primaryAgency.name}{primaryAgency.abbreviation ? ` (${primaryAgency.abbreviation})` : ""}
            </h4>
          ) : (
            <>
              <p className="where-to-file__scope">{t("whereToFile.noStateAgency", { state: stateName })}</p>
              {federalAgency ? (
                <h4 className="where-to-file__agency" lang="en">
                  {federalAgency.name}{federalAgency.abbreviation ? ` (${federalAgency.abbreviation})` : ""}
                </h4>
              ) : null}
            </>
          )}

          {category === "safety" && route.scope === "federal_only" ? (
            <p className="where-to-file__scope">{t("whereToFile.federalOshaOnly", { state: stateName })}</p>
          ) : null}
          {category === "safety" && route.scope === "public_only" ? (
            <p className="where-to-file__scope">{t("whereToFile.publicOnlySafety")}</p>
          ) : null}
          {category === "discrimination" && route.scope === "public_only_state_plus_eeoc" ? (
            <p className="where-to-file__scope">{t("whereToFile.publicOnlyDiscrimination")}</p>
          ) : null}

          {LEAVES_OUT.has(route.coverage?.leaves_out) ? (
            <p className="where-to-file__scope">
              {t(`whereToFile.leavesOut.${route.coverage.leaves_out}`)}{" "}<span lang="en">({route.coverage.statute})</span>
            </p>
          ) : null}

          <dl className="where-to-file__details">
            <dt>{t("whereToFile.filingWindow")}</dt>
            <dd>
              {formattedPeriod || windowText ? (
                <>
                  {formattedPeriod ? <strong>{formattedPeriod}</strong> : null}
                  {windowText ? <>{formattedPeriod ? " — " : null}<Words text={windowText} language={lang} file={file} /></> : null}
                  {windowData.trigger ? <>{" "}(<Words text={windowData.trigger} language={lang} file={file} />)</> : null}
                </>
              ) : (
                <span>{t("whereToFile.checkWithAgency")}</span>
              )}
            </dd>
            {windowVerified && windowData?.statute ? (
              <>
                <dt>{t("whereToFile.law")}</dt>
                <dd><Words text={windowData.statute} language={lang} file={file} /></dd>
              </>
            ) : null}
            {courtVerified ? (
              <>
                <dt>{t("whereToFile.courtAction")}</dt>
                <dd>
                  <strong>{t("whereToFile.courtActionWindow", { period: courtPeriod, court: courtName })}</strong>
                  {courtData.trigger ? <>{" "}(<Words text={courtData.trigger} language={lang} file={file} />)</> : null}
                  {courtData.statute ? <>{" — "}<Words text={courtData.statute} language={lang} file={file} /></> : null}
                  {courtData.waives_other_remedies ? <span className="where-to-file__muted">{" "}{t("whereToFile.courtActionWaiver")}</span> : null}
                </dd>
              </>
            ) : route.lawsuit_own_deadline === true ? (
              <>
                <dt>{t("whereToFile.courtAction")}</dt>
                <dd>{t("whereToFile.lawsuitOwnDeadline")}</dd>
              </>
            ) : null}
            {(windowVerified || courtVerified) && route.how_to_file ? (
              <>
                <dt>{t("whereToFile.howToFile")}</dt>
                <dd><Words text={route.how_to_file} language={lang} file={file} /></dd>
              </>
            ) : null}
          </dl>

          {primaryAgency && federalAgency && federalAgency.id !== primaryAgency.id ? (
            <p className="where-to-file__federal-note">
              {t("whereToFile.alsoFederal", { agency: federalAgency.abbreviation || federalAgency.name })}
              {secondaryFederal ? ` · ${secondaryFederal.abbreviation || secondaryFederal.name}` : ""}
            </p>
          ) : null}
        </>
      )}

      <div className="where-to-file__actions">
        {actionWebsite ? (
          <a
            className="where-to-file__link"
            href={actionWebsite}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("whereToFile.openWebsite")}
          </a>
        ) : null}
        {!isBar && links.portal ? (
          <a className="where-to-file__link" href={links.portal} target="_blank" rel="noopener noreferrer">
            {t("whereToFile.fileOnline")}
          </a>
        ) : null}
        {actionPhone ? (
          <a className="where-to-file__link" href={`tel:${telNumber(actionPhone)}`}>
            {t("whereToFile.callPhone", { phone: actionPhone })}
          </a>
        ) : null}
      </div>

      {!isBar || barVerified ? (
        <SourceLine provenance={displayProvenance(provenance)} inputs={inputs} className="where-to-file__source" />
      ) : null}
      {courtSource ? (
        <SourceLine provenance={displayProvenance(courtSource)} inputs={inputs} className="where-to-file__source" />
      ) : null}
    </article>
  );
}

// Nothing in Union Ground records the state an organization or a member works
// in, so the directory asks, as on the phones: nobody reads a state's
// deadlines without having picked that state.
export function WhereToFileSection({
  focusCategory = null,
  onAskSteward = null,
  loadDirectory = loadWhereToFileDirectory,
}) {
  const { t, lang } = useLang();
  const selectId = useId();
  const headingId = useId();
  const [state, setState] = useState({ status: "loading", file: null });
  const [attempt, setAttempt] = useState(0);
  const [selectedCode, setSelectedCode] = useState("");
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    loadDirectory(lang).then(
      (file) => { if (live.current) setState({ status: "ready", file }); },
      () => { if (live.current) setState({ status: "failed", file: null }); },
    );
    return () => { live.current = false; };
  }, [loadDirectory, attempt, lang]);

  const retry = useCallback(() => {
    setState({ status: "loading", file: null });
    setAttempt((n) => n + 1);
  }, []);

  const routes = useMemo(() => state.file?.referral_routes ?? [], [state.file]);
  const agencyById = useMemo(
    () => new Map(whereToFileAgencies(state.file).map((agency) => [agency.id, agency])),
    [state.file],
  );
  const inputs = useMemo(() => recordsOf(state.file), [state.file]);
  const selectedRoute = useMemo(
    () => routes.find((row) => row.subdivision === selectedCode) || null,
    [routes, selectedCode],
  );
  const federalAgencies = useMemo(
    () => FEDERAL_IDS.map((id) => agencyById.get(id)).filter(Boolean),
    [agencyById],
  );
  const orderedCategories = useMemo(() => {
    if (!focusCategory || !WHERE_TO_FILE_CATEGORIES.includes(focusCategory)) return WHERE_TO_FILE_CATEGORIES;
    return [focusCategory, ...WHERE_TO_FILE_CATEGORIES.filter((cat) => cat !== focusCategory)];
  }, [focusCategory]);

  if (state.status === "loading") {
    return (
      <section className="where-to-file" id="pay-and-proof-where-to-file" tabIndex={-1} aria-busy="true">
        <p>{t("whereToFile.loading")}</p>
      </section>
    );
  }
  if (state.status === "failed") {
    return (
      <section className="where-to-file" id="pay-and-proof-where-to-file" tabIndex={-1}>
        <p role="alert">
          {t("whereToFile.loadFailed")}{" "}
          <button type="button" className="xus-btn" onClick={retry}>{t("whereToFile.retry")}</button>
        </p>
      </section>
    );
  }

  return (
    <section className="where-to-file" id="pay-and-proof-where-to-file" tabIndex={-1} aria-labelledby={headingId}>
      <header className="where-to-file__header">
        <p className="where-to-file__kicker">{t("whereToFile.sectionTitle")}</p>
        <h2 id={headingId}>{t("whereToFile.title")}</h2>
        <p className="where-to-file__subtitle">{t("whereToFile.subtitle")}</p>
      </header>

      <div className="where-to-file__disclaimer" role="note">
        <p>{t("whereToFile.disclaimer")}</p>
        <p>{t("whereToFile.publicWorkers")}</p>
        {onAskSteward ? (
          <button type="button" className="where-to-file__steward" onClick={onAskSteward}>
            {t("rightsLibrary.askSteward")}
          </button>
        ) : null}
      </div>

      <div className="where-to-file__picker">
        <label htmlFor={selectId}>{t("whereToFile.stateLabel")}</label>
        <select
          id={selectId}
          value={selectedCode}
          onChange={(event) => {
            setSelectedCode(event.target.value);
          }}
        >
          <option value="">{t("whereToFile.statePlaceholder")}</option>
          {routes.map((row) => (
            <option key={row.subdivision} value={row.subdivision}>
              {row.name} ({row.subdivision})
            </option>
          ))}
        </select>
        <p className="where-to-file__hint">
          {selectedRoute
            ? t("whereToFile.stateKnown", { state: selectedRoute.name })
            : t("whereToFile.statePrompt")}
        </p>
      </div>

      {selectedRoute ? (
        <div className="where-to-file__grid">
          {orderedCategories.map((category) => (
            <RouteCard
              key={category}
              category={category}
              stateName={selectedRoute.name}
              route={selectedRoute.routes[category]}
              agencyById={agencyById}
              file={state.file}
              inputs={inputs}
              focused={focusCategory === category}
              lang={lang}
              t={t}
            />
          ))}
        </div>
      ) : null}

      <div className="where-to-file__federal">
        <h3>{t("whereToFile.federalHeading")}</h3>
        <p className="where-to-file__muted">{t("whereToFile.federalIntro")}</p>
        <div className="where-to-file__federal-grid">
          {federalAgencies.map((agency) => {
            const links = agencyLinks(agency);
            return (
              <article className="where-to-file__card where-to-file__card--federal" key={agency.id}>
                <div className="where-to-file__card-head">
                  <span className="where-to-file__category">{t("whereToFile.federalAgency")}</span>
                  {agency.provenance?.review?.status === "unreviewed" ? (
                    <span className="where-to-file__review-tag">{t("whereToFile.unreviewedNote")}</span>
                  ) : null}
                </div>
                <h4 className="where-to-file__agency" lang="en">
                  {agency.name}{agency.abbreviation ? ` (${agency.abbreviation})` : ""}
                </h4>
                {agency.primary_statute ? (
                  <p className="where-to-file__muted"><Words text={agency.primary_statute} language={lang} file={state.file} /></p>
                ) : null}
                <div className="where-to-file__actions">
                  {links.website ? (
                    <a className="where-to-file__link" href={links.website} target="_blank" rel="noopener noreferrer">
                      {t("whereToFile.openWebsite")}
                    </a>
                  ) : null}
                  {links.portal ? (
                    <a className="where-to-file__link" href={links.portal} target="_blank" rel="noopener noreferrer">
                      {t("whereToFile.fileOnline")}
                    </a>
                  ) : null}
                  {links.phone ? (
                    <a className="where-to-file__link" href={`tel:${telNumber(links.phone)}`}>
                      {t("whereToFile.callPhone", { phone: links.phone })}
                    </a>
                  ) : null}
                </div>
                <SourceLine provenance={displayProvenance(agency.provenance)} inputs={inputs} className="where-to-file__source" />
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
