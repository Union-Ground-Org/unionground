import { Suspense } from "react";
import { lazyView } from "../../lib/lazyView.js";
import { ChunkBoundary } from "../ChunkBoundary.jsx";
import { StateBlock } from "../Primitives.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { paretoCopy } from "../../features/charts/chartCopy.js";

// Where a screen puts a Pareto chart. The chart and its sheet load in
// their own chunk the first time one is shown. While the figures load the card
// says so; when they cannot load, or the chart's chunk cannot, it says so and
// offers Try again.
const ParetoChart = lazyView(() => import("./ParetoChart.jsx"));

// The chart's sheet is not loaded yet in these states, so they use the shared
// state block (styled with the shell) and plain text.
function CardState({ copy, failed, onRetry, headingLevel = 3 }) {
  if (!failed) return <p className="ug-pareto__note" role="status">{copy.loading}</p>;
  return <StateBlock kind="error" title={copy.error} actionLabel={onRetry ? copy.retry : undefined} onAction={onRetry} headingLevel={headingLevel} />;
}

/**
 * `status` is "loading", "error" or "ready"; `pareto` is buildPareto's result;
 * `name` names the chart for its one arrival; `use` picks its words
 * (grievances, intake or survey).
 */
export function ParetoCard({ status = "ready", pareto, name, use = "grievances", title, headingLevel, onRetry, className = "" }) {
  const { lang } = useLang();
  const copy = paretoCopy(lang, use);
  return (
    <div className={`ug-pareto-card ${className}`.trim()}>
      {status === "ready" ? (
        <ChunkBoundary fallback={(retry) => <CardState copy={copy} failed headingLevel={headingLevel} onRetry={() => { retry(); onRetry?.(); }} />}>
          <Suspense fallback={<CardState copy={copy} />}>
            <ParetoChart name={name} pareto={pareto} use={use} title={title} headingLevel={headingLevel} />
          </Suspense>
        </ChunkBoundary>
      ) : <CardState copy={copy} failed={status === "error"} headingLevel={headingLevel} onRetry={onRetry} />}
    </div>
  );
}
