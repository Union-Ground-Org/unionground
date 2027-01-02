import { relative, resolve } from "node:path";
import { SOURCE_NOTE_FILES } from "./source-notes.mjs";

// Every sourced row names the SHA-256 of the bytes it was taken from (content_sha256,
// docs/conventions/provenance.md). Our files, the phone apps, the scripts that write the files
// and the document database read it there, in full. The website shows it nowhere, compares it
// with nothing and exports it nowhere: the source line only asks whether it has the right form.
// A fingerprint cannot be compressed, so these took 58,000 of the site's compressed bytes (#8040).
//
// A build of the website therefore asks that question once, here, leaves the value out, and lets
// the source line take the answer for exactly these records. A record from the server still has to
// bring its own fingerprint. A record's id stays whole: a source line prints the id of an
// input it cannot resolve.
export const FINGERPRINT_FILES = SOURCE_NOTE_FILES;

const FULL = /^[0-9a-f]{64}$/;
const CHECKED = "virtual:checked-sources";
const CHECKED_ID = `\0${CHECKED}`;
const CHECKED_CODE = `
const ids = new Set();
export const checkedByBuild = (record) => record.content_sha256 === undefined && ids.has(record.provenance_id);
export function checkedFile(value) {
  const walk = (one) => {
    if (!one || typeof one !== "object") return;
    if (one.provenance_id && one.source && one.content_sha256 === undefined) ids.add(one.provenance_id);
    for (const key in one) walk(one[key]);
  };
  walk(value);
  return value;
}`;

const isRecord = (value) => typeof value.provenance_id === "string" && Boolean(value.source);

/** The same file without the fingerprints, which must all be there and whole. */
export function withoutFingerprints(value, file = "a data file") {
  if (Array.isArray(value)) return value.map((one) => withoutFingerprints(one, file));
  if (!value || typeof value !== "object") return value;
  if (isRecord(value) && !FULL.test(value.content_sha256 ?? "")) throw new Error(`published-fingerprints: ${file} has a record without its whole content_sha256: ${value.provenance_id}`);
  return Object.fromEntries(Object.entries(value).filter(([key]) => !(key === "content_sha256" && isRecord(value)))
    .map(([key, one]) => [key, withoutFingerprints(one, file)]));
}

const SHAPE_CHECK = 'if (typeof record.content_sha256 !== "string" || !SHA256.test(record.content_sha256)) return null;';

/** src/lib/sourceLine.js for the website: the form of a fingerprint is asked of every record the build has not asked itself. */
export function withCheckedSources(code) {
  if (code.split(SHAPE_CHECK).length !== 2) throw new Error("published-fingerprints: src/lib/sourceLine.js no longer asks for the form of content_sha256 in the one line this build step knows.");
  return `import { checkedByBuild } from ${JSON.stringify(CHECKED)};\n${code.replace(SHAPE_CHECK, `if (!checkedByBuild(record)) ${SHAPE_CHECK}`)}`;
}

export function publishedFingerprintsPlugin(root = process.cwd()) {
  const files = new Set(FINGERPRINT_FILES.map((file) => resolve(root, file)));
  const sourceLine = resolve(root, "src/lib/sourceLine.js");
  const path = (id) => id.split("?")[0];
  return [{
    name: "published-fingerprints",
    apply: "build",
    enforce: "pre",
    resolveId: (id) => (id === CHECKED ? CHECKED_ID : null),
    load: (id) => (id === CHECKED_ID ? CHECKED_CODE : null),
    transform(code, id) {
      if (path(id) === sourceLine) return { code: withCheckedSources(code), map: null };
      if (!files.has(path(id))) return null;
      return { code: JSON.stringify(withoutFingerprints(JSON.parse(code), relative(root, path(id)))), map: null };
    },
  }, {
    // After the bundler has made a module of the JSON: hand its records to the source line.
    name: "published-fingerprints-checked",
    apply: "build",
    transform(code, id) {
      if (!files.has(path(id))) return null;
      if (code.split("export default ").length !== 2) this.error(`published-fingerprints: ${relative(root, path(id))} is no module with one default export`);
      return { code: `import { checkedFile } from ${JSON.stringify(CHECKED)};\n${code.replace("export default ", "const file = ")}\nexport default checkedFile(file);\n`, map: null };
    },
  }];
}
