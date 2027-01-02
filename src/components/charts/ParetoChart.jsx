import { useId, useState } from "react";
import { ArrivalCount, ChartArrival, arriveAt } from "../ChartArrival.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatShare, paretoCopy, paretoSentence } from "../../features/charts/chartCopy.js";
import { paretoHeights } from "../../features/charts/pareto.js";
import "./paretoChart.css";
import SpokenMessage from "../SpokenMessage.jsx";

// The Pareto chart: bars sorted largest first in
// the first series colour and the running share as a line in the second, both
// in percent of the total against the one axis on the right, ink labels with the numbers, and one plain
// sentence under it naming the few categories that make up most of the total.
// A category under the small-group floor keeps its place as a dashed Hidden
// slot with its reason. It loads in its own chunk (ParetoCard.jsx) and arrives
// once, as every chart does (ChartArrival).

const HEIGHT = 60;
const AXIS = [100, 50, 0];

export default function ParetoChart({ name, pareto, use = "grievances", title, headingLevel = 3 }) {
  const { lang } = useLang();
  const copy = paretoCopy(lang, use);
  const heading = title || copy.title;
  const headingId = useId();
  const [table, setTable] = useState(false);
  const Heading = `h${Math.min(6, Math.max(2, headingLevel))}`;
  const bars = pareto?.bars ?? [];
  const hidden = pareto?.hidden ?? [];
  const floor = pareto?.floor;

  // A chart that would let a small group be worked out is not drawn.
  if (pareto?.withheld) {
    return (
      <section className="ug-pareto" aria-labelledby={headingId}>
        <Heading id={headingId} className="ug-pareto__title">{heading}</Heading>
        <p className="ug-pareto__note" role="status">{copy.withheld(floor)}</p>
      </section>
    );
  }

  if (!bars.length && !hidden.length) {
    return (
      <section className="ug-pareto" aria-labelledby={headingId}>
        <Heading id={headingId} className="ug-pareto__title">{heading}</Heading>
        <SpokenMessage className="ug-pareto__note">{copy.empty}</SpokenMessage>
      </section>
    );
  }

  const sentence = bars.length ? paretoSentence(pareto, { lang, use }) : copy.allHidden(floor);
  const slots = [...bars, ...hidden.map((row) => ({ ...row, hidden: true }))];
  const step = 100 / slots.length;
  const heights = paretoHeights({ total: pareto.total, bars });
  const y = (share) => HEIGHT - (share / 100) * (HEIGHT - 2);
  const points = heights.map(({ line }, index) => `${(index + 0.5) * step},${y(line)}`).join(" ");
  const label = `${heading}. ${copy.kind}, ${copy.categories(slots.length)}. ${sentence}`;

  return (
    <section className="ug-pareto" aria-labelledby={headingId}>
      <div className="ug-pareto__head">
        <Heading id={headingId} className="ug-pareto__title">{heading}</Heading>
        <button type="button" className="ug-pareto__toggle" aria-pressed={table} onClick={() => setTable((value) => !value)}>
          {table ? copy.showChart : copy.showTable}
        </button>
      </div>
      {table ? (
        <div className="ug-pareto__table-wrap">
          <table className="ug-pareto__table">
            <caption className="ug-pareto__caption">{heading}</caption>
            <thead>
              <tr>
                <th className="ug-pareto__cell" scope="col">{copy.category}</th>
                <th className="ug-pareto__cell" scope="col">{copy.count}</th>
                <th className="ug-pareto__cell" scope="col">{copy.share}</th>
                <th className="ug-pareto__cell" scope="col">{copy.cumulative}</th>
              </tr>
            </thead>
            <tbody>
              {slots.map((row) => (
                <tr key={row.key}>
                  <th className="ug-pareto__cell" scope="row">{row.label}</th>
                  {row.hidden
                    ? <td className="ug-pareto__cell" colSpan={3}>{copy.hiddenReason(floor)}</td>
                    : <><td className="ug-pareto__cell">{row.value.toLocaleString(lang)}</td><td className="ug-pareto__cell">{copy.shareOf(row.share)}</td><td className="ug-pareto__cell">{formatShare(row.cumulative, lang)}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ChartArrival as="figure" name={name} className="ug-pareto__figure">
          <div className="ug-pareto__plot">
            <svg role="img" aria-label={label} viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" className="ug-pareto__svg">
              {AXIS.map((share) => (
                <line key={share} x1="0" x2="100" y1={y(share)} y2={y(share)} className="ug-pareto__grid" vectorEffect="non-scaling-stroke" />
              ))}
              {slots.map((row, index) => (row.hidden
                ? <rect key={row.key} className="ug-pareto__hidden" x={index * step + step * 0.15} width={step * 0.7} y="1" height={HEIGHT - 1.5} vectorEffect="non-scaling-stroke" />
                : <rect key={row.key} className="arrive-y ug-pareto__bar" style={arriveAt(index)} x={index * step + step * 0.15} width={step * 0.7} y={y(heights[index].bar)} height={HEIGHT - y(heights[index].bar)} />))}
              {bars.length > 0 && (
                <polyline className="arrive-line ug-pareto__line" fill="none" points={bars.length === 1 ? `${step * 0.15},${y(100)} ${step * 0.85},${y(100)}` : points} vectorEffect="non-scaling-stroke" />
              )}
            </svg>
            <ul className="ug-pareto__axis" aria-hidden="true">
              {AXIS.map((share) => <li key={share} className="ug-pareto__axis-step">{formatShare(share, lang)}</li>)}
            </ul>
            <ol className="ug-pareto__ticks" aria-hidden="true" style={{ "--ug-pareto-slots": slots.length }}>
              {slots.map((row, index) => <li key={row.key}>{index + 1}</li>)}
            </ol>
          </div>
          <ol className="ug-pareto__labels">
            {slots.map((row, index) => (
              <li key={row.key} className={row.hidden ? "ug-pareto__label ug-pareto__label--hidden" : "ug-pareto__label"}>
                <span className="ug-pareto__name">{row.label}</span>
                {row.hidden
                  ? <span className="ug-pareto__figures">{copy.hiddenReason(floor)}</span>
                  : <span className="ug-pareto__figures"><strong><ArrivalCount value={row.value} index={index} /></strong> · {copy.shareOf(row.share)} · {copy.soFar(formatShare(row.cumulative, lang))}</span>}
              </li>
            ))}
          </ol>
          {bars.length > 0 && <p className="ug-pareto__note">{hidden.length ? copy.scaleShown : copy.scale}</p>}
        </ChartArrival>
      )}
      <p className="ug-pareto__sentence">{sentence}</p>
    </section>
  );
}
