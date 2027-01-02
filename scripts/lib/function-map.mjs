// The function map (config/function-map.json): one list of the
// product's functions, config/function-map.json, checked against the three
// places that say which screens exist: the website's route registry
// (src/lib/appRoutes.js), the public pages (scripts/public-route-metadata.mjs)
// and the phone apps' inventory (config/native-function-sweep-inventory.json).
// A route none of the list's entries names, or an entry naming a route that
// does not exist, is a problem, so the list cannot drift from the product.
// The feature switches are checked the same way against the switch
// definitions the migrations leave active (record #13590, area 5): each
// on/off switch belongs to exactly one function, which names it.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { FUNCTION_MAP_PATH, ROOT, functionLabel, surfaceLabel } from "./function-map-labels.mjs";

export { FUNCTION_MAP_PATH, ROOT, functionLabel, readFunctionMap, surfaceLabel } from "./function-map-labels.mjs";
export const FUNCTION_MAP_DOCUMENT = "docs/function-map.md";
const INVENTORY_PATH = "config/native-function-sweep-inventory.json";
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
// GitHub refuses a label name over 50 characters.
const LABEL_MAX = 50;
const APP_SURFACES = Object.freeze(["iphone", "android"]);
const FEATURE_SCREEN = "feature/[key].tsx";
// webInside: where a function with no website page of its own is found on the
// website, either inside another view or in the shell (the top bar or a dialog).
const WEB_SHELL = "shell";
// webInsideAlso: further website views that give the same function a page of
// its own there, as [{ view, paths }] (the Admin desk and the President's desk
// both open Chapter agreements' document exchange).
const insideAlso = (entry) => (Array.isArray(entry.webInsideAlso) ? entry.webInsideAlso : []);
// Every [view, path] a function claims inside another view's pages.
function insidePathClaims(entry) {
  const own = entry.webInside && entry.webInside !== WEB_SHELL && Array.isArray(entry.webInsidePaths)
    ? entry.webInsidePaths.map((path) => [entry.webInside, path]) : [];
  const also = insideAlso(entry).flatMap((item) => (Array.isArray(item?.paths) ? item.paths.map((path) => [item.view, path]) : []));
  return [...own, ...also];
}
const MIGRATIONS = "supabase/migrations";

// The on/off feature switches the migrations leave defined, read the way
// tests/feature-switches.test.js reads every setting definition: a row
// inserted into public.platform_setting_definitions adds its key, and a
// later delete of that key removes it. Limits and texts are not switches.
export function readFeatureSwitches(root = ROOT) {
  const dir = resolve(root, MIGRATIONS);
  const active = new Map();
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".sql")).sort()) {
    const sql = readFileSync(resolve(dir, name), "utf8");
    if (!sql.includes("platform_setting_definitions")) continue;
    for (const match of sql.matchAll(/\(\s*'([a-z0-9_]+\.[a-z0-9_.]+)'\s*,\s*'(boolean|integer|text|text_list)'/gi)) active.set(match[1], match[2]);
    for (const match of sql.matchAll(/delete\s+from\s+public\.platform_setting_definitions\s+where\s+key\s*=\s*'([a-z0-9_]+\.[a-z0-9_.]+)'/gi)) active.delete(match[1]);
  }
  return [...active].filter(([, kind]) => kind === "boolean").map(([key]) => key).sort();
}

// What exists today, read from the product's own registries.
export async function readSurfaces(root = ROOT) {
  const { MEMBER_PATH_VIEWS, STAFF_TOOL_PATH_VIEWS, SPA_ROUTE_PATHS } = await import("../../src/lib/appRoutes.js");
  const { PUBLIC_STATIC_ROUTES } = await import("../public-route-metadata.mjs");
  const inventory = JSON.parse(readFileSync(resolve(root, INVENTORY_PATH), "utf8"));

  const webViews = new Map();
  for (const [path, view] of [...Object.entries(MEMBER_PATH_VIEWS), ...Object.entries(STAFF_TOOL_PATH_VIEWS)]) {
    if (!webViews.has(view)) webViews.set(view, []);
    if (!webViews.get(view).includes(path)) webViews.get(view).push(path);
  }
  const publicPaths = [...new Set(["/", ...PUBLIC_STATIC_ROUTES,
    ...SPA_ROUTE_PATHS.filter((path) => !path.startsWith("/m"))])];

  const appKeys = new Map(inventory.features.map((key) => [key, { roles: [], title: null }]));
  for (const role of inventory.roles) {
    for (const { key } of role.functions) {
      if (!appKeys.has(key)) appKeys.set(key, { roles: [], title: null });
      if (!appKeys.get(key).roles.includes(role.label)) appKeys.get(key).roles.push(role.label);
    }
    for (const destination of role.destinations) {
      if (destination.feature && appKeys.has(destination.feature)) appKeys.get(destination.feature).title ??= destination.title?.en ?? null;
    }
  }
  // feature/[key].tsx is the one screen file behind every phone function key,
  // so the keys above stand for it.
  const appRoutes = Object.entries(inventory.routes).filter(([file, route]) => route.kind !== "system" && file !== FEATURE_SCREEN).map(([file]) => file);
  return { webViews, publicPaths, appKeys, appRoutes, switches: readFeatureSwitches(root) };
}

// The surfaces an entry is on: typed for an area, read from its routes for a function.
const appHosts = (entry) => Array.isArray(entry.appsInside) ? entry.appsInside
  : typeof entry.appsInside === "string" ? [entry.appsInside] : [];

export function surfacesOf(entry) {
  if (entry.kind === "area") return Array.isArray(entry.surfaces) ? [...entry.surfaces] : [];
  return [
    ...(Array.isArray(entry.publicPaths) && entry.publicPaths.length ? ["public-site"] : []),
    ...((Array.isArray(entry.web) && entry.web.length) || entry.webInside ? ["website"] : []),
    ...(((Array.isArray(entry.apps?.keys) && entry.apps.keys.length) || (Array.isArray(entry.apps?.routes) && entry.apps.routes.length) || appHosts(entry).length) ? APP_SURFACES : []),
  ];
}

function claims(map, read) {
  const owners = new Map();
  for (const entry of map.functions ?? []) {
    const values = read(entry);
    if (!Array.isArray(values)) continue;
    for (const value of values) {
      if (!owners.has(value)) owners.set(value, []);
      owners.get(value).push(entry.id);
    }
  }
  return owners;
}

function coverageProblems(what, existing, owners) {
  const problems = [];
  for (const value of existing) {
    const ids = owners.get(value) ?? [];
    if (!ids.length) problems.push(`${what} ${value} exists and no entry of ${FUNCTION_MAP_PATH} names it`);
    if (ids.length > 1) problems.push(`${what} ${value} is named by more than one entry: ${ids.join(", ")}`);
  }
  for (const [value, ids] of owners) {
    if (!existing.includes(value)) problems.push(`${ids.join(", ")} names ${what} ${value}, which does not exist`);
  }
  return problems;
}

export function functionMapProblems(map, surfaces) {
  const problems = [];
  const surfaceIds = (map.surfaces ?? []).map((surface) => surface.id);
  const groupIds = (map.groups ?? []).map((group) => group.id);
  const ids = new Set();
  const names = new Set();
  for (const entry of map.functions ?? []) {
    const at = `entry ${entry.id ?? "(no id)"}`;
    if (!ID.test(entry.id ?? "")) problems.push(`${at}: the id is lowercase words joined by hyphens`);
    else if (functionLabel(entry.id).length > LABEL_MAX) problems.push(`${at}: its label ${functionLabel(entry.id)} is over ${LABEL_MAX} characters`);
    if (ids.has(entry.id)) problems.push(`${at}: the id is used twice`);
    ids.add(entry.id);
    const name = String(entry.name ?? "").trim();
    if (!name) problems.push(`${at}: a name is required`);
    if (names.has(name.toLowerCase())) problems.push(`${at}: the name "${name}" is used by another entry; each function has one name of its own`);
    names.add(name.toLowerCase());
    if (!groupIds.includes(entry.group)) problems.push(`${at}: unknown group ${entry.group}`);
    if (entry.kind === "area") {
      if (entry.web || entry.publicPaths || entry.apps || entry.appsInside || entry.webInsidePaths || entry.webInsideAlso) problems.push(`${at}: an area names no routes; a function does`);
      if (entry.switches) problems.push(`${at}: an area names no feature switches; each switch belongs to a function`);
      if (!Array.isArray(entry.surfaces) || !entry.surfaces.length) problems.push(`${at}: an area lists its surfaces`);
      else for (const surface of entry.surfaces) if (!surfaceIds.includes(surface)) problems.push(`${at}: unknown surface ${surface}`);
    } else if (entry.kind === "function") {
      if (entry.surfaces) problems.push(`${at}: a function's surfaces come from its routes and are not typed`);
      if (entry.web !== undefined && !Array.isArray(entry.web)) problems.push(`${at}: web must be a list`);
      if (entry.publicPaths !== undefined && !Array.isArray(entry.publicPaths)) problems.push(`${at}: publicPaths must be a list`);
      if (entry.switches !== undefined && !Array.isArray(entry.switches)) problems.push(`${at}: switches must be a list`);
      if (entry.apps !== undefined && (typeof entry.apps !== "object" || entry.apps === null || Array.isArray(entry.apps))) problems.push(`${at}: apps must be an object`);
      if (entry.apps?.keys !== undefined && !Array.isArray(entry.apps.keys)) problems.push(`${at}: apps.keys must be a list`);
      if (entry.apps?.routes !== undefined && !Array.isArray(entry.apps.routes)) problems.push(`${at}: apps.routes must be a list`);
      if (!surfacesOf(entry).length) problems.push(`${at}: a function names at least one screen (web, publicPaths or apps)`);
      if (entry.webInside && Array.isArray(entry.web) && entry.web.length) problems.push(`${at}: webInside is for a function with no website page of its own`);
      if (entry.webInside && entry.webInside !== WEB_SHELL && !surfaces.webViews.has(entry.webInside)) problems.push(`${at}: webInside names the website view ${entry.webInside}, which does not exist`);
      if (entry.webInsidePaths !== undefined) {
        if (!Array.isArray(entry.webInsidePaths) || entry.webInsidePaths.length === 0) {
          problems.push(`${at}: webInsidePaths must be a non-empty list of paths`);
        } else if (!entry.webInside || entry.webInside === WEB_SHELL) {
          problems.push(`${at}: webInsidePaths requires a website view in webInside`);
        } else {
          const viewPaths = surfaces.webViews.get(entry.webInside) ?? [];
          for (const path of entry.webInsidePaths) {
            if (!viewPaths.includes(path)) problems.push(`${at}: webInsidePaths names ${path}, which is not in website view ${entry.webInside}`);
          }
        }
      }
      if (entry.webInsideAlso !== undefined) {
        if (!Array.isArray(entry.webInsideAlso) || entry.webInsideAlso.length === 0) {
          problems.push(`${at}: webInsideAlso must be a non-empty list of { view, paths }`);
        } else if (!entry.webInside || entry.webInside === WEB_SHELL) {
          problems.push(`${at}: webInsideAlso requires a website view in webInside`);
        } else {
          for (const item of entry.webInsideAlso) {
            const view = item?.view;
            if (!view || view === WEB_SHELL || view === entry.webInside || !surfaces.webViews.has(view)) {
              problems.push(`${at}: webInsideAlso names the website view ${view}, which is not another existing view`);
            } else if (!Array.isArray(item.paths) || item.paths.length === 0) {
              problems.push(`${at}: webInsideAlso for view ${view} must list its paths`);
            } else {
              const viewPaths = surfaces.webViews.get(view) ?? [];
              for (const path of item.paths) {
                if (!viewPaths.includes(path)) problems.push(`${at}: webInsideAlso names ${path}, which is not in website view ${view}`);
              }
            }
          }
        }
      }
      // Embedded controls refer to the existing phone destination without taking ownership of it.
      if (entry.appsInside !== undefined) {
        const hosts = appHosts(entry);
        if (entry.apps) problems.push(`${at}: appsInside is for a function with no phone destination of its own`);
        if (!hosts.length || hosts.some((host) => typeof host !== "string" || !host) || new Set(hosts).size !== hosts.length) {
          problems.push(`${at}: appsInside must name one or more distinct phone destinations`);
        } else {
          for (const host of hosts) {
            if (!surfaces.appKeys.has(host) && !surfaces.appRoutes.includes(host)) {
              problems.push(`${at}: appsInside names the phone destination ${host}, which does not exist`);
            }
          }
        }
      }
    } else {
      problems.push(`${at}: kind is function or area`);
    }
  }
  for (const [path, owners] of claims(map, (entry) => insidePathClaims(entry).map(([, path]) => path))) {
    if (owners.length > 1) problems.push(`website section path ${path} is named by more than one entry: ${owners.join(", ")}`);
  }
  problems.push(
    ...coverageProblems("website view", [...surfaces.webViews.keys()], claims(map, (entry) => entry.web)),
    ...coverageProblems("public address", surfaces.publicPaths, claims(map, (entry) => entry.publicPaths)),
    ...coverageProblems("phone function", [...surfaces.appKeys.keys()], claims(map, (entry) => entry.apps?.keys)),
    ...coverageProblems("phone screen", surfaces.appRoutes, claims(map, (entry) => entry.apps?.routes)),
    ...coverageProblems("feature switch", surfaces.switches ?? [], claims(map, (entry) => entry.switches)),
  );
  return problems;
}

const code = (values) => values.map((value) => `\`${value}\``).join(", ");

// The map at three levels of zoom, all drawn from the same list.
export function renderFunctionMap(map, surfaces) {
  const functions = map.functions;
  // the file carries no running counts and no table
  // whose rows sit on neighbouring lines, so two pull requests that add,
  // rename or change different entries touch lines a blank line apart and
  // merge without a conflict (#13680 and #13701 collided on two table rows).
  const SCREENS = [["public-site", "Public website"], ["website", "Signed-in website"], ["iphone", "iPhone"], ["android", "Android"]];
  const screensOf = (entry) => SCREENS.filter(([surface]) => surfacesOf(entry).includes(surface)).map(([, name]) => name);
  const lines = [
    "# Union Ground function map",
    "",
    `Generated from \`${FUNCTION_MAP_PATH}\` by \`node scripts/function-map.mjs --write\`. Do not edit this file by hand:`,
    "change the list and run the command. `tests/function-map.test.js` fails when the two disagree, or when a",
    "screen exists that the list does not name.",
    "",
    "## Level 1. Surfaces",
    "",
    "```mermaid",
    "flowchart TD",
    "  public[\"Public website\"]",
    "  public -->|\"Sign in, by invitation only\"| account((One account))",
    "  account --> website[\"Signed-in website\"]",
    "  account --> iphone[\"iPhone app\"]",
    "  account --> android[\"Android app\"]",
    "  website --> data[(One database)]",
    "  iphone --> data",
    "  android --> data",
    "  data -.-> outside[\"Outside the screen\"]",
    "```",
    "",
    ...map.surfaces.flatMap((surface) => [`- ${surface.name}: \`${surfaceLabel(surface.id)}\``, ""]),
    "## Level 2. Functions by surface",
    "",
  ];
  for (const group of map.groups) {
    const entries = functions.filter((entry) => entry.group === group.id);
    if (!entries.length) continue;
    lines.push(`### ${group.name}`, "");
    for (const entry of entries) {
      const screens = screensOf(entry);
      lines.push(`- **${entry.name}**, \`${functionLabel(entry.id)}\`${screens.length ? `: ${screens.join(", ")}` : ""}.${entry.standard ? ` Standard ${entry.standard}.` : ""}`, "");
    }
  }
  const claimedInsidePaths = new Map();
  for (const entry of functions) {
    for (const [view, path] of insidePathClaims(entry)) {
      if (!claimedInsidePaths.has(view)) claimedInsidePaths.set(view, new Set());
      claimedInsidePaths.get(view).add(path);
    }
  }
  lines.push("## Level 3. Where each function lives", "");
  for (const entry of functions.filter((candidate) => candidate.kind === "function")) {
    lines.push(`### ${entry.name}`, "", `- Id: \`${entry.id}\``);
    if (entry.publicPaths?.length) lines.push(`- Public website: ${code(entry.publicPaths)}`);
    for (const view of entry.web ?? []) {
      const claimed = claimedInsidePaths.get(view);
      const paths = (surfaces.webViews.get(view) ?? []).filter((path) => !claimed?.has(path));
      lines.push(`- Signed-in website, view \`${view}\`: ${code(paths)}`);
    }
    if (entry.webInside) {
      lines.push(entry.webInside === WEB_SHELL
        ? "- Signed-in website: in the shell (the top bar or a dialog), with no page of its own"
        : entry.webInsidePaths?.length
          ? `- Signed-in website, inside view \`${entry.webInside}\`: ${code(entry.webInsidePaths)}`
          : `- Signed-in website: inside the \`${entry.webInside}\` view, with no page of its own`);
      for (const item of insideAlso(entry)) {
        if (Array.isArray(item?.paths) && item.paths.length) lines.push(`- Signed-in website, inside view \`${item.view}\`: ${code(item.paths)}`);
      }
    }
    for (const key of entry.apps?.keys ?? []) {
      const { roles = [], title = null } = surfaces.appKeys.get(key) ?? {};
      lines.push(`- Phone apps, function \`${key}\`${title ? `, titled "${title}"` : ""}${roles.length ? `: ${roles.join(", ")}` : ""}`);
    }
    if (entry.apps?.routes?.length) lines.push(`- Phone apps, screens: ${code(entry.apps.routes)}`);
    if (appHosts(entry).length) lines.push(`- Phone apps: inside ${code(appHosts(entry))}, with no screen of its own`);
    if (entry.switches?.length) lines.push(`- Feature switches: ${code(entry.switches)}`);
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

// Open worklist records by function and by surface, from their labels.
export function pendingByLabel(map, issues) {
  const count = (prefix, ids) => Object.fromEntries(ids.map((id) => [id, issues.filter((issue) => issue.labels.includes(`${prefix}:${id}`)).map((issue) => issue.number)]));
  const known = new Set([...map.functions.map((entry) => functionLabel(entry.id)), ...map.surfaces.map((surface) => surfaceLabel(surface.id))]);
  return {
    functions: count("function", map.functions.map((entry) => entry.id)),
    surfaces: count("surface", map.surfaces.map((surface) => surface.id)),
    unlabelled: issues.filter((issue) => !issue.labels.some((label) => label.startsWith("function:")) || !issue.labels.some((label) => label.startsWith("surface:"))).map((issue) => issue.number),
    unknown: issues.flatMap((issue) => issue.labels.filter((label) => /^(?:function|surface):/u.test(label) && !known.has(label)).map((label) => `#${issue.number} ${label}`)),
  };
}
