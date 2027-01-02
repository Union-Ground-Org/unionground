import { caseTypeLabel } from "../../lib/caseRowLine.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { pulseRowLabel, pulseRowsReleased } from "./pulseCharts.js";
import { pulseCountedFrom } from "./pulseCopy.js";

export function canPresent(chart) {
  return Boolean(chart?.owned && chart.spec && ["chapter", "organization"].includes(chart.scope)
    && chart.spec.measure !== "my_actions" && chart.figures?.person === false
    && pulseRowsReleased(chart.figures) && chart.figures.rows.length);
}

// Temporary comparisons are not part of the authorized saved-chart read.
export function presentation(chart, { copy, lang, t, vocabulary, options, preview, now, timeZone }) {
  const { spec, figures } = chart;
  const unit = options.units.find(({ id }) => id === spec.unitID);
  if (spec.unitID && !unit) throw new Error("Unit unavailable.");
  const monthly = spec.breakdown === "month";
  const rows = figures.rows.map(({ label, value }) => ({
    label: monthly ? pulseRowLabel(label, lang) : label, value,
  }));
  const period = monthly ? rows[0].label + " – " + rows.at(-1).label : copy.periods[spec.period];
  const scope = [
    copy.levels[spec.level || "chapter"],
    unit && copy.unit + ": " + unit.name,
    spec.caseType && copy.caseType + ": " + caseTypeLabel(spec.caseType, t),
    copy.levels[spec.level || "chapter"] !== copy.scopes[chart.scope] && copy.scope + ": " + copy.scopes[chart.scope],
  ].filter(Boolean).join(" · ");
  const source = pulseCountedFrom(copy, lang, spec.measure, figures.countedFrom, vocabulary, figures.finishedMonths);
  return {
    lang, title: chart.title, measure: spec.measure, rows,
    ...(preview && chart.series ? { series: chart.series } : {}),
    heading: "Union Ground · " + copy.title + (preview ? " · " + copy.preview : ""),
    detail: [copy.measures[spec.measure], period, copy.updated(formatGroupMoment(now, lang, timeZone))].join(" · "),
    scope, source: t("pulse.exportSource") + ": " + source,
    labelHeader: copy.labelHeader, valueHeader: copy.valueHeader,
  };
}
