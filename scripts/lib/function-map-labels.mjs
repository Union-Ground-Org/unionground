// The part of the function map (config/function-map.json) that
// the worklist form needs: the list and its label names. It imports only
// Node built-ins, because scripts/worklist-issue-create.mjs is a dependency
// of another tool, which takes no dynamic import.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "../..");
export const FUNCTION_MAP_PATH = "config/function-map.json";

export const functionLabel = (id) => `function:${id}`;
export const surfaceLabel = (id) => `surface:${id}`;

export function readFunctionMap(root = ROOT) {
  return JSON.parse(readFileSync(resolve(root, FUNCTION_MAP_PATH), "utf8"));
}
