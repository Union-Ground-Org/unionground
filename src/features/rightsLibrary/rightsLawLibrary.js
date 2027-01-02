// REQ-UG-RIGHTS-LAW-LIBRARY-20261012: loading and shaping the
// reference library in data/reference/labor-rights/. Each file is its own lazy
// chunk: agencies.json (agencies, deadlines, situations, rights to know) loads
// when the switch is on and the Rights page opens; documents.json (agency
// pages and the guides, the larger file) loads only when the member opens an
// agency's pages or the guides. Every record in them is validated where
// node:crypto exists: by scripts/build-rights-law-library.mjs when they are
// written, by npm run verify:conventions (data/reference/ rule) and by
// tests/rights-law-library-data.test.js. In the browser a file of the wrong
// shape is refused, and SourceLine says "source record missing" for any row
// whose record it cannot show.

export const RIGHTS_LIBRARY_SWITCH = "features.rights.law_library";
export const WHERE_TO_FILE_SWITCH = "features.rights.where_to_file";

export const WHERE_TO_FILE_CATEGORIES = Object.freeze([
  "wages",
  "retaliation",
  "discrimination",
  "safety",
  "lawyer_referral",
]);

export function rightsLibraryEnabled(configuration) {
  return configuration?.switches?.[RIGHTS_LIBRARY_SWITCH] === true;
}

// Like the pay and proof cards, for organizations in the United States only:
// every agency, law and deadline in the directory is a United States one.
export function whereToFileEnabled(configuration) {
  return configuration?.switches?.[WHERE_TO_FILE_SWITCH] === true && configuration?.regionalFormats?.country === "US";
}

export function whereToFileCategoryForContext(value) {
  const text = String(value || "").toLowerCase();
  if (!text) return null;
  if (/\bequal[\s-]+pay\b/.test(text)) return "discrimination";
  if (/\b(?:wages?|pay(?:check|roll|ment|ing|day|s)?|unpaid|overtime|deduct(?:ion|ions|ed|ing)?|tips?|tipped|salary|salaries|hours?|misclassif(?:y|ied|ication)|1099)\b/.test(text)) return "wages";
  if (/\b(?:safety|osha|hazards?|injur(?:y|ies|ed)|ppe|unsafe|violence)\b/.test(text)) return "safety";
  if (/\b(?:discriminat\w*|harass\w*|accommodat\w*|pregnan\w*|disabilit\w*|civil[\s-]+rights?)\b/.test(text)) return "discrimination";
  if (/\b(?:retaliat\w*|shut[\s-]*off|deactivat\w*|legal[\s-]+threats?|whistleblow\w*|weingarten|section[\s-]*7|disciplin\w*|terminat\w*|fir(?:e|ed|ing)|ulp|pip|loudermill)\b/.test(text)) return "retaliation";
  return null;
}

// A case's type decides the topic; its title only when the type names none
// ("Other" titled "Unpaid overtime").
export function whereToFileCategoryForCase({ type = null, title = null } = {}) {
  return whereToFileCategoryForContext(type) ?? whereToFileCategoryForContext(title);
}

export function whereToFilePath({ category = null } = {}) {
  const params = new URLSearchParams({ section: "where-to-file" });
  if (category && WHERE_TO_FILE_CATEGORIES.includes(category)) params.set("category", category);
  return `/m/rights?${params.toString()}`;
}

export function resolveRouteProvenance(route, agencyById) {
  if (route?.provenance) return route.provenance;
  const primary = route?.agency_id ? agencyById?.get(route.agency_id) : null;
  if (primary?.provenance) return primary.provenance;
  const federal = route?.federal_agency_id ? agencyById?.get(route.federal_agency_id) : null;
  return federal?.provenance ?? null;
}

// A court period read in another text than the agency's window credits that
// text too: one of the file's source records, or an agency's own deadline.
export function courtActionProvenance(route, routeProvenance, file) {
  const id = route?.court_action?.provenance_id;
  if (!id || id === routeProvenance?.provenance_id) return null;
  const rows = [...(file?.source_records ?? []), ...whereToFileAgencies(file).flatMap((agency) => agency.deadlines ?? [])];
  return rows.find((row) => row?.provenance?.provenance_id === id)?.provenance ?? null;
}

export { formatFilingPeriod } from "../../lib/i18n/filingPeriod.js";

export function whereToFileAgencies(file) {
  return [
    ...(Array.isArray(file?.agencies) ? file.agencies : []),
    ...(Array.isArray(file?.referral_agencies) ? file.referral_agencies : []),
  ];
}

// The Spanish wording is a file of its own. English readers never wait for it,
// and without it the directory opens in English, marked as English; the next
// visit asks for it again.
async function loadAgencyFile(lang) {
  const [agencies, spanish] = await Promise.all([
    import("../../../data/reference/labor-rights/agencies.json"),
    lang === "es" ? import("./whereToFileSpanish.json").catch(() => null) : null, // swallow-ok: English, marked as English
  ]);
  return { ...assertAgencies(agencies.default), spanish: spanish?.default.phrases ?? {} };
}

export async function loadWhereToFileDirectory(lang = "en") {
  const validated = await loadAgencyFile(lang);
  if (!Array.isArray(validated.referral_routes) || !Array.isArray(validated.referral_agencies)) {
    throw new Error("rights library refused: missing referral routes in agencies file");
  }
  return validated;
}

// A card's own wording (how to file, a deadline's start and longer wording, a
// citation with words in it) in the reader's language. The Spanish is keyed by
// the exact English, so a changed phrase never keeps an old translation; the
// directory test refuses one without Spanish. English stays marked as English.
export function whereToFileWords(text, lang, file) {
  const spanish = lang === "es" ? file?.spanish?.[text] : null;
  return spanish ? { text: spanish, lang: "es" } : { text, lang: "en" };
}

const RIGHTS_LIBRARY_SCHEMA = "union-ground/rights-law-library/v1";
const FILING_JURISDICTIONS_SCHEMA = "union-ground/filing-jurisdictions/v1";

export function assertAgencies(agencies) {
  const lists = [agencies?.agencies, agencies?.scenarios, agencies?.concepts, agencies?.excluded, agencies?.source_records];
  if (agencies?.schema !== RIGHTS_LIBRARY_SCHEMA || !lists.every(Array.isArray)) {
    throw new Error("rights library refused: unexpected agencies file shape");
  }
  return agencies;
}

export function assertDocuments(documents) {
  if (documents?.schema !== RIGHTS_LIBRARY_SCHEMA || !Array.isArray(documents?.documents) || !Array.isArray(documents?.source_records)) {
    throw new Error("rights library refused: unexpected documents file shape");
  }
  return documents;
}

export async function loadRightsLawAgencies(lang = "en") {
  const [agencies, filing] = await Promise.all([
    loadAgencyFile(lang),
    import("../../../data/reference/labor-rights/filing-jurisdictions.json"),
  ]);
  if (filing.default?.schema !== FILING_JURISDICTIONS_SCHEMA || !Array.isArray(filing.default.jurisdictions)) {
    throw new Error("rights library refused: unexpected filing jurisdiction file shape");
  }
  return { ...agencies, filingJurisdictions: filing.default.jurisdictions };
}

export async function loadRightsLawDocuments() {
  const documents = await import("../../../data/reference/labor-rights/documents.json");
  return assertDocuments(documents.default);
}

// REQ-UG-RIGHTS-LIBRARY-FEDERAL-TEXT-TO-OFFICIAL-LINKS-20261110: the
// federal acts and regulation parts are one line each (name, citation and a
// link to the official text) in data/reference/labor-rights/federal-law/ and
// federal-regulations/. Each index loads when the member opens the federal law
// section; the library no longer carries the text itself.
export function assertFederalIndex(index) {
  if (index?.schema !== RIGHTS_LIBRARY_SCHEMA || !Array.isArray(index?.acts) || !Array.isArray(index?.source_records)) {
    throw new Error("rights library refused: unexpected federal law index shape");
  }
  return index;
}

export async function loadFederalLawIndex() {
  const index = await import("../../../data/reference/labor-rights/federal-law/index.json");
  return assertFederalIndex(index.default);
}

export function assertRegulationsIndex(index) {
  if (index?.schema !== RIGHTS_LIBRARY_SCHEMA || !Array.isArray(index?.parts) || !Array.isArray(index?.source_records)) {
    throw new Error("rights library refused: unexpected federal regulations index shape");
  }
  return index;
}

export async function loadRegulationsIndex() {
  const index = await import("../../../data/reference/labor-rights/federal-regulations/index.json");
  return assertRegulationsIndex(index.default);
}

// The full records a file carries, for SourceLine's inputs list.
export function recordsOf(...files) {
  return files.flatMap((file) => (Array.isArray(file?.source_records) ? file.source_records : [])).map((row) => row.provenance);
}

// The public markdown sanitizer caps its input; split long pages at headings
// (or blank lines when one section alone is too long) so nothing is cut.
// An agency page sometimes splits a mailbox into two links, one of them an
// https URL whose path is the address (mass.gov's DLS accident page). The
// excerpt stays verbatim in the data; such a link renders as its plain label,
// and the agency card's verified contacts carry the real mailbox.
const MAILBOX_URL_LINK = /\[([^\]]*)\]\((https:\/\/[^)\s]*(?:%40|@)[^)\s]*)\)/giu;

export function demoteMailboxLinks(markdown) {
  return String(markdown ?? "").replace(MAILBOX_URL_LINK, "$1");
}

export function splitMarkdown(markdown, limit = 40_000) {
  const parts = [];
  let current = "";
  for (const block of String(markdown || "").split(/\n(?=#{1,6}\s)|\n{2,}/)) {
    if (current && current.length + block.length + 2 > limit) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${block}` : block;
  }
  if (current) parts.push(current);
  return parts;
}

// The public markdown sanitizer knows no tables, numbered lists or titled
// links, and the guides and agency captures use all three. Pull pipe tables out
// as rows of cells and numbered steps out as numbered items so the view renders them as
// tables and ordered lists, and drop link titles so the sanitizer sees a plain
// link. A lone pipe line is not a table and stays prose.
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const STEP = /^\s*(\d+)[.)]\s+(\S.*)$/;
const TABLE_RULE = /^\s*\|[\s:|-]+\|\s*$/;

export function markdownBlocks(markdown) {
  const text = String(markdown || "").replace(/(\]\(https:\/\/[^)\s]+)\s+"[^"]*"\)/g, "$1)");
  const blocks = [];
  let prose = [];
  let table = [];
  let steps = [];
  const flushSteps = () => {
    if (steps.length) blocks.push({ kind: "ordered", items: steps });
    steps = [];
  };
  const flushProse = () => {
    if (prose.length) blocks.push({ kind: "markdown", text: prose.join("\n") });
    prose = [];
  };
  const flushTable = () => {
    const rows = table.filter((line) => !TABLE_RULE.test(line)).map((line) => line.trim().slice(1, -1).split("|").map((cell) => cell.trim()));
    if (rows.length > 1) {
      flushProse();
      blocks.push({ kind: "table", rows });
    } else prose.push(...table);
    table = [];
  };
  for (const line of text.split("\n")) {
    if (TABLE_ROW.test(line)) {
      flushSteps();
      table.push(line);
      continue;
    }
    if (table.length) flushTable();
    const step = STEP.exec(line);
    if (step) {
      flushProse();
      // Keep the source number: steps split by bullets continue, not restart.
      steps.push({ number: Number(step[1]), text: step[2] });
      continue;
    }
    // A blank line between numbered steps keeps one list.
    if (steps.length && !line.trim()) continue;
    flushSteps();
    prose.push(line);
  }
  if (table.length) flushTable();
  flushSteps();
  flushProse();
  return blocks;
}
