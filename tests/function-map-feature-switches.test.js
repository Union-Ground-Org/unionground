// @vitest-environment node
// Record #13590, area 5 (docs/contracts/standards-index.md, 2.18): the feature
// switches take each function's id and name from the one function list,
// config/function-map.json, with no second copy.
//
// - Id: a function names the on/off switches that belong to it ("switches").
//   The check (scripts/lib/function-map.mjs) reads the switches the migrations
//   leave defined and fails when one exists that no function names, when a
//   function names one that does not exist, and when two name the same one.
//   This test lists supabase/migrations itself, so a pull request that adds,
//   renames or deletes a switch in a migration runs it before it merges.
// - Name: where a switch's English label is the name of the function it
//   belongs to, the English table reads it from the list (functionName), never
//   a typed copy. Where a switch that stands for a whole function calls it
//   something else, which name wins is a choice to make (2.18, 5.6), so the difference is pinned
//   below: once it is made, change the list or the label
//   and this pin.
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import functionMap from "../config/function-map.json" with { type: "json" };
import { functionMapProblems, readFeatureSwitches } from "../scripts/lib/function-map.mjs";
import { functionName } from "../src/lib/functionMap.js";
import { t } from "../src/lib/i18n.js";
import { isLeftOutSetting } from "../src/lib/organizationSettingsAdmin.js";

const ROOT = process.cwd();
const MIGRATIONS = "supabase/migrations";
const ENGLISH_SETTINGS = "src/lib/i18n/locales/en/settings.js";

const owners = new Map(functionMap.functions.flatMap((entry) => (entry.switches ?? []).map((key) => [key, entry])));

// Switches that turn a whole function on or off and so carry its name.
// Both read the list's name since December 10, 2026.
const WHOLE_FUNCTION_SWITCHES = Object.freeze({
  "features.guidance_onboarding.site_guide": "guide",
  "features.ai_assistant.enabled": "compass",
});
// None left since December 10, 2026.
const NAME_DIFFERENCES = Object.freeze({});

const fixtureSurfaces = (switches) => ({
  webViews: new Map([["messages", ["/m/messages"]]]),
  publicPaths: [],
  appKeys: new Map(),
  appRoutes: [],
  switches,
});
const fixtureMap = (functions) => ({
  surfaces: [{ id: "website", name: "Signed-in website" }],
  groups: [{ id: "member", name: "What a member uses" }, { id: "platform", name: "No single function" }],
  functions,
});

describe("feature switches in the function list", () => {
  it("lists the migrations this test reads, so a migration that changes a switch selects it", () => {
    const sql = readdirSync(resolve(ROOT, MIGRATIONS)).filter((name) => name.endsWith(".sql"));
    expect(sql.length).toBeGreaterThan(100);
    expect(sql.some((name) => readFileSync(resolve(ROOT, MIGRATIONS, name), "utf8").includes("platform_setting_definitions"))).toBe(true);
  });

  it("gives every on/off switch the migrations define to exactly one function, and names no other", () => {
    // A switch of a feature this edition leaves out belongs to no function.
    const switches = readFeatureSwitches().filter((key) => owners.has(key) || !isLeftOutSetting({ key }));
    expect(switches.length).toBeGreaterThan(100);
    expect(switches.every((key) => key.startsWith("features."))).toBe(true);
    // The list of phone screens the whole check also reads is not in this
    // edition, so only the switches are compared here.
    const problems = functionMapProblems(functionMap, { ...fixtureSurfaces(switches) });
    expect(problems.filter((problem) => problem.includes("feature switch"))).toEqual([]);
    for (const key of switches) expect(owners.get(key)?.kind, key).toBe("function");
    expect([...owners.keys()].sort()).toEqual(switches);
  });

  it("reads only switches: a limit, a text and a deleted switch are left out", () => {
    const root = mkdtempSync(join(tmpdir(), "function-map-switches-"));
    try {
      mkdirSync(join(root, MIGRATIONS), { recursive: true });
      writeFileSync(join(root, MIGRATIONS, "20260101000000_a.sql"), [
        "insert into public.platform_setting_definitions values",
        "  ('features.alpha.enabled', 'boolean', 'Alpha'),",
        "  ('features.beta.enabled', 'boolean', 'Beta'),",
        "  ('limits.alpha.days', 'integer', 'Days'),",
        "  ('features.alpha.wording', 'text', 'Wording');",
      ].join("\n"));
      writeFileSync(join(root, MIGRATIONS, "20260102000000_b.sql"),
        "delete from public.platform_setting_definitions where key = 'features.beta.enabled';\n");
      writeFileSync(join(root, MIGRATIONS, "20260103000000_c.sql"), "select ('features.gamma.enabled', 'boolean');\n");
      expect(readFeatureSwitches(root)).toEqual(["features.alpha.enabled"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails a switch no function names, one that does not exist, one named twice, and a switch on an area", () => {
    const functions = [
      { id: "messages", name: "Messages", kind: "function", group: "member", web: ["messages"], switches: ["features.messaging.mentions", "features.gone"] },
      { id: "chat", name: "Chat", kind: "function", group: "member", webInside: "messages", switches: ["features.messaging.mentions"] },
      { id: "looks", name: "Looks", kind: "area", group: "platform", surfaces: ["website"], switches: ["features.looks.dark"] },
    ];
    const problems = functionMapProblems(fixtureMap(functions), fixtureSurfaces(["features.messaging.mentions", "features.looks.dark", "features.unclaimed"]));
    expect(problems).toEqual(expect.arrayContaining([
      "entry looks: an area names no feature switches; each switch belongs to a function",
      "feature switch features.messaging.mentions is named by more than one entry: messages, chat",
      "feature switch features.unclaimed exists and no entry of config/function-map.json names it",
      "messages names feature switch features.gone, which does not exist",
    ]));
  });

  it("reads a switch's English label from the list where it is the name of the switch's function", () => {
    const source = readFileSync(resolve(ROOT, ENGLISH_SETTINGS), "utf8");
    for (const [key, entry] of owners) {
      const label = t("en", `settings.def.${key}.label`);
      if (label !== entry.name) continue;
      expect(source, `${key}: read "${entry.name}" with functionName("${entry.id}")`).toContain(`"settings.def.${key}.label": functionName("${entry.id}"),`);
    }
  });

  it("pins each whole-function switch that names its function in other words until one name is chosen", () => {
    for (const [key, id] of Object.entries(WHOLE_FUNCTION_SWITCHES)) {
      expect(owners.get(key)?.id, key).toBe(id);
      const label = t("en", `settings.def.${key}.label`);
      if (Object.hasOwn(NAME_DIFFERENCES, key)) {
        expect(label, key).toBe(NAME_DIFFERENCES[key]);
        expect(label, `${key} now matches the list: drop it from NAME_DIFFERENCES`).not.toBe(functionName(id));
      } else {
        expect(label, key).toBe(functionName(id));
      }
    }
  });
});
