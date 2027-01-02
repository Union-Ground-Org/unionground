#!/usr/bin/env node
// The function map's command (config/function-map.json).
//   --check    exit 1 when the list and the product disagree, or the drawn map is stale (default)
//   --write    redraw docs/function-map.md from config/function-map.json
//   --labels   print the label for every function and surface, one per line
//   --pending  open worklist records by function and by surface, read from GitHub
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  FUNCTION_MAP_DOCUMENT, ROOT, functionLabel, functionMapProblems, pendingByLabel, readFunctionMap, readSurfaces, renderFunctionMap, surfaceLabel,
} from "./lib/function-map.mjs";

const REPOSITORY = "Union-Ground-Org/union-onward";

export function openWorklistIssues(run = execFileSync) {
  const output = run("gh", ["issue", "list", "--repo", REPOSITORY, "--label", "worklist", "--state", "open", "--limit", "2000", "--json", "number,title,labels"],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 120_000 });
  return JSON.parse(output).map((issue) => ({ number: issue.number, title: issue.title, labels: issue.labels.map((label) => label.name) }));
}

export async function main(argv = process.argv.slice(2), { log = console.log, run = execFileSync } = {}) {
  const mode = argv[0] ?? "--check";
  const map = readFunctionMap();
  const surfaces = await readSurfaces();
  if (mode === "--labels") {
    for (const entry of map.functions) log(functionLabel(entry.id));
    for (const surface of map.surfaces) log(surfaceLabel(surface.id));
    return 0;
  }
  const problems = functionMapProblems(map, surfaces);
  if (problems.length) {
    for (const problem of problems) log(problem);
    return 1;
  }
  const document = renderFunctionMap(map, surfaces);
  const target = resolve(ROOT, FUNCTION_MAP_DOCUMENT);
  if (mode === "--write") {
    writeFileSync(target, document);
    log(`${FUNCTION_MAP_DOCUMENT} written`);
    return 0;
  }
  if (mode === "--pending") {
    const pending = pendingByLabel(map, openWorklistIssues(run));
    for (const [title, groups, names] of [["By function", pending.functions, map.functions], ["By surface", pending.surfaces, map.surfaces]]) {
      log(title);
      for (const { id, name } of names) if (groups[id].length) log(`  ${name}: ${groups[id].length} (${groups[id].map((number) => `#${number}`).join(", ")})`);
    }
    log(`Without a function or a surface label: ${pending.unlabelled.length}${pending.unlabelled.length ? ` (${pending.unlabelled.map((number) => `#${number}`).join(", ")})` : ""}`);
    for (const line of pending.unknown) log(`Unknown label: ${line}`);
    return 0;
  }
  if (mode !== "--check") {
    log("Usage: node scripts/function-map.mjs [--check | --write | --labels | --pending]");
    return 2;
  }
  let current = "";
  try { current = readFileSync(target, "utf8"); } catch { /* a missing map is a stale map */ }
  if (current !== document) {
    log(`${FUNCTION_MAP_DOCUMENT} is stale: run node scripts/function-map.mjs --write`);
    return 1;
  }
  log("The function map matches the product.");
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = await main();
