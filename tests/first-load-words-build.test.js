// @vitest-environment node

// #8040: the words of a page that is not open travel with that page. This
// compiles real pages as the website is compiled and reads the finished files:
// every word a file can ask for is in that file or in one loaded before it, in
// English and in Spanish. The same check stops every production build
// (deferredEnglishPlugin in scripts/lib/deferred-english.mjs).
import { resolve } from "node:path";
import { build } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appCodeSplitting, catalogueChunkGuardPlugin } from "../scripts/lib/app-chunks.mjs";
import { deferredEnglishPlugin, wordsMissingFromBuild } from "../scripts/lib/deferred-english.mjs";

const PAGES = ["src/views/PayToolsView.jsx", "src/views/IntegrationsView.jsx",
  "src/features/chapterAccess/ChapterAccessPanel.jsx", "src/views/OperationsHealthView.jsx"];

async function compile(words = deferredEnglishPlugin()) {
  const pages = PAGES.map((page) => `() => import(${JSON.stringify(resolve(page))})`).join(", ");
  const entry = `export { loadLanguage, t } from ${JSON.stringify(resolve("src/lib/i18n.js"))};\nexport const pages = [${pages}];`;
  // The split runs in a build only, never under the test runner's own flag.
  vi.stubEnv("VITEST", undefined);
  const { output } = await build({
    configFile: false,
    envFile: false,
    logLevel: "silent",
    plugins: [
      { name: "pages", resolveId: (id) => (id === "pages" ? id : null), load: (id) => (id === "pages" ? entry : null) },
      catalogueChunkGuardPlugin(),
      words,
    ],
    build: {
      write: false,
      rolldownOptions: { input: "pages", preserveEntrySignatures: "allow-extension", external: (id) => /^(?:react|react-dom|lucide-react|@supabase\/)/.test(id), output: { codeSplitting: appCodeSplitting } },
    },
  });
  return output.filter((file) => file.type === "chunk");
}

afterEach(() => vi.unstubAllEnvs());

describe("the words of a finished build", () => {
  it("arrive with the page that asks for them, and stay out of the file every page loads", async () => {
    const chunks = await compile();
    const first = chunks.find((chunk) => chunk.name === "i18n-en");
    for (const words of ['"pay.leaveCalculator"', '"operations.retryError"']) expect(first.code).not.toContain(words);
    const page = chunks.find((chunk) => Object.keys(chunk.modules).some((id) => id.endsWith("/PayToolsView.jsx")));
    expect(page.code).toContain('"pay.leaveCalculator"');
  }, 120_000);

  it("stop the build when a page's words are left out", async () => {
    const words = deferredEnglishPlugin();
    const load = words.load;
    words.load = (id) => { const code = load(id); return code?.includes('"pay.leaveCalculator"') ? "export {};" : code; };
    await expect(compile(words)).rejects.toThrow(/words would show as raw keys, for example .*pay\./);
  }, 120_000);
});

describe("the check on finished files", () => {
  const keys = ["unions.title", "unions.kind.local", "nav.home"];
  const file = (fileName, code, imports = [], more = {}) => ({ fileName, code, imports, isEntry: false, spanish: false, ...more });
  const entry = file("entry.js", 'a({"nav.home":"Home"})', [], { isEntry: true });
  const spanish = (words) => file("es.js", words, [], { spanish: true });
  const all = 'e={"nav.home":"Inicio","unions.title":"Sindicatos","unions.kind.local":"Local"}';

  it("accepts words in the file itself, in one it imports, and in the first load", () => {
    const words = file("words.js", 'a({"unions.kind.local":"Local"})');
    const page = file("page.js", 'a({"unions.title":"Unions"});t("nav.home");t(`unions.title`);t(`unions.kind.${k}`)', ["words.js"]);
    expect(wordsMissingFromBuild([entry, words, page, spanish(all)], keys)).toEqual([]);
  });

  it("names a word only another page brings, and one Spanish lacks", () => {
    const other = file("other.js", 'a({"unions.title":"Unions"})');
    const page = file("page.js", 't("unions.title")', ["entry.js"]);
    expect(wordsMissingFromBuild([entry, other, page, spanish(all)], keys)).toEqual(["page.js: unions.title"]);
    expect(wordsMissingFromBuild([entry, page, { ...other, fileName: "page2.js" }, spanish('e={"nav.home":"Inicio"}')], keys))
      .toEqual(["page.js: unions.title", "Spanish for page.js: unions.title"]);
  });

  it("ignores minified parameter collisions and still checks source-needed keys", () => {
    // Minification can reuse the same short parameter name (t = "unions" in one
    // function and `${t}.kind` in another) without the chunk asking for unions.*.
    const minified = file("signals.js", 'function a(t="unions"){return t}function b(t){return`${t}.title`}', ["entry.js"]);
    expect(wordsMissingFromBuild([entry, minified, spanish(all)], keys)).toEqual([]);
    const missingNeeded = file("needed.js", "export const x = 1;", ["entry.js"], { needed: ["unions.title"] });
    expect(wordsMissingFromBuild([entry, missingNeeded, spanish(all)], keys)).toEqual(["needed.js: unions.title"]);
  });
});
