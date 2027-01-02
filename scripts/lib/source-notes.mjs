import { relative, resolve } from "node:path";

// Every sourced row in these files carries its whole record (docs/conventions/provenance.md):
// where it came from, and how we took and checked it. The website shows the first half, the
// source line. The second half, how a text was extracted, on what ground we reuse it and what
// a reviewer noted, is read by no page, and made up a sixth of the bytes (#8040). It stays in the source
// files, which are our record of it and which the phone apps read as they are; a build of the
// website leaves it out.
export const SOURCE_NOTE_FILES = Object.freeze([
  "data/reference/labor-rights/agencies.json",
  "data/reference/labor-rights/documents.json",
  "data/reference/labor-rights/federal-law/index.json",
  "data/reference/labor-rights/federal-regulations/index.json",
  "data/reference/labor-rights/filing-jurisdictions.json",
  "data/reference/labor-rights/pay-practice-cards.json",
]);

const isRecord = (value) => typeof value.provenance_id === "string" && Boolean(value.source) && typeof value.content_sha256 === "string";

export function withoutSourceNotes(value) {
  if (Array.isArray(value)) return value.map(withoutSourceNotes);
  if (!value || typeof value !== "object") return value;
  const kept = Object.entries(value).map(([key, inner]) => [key, withoutSourceNotes(inner)]);
  if (!isRecord(value)) return Object.fromEntries(kept);
  // A page asks whether a record was reviewed (review.status) and nothing else about the review.
  return Object.fromEntries(kept.filter(([key]) => key !== "extraction" && key !== "reuse")
    .map(([key, inner]) => (key === "review" ? [key, { status: inner?.status }] : [key, inner])));
}

export function sourceNotesPlugin(root = process.cwd()) {
  const files = new Set(SOURCE_NOTE_FILES.map((file) => resolve(root, file)));
  return {
    name: "source-notes",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0];
      if (!files.has(file)) return null;
      const written = JSON.stringify(withoutSourceNotes(JSON.parse(code)));
      if (/"(?:extraction|reuse|reviewer_role|reviewed_at)":/.test(written)) this.error(`${relative(root, file)} still carries source notes: a record of another shape`);
      return { code: written, map: null };
    },
  };
}
