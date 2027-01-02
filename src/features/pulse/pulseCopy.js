// Server explanations arrive in English; Spanish readers get the measure's
// own catalogue line. Match the stock chapter phrases from
// private.pulse_chart_values before applying the English vocabulary rules.
const HATS = ["member", "steward", "coordinator", "advisor", "vp", "president", "secretary", "admin", "treasurer"];
const MEASURES = ["my_actions", "published_actions", "meeting_turnout", "visible_cases"];
const STOCK_CHAPTER_EXPLANATIONS = new Map([
  ["published_actions", "Recorded sign-ups to published collective actions for this chapter. Private drafts, cancelled actions and product analytics are excluded."],
  ["meeting_turnout", "Recorded check-ins at non-cancelled chapter meetings that have started. RSVPs and unrecorded attendance are excluded."],
  ["visible_cases", "Recorded cases in this chapter that your current staff role may read. Restricted or hidden cases outside that scope are excluded. Counts describe filings, not outcomes."],
]);
const FINISHED_WEEKS = "in weeks that have ended";
const FINISHED_SENTENCE = `${FINISHED_WEEKS}. RSVPs and unrecorded attendance are excluded.`;
const FINISHED_MONTHS = " in months that have ended. ";
const SIGN_UPS_LEFT_OUT = "Private drafts, cancelled actions and product analytics are excluded.";
const UNIT_SCOPE_NOTE = " Units use current workplace details shared with administrators; private or unmatched details remain unassigned.";
const KEYS = [
  "signalRule", "signalHelp", "previousRows", "nextRows", "firstPage", "lastPage",
  "title", "sub", "preview", "filters", "period", "level", "unit", "allUnits", "categoriesLabel", "personNote", "latest",
  "loading", "cardLoading", "unavailable", "pageUnavailable", "retry", "locked", "empty", "open", "close", "detail",
  "tableView", "chartView", "download", "downloaded", "downloadError", "noDownload", "labelHeader", "valueHeader",
  "yourCharts", "yourChartsSub", "noCharts", "build", "edit", "remove", "undo", "undone", "undoError",
  "archivedCharts", "archiveLoadError", "archiveEmpty", "archiveNewer", "archiveOlder", "restore",
  "pinned", "chartUnavailable", "builder", "builderSub", "chartTitle", "measure", "breakdown", "caseType",
  "anyCaseType", "form", "scope", "pin", "save", "saving", "saved", "saveError", "titleRequired", "cancel",
  "livePreview", "studioLink", "studioLinkSub",
  "compare", "rangeHint", "rangeStart", "rangeEnd", "compareWith", "previousPeriod",
  "rangeShort", "rangeMismatch", "sharedScale", "separateScale", "selected", "unaffected", "monthMayBeMissing",
];
const GROUPS = {
  hats: HATS,
  periods: ["3m", "6m", "12m"],
  levels: ["chapter", "local", "region"],
  categories: ["all", "participation", "meetings", "casework"],
  measures: MEASURES,
  countedFrom: MEASURES,
  forms: ["bars", "line", "stack", "meter", "table"],
  breakdowns: ["month", "meeting", "unit"],
  scopes: ["personal", "chapter", "organization"],
};

// A Regional rep's figures are the region's, so its card is not the chapter's.
export function pulseCopy(t, hat = null) {
  const copy = Object.fromEntries(KEYS.map((key) => [key, t(`pulse.${key}`)]));
  for (const [group, ids] of Object.entries(GROUPS)) {
    copy[group] = Object.fromEntries(ids.map((id) => [id, t(`pulse.${group}.${id}`)]));
  }
  if (hat === "regional_rep") copy.measures.published_actions = t("pulse.measures.published_actions.region");
  copy.updated = (time) => t("pulse.updated", { time });
  copy.inspect = (title) => t("pulse.inspect", { title });
  copy.fullBreakdown = (group, first, last, ended) => t(ended ? "pulse.fullBreakdownEnded" : "pulse.fullBreakdown", { group, first, last });
  copy.rowRange = (first, last, total) => t("pulse.rowRange", { first, last, total });
  copy.periodDifference = (label, value, previous, before) => t("pulse.periodDifference", {
    label, value, previous, before, change: value > before ? `+${value - before}` : String(value - before),
  });
  copy.previousPoint = (title) => t("pulse.previousPoint", { title });
  copy.nextPoint = (title) => t("pulse.nextPoint", { title });
  copy.monthToDate = (label, value) => t("pulse.monthToDate", { label, value });
  copy.monthLeftOut = (month, running) => t(running ? "pulse.monthLeftOutRunning" : "pulse.monthLeftOut", { month });
  copy.monthChange = (label, value, previous, delta) => t(delta ? "pulse.monthChange" : "pulse.monthSame", {
    label, value, previous, change: delta > 0 ? `+${delta}` : String(delta),
  });
  copy.benchmark = (label, { median, percent, unusual, current }, lang) => t(unusual ? "pulse.unusual" : "pulse.benchmark", {
    label, value: current.value, median: median.toLocaleString(lang), percent: percent > 0 ? `+${percent}` : String(percent),
  });
  copy.floor = (floor) => t("pulse.floor", { floor });
  copy.goalLabel = (goal) => t("pulse.goalLabel", { goal });
  copy.priorMedian = (median, label, lang) => t("pulse.priorMedian", { label, median: median.toLocaleString(lang) });
  copy.goalGap = (gap) => gap === 0 ? t("pulse.goalMet") : t(gap > 0 ? "pulse.goalAbove" : "pulse.goalBelow", { count: Math.abs(gap) });
  copy.withheld = (floor) => t("pulse.withheld", { floor });
  copy.withheldMeetings = (floor) => t("pulse.withheldMeetings", { floor });
  copy.countedFromWeeks = t("pulse.countedFrom.meeting_turnout.weeks");
  copy.countedFromGroupMonths = t("pulse.countedFrom.my_actions.group");
  copy.countedFromMonths = t("pulse.countedFrom.published_actions.months");
  copy.removed = (title) => t("pulse.removed", { title });
  copy.chartLabel = (form, title, count, latest) => (latest
    ? t("pulse.chartLabelLatest", { form, title, count, latest })
    : t("pulse.chartLabel", { form, title, count }));
  return copy;
}

const GROUP_MONTHS = "calendar month on your group's clock";

// finishedMonths is the chart's own flag, never read from the text: a unit's name may hold the same words.
export function pulseCountedFrom(copy, lang, measure, serverText, vocabulary = [], finishedMonths = false) {
  const weeks = measure === "meeting_turnout" && Boolean(serverText?.includes(FINISHED_SENTENCE));
  // The server says whose months it counted once a group's figures leave New
  // York's clock; its sentence is English, so Spanish follows it here.
  const groupMonths = measure === "my_actions" && Boolean(serverText?.includes(GROUP_MONTHS));
  const months = measure === "published_actions" && finishedMonths === true;
  if (lang === "es") return (weeks && copy.countedFromWeeks) || (groupMonths && copy.countedFromGroupMonths) || (months && copy.countedFromMonths) || copy.countedFrom[measure] || serverText;
  if (!serverText) return copy.countedFrom[measure] || "";
  let stock = STOCK_CHAPTER_EXPLANATIONS.get(measure);
  if (weeks) stock = stock.replace("that have started", FINISHED_WEEKS);
  if (months) stock = stock.replace(`. ${SIGN_UPS_LEFT_OUT}`, `${FINISHED_MONTHS}${SIGN_UPS_LEFT_OUT}`);
  if (!stock || !vocabulary.length) return serverText;

  // Replace only the known sentence at the end of the server's explanation.
  // A unit filter can put an authored name before it and a scope note after it.
  const suffix = serverText.endsWith(UNIT_SCOPE_NOTE) ? UNIT_SCOPE_NOTE : "";
  const core = suffix ? serverText.slice(0, -suffix.length) : serverText;
  if (!core.endsWith(stock)) return serverText;
  const prefix = core.slice(0, -stock.length);
  if (prefix && !(prefix.startsWith("Unit: ") && prefix.endsWith(". "))) return serverText;
  const renamed = vocabulary.reduce((text, rule) => text.replace(rule.pattern, rule.replace), stock);
  return `${prefix}${renamed}${suffix}`;
}
