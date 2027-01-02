import { lookup } from "./runtime.js";

// A roster import larger than the server's 500-row batch is uploaded
// as several batches of up to 500 rows, so a large local does not split its
// file by hand. Counts arrive already formatted for the reader's language.
const copy = {
  en: {
    maxRows: "Up to {max} rows, uploaded in batches of {batch}",
    hint: "Choose a UTF-8 CSV up to 2 MB and {max} data rows. A file with more than {batch} rows is uploaded as batches of {batch} rows, each checked and committed below.",
    unknownLanguage: "{column} is not imported, because this import knows only English and Spanish. Correct or empty these cells, then choose the file again: {cells}.",
    unknownLanguageCell: "row {row} ({value})",
    unknownLanguageMore: "{cells} and {count} more",
    tooManyRows: "This file has {count} data rows. An import takes up to {max}; split the file and choose each part.",
    csvEncoding: "The accents in this file cannot be read. Save it as CSV UTF-8, then choose the file again.",
    csvQuotes: "A quoted CSV field has an extra or missing quote. Fix the quotes and choose the file again.",
    csvCellLimit: "A CSV cell exceeds {limit} characters. Shorten the cell and choose the file again.",
    csvEmpty: "The CSV is empty. Choose a file with column headers and at least one data row.",
    csvSizeLimit: "The CSV is larger than {limit} MB. Split the file and choose each part.",
    csvMissingRows: "A CSV needs a header row and at least one data row. Add the missing row and choose the file again.",
    csvColumnLimit: "The CSV has more than {limit} columns. Remove extra columns and choose the file again.",
    csvMissingHeader: "Every CSV column needs a header. Name the column or remove the extra field, then choose the file again.",
    csvDuplicateHeaders: "Some CSV column headers match after formatting is ignored. Give each column a distinct name and choose the file again.",
    stagedBatches: "{count} rows uploaded for checking as {batches} batches. Check and commit each batch below; row numbers are the rows of your whole file.",
    stagedBatchesMore: "{count} rows uploaded for checking as {batches} batches. The newest {shown} are listed below; choose Load older import batches for the rest. Check and commit each batch; row numbers are the rows of your whole file.",
    stagedPartial: "{done} of {count} rows are confirmed uploaded. The next batch was not confirmed: {reason}",
    stagedGone: "{done} of {count} rows were confirmed before a batch was removed. Check the batches below, then choose a file with only the rows still needed.",
    attemptLocked: "The upload of {filename} has started, so its file, type and columns stay as they are. Upload again to continue, or start over to choose another file.",
    startOver: "Start over",
    keptBatches: "The uploaded batches stay in the list below. Check, commit or discard each one.",
    keptBatchesMore: "The uploaded batches stay in the list below; choose Load older import batches to see the rest. Check, commit or discard each one.",
    attemptUncertain: "One batch of {filename} is still unconfirmed. Choose Check and retry upload to confirm it or finish uploading this file.",
    attemptBatchHeld: "This batch belongs to the current upload. Finish uploading or choose Start over before checking, committing, or discarding it.",
    attemptPaused: "The upload of {filename} paused when you left Imports. {done} of {count} rows had been confirmed. Return to Imports to check the latest progress and continue.",
  },
  es: {
    maxRows: "Hasta {max} filas, subidas en lotes de {batch}",
    hint: "Elige un archivo CSV en UTF-8 de hasta 2 MB y {max} filas de datos. Un archivo con más de {batch} filas se sube en lotes de {batch} filas, y cada lote se revisa y se confirma abajo.",
    unknownLanguage: "{column} no se importa, porque esta importación solo conoce inglés y español. Corrige o vacía estas celdas y vuelve a elegir el archivo: {cells}.",
    unknownLanguageCell: "fila {row} ({value})",
    unknownLanguageMore: "{cells} y {count} más",
    tooManyRows: "Este archivo tiene {count} filas de datos. Una importación admite hasta {max}; divide el archivo y elige cada parte.",
    csvEncoding: "No se pueden leer los acentos de este archivo. Guárdalo como CSV UTF-8 y vuelve a elegir el archivo.",
    csvQuotes: "Un campo del CSV tiene comillas de más o de menos. Corrige las comillas y vuelve a elegir el archivo.",
    csvCellLimit: "Una celda del CSV supera los {limit} caracteres. Acórtala y vuelve a elegir el archivo.",
    csvEmpty: "El CSV está vacío. Elige un archivo con encabezados de columna y al menos una fila de datos.",
    csvSizeLimit: "El CSV supera los {limit} MB. Divide el archivo y elige cada parte.",
    csvMissingRows: "El CSV necesita una fila de encabezados y al menos una fila de datos. Agrega la fila que falta y vuelve a elegir el archivo.",
    csvColumnLimit: "El CSV tiene más de {limit} columnas. Quita las columnas que sobran y vuelve a elegir el archivo.",
    csvMissingHeader: "Cada columna del CSV necesita un encabezado. Ponle un nombre a la columna o quita el campo que sobra y vuelve a elegir el archivo.",
    csvDuplicateHeaders: "Algunos encabezados del CSV coinciden al ignorar el formato. Dale un nombre distinto a cada columna y vuelve a elegir el archivo.",
    stagedBatches: "{count} filas subidas para revisión en {batches} lotes. Revisa y confirma cada lote abajo; los números de fila son los de tu archivo completo.",
    stagedBatchesMore: "{count} filas subidas para revisión en {batches} lotes. Abajo aparecen los {shown} más recientes; elige Cargar lotes de importación anteriores para ver el resto. Revisa y confirma cada lote; los números de fila son los de tu archivo completo.",
    stagedPartial: "Se confirmó la subida de {done} de {count} filas. El siguiente lote no se confirmó: {reason}",
    stagedGone: "Se confirmó la subida de {done} de {count} filas antes de que se eliminara un lote. Revisa los lotes de abajo y elige un archivo con solo las filas que faltan.",
    attemptLocked: "La subida de {filename} ya comenzó, así que su archivo, tipo y columnas no cambian. Vuelve a subir para continuar o empieza de nuevo para elegir otro archivo.",
    startOver: "Empezar de nuevo",
    keptBatches: "Los lotes subidos siguen en la lista de abajo. Revisa, confirma o descarta cada uno.",
    keptBatchesMore: "Los lotes subidos siguen en la lista de abajo; elige Cargar lotes de importación anteriores para ver el resto. Revisa, confirma o descarta cada uno.",
    attemptUncertain: "Un lote de {filename} sigue sin confirmarse. Elige Comprobar y reintentar la carga para confirmarlo o terminar de subir este archivo.",
    attemptBatchHeld: "Este lote pertenece a la subida actual. Termina de subir el archivo o elige Empezar de nuevo antes de revisar, confirmar o descartar el lote.",
    attemptPaused: "La subida de {filename} se pausó al salir de Importaciones. Se había confirmado la subida de {done} de {count} filas. Vuelve a Importaciones para revisar el progreso y continuar.",
  },
};

export function memberOperationsImportText(lang, key, vars) {
  return lookup(copy, lang, key, vars);
}

const formatted = (lang, value) => new Intl.NumberFormat(lang === "es" ? "es" : "en-US").format(value);

// Why a CSV could not be read, in words, or "" when the parser named no reason.
export function csvProblemText(lang, error) {
  if (error?.code === "csv_row_limit") return lookup(copy, lang, "tooManyRows", { count: formatted(lang, error.count), max: formatted(lang, error.max) });
  if (error?.name !== "CsvParseError" || !Object.hasOwn(copy.en, error.reason)) return "";
  return lookup(copy, lang, error.reason, { limit: error.limit == null ? undefined : formatted(lang, error.limit) });
}

// Why a language column is left out, with the first cells to correct.
const CELLS_NAMED = 5;
const VALUE_SHOWN = 40;
export function unknownLanguageText(lang, column, cells) {
  const named = cells.slice(0, CELLS_NAMED).map(({ rowNumber, value }) => lookup(copy, lang, "unknownLanguageCell", {
    row: formatted(lang, rowNumber), value: value.length > VALUE_SHOWN ? `${value.slice(0, VALUE_SHOWN).trimEnd()}…` : value,
  })).join(", ");
  return lookup(copy, lang, "unknownLanguage", { column, cells: cells.length > CELLS_NAMED
    ? lookup(copy, lang, "unknownLanguageMore", { cells: named, count: formatted(lang, cells.length - CELLS_NAMED) }) : named });
}
