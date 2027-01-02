import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// OPS-UG-SCHEDULED-PROOF-8040-RUN-46820406701 (#13140): the English
// catalogue chunk is fetched before first paint on every route, and most of
// it is words only lazily loaded screens read. In a production build this
// plugin keeps in each English area module (src/lib/i18n/locales/en/*.js), and
// in each word list the catalogue spreads (src/lib/i18n/<name>.js, see
// wordLists), only the keys the first-paint code can name. Every other key travels with the
// modules outside first paint that name it: the build prepends to each such
// module an import that registers its words before its code runs, so a lazy
// screen's chunk carries its own words, and they load or fail with it (the
// chunk retry and ChunkBoundary cover them like any other chunk). The few keys
// no module names (built from data, or named outside src/), or that modules
// name by their ending alone, stay in the catalogue. Nothing is fetched on its
// own, so there is no strings fetch that can fail apart from the screen that
// reads it (#13418).
// Development, the dev server and the tests keep the whole catalogue and
// inject nothing.
//
// "First-paint code" is the static import graph of the shell: src/main.jsx,
// src/AppRouter.jsx and src/App.jsx (the member shell is preloaded on every
// route that renders it). A key counts as named there when a module of that
// graph contains it as a quoted literal, or builds it from a literal head
// (`notices.${kind}`, "notices." + kind) or a literal tail (`${base}.purpose`).
// That is deliberately generous: a key kept eager only costs bytes, a key
// deferred by mistake shows as a raw key until the deferred chunk arrives.

export const FIRST_PAINT_ENTRIES = Object.freeze(["src/main.jsx", "src/AppRouter.jsx", "src/App.jsx"]);
const AREA_DIRECTORY = "src/lib/i18n/locales/en";
const LIST_DIRECTORY = "src/lib/i18n";
const CATALOGUE_MODULE = "src/lib/i18n.js";
// Registers both languages for Node and the tests; never in a web build.
const SPANISH_MODULE = "/src/lib/i18n/es.js";
const NODE_CATALOGUE = "src/lib/i18n/allLanguages.js";
const EXTENSIONS = ["", ".js", ".jsx", ".mjs", ".ts", ".tsx", ".json", "/index.js", "/index.jsx"];
export const STATIC_IMPORT = /(?:^|[;\n}])\s*(?:import|export)\s+(?:[^'"`;]*?\sfrom\s+)?["']([^"']+)["']/g;
const KEY_SHAPE = "[A-Za-z][\\w-]*(?:\\.[\\w-]+)+";
// A head may end inside a word: `tasks.priority${level}` reads tasks.priorityHigh.
const HEAD_SHAPE = /^[A-Za-z][\w-]*\.(?:[\w-]+\.)*[\w-]*$/;
const TAIL_SHAPE = /^\.[\w-]+(?:\.[\w-]+)*$/;

export function resolveImport(from, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = resolve(dirname(from), specifier.split("?")[0]);
  for (const extension of EXTENSIONS) {
    const path = base + extension;
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return null;
}

// The static (never dynamic) import closure of the entries, as absolute paths.
export function firstPaintModules(root, entries = FIRST_PAINT_ENTRIES) {
  const seen = new Set();
  const stack = entries.map((entry) => resolve(root, entry));
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.(?:m?js|jsx|ts|tsx)$/.test(file)) continue;
    for (const match of readFileSync(file, "utf8").matchAll(STATIC_IMPORT)) {
      const target = resolveImport(file, match[1]);
      if (target) stack.push(target);
    }
  }
  return seen;
}

// What one module's source can name: exact keys, key heads and key tails.
export function namedKeyRules(code, rules = { exact: new Set(), heads: new Set(), tails: new Set() }) {
  for (const match of code.matchAll(new RegExp(`(["'\`])(${KEY_SHAPE})\\1`, "g"))) rules.exact.add(match[2]);
  for (const match of code.matchAll(/`([^`]*?\$\{[^`]*)`/g)) {
    const body = match[1];
    const head = body.slice(0, body.indexOf("${"));
    const tail = body.slice(body.lastIndexOf("}") + 1);
    if (HEAD_SHAPE.test(head)) rules.heads.add(head);
    else if (head === "" && TAIL_SHAPE.test(tail)) rules.tails.add(tail);
  }
  // A template literal inside another's ${...} (` · ${t(`admin.eventTiming.${timing}`)}`)
  // is cut at its own backticks above, so its head or tail is read on its own.
  // Missing one deferred "Under way" to a chunk that loads later, and the Events
  // desk showed the raw key admin.eventTiming.underWay until it did (#15017).
  for (const match of code.matchAll(/`([A-Za-z][\w-]*\.(?:[\w-]+\.)*[\w-]*)\$\{/g)) rules.heads.add(match[1]);
  for (const match of code.matchAll(/`\$\{[^`{}]*\}(\.[\w-]+(?:\.[\w-]+)*)`/g)) rules.tails.add(match[1]);
  for (const match of code.matchAll(/(["'])([A-Za-z][\w-]*\.(?:[\w-]+\.)*[\w-]*)\1\s*\+/g)) rules.heads.add(match[2]);
  for (const match of code.matchAll(/\+\s*(["'])(\.[\w-]+(?:\.[\w-]+)*)\1/g)) rules.tails.add(match[2]);
  // A key joined from two variables (`${prefix}.${token}`) names its head
  // elsewhere in the module, as a plain literal ("caseMacros.alert"): the
  // Steward's case tools showed that raw key when only another screen's chunk
  // carried its words.
  if (/`\$\{[^`{}]*\}\.\$\{/.test(code)) for (const key of [...rules.exact]) rules.heads.add(`${key}.`);
  return rules;
}

export function keyIsNamed(key, rules) {
  if (rules.exact.has(key)) return true;
  for (const head of rules.heads) if (key.startsWith(head)) return true;
  for (const tail of rules.tails) if (key.endsWith(tail)) return true;
  return false;
}

// The beginnings of the catalogue's keys: "unions.queue.status.open" gives
// "unions", "unions.queue" and "unions.queue.status".
export function keyGroups(keys) {
  const groups = new Set();
  for (const key of keys) for (let at = key.indexOf("."); at > 0; at = key.indexOf(".", at + 1)) groups.add(key.slice(0, at));
  return groups;
}

// `${P}.title` with const P = "unions.queue" is "unions.queue.title". Read by
// its ending alone it brought every ".title" of the catalogue with it. Only a
// name in capitals: that one is a constant of the module, never a parameter.
function withConstants(code) {
  for (const [, name, , value] of code.matchAll(/\bconst ([A-Z][A-Z0-9_]*) = (["'`])([\w.-]+)\2/g)) code = code.replaceAll(`\${${name}}`, value);
  return code;
}

// What follows the variable of a joined key, by the variable's name:
// `${prefix}.title` and `${prefix}.is.${kind}` give prefix: ".title", ".is.".
// Three names are left out, because what they are given is never a group of
// words: `key` is React's own (a component cannot read it) or the id of an
// entry, `role` is a hat, which staffGuides.js joins into the id of a guide, and
// `group` is the menu group of a page (workspacePages.js).
const NOT_A_GROUP = new Set(["key", "role", "group"]);
export function joinedKeyEndings(sources) {
  const endings = new Map();
  for (const code of sources) {
    for (const [, name, ending, more] of code.matchAll(/`\$\{([A-Za-z_]\w*)\}(\.[\w.-]*)(\$\{|`)/g)) {
      if (NOT_A_GROUP.has(name)) continue;
      if (!endings.has(name)) endings.set(name, new Map());
      endings.get(name).set(ending, more === "${" || endings.get(name).get(ending) === true);
    }
  }
  return endings;
}

// namedKeyRules, and the groups of keys a module names as a whole. A quoted
// "unions.queue" is the first half of a key joined here or in the component it
// is handed to, so every key under it counts as named. A group of one word
// ("forms") is also the name of a page, a table or a file: it counts only when
// it is given to the variable of a joined key, here or in another module
// (P = "intakeQueue", prefix="forms", { prefix: "forms" }), and then for the
// keys that variable is joined to. `endings` are those of every module under src/.
export function moduleKeyRules(source, groups, endings = joinedKeyEndings([source])) {
  const code = withConstants(source);
  const rules = namedKeyRules(code);
  for (const key of rules.exact) if (groups.has(key)) rules.heads.add(`${key}.`);
  for (const [, name, , word] of code.matchAll(/\b([A-Za-z_]\w*)\s*[=:]\s*\{?\s*(["'`])([A-Za-z][\w-]*)\2/g)) {
    if (!endings.has(name) || !groups.has(word)) continue;
    for (const [ending, more] of endings.get(name)) (more ? rules.heads : rules.exact).add(word + ending);
  }
  return rules;
}

function firstPaintRules(root, groups, split, endings) {
  const rules = { exact: new Set(), heads: new Set(), tails: new Set() };
  const words = resolve(root, LIST_DIRECTORY, "locales");
  for (const file of firstPaintModules(root)) {
    if (file.startsWith(`${words}/`) || split.has(file)) continue; // the words themselves name every key
    const own = moduleKeyRules(readFileSync(file, "utf8"), groups, endings);
    for (const kind of ["exact", "heads", "tails"]) for (const value of own[kind]) rules[kind].add(value);
  }
  return rules;
}

const importedNames = (code) => [...code.matchAll(/^import \{([^}]+)\} from "\.\/i18n\/([\w-]+)\.js";/gm)]
  .flatMap(([, names, module]) => names.split(",").map((name) => ({ module, name: name.trim() })));

// The word lists beside the area modules that the catalogue spreads
// (`...unionCatalogCatalogue.en`). A list is split only when the catalogue is
// its one reader. A module that reads a list itself finds only the words left
// in it, and nothing says which it asks for, so such a list stays whole and
// `whole` names its readers.
export async function wordLists(root = process.cwd()) {
  const catalogue = readFileSync(resolve(root, CATALOGUE_MODULE), "utf8");
  const spread = importedNames(catalogue).filter(({ name }) => new RegExp(`\\.\\.\\.${name}\\.en\\b`).test(catalogue));
  const readers = new Map();
  for (const file of sourceModules(root)) {
    if ([CATALOGUE_MODULE, NODE_CATALOGUE].some((name) => file === resolve(root, name))) continue;
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const target = resolveImport(file, specifier);
      if (target) readers.set(target, [...(readers.get(target) ?? []), file]);
    }
  }
  const split = [], whole = [];
  for (const { module, name } of spread) {
    const file = resolve(root, LIST_DIRECTORY, `${module}.js`);
    const { [name]: list } = await import(pathToFileURL(file).href);
    const readBy = readers.get(file) ?? [];
    if (readBy.length || !isStringTable(list?.en)) whole.push({ file, name, readBy, en: list?.en ?? {} });
    else split.push({ file, name, en: list.en });
  }
  return { split, whole };
}

const isStringTable = (value) => value && typeof value === "object" && !Array.isArray(value)
  && Object.values(value).every((entry) => typeof entry === "string");

// The split, from the English area modules as Node evaluates them. A key
// stays in its area module when the first-paint code names it or when no
// later module does; otherwise it travels with every later module naming it.
// An ending alone (`${base}.loading`) does not say which key a module reads:
// a key named in no other way stays too, or it would leave with the wrong
// screens and reach its own as a raw key.
export async function deferredEnglishPlan(root = process.cwd()) {
  const { split, whole } = await wordLists(root);
  const directory = resolve(root, AREA_DIRECTORY);
  const areas = [];
  const candidates = {};
  for (const name of readdirSync(directory).filter((file) => file.endsWith(".js")).sort()) {
    const file = join(directory, name);
    const module = await import(pathToFileURL(file).href);
    const exports = Object.entries(module);
    if (!exports.length || !exports.every(([, value]) => isStringTable(value))) continue; // left whole
    areas.push({ file, name, exports });
  }
  const tables = [...areas.flatMap(({ exports }) => exports.map(([, table]) => table)), ...split.map(({ en }) => en)];
  const groups = keyGroups(tables.flatMap((table) => Object.keys(table)));
  const endings = joinedKeyEndings(sourceModules(root).map((file) => readFileSync(file, "utf8")));
  const rules = firstPaintRules(root, groups, new Set(split.map(({ file }) => file)), endings);
  for (const table of tables) for (const [key, value] of Object.entries(table)) if (!keyIsNamed(key, rules)) candidates[key] = value;
  const moduleStrings = new Map();
  const deferred = {};
  const later = laterModules(root).map((file) => ({ file, moduleRules: moduleKeyRules(readFileSync(file, "utf8"), groups, endings) }));
  const candidateKeys = Object.keys(candidates)
    .filter((key) => later.some(({ moduleRules }) => keyIsNamed(key, { ...moduleRules, tails: [] })));
  for (const { file, moduleRules } of later) {
    const table = {};
    for (const key of candidateKeys) if (keyIsNamed(key, moduleRules)) { table[key] = candidates[key]; deferred[key] = candidates[key]; }
    if (Object.keys(table).length) moduleStrings.set(file, table);
  }
  const areaCode = new Map();
  let keptKeys = 0;
  for (const { file, name, exports } of areas) {
    const lines = [`// Built by scripts/lib/deferred-english.mjs from ${AREA_DIRECTORY}/${name}: keys later modules do not carry.`];
    for (const [exportName, table] of exports) {
      const kept = {};
      for (const [key, value] of Object.entries(table)) if (!Object.hasOwn(deferred, key)) { kept[key] = value; keptKeys += 1; }
      lines.push(`export const ${exportName} = ${JSON.stringify(kept)};`);
    }
    areaCode.set(file, `${lines.join("\n")}\n`);
  }
  // The catalogue reads a list's English half and nothing else reads the list,
  // so that half is all the build needs. Spanish has its own file (es.js).
  const listCode = new Map();
  for (const { file, name, en } of split) {
    const kept = Object.fromEntries(Object.entries(en).filter(([key]) => !Object.hasOwn(deferred, key)));
    keptKeys += Object.keys(kept).length;
    listCode.set(file, `// Built by scripts/lib/deferred-english.mjs: the keys later modules do not carry.\nexport const ${name} = { en: ${JSON.stringify(kept)} };\n`);
  }
  return { deferred, moduleStrings, areaCode, listCode, whole, groups, endings, keptKeys, deferredKeys: Object.keys(deferred).length };
}

function sourceModules(root) {
  const out = [];
  (function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(?:m?js|jsx|ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(path);
    }
  })(resolve(root, "src"));
  return out.sort();
}

// Source modules outside the first-paint graph and outside the catalogue.
function laterModules(root) {
  const first = firstPaintModules(root);
  const words = `${resolve(root, LIST_DIRECTORY)}/`;
  return sourceModules(root).filter((file) => !first.has(file) && !file.startsWith(words) && file !== resolve(root, CATALOGUE_MODULE));
}

// The files directly under src/lib/i18n/ that first-paint code imports.
export function firstPaintWordFiles(root = process.cwd()) {
  const words = resolve(root, LIST_DIRECTORY);
  return [...firstPaintModules(root)].filter((file) => dirname(file) === words);
}

// The finished build, read as the browser gets it: which words can a file ask
// for that neither it nor a file loaded before it brings? A file's static
// imports and the entry's are there before its code runs. Words come as
// quoted object keys ("unions.title":"..."), and a file asks for a key by the
// same rules the split uses. The Spanish file must hold every word asked for.
// An empty list is the contract; the build stops otherwise.
// `chunks`: [{ fileName, code, imports, isEntry, spanish }], `keys`: the deferred ones.
export function wordsMissingFromBuild(chunks, keys) {
  const known = new Set(keys);
  const groups = keyGroups(known);
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const PROPERTY = /"([A-Za-z][\w-]*(?:\.[\w-]+)+)":/g;
  const brings = new Map(chunks.map((chunk) => [chunk.fileName, new Set([...chunk.code.matchAll(PROPERTY)].map((match) => match[1]).filter((key) => known.has(key)))]));
  const loadedWith = (chunk, seen = new Set()) => {
    if (!chunk || seen.has(chunk.fileName)) return seen;
    seen.add(chunk.fileName);
    for (const file of chunk.imports) loadedWith(byName.get(file), seen);
    return seen;
  };
  const first = new Set();
  for (const chunk of chunks) if (chunk.isEntry) loadedWith(chunk, first);
  const spanishFiles = new Set();
  for (const chunk of chunks) if (chunk.spanish) loadedWith(chunk, spanishFiles);
  const spanish = new Set([...spanishFiles].flatMap((file) => [...brings.get(file)]));
  const missing = [];
  for (const chunk of chunks) {
    if (spanishFiles.has(chunk.fileName) && !first.has(chunk.fileName)) continue; // words only
    // An ending alone does not say which word is read; its group, which the
    // file holds as a literal of its own, does. Minified chunks reuse short
    // parameter names across unrelated functions (e.g. t = "today" and `${t}.`),
    // so joined-variable prefixes come from chunk.needed (computed on source)
    // rather than matching variable names in minified code.
    const rules = { ...moduleKeyRules(chunk.code.replace(PROPERTY, ""), groups, new Map()), tails: [] };
    const needed = new Set(chunk.needed ?? []);
    const there = [...new Set([...first, ...loadedWith(chunk)])].map((file) => brings.get(file));
    for (const key of known) {
      if (!needed.has(key) && !keyIsNamed(key, rules)) continue;
      if (!there.some((words) => words.has(key))) missing.push(`${chunk.fileName}: ${key}`);
      if (spanishFiles.size && !spanish.has(key)) missing.push(`Spanish for ${chunk.fileName}: ${key}`);
    }
  }
  return missing;
}

const MODULE_STRINGS_PREFIX = "virtual:ug-english/";

export function deferredEnglishPlugin({ root = process.cwd() } = {}) {
  let split = false;
  let plan = null;
  const catalogueModule = resolve(root, "src/lib/i18n.js");
  let moduleIds = new Map();
  let moduleTables = [];
  return {
    name: "deferred-english",
    enforce: "pre",
    configResolved(config) {
      split = config.command === "build" && !process.env.VITEST;
    },
    async buildStart() {
      plan = split ? await deferredEnglishPlan(root) : null;
      moduleTables = plan ? [...plan.moduleStrings.values()] : [];
      moduleIds = new Map(plan ? [...plan.moduleStrings.keys()].map((file, index) => [file, index]) : []);
    },
    resolveId(source) {
      return source.startsWith(MODULE_STRINGS_PREFIX) ? `\0${source}` : null;
    },
    load(id) {
      if (id.startsWith(`\0${MODULE_STRINGS_PREFIX}`)) {
        const table = moduleTables[Number(id.slice(MODULE_STRINGS_PREFIX.length + 1))] ?? {};
        return `import { addDeferredEnglish } from ${JSON.stringify(catalogueModule)};\naddDeferredEnglish(${JSON.stringify(table)});\n`;
      }
      return null;
    },
    transform(code, id) {
      const file = id.split("?")[0];
      const area = plan?.areaCode.get(file) ?? plan?.listCode.get(file);
      if (area) return { code: area, map: null };
      const index = moduleIds.get(file);
      // On the module's first line, so its other lines keep their numbers.
      return index === undefined ? null : { code: `import ${JSON.stringify(MODULE_STRINGS_PREFIX + index)};${code}`, map: null };
    },
    generateBundle(_options, bundle) {
      if (!plan) return;
      const chunks = Object.values(bundle).filter((chunk) => chunk.type === "chunk").map(({ fileName, code, imports, isEntry, modules }) => ({
        fileName,
        code,
        imports,
        isEntry,
        needed: Object.keys(modules).flatMap((id) => Object.keys(plan.moduleStrings.get(id.split("?")[0]) ?? {})),
        spanish: Object.keys(modules).some((id) => id.split("?")[0].endsWith(SPANISH_MODULE)),
      }));
      const missing = wordsMissingFromBuild(chunks, Object.keys(plan.deferred));
      if (missing.length) this.error(`${missing.length} words would show as raw keys, for example ${missing.slice(0, 8).join(", ")} (scripts/lib/deferred-english.mjs)`);
    },
  };
}
