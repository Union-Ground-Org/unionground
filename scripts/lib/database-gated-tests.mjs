// #15477: a test case that runs only when the environment names a database
// skips in every CI run unless scripts/run-required-db-proofs.mjs plans its
// file, and that runner finds a file by its -db name. Six files without that
// name held such cases and reported them as skipped for months. This module
// finds those files from what they do, not from what they are called.
//
// A file counts when a skip or an early return in it depends on an environment
// variable, and either that variable names a database (SUPABASE_DB_URL,
// REQUIRE_DB_REPAIR_PROOFS) or the file also reads a database address (a case
// behind RUN_X=1 that then connects to SUPABASE_DB_URL). The file is read
// together with the modules it imports under tests/, so a gate or an address
// kept in a helper counts too. A case that builds its own database, such as the
// offline PostgreSQL suites behind postgresBin, needs no address and is not
// one of these.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MANUAL_ONLY_DB_PROOF_FILES, PROOF_FILES } from "../run-required-db-proofs.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TEST_FILE = /\.(?:test|spec|node-test)\.[cm]?[jt]sx?$/u;
// The phone app and the browser journeys have their own runners and no
// database address.
const OTHER_RUNNERS = /^(?:apps\/mobile|e2e)\//u;
const TEST_API = new Set(["describe", "it", "suite", "test"]);
const ENV_NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/u;
const DATABASE_WORD = "(?:DB|DATABASE|PG|POSTGRES|POSTGRESQL)";
const DATABASE_NAME = new RegExp(`^(?:.*_)?${DATABASE_WORD}(?:_.*)?$|^PG(?:HOST|HOSTADDR|SERVICE)$`, "u");
const DATABASE_ADDRESS = new RegExp(`^(?:.*_)?${DATABASE_WORD}_(?:.*_)?(?:URL|URI|DSN|HOST|CONNECTION|CONNECTION_STRING)$|^PG(?:HOST|HOSTADDR|SERVICE)$`, "u");
const SUFFIXES = ["", ".js", ".jsx", ".mjs", ".ts", ".tsx"];

function children(node) {
  return Object.entries(node)
    .filter(([key]) => !["loc", "start", "end", "extra", "leadingComments", "trailingComments", "innerComments"].includes(key))
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
    .filter((value) => value && typeof value.type === "string");
}

function walk(node, visit) {
  visit(node);
  for (const child of children(node)) walk(child, visit);
}

function some(node, matches) {
  return matches(node) || children(node).some((child) => some(child, matches));
}

const propertyName = (node) => (node.computed ? node.property.value : node.property.name);
const isMember = (node) => node.type === "MemberExpression" || node.type === "OptionalMemberExpression";
const isCall = (node) => node.type === "CallExpression" || node.type === "OptionalCallExpression";
// describe, it.concurrent, test.describe.skip.
function namesTestApi(node) {
  if (isMember(node)) return namesTestApi(node.object);
  return node.type === "Identifier" && TEST_API.has(node.name);
}
// describe(...), it.each(...)(...), describe.skip, or a test context's skip().
const registersOrSkips = (node) => (isCall(node) && (namesTestApi(node.callee) || (isMember(node.callee) && propertyName(node.callee) === "skip")))
  || (isMember(node) && namesTestApi(node));

const isProcessEnv = (node) => isMember(node) && propertyName(node) === "env"
  && (node.object.name === "process" || node.object.type === "MetaProperty");

const returnsEarly = (branch) => branch?.type === "ReturnStatement"
  || (branch?.type === "BlockStatement" && branch.body.some(({ type }) => type === "ReturnStatement"));

// The conditions that decide whether a case runs. An early return counts only
// inside a case or suite: a helper function returns early for its own reasons.
function gateConditions(program) {
  const conditions = [];
  walk(program, (node) => {
    if (node.type === "ConditionalExpression" && [node.consequent, node.alternate].some((branch) => namesTestApi(branch) || some(branch, registersOrSkips))) conditions.push(node.test);
    if (node.type === "LogicalExpression" && [node.left, node.right].some((side) => namesTestApi(side) || some(side, registersOrSkips))) conditions.push(node);
    if (node.type === "IfStatement" && [node.consequent, node.alternate].some((branch) => branch && some(branch, registersOrSkips))) conditions.push(node.test);
    if (isCall(node) && isMember(node.callee) && ["skipIf", "runIf"].includes(propertyName(node.callee))) conditions.push(...node.arguments);
    if (isCall(node) && isMember(node.callee) && propertyName(node.callee) === "skip" && node.arguments.length > 0) conditions.push(node.arguments[0]);
    if (isCall(node) && namesTestApi(node.callee)) {
      for (const callback of node.arguments.filter(({ type }) => type.endsWith("FunctionExpression"))) {
        for (const statement of callback.body.body ?? []) {
          if (statement.type === "IfStatement" && (returnsEarly(statement.consequent) || returnsEarly(statement.alternate))) conditions.push(statement.test);
        }
      }
      for (const argument of node.arguments.filter(({ type }) => type === "ObjectExpression")) {
        conditions.push(...argument.properties.filter(({ key }) => ["skip", "todo"].includes(key?.name ?? key?.value)).map(({ value }) => value).filter(Boolean));
      }
    }
  });
  return conditions;
}

// Every top-level or nested declaration by name. Two declarations of one name
// are both followed: a file named too often is listed once with its reason, a
// file missed skips forever.
function declarations(program) {
  const found = new Map();
  const add = (name, node) => found.set(name, [...(found.get(name) ?? []), node]);
  walk(program, (node) => {
    if (node.type === "VariableDeclarator" && node.init) {
      if (node.id.type === "Identifier") add(node.id.name, node.init);
      if (node.id.type === "ObjectPattern") {
        for (const property of node.id.properties) {
          const local = property.value?.left?.name ?? property.value?.name;
          // const { SUPABASE_DB_URL: url } = process.env
          if (local) add(local, { type: "MemberExpression", computed: false, object: node.init, property: property.key });
        }
      }
    }
    if (node.type === "FunctionDeclaration" && node.id) add(node.id.name, node.body);
    if (node.type === "AssignmentExpression" && node.left.type === "Identifier") add(node.left.name, node.right);
  });
  return found;
}

// The environment variable names an expression depends on.
function environmentNames(expression, declared) {
  const names = new Set();
  const seen = new Set();
  const follow = (node) => walk(node, (inner) => {
    if (isMember(inner) && (isProcessEnv(inner.object) || inner.object.type === "Identifier")) {
      if (ENV_NAME.test(propertyName(inner) ?? "")) names.add(propertyName(inner));
      // process.env[NAME]
      if (inner.computed && inner.property.type === "Identifier") {
        for (const value of declared.get(inner.property.name) ?? []) if (ENV_NAME.test(value.value ?? "")) names.add(value.value);
      }
    }
    if (inner.type !== "Identifier" || seen.has(inner.name)) return;
    seen.add(inner.name);
    for (const value of declared.get(inner.name) ?? []) follow(value);
  });
  follow(expression);
  return names;
}

function testModules(file, read, parse) {
  const modules = new Map();
  const queue = [file];
  while (queue.length) {
    const path = queue.shift();
    if (modules.has(path)) continue;
    const text = read(path);
    if (text === null) continue;
    modules.set(path, text);
    for (const [, specifier] of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/gu)) {
      const base = posix.join(posix.dirname(path), specifier);
      const target = base.startsWith("tests/") && SUFFIXES.map((suffix) => base + suffix).find((candidate) => read(candidate) !== null);
      if (target) queue.push(target);
    }
  }
  if (![...modules.values()].some((text) => new RegExp(`(?:^|[^A-Za-z])(?:[A-Z0-9]+_)*${DATABASE_WORD}_|\\bPG(?:HOST|SERVICE)`, "u").test(text))) return [];
  return [...modules].map(([path, text]) => {
    try {
      return parse(text, { sourceType: "module", plugins: ["jsx", ...(/\.tsx?$/u.test(path) ? ["typescript"] : [])], errorRecovery: true }).program;
    } catch (error) {
      throw new Error(`${path} cannot be read for database-gated cases: ${error.message}`, { cause: error });
    }
  });
}

// The environment variables that decide whether a database case in this file
// runs; empty when it has none. read: repository path -> text, or null.
export function databaseGates(file, read) {
  const programs = testModules(file, read, createRequire(import.meta.url)("@babel/parser").parse);
  const declared = new Map();
  for (const program of programs) {
    for (const [name, nodes] of declarations(program)) declared.set(name, [...(declared.get(name) ?? []), ...nodes]);
  }
  const gates = new Set(programs.flatMap(gateConditions).flatMap((condition) => [...environmentNames(condition, declared)]));
  const readsAddress = programs.some((program) => some(program, (node) => isMember(node) && isProcessEnv(node.object) && DATABASE_ADDRESS.test(propertyName(node) ?? "")));
  return [...gates].filter((name) => DATABASE_NAME.test(name) || readsAddress).sort();
}

export function repositoryTestFiles(root = ROOT) {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0").filter((path) => TEST_FILE.test(path) && !OTHER_RUNNERS.test(path) && existsSync(join(root, path)));
}

export function repositoryReader(root = ROOT) {
  const texts = new Map();
  return (path) => {
    if (!texts.has(path)) {
      let text = null;
      try {
        text = readFileSync(join(root, path), "utf8");
      } catch (error) {
        if (!["ENOENT", "EISDIR"].includes(error.code)) throw error;
      }
      texts.set(path, text);
    }
    return texts.get(path);
  };
}

// One line for each file whose database cases no CI run executes and no entry
// explains; empty when every one is planned or declared.
export function undeclaredDatabaseTests({ files = repositoryTestFiles(), read = repositoryReader(), planned = PROOF_FILES, manual = MANUAL_ONLY_DB_PROOF_FILES } = {}) {
  return files.filter((file) => !planned.includes(file) && !Object.hasOwn(manual, file))
    .map((file) => [file, databaseGates(file, read)]).filter(([, gates]) => gates.length > 0)
    .map(([file, gates]) => `${file}: its cases gated on ${gates.join(", ")} skip in every CI run. In scripts/run-required-db-proofs.mjs, add the file to NAMED_PROOF_FILES so CI runs them, or to MANUAL_ONLY_DB_PROOF_FILES with the reason it stays out and the command that runs it.`);
}
