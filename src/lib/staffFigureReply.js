import { staffFiguresT } from "./i18n/compassStaffFigures.js";
import { staffDeskT } from "./i18n/staffDeskFigures.js";

const fields = new Set(["upheld", "settled", "denied", "withdrawn", "other", "openCases", "resolvedCases", "casesInArbitration", "recordedOutcomeTotal", "upheldPercentOfRecordedOutcomes", "upheldOrSettledPercentOfRecordedOutcomes", "resolvedShareOfAllCasesPercent", "members", "stewards", "activePeople", "lastDay", "last7Days", "last30Days", "stepCases", "medianDays", "articleCases", "healthScore", "engagementMean", "attendanceRatePercent", "proposals", "responsesOverdue", "responsesDueWithin7Days"]);
const categories = new Set(["union", "management", "joint", "draft", "proposed", "countered", "tentative", "accepted", "rejected", "withdrawn"]);
const families = new Set(["outcomes", "coordinator", "membership", "caseload", "health", "bargaining"]);
const qualifications = new Set([null, "period", "scope", "operation", "history", "question"]);
for (const field of ["requestedFigures", "stepDuration", "overdueDeadlines", "bargainingTables"]) fields.add(field);

function scopeLabel(cell, figureText) {
  if (!cell.scope) return "";
  if (cell.scopeKind === "stage") {
    const stage = cell.scope.match(/^(Step|Level|Stage) ([1-9])( appeal)?$/);
    if (stage) return figureText(`stage.${stage[1]}`, { number: stage[2] }) + (stage[3] ? ` ${figureText("stage.appeal")}` : "");
    return figureText(`stage.${cell.scope}`);
  }
  if (cell.field === "overdueDeadlines") return figureText(`deadline.${cell.scope}`);
  if (cell.field === "bargainingTables") return figureText(`workspace.${cell.scope}`);
  return cell.scope;
}

// Only the closed server selection is formatted here. No model prose,
// question/history number or inferred source/hold cause enters this function.
export function staffFigureReply(reply, lang = "en") {
  if (!reply || !Array.isArray(reply.groups) || !reply.groups.length) return null;
  if (reply.groups.some((group) => !Array.isArray(group.cells) || !group.cells.length || !qualifications.has(group.qualification)
      || group.cells.some((cell) => !fields.has(cell.field) || !families.has(cell.family) || !["released", "protected", "unavailable"].includes(cell.state)
        || cell.state === "released" && (typeof cell.value !== "number" || !Number.isFinite(cell.value) || cell.value < 0)
        || cell.state !== "released" && Object.hasOwn(cell, "value")
        || cell.scope != null && (typeof cell.scope !== "string" || cell.scope.length > 4000)
        || cell.scopeKind != null && !["stored", "stage"].includes(cell.scopeKind)
        || cell.sourceAvailable != null && typeof cell.sourceAvailable !== "boolean"
        || cell.category != null && (!Array.isArray(cell.category) || cell.category.length !== 2 || cell.category.some((category) => !categories.has(category)))
        || cell.period != null && (typeof cell.period !== "string" || !/^(?:\d{4}-\d{2}-\d{2}|90days|180days|lastDay|last7Days|last30Days|7days)$/.test(cell.period))))) throw new Error("Invalid staff figure reply");
  const figureText = (key, vars) => staffFiguresT(lang, key, vars);
  const all = reply.groups.flatMap((group) => group.cells);
  if (all.every((item) => item.field === "requestedFigures" && item.state === "unavailable")
      && reply.groups.every((group) => group.qualification === "operation")) return figureText("unsupported");
  const hidden = all.some((cell) => cell.state === "protected");
  const reasons = [...new Set(reply.groups.map((group) => group.qualification).filter(Boolean))].map((key) => figureText(key));
  const established = all.filter((cell) => cell.sourceAvailable !== false);
  const supported = established.filter((cell) => cell.state !== "unavailable");
  const source = established.length ? figureText("source", { families: [...new Set((supported.length ? supported : established).map((cell) => figureText(cell.family)))].join("; ") }) : null;
  const tail = [...(reasons.length ? [reasons.join("; ")] : []), ...(hidden ? [staffDeskT(lang, "deskFigures.hiddenReason").replace(/\.$/, "")] : []), ...(source ? [source] : [])];
  const reserve = `${tail.join(". ")}. ${figureText("more")}.`.length + 2;
  // Keep the data sentence short; the public 4,000-character limit is an
  // outer bound, not a target. Each requested part gets its own detail share.
  const groupBudget = Math.max(0, Math.floor(Math.min(600, 4000 - reserve) / reply.groups.length));
  let omitted = false;
  const shown = reply.groups.map((group) => {
    const parts = [];
    for (const cell of group.cells) {
      const unsupportedPeriod = group.qualification === "period" && cell.state === "unavailable";
      const labelField = unsupportedPeriod && ["lastDay", "last7Days", "last30Days"].includes(cell.field) ? "activePeople"
        : unsupportedPeriod && cell.field === "responsesDueWithin7Days" ? "responsesDue"
          : unsupportedPeriod && cell.field === "medianDays" ? "stepDuration" : cell.field;
      const label = `${figureText(labelField)}${cell.category ? ` (${cell.category.map((category) => figureText(`category.${category}`)).join(" / ")})` : ""}${cell.scope ? ` (${scopeLabel(cell, figureText)})` : ""}${!unsupportedPeriod && cell.period === "180days" ? ` (${figureText("period180days")})` : !unsupportedPeriod && /^\d{4}-/.test(cell.period ?? "") ? ` (${cell.period})` : ""}`;
      const value = cell.state === "released" ? `${cell.value}${/Percent/.test(cell.field) ? "%" : ""}` : cell.state === "protected" ? staffDeskT(lang, "deskFigures.hidden") : figureText("unavailable");
      const clause = `${label}: ${value}`;
      if ([...parts, clause].join("; ").length > groupBudget) { omitted = true; continue; }
      parts.push(clause);
    }
    return parts.join("; ");
  }).filter(Boolean);
  const sentences = [...(shown.length ? [shown.join("; ")] : []), ...tail, ...(omitted ? [figureText("more")] : [])];
  const answer = `${sentences.join(". ")}.`;
  if (answer.length > 4000 || sentences.length > 5) throw new Error("Staff figure reply exceeds existing limit");
  return answer;
}
