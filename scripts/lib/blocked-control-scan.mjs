// #9485. Read JSX and TSX as source using the root parser. Never import an
// application module. The guard covers statically identifiable button tags
// and disabled props; it does not prove form behavior or follow dynamic props.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "@babel/parser";

export const CONTRACT_PATH = "docs/contracts/visible-control-honesty.md";
export const SURFACES = Object.freeze(["src/", "apps/mobile/src/"]);
const EXEMPTION = /^\s*blocked-control:\s*\S.*$/u;
const BUTTON = /^(?:button|(?:[A-Z][\w.]*)?Button|(?:[A-Z][\w.]*\.)?(?:Pressable|TouchableOpacity|TouchableHighlight|TouchableWithoutFeedback|TouchableNativeFeedback))$/u;
const SOURCE_FILE = /\.[jt]sx?$/u;
const TEST_FILE = /(?:\.test\.|\.spec\.|\/__tests__\/|\/testing\/)/u;
const IGNORED_AST_KEYS = new Set(["start", "end", "loc", "extra", "leadingComments", "trailingComments", "innerComments"]);
const IDENTITY_PROPS = ["id", "testID", "data-testid", "name", "label", "aria-label", "accessibilityLabel", "onClick", "onPress"];

export function git(root, args, env = process.env) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    env: { ...env, GIT_NO_LAZY_FETCH: "1" },
  });
}

function walk(node, visit) {
  if (!node?.type) return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (IGNORED_AST_KEYS.has(key) || key === "comments") continue;
    if (Array.isArray(value)) value.forEach(child => walk(child, visit));
    else walk(value, visit);
  }
}

function tagName(node) {
  if (node.type === "JSXIdentifier") return node.name;
  if (node.type !== "JSXMemberExpression") return "";
  return `${tagName(node.object)}.${tagName(node.property)}`;
}

function staticProps(node) {
  const props = new Map();
  for (const attr of node.attributes) {
    if (attr.type === "JSXAttribute") {
      const value = attr.value;
      props.set(attr.name.name, value?.type === "JSXExpressionContainer" ? value.expression
        : value ?? { type: "BooleanLiteral", value: true });
    } else if (attr.argument.type === "ObjectExpression") {
      for (const property of attr.argument.properties) {
        const name = property.key?.type === "StringLiteral" ? property.key.value
          : !property.computed && property.key?.type === "Identifier" ? property.key.name : null;
        if (property.type === "ObjectProperty" && name) props.set(name, property.value);
      }
    }
  }
  return props;
}

const canonical = (node, omitIdentifiers = false) => JSON.stringify(node, function (key, value) {
  if (IGNORED_AST_KEYS.has(key)) return undefined;
  if (omitIdentifiers && key === "name" && this.type === "Identifier") return undefined;
  return value;
});

const absentValue = node => !node || node.type === "NullLiteral" || node.type === "JSXEmptyExpression"
  || (node.type === "BooleanLiteral" && node.value === false)
  || (node.type === "StringLiteral" && !node.value.trim())
  || (node.type === "Identifier" && node.name === "undefined");

function isBusy(disabled, props, component) {
  const expression = canonical(disabled);
  const state = props.get("accessibilityState");
  const nativeBusy = state?.type === "ObjectExpression" && state.properties.find(property => (
    property.type === "ObjectProperty" && !property.computed && property.key.name === "busy"
  ))?.value;
  const explicitBusy = component ? [props.get("busy"), props.get("pending")] : [];
  return [...explicitBusy, props.get("aria-busy"), nativeBusy].some(value => value && canonical(value) === expression);
}

function exemptionBefore(source, comments, opening) {
  return comments.some(comment => EXEMPTION.test(comment.value)
    && comment.loc.start.line === comment.loc.end.line
    && opening.loc.start.line - comment.loc.end.line <= 1
    && comment.end <= opening.start
    && /^[\s}]*$/u.test(source.slice(comment.end, opening.start)));
}

function fingerprint(tag, props, disabled, children) {
  const text = children.filter(child => child.type === "JSXText")
    .map(child => child.value.replace(/\s+/gu, " ").trim()).filter(Boolean);
  const label = children.filter(child => child.type === "JSXExpressionContainer").map(child => canonical(child.expression, true));
  const identity = IDENTITY_PROPS.map(prop => canonical(props.get(prop), true));
  return createHash("sha256").update(JSON.stringify([tag, canonical(disabled, true), identity, text, label])).digest("hex");
}

export function blockedWithoutReason(source, path = "src/fixture.jsx") {
  if (!source.includes("disabled") || !source.includes("<")) return [];
  const ast = parse(source, { sourceType: "unambiguous", plugins: ["jsx", ...(/\.tsx?$/u.test(path) ? ["typescript"] : [])] });
  const aliases = new Map(ast.program.body.filter(node => node.type === "ImportDeclaration").flatMap(node => (
    node.specifiers.filter(specifier => specifier.type === "ImportSpecifier" && BUTTON.test(specifier.imported.name))
      .map(specifier => [specifier.local.name, specifier.imported.name])
  )));
  const found = [];
  walk(ast, node => {
    if (node.type !== "JSXElement") return;
    const opening = node.openingElement;
    const tag = tagName(opening.name);
    const button = aliases.get(tag) ?? tag.split(".").at(-1);
    if (!BUTTON.test(button)) return;
    const props = staticProps(opening);
    const disabled = props.get("disabled");
    const component = button.endsWith("Button");
    const reason = props.get("disabledReason");
    if (absentValue(disabled) || isBusy(disabled, props, component)
      || (component && !absentValue(reason) && !["BooleanLiteral", "NumericLiteral"].includes(reason.type))
      || exemptionBefore(source, ast.comments ?? [], opening)) return;
    found.push({
      line: opening.loc.start.line,
      tag,
      gate: Number.isInteger(disabled.start) ? source.slice(disabled.start, disabled.end).replace(/\s+/gu, " ") : "true",
      fingerprint: fingerprint(button, props, disabled, node.children),
    });
  });
  return found;
}

export function scanBlockedControls(root, paths = git(root, ["ls-files", "-z"]).split("\0").filter(Boolean).sort()) {
  const places = {};
  for (const path of paths) {
    if (!SURFACES.some(tree => path.startsWith(tree)) || !SOURCE_FILE.test(path) || TEST_FILE.test(path)
      || !existsSync(join(root, path))) continue;
    const found = blockedWithoutReason(readFileSync(join(root, path), "utf8"), path);
    if (found.length) places[path] = found;
  }
  return places;
}

export function listBlockedControls(places) {
  const lines = Object.entries(places).flatMap(([path, found]) => found.map(place => (
    `${path}:${place.line} <${place.tag}> disabled={${place.gate}}`
  )));
  return [...lines, `${lines.length} place(s); see ${CONTRACT_PATH} rule (a)`];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes("--list")) {
  console.log(listBlockedControls(scanBlockedControls(process.cwd())).join("\n"));
}
