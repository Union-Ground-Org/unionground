import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ArrivalCount, ChartArrival, arriveAt } from "../../../components/ChartArrival.jsx";
import { latestRow, pulseRowLabel, pulseSeries } from "../pulseCharts.js";
import { monthNumber } from "../pulseInsights.js";
import { chartMonths, monthChange } from "../pulseMonths.js";
import { PulseNotes } from "./PulseNotes.jsx";
import "../pulse.css";

// One chart from server-cleared rows. The series hue is the measure's trio
// color; text never sits in a series color, so the page's text pairs keep
// their audited 4.5:1.
export function PulseFigureState({ figures, copy, loading = false }) {
  if (loading) return <p className="pulse-note" role="status">{copy.cardLoading}</p>;
  if (!figures || figures.unavailable) return <p className="pulse-note pulse-note--alert" role="status">{copy.unavailable}</p>;
  if (figures.locked) return <p className="pulse-note" role="status">{copy.locked}</p>;
  if (figures.withheld) return <p className="pulse-note" role="status">{(figures.finishedWeeks || figures.finishedMonths ? copy.withheldMeetings : copy.withheld)(figures.floor)}</p>;
  if (!figures.rows.length) return <p className="pulse-note" role="status">{copy.empty}</p>;
  return null;
}

export function PulseTable({ figures, copy, lang, caption, point }) {
  return (
    <table className="pulse-table">
      <caption>{caption}</caption>
      <thead>
        <tr><th scope="col">{copy.labelHeader}</th><th scope="col">{copy.valueHeader}</th></tr>
      </thead>
      <tbody>
        {figures.rows.map((row, index) => (
          <tr key={index}><th scope="row">{point ? <PointLabel point={point} index={index} /> : pulseRowLabel(row.label, lang)}</th><td>{row.value}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

// The name a chart arrives under (charts arrive once, theme decision 4): the
// same measure, period, breakdown and form is the same chart on this visit.
export function pulseArrivalName(spec, where) {
  return `pulse:${where}:${spec?.measure}:${spec?.period}:${spec?.breakdown}:${spec?.form}`;
}

export function PulseHero({ name, value, children }) {
  return (
    <ChartArrival as="p" name={name} className="pulse-card__hero">
      <strong><ArrivalCount value={value} /></strong> {children}
    </ChartArrival>
  );
}

function usePoint(rows, spec, title, copy, lang, link, months) {
  const [selection, setSelection] = useState(null);
  const monthly = spec?.breakdown === "month";
  const last = rows.length - 1;
  // Store a position, never another copy of a released figure. A fresh read
  // starts at the newest month or the first group, even for a shorter list.
  const index = link?.index ?? (selection?.rows === rows ? selection.index : monthly ? last : 0);
  const labelAt = (i) => monthly ? pulseRowLabel(rows[i].label, lang) : rows[i].label;
  const { value, label } = rows[index];
  let text = `${labelAt(index)}: ${value}`;
  if (monthly && Number.isFinite(monthNumber(label))) {
    // Do not compare a month in progress to a complete one, or bridge a gap in
    // the series. "So far" stands only when the month is certainly still open.
    if (index === last && months?.finished !== rows.length) {
      if (months?.certain !== false) text = copy.monthToDate(labelAt(index), value);
    }
    else if (index > 0 && monthNumber(label) === monthNumber(rows[index - 1].label) + 1) {
      text = copy.monthChange(labelAt(index), value, labelAt(index - 1), value - rows[index - 1].value);
    }
  }
  return {
    index, last, text, labelAt, title, copy, rows,
    select(next) {
      const at = Math.max(0, Math.min(next, last));
      if (link) link.select(rows[at].label);
      else setSelection({ rows, index: at });
    },
  };
}

function PointLabel({ point, index }) {
  return (
    <button type="button" className="pulse-chart__label" aria-pressed={point.index === index}
      aria-label={`${point.labelAt(index)}: ${point.rows[index].value}`} onClick={() => point.select(index)}>
      {point.labelAt(index)}
    </button>
  );
}

function PointSlider({ point, stacked = false }) {
  if (!point.last) return null;
  function pick(event) {
    const plot = event.currentTarget.parentElement;
    if (stacked) {
      // Use the painted segment bounds, not an equal-width bin or a
      // reconstructed total. Zeroes are still reachable via the value list.
      const hit = Array.from(plot.querySelectorAll("[data-point]")).find((node) => {
        const { left, right } = node.getBoundingClientRect();
        return event.clientX >= left && event.clientX < right;
      });
      if (hit) point.select(Number(hit.dataset.point));
    } else {
      const { left, width } = plot.getBoundingClientRect();
      if (width) point.select(Math.floor((event.clientX - left) * (point.last + 1) / width));
    }
  }
  function key(event) {
    const positions = { ArrowLeft: point.index - 1, ArrowDown: point.index - 1, ArrowRight: point.index + 1,
      ArrowUp: point.index + 1, Home: 0, End: point.last };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    point.select(positions[event.key]);
  }
  return (
    <div className="pulse-chart__slider" role="slider" tabIndex={0} aria-label={point.copy.inspect(point.title)}
      aria-valuemin={1} aria-valuemax={point.last + 1} aria-valuenow={point.index + 1} aria-valuetext={point.text}
      onClick={pick} onKeyDown={key} />
  );
}

function PointPanel({ point }) {
  const { index, last, select, text, copy, title } = point;
  return (
    <div className="pulse-chart__readout">
      {last > 0 && <button type="button" aria-label={copy.previousPoint(title)} onClick={() => select(index === 0 ? last : index - 1)}>
        <ChevronLeft aria-hidden="true" size={18} />
      </button>}
      <span aria-live="polite" aria-atomic="true">{text}</span>
      {last > 0 && <button type="button" aria-label={copy.nextPoint(title)} onClick={() => select(index === last ? 0 : index + 1)}>
        <ChevronRight aria-hidden="true" size={18} />
      </button>}
    </div>
  );
}

// Match the phone's saved charts: the stack partitions one bar, while each
// meter compares its own count with the largest visible count. The value list
// keeps small segments and zeroes readable without giving them invented width.
function HorizontalChart({ rows, stacked, color, label, name, max, point, insight }) {
  return (
    <ChartArrival as="figure" name={name} className="pulse-chart" aria-label={label}>
      {stacked && (
        <div className="pulse-chart__stack">
          {rows.map((row, index) => row.value > 0 && (
            <span key={index} aria-hidden="true" data-point={index} data-selected={point.index === index}
              className="arrive-x" style={arriveAt(index, { flexGrow: row.value, backgroundColor: color })} />
          ))}
          <PointSlider point={point} stacked />
        </div>
      )}
      <dl className="pulse-chart__values">
        {rows.map((row, index) => (
          <div key={index}>
            <dt><PointLabel point={point} index={index} /></dt>
            <dd>
              {row.value}
              {!stacked && (
                <span aria-hidden="true" className="arrive-meter"
                  style={arriveAt(index, { width: `${100 * row.value / max}%`, backgroundColor: color })} />
              )}
            </dd>
          </div>
        ))}
      </dl>
      <PointPanel point={point} />
      {insight}
    </ChartArrival>
  );
}

export function PulseChart({ figures, spec, title, copy, lang, link, goal, timeline, series, large = false, name = pulseArrivalName(spec, large ? "detail" : "card") }) {
  if (!figures || figures.unavailable || figures.locked || figures.withheld || !figures.rows.length) {
    return <PulseFigureState figures={figures} copy={copy} />;
  }
  return <InteractiveChart {...{ figures, spec, title, copy, lang, large, name, link, goal, timeline, series }} />;
}

// A month the chart leaves out for now. It never says when the month returns.
export function MonthsLeftOut({ months, copy, lang, name }) {
  if (!months || (months.certain && !months.missing.length)) return null;
  return (
    <p className="pulse-note">
      {name && <strong>{name}: </strong>}
      {months.certain ? months.missing.map(({ label, running }) => copy.monthLeftOut(pulseRowLabel(label, lang), running)).join(" ") : copy.monthMayBeMissing}
    </p>
  );
}

function ChartLine({ rows, monthlyCheckIns, step, y, color }) {
  // Keep the inspector's released-row positions. A skipped month breaks the
  // stroke, but never becomes a selectable point or a made-up value.
  const runs = [];
  rows.forEach((row, index) => {
    if (!index || (monthlyCheckIns && monthNumber(row.label) !== monthNumber(rows[index - 1].label) + 1)) {
      runs.push([]);
    }
    runs.at(-1).push({ x: (index + 0.5) * step, y: y(row.value) });
  });
  return runs.map((run, index) => {
    if (run.length === 1 && monthlyCheckIns) {
      // A round cap keeps an isolated point visible at any plot aspect ratio.
      const point = run[0];
      return <line key={index} className="arrive-line" stroke={color} strokeWidth="6" strokeLinecap="round"
        vectorEffect="non-scaling-stroke" x1={point.x} x2={point.x} y1={point.y} y2={point.y} />;
    }
    return <polyline key={index} className="arrive-line" fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke"
      points={run.map((point) => `${point.x},${point.y}`).join(" ")} />;
  });
}

function InteractiveChart({ figures, spec, title, copy, lang, large, name, link, goal, timeline, series }) {
  const months = chartMonths(spec, figures);
  const point = usePoint(figures.rows, spec, title, copy, lang, link, months);
  // The newest finished month: the last row, or the one before it.
  const newest = months ? months.finished - 1 : point.last - 1;
  const trend = months && monthChange(figures.rows, newest);
  const selected = figures.rows[point.index];
  // A selected earlier point must never use future months as its baseline.
  const anchor = Math.min(point.index, newest);
  const reference = (large || goal) && trend && (anchor === newest ? trend.median : monthChange(figures.rows, anchor)?.median);
  const plot = spec?.form === "line" || spec?.form === "bars";
  const insight = <>
    {goal && <p className="pulse-note" aria-live="polite">
      {!plot && <><strong>{copy.goalLabel(goal)}</strong> · </>}{copy.goalGap(selected.value - goal)}
    </p>}
    {trend?.median && (large || trend.unusual || (goal && !plot)) && point.index >= newest && (
      <div className="pulse-note pulse-insight">
        {copy.benchmark(pulseRowLabel(trend.current.label, lang), trend, lang)}
        {large && <details><summary>{copy.signalRule}</summary>{copy.signalHelp}</details>}
      </div>
    )}
    <MonthsLeftOut months={months} copy={copy} lang={lang} />
    {timeline && <PulseNotes key={timeline.identity} timeline={timeline} month={selected.label} />}
  </>;
  if (spec?.form === "table") return (
    <div className="pulse-chart">
      <PulseTable figures={figures} copy={copy} lang={lang} caption={title} point={point} />
      <PointPanel point={point} />
      {insight}
    </div>
  );
  const color = pulseSeries(spec?.measure, series);
  const rows = figures.rows;
  const max = Math.max(1, plot && goal ? goal : 0, ...rows.map((row) => row.value));
  const width = 100;
  const height = large ? 48 : 32;
  const step = width / rows.length;
  const latest = spec?.breakdown === "unit" ? null : latestRow(figures);
  const label = copy.chartLabel(copy.forms[spec?.form] || copy.forms.bars, title, rows.length, latest ? `${pulseRowLabel(latest.label, lang)} ${latest.value}` : "");
  if (spec?.form === "stack" || spec?.form === "meter") {
    return <HorizontalChart rows={rows} stacked={spec.form === "stack"} color={color} label={label} name={name} point={point} max={max} insight={insight} />;
  }
  const y = (value) => height - (value / max) * (height - 2);
  const monthlyCheckIns = spec?.form === "line" && spec.measure === "meeting_turnout" && spec.breakdown === "month";
  return (
    <ChartArrival as="figure" name={name} className={`pulse-chart${large ? " pulse-chart--large" : ""}`}>
      <div className="pulse-chart__target">
        <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="pulse-chart__plot"
          overflow={monthlyCheckIns ? "visible" : undefined}>
          <line x1="0" x2={width} y1={height - 0.25} y2={height - 0.25} className="pulse-chart__axis" />
          {spec?.form === "line"
            ? <ChartLine rows={rows} monthlyCheckIns={monthlyCheckIns} step={step} y={y} color={color} />
            : rows.map((row, index) => (
              <rect key={index} className="arrive-y" style={arriveAt(index)} x={index * step + step * 0.15} width={step * 0.7} y={y(row.value)} height={Math.max(0, height - y(row.value))} fill={color} />
            ))}
          {reference && <line className="pulse-reference" x1="0" x2={width} y1={y(reference)} y2={y(reference)}
            strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />}
          {goal && <line className="pulse-reference" x1="0" x2={width} y1={y(goal)} y2={y(goal)}
            strokeDasharray="9 6" vectorEffect="non-scaling-stroke" />}
        </svg>
        <span className="pulse-chart__marker" aria-hidden="true" style={{
          left: `${(point.index + 0.5) * step}%`,
          top: `${y(rows[point.index].value) * 100 / height}%`,
        }} />
        <PointSlider point={point} />
      </div>
      <figcaption className="pulse-chart__axis-labels" aria-hidden="true">
        <span>{pulseRowLabel(rows[0].label, lang)}</span>
        <span>{pulseRowLabel(rows[rows.length - 1].label, lang)}</span>
      </figcaption>
      {(goal || reference) && <div className="pulse-reference-key pulse-note">
        {goal && <span>{copy.goalLabel(goal)}</span>}
        {reference && <span className="pulse-reference-key__median">{copy.priorMedian(reference, point.labelAt(anchor), lang)}</span>}
      </div>}
      <PointPanel point={point} />
      {insight}
    </ChartArrival>
  );
}
