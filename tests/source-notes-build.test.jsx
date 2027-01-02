// @vitest-environment node
// #8040: a website build leaves out how a source was taken and checked. What a member can
// see of a source (its name, its title, its link, its date and what it rests on) stays.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, normalize, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { SOURCE_NOTE_FILES, sourceNotesPlugin, withoutSourceNotes } from "../scripts/lib/source-notes.mjs";
import { SourceLine } from "../src/components/SourceLine.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { resolveLocalFilingWindows } from "../src/lib/wageClaimDeadlines.js";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const listed = (...paths) => execFileSync("git", ["ls-files", ...paths], { encoding: "utf8" }).split("\n").filter(Boolean);
function records(value, found = []) {
  if (Array.isArray(value)) for (const item of value) records(item, found);
  else if (value && typeof value === "object") {
    if (typeof value.provenance_id === "string" && value.source) found.push(value);
    for (const item of Object.values(value)) records(item, found);
  }
  return found;
}
// Every place where two values differ, as a path.
function differences(full, kept, path = "", found = []) {
  if (full === kept) return found;
  if (!full || !kept || typeof full !== "object" || typeof kept !== "object" || Array.isArray(full) !== Array.isArray(kept)) { found.push(path); return found; }
  for (const key of new Set([...Object.keys(full), ...Object.keys(kept)])) differences(full[key], kept[key], Array.isArray(full) ? `${path}[]` : `${path}.${key}`, found);
  return found;
}

describe("source notes in a website build", () => {
  it("covers every data file with source records that the website loads", () => {
    const loaded = new Set();
    for (const file of listed("src", "packages").filter((name) => /\.(?:m?js|jsx|tsx?)$/.test(name))) {
      for (const [, path] of readFileSync(file, "utf8").matchAll(/["'](\.[^"']+\.json)["']/g)) loaded.add(normalize(`${dirname(file)}/${path}`));
    }
    const carrying = [...loaded].filter((file) => existsSync(file) && records(read(file)).some((record) => record.extraction || record.reuse));
    expect(carrying.sort()).toEqual([...SOURCE_NOTE_FILES]);
  });

  it.each(SOURCE_NOTE_FILES)("%s: every source a member can see is still there, word for word, in both languages", (file) => {
    const full = read(file);
    const kept = withoutSourceNotes(full);
    const [before, after] = [records(full), records(kept)];
    expect(before.length).toBeGreaterThan(10);
    expect(after).toHaveLength(before.length);
    const inputs = (data) => (data.source_records ?? []).map((row) => row.provenance);
    const [inputsBefore, inputsAfter] = [inputs(full), inputs(kept)];
    const line = (lang, provenance, from) => renderToStaticMarkup(<LanguageProvider lang={lang}><SourceLine provenance={provenance} inputs={from} /></LanguageProvider>);
    let shown = 0;
    for (const [index, record] of before.entries()) {
      for (const lang of ["en", "es"]) {
        const html = line(lang, record, inputsBefore);
        expect(line(lang, after[index], inputsAfter)).toBe(html);
        if (html.includes(`href="${record.source.url.replace(/&/g, "&amp;")}"`)) shown += 1;
      }
    }
    // The comparison is about lines that show a source, not about two that both say it is missing.
    expect(shown).toBe(before.length * 2);
    // Nothing else changed: no rule, no period, no wording, no checksum.
    const changed = new Set(differences(full, kept).map((path) => path.replace(/^.*\.(extraction|reuse|review\.\w+)$/, "$1")));
    expect([...changed].filter((path) => !["extraction", "reuse", "review.note", "review.reviewed_at", "review.reviewer_role"].includes(path))).toEqual([]);
    expect(changed.size).toBeGreaterThan(2);
  });

  it("gives the same filing deadlines for every state", () => {
    const file = "data/reference/labor-rights/filing-jurisdictions.json";
    const [full, kept] = [read(file), withoutSourceNotes(read(file))];
    const windows = (data) => data.jurisdictions.flatMap((place) => ["wage", "discrimination", "retaliation", "safety"].flatMap((kind) =>
      resolveLocalFilingWindows({ kind, jurisdictions: data.jurisdictions, incidentOn: "2026-12-01", state: place.subdivision, retaliationFlagged: true })
        .map(({ provenance, ...window }) => ({ ...window, reviewed: provenance?.review?.status, method: provenance?.capture?.method }))));
    expect(windows(full).length).toBeGreaterThan(100);
    expect(windows(kept)).toEqual(windows(full));
  });

  it("leaves the notes out of the built files, with every link in them, and in our own files", async () => {
    const entry = "\0every-file";
    const result = await build({ configFile: false, logLevel: "silent", root: process.cwd(), build: { write: false, minify: false, rolldownOptions: { input: entry } },
      plugins: [sourceNotesPlugin(), { name: "entry", resolveId: (id) => (id === entry ? id : null),
        load: (id) => (id === entry ? `${SOURCE_NOTE_FILES.map((file, index) => `import d${index} from ${JSON.stringify(resolve(file))};`).join("\n")}\nglobalThis.all = [${SOURCE_NOTE_FILES.map((_, index) => `d${index}`)}];` : null) }] });
    const code = [result].flat().flatMap((one) => one.output).map((chunk) => chunk.code ?? "").join("\n");
    for (const file of SOURCE_NOTE_FILES) for (const record of records(read(file))) if (!code.includes(record.source.url)) throw new Error(`${file} lost ${record.source.url}`);
    for (const note of ["quote_binding", "reviewer_role", "reviewed_at", "owner-authored", "extractor"]) expect(code, note).not.toContain(note);
    for (const file of SOURCE_NOTE_FILES) expect(records(read(file)).every((record) => record.reuse && record.review)).toBe(true);
  });

  it("belongs to the website's build alone: the phones read the files as they are", () => {
    const users = listed("apps", "packages", "scripts", "src", "vite.config.mjs").filter((file) => /\.(?:m?js|jsx|tsx?|json)$/.test(file) && readFileSync(file, "utf8").includes("source-notes.mjs"));
    // published-fingerprints.mjs takes only the list of files, for the same website (#8040).
    expect(users.sort()).toEqual(["scripts/lib/published-fingerprints.mjs", "vite.config.mjs"]);
    expect(sourceNotesPlugin().apply).toBe("build");
  });
});
