// The phone apps' reading of the function list, config/function-map.json
// (docs/contracts/standards-index.md, 2.18; record #13590, area 4). A phone
// menu row names the function key or screen it opens; the list says which
// function owns that key or screen, so a function's id is never typed a
// second time in the apps. Where a phone menu and the list call a function by
// the same English name, the menu reads it from here (functionName), so that
// name is written once, in the list. Spanish follows the English through the
// apps' copy tables, as before. Where a phone menu and the list use different
// names today, the menu keeps its own until one is chosen (2.18, 5.6).
import functionMap from '../../../../config/function-map.json';

type FunctionEntry = {
  id: string;
  name: string;
  apps?: { keys?: string[]; routes?: string[] } | null;
};

const ENTRIES: readonly FunctionEntry[] = functionMap.functions;
const FUNCTIONS = new Map(ENTRIES.map((entry) => [entry.id, entry]));

// Each phone function key and each phone screen belongs to exactly one entry
// (tests/function-map.test.js refuses a key or screen two entries name).
const FUNCTION_BY_APP_KEY = new Map(ENTRIES.flatMap((entry) => (entry.apps?.keys ?? []).map((key) => [key, entry] as const)));
const FUNCTION_BY_APP_ROUTE = new Map(ENTRIES.flatMap((entry) => (entry.apps?.routes ?? []).map((route) => [route, entry] as const)));

/** The list's one name for a function, by its id. Throws on an id the list does not have. */
export function functionName(id: string): string {
  const entry = FUNCTIONS.get(id);
  if (!entry) throw new Error(`config/function-map.json has no function "${id}"`);
  return entry.name;
}

/** The list's function id for a phone function key, or null when no entry names that key. */
export function functionIdForAppKey(key: string): string | null {
  return FUNCTION_BY_APP_KEY.get(key)?.id ?? null;
}

/** The list's function id for a phone screen file (for example "(tabs)/home.tsx"), or null. */
export function functionIdForAppRoute(route: string): string | null {
  return FUNCTION_BY_APP_ROUTE.get(route)?.id ?? null;
}
