// The Sankey chart's words for the website and the phone apps. The
// strings are declared once, in src/lib/i18n/sankeyChart.js; this module only
// puts them in the shape the charts use and builds the spoken summary.
import { sankeyChartT } from "../../lib/i18n/sankeyChart.js";

const USES = ["caseStatus"];
const STATUSES = ["active", "resolved"];

function language(lang) {
  return lang === "es" ? "es" : "en";
}

export function sankeyCopy(lang, use = "caseStatus") {
  const key = language(lang);
  const t = (name, vars) => sankeyChartT(key, `sankeyChart.${name}`, vars);
  const words = USES.includes(use) ? use : "caseStatus";
  const plural = (count, one, many) => (count === 1 ? t(one) : t(many, { count }));
  return {
    kind: t("kind"),
    chartType: t("chartType"),
    kinds: { table: t("kindTable"), sankey: t("kindSankey") },
    count: t("count"),
    hidden: t("hidden"),
    hiddenReason: (floor) => t("hiddenReason", { floor }),
    allHidden: (floor) => t("allHidden", { floor }),
    withheld: (floor) => t("withheld", { floor }),
    empty: t("empty"),
    loading: t("loading"),
    error: t("error"),
    retry: t("retry"),
    summary: (flows, from, to) => t("summary", {
      flows: plural(flows, "oneFlow", "flows"),
      from: plural(from, "oneGroup", "groups"),
      to: plural(to, "oneGroup", "groups"),
    }),
    largest: (from, to, value) => t("largest", { from, to, value }),
    flow: (from, to) => t("flow", { from, to }),
    title: t(`${words}.title`),
    from: t(`${words}.from`),
    to: t(`${words}.to`),
  };
}

/** A case status token (member_cases allows these two) in the reader's language, or the token as stored. */
export function caseStatusWord(token, lang) {
  return STATUSES.includes(token) ? sankeyChartT(language(lang), `sankeyChart.status.${token}`) : token;
}

/** The chart's spoken summary: how many flows between how many groups, and the largest. */
export function sankeySummary(model, { lang = "en", use = "caseStatus" } = {}) {
  const copy = sankeyCopy(lang, use);
  const largest = [...model.links].sort((a, b) => b.value - a.value)[0];
  const format = new Intl.NumberFormat(language(lang));
  return [
    copy.summary(model.links.length, model.sources.length, model.targets.length),
    largest ? copy.largest(largest.from, largest.to, format.format(largest.value)) : "",
  ].filter(Boolean).join(" ");
}
