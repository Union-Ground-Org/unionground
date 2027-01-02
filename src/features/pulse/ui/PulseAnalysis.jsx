import { useEffect, useId, useState } from "react";
import { caseTypeLabel } from "../../../lib/caseRowLine.js";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../../lib/loadDeadline.js";
import { readResult } from "../../../lib/readResult.js";
import { pulseRowLabel, pulseRowsReleased, pulseSeries } from "../pulseCharts.js";
import { chartMonths, monthsCovered } from "../pulseMonths.js";
import { MonthsLeftOut, PulseChart, PulseFigureState } from "./PulseChart.jsx";

function ComparisonRows({ left, right, measure, other, copy, lang, series }) {
  const [chosen, setChosen] = useState(null);
  const index = chosen !== null && chosen < left.length ? chosen : left.length - 1;
  const firstMax = Math.max(1, ...left.map((row) => row.value));
  const secondMax = Math.max(1, ...right.map((row) => row.value));
  const sharedMax = Math.max(firstMax, secondMax);
  const month = (row) => pulseRowLabel(row.label, lang);
  function description(i) {
    const a = left[i];
    const b = right[i];
    return other ? `${month(a)} · ${copy.measures[measure]}: ${a.value} · ${copy.measures[other]}: ${b.value}`
      : copy.periodDifference(month(a), a.value, month(b), b.value);
  }
  function cell(row, metric, maximum) {
    return (
      <span className="pulse-compare__cell">
        <span>{month(row)}</span>
        <strong>{row.value}</strong>
        <span className="pulse-compare__bar" aria-hidden="true"
          style={{ width: `${100 * row.value / maximum}%`, backgroundColor: pulseSeries(metric, metric === measure ? series : null) }} />
      </span>
    );
  }
  return (
    <div className="pulse-compare__result">
      <p className="pulse-note">{other ? copy.separateScale : copy.sharedScale}</p>
      <div className="pulse-compare__pair">
        <strong>{copy.measures[measure]}</strong>
        <strong>{other ? copy.measures[other] : copy.previousPeriod}</strong>
      </div>
      {left.map((row, i) => (
        <button type="button" className="pulse-compare__pair" key={row.label}
          aria-label={description(i)} aria-pressed={index === i} onClick={() => setChosen(i)}>
          {cell(row, measure, other ? firstMax : sharedMax)}
          {cell(right[i], other || measure, other ? secondMax : sharedMax)}
        </button>
      ))}
      <p aria-live="polite" className="pulse-compare__summary">
        {description(index)}
      </p>
    </div>
  );
}

// A drill-down always gets a new server decision. Bind it to the source
// read as well as its filters, even when the chart title stays the same.
function RelatedFigures({ api, hat, spec, rows, copy, children }) {
  const [answer, setAnswer] = useState(null);
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify(spec);
  useEffect(() => {
    let current = true;
    readResult(() => withLoadDeadline(() => api.preview(hat, JSON.parse(key))))
      .then((result) => { if (current) setAnswer({ key, hat, api, rows, result }); });
    return () => { current = false; };
  }, [api, hat, key, rows, retry]);
  if (!answer || answer.key !== key || answer.hat !== hat || answer.api !== api || answer.rows !== rows) {
    return <PulseFigureState loading copy={copy} />;
  }
  const figures = answer.result.value;
  if (!figures || figures.unavailable) {
    return <div className="pulse-compare"><PulseFigureState copy={copy} /><button type="button" className="pulse-button" onClick={() => {
      setAnswer(null);
      setRetry((value) => value + 1);
    }}>{copy.retry}</button></div>;
  }
  if (figures.locked || figures.withheld || !figures.rows.length) return <PulseFigureState figures={figures} copy={copy} />;
  if (figures.person || !pulseRowsReleased(figures)) return <PulseFigureState copy={copy} />;
  return children(figures);
}

function BreakdownRows({ rows, caption, copy }) {
  const range = useId();
  const [start, setStart] = useState(0);
  const size = 8;
  const end = Math.min(start + size, rows.length);
  return (
    <div className="pulse-compare">
      <table className="pulse-table">
        <caption>{caption}</caption>
        <thead><tr><th scope="col">{copy.labelHeader}</th><th scope="col">{copy.valueHeader}</th></tr></thead>
        <tbody>{rows.slice(start, end).map((row, index) => (
          <tr key={start + index}><th scope="row">{row.label}</th><td>{row.value}</td></tr>
        ))}</tbody>
      </table>
      {rows.length > size && <div className="pulse-actions">
        <button type="button" className="pulse-button" aria-disabled={!start} aria-describedby={range}
          onClick={() => { if (start) setStart(start - size); }}>{copy.previousRows}</button>
        <span id={range} role="status" className="pulse-note">
          {!start ? copy.firstPage + " · " : end === rows.length ? copy.lastPage + " · " : ""}
          {copy.rowRange(start + 1, end, rows.length)}
        </span>
        <button type="button" className="pulse-button" aria-disabled={end === rows.length} aria-describedby={range}
          onClick={() => { if (end < rows.length) setStart(end); }}>{copy.nextRows}</button>
      </div>}
    </div>
  );
}

// A second measure beside the chosen months. A month the server leaves out for
// now is named with its day; any other difference means the chart is out of date.
function OtherMeasure({ figures, covered, chosen, spec, other, copy, lang, series }) {
  const months = chartMonths(spec, figures);
  if (!months?.certain || monthsCovered(figures.rows, months) !== covered) return <p role="status" className="pulse-note">{copy.rangeMismatch}</p>;
  const byMonth = new Map(figures.rows.map((row) => [row.label, row]));
  const left = chosen.filter((row) => byMonth.has(row.label));
  // A running month is never among the chosen, finished ones: its reason belongs to the whole measure.
  const later = months.missing.filter(({ label, running }) => running || chosen.some((row) => row.label === label));
  return <>
    <MonthsLeftOut months={{ certain: true, missing: later }} copy={copy} lang={lang} name={copy.measures[other]} />
    {left.length > 0 && <ComparisonRows left={left} right={left.map((row) => byMonth.get(row.label))}
      measure={spec.measure} other={other} copy={copy} lang={lang} series={series} />}
  </>;
}

// Only compare released months that have ended.
function Comparison({ api, hat, options, spec, rows, finished, covered, copy, lang, series }) {
  const months = rows.slice(0, finished);
  const [start, setStart] = useState(months.length - Math.min(3, Math.floor(months.length / 2)));
  const [end, setEnd] = useState(months.length - 1);
  const [other, setOther] = useState("");
  // Do not discard a case filter, apply a unit to personal data, or mix a
  // chapter series with a personal or whole-local series.
  const choices = spec.caseType || spec.measure === "my_actions" ? []
    : options.measures.filter((name) => name !== "my_actions" && name !== spec.measure);
  const earlier = start - (end - start + 1);
  const monthOptions = months.map((row, i) => <option key={row.label} value={i}>{pulseRowLabel(row.label, lang)}</option>);
  return (
    <div className="pulse-compare">
      <p className="pulse-note">{copy.rangeHint}</p>
      <div className="pulse-compare__fields">
        <label>{copy.rangeStart}
          <select value={start} onChange={(e) => {
            const next = Number(e.target.value);
            setStart(next);
            if (next > end) setEnd(next);
          }}>{monthOptions}</select>
        </label>
        <label>{copy.rangeEnd}
          <select value={end} onChange={(e) => setEnd(Number(e.target.value))}>{monthOptions.slice(start)}</select>
        </label>
        {choices.length > 0 && (
          <label>{copy.compareWith}
            <select value={other} onChange={(e) => setOther(e.target.value)}>
              <option value="">{copy.previousPeriod}</option>
              {choices.map((name) => <option key={name} value={name}>{copy.measures[name]}</option>)}
            </select>
          </label>
        )}
      </div>
      {other && choices.includes(other)
        ? <RelatedFigures key={other} api={api} hat={hat} rows={rows} copy={copy} spec={{ ...spec, measure: other, form: "bars" }}>
            {(right) => <OtherMeasure key={start + ":" + end} figures={right} covered={covered} chosen={months.slice(start, end + 1)}
              spec={spec} other={other} copy={copy} lang={lang} series={series} />}
          </RelatedFigures>
        : earlier < 0
          ? <p className="pulse-note" role="status">{copy.rangeShort}</p>
          : <ComparisonRows key={start + ":" + end} left={months.slice(start, end + 1)} right={months.slice(earlier, start)}
              measure={spec.measure} copy={copy} lang={lang} series={series} />}
    </div>
  );
}

function AnalysisTools({ api, hat, options, spec, figures, months, copy, lang, title, series }) {
  const { t } = useLang();
  const [open, setOpen] = useState(null);
  const { rows } = figures;
  const { finished, current, missing } = months;
  // Sign-ups count once their month has ended, in a list by unit too.
  const ended = missing.some(({ running }) => running);
  const comparable = finished >= 2;
  const unit = spec.unitID && options.units.find((item) => item.id === spec.unitID);
  const groups = [];
  if (!figures.person && spec.measure !== "my_actions" && options.measures.includes(spec.measure)
    && options.levels.includes(spec.level || "chapter")
    && (!spec.unitID || (hat === "admin" && unit))) {
    if (spec.measure === "meeting_turnout") groups.push("meeting");
    if (hat === "admin" && !spec.unitID && options.units.length) groups.push("unit");
  }
  const label = (id) => id === "compare" ? copy.compare : `${copy.breakdowns[id]} · ${copy.periods[spec.period]}`;
  return <>
    <div className="pulse-actions pulse-analysis-tools">
      {[...(comparable ? ["compare"] : []), ...groups].map((id) => (
        <button key={id} type="button" className="pulse-button" aria-expanded={open === id}
          aria-label={`${label(id)} · ${title}`} onClick={() => setOpen(open === id ? null : id)}>{label(id)}</button>
      ))}
    </div>
    {open === "compare" && comparable && <Comparison {...{ api, hat, options, spec, rows, finished, covered: monthsCovered(rows, months), copy, lang, series }} />}
    {groups.includes(open) && <RelatedFigures key={open} api={api} hat={hat} rows={rows} copy={copy}
      spec={{ ...spec, breakdown: open, form: "table" }}>
      {(items) => <BreakdownRows rows={items.rows} copy={copy} caption={[
        copy.fullBreakdown(copy.breakdowns[open], pulseRowLabel(rows[0].label, lang), pulseRowLabel(ended ? rows.at(-1).label : current, lang), ended),
        copy.levels[spec.level || "chapter"], unit?.name, spec.caseType && caseTypeLabel(spec.caseType, t),
      ].filter(Boolean).join(" · ")} />}
    </RelatedFigures>}
  </>;
}

export function PulseAnalysis({ api, hat, options, ...chart }) {
  const { figures, spec } = chart;
  const months = chartMonths(spec, figures);
  // A chart short only because a month is left out keeps its tools.
  if (!months?.certain || figures.rows.length + months.missing.length < 3) return <PulseChart {...chart} />;
  return (
    <div className="pulse-chart">
      <PulseChart {...chart} />
      <AnalysisTools key={JSON.stringify([hat, spec, figures.rows[0].label, figures.rows.length, months.finished])}
        api={api} hat={hat} options={options} {...chart} months={months} />
    </div>
  );
}
