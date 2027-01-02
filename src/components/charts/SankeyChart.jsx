import { useId, useState } from "react";
import { ChartArrival, arriveAt } from "../ChartArrival.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { layoutSankey, sankeyRibbon } from "../../features/charts/sankey.js";
import { sankeyCopy, sankeySummary } from "../../features/charts/sankeyCopy.js";
import "./sankeyChart.css";

// The Sankey chart: flows from the groups on the
// left to the groups on the right, each as wide as its count, the groups on
// the left in the six series colours in order and their flows in the same
// colour, the names and numbers in ink. A flow under the small-group floor is
// listed under the chart as Hidden with its reason. It loads in its own chunk
// (SankeyCard.jsx) and arrives once, as every chart does (ChartArrival): the
// flows grow out from the left.

const WIDTH = 320;
const NODE = 8;
const SERIES = 6;

// `initialKind` is the chart type shown first, "table" or "sankey"; the person
// picks between them. The Sankey choice is offered only when the data runs
// from one group to another (sankeyFits).
export default function SankeyChart({ name, model, use = "caseStatus", title, headingLevel = 3, initialKind = "table" }) {
  const { lang } = useLang();
  const copy = sankeyCopy(lang, use);
  const heading = title || copy.title;
  const headingId = useId();
  const [kind, setKind] = useState(initialKind === "sankey" ? "sankey" : "table");
  const Heading = `h${Math.min(6, Math.max(2, headingLevel))}`;
  const links = model?.links ?? [];
  const hidden = model?.hidden ?? [];
  const number = new Intl.NumberFormat(lang === "es" ? "es" : "en");

  // Tooling ledger 1573: a chart that would let a small flow be worked out
  // from the totals beside it is not drawn.
  if (model?.withheld) {
    return (
      <section className="ug-sankey" aria-labelledby={headingId}>
        <Heading id={headingId} className="ug-sankey__title">{heading}</Heading>
        <p className="ug-sankey__note" role="status">{copy.withheld(model.floor)}</p>
      </section>
    );
  }

  if (!links.length && !hidden.length) {
    return (
      <section className="ug-sankey" aria-labelledby={headingId}>
        <Heading id={headingId} className="ug-sankey__title">{heading}</Heading>
        <p className="ug-sankey__note">{copy.empty}</p>
      </section>
    );
  }

  const most = Math.max(model.sources.length, model.targets.length, 1);
  const height = Math.max(140, most * 36);
  const layout = layoutSankey(model, { height, gap: 16 });
  const label = `${heading}. ${copy.kind}. ${sankeySummary(model, { lang, use })}`;
  const table = kind === "table" || !links.length;

  return (
    <section className="ug-sankey" aria-labelledby={headingId}>
      <div className="ug-sankey__head">
        <Heading id={headingId} className="ug-sankey__title">{heading}</Heading>
        {links.length > 0 && (
          <fieldset className="ug-sankey__kinds">
            <legend className="ug-sankey__kinds-label">{copy.chartType}</legend>
            {["table", "sankey"].map((option) => (
              <button key={option} type="button" className="ug-sankey__kind" aria-pressed={kind === option} onClick={() => setKind(option)}>
                {copy.kinds[option]}
              </button>
            ))}
          </fieldset>
        )}
      </div>
      {links.length === 0 ? <p className="ug-sankey__note">{copy.allHidden(model.floor)}</p>
        : table ? (
          // A long name widens the table past a narrow screen and the wrap
          // scrolls sideways, so the keyboard can reach and scroll it, as the
          // site's other wide tables do.
          <div className="ug-sankey__table-wrap" role="region" tabIndex={0} aria-label={`${heading}: ${copy.kinds.table}`}>
            <table className="ug-sankey__table">
              <caption className="ug-sankey__caption">{heading}</caption>
              <thead>
                <tr>
                  <th className="ug-sankey__cell" scope="col">{copy.from}</th>
                  <th className="ug-sankey__cell" scope="col">{copy.to}</th>
                  <th className="ug-sankey__cell" scope="col">{copy.count}</th>
                </tr>
              </thead>
              <tbody>
                {links.map((link) => (
                  <tr key={`${link.from}\u0000${link.to}`}>
                    <th className="ug-sankey__cell" scope="row">{link.from}</th>
                    <td className="ug-sankey__cell">{link.to}</td>
                    <td className="ug-sankey__cell">{number.format(link.value)}</td>
                  </tr>
                ))}
                {hidden.map((flow) => (
                  <tr key={`hidden\u0000${flow.from}\u0000${flow.to}`}>
                    <th className="ug-sankey__cell" scope="row">{flow.from}</th>
                    <td className="ug-sankey__cell">{flow.to}</td>
                    <td className="ug-sankey__cell">{copy.hiddenReason(model.floor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ChartArrival as="figure" name={name} className="ug-sankey__figure">
            <svg role="img" aria-label={label} viewBox={`0 0 ${WIDTH} ${height}`} className="ug-sankey__svg">
              {layout.links.map((link, index) => (
                <path key={`${link.from}\u0000${link.to}`} className={`arrive-x ug-sankey__flow ug-sankey__s${link.source % SERIES}`} style={arriveAt(index)}
                  d={sankeyRibbon(link, NODE, WIDTH - NODE)} />
              ))}
              {layout.sources.map((node, index) => (
                <rect key={`from-${node.label}`} className={`ug-sankey__node ug-sankey__s${index % SERIES}`} x="0" width={NODE} y={node.y0} height={Math.max(1, node.y1 - node.y0)} />
              ))}
              {layout.targets.map((node) => (
                <rect key={`to-${node.label}`} className="ug-sankey__node ug-sankey__node--to" x={WIDTH - NODE} width={NODE} y={node.y0} height={Math.max(1, node.y1 - node.y0)} />
              ))}
              {layout.sources.map((node) => (
                <text key={`from-label-${node.label}`} className="ug-sankey__label" x={NODE + 4} y={(node.y0 + node.y1) / 2} dominantBaseline="middle">
                  {node.label} {number.format(node.value)}
                </text>
              ))}
              {layout.targets.map((node) => (
                <text key={`to-label-${node.label}`} className="ug-sankey__label" x={WIDTH - NODE - 4} y={(node.y0 + node.y1) / 2} dominantBaseline="middle" textAnchor="end">
                  {node.label} {number.format(node.value)}
                </text>
              ))}
            </svg>
          </ChartArrival>
        )}
      {hidden.length > 0 && (!links.length || kind === "sankey") && (
        <ul className="ug-sankey__hidden">
          {hidden.map((flow) => (
            <li key={`${flow.from}\u0000${flow.to}`}>{copy.flow(flow.from, flow.to)}: {copy.hiddenReason(model.floor)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
