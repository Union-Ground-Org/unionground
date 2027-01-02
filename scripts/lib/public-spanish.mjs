import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { STATIC_IMPORT, keyIsNamed, namedKeyRules, resolveImport } from "./deferred-english.mjs";

// BUG-UNIONGROUND-SPANISH-PUBLIC-PAGES-LOAD-ALL-SPANISH-TEXT-20261224 (#16146):
// a signed-out page in Spanish fetched the whole Spanish catalogue, the member
// app's words included, before it could paint. In a production build this
// plugin fills src/lib/i18n/esPublic.js with the keys the public pages can
// name, by the same reading of the source that splits the English catalogue
// (deferred-english.mjs). The member app loads the whole language: these words
// first, and with them es.js, which a build relieves of every word already here
// (wholeSpanishPart below, #8040). A browser counts es.js as loaded only when
// both files are, so the app has all of its Spanish or, as before, none of it.
//
// "Public pages" is everything src/main.jsx and src/AppRouter.jsx import, at
// once or later, short of the modules below. A key the reading keeps by
// mistake costs bytes; one it missed would show in English, so an ending alone
// (`${base}.title`) and a key no module names both count when their area (the
// first segment) is one the public pages name.

// Modules the public pages can reach in the import graph but never draw.
const MEMBER_ONLY = Object.freeze([
  "src/App.jsx",
  "src/views/TodayView.jsx", // main.jsx starts member Home early on its own address
  "src/features/pageExplainers/PageExplainer.jsx", // drawn by WorkspacePages, in the member app
]);
// The member app's lazy views are listed here; the public pages use only this
// module's own exports.
const MEMBER_VIEW_LIST = "src/MemberShellShared.jsx";
const LATER_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
const SOURCE = /\.(?:m?js|jsx|ts|tsx)$/;
const PUBLIC_MODULE = "src/lib/i18n/esPublic.js";

export function publicPageModules(root = process.cwd()) {
  const skip = new Set(MEMBER_ONLY.map((file) => resolve(root, file)));
  const catalogue = resolve(root, "src/lib/i18n.js");
  const words = `${resolve(root, "src/lib/i18n")}/`;
  const seen = new Set();
  const stack = ["src/main.jsx", "src/AppRouter.jsx"].map((file) => resolve(root, file));
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file) || skip.has(file)) continue;
    seen.add(file);
    if (!SOURCE.test(file) || file === catalogue || file.startsWith(words)) continue;
    const code = readFileSync(file, "utf8");
    const patterns = file === resolve(root, MEMBER_VIEW_LIST) ? [STATIC_IMPORT] : [STATIC_IMPORT, LATER_IMPORT];
    for (const pattern of patterns) {
      for (const match of code.matchAll(pattern)) {
        const target = resolveImport(file, match[1]);
        if (target) stack.push(target);
      }
    }
  }
  return seen;
}

const area = (key) => key.slice(0, key.indexOf("."));
const emptyRules = () => ({ exact: new Set(), heads: new Set(), tails: new Set() });
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function sourceRules(root, isPublic) {
  const publicRules = emptyRules();
  const otherRules = emptyRules();
  const words = `${resolve(root, "src/lib/i18n")}/`;
  for (const name of readdirSync(resolve(root, "src"), { recursive: true })) {
    const file = resolve(root, "src", name);
    if (!SOURCE.test(file) || /\.test\./.test(file) || file.startsWith(words) || file === resolve(root, "src/lib/i18n.js")) continue;
    namedKeyRules(readFileSync(file, "utf8"), isPublic.has(file) ? publicRules : otherRules);
  }
  return { publicRules, otherRules };
}

// The Spanish a public page can show: `table` is its part of the catalogue,
// `namespaces` the tables page helpers read directly (spanishNamespaces.js).
export async function publicSpanishPlan(root = process.cwd()) {
  const load = (file) => import(pathToFileURL(resolve(root, file)).href);
  const { catalogue: { es } } = await load("src/lib/i18n/allLanguages.js");
  const modules = publicPageModules(root);
  const { publicRules, otherRules } = sourceRules(root, modules);
  const named = (key, rules) => keyIsNamed(key, { ...rules, tails: [] });
  const keys = Object.keys(es);
  const areas = new Set(keys.filter((key) => named(key, publicRules)).map(area));
  const isPublicKey = (key) => named(key, publicRules)
    || (areas.has(area(key)) && (keyIsNamed(key, publicRules) || !named(key, otherRules)));
  const table = Object.fromEntries(keys.filter(isPublicKey).map((key) => [key, es[key]]));

  const namespaces = {};
  const namespaceDirectory = resolve(root, "src/lib/i18n/locales/es/namespaces");
  for (const name of readdirSync(namespaceDirectory).sort()) {
    const helper = resolve(root, "src/lib/i18n", name);
    if (!modules.has(helper)) continue;
    // A helper builds keys of its own (`events.${kind}`) out of its callers' sight.
    const { heads } = namedKeyRules(readFileSync(helper, "utf8"));
    for (const [binding, value] of Object.entries(await load(join(namespaceDirectory, name)))) {
      const inCatalogue = isPlainObject(value) && Object.keys(value).length > 0 && Object.keys(value).every((key) => es[key] === value[key]);
      namespaces[binding] = inCatalogue
        ? Object.fromEntries(Object.entries(value).filter(([key]) => isPublicKey(key) || named(key, { exact: new Set(), heads })))
        : value;
    }
  }
  return { table, namespaces, modules };
}

function mergeBinding(binding, value) {
  if (isPlainObject(value)) return `${binding}: { ...${binding}, ...loaded.${binding} }`;
  if (Array.isArray(value)) return `${binding}: Array.isArray(loaded.${binding}) ? loaded.${binding} : ${binding}`;
  return `${binding}: typeof loaded.${binding} === ${JSON.stringify(typeof value)} ? loaded.${binding} : ${binding}`;
}

export function publicSpanishCode({ table, namespaces }) {
  const inNamespace = new Set(Object.values(namespaces).filter(isPlainObject).flatMap((words) => Object.keys(words).filter((key) => table[key] === words[key])));
  const rest = Object.fromEntries(Object.entries(table).filter(([key]) => !inNamespace.has(key)));
  const spread = Object.keys(namespaces).filter((binding) => isPlainObject(namespaces[binding]) && Object.keys(namespaces[binding]).some((key) => inNamespace.has(key)));
  return `// Built by scripts/lib/public-spanish.mjs: the Spanish the public pages can name.
import * as loaded from "./spanishNamespaces.js";
${Object.entries(namespaces).map(([binding, words]) => `const ${binding} = ${JSON.stringify(words)};`).join("\n")}
// Words already there win: the whole language may have arrived first.
loaded.registerSpanishNamespaces({ ${Object.entries(namespaces).map(([binding, value]) => mergeBinding(binding, value)).join(", ")} });
export const publicSpanishCatalogue = { es: { ${spread.map((binding) => `...${binding}, `).join("")}...${JSON.stringify(rest)} } };
`;
}

const WHOLE_MODULE = "src/lib/i18n/es.js";
const SPANISH_DIRECTORY = "src/lib/i18n/locales/es";
const sameWords = (one, other) => JSON.stringify(one) === JSON.stringify(other);

// Cuts properties out of an object literal's source; what stays, stays as written.
function cutProperties(code, object, drop) {
  let out = "";
  let at = object.start;
  object.properties.forEach((property, index) => {
    if (property.type === "SpreadElement" || property.computed || !drop(property)) return;
    out += code.slice(at, property.start);
    at = object.properties[index + 1]?.start ?? object.end - 1;
  });
  return out + code.slice(at, object.end);
}
const keyOf = (property) => property.key.value ?? property.key.name;
const textOf = ({ value }) => (value.type === "Literal" ? value.value
  : value.type === "TemplateLiteral" && !value.expressions.length ? value.quasis[0].value.cooked : undefined);
const exportedTables = (tree) => tree.body.filter((node) => node.type === "ExportNamedDeclaration" && node.declaration?.type === "VariableDeclaration")
  .flatMap((node) => node.declaration.declarations).filter(({ init }) => init?.type === "ObjectExpression");

// A page helper reads some lists by themselves, not through the catalogue. A list whose public
// words stand only in the public catalogue gets them back from there, by their areas, when
// that gives exactly the words it had.
function areasThatGiveBack(words, table) {
  const own = Object.keys(words).filter((key) => table[key] === words[key]);
  const areas = [...new Set(own.map(area))];
  const given = Object.keys(table).filter((key) => areas.includes(area(key)));
  return own.length && given.length === own.length && given.every((key) => words[key] === table[key]) ? areas : null;
}

// One Spanish module of the whole language, without what the public file brings.
export function wholeSpanishPart({ code, tree, isWhole, plan: { table, namespaces }, lists }) {
  const inTable = (property) => { const text = textOf(property); return text !== undefined && table[keyOf(property)] === text; };
  const cuts = [];
  if (isWhole) {
    const catalogue = exportedTables(tree).find(({ id }) => id.name === "spanishCatalogue");
    const es = catalogue?.init.properties.find((property) => keyOf(property) === "es")?.value;
    const call = tree.body.find((node) => node.expression?.type === "CallExpression" && node.expression.callee.property?.name === "registerSpanishNamespaces")?.expression;
    if (es?.type !== "ObjectExpression" || call?.arguments.length !== 1) throw new Error(`${WHOLE_MODULE} has a new shape: scripts/lib/public-spanish.mjs cannot part it`);
    // The public words are the catalogue's own, so they may stand last whatever came before.
    cuts.push([es, cutProperties(code, es, inTable).replace(/,?\s*\}$/, ",\n    ...publicWords.es,\n  }")]);
    cuts.push([call.arguments[0], `withPublicWords(${code.slice(call.arguments[0].start, call.arguments[0].end)})`]);
  } else {
    for (const { id, init } of exportedTables(tree)) {
      const list = lists.get(id.name);
      if (!list) cuts.push([init, cutProperties(code, init, inTable)]);
      else if (!list.inCatalogue) { if (sameWords(namespaces[id.name], list.words)) cuts.push([init, "{}"]); }
      else if (list.areas) cuts.push([init, cutProperties(code, init, inTable)]);
      else if (namespaces[id.name]) cuts.push([init, cutProperties(code, init, (property) => inTable(property) && namespaces[id.name][keyOf(property)] === textOf(property))]);
    }
  }
  let out = code;
  for (const [node, text] of cuts.sort(([one], [other]) => other.start - one.start)) out = out.slice(0, node.start) + text + out.slice(node.end);
  if (!isWhole) return out;
  const areas = Object.fromEntries([...lists].filter(([, list]) => list.areas).map(([name, list]) => [name, list.areas]));
  return `import { publicSpanishCatalogue as publicWords } from "./esPublic.js";
import * as alreadyLoaded from "./spanishNamespaces.js";
${out}
// Built by scripts/lib/public-spanish.mjs: the lists are here without their public words, which esPublic.js registered.
function withPublicWords(tables) {
  const areas = ${JSON.stringify(areas)};
  return Object.fromEntries(Object.entries(tables).map(([name, words]) => {
    if (typeof words !== "object" || Array.isArray(words)) return [name, words];
    const given = areas[name] ? Object.entries(publicWords.es).filter(([key]) => areas[name].includes(key.slice(0, key.indexOf(".")))) : [];
    return [name, { ...alreadyLoaded[name], ...Object.fromEntries(given), ...words }];
  }));
}
`;
}

// Every list of its own, with what the plan says of it.
export async function spanishLists(root, { table, namespaces }) {
  const { catalogue: { es } } = await import(pathToFileURL(resolve(root, "src/lib/i18n/allLanguages.js")).href);
  const lists = new Map();
  const directory = resolve(root, SPANISH_DIRECTORY, "namespaces");
  for (const name of readdirSync(directory).sort()) {
    for (const [binding, words] of Object.entries(await import(pathToFileURL(join(directory, name)).href))) {
      const inCatalogue = isPlainObject(words) && Object.keys(words).length > 0 && Object.keys(words).every((key) => es[key] === words[key]);
      lists.set(binding, { words, inCatalogue, areas: inCatalogue && !namespaces[binding] ? areasThatGiveBack(words, table) : null });
    }
  }
  return lists;
}

export function publicSpanishPlugin({ root = process.cwd(), inTests = false } = {}) {
  const file = resolve(root, PUBLIC_MODULE);
  const whole = resolve(root, WHOLE_MODULE);
  const parts = `${resolve(root, SPANISH_DIRECTORY)}/`;
  let split = false;
  let planned = null;
  const plan = () => (planned ??= publicSpanishPlan(root).then(async (made) => ({ plan: made, lists: await spanishLists(root, made) })));
  return {
    name: "public-spanish",
    enforce: "pre",
    configResolved(config) {
      split = config.command === "build" && (inTests || !process.env.VITEST);
    },
    async transform(code, id) {
      const path = id.split("?")[0];
      if (!split || (path !== file && path !== whole && !path.startsWith(parts))) return null;
      const { plan: made, lists } = await plan();
      if (path === file) return { code: publicSpanishCode(made), map: null };
      return { code: wholeSpanishPart({ code, tree: this.parse(code), isWhole: path === whole, plan: made, lists }), map: null };
    },
  };
}
