// @vitest-environment node
// #8040: the website is built without the fingerprint of every source's bytes (content_sha256),
// which its pages only ask for the right form. Our own files keep every one in full, and every
// source line says the same as before.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build, loadConfigFromFile } from "vite";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fingerprint } from "../scripts/lib/provenance.mjs";
import { FINGERPRINT_FILES, publishedFingerprintsPlugin, withCheckedSources, withoutFingerprints } from "../scripts/lib/published-fingerprints.mjs";
import { sourceNotesPlugin } from "../scripts/lib/source-notes.mjs";
import { sourceLineModel } from "../src/lib/sourceLine.js";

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
const source = Object.fromEntries(FINGERPRINT_FILES.map((file) => [file, read(file)]));
const all = FINGERPRINT_FILES.flatMap((file) => records(source[file]));

describe("our own files", () => {
  it.each(FINGERPRINT_FILES)("%s keeps every fingerprint in full", (file) => {
    const found = records(source[file]);
    expect(found.length).toBeGreaterThan(10);
    for (const record of found) {
      expect(record.content_sha256, record.provenance_id).toMatch(/^[0-9a-f]{64}$/);
      // The id is made from the whole record: a fingerprint cut short or changed no longer fits it.
      expect(fingerprint(record), record.source.url).toBe(record.provenance_id);
    }
  });
});

describe("the published files", () => {
  const entry = "\0every-file";
  let code, site;
  beforeAll(async () => {
    const result = await build({ configFile: false, logLevel: "silent", root: process.cwd(),
      build: { write: false, minify: false, rolldownOptions: { input: entry, output: { codeSplitting: false } } },
      plugins: [sourceNotesPlugin(), publishedFingerprintsPlugin(), { name: "entry", resolveId: (id) => (id === entry ? id : null),
        load: (id) => (id === entry ? `import { sourceLineModel } from ${JSON.stringify(resolve("src/lib/sourceLine.js"))};\n${FINGERPRINT_FILES.map((file, index) => `import d${index} from ${JSON.stringify(resolve(file))};`).join("\n")}\nglobalThis.published = { sourceLineModel, files: [${FINGERPRINT_FILES.map((_, index) => `d${index}`)}] };` : null) }] });
    code = [result].flat().flatMap((one) => one.output).map((chunk) => chunk.code ?? "").join("\n");
    // eslint-disable-next-line no-new-func -- the test runs the real handler cut from the source
    new Function(code)();
    site = globalThis.published;
    delete globalThis.published;
  }, 60_000);

  it("carry none of the fingerprints", () => {
    const published = new Set(code.match(/(?<![\w-])[0-9a-f]{64}(?![\w])/g) ?? []);
    expect(all.filter((record) => published.has(record.content_sha256)).map((record) => record.source.url)).toEqual([]);
    expect(code).not.toMatch(/content_sha256"?: ?["'`]/);
    expect(code.length).toBeGreaterThan(1_000_000);
  });

  it("show every source as before, in both languages, with and without its inputs", () => {
    let shown = 0;
    for (const [index, file] of FINGERPRINT_FILES.entries()) {
      const before = records(source[file]), after = records(site.files[index]);
      const inputs = (data) => (data.source_records ?? []).map((row) => row.provenance);
      const [inputsBefore, inputsAfter] = [inputs(source[file]), inputs(site.files[index])];
      expect(after).toHaveLength(before.length);
      for (const [at, record] of before.entries()) for (const lang of ["en", "es"]) for (const [from, to] of [[inputsBefore, inputsAfter], [[], []]]) {
        const line = sourceLineModel(record, { lang, inputs: from });
        expect(site.sourceLineModel({ ...after[at] }, { lang, inputs: to })).toEqual(line);
        if (line) shown += 1;
      }
    }
    expect(shown).toBe(all.length * 4);
  });

  it("change nothing else", () => {
    for (const file of FINGERPRINT_FILES) {
      const put = (value, full) => {
        if (Array.isArray(value)) return value.map((one, index) => put(one, full[index]));
        if (!value || typeof value !== "object") return value;
        return Object.fromEntries(Object.entries(full).map(([key, one]) => [key, key in value ? put(value[key], one) : key === "content_sha256" ? one : undefined]));
      };
      expect(put(withoutFingerprints(source[file]), source[file])).toEqual(source[file]);
    }
  });

  it("ask a record from the server for its own fingerprint, as before", () => {
    const { content_sha256: whole, ...without } = all[0];
    const stranger = { ...without, provenance_id: `prov-${"0".repeat(64)}` };
    expect(site.sourceLineModel({ ...stranger, content_sha256: whole })).not.toBeNull();
    expect(site.sourceLineModel(stranger)).toBeNull();
    for (const wrong of [null, "", 0, true, whole.slice(0, 12), whole.toUpperCase()]) expect(site.sourceLineModel({ ...all[0], content_sha256: wrong }), String(wrong)).toBeNull();
    expect(sourceLineModel(without)).toBeNull();
  });
});

describe("the build step", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(["production", "test"])("is part of the website's own configuration, after the source notes (%s)", async (mode) => {
    vi.stubEnv("VITEST", undefined);
    const { config } = await loadConfigFromFile({ command: "build", mode }, "vite.config.mjs", process.cwd(), "silent");
    const names = config.plugins.flat(3).filter(Boolean).map((plugin) => plugin.name);
    expect(names.filter((name) => /^(?:source-notes|published-fingerprints)/.test(name))).toEqual(["source-notes", "published-fingerprints", "published-fingerprints-checked"]);
  });

  it("covers every data file with fingerprints that the website loads", () => {
    const loaded = new Set();
    for (const file of listed("src", "packages").filter((name) => /\.(?:m?js|jsx|tsx?)$/.test(name))) {
      for (const [, path] of readFileSync(file, "utf8").matchAll(/["'](\.[^"']+\.json)["']/g)) loaded.add(resolve(file, "..", path));
    }
    const carrying = [...loaded].map((file) => file.slice(process.cwd().length + 1)).filter((file) => {
      try { return records(read(file)).some((record) => record.content_sha256); } catch { return false; }
    });
    expect(carrying.sort()).toEqual([...FINGERPRINT_FILES].sort());
  });

  it("stands beside pages that neither show nor compare a fingerprint from these files", () => {
    const readers = listed("src").filter((file) => /\.jsx?$/.test(file) && readFileSync(file, "utf8").includes("content_sha256"));
    // sourceLine: its form. The others: records and files from the server.
    expect(readers.sort()).toEqual(["src/features/knowledge/knowledgeApi.js", "src/lib/memberFilingSource.js", "src/lib/sourceLine.js"]);
  });

  it("stops at a fingerprint cut short or missing, and at a source line it does not know", () => {
    for (const wrong of [undefined, all[0].content_sha256.slice(0, 16)]) expect(() => withoutFingerprints({ provenance: { ...all[0], content_sha256: wrong } })).toThrow("without its whole content_sha256");
    expect(() => withCheckedSources("export {}")).toThrow("published-fingerprints");
  });

  it("belongs to the website's build alone: phones, scripts and tests read our files as they are", () => {
    const users = listed("apps", "packages", "scripts", "src", "workers", "api", "vite.config.mjs").filter((file) => /\.(?:m?js|jsx|tsx?|json)$/.test(file) && readFileSync(file, "utf8").includes("published-fingerprints.mjs"));
    expect(users).toEqual(["vite.config.mjs"]);
    expect(publishedFingerprintsPlugin().every((step) => step.apply === "build")).toBe(true);
  });
});
