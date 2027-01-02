// The website's reading of the function list, config/function-map.json
// (docs/contracts/standards-index.md, 2.18; record, area 3). A menu row
// names the view it opens; the list says which function that view belongs to,
// so a function's id is never typed a second time on the website. Where the
// website's menus and the list call a function by the same English name, the
// English table reads it from here (functionName), so that name is written
// once, in the list. Spanish names stay in the Spanish tables: the list holds
// one name per function, in English. Where a menu and the list use different
// names today, the menu keeps its own until one name is chosen (2.18, 5.6).
import functionMap from "../../config/function-map.json" with { type: "json" };

const FUNCTIONS = new Map(functionMap.functions.map((entry) => [entry.id, entry]));

// Each signed-in website view belongs to exactly one function
// (tests/function-map.test.js refuses a view two entries name).
const FUNCTION_BY_VIEW = new Map(
  functionMap.functions.flatMap((entry) => (entry.web ?? []).map((view) => [view, entry])),
);

function listEntry(id) {
  const entry = FUNCTIONS.get(id);
  if (!entry) throw new Error(`config/function-map.json has no function "${id}"`);
  return entry;
}

/** The list's one name for a function, by its id. Throws on an id the list does not have. */
export function functionName(id) {
  return listEntry(id).name;
}

/** The list's function id for a signed-in website view, or null when no entry names that view. */
export function functionIdForView(view) {
  return FUNCTION_BY_VIEW.get(view)?.id ?? null;
}
