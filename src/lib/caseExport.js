import "./i18n/features/csvExportsStrings.js";
import { caseDeadlineUnread, caseStepDatesUnread, isActiveCase } from "./caseBoard.js";
import { caseTypeLabel } from "./caseTypes.js";
import { csvEscape } from "./csvEscape.js";
import { formatCalendarDay } from "./i18n/zonedDates.js";

// Client-side CSV export for the casework lists (lane 5.6). The rows are
// already in the browser — the export is the visible/filtered slice exactly as
// rendered, so no new server read and no new authorization surface is created.

// csvEscape lives in its own import-free module, so a view that only writes CSV cells does not load this file's
// strings and case-step helpers. Re-exported here for existing callers.
export { csvEscape };

// SEC-UG-CASE-CSV-EXPORT-UNAUDITED-UNBOUNDED-20260917. The desk cap, shared
// with public.casework_record_case_export, which refuses the same numbers. A
// visible-slice export is bounded here because the desk loader's window is not:
// 500 rows is several screens of caseload and far more than any single review a
// coordinator performs by hand, so an ordinary export is untouched while "take
// the whole caseload" becomes a refusal that has to be repeated deliberately
// and is audited each time. A selection export keeps the smaller
// caseSelection.js SELECTION_LIMIT, which is also the only scope whose case ids
// are written into the audit row.
export const CASE_EXPORT_LIMIT = 500;

// The columns the coordinator queue and the steward caseload actually render:
// reference and title in the row body, the case type under the title, member,
// step, due and status in the row's meta strip. Deadlines export as the stored
// ISO date, not the localized label, so the file sorts and re-imports. The
// type exports as the organization's label in the reader's language, as the
// row shows it.
export const CASE_EXPORT_COLUMNS = Object.freeze([
  { key: "reference", labelKey: "caseBulk.colReference" },
  { key: "memberName", labelKey: "caseBulk.colMember" },
  { key: "title", labelKey: "caseBulk.colTitle" },
  { key: "caseType", labelKey: "cases.caseType" },
  { key: "deadline", labelKey: "gq.colDue" },
  { key: "status", labelKey: "coordinator.factStatus" },
]);

// A list whose rows say who the Steward is shows a Steward column, and its file
// carries it too, after the worker.
const STEWARD_COLUMN = Object.freeze({ key: "stewardName", labelKey: "caseList.steward" });
// So does a list that names each case's chapter, after the case type.
const CHAPTER_COLUMN = Object.freeze({ key: "chapterName", labelKey: "caseList.filterChapter" });
export function caseExportColumns(rows, { showChapter = false } = {}) {
  const showsSteward = (rows || []).some((row) => "stewardName" in row);
  if (!showsSteward && !showChapter) return CASE_EXPORT_COLUMNS;
  return CASE_EXPORT_COLUMNS.flatMap((column) => column.key === "memberName" && showsSteward ? [column, STEWARD_COLUMN]
    : column.key === "caseType" && showChapter ? [column, CHAPTER_COLUMN] : [column]);
}

// Every exported key is a field the desk already painted for this actor on the
// card the row came from: reference and title in the row body, the case type
// under the title, member, step, due and status in the meta strip
// (src/components/CaseList.jsx). The export
// reads nothing the actor was not already shown, so it cannot widen disclosure;
// tests/case-bulk-selection.test.jsx pins the key set against that list.
export const CASE_RENDERED_ROW_FIELDS = Object.freeze([
  "reference", "memberName", "title", "caseType", "deadline", "status",
]);

// An empty due cell says that no open deadline is recorded, and a date
// that no step is due before it. When the dates of an open case were not read,
// the cell says so instead, as its row does: a file is read away from the desk.
function dueCell(row, value, t) {
  if (!isActiveCase(row)) return value;
  const text = String(value);
  const read = /^\d{4}-\d{2}-\d{2}$/.test(text) ? formatCalendarDay(text, "en") : !Number.isNaN(Date.parse(text));
  if (!read) return caseDeadlineUnread(row) ? t("csvExports.dateUnread") : value;
  return caseStepDatesUnread(row) ? t("csvExports.stepDatesUnread", { date: value }) : value;
}

export function serializeCaseCsv(rows, columns, t) {
  const header = columns.map((column) => csvEscape(t(column.labelKey))).join(",");
  const lines = [header];
  for (const row of rows || []) {
    lines.push(columns.map((column) => {
      // The date the row shows: the deadline the case runs to first.
      const value = (column.key === "deadline" ? row?.nextDeadline?.dueOn : null) ?? row?.[column.key] ?? "";
      if (column.key === "deadline") return csvEscape(dueCell(row, value, t));
      // A closed case stopped under a procedure that may have been replaced since.
      if (column.key === "caseType") return csvEscape(caseTypeLabel(value, t));
      if (column.key === "status" && ["active", "resolved"].includes(value)) return csvEscape(t(`csvExports.${value}`));
      return csvEscape(value);
    }).join(","));
  }
  // Trailing newline: a file whose last record has no terminator makes some
  // importers drop or merge it.
  return `${lines.join("\r\n")}\r\n`;
}

// Local calendar date, not UTC: a coordinator exporting at 9pm ET wants the
// day they are living in on the filename.
export function caseExportFilename(prefix, now = new Date()) {
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  return `${prefix}-${date}.csv`;
}

// Returns the filename so the caller can announce it. A browserless caller
// (tests, SSR) gets the payload back without touching the DOM.
export function downloadCaseCsv(rows, columns, t, { prefix = "cases", now = new Date(), doc = null } = {}) {
  const body = serializeCaseCsv(rows, columns, t);
  const filename = caseExportFilename(prefix, now);
  const target = doc || (typeof document === "undefined" ? null : document);
  if (!target || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return { filename, body, downloaded: false };
  }
  const blob = new Blob([body], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = target.createElement("a");
  link.href = url;
  link.download = filename;
  target.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking on the next tick keeps Safari from cancelling the download it
  // has only just been handed.
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return { filename, body, downloaded: true };
}
