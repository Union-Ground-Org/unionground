// OPS-UG-SCHEDULED-PROOF-8040-RUN-46820406701 (#13140): a production build
// keeps in the English catalogue the keys the first-paint code names (and the
// ones no module names), and sends every other key with the later modules that
// name it, so it loads or fails with that module (scripts/lib/deferred-english.mjs).
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Suspense } from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  deferredEnglishPlan,
  deferredEnglishPlugin,
  firstPaintModules,
  joinedKeyEndings,
  keyGroups,
  keyIsNamed,
  moduleKeyRules,
  namedKeyRules,
  wordLists,
} from "../scripts/lib/deferred-english.mjs";
import { addDeferredEnglish, catalogue } from "../src/lib/i18n.js";
import { catalogue as bothLanguages } from "../src/lib/i18n/allLanguages.js";
import { LanguageProvider, ORGANIZATION_LABEL_KEYS, useLang } from "../src/lib/LanguageContext.jsx";
import { ChunkBoundary } from "../src/components/ChunkBoundary.jsx";
import { lazyView } from "../src/lib/lazyView.js";

describe("what first-paint code names", () => {
  it("reads quoted keys, key heads and key tails, and nothing else", () => {
    const rules = namedKeyRules([
      `t("nav.home"); t('auth.signIn'); t(\`app.loading\`);`,
      "t(`notices.${kind}.title`); t(\"cases.\" + status);",
      "t(`${base}.purpose`); label + \".hint\";",
      "const url = `https://${host}/x`; const cls = `${block}__item`; const n = \"1.5\";",
    ].join("\n"));
    expect([...rules.exact].sort()).toEqual(["app.loading", "auth.signIn", "nav.home"]);
    expect([...rules.heads].sort()).toEqual(["cases.", "notices."]);
    expect([...rules.tails].sort()).toEqual([".hint", ".purpose"]);
    expect(keyIsNamed("notices.vote.title", rules)).toBe(true);
    expect(keyIsNamed("pageExplainer.home.purpose", rules)).toBe(true);
    expect(keyIsNamed("cases.open", rules)).toBe(true);
    expect(keyIsNamed("admin.retention.execute", rules)).toBe(false);
  });

  it("reads a key head or tail from a template literal nested inside another (#15017)", () => {
    const rules = namedKeyRules([
      "<p>{item.startsLabel}{timing ? ` · ${t(`admin.eventTiming.${timing}`)}` : null}</p>",
      "const hint = `(${t(`${base}.purpose`)})`;",
    ].join("\n"));
    expect([...rules.heads]).toContain("admin.eventTiming.");
    expect([...rules.tails]).toContain(".purpose");
    expect(keyIsNamed("admin.eventTiming.underWay", rules)).toBe(true);
    expect(keyIsNamed("admin.eventsPastTitle", rules)).toBe(false);
  });

  it("reads a quoted group of keys as every key under it, and one word only where it begins a joined key (#8040)", () => {
    const groups = keyGroups(["unions.queue.status.open", "intakeQueue.title", "forms.open"]);
    expect([...groups].sort()).toEqual(["forms", "intakeQueue", "unions", "unions.queue", "unions.queue.status"]);
    // Handed to a component that joins the rest.
    expect(keyIsNamed("unions.queue.status.open", moduleKeyRules('<Status words="unions.queue.status" />', groups))).toBe(true);
    expect(keyIsNamed("intakeQueue.title", moduleKeyRules('const P = "intakeQueue"; t(`${P}.title`);', groups))).toBe(true);
    // A constant gives the whole key, never every key with the same ending.
    const constant = moduleKeyRules('const P = "unions.queue"; t(`${P}.title`); t(`${P}.status.${kind}`);', groups);
    expect(["unions.queue.title", "unions.queue.status.open", "forms.title"].map((key) => keyIsNamed(key, constant))).toEqual([true, true, false]);
    // The name of a page, a table or a file is not a group of words.
    expect(keyIsNamed("forms.open", moduleKeyRules('openPage("forms"); t(`${other}.title`);', groups))).toBe(false);
  });

  it("reads a one-word group handed to a component in another file, for the keys joined there (#8040)", () => {
    const list = "export const List = ({ prefix, t }) => <p title={t(`${prefix}.title`)}>{t(`${prefix}.kind.${kind}`)}</p>;";
    const groups = keyGroups(["forms.title", "forms.kind.local", "forms.open"]);
    const endings = joinedKeyEndings([list]);
    for (const page of ['<List prefix="forms" t={t} />', "<List prefix={'forms'} />", 'const part = { prefix: "forms" };']) {
      const named = moduleKeyRules(page, groups, endings);
      expect(["forms.title", "forms.kind.local", "forms.open"].map((key) => keyIsNamed(key, named)), page).toEqual([true, true, false]);
    }
    // The same word given to anything else is the name of a page.
    expect(keyIsNamed("forms.title", moduleKeyRules('<Link page="forms" />', groups, endings))).toBe(false);
  });

  it("reads a head that ends inside a word (#8040)", () => {
    const rules = namedKeyRules("t(`tasks.priority${level}`); t('admin.action' + name);");
    expect(["tasks.priorityHigh", "admin.actionCaseTypeAdded", "tasks.title"].map((key) => keyIsNamed(key, rules))).toEqual([true, true, false]);
  });

  it("follows the shell's static imports only", () => {
    const modules = [...firstPaintModules(process.cwd())].map((path) => path.slice(process.cwd().length + 1));
    expect(modules).toEqual(expect.arrayContaining(["src/main.jsx", "src/AppRouter.jsx", "src/App.jsx", "src/lib/LanguageContext.jsx"]));
    // Dialogs.jsx reaches the app only through import(), so it is not first paint.
    expect(modules).not.toContain("src/components/Dialogs.jsx");
  });
});

describe("the build's split of the English area modules", () => {
  it("keeps every first-paint key, defers the rest, and loses none", async () => {
    const plan = await deferredEnglishPlan(process.cwd());
    expect(plan.deferredKeys).toBeGreaterThan(1000);
    expect(plan.keptKeys).toBeGreaterThan(1000);
    const kept = {};
    for (const [file, code] of plan.areaCode) {
      const built = await import(`data:text/javascript,${encodeURIComponent(code)}`);
      const original = await import(pathToFileURL(file).href);
      expect(Object.keys(built).sort(), file).toEqual(Object.keys(original).sort());
      for (const [name, table] of Object.entries(original)) {
        for (const [key, value] of Object.entries(table)) {
          // Every key lands exactly once: kept in its module or deferred, same words.
          expect(Object.hasOwn(built[name], key) !== Object.hasOwn(plan.deferred, key), key).toBe(true);
          expect(built[name][key] ?? plan.deferred[key], key).toBe(value);
        }
        Object.assign(kept, built[name]);
      }
    }
    // The labels an organization can rename are drawn by the shell itself.
    for (const key of ORGANIZATION_LABEL_KEYS) expect(Object.hasOwn(plan.deferred, key), key).toBe(false);
  });

  it("sends each deferred key with the modules that name it, and keeps unnamed keys in the catalogue", async () => {
    const plan = await deferredEnglishPlan(process.cwd());
    const carried = new Set();
    for (const [file, table] of plan.moduleStrings) {
      const rules = moduleKeyRules(readFileSync(file, "utf8"), plan.groups, plan.endings);
      for (const [key, value] of Object.entries(table)) {
        expect(keyIsNamed(key, rules), `${file} ${key}`).toBe(true);
        expect(value).toBe(plan.deferred[key]);
        carried.add(key);
      }
    }
    // Every deferred key is carried by a module; none waits in a file of its own.
    expect([...carried].sort()).toEqual(Object.keys(plan.deferred).sort());
    expect([...plan.moduleStrings.keys()].map((file) => file.slice(process.cwd().length + 1))).not.toContain("src/App.jsx");
  });

  it("splits the word lists the catalogue alone reads, and loses no word of them (#8040)", async () => {
    const plan = await deferredEnglishPlan(process.cwd());
    const { split, whole } = await wordLists(process.cwd());
    expect([...plan.listCode.keys()]).toEqual(split.map(({ file }) => file));
    for (const { file, name, en } of split) {
      const built = (await import(`data:text/javascript,${encodeURIComponent(plan.listCode.get(file))}`))[name];
      for (const [key, value] of Object.entries(en)) {
        expect(Object.hasOwn(built.en, key) !== Object.hasOwn(plan.deferred, key), key).toBe(true);
        expect(built.en[key] ?? plan.deferred[key], key).toBe(value);
      }
    }
    // The union catalog is the largest list by far; a module that read it
    // directly again would bring all of it back into every first load.
    expect(split.map(({ name }) => name)).toEqual(expect.arrayContaining(["chapterAccessCatalogue", "altShellCatalogue"]));
    // A list with a reader of its own stays whole: nothing says which words that reader asks for.
    for (const { name, readBy, en } of whole) {
      expect(readBy.length, name).toBeGreaterThan(0);
      for (const key of Object.keys(en)) expect(Object.hasOwn(plan.deferred, key), key).toBe(false);
    }
  });

  it("has the Spanish of every deferred word in the Spanish file", async () => {
    const plan = await deferredEnglishPlan(process.cwd());
    expect(Object.keys(plan.deferred).filter((key) => !Object.hasOwn(bothLanguages.es, key))).toEqual([]);
  });

  it("gives the Events desk card its timing words with its own chunk (#15017)", async () => {
    const plan = await deferredEnglishPlan(process.cwd());
    const card = plan.moduleStrings.get(resolve("src/components/EventAuthoringCard.jsx")) ?? {};
    for (const timing of ["underWay", "started", "ended"]) {
      const key = `admin.eventTiming.${timing}`;
      // Kept in the catalogue, or carried by the card that draws it.
      expect(!Object.hasOwn(plan.deferred, key) || Object.hasOwn(card, key), key).toBe(true);
    }
  });

  // Each of these joins its key from a variable, so only its ending, or a
  // literal elsewhere in the file, says which words it reads. Before, they
  // left with other screens and these showed the raw key.
  it.each([
    ["src/components/CaseworkOperationsPanel.jsx", ["caseMacros.alert.deadline", "caseMacros.alert.custom", "caseMacros.severity.info", "caseMacros.severity.critical"]],
    ["src/views/MessagesView.jsx", ["linkedMessage.loading", "linkedMessage.unavailable", "linkedMessage.failed", "linkedMessage.notRecent", "linkedSource.loading", "linkedSource.unavailable"]],
    ["src/views/ProductHubView.jsx", ["linkedSource.loading", "linkedSource.unavailable", "hub.organize.olderThread.loading", "hub.organize.olderThread.unavailable"]],
    ["src/features/pageExplainers/ReportProblem.jsx", ["problemReport.errors.unavailable", "problemReport.errors.organization"]],
  ])("gives %s every word it joins from a variable", async (file, keys) => {
    const plan = await deferredEnglishPlan(process.cwd());
    const carried = plan.moduleStrings.get(resolve(file)) ?? {};
    expect(keys.filter((key) => !Object.hasOwn(catalogue.en, key))).toEqual([]);
    expect(keys.filter((key) => Object.hasOwn(plan.deferred, key) && !Object.hasOwn(carried, key))).toEqual([]);
  });

  // The build leaves only part of an English area module whole. A file that
  // reads one directly works in development and in every test, and loses its
  // words on the website: Export packet failed for every English reader.
  it("lets nothing but the catalogue read the English area modules", () => {
    const readers = readdirSync(resolve("src"), { recursive: true })
      .map((name) => `src/${name}`)
      .filter((file) => /\.(?:m?js|jsx|ts|tsx)$/.test(file) && !file.startsWith("src/lib/i18n/"))
      .filter((file) => /["'`][^"'`\n]*i18n\/locales\/en\//.test(readFileSync(resolve(file), "utf8")));
    expect(readers).toEqual(["src/lib/i18n.js"]);
  });

  it("is wired into builds, and leaves the dev server and the tests the whole catalogue", async () => {
    expect(readFileSync(resolve("vite.config.mjs"), "utf8")).toContain("deferredEnglishPlugin(),");
    const plugin = deferredEnglishPlugin();
    plugin.configResolved({ command: "serve" });
    await plugin.buildStart();
    expect(plugin.load("\0virtual:ug-english/0")).toContain("addDeferredEnglish({})");
    expect(plugin.transform("export const x = {};", resolve("src/lib/i18n/locales/en/admin.js"))).toBeNull();
  });
});

describe("a later screen's English words", () => {
  const added = [];
  afterEach(() => { for (const key of added.splice(0)) delete catalogue.en[key]; });

  it("add only missing keys", () => {
    const key = "c881Test.deferred.label";
    added.push(key);
    const kept = catalogue.en["nav.home"];
    expect(addDeferredEnglish({ [key]: "Deferred words", "nav.home": "Not this" })).toBe(1);
    expect(catalogue.en[key]).toBe("Deferred words");
    expect(catalogue.en["nav.home"]).toBe(kept);
    expect(addDeferredEnglish({ [key]: "Again" })).toBe(0);
  });

  // #13418: the words are part of the screen's own chunk, so a
  // failed first fetch is the chunk's failure: lazyView fetches again, and the
  // screen renders with its words, never with raw keys.
  const screenChunk = (key, words, failures) => {
    let calls = 0;
    const load = () => {
      calls += 1;
      if (calls <= failures) return Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
      addDeferredEnglish({ [key]: words }); // what the build's injected import does
      return Promise.resolve({ default: function Screen() { const { t } = useLang(); return <p>{t(key)}</p>; } });
    };
    return { load, calls: () => calls };
  };

  it("render with their words after a failed first fetch", async () => {
    const key = "c881Test.deferred.retry";
    added.push(key);
    const chunk = screenChunk(key, "Desk words", 1);
    const Screen = lazyView(chunk.load);
    render(<LanguageProvider lang="en"><ChunkBoundary fallback={() => <p role="alert">Load failed</p>}>
      <Suspense fallback={<p role="status">Loading</p>}><Screen /></Suspense>
    </ChunkBoundary></LanguageProvider>);
    expect(await screen.findByText("Desk words", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText(key)).toBeNull();
    expect(chunk.calls()).toBe(2);
  });

  it("reach the chunk boundary, not a screen of raw keys, when the fetch keeps failing", async () => {
    const key = "c881Test.deferred.lost";
    added.push(key);
    const chunk = screenChunk(key, "Never shown", 2);
    const Screen = lazyView(chunk.load);
    render(<LanguageProvider lang="en"><ChunkBoundary fallback={() => <p role="alert">Load failed</p>}>
      <Suspense fallback={<p role="status">Loading</p>}><Screen /></Suspense>
    </ChunkBoundary></LanguageProvider>);
    expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toHaveTextContent("Load failed");
    expect(screen.queryByText(key)).toBeNull();
  });
});
