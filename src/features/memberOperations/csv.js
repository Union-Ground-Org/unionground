const MAX_ROWS = 500;
// stage_member_operations_import takes 1 to 500 rows per call, so the
// Imports tab reads files up to this size and uploads them in server batches.
export const MEMBER_OPERATIONS_IMPORT_BATCH_ROWS = MAX_ROWS;
export const MEMBER_OPERATIONS_IMPORT_MAX_ROWS = 6000;

class CsvRowLimitError extends Error {
  constructor(count, max) {
    super(`CSV is limited to ${max} rows`);
    this.code = "csv_row_limit";
    this.count = count;
    this.max = max;
  }
}

class CsvParseError extends Error {
  constructor(reason, message, limit) {
    super(message);
    this.name = "CsvParseError";
    this.reason = reason;
    this.limit = limit;
  }
}

const MAX_COLUMNS = 64;
const MAX_CELL = 10000;
const MAX_BYTES = 2 * 1024 * 1024;

const IMPORT_FIELDS = Object.freeze({
  member: Object.freeze([
    "member_id", "email", "member_number", "job_title", "department",
    "work_location", "hire_date", "membership_class", "preferred_language",
    "administrative_notes", "phone", "phone_sharing",
  ]),
  grievance: Object.freeze([
    "member_id", "member_email", "chapter_id", "reference", "title",
    "deadline", "articles",
  ]),
});

function normalizeHeader(value) {
  return String(value || "")
    .trim()
    // "Teléfono" is telefono, not tel_fono.
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Names people give a column in English and Spanish, as normalizeHeader reads
// them. A name that could mean more than one thing is not here: the form names
// it as left out and the Admin chooses. Among them "title", "position" and
// "cargo" (often the union office), "start date" and "fecha de ingreso" (often
// the day the person joined the union), "número de afiliación" (often the
// social security number) and "notes".
const EMAIL_NAMES = ["e_mail", "email_address", "e_mail_address", "mail", "correo", "correo_electronico", "direccion_de_correo", "direccion_de_correo_electronico"];
const COLUMN_NAMES = Object.freeze({
  member: {
    member_id: ["worker_id", "id_de_trabajador", "id_de_miembro"],
    email: ["member_email", "worker_email", ...EMAIL_NAMES],
    member_number: ["worker_number", "member_no", "membership_number", "numero_de_trabajador", "numero_de_miembro"],
    job_title: ["puesto", "puesto_de_trabajo"],
    department: ["dept", "departamento", "depto"],
    work_location: ["location", "worksite", "work_site", "workplace", "lugar_de_trabajo", "centro_de_trabajo", "sitio_de_trabajo"],
    hire_date: ["date_hired", "date_of_hire", "fecha_de_contratacion"],
    membership_class: ["participation_class", "clasificacion_de_participacion", "member_class", "membership_type", "member_type", "clasificacion_de_membresia", "clase_de_membresia", "tipo_de_membresia"],
    preferred_language: ["language", "idioma", "idioma_preferido"],
    administrative_notes: ["admin_notes", "notas_administrativas"],
    phone: ["phone_number", "telephone", "telephone_number", "tel", "cell", "cell_phone", "cellphone", "cell_number", "mobile", "mobile_phone", "mobile_number",
      "telefono", "numero_de_telefono", "celular", "telefono_celular", "numero_de_celular", "movil", "telefono_movil"],
    phone_sharing: ["share_phone", "compartir_telefono", "compartir_el_telefono"],
  },
  grievance: {
    member_id: ["worker_id", "id_de_trabajador", "id_de_miembro"],
    member_email: ["email", "worker_email", ...EMAIL_NAMES, "correo_del_trabajador", "correo_del_miembro"],
    chapter_id: ["campaign_id", "id_de_campana", "id_de_capitulo"],
    reference: ["reference_number", "referencia", "numero_de_referencia"],
    title: ["titulo"],
    deadline: ["due_date", "plazo", "fecha_limite"],
    articles: ["article", "articulos", "articulo"],
  },
});

// Many programs write "-" or "N/A" for "nothing", so such a cell says as little
// as a blank one. Any other sign (a check mark) goes to the checks as it is.
const isBlankCell = (value) => /^[\s\p{Cf}\p{Pd}\u2212]*$/u.test(value) || /^\s*n\s*\/\s*a\s*$/iu.test(value);

// The server refuses a whole batch for one language it does not know, so a
// language column is matched by itself only when every value in it fits. A
// member ID column is left out only when none of its values is the app's own
// (a payroll or union number): when some are, it stays, so the server names the
// row with the wrong one instead of matching everybody by email.
const LANGUAGES = Object.freeze({ en: "en", english: "en", ingles: "en", es: "es", spanish: "es", espanol: "es" });
const languageCode = (value) => {
  const word = normalizeHeader(value);
  return Object.hasOwn(LANGUAGES, word) ? LANGUAGES[word] : null;
};
const MEMBER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const filledCells = (header, rows) => rows.map((row) => row[header] || "").filter((value) => !isBlankCell(value));
function columnFits(field, header, rows) {
  if (field !== "member_id" && field !== "preferred_language") return true;
  const values = filledCells(header, rows);
  return field === "member_id"
    ? values.length === 0 || values.some((value) => MEMBER_ID.test(value.trim()))
    : values.every((value) => languageCode(value) !== null);
}

// Each header's field, or "" when it has none. A field takes one column: the
// one with its own name first, otherwise the first with a common name. A column
// without a single value gives way to one that has some.
export function matchImportColumns(kind, headers, rows = []) {
  const mapping = Object.fromEntries(headers.map((header) => [header, ""]));
  for (const field of Object.hasOwn(IMPORT_FIELDS, kind) ? IMPORT_FIELDS[kind] : []) {
    const named = [...headers.filter((header) => header === field), ...headers.filter((header) => COLUMN_NAMES[kind][field].includes(header))]
      .filter((header) => columnFits(field, header, rows));
    const column = named.find((header) => filledCells(header, rows).length > 0) ?? named[0];
    if (column) mapping[column] = field;
  }
  return mapping;
}

// The cells that keep a language column out of the match, with the row each one
// is in, counted as the page counts rows. Empty for any other column.
export function unknownLanguageCells(header, rows) {
  if (header !== "preferred_language" && !COLUMN_NAMES.member.preferred_language.includes(header)) return [];
  return rows.map((row, index) => ({ rowNumber: index + 1, value: (row[header] || "").trim() }))
    .filter(({ value }) => !isBlankCell(value) && languageCode(value) === null);
}

// Excel set to a Spanish region writes a CSV with semicolons. The separator is
// the sign that parts more names an import knows, because a name can hold the
// other sign ("Apellidos, nombre;Correo"); then the sign that parts more names,
// quoted names aside. The comma wins a tie.
const KNOWN_NAMES = new Set([...Object.values(IMPORT_FIELDS).flat(), ...Object.values(COLUMN_NAMES).flatMap((names) => Object.values(names).flat()), "full_name", "locale"]);
function headingNames(heading, sign) {
  const names = [""];
  let quoted = false;
  for (const char of heading) {
    if (char === '"') quoted = !quoted;
    if (char === sign && !quoted) names.push("");
    else names[names.length - 1] += char;
  }
  return names;
}
function csvDelimiter(source) {
  const heading = source.slice(0, source.search(/\r?\n|$/u));
  const [comma, semicolon] = [",", ";"].map((sign) => {
    const names = headingNames(heading, sign);
    return { known: names.filter((name) => KNOWN_NAMES.has(normalizeHeader(name))).length, all: names.length };
  });
  return (semicolon.known - comma.known || semicolon.all - comma.all) > 0 ? ";" : ",";
}

function parseRecords(source) {
  const delimiter = csvDelimiter(source);
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        closedQuote = true;
      } else {
        field += char;
      }
    } else if (closedQuote && char !== delimiter && char !== "\n" && !(char === "\r" && source[index + 1] === "\n")) {
      throw new CsvParseError("csvQuotes", "Malformed CSV quote");
    } else if (char === '"') {
      if (field.length) throw new CsvParseError("csvQuotes", "Malformed CSV quote");
      quoted = true;
    } else if (char === delimiter) {
      record.push(field);
      field = "";
      closedQuote = false;
    } else if (char === "\n") {
      record.push(field.replace(/\r$/, ""));
      records.push(record);
      record = [];
      field = "";
      closedQuote = false;
    } else {
      field += char;
    }
    if (field.length > MAX_CELL) throw new CsvParseError("csvCellLimit", "CSV cell exceeds 10,000 characters", MAX_CELL);
  }
  if (quoted) throw new CsvParseError("csvQuotes", "Unclosed CSV quote");
  if (field.length || record.length) {
    record.push(field.replace(/\r$/, ""));
    records.push(record);
  }
  return records.filter((row) => row.some((value) => value.trim()));
}

export function parseMemberOperationsCsv(input, { maxRows = MAX_ROWS } = {}) {
  const source = String(input ?? "").replace(/^\uFEFF/, "");
  if (!source.trim()) throw new CsvParseError("csvEmpty", "CSV is empty");
  if (new TextEncoder().encode(source).length > MAX_BYTES) throw new CsvParseError("csvSizeLimit", "CSV exceeds 2 MB", MAX_BYTES / (1024 * 1024));
  // A file saved in an older encoding reads its accents as this sign, and an
  // import would save them so.
  if (source.includes("\uFFFD")) throw new CsvParseError("csvEncoding", "CSV is not UTF-8");
  const records = parseRecords(source);
  if (records.length < 2) throw new CsvParseError("csvMissingRows", "CSV requires a header and at least one row");
  if (records.length - 1 > maxRows) throw new CsvRowLimitError(records.length - 1, maxRows);
  if (records[0].length > MAX_COLUMNS) throw new CsvParseError("csvColumnLimit", "CSV is limited to 64 columns", MAX_COLUMNS);
  const headers = records[0].map(normalizeHeader);
  if (headers.some((header) => !header) || records.some((record) => record.length > headers.length)) {
    throw new CsvParseError("csvMissingHeader", "Every CSV column needs a header");
  }
  if (new Set(headers).size !== headers.length) throw new CsvParseError("csvDuplicateHeaders", "CSV headers must be unique after normalization");
  const rows = records.slice(1).map((record) => Object.fromEntries(headers.map((header, index) => [header, record[index] ?? ""])));
  // `names` keeps each column's name as the person wrote it.
  const names = Object.fromEntries(headers.map((header, index) => [header, records[0][index].trim()]));
  return { headers, rows, names };
}

// A mapping problem is a code with the field ids it names, never a
// sentence built from stored field keys. describe(t) states every problem in
// the reader's language, naming fields as the mapping lists do.
function describeMappingErrors(errors, t) {
  const name = (field) => t(`memberOperations.imports.field.${field}`);
  return errors.map(({ code, fields = [] }) => t(`memberOperations.imports.mapping.${code}`, code === "identity"
    ? { first: name(fields[0]), second: name(fields[1]) }
    : { fields: fields.map(name).join(", ") })).join(" ");
}

function mappingResult(errors) {
  return { valid: errors.length === 0, errors, describe: (t) => describeMappingErrors(errors, t) };
}

export function validateMemberOperationsMapping(kind, mapping) {
  // The type is looked up as the table's own key: a name an object inherits
  // ("toString", "constructor") is an unsupported type, not a TypeError.
  const fields = Object.hasOwn(IMPORT_FIELDS, kind) ? IMPORT_FIELDS[kind] : null;
  if (!fields || !mapping || typeof mapping !== "object" || Array.isArray(mapping)) {
    return mappingResult([{ code: "unsupportedKind" }]);
  }
  const selected = Object.values(mapping).filter(Boolean);
  const errors = [];
  const unsupported = selected.filter((field) => !fields.includes(field));
  if (unsupported.length) errors.push({ code: "unsupportedField" });
  if (new Set(selected).size !== selected.length) errors.push({ code: "duplicateField" });
  const identityFields = kind === "member" ? ["member_id", "email"] : ["member_id", "member_email"];
  if (!identityFields.some((field) => selected.includes(field))) {
    errors.push({ code: "identity", fields: identityFields });
  }
  if (kind === "grievance") {
    const missing = ["chapter_id", "reference", "title"].filter((field) => !selected.includes(field));
    if (missing.length) errors.push({ code: "grievanceRequired", fields: missing });
  }
  return mappingResult(errors);
}

// The server batch of rows `start`..`end` (1-based data rows) of a file
// staged in several batches keeps the file's name with that range appended.
export function importBatchFilename(filename, start, end) {
  const suffix = ` [${start}-${end}]`;
  return `${String(filename || "").slice(0, 240 - suffix.length)}${suffix}`;
}

// The server counts a batch's rows from its own first row. The row of the
// person's own file adds the rows before the batch.
export function importFileRow(filename, rowNumber) {
  const range = / \[(\d+)-\d+\]$/u.exec(String(filename || ""));
  return range ? Number(range[1]) - 1 + rowNumber : rowNumber;
}

// The phones a member file carries, checked by the rule the server
// applies (validate_member_operations_import, the same rule as a phone a member
// enters): 7 to 40 characters of digits, spaces and + . -. Sharing is
// private unless the cell says shared; a blank cell is private. Two rows that
// give one member different phones or sharing are both refused. Cells are
// trimmed of ASCII spaces only, as the server's btrim does, so a phone with a
// tab or a no-break space is refused here too. `rows` are the rows the form
// uploads (importRows); row numbers count the file's data rows from 1.
const PHONE_PATTERN = /^[0-9+().\- ]+$/u;
const PHONE_SHARING = Object.freeze({ "": "private", private: "private", only_me: "private", shared: "shared", admins: "shared" });
const PHONE_SHARING_ES = Object.freeze({ privado: "private", privada: "private", compartido: "shared", compartida: "shared" });
const trimSpaces = (value) => String(value ?? "").replace(/^ +| +$/gu, "");

// A cell as the server reads it: Spanish sharing words and the names of the
// two languages become its own words.
function importCellValue(field, value) {
  if (field === "preferred_language") return languageCode(value) ?? value;
  if (field !== "phone_sharing") return value;
  const word = trimSpaces(value).toLowerCase();
  return Object.hasOwn(PHONE_SHARING_ES, word) ? PHONE_SHARING_ES[word] : value;
}

// The rows an upload sends. The server empties a member's saved field when the
// row carries it blank, and keeps it when the row does not carry it, so a blank
// cell of a member file, a dash or N/A is left out.
export function importRows(kind, rows, mapping) {
  const columns = Object.entries(mapping).filter(([, field]) => field);
  return rows.map((row) => Object.fromEntries(columns
    .map(([header, field]) => [field, importCellValue(field, row[header] || "")])
    .filter(([, value]) => kind !== "member" || !isBlankCell(value))));
}

export function memberImportPhonePreview(rows) {
  const preview = [];
  (rows || []).forEach((row, index) => {
    const phone = trimSpaces(row?.phone);
    const rawSharing = trimSpaces(importCellValue("phone_sharing", row?.phone_sharing)).toLowerCase();
    if (!phone && !rawSharing) return;
    const sharing = Object.hasOwn(PHONE_SHARING, rawSharing) ? PHONE_SHARING[rawSharing] : null;
    const problem = phone && (phone.length < 7 || phone.length > 40 || !PHONE_PATTERN.test(phone))
      ? "invalid_phone"
      : sharing === null ? "invalid_phone_sharing" : null;
    const member = trimSpaces(row?.email || row?.member_id);
    preview.push({ rowNumber: index + 1, member, phone, sharing, problem });
  });
  // Group as the server resolves a row: by its member ID when the row has
  // one, otherwise by its email. A member named by ID in one
  // row and by email in another is not matched here; the server still
  // refuses such rows when they share an upload batch.
  const byMember = new Map();
  for (const entry of preview) {
    if (!entry.phone) continue;
    const source = rows[entry.rowNumber - 1] || {};
    const memberId = trimSpaces(source.member_id).toLowerCase();
    const email = trimSpaces(source.email).toLowerCase();
    const key = memberId ? `id:${memberId}` : email ? `email:${email}` : null;
    if (!key) continue;
    byMember.set(key, [...(byMember.get(key) || []), entry]);
  }
  for (const entries of byMember.values()) {
    const differs = entries.some((entry) => entry.phone !== entries[0].phone || (entry.sharing ?? "private") !== (entries[0].sharing ?? "private"));
    if (differs) for (const entry of entries) entry.problem ??= "duplicate_member_phone";
  }
  return preview;
}
