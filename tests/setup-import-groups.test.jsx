// #9491: the setup review brings regions, districts, divisions and departments
// in as groups. Check answers with what would be added, moved, left as it is
// or refused, and why; Create sends back the mark of what was read. A database
// without that import gets the request the page sent before. Fictional values.
import axe from "axe-core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SetupReviewPage } from "../src/features/orgSetup/SetupReviewPage.jsx";
import { importOrganizationStructure } from "../src/features/orgSetup/setupApi.js";
import { buildSetupPayload, groupsNotSupported, importPlan, newOwnRow, rowForErrorPath, rowIssues } from "../src/features/orgSetup/setupPayload.js";
import { t } from "../src/lib/i18n.js";
import "../src/lib/i18n/allLanguages.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";

const ORG = "a1b2c3d4-0000-4000-8000-000000000001";
const SEEN = "0123456789abcdef0123456789abcdef";
const BOXES = "fedcba9876543210fedcba9876543210";
const LIVE = { available: true, releaseLabel: "20260924-01", releasedOn: "2026-09-25", dataAsOf: "2026-09-24", counts: {} };
const PROFILE = {
  found: true,
  organization: { key: "olms-900000001", name: "Example Workers" },
  subunits: [
    { key: "t-north", parentKey: null, kind: "region", name: "North region", asOf: "2026-08-01" },
    { key: "t-council", parentKey: "t-north", kind: "council", name: "Joint council" },
    { key: "t-river", parentKey: "t-council", kind: "chapter", name: "Riverbend" },
    { key: "t-lake", parentKey: "t-north", kind: "chapter", name: "Lakeside" },
    { key: "t-fleet", parentKey: "t-river", kind: "department", name: "Fleet" },
  ],
};
const attestation = { suppliedBy: "Example Admin", suppliedOn: "2026-12-24", authority: "The board asked me" };
const tr = (key, values) => t("en", `unions.setup.${key}`, values);

// What the database would answer, for the rows the request names.
function planFor(payload, answers = {}, extra = {}) {
  const rows = payload.groups.items.map((item, index) => ({
    index, key: item.groupKey, kind: item.kind, name: item.name ?? "", action: "create", reason: "new", place: item.parentKey ? "North region" : "",
    ...answers[item.groupKey.slice(4)],
  }));
  return { rows, seen: SEEN, keptNodes: [], unchanged: false, ...extra };
}
const ok = (payload, dry, answers, extra) => ({ dryRun: dry, committed: !dry, errors: [], counts: {}, groups: planFor(payload, answers, extra) });

// The app around the page: what is typed stays when another page is opened.
function App({ lang, children }) {
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={useKeeper("one")}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const asksToDiscard = () => {
  act(() => { allowWorkspaceNavigation("/m/x", { scopeChange: true }); });
  return screen.queryByRole("dialog", { name: /^Discard unsaved changes to / }) !== null;
};

function open(respond, { lang = "en", chapters = [{ id: "example-old", name: "Lakeside" }] } = {}) {
  const sent = [];
  const auth = { rpc: async (name, args) => {
    if (name !== "import_organization_structure") return { data: null, error: { code: "PGRST202", message: "missing" } };
    sent.push(args);
    return respond(args.p_payload, args.p_dry_run, sent.length);
  } };
  const catalog = { rpc: async (name) => {
    if (name === "get_union_catalog_status") return { data: LIVE, error: null };
    if (name === "search_union_catalog") return { data: { rows: [{ key: "olms-900000001", name: "Example Workers" }] }, error: null };
    if (name === "get_union_catalog_profile") return { data: PROFILE, error: null };
    return { data: null, error: { code: "PGRST202", message: "missing" } };
  } };
  const onNotice = vi.fn(), reload = vi.fn();
  const page = <SetupReviewPage api={{ getOrganizationCatalogPlacement: async () => null, importOrganizationStructure: (hat, body, dry) => importOrganizationStructure(auth, hat, body, dry) }}
    data={{ member: { organizationId: ORG, fullName: "Example Admin" } }} organization={{ chapters }} catalogClient={catalog} onNotice={onNotice} reload={reload} />;
  const show = (node) => <App lang={lang}><div key={node === page ? "page" : "away"}>{node}</div></App>;
  const { rerender } = render(show(page));
  return { sent, onNotice, reload, leave: () => rerender(show(<p>Messages</p>)), comeBack: () => rerender(show(page)) };
}
async function fill(lang = "en") {
  const word = (key) => t(lang, `unions.setup.${key}`);
  const radio = await screen.findByRole("radio", { name: word("choicePublicRecord") });
  await waitFor(() => expect(radio).toBeEnabled());
  fireEvent.click(radio);
  fireEvent.change(screen.getByLabelText(word("searchLabel")), { target: { value: "Example" } });
  fireEvent.click(within(screen.getByLabelText(word("searchLabel")).closest("form")).getByRole("button", { name: word("searchButton") }));
  fireEvent.click(await screen.findByRole("radio", { name: "Example Workers" }));
  const bring = await screen.findByRole("button", { name: word("importButton") });
  await waitFor(() => expect(bring).toBeEnabled());
  fireEvent.click(bring);
  fireEvent.change(await screen.findByLabelText(word("authority")), { target: { value: attestation.authority } });
}
const press = async (name) => {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => { expect(button).toBeEnabled(); expect(button).not.toHaveAttribute("aria-disabled", "true"); });
  fireEvent.click(button);
};
const checkIt = () => press(/^Check \d+ items$/);
const plan = () => screen.findByRole("region", { name: tr("plan.title") });

afterEach(cleanup);

describe("the request", () => {
  const rows = [
    { ...newOwnRow("North region", "region", "t-north"), origin: "catalog" },
    { ...newOwnRow("Joint council", "council", "t-council"), origin: "catalog", parentId: "t-north" },
    { ...newOwnRow("Riverbend", "chapter", "t-river"), origin: "catalog", parentId: "t-council" },
    { ...newOwnRow("Fleet", "department", "t-fleet"), origin: "catalog", parentId: "t-river" },
    newOwnRow("Our division", "division", "own-1"),
    newOwnRow("Front office", "office", "own-2"),
  ];
  const build = (extra) => buildSetupPayload({ organizationId: ORG, organizationName: "Example Workers", rows, attestation, groups: true, ...extra });

  it("names only the four group types and the chapters, under the nearest of them above", async () => {
    const payload = await build();
    expect(payload.groups).toEqual({ organizationId: ORG, items: [
      { groupKey: "cat:t-north", kind: "region", name: "North region" },
      { groupKey: "cat:t-river", kind: "chapter", parentKey: "cat:t-north", chapterKey: payload.chapters[0].chapterKey },
      { groupKey: "cat:t-fleet", kind: "department", parentKey: "cat:t-river", name: "Fleet" },
      { groupKey: "own:own-1", kind: "division", name: "Our division" },
    ] });
    // The chart keeps every box and its own parents.
    expect(payload.charts.union.nodes.map(({ nodeKind }) => nodeKind)).toEqual(["organization", "division", "division", "chapter", "team", "division", "team"]);
  });

  it("repeats every key, whatever the chart title or the existing chapters, and sends no groups part when told not to", async () => {
    const first = await build({ nodeSalt: "one" });
    const again = await build({ nodeSalt: "two", existingChapterIds: [first.chapters[0].chapterKey] });
    expect(again).toEqual(first);
    const renamed = await build({ organizationName: "New title" });
    expect(renamed.groups.items.map(({ groupKey }) => groupKey)).toEqual(first.groups.items.map(({ groupKey }) => groupKey));
    expect(renamed.charts.union.nodes.map(({ nodeKey }) => nodeKey)).toEqual(first.charts.union.nodes.map(({ nodeKey }) => nodeKey));
    expect(await build({ groups: false })).not.toHaveProperty("groups");
  });

  it("survives a list whose parents form a loop, and points a group fault at its row", async () => {
    const loop = [{ ...newOwnRow("A", "council", "a"), parentId: "b" }, { ...newOwnRow("B", "council", "b"), parentId: "a" }, { ...newOwnRow("C", "region", "c"), parentId: "a" }];
    const payload = await buildSetupPayload({ organizationId: ORG, organizationName: "Example", rows: loop, attestation, groups: true });
    expect(payload.groups.items).toEqual([{ groupKey: "own:c", kind: "region", name: "C" }]);
    expect(rowForErrorPath("groups.items[0].name", loop, payload)?.id).toBe("c");
    expect(rowForErrorPath("groups.items[7]", loop, payload)).toBeNull();
    expect(rowForErrorPath("groups.items[0]", loop, {})).toBeNull();
  });

  it("lets two districts share a name in different regions and leaves a known chapter to the import", () => {
    const at = (id, parentId) => ({ ...newOwnRow("District 1", "district", id), parentId });
    const known = { ...newOwnRow("Lakeside", "chapter", "k"), origin: "catalog" };
    expect(rowIssues([known], ["lakeside"], { groups: true })).toEqual({});
    expect(rowIssues([at("a", "x"), at("b", "x")], [], { groups: true })).toEqual({ a: ["duplicateName"], b: ["duplicateName"] });
    // Two councils of one region are boxes only, so their districts would stand side by side.
    const council = (id) => ({ ...newOwnRow(`Council ${id}`, "council", id), parentId: "r" });
    expect(rowIssues([newOwnRow("Region", "region", "r"), council("x"), council("y"), at("a", "x"), at("b", "y")], [], { groups: true })).toEqual({ a: ["duplicateName"], b: ["duplicateName"] });
    const region = (id) => newOwnRow(`Region ${id}`, "region", id);
    expect(rowIssues([region("x"), region("y"), at("a", "x"), at("b", "y")], [], { groups: true })).toEqual({});
    expect(rowIssues([newOwnRow("Lakeside", "chapter", "o")], ["lakeside"], { groups: true })).toEqual({ o: ["duplicateName"] });
    expect(rowIssues([at("a", "x"), at("b", "y"), known], ["lakeside"])).toEqual({ a: ["duplicateName"], b: ["duplicateName"], k: ["duplicateName"] });
    expect(rowIssues([newOwnRow("N".repeat(121), "region", "r")])).toEqual({ r: ["needsShorterName"] });
  });

  it("reads a plan by key and nothing out of an answer without one", async () => {
    const payload = await build();
    const kept = payload.charts.union.nodes[2].nodeKey;
    const read = importPlan({ groups: planFor(payload, {}, { keptNodes: [kept] }) }, rows, payload);
    expect(read.lines.map(({ id, action, chartOnly = false }) => [id, action, chartOnly])).toEqual([
      ["t-north", "create", false], ["t-council", "keep", true], ["t-river", "create", false], ["t-fleet", "create", false], ["own-1", "create", false], ["own-2", "create", true]]);
    expect(read).toMatchObject({ seats: 0, unchanged: false, seen: SEEN });
    for (const answer of [null, {}, { groups: null }, { groups: { rows: "x" } }]) expect(importPlan(answer, rows, payload)).toBeNull();
    expect(groupsNotSupported({ errors: [{ path: "", code: "unknown_property" }] })).toBe(true);
    expect(groupsNotSupported({ errors: [{ path: "groups", code: "unknown_property" }] })).toBe(false);
    expect(groupsNotSupported(null)).toBe(false);
  });
});

describe("what the Admin reads", () => {
  const ANSWERS = {
    "t-lake": { action: "move", reason: "new_place", from: "", place: "North region", effects: { gainsCount: 7, losesCount: 1, settingsReleased: true, settings: ["forms"],
      gains: [{ name: "Avery Example", role: "coordinator" }, { name: null, role: "vp" }], loses: [{ name: "Blair Example", role: "steward" }],
      timeZone: "America/New_York", timeZoneAfter: "America/Chicago", noticesGained: 1, noticesLost: 2 } },
    "t-north": { action: "keep", reason: "already_here", yours: { name: "The North" } },
    "t-river": { action: "keep", reason: "placed_by_admin", yours: { place: "My own region" }, place: "The North" },
    "t-fleet": { elsewhere: "My own region / Fleet", place: "The North / Riverbend" },
  };

  it("shows every row with its place and reason before Create, and Create sends back what was read", async () => {
    const { sent, onNotice, reload } = open((body, dry) => ({ data: ok(body, dry, ANSWERS), error: null }));
    await fill();
    await checkIt();
    const section = await plan();
    await waitFor(() => expect(screen.getByRole("heading", { name: tr("plan.title") })).toHaveFocus());
    expect(sent).toHaveLength(1);
    expect(sent[0].p_payload.groups).not.toHaveProperty("seen");
    const line = (name) => within(section).getByText(name).closest("li");
    expect(line("Lakeside")).toHaveTextContent("Chapter · From: At the top of your organization. To: North region.");
    expect(line("Lakeside")).toHaveTextContent("7 people will reach this campaign: Avery Example, Campaign lead · Name not available, Campaign chair · and 5 more");
    expect(line("Lakeside")).toHaveTextContent("1 person loses this campaign: Blair Example, Committee member");
    expect(line("Lakeside")).toHaveTextContent("Settings that will follow the new group: Forms");
    expect(line("Lakeside")).toHaveTextContent("Dates already on issues and deadlines stay.");
    expect(line("Lakeside")).toHaveTextContent("1 group notice will show in this campaign.");
    expect(line("Lakeside")).toHaveTextContent("2 group notices will stop showing in this campaign.");
    expect(line("Riverbend")).toHaveTextContent("An Admin placed it, so it stays. Now: My own region. This list: The North.");
    expect(line("North region")).toHaveTextContent("Your name for it stays: The North");
    expect(line("Fleet")).toHaveTextContent("The North / Riverbend");
    expect(line("Fleet")).toHaveTextContent("You already have a group with this name: My own region / Fleet.");
    expect(line("Joint council")).toHaveTextContent("A box in your chart only.");
    expect(within(section).getAllByText(/^(Will move|Will be added|Stays as it is): \d/).map((node) => node.textContent)).toEqual(["Will move: 1", "Will be added: 2", "Stays as it is: 2"]);
    // Two new rows and the two boxes of rows that are already there.
    await press("Create 4 and move 1");
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(tr("success")));
    expect(sent[1]).toMatchObject({ p_dry_run: false, p_payload: { ...sent[0].p_payload, groups: { ...sent[0].p_payload.groups, seen: SEEN } } });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("drops the list as soon as a row changes", async () => {
    open((body, dry) => ({ data: ok(body, dry), error: null }));
    await fill();
    await checkIt();
    await plan();
    fireEvent.change(document.getElementById("setup-row-t-fleet"), { target: { value: "Fleet two" } });
    expect(screen.queryByRole("region", { name: tr("plan.title") })).toBeNull();
    expect(screen.getByText(tr("confirmDisabledNoDryRun"))).toBeVisible();
  });

  it("says why a row can't be added, leads to it, and keeps Create off", async () => {
    const { sent } = open((body, dry) => {
      const data = ok(body, dry, { "t-fleet": { action: "refused", reason: "same_as_unit" } });
      return { data: { ...data, committed: false, errors: [{ path: "groups.items[3]", code: "group_same_as_unit", message: "x" }] }, error: null };
    });
    await fill();
    await checkIt();
    const section = await plan();
    expect(screen.queryByText(tr("errorSummary"))).toBeNull();
    expect(within(section).getByText("Can't be added: 1")).toBeVisible();
    expect(within(section).getByText(`Department · ${tr("error.group_same_as_unit")}`)).toBeVisible();
    expect(screen.getByText(tr("plan.blocked"))).toBeVisible();
    const create = screen.getByRole("button", { name: /^Create/ });
    expect(create).toBeDisabled();
    fireEvent.click(create);
    expect(sent).toHaveLength(1);
    fireEvent.click(within(section).getByRole("link", { name: "Fleet" }));
    expect(document.getElementById("setup-row-t-fleet")).toHaveFocus();
  });

  it("writes nothing when something changed since it was read, shows the list again, and creates from that", async () => {
    const later = "f".repeat(32);
    const { sent, onNotice } = open((body, dry, call) => {
      if (call !== 2) return { data: ok(body, dry), error: null };
      return { data: { ...ok(body, dry, { "t-north": { action: "keep", reason: "already_here" } }, { seen: later }), committed: false, errors: [{ path: "groups", code: "plan_changed", message: "x" }] }, error: null };
    });
    await fill();
    await checkIt();
    await press("Create 5");
    expect(await screen.findByText(tr("plan.changed"))).toBeVisible();
    expect(onNotice).not.toHaveBeenCalled();
    expect(within(await plan()).getByText("North region", { selector: ".setup-plan__name" }).closest("li")).toHaveTextContent(tr("plan.here"));
    await press("Create 5");
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    expect(sent.map(({ p_payload: body, p_dry_run: dry }) => [dry, body.groups.seen])).toEqual([[true, undefined], [false, SEEN], [false, later]]);
  });

  it("finishes after a lost answer once a new check shows everything is there", async () => {
    let created = false;
    const { onNotice, reload } = open((body, dry) => {
      if (!dry) { created = true; return { data: null, error: { code: "", message: "Failed to fetch" } }; }
      const all = Object.fromEntries(PROFILE.subunits.map(({ key }) => [key, { action: "keep", reason: "already_here" }]));
      return { data: ok(body, dry, created ? all : {}, created ? { unchanged: true, keptNodes: body.charts.union.nodes.map(({ nodeKey }) => nodeKey) } : {}), error: null };
    });
    await fill();
    await checkIt();
    await press("Create 5");
    expect(await screen.findByText(tr("error.createUnconfirmedCheck"))).toBeVisible();
    expect(screen.queryByRole("region", { name: tr("plan.title") })).toBeNull();
    await checkIt();
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(tr("success")));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  const everythingIsHere = (body, dry) => ok(body, dry, Object.fromEntries(PROFILE.subunits.map(({ key }) => [key, { action: "keep", reason: "already_here" }])),
    { unchanged: true, keptNodes: body.charts.union.nodes.map(({ nodeKey }) => nodeKey) });
  const lost = { data: null, error: { code: "", message: "Failed to fetch" } };

  it.each([
    ["after the answer was lost", false],
    ["before the answer is lost", true],
  ])("finishes when the person left the page %s", async (_when, early) => {
    let created = false, lose;
    const { onNotice, leave, comeBack } = open((body, dry) => {
      if (dry) return { data: created ? everythingIsHere(body, dry) : ok(body, dry), error: null };
      created = true;
      return early ? new Promise((resolve) => { lose = () => resolve(lost); }) : lost;
    });
    await fill();
    await checkIt();
    await press("Create 5");
    if (early) { await waitFor(() => expect(lose).toBeTypeOf("function")); leave(); await act(async () => lose()); }
    else { await screen.findByText(tr("error.createUnconfirmedCheck")); leave(); }
    comeBack();
    await checkIt();
    expect(await screen.findByText(tr("success"))).toBeVisible();
    expect(onNotice).toHaveBeenCalledWith(tr("success"));
    leave();
    expect(asksToDiscard()).toBe(false);
  });

  it("forgets the list when Create is confirmed after the person left the page", async () => {
    let answer;
    const { leave, comeBack } = open((body, dry) => (dry ? { data: ok(body, dry), error: null }
      : new Promise((resolve) => { answer = () => resolve({ data: ok(body, dry), error: null }); })));
    await fill();
    await checkIt();
    await press("Create 5");
    await waitFor(() => expect(answer).toBeTypeOf("function"));
    leave();
    expect(asksToDiscard()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => answer());
    expect(asksToDiscard()).toBe(false);
    comeBack();
    expect(await screen.findByRole("radio", { name: tr("choicePublicRecord") })).toBeVisible();
    expect(screen.queryByDisplayValue("Riverbend")).toBeNull();
  });

  it("says there is nothing to create, not that it was created, when Create was refused before", async () => {
    let call = 0;
    const { onNotice } = open((body, dry) => {
      call += 1;
      if (!dry) return { data: null, error: { code: "42501", message: "not allowed" } };
      return { data: call > 2 ? everythingIsHere(body, dry) : ok(body, dry), error: null };
    });
    await fill();
    await checkIt();
    await press("Create 5");
    expect(await screen.findByText(tr("error.permission"))).toBeVisible();
    await checkIt();
    // The first list stands until the new answer is in.
    await waitFor(() => expect(within(screen.getByRole("region", { name: tr("plan.title") })).getByText(tr("plan.nothing"))).toBeVisible());
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("moves the rows below a removed row up to its place, and back with Undo", async () => {
    const { sent } = open((body, dry) => ({ data: ok(body, dry), error: null }));
    await fill();
    const remove = (name) => fireEvent.click(screen.getByRole("button", { name: `Remove ${name}` }));
    const parents = (body) => Object.fromEntries(body.groups.items.map(({ groupKey, parentKey }) => [groupKey, parentKey ?? null]));
    const last = () => sent.at(-1).p_payload;
    await checkIt();
    await waitFor(() => expect(sent).toHaveLength(1));
    const whole = last();
    // The council is only a box in the chart; the chapter under it stays in the region.
    remove("Joint council");
    await checkIt();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(parents(last())).toEqual({ "cat:t-north": null, "cat:t-river": "cat:t-north", "cat:t-lake": "cat:t-north", "cat:t-fleet": "cat:t-river" });
    // A second one above it: the department goes to the region, not to the top.
    remove("Riverbend");
    await checkIt();
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(parents(last())).toEqual({ "cat:t-north": null, "cat:t-lake": "cat:t-north", "cat:t-fleet": "cat:t-north" });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await checkIt();
    await waitFor(() => expect(sent).toHaveLength(4));
    expect(parents(last())).toEqual({ "cat:t-north": null, "cat:t-river": "cat:t-north", "cat:t-lake": "cat:t-north", "cat:t-fleet": "cat:t-river" });
    // Removing the region itself leaves its chapters at the top; Undo gives the list as it was.
    remove("North region");
    await checkIt();
    await waitFor(() => expect(sent).toHaveLength(5));
    expect(parents(last())).toEqual({ "cat:t-river": null, "cat:t-lake": null, "cat:t-fleet": "cat:t-river" });
    expect(parents(whole)).toMatchObject({ "cat:t-river": "cat:t-north", "cat:t-fleet": "cat:t-river" });
  });

  it("says there is nothing to create when the list is already here", async () => {
    open((body, dry) => ({ data: ok(body, dry, Object.fromEntries(PROFILE.subunits.map(({ key }) => [key, { action: "keep", reason: "already_here" }])),
      { unchanged: true, keptNodes: body.charts.union.nodes.map(({ nodeKey }) => nodeKey) }), error: null }));
    await fill();
    await checkIt();
    expect(within(await plan()).getByText(tr("plan.nothing"))).toBeVisible();
    expect(screen.getByRole("button", { name: tr("confirmButtonEmpty") })).toBeDisabled();
  });

  it("offers Create when all it does is link the list to the public record, and says what that is for", async () => {
    const { sent } = open((body, dry) => ({ data: ok(body, dry, Object.fromEntries(PROFILE.subunits.map(({ key }) => [key, { action: "keep", reason: "already_here", relink: key !== "t-fleet", relinked: ["t-lake", "t-north"].includes(key) }])),
      { keptNodes: body.charts.union.nodes.map(({ nodeKey }) => nodeKey) }), error: null }));
    await fill();
    await checkIt();
    expect(within(await plan()).getByText(tr("plan.links", { count: 3 }))).toBeVisible();
    expect(within(await plan()).queryByText(tr("plan.nothing"))).toBeNull();
    expect(within(await plan()).getAllByText(tr("plan.relinked"))).toHaveLength(1);
    expect(within(await plan()).getAllByText(tr("plan.relinkedGroup"))).toHaveLength(1);
    await press(tr("plan.confirmLinks"));
    expect(await screen.findByText(tr("success"))).toBeVisible();
    expect(sent.map((call) => call.p_dry_run)).toEqual([true, false]);
  });

  it.each(["en", "es"])("shows beside Create, in a long list too, which boxes become a chapter's and who stops seeing them (%s)", async (lang) => {
    const word = (key, values) => t(lang, `unions.setup.${key}`, values);
    const more = Array.from({ length: 8 }, (_, index) => ({ key: `t-more-${index}`, parentKey: null, kind: "chapter", name: `Chapter ${index}` }));
    const before = PROFILE.subunits.length;
    PROFILE.subunits.push(...more);
    try {
      const { sent } = open((body, dry) => ({ data: ok(body, dry, { "t-river": { linkedBox: "River council", boxMark: BOXES }, "t-more-7": { action: "keep", reason: "already_here", relink: true, boxOnly: true, linkedBox: "Old office", boxMark: BOXES, yours: { name: "Our Seven" } } }), error: null }), { lang });
      await fill(lang);
      await press(/^(Check|Revisar) \d+ (items|elementos)$/);
      const shown = await screen.findByRole("region", { name: word("plan.boxes", { count: 2 }) });
      // Outside every part that can be closed, and next to the button that does it.
      expect(shown.closest("details")).toBeNull();
      expect(shown.querySelector("details")).toBeNull();
      const parts = (await screen.findByRole("region", { name: word("plan.title") })).querySelectorAll("details");
      expect([...parts].some((part) => !part.open)).toBe(true);
      expect(within(shown).getByText("River council").closest("li")).toHaveTextContent(word("plan.boxChapter", { name: "Riverbend" }));
      expect(within(shown).getByText("Old office").closest("li")).toHaveTextContent(word("plan.boxChapter", { name: "Our Seven" }));
      expect(within(shown).getByText(word("plan.boxesSeen"))).toBeVisible();
      const create = screen.getByRole("button", { name: /^(Create|Crear) \d+$/ });
      expect(create).toHaveAccessibleDescription(word("plan.boxesSeen"));
      expect(shown.nextElementSibling).toContainElement(create);
      expect((await axe.run(shown, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
      fireEvent.click(create);
      await waitFor(() => expect(sent.map((call) => call.p_dry_run)).toEqual([true, false]));
      // The mark that links boxes, not the one an older page sends.
      expect(sent[1].p_payload.groups.seen).toBe(BOXES);
    } finally {
      PROFILE.subunits.length = before;
    }
  });

  it("names the button after the link when that is all Create does, and says why a row with somebody else's box is refused", async () => {
    const kept = (extra) => (body, dry) => ({ data: ok(body, dry, { ...Object.fromEntries(PROFILE.subunits.map(({ key }) => [key, { action: "keep", reason: "already_here" }])), ...extra },
      { keptNodes: body.charts.union.nodes.map(({ nodeKey }) => nodeKey) }), error: null });
    open(kept({ "t-river": { action: "keep", reason: "already_here", relink: true, boxOnly: true, linkedBox: "River council" } }));
    await fill();
    await checkIt();
    expect(await screen.findByRole("region", { name: tr("plan.boxes.one") })).toBeVisible();
    expect(screen.queryByText(tr("plan.links.one"))).toBeNull();
    expect(screen.getByRole("button", { name: tr("plan.confirmBoxes") })).toBeEnabled();
    for (const reason of ["box_elsewhere", "box_kind", "box_unassigned"]) {
      cleanup();
      open(kept({ "t-lake": { action: "refused", reason } }));
      await fill();
      await checkIt();
      expect((await plan()).querySelector("details")).toHaveTextContent(tr(`error.group_${reason}`));
      expect(screen.queryByRole("region", { name: tr("plan.boxes.one") })).toBeNull();
    }
  });

  it("keeps working on a database without the groups import, as before", async () => {
    const { sent, onNotice } = open((body, dry) => ({ data: body.groups
      ? { dryRun: dry, committed: false, errors: [{ path: "", code: "unknown_property", message: "unknown top-level property" }] }
      : { dryRun: dry, committed: !dry, errors: [], counts: {} }, error: null }), { chapters: [{ id: "example-old", name: "Main" }] });
    await fill();
    await checkIt();
    expect(await screen.findByText(tr("dryRunReady", { count: 5 }))).toBeVisible();
    expect(screen.queryByRole("region", { name: tr("plan.title") })).toBeNull();
    expect(screen.queryByText(tr("errorSummary"))).toBeNull();
    await press("Create 5");
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    expect(sent.map(({ p_payload: body, p_dry_run: dry }) => [dry, Object.hasOwn(body, "groups")])).toEqual([[true, true], [true, false], [false, false]]);
  });

  it("flags a chapter the organization already has where the database can't recognize it", async () => {
    const { sent } = open(() => ({ data: { committed: false, errors: [{ path: "", code: "unknown_property", message: "x" }] }, error: null }));
    await fill();
    await checkIt();
    expect(await screen.findByText(tr("duplicateName"))).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^Create/ })).toBeDisabled();
  });

  it("reads in Spanish, with public names marked as English, and passes axe", async () => {
    open((body, dry) => ({ data: ok(body, dry, ANSWERS), error: null }), { lang: "es" });
    await fill("es");
    await press(t("es", "unions.setup.dryRunButton", { count: 5 }));
    const section = await screen.findByRole("region", { name: "Qué hará Crear" });
    const line = within(section).getByText("Riverbend");
    expect(line).toHaveAttribute("lang", "en");
    expect(line.closest("li")).toHaveTextContent("Un Administrador/a lo colocó, así que se queda. Ahora: My own region. Esta lista: The North.");
    expect(within(section).getByText("Lakeside").closest("li")).toHaveTextContent("Líder de campaña");
    expect(section).not.toHaveTextContent(/unions\.setup|people|Now:/);
    const { violations } = await axe.run(section, { rules: { "color-contrast": { enabled: false } } });
    expect(violations).toEqual([]);
  });
});
