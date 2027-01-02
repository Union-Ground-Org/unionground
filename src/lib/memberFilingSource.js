import { formatRetrievedDate, sourceLineModel } from "./sourceLine.js";

// Member claims need the provenance contract, not just a printable citation.
// Mirror scripts/lib/provenance.mjs's wire shape here; fingerprint and evidence
// verification belong to the loader, never the phone or browser.
const CAPTURES = ["http-get", "firecrawl", "browser", "bulk-file", "prr-production", "computed", "authored"];
const ROLES = ["lane", "platform_editor", "owner"];
const REFERENCE = /^(?:prov-[0-9a-f]{64}|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{7,40}:[^\s:]\S*)$/u;

function fields(value, keys) {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every(key => keys.includes(key));
}

function text(value, max = 300) {
  return typeof value === "string" && value.length <= max && !!value.trim();
}

function day(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const [year, month, date] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === date;
}

function note(value) {
  return value === undefined || (typeof value === "string" && value.length <= 2000);
}

function validMemberFilingSource(record) {
  if (!fields(record, ["provenance_id", "source", "retrieved_at", "content_sha256", "capture",
    "extraction", "as_of", "derived_from", "review", "reuse"])) return false;
  const { source, capture, review, derived_from: inputs, extraction, reuse } = record;
  if (!fields(source, ["publisher", "url", "title", "document_date"]) || !text(source.publisher)
    || (source.title !== undefined && !text(source.title, 500))
    || (source.document_date != null && !day(source.document_date))) return false;
  if (!day(record.as_of) && !formatRetrievedDate(record.as_of)) return false;
  if (!fields(capture, ["method", "tool", "run_id"]) || !CAPTURES.includes(capture.method)
    || (capture.tool !== undefined && !text(capture.tool))
    || (capture.run_id !== undefined && !text(capture.run_id))) return false;

  if (!fields(review, ["status", "reviewer_role", "reviewed_at", "note"])
    || !["unreviewed", "reviewed"].includes(review.status) || !note(review.note)) return false;
  const reviewed = review.status === "reviewed";
  if ((reviewed || review.reviewer_role != null) && !ROLES.includes(review.reviewer_role)) return false;
  if ((reviewed || review.reviewed_at != null) && !formatRetrievedDate(review.reviewed_at)) return false;

  if (inputs !== undefined && (!Array.isArray(inputs) || inputs.length > 512
    || !inputs.every(ref => typeof ref === "string" && REFERENCE.test(ref))
    || new Set(inputs).size !== inputs.length)) return false;
  if ((capture.method === "authored" || capture.method === "computed") && !inputs?.length) return false;
  if (capture.method === "computed" && !text(extraction?.extractor)) return false;
  if (extraction !== undefined && (!fields(extraction, ["method", "extractor", "quote_binding"])
    || !["verbatim", "model", "script", "manual"].includes(extraction.method)
    || (extraction.extractor !== undefined && !text(extraction.extractor))
    || (extraction.quote_binding !== undefined && !["exact-substring", "offsets", "none"].includes(extraction.quote_binding)))) return false;
  if (reuse !== undefined && (!fields(reuse, ["basis", "note"]) || !note(reuse.note)
    || !["public-record", "public-domain", "license", "fair-use-excerpt", "owner-authored"].includes(reuse.basis))) return false;

  // Existing checks for the ID, digest, stored URL, publisher and UTC capture.
  return !!sourceLineModel(record);
}

// An omitted law source is an ordinary window. A present but unreadable
// record cannot establish either basis, so only that filing date is withheld. It says nothing about which clock the date is counted on.
export function memberUlpFields(row) {
  const date = typeof row?.ulpDeadline === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(row.ulpDeadline) ? row.ulpDeadline : null;
  const source = date ? row.ulpSource ?? null : null;
  const invalid = source !== null && !validMemberFilingSource(source);
  return {
    ulpDeadline: invalid ? null : date,
    ulpSource: invalid ? null : source,
    ulpSourceUnavailable: invalid || undefined,
  };
}
