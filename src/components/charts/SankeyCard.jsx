import { Suspense } from "react";
import { lazyView } from "../../lib/lazyView.js";
import { ChunkBoundary } from "../ChunkBoundary.jsx";
import { StateBlock } from "../Primitives.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { sankeyCopy } from "../../features/charts/sankeyCopy.js";

// Where a screen offers the Sankey chart. The chart and its sheet load
// in their own chunk the first time one is shown. While the figures load the
// card says so; when they cannot load, or the chart's chunk cannot, it says so
// and offers Try again. Mount it only where the data runs from one group to
// another (sankeyFits); elsewhere the Sankey choice is not offered.
const SankeyChart = lazyView(() => import("./SankeyChart.jsx"));

// The chart's sheet is not loaded yet in these states, so they use the shared
// state block (styled with the shell) and plain text.
// While only the chart's own chunk loads (a moment) the line is plain text, so
// the page's own status line stays the one status it announces; the figures'
// loading state is announced.
function CardState({ copy, failed, onRetry, headingLevel = 3, quiet = false }) {
  if (!failed) return <p role={quiet ? undefined : "status"}>{copy.loading}</p>;
  return <StateBlock kind="error" title={copy.error} actionLabel={onRetry ? copy.retry : undefined} onAction={onRetry} headingLevel={headingLevel} />;
}

/**
 * `status` is "loading", "error" or "ready"; `model` is buildSankey's result;
 * `name` names the chart for its one arrival; `use` picks its words.
 */
export function SankeyCard({ status = "ready", model, name, use = "caseStatus", title, headingLevel, initialKind, onRetry }) {
  const { lang } = useLang();
  const copy = sankeyCopy(lang, use);
  if (status !== "ready") return <CardState copy={copy} failed={status === "error"} headingLevel={headingLevel} onRetry={onRetry} />;
  return (
    <ChunkBoundary fallback={(retry) => <CardState copy={copy} failed headingLevel={headingLevel} onRetry={() => { retry(); onRetry?.(); }} />}>
      <Suspense fallback={<CardState copy={copy} quiet />}>
        <SankeyChart name={name} model={model} use={use} title={title} headingLevel={headingLevel} initialKind={initialKind} />
      </Suspense>
    </ChunkBoundary>
  );
}
