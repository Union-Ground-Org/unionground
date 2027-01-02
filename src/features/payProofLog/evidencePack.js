import { evidenceTimeline } from "../../lib/i18n/evidenceTimeline.js";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { formatZoneInstant, groupTimeZone, zoneDay } from "../../lib/zoneTime.js";
import { formatHourlyRateCents } from "./payProofLog.js";

const maxEntries = 100;
const maxMiB = 50;
const limit = maxMiB * 1024 * 1024;

export const evidencePackLimits = { maxEntries, maxMiB };

export function evidencePackProblem(entries) {
  if (!entries.length) return "choose";
  if (entries.length > maxEntries) return "size";
  let size = 0;
  for (const entry of entries) {
    if (!Array.isArray(entry.files)) return "access";
    for (const file of entry.files) {
      if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes <= 0) return "access";
      size += file.sizeBytes;
    }
  }
  return size >= limit ? "size" : null;
}

export class EvidencePackError extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

function timeline(data, lang, paths) {
  const copy = evidenceTimeline[lang];
  const moment = (at, zone) => formatZoneInstant(at, lang, groupTimeZone(zone), null, true);
  const day = e => e.workDate || e.payOffer?.shiftDate || zoneDay(e.occurredAt || e.recordedAt, groupTimeZone(e.timeZone));
  return {
    title: copy.timeline,
    heading: data.organization,
    byline: `${copy.maker}: ${data.maker} · ${moment(data.generatedAt, data.timeZone)}`,
    lang,
    entries: [...data.entries].sort((a, b) => day(a).localeCompare(day(b))
      || Date.parse(a.occurredAt || a.recordedAt) - Date.parse(b.occurredAt || b.recordedAt)).map(e => {
      const offer = e.payOffer;
      // Only the member's own structured fields. No case data or pool rows.
      return [
        `${formatCalendarDay(day(e), lang)} · ${copy.kinds[e.entryKind]}: ${e.title}`,
        `${copy.recorded}: ${moment(e.recordedAt, e.timeZone)}`,
        e.occurredAt && `${copy.occurred}: ${moment(e.occurredAt, e.timeZone)}`,
        e.hoursWorked && `${copy.kinds.hours}: ${e.hoursWorked}`,
        offer && `${copy.rate}: ${formatHourlyRateCents(offer.rateCents, offer.currency, lang)} ${offer.currency}`,
        offer && `${offer.role} · ${offer.facility} · ${offer.agency}`,
        offer?.shiftStart && `${copy.start}: ${moment(offer.shiftStart, e.timeZone)}`,
        offer?.shiftEnd && `${copy.end}: ${moment(offer.shiftEnd, e.timeZone)}`,
        e.witnessName && `${copy.kinds.witness}: ${e.witnessName}`,
        e.witnessContact && `${copy.contact}: ${e.witnessContact}`,
        e.notes,
        ...e.files.flatMap(file => [file.filename, { copyable: paths.get(file.id) }]),
      ].filter(Boolean);
    }),
  };
}

// As in the case packet, store without compression so the final size includes
// exactly 76 header bytes per item, both ASCII names and the end record.
/** @returns {Promise<Uint8Array>} */
export async function buildEvidencePack(entries, lang, { read, authorize, current }) {
  const problem = evidencePackProblem(entries);
  if (problem) throw new EvidencePackError(problem);
  const [{ zipSync }, { renderTextPdf }] = await Promise.all([import("fflate"), import("../../lib/pdfPages.js")]);
  const pdf = evidenceTimeline[lang].pdf;
  const parts = {};
  const paths = new Map();
  let remaining = limit - 22 - 76 - 2 * pdf.length;
  const checkSize = size => { if (size > remaining) throw new EvidencePackError("size"); };
  const check = () => { if (!current()) throw new EvidencePackError("access"); };
  try {
    for (const file of entries.flatMap(entry => entry.files)) {
      check();
      const ext = /\.[a-z0-9]{1,10}$/i.exec(file.filename)?.[0] || "";
      const path = `files/${String(paths.size + 1).padStart(3, "0")}${ext}`;
      paths.set(file.id, path);
      remaining -= 76 + 2 * path.length;
      checkSize(file.sizeBytes);
      try {
        parts[path] = new Uint8Array(await read(file.id));
        if (parts[path].byteLength !== file.sizeBytes) throw new EvidencePackError("file");
      } catch (error) {
        if (error instanceof EvidencePackError) throw error;
        throw new EvidencePackError("file");
      }
      remaining -= file.sizeBytes;
    }
    check();
    const { data, error } = await authorize({
      p_entry_ids: entries.map(e => e.id), p_file_ids: [...paths.keys()],
    });
    check();
    if (error) throw new EvidencePackError(error.code === "42501" ? "access" : "prepare");
    const selection = new Map(entries.map(e => [e.id, e]));
    if (!data?.maker || !data.organization || !data.generatedAt || data.entries?.length !== entries.length) {
      throw new EvidencePackError("prepare");
    }
    for (const e of data.entries) {
      const selected = selection.get(e.id);
      if (!selected || e.userId !== selected.userId || e.organizationId !== selected.organizationId
        || e.files.length !== selected.files.length || e.files.some((file, i) => file.id !== selected.files[i].id)) {
        throw new EvidencePackError("access");
      }
      selection.delete(e.id);
    }
    parts[pdf] = renderTextPdf({ ...timeline(data, lang, paths), checkSize });
    checkSize(parts[pdf].byteLength);
    const pack = zipSync(parts, { level: 0 });
    if (pack.byteLength > limit) {
      pack.fill(0);
      throw new EvidencePackError("size");
    }
    return pack;
  } finally {
    for (const bytes of Object.values(parts)) bytes.fill(0);
  }
}
