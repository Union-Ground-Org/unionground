// The color lock. This edition has one look, and config/edition-colors.json
// holds all of it: every color value and typeface of src/sg-tokens.css and the
// phone theme (apps/mobile/src/theme), the theme names, and the raw colors each
// stylesheet may still write. A changed value, an added theme or a new raw color
// in a stylesheet fails here. A color that should change is a decision of its
// own: change the JSON and the source in one pull request that says so.
// docs/contracts/standards-index.md, sections 2.6 and 2.7.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as workspaceTheme from "../src/lib/workspaceTheme.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const lock = JSON.parse(read("config/edition-colors.json"));

const RAW_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.][^()]*\)|\bcolor\(\s*(?:srgb|display-p3|rec2020)[^()]*\)/gi;
const NAMED_COLOR = /(?<![\w.#-])(?:white|black|red|green|blue|gold|orange|yellow|purple|violet|pink|brown|gr[ae]y|silver|navy|teal|olive|maroon|crimson|tomato|coral|salmon|khaki|ivory|beige|tan)(?![\w(-])/gi;

/** One spelling per color: lower case, commas between parts, six or eight hex digits, ".5" for "0.5". */
function normalize(color) {
  const value = color.toLowerCase();
  if (/^#[0-9a-f]{3,4}$/.test(value)) return `#${[...value.slice(1)].map((digit) => digit + digit).join("")}`;
  if (value.startsWith("#")) return value;
  const [name, parts] = value.slice(0, -1).split("(");
  return `${name}(${parts.trim().split(/[\s,/]+/).map((part) => part.replace(/^0\./, ".")).join(",")})`;
}

const colorsIn = (text) => [...text.matchAll(RAW_COLOR)].map((match) => normalize(match[0]));
const sortedSet = (values) => [...new Set(values)].sort();
const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, " ");

/** The colors a stylesheet writes itself. A mask's black is a stencil, not a color anybody sees. */
function rawColorsInStylesheet(css) {
  const painted = withoutComments(css)
    .replace(/(?:-webkit-)?mask(?:-image)?\s*:[^;{}]*/g, " ")
    .replace(/url\([^)]*\)/g, " ")
    .replace(/"[^"]*"|'[^']*'/g, " ");
  const named = [...painted.matchAll(/:([^;{}]*)[;}]/g)].flatMap(([, value]) => value.match(NAMED_COLOR) ?? []);
  return sortedSet([...colorsIn(painted), ...named.map((name) => name.toLowerCase())]);
}

/** Every token that holds a color, with its colors in order (a shadow can hold two). */
function tokenColors(css) {
  const found = {};
  for (const [, name, value] of withoutComments(css).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    const colors = colorsIn(value);
    if (colors.length) found[name] = colors.length === 1 ? colors[0] : colors;
  }
  return found;
}

const tokenTypefaces = (css) => Object.fromEntries(
  [...withoutComments(css).matchAll(/(--sg-(?:font|type)-family-[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]),
);

const themesInStylesheet = (css) => sortedSet(
  [...withoutComments(css).matchAll(/\[data-[\w-]*(?:theme|look)\s*[~|^$*]?=\s*["']?([\w-]+)/g)].map((match) => match[1]),
);

/** What each color name paints inside the signed-in app, where src/styles.css
 * gives the token names their roles. A name that leads back to itself paints
 * nothing, so it reads "circular" here. */
function signedInColors(tokensCss, appCss) {
  const names = {};
  const rules = [...withoutComments(`${tokensCss}\n${appCss}`).matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  for (const [, selector, body] of rules) {
    if (!selector.split(",").some((part) => [":root", '.sg-app[data-workspace-theme="union-ground"]'].includes(part.trim()))) continue;
    for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) names[name] = value.trim();
  }
  const resolve = (name, seen) => {
    if (seen.includes(name)) return "circular";
    return names[name]?.replace(/var\((--[\w-]+)\)/g, (whole, next) => resolve(next, [...seen, name]) ?? whole);
  };
  return Object.fromEntries(Object.keys(names).sort().map((name) => [name, resolve(name, [])])
    .filter(([, value]) => value.includes("circular") || /^#[0-9a-f]{3,8}$/i.test(value))
    .map(([name, value]) => [name, value.includes("circular") ? "circular" : normalize(value)]));
}

/** Ways a stylesheet can bring in a second appearance without naming a theme. */
const appearanceSwitches = (css) => withoutComments(css).match(/prefers-color-scheme|light-dark\(|(?<![\w-])color-scheme\s*:(?!\s*light\s*[;}])[^;}]*/g) ?? [];

function stylesheetProblems(path, css) {
  const allowed = new Set([...(lock.stylesheets[path] ?? []), ...lock.added.filter((entry) => entry.file === path).map((entry) => entry.value)]);
  return [
    ...rawColorsInStylesheet(css).filter((color) => !allowed.has(color)).map((color) => `${path}: raw color ${color}; use a token from src/sg-tokens.css`),
    ...themesInStylesheet(css).filter((name) => ![...lock.themes.website, ...lock.themes.publicPages].includes(name)).map((name) => `${path}: theme ${name}`),
    ...appearanceSwitches(css).map((text) => `${path}: ${text.trim()}; this edition shows light only`),
  ];
}

function filesUnder(folder, keep) {
  return readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && keep(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

const TOKENS = "src/sg-tokens.css";
const PHONE_THEME = "apps/mobile/src/theme";
const stylesheets = filesUnder("src", (name) => name.endsWith(".css")).filter((path) => path !== TOKENS);
const phoneThemeCode = filesUnder(PHONE_THEME, (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));

/** Colors in code, comments left out: a comment may quote a value. */
const codeColors = (source) => sortedSet(colorsIn(source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|\s)\/\/.*$/gm, " ")));

describe("the edition's colors stay as they are", () => {
  it("keeps every color and typeface of the website's tokens", () => {
    expect(tokenColors(read(TOKENS))).toEqual(lock.website.tokens);
    expect(tokenTypefaces(read(TOKENS))).toEqual(lock.website.typefaces);
  });

  it("paints the signed-in app in the same colors, whatever name a screen uses", () => {
    expect(signedInColors(read(TOKENS), read("src/styles.css"))).toEqual(lock.website.signedIn);
  });

  it("keeps every color of the phone palette", () => {
    const palette = JSON.parse(read(`${PHONE_THEME}/palette.json`));
    const known = Object.fromEntries(Object.entries(lock.phone.palettes).map(([name, values]) => [name, new Set(Object.values(values))]));
    for (const [name, values] of Object.entries(lock.phone.palettes)) expect(palette[name]).toMatchObject(values);
    // A screen role may be added later, but only on a color the palette already has.
    for (const [name, values] of Object.entries(palette)) {
      expect(Object.entries(values).filter(([, color]) => !known[name]?.has(color)), name).toEqual([]);
    }
  });

  it("keeps the colors the phone theme writes outside its palette", () => {
    const found = Object.fromEntries(phoneThemeCode.map((path) => [path, codeColors(read(path))]).filter(([, colors]) => colors.length));
    const expected = structuredClone(lock.phone.themeFiles);
    for (const { file, value } of lock.added) if (file.startsWith(PHONE_THEME)) expected[file] = sortedSet([...(expected[file] ?? []), value]);
    expect(found).toEqual(expected);
  });

  it("keeps the phone typefaces", () => {
    const source = read(`${PHONE_THEME}/tokens.ts`);
    const roles = source.slice(source.indexOf("export const typography"));
    const families = [...roles.slice(0, roles.indexOf("\n};")).matchAll(/(\w+):\s*\{\s*fontFamily:\s*'([^']+)',\s*fontWeight:\s*'(\d+)'/g)];
    expect(Object.fromEntries(families.map(([, role, family, weight]) => [role, `${family} ${weight}`]))).toEqual(lock.phone.typefaces);
    expect(filesUnder("apps/mobile/fonts", (name) => /\.(?:ttf|otf)$/.test(name)).map((path) => path.split("/").at(-1))).toEqual(lock.phone.fontFiles);
  });

  it("has one theme and no second appearance", () => {
    expect(sortedSet(Object.values(workspaceTheme.HAT_WORKSPACE_THEMES))).toEqual([workspaceTheme.IDENTITY_WORKSPACE_THEME]);
    expect(lock.themes.website).toContain(workspaceTheme.IDENTITY_WORKSPACE_THEME);
    expect(Object.keys(JSON.parse(read(`${PHONE_THEME}/palette.json`)))).toEqual(lock.themes.phonePalettes);
    const selectable = read(`${PHONE_THEME}/tokens.ts`).match(/export const themeKeys = \[([^\]]*)\]/)?.[1];
    expect(selectable?.split(",").map((key) => key.trim()).filter(Boolean)).toEqual(["defaultThemeKey"]);
  });

  it("lets no stylesheet write a raw color, a theme or a dark form that is not in the lock", () => {
    expect(stylesheets.length).toBeGreaterThan(100);
    expect([...stylesheets, TOKENS].flatMap((path) => (path === TOKENS
      ? [...themesInStylesheet(read(path)), ...appearanceSwitches(read(path))]
      : stylesheetProblems(path, read(path))))).toEqual([]);
  });

  it("explains every color added since the lock was taken, and adds no new hue", () => {
    const channels = (color) => (color.startsWith("#")
      ? [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)).join(",")
      : color.match(/\d+/g).slice(0, 3).join(","));
    const hues = new Set([...Object.values(lock.website.tokens).flat(), ...Object.values(lock.phone.palettes["union-ground"]).map(normalize)].map(channels));
    for (const entry of lock.added) {
      expect(entry.why, entry.file).toBeTruthy();
      expect(hues.has(channels(entry.value)), `${entry.file} ${entry.value}`).toBe(true);
    }
  });
});

// The checks above pass on today's files; these show that each one can fail.
describe("the color lock notices", () => {
  it("a token pointed at another color, or back at itself, inside the signed-in app", () => {
    const theme = '.sg-app[data-workspace-theme="union-ground"] {';
    const repainted = (line) => signedInColors(read(TOKENS), `${read("src/styles.css")}\n${theme} ${line} }`);
    expect(repainted("--sg-color-purple-deep: var(--sg-light-brand-2);")).not.toEqual(lock.website.signedIn);
    expect(repainted("--sg-color-danger: var(--sg-light-danger);")["--destructive"]).toBe("circular");
  });

  it("a changed token value", () => {
    const changed = read(TOKENS).replace("--sg-light-brand: #0e4034", "--sg-light-brand: #0e4035");
    expect(tokenColors(changed)).not.toEqual(lock.website.tokens);
  });

  it.each([
    ["a theme", '.sg-app[data-workspace-theme="second"] { color: var(--ink); }'],
    ["a public look", ':root[data-site-look="second"] { --chrome-bg: var(--sg-light-canvas); }'],
    ["a dark form", "@media (prefers-color-scheme: dark) { .x { color: var(--ink); } }"],
    ["a dark color scheme", ".x { color-scheme: light dark; }"],
    ["a hex color", ".x { color: #123456; }"],
    ["a function color", ".x { box-shadow: 0 1px 2px rgba(1, 2, 3, .4); }"],
    ["a named color", ".x { background: white; }"],
  ])("%s in a stylesheet", (_name, css) => {
    expect(stylesheetProblems("src/new.css", css)).toHaveLength(1);
  });

  it("nothing in a stylesheet that uses tokens and a mask", () => {
    expect(stylesheetProblems("src/new.css", ".x { color: var(--sg-color-gold); mask-image: linear-gradient(#000, transparent); } /* #123456 */")).toEqual([]);
  });
});
