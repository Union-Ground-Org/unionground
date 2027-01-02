import { consecutiveMonths } from "./pulseInsights.js";
import { pulseRowsReleased } from "./pulseCharts.js";

// Linked selections only move the cursor in a currently released series.
// Never use the source card's count, infer a missing group or join a name
// across chapters. The read, saved spec and exported period stay intact.
export function boardGroup({ spec, figures, scope }) {
  if (!spec || !figures || !figures.rows.length || figures.person || scope === "personal"
    || spec.measure === "my_actions" || !pulseRowsReleased(figures)) return null;
  const { rows } = figures;
  if (rows.some((row) => row.hidden)) return null;
  if (spec.breakdown === "month") {
    if (!consecutiveMonths(rows)) return null;
  } else if (spec.breakdown !== "unit" || new Set(rows.map((row) => row.label)).size !== rows.length) {
    return null;
  }
  return JSON.stringify([spec.breakdown, spec.level || "chapter", spec.unitID || "", spec.caseType || "",
    spec.breakdown === "unit" ? spec.period : null]);
}

/** @returns {{ index: number | null, select: (label: string) => void } | null} */
export function boardLink(board, card) {
  if (!board) return null;
  const group = boardGroup(card);
  if (!group) return null;
  const { spec, figures: { rows }, id } = card;
  const index = board.filter?.group === group ? rows.findIndex(({ label }) => label === board.filter.label) : -1;
  return {
    index: index < 0 ? null : index,
    select: (label) => board.setFilter({ group, label, breakdown: spec.breakdown, savedId: id }),
  };
}
