import { guardCsvFormula } from "./csvEscape.js";
import { buildXlsxWorkbook, XLSX_MIME } from "./xlsxWorkbook.js";
import { formatExportMoment } from "./zoneTime.js";

function csvCell(value) {
  const text = (value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)).replace(/\r\n?/g, "\n");
  const spreadsheetSafe = /^[\t\r\n]/.test(text) ? `'${text}` : guardCsvFormula(text);
  return `"${spreadsheetSafe.replaceAll('"', '""')}"`;
}

// REQ-UG-SURVEY-AND-FILTERED-EXPORTS-XLSX-20261001: the same flattened
// table the CSV uses, one header row then one row per exported record.
export function organizationExportTable(result, { lang = "en", timeZone = result.timeZone } = {}) {
  const keys = [...new Set((result.rows || []).flatMap((row) => Object.keys(row.values || {})))].sort();
  const stamp = (value) => formatExportMoment(value, lang, timeZone);
  return [
    ["domain", "occurredAt", ...keys],
    ...(result.rows || []).map((row) => [row.domain, stamp(row.occurredAt), ...keys.map((key) => {
      const value = row.values?.[key];
      if (key === "occurredAt" || key === "followUpAt") return stamp(value);
      return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
    })]),
  ];
}

export function serializeOrganizationExport(result, { lang = "en", timeZone = result.timeZone } = {}) {
  if (result.format !== "json") {
    return organizationExportTable(result, { lang, timeZone }).map((row) => row.map(csvCell).join(",")).join("\n");
  }
  const generatedAt = new Date().toISOString();
  const stamp = (value) => formatExportMoment(value, lang, timeZone);
  // Keep the machine timestamps available to existing JSON readers.
  return JSON.stringify({
    receiptId: result.receiptId,
    generatedAt,
    generatedAtLabel: stamp(generatedAt),
    expiresAt: result.expiresAt,
    expiresAtLabel: stamp(result.expiresAt),
    domains: result.domains,
    rows: result.rows?.map((row) => ({
      ...row,
      occurredAtLabel: stamp(row.occurredAt),
      ...(row.values?.followUpAt ? { values: { ...row.values, followUpAtLabel: stamp(row.values.followUpAt) } } : {}),
    })),
  }, null, 2);
}

/** File contents for the browser download and the native system share sheet. */
export function organizationExportFile(result, options) {
  const xlsx = result.format === "xlsx";
  const body = xlsx
    ? buildXlsxWorkbook([{ name: "Export", rows: organizationExportTable(result, options) }])
    : serializeOrganizationExport(result, options);
  const extension = xlsx ? "xlsx" : result.format === "json" ? "json" : "csv";
  const type = xlsx ? XLSX_MIME : extension === "json" ? "application/json" : "text/csv";
  return { body, type, extension };
}
