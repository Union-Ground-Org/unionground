// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import postcss from "postcss";
import { ROUTE_STYLE_PREFIXES, readRouteStyles, splitRouteStyles, subjectOf } from "../scripts/lib/route-styles.mjs";

const reactRequire = createRequire(import.meta.resolve("@vitejs/plugin-react"));
const { parse } = createRequire(reactRequire.resolve("@babel/core"))("@babel/parser");
const contract = JSON.parse(readFileSync("config/route-style-owned-subjects.json", "utf8"));
const forward = { BusyButton: "button", BusyInput: "input", BusySelect: "select", BusyTextarea: "textarea", BusyFieldset: "fieldset" };
// SpokenMessage draws what its `as` names; without one a p, or a div once its default changes (#17086).
const spokenTags = (element) => element.attributes.find((item) => item.type === "JSXAttribute" && item.name.name === "as")?.value?.value ?? ["p", "div"];
const files = new Map();
function visit(node, callback) {
  if (!node || typeof node !== "object") return;
  if (node.type) callback(node);
  for (const [key, value] of Object.entries(node)) {
    if (["start", "end", "loc", "extra"].includes(key)) continue;
    if (Array.isArray(value)) value.forEach((child) => visit(child, callback));
    else if (value && typeof value === "object") visit(value, callback);
  }
}
(function scan(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) scan(path);
    else if (/\.[jt]sx?$/.test(path)) files.set(path, readFileSync(path, "utf8"));
  }
})("src");

function context(path) {
  const text = files.get(path), ast = parse(text, { sourceType: "module", plugins: ["jsx", ...(/\.tsx?$/.test(path) ? ["typescript"] : [])] });
  const locals = new Map(), ambiguous = new Set(), icons = new Set(), roots = new Map();
  const addLocal = (name, body) => { if (locals.has(name)) ambiguous.add(name); locals.set(name, body); };
  visit(ast, (node) => {
    if (node.type === "ImportDeclaration" && node.source.value === "lucide-react") node.specifiers.forEach((specifier) => icons.add(specifier.local.name));
    if (node.type === "FunctionDeclaration" && node.id) addLocal(node.id.name, node.body);
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && ["ArrowFunctionExpression", "FunctionExpression"].includes(node.init?.type)) addLocal(node.id.name, node.init.body);
    if (node.type !== "JSXElement") return;
    const attr = node.openingElement.attributes.find((item) => item.type === "JSXAttribute" && item.name.name === "className");
    if (!attr) return;
    for (const match of text.slice(attr.start, attr.end).matchAll(/(?:kan|tasks)-[\w-]+/g)) {
      if (!roots.has(match[0])) roots.set(match[0], []);
      roots.get(match[0]).push(node);
    }
  });
  return { ast, locals, ambiguous, icons, roots };
}
const contexts = new Map(contract.renderers.map((path) => [path, context(path)]));
const markerPattern = new RegExp(`(?:^|\\s)${contract.marker}(?:\\s|$)`);
function marked(expression) {
  if (!expression) return false;
  if (expression.type === "StringLiteral") return markerPattern.test(expression.value);
  if (expression.type === "JSXExpressionContainer") return marked(expression.expression);
  if (expression.type === "TemplateLiteral") return expression.quasis.some((part) => markerPattern.test(part.value.cooked));
  if (expression.type === "ConditionalExpression") return marked(expression.consequent) && marked(expression.alternate);
  if (expression.type === "BinaryExpression" && expression.operator === "+") return marked(expression.left) || marked(expression.right);
  return false;
}

function closedClassValue(expression) {
  if (!expression) return false;
  if (["StringLiteral", "NumericLiteral", "BooleanLiteral", "NullLiteral"].includes(expression.type)) return true;
  if (expression.type === "JSXExpressionContainer") return closedClassValue(expression.expression);
  if (expression.type === "TemplateLiteral") return expression.expressions.every(closedClassValue);
  if (expression.type === "ConditionalExpression") return closedClassValue(expression.consequent) && closedClassValue(expression.alternate);
  if (expression.type === "BinaryExpression" && expression.operator === "+") return closedClassValue(expression.left) && closedClassValue(expression.right);
  if (expression.type === "LogicalExpression" && expression.operator === "&&") return closedClassValue(expression.right);
  return false;
}

function inspectSubjects(node, ctx, types, seen = new Set(), classes = new Set()) {
  let count = 0;
  visit(node, (child) => {
    if (child.type === "JSXAttribute" && child.name.name === "dangerouslySetInnerHTML") throw new Error("Unbounded generated HTML in owned root");
    if (child.type === "JSXAttribute" && child.name.name === "className" && !closedClassValue(child.value)) throw new Error(`Unbounded class value at line ${child.loc.start.line}`);
    if (child.type === "JSXSpreadAttribute") throw new Error("Unbounded prop spread in owned root");
    if (child.type === "JSXExpressionContainer") {
      const value = child.expression;
      if ((value.type === "Identifier" && value.name === "children") || (value.type === "MemberExpression" && value.property.name === "children")) throw new Error("Unbounded children in owned root");
      if (value.type === "CallExpression" && value.callee.type === "Identifier" && /^render[A-Z]/.test(value.callee.name) && !ctx.locals.has(value.callee.name)) throw new Error("Injected renderer in owned root");
    }
    if (child.type !== "JSXOpeningElement") return;
    const name = child.name.name, spoken = name === "SpokenMessage", tag = spoken ? spokenTags(child) : forward[name] ?? name;
    if ((Array.isArray(tag) ? tag : [tag]).some((value) => types.includes(value))) {
      const attr = child.attributes.find((item) => item.type === "JSXAttribute" && item.name.name === "className");
      if (!marked(attr?.value)) throw new Error(`Unowned ${name} at line ${child.loc.start.line}`);
      if (attr.value.type !== "StringLiteral") throw new Error("Owned class list must be a literal, closed inventory");
      attr.value.value.split(/\s+/).filter(Boolean).forEach((name) => classes.add(name));
      count += 1;
    }
    if (name && (/^[a-z]/.test(name) || spoken || name in forward || ctx.icons.has(name) || name === "Fragment")) return;
    if (ctx.ambiguous.has(name)) throw new Error(`Ambiguous local renderer ${name}`);
    if (ctx.locals.has(name) && !seen.has(name)) {
      seen.add(name);
      count += inspectSubjects(ctx.locals.get(name), ctx, types, seen, classes);
      return;
    }
    throw new Error(`Foreign renderer in owned root: ${name ?? "member JSX"}`);
  });
  return count;
}

describe("closed Tasks/Kanban subject ownership", () => {
  it("pins every marker renderer without adding a route namespace", () => {
    const renderers = [];
    let markerSites = 0;
    for (const [path, text] of files) {
      if (!text.includes(contract.marker)) continue;
      const ctx = contexts.get(path) ?? context(path);
      let rendersMarker = false;
      visit(ctx.ast, (node) => {
        if (node.type === "JSXAttribute" && node.name.name === "className" && marked(node.value)) {
          rendersMarker = true;
          markerSites += 1;
        }
      });
      if (rendersMarker) renderers.push(path);
    }
    expect(renderers.sort()).toEqual(contract.renderers);
    expect(markerSites).toBe(163);
    expect(contract.subjects).toHaveLength(108);
    expect(ROUTE_STYLE_PREFIXES.some((prefix) => contract.marker.startsWith(`${prefix}-`) || contract.marker.startsWith(`${prefix}__`))).toBe(false);
  });

  it("pins the complete source declaration and byte inventories of the two ownership families", () => {
    const sheets = readRouteStyles(process.cwd());
    // Tooling ledger 616 deleted the dormant dark board (55 declarations under
    // .tasks-screen[data-work-theme="union-ground-dark"]); with that rival gone the
    // split also carries the field-note text colour (one declaration), so tasks
    // went from 16,166 bytes and 287 declarations to 14,628 and 233. Tooling
    // ledger 636 then deleted the never-set board theme carrier (14 rules on 18
    // selectors under .tasks-screen[data-work-theme]). They stayed critical, so
    // scripts/lib/route-styles.mjs kept every equal-specificity rule they could
    // reorder critical too; with them gone the split carries more of the light
    // board: tasks 17,357 bytes and 281 declarations, kan 9,703 and 276 (from
    // 4,470 and 119). Record #9891 rewrote a TaskModal.jsx comment that named
    // a "toast"; that word was the only thing co-matching two rules with the
    // critical toast rules, so .kan-watch[aria-checked="true"] .kan-watch__thumb
    // and .kan-subtasks__toggle.is-done now split into kan: 9,830 and 278. Its
    // dismiss control's cursor declaration splits there too: 9,877 and 279.
    // Record #9990 moved the Timeline month heading from h2 to h3 under the
    // open tab's title; as an h2 its desktop rule co-matched a critical rule,
    // as an h3 it splits into tasks: 17,448 and 282. Fern's later stylesheet
    // causes the splitter to keep the Calendar add-date background and two
    // focus-ring declarations critical to preserve their cascade order.
    // Fern Work overrides the lanes, quiet cards and the task panel in a
    // later sheet. The splitter keeps another 29 declarations critical to
    // preserve their order against that sheet.
    // #11120 uses the Kanban pill for the task-part archive controls. The
    // closed subject list admits that class under the records list.
    // The two growing deadline date tracks add 42 bytes to the Tasks sheet.
    // #12790 area 2 (the Timeline: a 300 px task column, two-line titles, one-line
    // keys and chips, bars that mark the month's edge) adds 260 bytes and 3
    // declarations to it; its other rules stay critical.
    // #12790 area 6 (the List: a one-line key, a title with no grey box and two
    // lines) adds 112 bytes and 2 declarations to the Kanban sheet.
    // #12790 area 7 (Field notes: two-line titles, wrapping key and date lines)
    // adds 157 bytes and 3 declarations to the Tasks sheet.
    // #13121 (#12849 area 2, Work > Report: the Archived button as a chip, the
    // report totals on the soft card line) leaves 53 bytes and 1 declaration
    // fewer in the Tasks sheet: 17,425 and 284. Ledger 1259.
    // #13072 (tasks board: the right edge fades while more lanes follow)
    // adds 184 bytes and 2 declarations to the Kanban sheet: 9,251 and 260.
    // #12856 (Work > Report: people rows take the shared three-column row with
    // a bar) drops the person-row rule: 77 bytes and 1 declaration fewer in
    // the Tasks sheet: 17,348 and 283.
    // Record 12826 (U07-144): list rows are no longer tinted by status, so the
    // five .kan-listrow--<status> rules are gone: 293 bytes and 5
    // declarations fewer in the Kanban sheet: 8,958 and 255.
    // Record 12826 (U05-66): an overdue row's date is no longer painted red;
    // dropping its selector leaves 93 bytes fewer in the Tasks sheet: 17,255.
    // #13411 (efcef5b322, field notes end at their own notes) adds a Fern
    // Work rule on the field-notes workspace; the splitter keeps the
    // .tasks-field-note--mine justify-self rule critical to preserve its order
    // against that later sheet: 121 bytes and 1 declaration fewer in the Tasks
    // sheet: 17,134 and 282. Ledger, shared red tests #8477.
    // Ledger 1625 defers feature sheets to their renderers. Their later
    // cascade keeps the Timeline track's position: relative declaration in
    // the critical sheet: 92 bytes and one declaration fewer in Tasks.
    // #13649 adds the Conversation Items late sheet; the cascade guard keeps
    // two interacting hover/subtask rules critical: Kanban is 8,836/253.
    // #13177: release-time controls keep another 162 bytes and 6 declarations critical.
    // #14596 (Dec 18, 2026) retires the Case Board's own case card, and with it
    // casedesk.css's .ugalt .ug-cd-notes time { display: block }. That later
    // rule kept the deadline row's date display declaration
    // (.tasks-work-row > time) critical; it now splits into Tasks: 24 bytes
    // and 1 declaration more, 17,066 and 282.
    // #15410 (Dec 22, 2026): the desktop field-note and packet footer buttons
    // dim while blocked, natively or with a stated reason ([data-blocked-reason]):
    // 454 bytes and 2 declarations more in Tasks, 17,520 and 284.
    // #15410 follow-up list (Dec 22, 2026): a dependency row the host cannot
    // open is plain text with a default cursor: 42 bytes and 1 declaration
    // more in Kanban, 8,716 and 248.
    // #15788 (Dec 24, 2026): the zoomed-phone sheets, which load last and only
    // below 320 px, answer some Tasks rules, so the splitter keeps those rules
    // critical to preserve the order: 59 bytes and 4 declarations fewer in Tasks.
    // The same tier's rules for windows (the calendar's entry form and the
    // done notice) do so for 154 bytes and 1 declaration more, and its
    // rows that wrap for 345 bytes and 3 declarations more.
    // With this edition's own sheets after the catch-up: Tasks 17,923 and 305, Kanban 8,879 and 252.
    for (const [name, bytes, declarations] of [["tasks", 17923, 305], ["kan", 8879, 252]]) {
      let count = 0;
      postcss.parse(sheets[name]).walkDecls(() => { count += 1; });
      expect(Buffer.byteLength(sheets[name]), name).toBe(bytes);
      expect(count, name).toBe(declarations);
    }
  });

  it("proves every declared selector's complete, closed JSX subject inventory", () => {
    const selectors = new Set();
    postcss.parse(readFileSync("src/styles.css", "utf8")).walkRules((rule) => rule.selectors.forEach((selector) => selectors.add(selector)));
    const unique = new Set();
    for (const subject of contract.subjects) {
      expect(selectors.has(subject.selector), subject.selector).toBe(true);
      expect(unique.has(subject.selector)).toBe(false);
      unique.add(subject.selector);
      const ancestor = new RegExp(`\\.${subject.root}(?![\\w-])`).exec(subject.selector)?.index ?? -1;
      expect(ancestor, subject.selector).toBeGreaterThanOrEqual(0);
      expect(subject.selector.slice(0, ancestor), subject.selector).not.toContain("(");
      // The pinned root must be an actual ancestor, not a sibling or a class
      // named only in :not/:has. Subject-level :is(p,li) is still supported.
      expect(subject.selector.slice(ancestor + subject.root.length + 1), subject.selector)
        .toMatch(/^(?:\.[\w-]+|#[\w-]+|:[\w-]+|\[[^\]]*\])*(?:\s+|>)/);
      const original = subjectOf(subject.selector);
      expect(original.alternatives.map((alternative) => alternative.element), subject.selector).toEqual(subject.types);
      expect(original.alternatives.every((alternative) => !alternative.classes.length)).toBe(true);
      const pattern = new RegExp(`(?<![\\w-])${subject.root}(?![\\w-])`);
      expect([...files].filter(([, text]) => pattern.test(text)).map(([path]) => path).sort(), subject.root).toEqual([...subject.renderers].sort());
      const allClasses = new Set();
      for (const path of subject.renderers) {
        const ctx = contexts.get(path), roots = ctx.roots.get(subject.root);
        expect(roots?.length, `${path} ${subject.root}`).toBeGreaterThan(0);
        let count = 0;
        const classes = new Set();
        for (const root of roots) {
          try { count += inspectSubjects(root, ctx, subject.types, new Set(), classes); }
          catch (error) { throw new Error(`${path} ${subject.selector}: ${error.message}`, { cause: error }); }
        }
        expect(count, `${path} ${subject.selector}`).toBeGreaterThan(0);
        // The manifest is a conservative union across its pinned renderers.
        classes.forEach((name) => allClasses.add(name));
      }
      expect(subject.classes, subject.selector).toEqual([...allClasses].sort());
    }
    expect(unique.size).toBe(contract.subjects.length);
  });

  it("uses the audited class inventory only to rule out impossible subject classes", () => {
    const source = ".kan-card p { color: red; } p.outside { color: blue; }";
    const sources = ['"kan-card task-owned outside"'];
    expect(splitRouteStyles(source, { sources }).kan).toBe("");
    expect(splitRouteStyles(source, { sources, ownedSubjects: { ".kan-card p": contract.marker } }).kan).toBe("");
    const ownedSubjects = { ".kan-card p": { marker: contract.marker, classes: [contract.marker] } };
    expect(splitRouteStyles(source, { sources, ownedSubjects }).kan).toContain("color: red;");
    ownedSubjects[".kan-card p"].classes.push("outside");
    expect(splitRouteStyles(source, { sources, ownedSubjects }).kan).toBe("");
  });

  it("does not unlock an unproved family by narrowing one of its critical rivals", () => {
    const source = "p.voice-card { padding: 8px; } .kan-card p { padding: 9px; }";
    // Equal specificity for the classed route rule and the anonymous rival.
    const sources = ['"voice-card"', '"kan-card task-owned"'];
    const ownedSubjects = { ".kan-card p": { marker: contract.marker, classes: [contract.marker] } };
    expect(splitRouteStyles(source, { sources, ownedSubjects }).voice).toBe("");
  });

  it("keeps undeclared anonymous subjects conservative and still retains real rivals", () => {
    const source = ".kan-card p { color: red; display: block; } .other-child > p { color: blue; }";
    const sources = ['"kan-card task-owned"', '"other-child"'];
    expect(splitRouteStyles(source, { sources }).kan).toBe("");
    const ownedSubjects = { ".kan-card p": contract.marker };
    expect(splitRouteStyles(source, { sources, ownedSubjects }).kan).toContain("color: red;");
    const competing = splitRouteStyles(source, { sources: ['"kan-card task-owned other-child"'], ownedSubjects });
    expect(competing.critical).toContain("color: red;");
    expect(competing.kan).toContain("display: block;");
  });
});
