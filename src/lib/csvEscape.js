// One CSV cell, shared by every export: RFC 4180 quoting plus the leading
// formula guard, because a cell starting with "=" (or +, - or @, after any
// spaces) is a spreadsheet injection the moment somebody opens the file.
// This module imports nothing, so any view can use it without loading the
// case export's strings and helpers (src/lib/caseExport.js re-exports it).
// The leading formula guard alone, for exporters that quote cells their own
// way: an apostrophe before "=", "+", "-" or "@", also after
// leading spaces, tabs or line breaks.
export function guardCsvFormula(text) {
  return /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
}

export function csvEscape(value) {
  const raw = value == null ? "" : String(value);
  const text = guardCsvFormula(raw);
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll("\"", "\"\"")}"`;
  return text;
}
