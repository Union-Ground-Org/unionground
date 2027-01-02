import { caseExportFilename } from "./caseExport.js";

export function canDownloadDirectoryCsv(doc = globalThis.document) {
  return Boolean(doc) && typeof globalThis.URL?.createObjectURL === "function";
}

// A UTF-8 byte-order mark lets spreadsheet programs read accented names.
export function saveCsvFile(csv, filename, { doc = globalThis.document } = {}) {
  if (!canDownloadDirectoryCsv(doc)) return { filename, downloaded: false };
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = doc.createElement("a");
  link.href = url;
  link.download = filename;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return { filename, downloaded: true };
}

// Saves the CSV the server built; the browser never widens or edits the rows.
export function saveDirectoryCsv(csv, { now = new Date(), doc = globalThis.document } = {}) {
  return saveCsvFile(csv, caseExportFilename("member-directory", now), { doc });
}
