import { useCallback, useId, useMemo, useRef, useState } from "react";
import { ArrivalCount, ChartArrival } from "../ChartArrival.jsx";
import { StateBlock } from "../Primitives.jsx";
import { Button } from "../Button.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { localeFor } from "../../lib/i18n.js";
import { staffDeskT } from "../../lib/i18n/staffDeskFigures.js";
import "./staffDeskFigures.css";
import SpokenMessage from "../SpokenMessage.jsx";

// The staff desks' figures, trends chart and table (the component kit's figures, trends and table,
// without its accent picker, its density switch or its blinking dot).
// Plain CSS and SVG, no new library. Numbers count once on
// arrival through ArrivalCount and the chart draws once through ChartArrival,
// neither under Reduce Motion. A value under the small-group floor arrives as
// null and is shown as "Hidden" with the reason, never as zero (2.11). When
// the figures cannot load, each tile says so and offers Try again.
//
// A figure: { key, label, value, previous, unit: "count" | "percent",
// goodWhen: "up" | "down" | undefined, history: [{ label, value }] }.
// `value`, `previous` and each history value are numbers, or null when the
// server did not show them. Each null carries why: `reason`, `previousReason`
// and each point's `reason` are "small_group" (under the floor: "Hidden") or
// "history_unavailable" (the records cannot prove that period: "History
// unavailable").

const SERIES = 6;
const DESK_FLOOR = 25;
export const DESK_UNITS = ["week", "month", "year"];
const UNAVAILABLE = "history_unavailable";

function words(lang) {
  return (key, vars) => staffDeskT(lang, `deskFigures.${key}`, vars);
}

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function formatValue(value, unit, lang) {
  const number = new Intl.NumberFormat(localeFor(lang), { maximumFractionDigits: 1 }).format(value);
  return unit === "percent" ? `${number}%` : number;
}

/** The change since the last period, as a kind the tile words and colours. */
export function figureChange(figure) {
  if (!isNumber(figure?.value)) return { kind: "hidden" };
  if (figure.previous === undefined) return { kind: "first" };
  if (!isNumber(figure.previous)) return { kind: figure.previousReason === UNAVAILABLE ? "previousUnavailable" : "previousHidden" };
  const change = Math.round((figure.value - figure.previous) * 10) / 10;
  if (change === 0) return { kind: "same", change: 0 };
  const kind = change > 0 ? "up" : "down";
  const tone = !figure.goodWhen ? "neutral" : figure.goodWhen === kind ? "good" : "bad";
  return { kind, change: Math.abs(change), tone };
}

function changeWords(figure, t, lang, period) {
  const result = figureChange(figure);
  if (result.kind === "first") return t("firstPeriod");
  if (result.kind === "previousHidden") return t("previousHidden");
  if (result.kind === "previousUnavailable") return t("previousUnavailable");
  if (result.kind === "same") return t("same", { period });
  const amount = figure.unit === "percent"
    ? (result.change === 1 ? t("onePoint") : t("points", { count: formatValue(result.change, "count", lang) }))
    : formatValue(result.change, "count", lang);
  return t(result.kind, { change: amount, period });
}

// A figure with `onSelect` is drawn as one button that opens and closes what
// `controls` names (the Coordinator desk's breakdown), expanded while `active`.
function Tile({ figure, labelId, className = "", children }) {
  if (typeof figure.onSelect !== "function") {
    return <article className={`ug-desk-tile ${className}`.trim()} aria-labelledby={labelId}>{children}</article>;
  }
  return <button type="button" className={`ug-desk-tile ug-desk-tile--select ${className}`.trim()} aria-expanded={Boolean(figure.active)}
    aria-controls={figure.controls} onClick={figure.onSelect}>{children}</button>;
}

function FigureTile({ figure, status, floor, period, onRetry, index }) {
  const { lang } = useLang();
  const t = words(lang);
  const labelId = useId();
  if (status === "loading") {
    // A selectable tile still opens its breakdown while its figure loads.
    return <Tile figure={figure} labelId={labelId}>
      <span className="ug-desk-tile__label" id={labelId}>{figure.label}</span>
      <span className="ug-desk-tile__note" role="status">{t("loading")}</span>
    </Tile>;
  }
  if (status === "error") {
    return <article className="ug-desk-tile ug-desk-tile--failed" aria-labelledby={labelId}>
      <p className="ug-desk-tile__label" id={labelId}>{figure.label}</p>
      <p className="ug-desk-tile__note" role="alert">{t("loadFailed")}</p>
      {onRetry ? <Button variant="secondary" size="small" className="ug-desk-tile__retry" onClick={onRetry}>{t("retry")}</Button> : null}
    </article>;
  }
  if (!isNumber(figure.value)) {
    const unavailable = figure.reason === UNAVAILABLE;
    return <Tile figure={figure} labelId={labelId}>
      <span className="ug-desk-tile__label" id={labelId}>{figure.label}</span>
      <strong className="ug-desk-tile__value ug-desk-tile__value--hidden">{t(unavailable ? "unavailable" : "hidden")}</strong>
      <span className="ug-desk-tile__note">{unavailable ? t("unavailableReason") : t("hiddenReason", { floor })}</span>
    </Tile>;
  }
  const change = figure.snapshot ? null : figureChange(figure);
  const arrow = change?.kind === "up" ? "▲" : change?.kind === "down" ? "▼" : null;
  return <Tile figure={figure} labelId={labelId}>
    <span className="ug-desk-tile__label" id={labelId}>{figure.label}</span>
    <strong className="ug-desk-tile__value"><ArrivalCount value={formatValue(figure.value, figure.unit, lang)} index={index} /></strong>
    {change && <span className={`ug-desk-tile__change ug-desk-tile__change--${change.tone ?? "neutral"}`}>
      {arrow ? <span aria-hidden="true">{arrow} </span> : null}{changeWords(figure, t, lang, period)}
    </span>}
  </Tile>;
}

/** A row of figure tiles: each a number, its label and its change since the last period in words and colour. */
export function FigureTiles({ figures = [], status = "ready", floor = DESK_FLOOR, period, onRetry, name = "desk-figures" }) {
  const { lang } = useLang();
  const t = words(lang);
  return <ChartArrival name={name} as="section" className="ug-desk-tiles" aria-label={t("region")}>
    {figures.map((figure, index) => <FigureTile key={figure.key} figure={figure} status={figure.status ?? status} floor={figure.floor ?? floor}
      period={period ?? t("lastPeriod")} onRetry={figure.snapshot ? figure.onRetry : onRetry} index={index} />)}
  </ChartArrival>;
}

/** A scale that ends on a round step with about 10% room above the largest value (2.11). */
export function niceMax(largest) {
  if (!isNumber(largest) || largest <= 0) return 1;
  const room = largest * 1.1;
  const magnitude = 10 ** Math.floor(Math.log10(room));
  // Steps whose half is round too, so the midline is a round number.
  for (const step of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (step * magnitude >= room) return step * magnitude;
  }
  return 10 * magnitude;
}

const WIDTH = 640;
const HEIGHT = 240;
const LABEL_GAP = 40;

// The chart's width in CSS pixels, so its user units are pixels and its words
// stay at their set size (no text under 11px, 2.4) at any width. A callback
// ref, so the plot is measured whenever it is drawn: after loading, after the
// table view, or after a retry, not only when the chart first mounts.
function useMeasuredWidth(fallback) {
  const observer = useRef(null);
  const [width, setWidth] = useState(fallback);
  const ref = useCallback((node) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    // clientWidth is the layout width, unchanged by a zoomed (large-text) frame.
    const measure = () => { const next = node.clientWidth; if (next > 0) setWidth(next); };
    measure();
    if (typeof ResizeObserver !== "function") return;
    observer.current = new ResizeObserver(measure);
    observer.current.observe(node);
  }, []);
  return [ref, width];
}
const PAD = { top: 12, right: 16, bottom: 28, left: 44 };

// One path per run of shown points: a hidden point breaks the line rather than
// drawing it to zero.
function linePaths(history, x, y) {
  const runs = [];
  let run = [];
  history.forEach((point, index) => {
    if (isNumber(point.value)) run.push(`${x(index)},${y(point.value)}`);
    else if (run.length) { runs.push(run); run = []; }
  });
  if (run.length) runs.push(run);
  return runs.map((points) => (points.length === 1 ? null : `M${points.join("L")}`)).filter(Boolean);
}

// A set of choices drawn as button system B (2.17): the chosen one is the
// green primary, the others the green-edged secondary, and aria-pressed says
// which is chosen.
function ChoiceGroup({ legend, choices, chosen, onChoose }) {
  return <fieldset className="ug-desk-trends__views">
    <legend className="ug-desk-trends__views-label">{legend}</legend>
    {choices.map(({ id, label }) => <Button key={id} variant={chosen === id ? "primary" : "secondary"} size="small" className="ug-desk-toggle" aria-pressed={chosen === id} onClick={() => onChoose(id)}>
      {label}
    </Button>)}
  </fieldset>;
}

/**
 * The trends chart: one line per figure in the six series colours (2.11),
 * with a table of the same values one tap away. `series` is the figures with
 * a `history` of the same periods. With `onUnitChange`, a Week / Month / Year
 * switch asks the desk for that
 * period.
 */
export function TrendsChart({ series = [], status = "ready", floor = DESK_FLOOR, zone, withheld = false, initialView = "chart", onRetry, name = "desk-trends", title, unit, onUnitChange }) {
  const { lang } = useLang();
  const t = words(lang);
  const [view, setView] = useState(initialView);
  const [measureRef, measured] = useMeasuredWidth(WIDTH);
  const shown = series.slice(0, SERIES);
  const periods = shown[0]?.history?.map((point) => point.label) ?? [];
  const values = shown.flatMap((line) => line.history.map((point) => point.value)).filter(isNumber);
  const missing = shown.flatMap((line) => line.history.filter((point) => !isNumber(point.value)));
  const anyHidden = missing.some((point) => point.reason !== UNAVAILABLE);
  const anyUnavailable = missing.some((point) => point.reason === UNAVAILABLE);
  const heading = title ?? t("trendsTitle");
  const unitSwitch = onUnitChange ? <ChoiceGroup legend={t("unitLabel")} chosen={unit ?? "month"} onChoose={onUnitChange}
    choices={DESK_UNITS.map((id) => ({ id, label: t(`unit_${id}`) }))} /> : null;
  const note = (text, role) => <section className="ug-desk-trends"><div className="ug-desk-trends__head"><h2 className="ug-desk-trends__title">{heading}</h2>{unitSwitch}</div><p className="ug-desk-trends__note" role={role}>{text}</p></section>;

  // The period switch stays put while the chosen period loads, so the control
  // just pressed never disappears from under the person.
  if (status === "loading") return unitSwitch ? note(t("chartLoading"), "status") : <p className="ug-desk-trends__note" role="status">{t("chartLoading")}</p>;
  if (status === "error") return <StateBlock kind="error" title={t("chartFailed")} actionLabel={onRetry ? t("retry") : undefined} onAction={onRetry} headingLevel={3} />;
  if (withheld) return note(t("chartWithheld", { floor }));
  // Periods whose every value is under the floor are hidden, not empty; ones
  // the records cannot prove say so.
  if (periods.length && !values.length && anyHidden) return note(t("chartAllHidden", { floor }));
  if (periods.length && !values.length && anyUnavailable) return note(t("chartAllUnavailable"));
  if (!periods.length || !values.length) return note(t("chartEmpty"));

  const top = niceMax(Math.max(...values));
  const width = Math.max(240, measured);
  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const x = (index) => PAD.left + (periods.length === 1 ? plotWidth / 2 : (plotWidth * index) / (periods.length - 1));
  const y = (value) => PAD.top + plotHeight - (plotHeight * value) / top;
  // Period labels thin out on a narrow chart so they never collide.
  const labelEvery = Math.max(1, Math.ceil((LABEL_GAP * periods.length) / plotWidth));
  const summary = t("chartSummary", { series: shown.map((line) => line.label).join(", "), count: periods.length, first: periods[0], last: periods.at(-1) });
  const format = (point, valueUnit) => (isNumber(point?.value) ? formatValue(point.value, valueUnit, lang)
    : t(point?.reason === UNAVAILABLE ? "unavailable" : "hidden"));

  return <section className="ug-desk-trends">
    <div className="ug-desk-trends__head">
      <h2 className="ug-desk-trends__title">{heading}</h2>
      {unitSwitch}
      <ChoiceGroup legend={t("view")} chosen={view} onChoose={setView}
        choices={[{ id: "chart", label: t("viewChart") }, { id: "table", label: t("viewTable") }]} />
    </div>
    {view === "chart" ? <ChartArrival name={name} as="figure" className="ug-desk-trends__figure">
      <div ref={measureRef} className="ug-desk-trends__plot">
      <svg className="ug-desk-trends__svg" width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={summary}>
        {[0, top / 2, top].map((tick) => <g key={tick}>
          <line className="ug-desk-trends__grid" x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} />
          <text className="ug-desk-trends__tick" x={PAD.left - 6} y={y(tick)} textAnchor="end" dominantBaseline="middle">{formatValue(tick, "count", lang)}</text>
        </g>)}
        {periods.map((label, index) => ((periods.length - 1 - index) % labelEvery === 0
          ? <text key={`${index}:${label}`} className="ug-desk-trends__tick" x={x(index)} y={HEIGHT - 8} textAnchor="middle">{label}</text>
          : null))}
        {shown.map((line, seriesIndex) => <g key={line.key} className={`ug-desk-trends__s${seriesIndex}`}>
          {linePaths(line.history, x, y).map((path) => <path key={path} className="ug-desk-trends__line arrive-line" d={path} />)}
          {line.history.map((point, index) => (isNumber(point.value)
            ? <circle key={`${index}:${point.label}`} className="ug-desk-trends__dot arrive-dot" cx={x(index)} cy={y(point.value)} r="3.5" />
            : null))}
        </g>)}
      </svg>
      </div>
      <figcaption className="ug-desk-trends__caption">
        <ul className="ug-desk-trends__legend">
          {shown.map((line, seriesIndex) => <li key={line.key}>
            <span className={`ug-desk-trends__swatch ug-desk-trends__s${seriesIndex}`} aria-hidden="true" />
            {line.label}: {format(line.history.at(-1), line.unit)}
          </li>)}
        </ul>
        {zone ? <span className="ug-desk-trends__note">{t("zone", { zone })}</span> : null}
      </figcaption>
    </ChartArrival> : <SortableTable caption={`${heading}${zone ? ` · ${t("zone", { zone })}` : ""}`}
      columns={trendTableColumns(shown, t)} rows={trendTableRows(shown, periods, t)} initialSort={{ key: "period", direction: "ascending" }} />}
    {anyHidden ? <p className="ug-desk-trends__note">{t("hiddenPoints", { floor })}</p> : null}
    {anyUnavailable ? <p className="ug-desk-trends__note">{t("unavailablePoints")}</p> : null}
  </section>;
}

// The trends card's table view is the sortable table: the live
// desks reach it from Chart / Table, so its periods and figures sort from the
// keyboard like the Kit's table. Periods sort in time order, not by name; a
// missing value says Hidden or History unavailable, as on the chart.
const seriesColumn = (line) => `series:${line.key}`;
function trendTableColumns(shown, t) {
  return [{ key: "period", label: t("period"), sortKey: "order", rowHeader: true },
    ...shown.map((line) => ({ key: seriesColumn(line), label: line.label, numeric: true, unit: line.unit }))];
}
function trendTableRows(shown, periods, t) {
  return periods.map((label, index) => {
    const row = { id: `${index}:${label}`, order: index, period: label, missing: {} };
    for (const line of shown) {
      const point = line.history[index];
      row[seriesColumn(line)] = isNumber(point?.value) ? point.value : null;
      row.missing[seriesColumn(line)] = t(point?.reason === UNAVAILABLE ? "unavailable" : "hidden");
    }
    return row;
  });
}

/** Rows sorted by one column; a hidden (null) value sorts last either way. */
export function sortRows(rows, key, direction = "ascending") {
  const sign = direction === "descending" ? -1 : 1;
  return [...rows].sort((left, right) => {
    const a = left[key];
    const b = right[key];
    const aHidden = a === null || a === undefined;
    const bHidden = b === null || b === undefined;
    if (aHidden || bHidden) return Number(aHidden) - Number(bHidden);
    if (typeof a === "number" && typeof b === "number") return (a - b) * sign;
    return String(a).localeCompare(String(b)) * sign;
  });
}

/**
 * A table sorted by any column: each header is a button (at least 48 px,
 * Enter or Space to sort) and the header carries aria-sort. A null cell
 * reads "Hidden", or the row's own `missing[key]` reason.
 * `columns`: [{ key, label, numeric, unit, sortKey, rowHeader }]; `sortKey`
 * sorts the column by another field of the row, and `rowHeader` makes its
 * cells the row headers.
 */
export function SortableTable({ caption, columns = [], rows = [], status = "ready", initialSort, onRetry }) {
  const { lang } = useLang();
  const t = words(lang);
  const [sort, setSort] = useState(initialSort ?? { key: columns[0]?.key, direction: "ascending" });
  const [announcement, setAnnouncement] = useState("");
  const sortField = columns.find((column) => column.key === sort.key)?.sortKey ?? sort.key;
  const sorted = useMemo(() => (sortField ? sortRows(rows, sortField, sort.direction) : rows), [rows, sortField, sort.direction]);

  if (status === "loading") return <p className="ug-desk-trends__note" role="status">{t("tableLoading")}</p>;
  if (status === "error") return <StateBlock kind="error" title={t("tableFailed")} actionLabel={onRetry ? t("retry") : undefined} onAction={onRetry} headingLevel={3} />;
  if (!rows.length) return <p className="ug-desk-trends__note">{t("tableEmpty")}</p>;

  const sortBy = (column) => {
    const direction = sort.key === column.key && sort.direction === "ascending" ? "descending" : "ascending";
    setSort({ key: column.key, direction });
    setAnnouncement(t("sortAnnounce", { column: column.label, direction: t(direction === "ascending" ? "sortedAscending" : "sortedDescending") }));
  };
  const cell = (row, column) => {
    const value = row[column.key];
    if (value === null || value === undefined) return column.numeric ? (row.missing?.[column.key] ?? t("hidden")) : "";
    return column.numeric ? formatValue(value, column.unit, lang) : value;
  };

  return <div className="ug-desk-table-wrap" tabIndex={0} role="group" aria-label={caption}>
    <table className="ug-desk-table">
      <caption className="ug-desk-table__caption">{caption}</caption>
      <thead><tr>{columns.map((column) => <th key={column.key} scope="col"
        aria-sort={sort.key === column.key ? sort.direction : "none"}
        className={`ug-desk-table__cell${column.numeric ? " ug-desk-table__cell--number" : ""}`}>
        <button type="button" className="ug-desk-sort" onClick={() => sortBy(column)} aria-label={t("sortBy", { column: column.label })}>
          {column.label}<span aria-hidden="true" className="ug-desk-sort__mark">{sort.key === column.key ? (sort.direction === "ascending" ? " ▲" : " ▼") : ""}</span>
        </button>
      </th>)}</tr></thead>
      <tbody>{sorted.map((row) => <tr key={row.id}>{columns.map((column) => {
        const Cell = column.rowHeader ? "th" : "td";
        return <Cell key={column.key} scope={column.rowHeader ? "row" : undefined}
          className={`ug-desk-table__cell${column.numeric ? " ug-desk-table__cell--number" : ""}`}>{cell(row, column)}</Cell>;
      })}</tr>)}</tbody>
    </table>
    <SpokenMessage className="visually-hidden">{announcement}</SpokenMessage>
  </div>;
}

/**
 * The desk's figures, their trends and a table, as one part (its Kit entry).
 * `unit` (week, month or year) names the period in every change line; with
 * `onUnitChange` the trends card offers the Week / Month / Year switch.
 */
export function StaffDeskFigures({ status = "ready", figures = [], tiles = figures, table, floor = DESK_FLOOR, zone, period, unit, onUnitChange, scope, withheld = false, initialView, onRetry, name = "staff-desk" }) {
  const { lang } = useLang();
  const t = words(lang);
  const since = period ?? (DESK_UNITS.includes(unit) ? t(`last_${unit}`) : undefined);
  return <div className="ug-desk-figures">
    <FigureTiles figures={tiles} status={status} floor={floor} period={since} onRetry={onRetry} name={`${name}-figures`} />
    {scope ? <p className="ug-desk-trends__note">{scope}</p> : null}
    <TrendsChart series={figures} status={status} floor={floor} zone={zone} withheld={withheld} initialView={initialView} onRetry={onRetry} name={`${name}-trends`} unit={unit} onUnitChange={onUnitChange} />
    {table ? <SortableTable {...table} status={status} onRetry={onRetry} /> : null}
  </div>;
}
