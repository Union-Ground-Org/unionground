// The Pareto chart's words for the website and the phone apps. The
// strings are declared once, in src/lib/i18n/paretoChart.js; this module only
// puts them in the shape the charts use and builds the one sentence under the
// chart.
import { paretoChartT } from "../../lib/i18n/paretoChart.js";

const USES = ["grievances", "intake", "survey"];

function language(lang) {
  return lang === "es" ? "es" : "en";
}

export function paretoCopy(lang, use) {
  const key = language(lang);
  const t = (name, vars) => paretoChartT(key, `paretoChart.${name}`, vars);
  const words = USES.includes(use) ? use : "grievances";
  return {
    kind: t("kind"),
    showTable: t("showTable"),
    showChart: t("showChart"),
    count: t("count"),
    share: t("share"),
    cumulative: t("cumulative"),
    soFar: (share) => t("soFar", { share }),
    scale: t("scale"),
    scaleShown: t("scaleShown"),
    // A real count never reads 0%.
    shareOf: (share) => (share === 0 ? t("underOne", { share: formatShare(1, key) }) : formatShare(share, key)),
    hidden: t("hidden"),
    hiddenReason: (floor) => t("hiddenReason", { floor }),
    allHidden: (floor) => t("allHidden", { floor }),
    withheld: (floor) => t("withheld", { floor }),
    empty: t("empty"),
    loading: t("loading"),
    error: t("error"),
    retry: t("retry"),
    categories: (count) => (count === 1 ? t("oneCategory") : t("categories", { count })),
    title: t(`${words}.title`),
    category: t(`${words}.category`),
    whole: t(`${words}.whole`),
    wholeShown: t(`${words}.wholeShown`),
  };
}

/** A whole percent in the reader's language ("85%", "85 %"). */
export function formatShare(share, lang) {
  return new Intl.NumberFormat(language(lang), { style: "percent", maximumFractionDigits: 0 }).format(share / 100);
}

// Spanish conjunction: "e" before the /i/ sound (i-, í-, hi-, hí-, NFC or NFD),
// except the rising diphthongs hia-/hiá-/hie-/hié- (e.g. "hiato", "hielo",
// "hierro", "hiático"). ICU's Intl.ListFormat("es") misses stressed Í/í and
// hí/Hí, so format Spanish lists directly to match
// apps/mobile/src/lib/paretoChartCopy.ts.
const SPANISH_E_BEFORE = /^(?:[ií]|h(?:í|i(?![aáeé])))/iu;

function formatSpanishConjunctionList(labels) {
  if (labels.length === 0) return "";
  if (labels.length === 1) return labels[0];
  const last = labels[labels.length - 1];
  const conjunction = SPANISH_E_BEFORE.test(last.trimStart().normalize("NFC")) ? " e " : " y ";
  if (labels.length === 2) return `${labels[0]}${conjunction}${last}`;
  return `${labels.slice(0, -1).join(", ")}${conjunction}${last}`;
}

/**
 * The one plain sentence under a Pareto chart: the few categories that make up
 * most of the total, as "Discipline, Pay and Scheduling make up 85% of
 * grievances." With hidden categories it is a share of what is shown.
 */
export function paretoSentence(pareto, { lang = "en", use = "grievances" } = {}) {
  if (!pareto?.leaders) return "";
  const copy = paretoCopy(lang, use);
  const key = language(lang);
  const names = key === "es"
    ? formatSpanishConjunctionList(pareto.leaders.labels)
    : new Intl.ListFormat(key, { style: "long", type: "conjunction" }).format(pareto.leaders.labels);
  return paretoChartT(key, pareto.leaders.count === 1 ? "paretoChart.leadOne" : "paretoChart.leadMany", {
    names,
    share: formatShare(pareto.leaders.share, lang),
    whole: pareto.hidden.length ? copy.wholeShown : copy.whole,
  });
}
