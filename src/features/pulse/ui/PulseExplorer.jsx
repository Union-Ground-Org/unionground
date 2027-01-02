import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  explorerSpec,
  latestRow,
  PULSE_CATEGORIES,
  PULSE_FLOOR,
  PULSE_MEASURE_CATEGORY,
  PULSE_PERIODS,
  pulseCsv,
  pulseCsvFilename,
  pulseRowLabel,
  pulseHatReadOnly,
} from "../pulseCharts.js";
import { formatGroupMoment } from "../../../lib/i18n/zonedDates.js";
import { useViewerTimeZone } from "../../../lib/groupTimeZones.js";
import { termRules, useLang } from "../../../lib/LanguageContext.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../../../lib/workspaceTheme.js";
import { pulseCopy, pulseCountedFrom } from "../pulseCopy.js";
import { MonthsLeftOut, PulseChart, PulseFigureState, PulseHero, PulseTable, pulseArrivalName } from "./PulseChart.jsx";
import { chartMonths } from "../pulseMonths.js";
import { PulseSavedCharts } from "./PulseSavedCharts.jsx";
import { boardLink } from "../pulseBoard.js";
import { BoardToolbar, PulseBoardGrid, useBoardLayout } from "./PulseBoardGrid.jsx";
import { PulseAnalysis } from "./PulseAnalysis.jsx";
import { PulseWeeklyHistory } from "./PulseWeeklyHistory.jsx";
import { PulseWeeklyCheckIn, PulseWeeklyCheckInWeeks, useWeeklyCheckIn } from "./PulseWeeklyCheckIn.jsx";
import "../../../views/fern-numbers-pulse.css";

const systemNow = () => new Date();

function downloadCsv(body, filename) {
  if (typeof document === "undefined" || typeof Blob === "undefined" || typeof globalThis.URL?.createObjectURL !== "function") return false;
  const href = globalThis.URL.createObjectURL(new Blob([body], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  globalThis.setTimeout(() => globalThis.URL.revokeObjectURL(href), 0);
  return true;
}

function PulseCardDetail({ card, copy, lang, now, onClose, api, hat, options, board }) {
  const { labelOverrides } = useLang();
  const [table, setTable] = useState(false);
  const [notice, setNotice] = useState("");
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, [card.measure]);
  const title = copy.measures[card.measure];
  const showTable = table && card.figures && !card.figures.unavailable && !card.figures.locked && !card.figures.withheld && card.figures.rows.length > 0;
  const csv = pulseCsv(card.figures, { labelHeader: copy.labelHeader, valueHeader: copy.valueHeader });
  function download() {
    const ok = csv !== null && downloadCsv(csv, pulseCsvFilename(title, now()));
    setNotice(ok ? copy.downloaded : copy.downloadError);
  }
  return (
    <section className="pulse-detail plane-card" aria-labelledby="pulse-detail-title">
      <div className="pulse-detail__head">
        <div>
          <p className="pulse-eyebrow">{copy.detail} · {copy.periods[card.spec.period]}</p>
          <h2 id="pulse-detail-title" ref={heading} tabIndex="-1" className="pulse-section__title">{title}</h2>
        </div>
        <button type="button" className="pulse-button" onClick={onClose}>{copy.close}</button>
      </div>
      <p className="pulse-note">{pulseCountedFrom(copy, lang, card.measure, card.figures?.countedFrom, termRules(lang, labelOverrides), card.figures?.finishedMonths)}</p>
      {card.figures?.person && <p className="pulse-note">{copy.personNote}</p>}
      {card.loading
        ? <PulseFigureState loading copy={copy} />
        : showTable
          ? <>
              <PulseTable figures={card.figures} copy={copy} lang={lang} caption={title} />
              <MonthsLeftOut months={chartMonths(card.spec, card.figures)} copy={copy} lang={lang} />
            </>
          : <PulseAnalysis api={api} hat={hat} options={options} figures={card.figures} spec={card.spec} title={title} copy={copy} lang={lang} link={boardLink(board, card)} large />}
      <div className="pulse-actions">
        <button type="button" className="pulse-button" aria-pressed={table} onClick={() => setTable((value) => !value)}>
          {table ? copy.chartView : copy.tableView}
        </button>
        {csv !== null
          ? <button type="button" className="pulse-button pulse-button--primary" onClick={download}>{copy.download}</button>
          : !card.loading && <p className="pulse-note">{copy.noDownload}</p>}
      </div>
      {notice && <p className="pulse-note" role="status">{notice}</p>}
    </section>
  );
}

function PulseCard({ card, index, copy, lang, expanded, onToggle, board, tools, placement }) {
  const title = copy.measures[card.measure];
  const link = boardLink(board, card);
  const selected = link?.index != null;
  const latest = selected ? card.figures.rows[link.index] : latestRow(card.figures);
  return (
    <li {...placement} className={card.loading ? "pulse-card plane-card pulse-card--loading" : "pulse-card plane-card"} data-category={PULSE_MEASURE_CATEGORY[card.measure]}>
      <div className="pulse-card__head">
        <p className="pulse-eyebrow">{index != null && `${String(index + 1).padStart(2, "0")} · `}{copy.categories[PULSE_MEASURE_CATEGORY[card.measure]]}</p>
        <h2 className="pulse-card__title">{title}</h2>
        {tools}
        <p className="pulse-note">{copy.periods[card.spec.period]}</p>
        {board.filter && !selected && <p className="pulse-note">{copy.unaffected}</p>}
      </div>
      {card.loading
        ? <PulseFigureState loading copy={copy} />
        : (
          <>
            {latest && card.spec.breakdown === "month" && (
              <PulseHero name={`${pulseArrivalName(card.spec, "card")}:latest`} value={latest.value}><span>{pulseRowLabel(latest.label, lang)} · {selected ? copy.selected : copy.latest}</span></PulseHero>
            )}
            <PulseChart figures={card.figures} spec={card.spec} title={title} copy={copy} lang={lang} link={link} />
          </>
        )}
      <button type="button" className="pulse-button" aria-expanded={expanded} aria-label={`${expanded ? copy.close : copy.open} · ${title}`} onClick={onToggle}>
        {expanded ? copy.close : copy.open}
      </button>
    </li>
  );
}

// REQ-UG-PULSE-WEB-EXPLORER-AND-STUDIO-20261031 (Mock E): the cards
// the app shows for the signed-in hat, filtered by period, level and unit,
// each with a table view and a CSV of exactly the rows the server cleared.
export function PulseExplorer({ api, hat = "member", organizationName = "", now = systemNow, historyScope = null, chapterId = null, onOpenVoice = null }) {
  const { lang, t } = useLang();
  const viewerZone = useViewerTimeZone();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const copy = pulseCopy(t, hat);
  const ids = useId();
  const [chartOptions, setOptions] = useState(null);
  const [failed, setFailed] = useState(false);
  const [filters, setFilters] = useState({ period: "12m", level: "chapter", unitID: "" });
  const [category, setCategory] = useState("all");
  const [cards, setCards] = useState([]);
  const [filter, setBoardFilter] = useState(null);
  const layout = useBoardLayout(api, hat, historyScope, chapterId, chartOptions?.measures);
  // Either server read can withdraw a measure. Drop it from every consumer
  // in this render, including details, comparisons and the saved chart editor.
  const boardKeys = layout?.options;
  const options = useMemo(() => {
    if (!chartOptions || !boardKeys) return chartOptions;
    const measures = chartOptions.measures.filter((name) => boardKeys.includes("measure:" + name));
    return measures.length === chartOptions.measures.length ? chartOptions : { ...chartOptions, measures };
  }, [chartOptions, boardKeys]);
  const weekly = useWeeklyCheckIn(api.weeklyCheckIn, hat, historyScope);
  const board = { filter, setFilter: setBoardFilter, layout };
  const [expanded, setExpanded] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);

  const requestId = useRef(0);
  const loadOptions = useCallback(async () => {
    const request = ++requestId.current;
    setFailed(false);
    setOptions(null);
    setCards([]);
    setExpanded(null);
    setUpdatedAt(null);
    setBoardFilter(null);
    try {
      const next = await api.options(hat);
      if (requestId.current !== request) return;
      // A Regional rep's only level is its region; start the filters there.
      setFilters((current) => (next.levels.includes(current.level) ? current : { ...current, level: next.levels[0] }));
      setOptions(next);
    } catch (error) {
      // A Regional rep with no region is told why, not shown a failed read.
      const cause = error?.cause;
      const noRegion = hat === "regional_rep" && cause?.code === "42501"
        && String(cause?.message || "").startsWith("Pulse for a Regional rep needs an assigned region");
      if (requestId.current === request) setFailed(noRegion ? "region" : true);
    }
  }, [api, hat]);

  useEffect(() => {
    void loadOptions();
    return () => { requestId.current += 1; };
  }, [loadOptions]);

  // A new role, chart read or filter asks for every card. Within that round a
  // withdrawn measure only takes its own card away, and one offered again is
  // read again; the other cards keep their figures and their open reads.
  const round = useMemo(() => ({ api, hat, chartOptions, filters, now }), [api, hat, chartOptions, filters, now]);
  const reads = useRef(/** @type {{round:object,asked:Map<string,any>,complete:boolean}|null} */ (null));
  const measures = options?.measures;
  useEffect(() => {
    if (!measures) {
      reads.current = null;
      return;
    }
    if (reads.current?.round !== round) reads.current = { round, asked: new Map(), complete: false };
    const current = reads.current;
    const { asked } = current;
    const gone = [...asked.keys()].filter((measure) => !measures.includes(measure));
    for (const measure of gone) asked.delete(measure);
    const pendingCards = measures.filter((measure) => !asked.has(measure)).map((measure) => ({
      measure,
      spec: explorerSpec(measure, round.filters),
      loading: true,
      figures: null,
    }));
    for (const card of pendingCards) asked.set(card.measure, card);
    const show = () => {
      setCards([...asked.values()]);
      if (current.complete || [...asked.values()].some((card) => card.loading)) return;
      current.complete = true;
      setUpdatedAt(round.now());
    };
    if (gone.length || pendingCards.length) setBoardFilter(null);
    show();
    // Each card can show its result while the other reads are still pending.
    for (const card of pendingCards) {
      void (async () => {
        let figures;
        try {
          figures = await round.api.preview(round.hat, card.spec);
        } catch {
          figures = null;
        }
        if (reads.current !== current || asked.get(card.measure) !== card) return;
        asked.set(card.measure, { ...card, loading: false, figures });
        show();
      })();
    }
  }, [round, measures]);
  useEffect(() => () => { reads.current = null; }, []);

  const setFilter = (name) => (event) => setFilters((current) => ({ ...current, [name]: event.target.value }));
  // The frame that draws the filters also draws the
  // cards waiting for their figures, instead of an empty grid that the saved
  // charts below then jump out of once the cards arrive.
  const listed = options?.measures.map((measure) => cards.find((card) => card.measure === measure)
    ?? { measure, spec: explorerSpec(measure, filters), loading: true, figures: null }) ?? [];
  const categories = ["all", ...PULSE_CATEGORIES.filter((id) => listed.some((card) => PULSE_MEASURE_CATEGORY[card.measure] === id))];
  const activeCategory = categories.includes(category) ? category : "all";
  const shown = listed.filter((card) => activeCategory === "all" || PULSE_MEASURE_CATEGORY[card.measure] === activeCategory);
  const open = listed.find((card) => card.measure === expanded) || null;
  const updated = formatGroupMoment(updatedAt, lang, viewerZone) || null;
  const hatLabel = copy.hats[hat] || hat;

  return (
    <div className="screen pulse" data-pulse-hat={hat}>
      <header className="phead">
        <div className="phead__copy">
          {/* #9981: the heading (and so the browser tab) is named as the rail
              names it; the organization is named in the line below it. */}
          <h1 className="phead__title">{copy.title}</h1>
          <p className="phead__sub">{copy.sub}</p>
          <p className="pulse-note">{[organizationName, hatLabel, updated ? copy.updated(updated) : ""].filter(Boolean).join(" · ")}</p>
        </div>
      </header>
      {api.isPreview && <p className="pulse-note">{copy.preview}</p>}
      <PulseWeeklyCheckIn check={weekly} onOpenVoice={onOpenVoice} />
      {failed === "region" && <p className="pulse-note" role="status">{t("pulse.regionNone")}</p>}
      {failed && failed !== "region" && (
        <div className="pulse-note pulse-note--alert" role="status">
          {copy.pageUnavailable} <button type="button" className="pulse-link" onClick={() => void loadOptions()}>{copy.retry}</button>
        </div>
      )}
      {!failed && !options && <p className="pulse-note" role="status">{copy.loading}</p>}
      {options && (
        <>
          <div className="pulse-filters" role="group" aria-label={copy.filters}>
            <label htmlFor={`${ids}-period`}>{copy.period}</label>
            <select id={`${ids}-period`} value={filters.period} onChange={setFilter("period")}>
              {PULSE_PERIODS.map((period) => <option key={period} value={period}>{copy.periods[period]}</option>)}
            </select>
            {options.levels.length > 1 && (
              <>
                <label htmlFor={`${ids}-level`}>{copy.level}</label>
                <select id={`${ids}-level`} value={filters.level} onChange={setFilter("level")}>
                  {options.levels.map((level) => <option key={level} value={level}>{copy.levels[level]}</option>)}
                </select>
              </>
            )}
            {options.units.length > 0 && (
              <>
                <label htmlFor={`${ids}-unit`}>{copy.unit}</label>
                <select id={`${ids}-unit`} value={filters.unitID} onChange={setFilter("unitID")}>
                  <option value="">{copy.allUnits}</option>
                  {options.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
                </select>
              </>
            )}
            <p className="pulse-floor">{copy.floor(PULSE_FLOOR)}</p>
          </div>
          <nav className="pulse-chips" aria-label={copy.categoriesLabel}>
            {categories.map((id) => (
              <button key={id} type="button" className="pulse-chip" aria-pressed={activeCategory === id} onClick={() => { setBoardFilter(null); setCategory(id); }}>
                {copy.categories[id]}
              </button>
            ))}
          </nav>
          {filter && <div className="pulse-actions pulse-linked">
            <span role="status">{t("pulse.linked", { label: filter.breakdown === "month" ? pulseRowLabel(filter.label, lang) : filter.label })}</span>
            <button className="pulse-button" type="button" onClick={() => setBoardFilter(null)}>{t("pulse.clearFilter")}</button>
          </div>}
          {open && <PulseCardDetail key={`${open.measure}-${open.spec.period}`} api={api} hat={hat} options={options} board={board}
            card={open} copy={copy} lang={lang} now={now} onClose={() => setExpanded(null)} />}
          <BoardToolbar layout={layout} />
          <PulseBoardGrid label={copy.title} items={listed} visible={shown} layout={layout} section="fixed"
            titleOf={(card) => copy.measures[card.measure]}>
            {(card, tools, placement, index) => (
              <PulseCard
                key={card.measure}
                tools={tools}
                placement={placement}
                board={board}
                card={card}
                index={fern ? null : index}
                copy={copy}
                lang={lang}
                expanded={expanded === card.measure}
                onToggle={() => setExpanded((current) => (current === card.measure ? null : card.measure))}
              />
            )}
          </PulseBoardGrid>
          {/* The weekly history is the reader's own chapter's, so a Regional rep has none. */}
          {historyScope !== null && api.history && hat !== "regional_rep" && (activeCategory === "all" || activeCategory === "meetings") && <>
            {filter && <p className="pulse-note">{t("pulse.historyUnaffected")}</p>}
            <PulseWeeklyHistory key={JSON.stringify([historyScope, hat])} read={api.history} hat={hat} />
          </>}
          {(activeCategory === "all" || activeCategory === "participation") && <PulseWeeklyCheckInWeeks check={weekly} />}
          {pulseHatReadOnly(hat)
            ? <p className="pulse-note">{t("pulse.regionReadOnly")}</p>
            : <PulseSavedCharts key={JSON.stringify(["saved-charts", historyScope, hat])} api={api} hat={hat} options={options} board={board} />}
        </>
      )}
    </div>
  );
}
