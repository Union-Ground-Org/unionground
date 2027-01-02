import { strToU8, zipSync } from "fflate";
import { caseTypeLabel } from "./caseTypes.js";
import { caseOutcomeLabelKey, caseOutcomeT } from "./i18n/caseOutcome.js";
import { localeFor } from "./i18n/format.js";
import { formatCalendarDay } from "./i18n/zonedDates.js";
import { formatZoneInstant, isTimeZone, UNKNOWN_TIME_ZONE, zoneDay } from "./zoneTime.js";

const copyByLanguage = {
  en: {
    title: "Issue Packet",
    notice: "Confidential — worker copy. Share only with people you trust with your issue.",
    cover: "Issue overview",
    reference: "Issue reference",
    referencePending: "Reference pending",
    exported: "Exported",
    madeBy: "Made by",
    filed: "Filing date",
    articles: "Contract articles cited",
    evidence: "Evidence index",
    noDocuments: "No documents attached.",
    original: "Original filename",
    unnamed: "Unnamed document",
    uploaded: "Uploaded",
    size: "File size",
    timeline: "Chronological timeline",
    noUpdates: "No updates yet.",
    note: "Note",
    noteDate: "Note date",
    added: "Added",
    noDate: "Date unavailable",
    noText: "No note text.",
  },
  es: {
    title: "Expediente del asunto",
    notice: "Confidencial — copia para el trabajador. Compártela solo con personas de confianza.",
    cover: "Resumen del asunto",
    reference: "Referencia del asunto",
    referencePending: "Referencia pendiente",
    exported: "Exportado",
    madeBy: "Hecho por",
    filed: "Fecha de presentación",
    articles: "Artículos del contrato citados",
    evidence: "Índice de documentos adjuntos",
    noDocuments: "No hay documentos adjuntos.",
    original: "Nombre original del archivo",
    unnamed: "Documento sin nombre",
    uploaded: "Fecha de carga",
    size: "Tamaño del archivo",
    timeline: "Cronología",
    noUpdates: "Aún no hay actualizaciones.",
    note: "Nota",
    noteDate: "Fecha de la nota",
    added: "Fecha de publicación",
    noDate: "Fecha no disponible",
    noText: "La nota no tiene texto.",
  },
};

export const CASE_PACKET_LIMIT_MIB = 50;
export const CASE_PACKET_LIMIT_BYTES = CASE_PACKET_LIMIT_MIB * 1024 * 1024;

export class CasePacketSizeError extends Error {
  constructor() { super("Case packet exceeds the size limit"); }
}

const UUID = /[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i;

export function publicCaseReference(item) {
  const reference = typeof item.reference === "string" ? item.reference.trim() : "";
  return reference && reference !== item.id && !UUID.test(reference) ? reference : "";
}

function documentPath(filename, index) {
  const safeName = String(filename ?? "").normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9_.-]+/gi, "-").replace(/\.{2,}/g, ".").replace(/^[.-]+|[.-]+$/g, "");
  const extension = /\.[a-z0-9]{1,12}$/i.exec(safeName)?.[0] ?? "";
  const basename = safeName.slice(0, safeName.length - extension.length);
  return `documents/${String(index + 1).padStart(2, "0")}-${basename.slice(0, 140) || "document"}${extension}`;
}

function text(value) {
  return typeof value === "string" && value.trim() ? value : "";
}

function field(label, value) {
  return value ? `${label}: ${value}` : "";
}

function jsonBytes(json, checkSize, allowance) {
  checkSize(json.length);
  // A UTF-16 code unit needs at most three UTF-8 bytes. Only count exactly
  // near the limit, where encoding first could allocate an oversized entry.
  if (json.length * 3 > allowance) {
    let bytes = 0;
    for (const char of json) {
      const code = char.codePointAt(0);
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (bytes > allowance) checkSize(bytes);
    }
  }
  return strToU8(json);
}

/** @param {typeof import("./pdfPages.js").renderTextPdf} renderTextPdf */
function renderPacketPdf(renderTextPdf, summary, documents, updates, { reference, filingDate, outcome, madeBy, lang, timeZone, deadlineZone, label, intakeLabel, typeLabel, checkSize }) {
  const copy = copyByLanguage[lang];
  const zone = isTimeZone(timeZone) ? timeZone : UNKNOWN_TIME_ZONE;
  const storedZone = isTimeZone(deadlineZone) ? deadlineZone : null;
  const civilDay = (value) => typeof value === "string" ? (/^\d{4}-\d{2}-\d{2}(?=$|[T ])/u.exec(value.trim())?.[0] ?? "") : "";
  const moment = (value, clock = zone) => {
    const prefix = civilDay(value);
    if (prefix && !formatCalendarDay(prefix, lang)) return "";
    return formatZoneInstant(value, lang, clock) ?? "";
  };
  const day = (value, clock = zone) => {
    const calendar = formatCalendarDay(civilDay(value), lang);
    return calendar && clock ? `${calendar} (${clock})` : calendar;
  };
  const date = (value) => typeof value === "string" && civilDay(value) === value.trim() ? day(value) : moment(value);
  const providedDate = (value, formatted) => text(value) ? formatted || copy.noDate : "";
  const count = new Intl.NumberFormat(localeFor(lang));
  const { assignees, details } = summary;
  const statusKey = { active: "cases.statusActive", resolved: "cases.statusResolved" };
  const status = Object.hasOwn(statusKey, summary.status) ? label(statusKey[summary.status]) : text(summary.status);
  const filingStatus = details?.filingStatus === "filed" ? intakeLabel("filingFiled")
    : details?.filingStatus === "informal" ? intakeLabel("filingInformal") : "";
  const cover = [copy.cover,
    field(copy.reference, reference || copy.referencePending),
    field(intakeLabel("title"), text(summary.title)),
    field(label("cases.status"), status),
    field(label("cases.caseType"), typeLabel ? typeLabel(summary.type) : caseTypeLabel(summary.type, label)),
    field(intakeLabel("filingStatus"), filingStatus),
    field(copy.filed, providedDate(filingDate, day(filingDate))),
    field(intakeLabel("incidentDate"), providedDate(details?.incidentDate, day(details?.incidentDate))),
    field(label("cases.deadlineField"), providedDate(summary.deadline, day(summary.deadline, storedZone))),
    field(label("cases.stewardLabel"), text(assignees.steward)),
    field(label("cases.coordinatorLabel"), text(assignees.coordinator)),
    field(copy.madeBy, text(madeBy)),
    field(copy.exported, moment(summary.exportedAt)),
  ].filter(Boolean);
  const detailLines = [
    field(intakeLabel("description"), text(details?.description)),
    field(copy.articles, text(summary.articles)),
    field(intakeLabel("remedy"), text(details?.remedySought)),
  ].filter(Boolean);
  // Match the member's case screen: a reopened case does not show its old
  // outcome. Do not look up outcomes or use any fields from a staff record.
  const outcomeKind = summary.status === "resolved" ? text(outcome?.outcome) : "";
  const outcomeLines = outcomeKind ? [
    caseOutcomeT(lang, "caseOutcome.title"),
    caseOutcomeT(lang, caseOutcomeLabelKey(outcomeKind)),
    text(outcome.summary),
  ].filter(Boolean) : [];
  const evidence = [copy.evidence, ...(documents.length ? documents.flatMap(({ path, metadata }, index) => [
    ...(index ? [""] : []),
    ...[{ copyable: path }, field(copy.original, text(metadata.filename) || copy.unnamed),
      field(copy.uploaded, providedDate(metadata.createdAt, date(metadata.createdAt))),
      field(copy.size, Number.isFinite(metadata.sizeBytes) ? `${count.format(metadata.sizeBytes)} bytes` : ""),
    ].filter(Boolean),
  ]) : [copy.noDocuments])];

  // An occurred-on day determines where the note appears. For two entries
  // on that day, use the creation instant, then preserve input order.
  const notes = updates.map((note) => {
    const added = moment(note.createdAt);
    const created = added ? Date.parse(note.createdAt) : NaN;
    const occurred = day(note.occurredOn);
    return {
      note,
      added,
      occurred,
      day: occurred ? civilDay(note.occurredOn) : Number.isFinite(created) ? zoneDay(created, zone) : "",
      created: Number.isFinite(created) ? created : Infinity,
    };
  }).sort((a, b) => {
    const byDay = a.day && b.day ? a.day.localeCompare(b.day) : Number(!a.day) - Number(!b.day);
    return byDay || a.created - b.created;
  });
  const timeline = [copy.timeline, ...(notes.length ? notes.flatMap(({ note, added, occurred }, index) => {
    const hasOccurred = occurred || text(note.occurredOn);
    return [
      ...(index ? [""] : []),
      hasOccurred ? `${copy.note} — ${field(copy.noteDate, occurred || copy.noDate)}`
        : `${copy.note} — ${field(copy.added, added || copy.noDate)}`,
      ...(hasOccurred && added ? [field(copy.added, added)] : []),
      text(note.body) || copy.noText,
    ];
  }) : [copy.noUpdates])];
  return renderTextPdf({
    title: copy.title,
    heading: "Union Ground",
    byline: copy.notice,
    entries: [cover, ...(detailLines.length ? [[intakeLabel("detailsTitle"), ...detailLines]] : []),
      ...(outcomeLines.length ? [outcomeLines] : []), evidence, timeline],
    lang,
    pageBreakBefore: 1,
    checkSize,
  });
}

// The platform supplies its translator and authorized reader. The reader
// transfers ownership of an ArrayBuffer; a supplied Uint8Array is copied.
// madeBy is the member the copy belongs to. Steps are not part of this edition,
// so none is printed; the step options are still accepted because the phone
// sends them.
// The zip is fflate's Uint8Array. The return type is stated here because the
// phone's type check (apps/mobile, without the repository root's packages,
// as in its CI job) cannot resolve fflate from this folder and would read the
// packet as any.
/**
 * @typedef {object} PacketOptions
 * @property {any} label
 * @property {any} intakeLabel
 * @property {any} [typeLabel]
 * @property {string} lang
 * @property {string | null} [timeZone]
 * @property {string} [madeBy]
 * @property {string} [pdfName]
 * @property {Date} [now]
 * @property {any} [stepLabel]
 * @property {string} [stepText]
 * @property {(step: string) => string} [stepName]
 * @property {boolean} [procedureTimedOut]
 */
/**
 * @param {any} item
 * @param {any} readFile
 * @param {any} details
 * @param {PacketOptions} options
 * @returns {Promise<Uint8Array>}
 */
export async function buildPortableCasePacket(item, readFile, details, {
  label, intakeLabel, typeLabel, lang, timeZone, madeBy = "",
  pdfName = "case-packet.pdf", now = new Date(),
}) {
  const files = {};
  const documents = (item.files ?? []).map(({ filename, mimeType, sizeBytes, createdAt }, index) => ({
    path: documentPath(filename, index), metadata: { filename, mimeType, sizeBytes, createdAt },
  }));
  // Store entries without compression so local/central headers and the ZIP
  // end record give an exact budget, even for incompressible documents.
  const paths = ["case-summary.json", pdfName, ...documents.map(({ path }) => path)];
  const overhead = paths.reduce((sum, path) => sum + 76 + 2 * strToU8(path).length, paths.length > 65535 ? 98 : 22);
  let remaining = CASE_PACKET_LIMIT_BYTES - overhead;
  let declared = documents.reduce((sum, { metadata }) => sum + (metadata.sizeBytes ?? 0), 0);
  const checkGenerated = (size) => {
    if (size > remaining - declared) throw new CasePacketSizeError();
  };
  checkGenerated(0);
  // Note text is a lower bound on JSON bytes. Refuse an oversized timeline
  // before serializing it or laying out pages.
  let noteCharacters = 0;
  for (const note of item.updates ?? []) {
    noteCharacters += note.body?.length ?? 0;
    checkGenerated(noteCharacters);
  }
  const notes = (item.updates ?? []).map(({ body, occurred_on, created_at }) => ({
    body, occurredOn: occurred_on ?? null, createdAt: created_at,
  }));
  const summary = {
    reference: publicCaseReference(item),
    title: item.title,
    type: item.type,
    articles: item.articles,
    status: item.status,
    step: item.step,
    deadline: item.deadlineValue || null,
    assignees: { steward: item.stewardName || null, coordinator: item.coordinatorName || null },
    ...(details ? { details: {
      description: details.description ?? null,
      incidentDate: details.incidentDate ?? null,
      remedySought: details.remedySought ?? null,
      filingStatus: details.filingStatus ?? null,
    } } : {}),
    // Keep the existing machine-readable shape and creation order. The PDF
    // has its own timeline, which also considers the occurred-on day.
    notes: [...notes].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))),
    documents: documents.map(({ metadata }) => metadata),
    exportedAt: now.toISOString(),
  };
  try {
    files["case-summary.json"] = jsonBytes(JSON.stringify(summary, null, 2), checkGenerated, remaining - declared);
    remaining -= files["case-summary.json"].byteLength;
    // PDF layout loads only when a packet is made, not with the app shell.
    const { renderTextPdf } = await import("./pdfPages.js");
    files[pdfName] = renderPacketPdf(renderTextPdf, summary, documents, notes, {
      reference: summary.reference, filingDate: details?.filingDate, outcome: item.outcome,
      madeBy,
      lang: lang === "es" ? "es" : "en", timeZone, deadlineZone: item.timeZone, label, intakeLabel, typeLabel, checkSize: checkGenerated,
    });
    remaining -= files[pdfName].byteLength;
    for (const [index, { path, metadata }] of documents.entries()) {
      declared -= metadata.sizeBytes ?? 0;
      const value = await readFile(item.files[index]);
      if (value.byteLength > remaining - declared) {
        if (value instanceof ArrayBuffer) new Uint8Array(value).fill(0);
        throw new CasePacketSizeError();
      }
      files[path] = new Uint8Array(value);
      remaining -= value.byteLength;
    }
    const packet = zipSync(files, { level: 0 });
    if (packet.byteLength > CASE_PACKET_LIMIT_BYTES) {
      packet.fill(0);
      throw new CasePacketSizeError();
    }
    return packet;
  } finally {
    for (const bytes of Object.values(files)) bytes.fill(0);
  }
}
