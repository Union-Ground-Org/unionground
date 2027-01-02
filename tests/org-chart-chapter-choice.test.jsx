// REQ-UG-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491): in the
// chart editor an administrator says which chapter a Chapter box stands for.
// Invented organization; the client answers as the two server functions and the
// chapters table do.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../src/lib/i18n.js";
import { createWiredOrganizationIntelligenceAdapter } from "../src/lib/organizationIntelligenceWiring.js";
import { OrganizationIntelligenceView } from "../src/views/OrganizationIntelligenceView.jsx";

const ORG = "org-harbor";
const actor = { userId: "dana", organizationId: ORG, selectedHat: "admin", organizationRoles: ["admin"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true };
const LAKESIDE = { id: "ch-lakeside", name: "Lakeside", organization_id: ORG };
const HILLVIEW = { id: "ch-hillview", name: "Hillview", organization_id: ORG };
const ELSEWHERE = { id: "ch-other", name: "Other union's chapter", organization_id: "org-other" };
const box = (id, more) => ({ id, chartKind: "union", nodeKind: "chapter", parentId: null, chapterId: null, label: id, subtitle: null, positionX: 0, positionY: 0, sortOrder: 0, seatStatus: "unconfirmed", vacant: false, ...more });
const START = [
  box("top", { nodeKind: "organization", label: "Harbor union" }),
  box("hill", { chapterId: HILLVIEW.id, label: "Hillview box", seatStatus: "confirmed", seatStatusReviewedOn: "2026-12-01" }),
  // The chapter's own box, made into somebody else's: a person with Lakeside's place.
  box("was-lakeside", { nodeKind: "person", chapterId: LAKESIDE.id, label: "Rosa Díaz" }),
];

function server({ nodes = START, chapters = [HILLVIEW, LAKESIDE, ELSEWHERE] } = {}) {
  const state = { nodes: nodes.map((node) => ({ ...node })), chapters, chapterError: null, readError: null, ranges: [] };
  const saves = [];
  const rpc = vi.fn(async (name, args) => {
    if (name === "get_organization_intelligence_snapshot") {
      return state.readError ? { data: null, error: state.readError } : { data: { organizationId: ORG, generatedAt: "2027-01-01T06:00:00Z", chartNodes: state.nodes, relationshipNodes: [], relationships: [], topicProgress: [], timeline: [] }, error: null };
    }
    if (name !== "save_organization_chart_node") throw new Error(`unexpected ${name}`);
    saves.push(args);
    const id = args.p_id || `new-${saves.length}`;
    state.nodes = [...state.nodes.filter((node) => node.id !== id), box(id, { chartKind: args.p_chart_kind, nodeKind: args.p_node_kind, parentId: args.p_parent_id, chapterId: args.p_chapter_id, label: args.p_label })];
    return { data: { id, organizationId: ORG }, error: null };
  });
  const from = vi.fn((table) => {
    expect(table).toBe("chapters");
    let organization = null;
    const query = {
      select: () => query, order: () => query,
      eq: (column, value) => { expect(column).toBe("organization_id"); organization = value; return query; },
      range: async (start, end) => {
        state.ranges.push([start, end]);
        return state.chapterError ? { data: null, error: state.chapterError }
          : { data: state.chapters.filter((row) => row.organization_id === organization).slice(start, end + 1), error: null };
      },
    };
    return query;
  });
  return { state, saves, client: { rpc, from } };
}

const wordsIn = (lang) => (key, values) => t(lang, `orgIntel.${key}`, values);
async function open(options = {}, { lang = "en", as = actor } = {}) {
  const made = server(options);
  const adapter = createWiredOrganizationIntelligenceAdapter(made.client);
  render(<OrganizationIntelligenceView actor={as} adapter={adapter} lang={lang} />);
  await screen.findAllByText("Harbor union");
  return { ...made, w: wordsIn(lang) };
}
const form = () => document.querySelector("form.oi-form");
const field = (label) => within(form()).getByLabelText(label);
const change = (label, value) => fireEvent.change(field(label), { target: { value } });
const choices = (w) => within(field(w("boxChapter"))).getAllByRole("option").map((option) => option.textContent);
const edit = (label, w) => fireEvent.click(within(screen.getAllByText(label).map((item) => item.closest(".oi-tree__node")).find(Boolean)).getByRole("button", { name: w("edit") }));
const newChapterBox = (w, label = "Lakeside box") => { change(w("chart"), "union"); change(w("kind"), "chapter"); change(w("label"), label); };
const listRead = (w) => waitFor(() => expect(form()).not.toHaveTextContent(w("boxChapterReading")));

afterEach(cleanup);

describe("the chapter of a chart box", () => {
  it.each(["en", "es"])("lists the organization's chapters without a box and links a new box to the chosen one (%s)", async (lang) => {
    const { w, saves, state } = await open({}, { lang });
    expect(within(form()).queryByLabelText(w("boxChapter"))).toBeNull();
    newChapterBox(w);
    await listRead(w);
    // Rosa's box has Lakeside's place, but is not Lakeside's Chapter box.
    expect(choices(w)).toEqual([w("boxChapterNone"), "Lakeside"]);
    expect(field(w("boxChapter"))).toHaveAccessibleDescription(w("boxChapterHint"));
    change(w("boxChapter"), LAKESIDE.id);
    fireEvent.submit(form());
    expect(await screen.findByText(w("saved"))).toBeVisible();
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ p_id: null, p_chart_kind: "union", p_node_kind: "chapter", p_chapter_id: LAKESIDE.id });
    expect(state.nodes.find((node) => node.id === "was-lakeside")).toMatchObject({ nodeKind: "person", label: "Rosa Díaz" });
  });

  it("counts a box only in its own chart", async () => {
    const { w } = await open();
    change(w("kind"), "chapter");
    await listRead(w);
    expect(choices(w)).toEqual([w("boxChapterNone"), "Hillview", "Lakeside"]);
  });

  it("keeps a linked box linked when another field changes, and a new choice drops its confirmation", async () => {
    const { w, saves } = await open();
    edit("Hillview box", w);
    await listRead(w);
    expect(field(w("boxChapter"))).toHaveValue(HILLVIEW.id);
    change(w("label"), "Hillview chapter");
    fireEvent.submit(form());
    await screen.findByText(w("saved"));
    expect(saves[0]).toMatchObject({ p_id: "hill", p_chapter_id: HILLVIEW.id, p_label: "Hillview chapter" });
    cleanup();

    const again = await open();
    edit("Hillview box", again.w);
    await listRead(again.w);
    expect(field(again.w("seatStatusLabel"))).toHaveValue("confirmed");
    change(again.w("boxChapter"), LAKESIDE.id);
    expect(field(again.w("seatStatusLabel"))).toHaveValue("unconfirmed");
  });

  it.each([
    ["every chapter has a box", "boxChapterNoneLeft", { chapters: [HILLVIEW] }, null],
    ["every other chapter has a box", "boxChapterNoOther", { chapters: [HILLVIEW] }, "Hillview box"],
    ["there is no chapter", "boxChapterNoChapters", { chapters: [] }, null],
  ])("says when %s", async (_case, key, options, opened) => {
    for (const lang of ["en", "es"]) {
      const { w } = await open(options, { lang });
      if (opened) edit(opened, w); else newChapterBox(w);
      await waitFor(() => expect(field(w("boxChapter"))).toHaveAccessibleDescription(w(key)));
      expect(within(form()).getByText(w(key))).toHaveAttribute("aria-live", "polite");
      cleanup();
    }
  });

  it("says when the list cannot be read, saves another change without losing the link, and reads again", async () => {
    const { w, saves, state } = await open();
    state.chapterError = new Error("unreachable");
    edit("Hillview box", w);
    await waitFor(() => expect(field(w("boxChapter"))).toHaveAccessibleDescription(w("boxChapterReadError")));
    expect(choices(w)).toEqual([w("boxChapterNone"), w("boxChapterCurrent")]);
    change(w("label"), "Hillview chapter");
    state.chapterError = null;
    fireEvent.click(within(form()).getByRole("button", { name: w("retry") }));
    await waitFor(() => expect(choices(w)).toEqual([w("boxChapterNone"), "Hillview", "Lakeside"]));
    expect(field(w("boxChapter"))).toHaveFocus();
    expect(field(w("label"))).toHaveValue("Hillview chapter");
    state.chapterError = new Error("unreachable");
    fireEvent.submit(form());
    await screen.findByText(w("saved"));
    expect(saves[0]).toMatchObject({ p_chapter_id: HILLVIEW.id, p_label: "Hillview chapter" });
  });

  it.each(["en", "es"])("saves nothing when a colleague gave the chapter a box meanwhile, and keeps the words (%s)", async (lang) => {
    const { w, saves, state } = await open({}, { lang });
    newChapterBox(w);
    await listRead(w);
    change(w("boxChapter"), LAKESIDE.id);
    state.nodes = [...state.nodes, box("lee", { chapterId: LAKESIDE.id, label: "Lee's box" })];
    fireEvent.submit(form());
    expect(await screen.findByText(w("boxChapterAdded", { chapter: "Lakeside" }))).toBeVisible();
    // Beside the Save button, where the person is, and said at once.
    expect(within(form()).getByRole("alert")).toHaveTextContent(w("boxChapterAdded", { chapter: "Lakeside" }));
    expect(screen.queryByText(w("saveError"))).toBeNull();
    expect(saves).toHaveLength(0);
    expect(field(w("label"))).toHaveValue("Lakeside box");
    expect(field(w("boxChapter"))).toBeInvalid();
    expect(field(w("boxChapter"))).toHaveAccessibleDescription(w("boxChapterTaken", { chapter: "Lakeside", box: "Lee's box" }));
    change(w("boxChapter"), "");
    expect(choices(w)).toEqual([w("boxChapterNone")]);
    expect(within(form()).queryByText(w("boxChapterAdded", { chapter: "Lakeside" }))).toBeNull();
  });

  it("does not save a chapter chosen before the box got another type, and keeps a link that was stored", async () => {
    const { w, saves } = await open();
    newChapterBox(w, "Lakeside office");
    await listRead(w);
    change(w("boxChapter"), LAKESIDE.id);
    change(w("kind"), "team");
    expect(within(form()).queryByLabelText(w("boxChapter"))).toBeNull();
    fireEvent.submit(form());
    await screen.findByText(w("saved"));
    expect(saves[0]).toMatchObject({ p_node_kind: "team", p_chapter_id: null });
    edit("Rosa Díaz", w);
    change(w("label"), "Rosa D.");
    fireEvent.submit(form());
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).toMatchObject({ p_id: "was-lakeside", p_node_kind: "person", p_chapter_id: LAKESIDE.id });
  });

  it.each(["en", "es"])("does not say that a box was added meanwhile when the page showed it all along (%s)", async (lang) => {
    const { w, saves } = await open({ nodes: [...START, box("lee", { chapterId: LAKESIDE.id, label: "Lee's box" })] }, { lang });
    edit("Rosa Díaz", w);
    change(w("kind"), "chapter");
    await listRead(w);
    fireEvent.submit(form());
    expect(await within(form()).findByRole("alert")).toHaveTextContent(w("boxChapterTaken", { chapter: "Lakeside", box: "Lee's box" }));
    expect(form()).not.toHaveTextContent(w("boxChapterAdded", { chapter: "Lakeside" }));
    expect(saves).toHaveLength(0);
  });

  it("does not undo a link made meanwhile to a box of another type", async () => {
    const { w, saves, state } = await open({ nodes: [...START, box("office", { nodeKind: "team", label: "Lakeside office" })] });
    edit("Lakeside office", w);
    change(w("label"), "Lakeside local");
    // What an import does to a council's or office's box.
    state.nodes = state.nodes.map((node) => (node.id === "office" ? { ...node, nodeKind: "chapter", chapterId: LAKESIDE.id } : node));
    fireEvent.submit(form());
    expect(await screen.findByText(w("boxChapterChanged"))).toBeVisible();
    expect(saves).toHaveLength(0);
    await waitFor(() => expect(field(w("kind"))).toHaveValue("chapter"));
    fireEvent.submit(form());
    await screen.findByText(w("saved"));
    expect(saves).toEqual([expect.objectContaining({ p_id: "office", p_node_kind: "chapter", p_chapter_id: LAKESIDE.id, p_label: "Lakeside local" })]);
  });

  it("takes a link whose answer was lost as its own when the save is sent again", async () => {
    const { w, saves, state, client } = await open({ nodes: [...START, box("loose", { label: "Loose box" })] });
    edit("Loose box", w);
    await listRead(w);
    change(w("boxChapter"), LAKESIDE.id);
    const answer = client.rpc.getMockImplementation();
    client.rpc.mockImplementation(async (name, args) => {
      const given = await answer(name, args);
      if (name === "save_organization_chart_node" && saves.length === 1) throw new TypeError("Failed to fetch");
      return given;
    });
    fireEvent.submit(form());
    expect(await screen.findByText(w("saveError"))).toBeVisible();
    expect(state.nodes.find((node) => node.id === "loose").chapterId).toBe(LAKESIDE.id);
    fireEvent.submit(form());
    await screen.findByText(w("saved"));
    expect(saves).toHaveLength(2);
    expect(saves[1]).toMatchObject({ p_id: "loose", p_chapter_id: LAKESIDE.id });
  });

  it("does not undo a link a colleague made to the box being renamed", async () => {
    const { w, saves, state } = await open({ nodes: [...START, box("loose", { label: "Loose box" })] });
    edit("Loose box", w);
    await listRead(w);
    change(w("label"), "Lakeside box");
    state.nodes = state.nodes.map((node) => (node.id === "loose" ? { ...node, chapterId: LAKESIDE.id } : node));
    fireEvent.submit(form());
    expect(await screen.findByText(w("boxChapterChanged"))).toBeVisible();
    expect(saves).toHaveLength(0);
    await waitFor(() => expect(field(w("boxChapter"))).toHaveValue(LAKESIDE.id));
    expect(field(w("label"))).toHaveValue("Lakeside box");
    fireEvent.submit(form());
    await screen.findByText(w("saved"));
    expect(saves).toEqual([expect.objectContaining({ p_id: "loose", p_chapter_id: LAKESIDE.id, p_label: "Lakeside box" })]);
  });

  it("saves nothing when the chart cannot be read again, and lets two boxes that already share a chapter be renamed", async () => {
    const { w, saves, state } = await open({ nodes: [...START, box("twin", { chapterId: HILLVIEW.id, label: "Twin box" })] });
    edit("Twin box", w);
    await listRead(w);
    change(w("label"), "Second box");
    state.readError = new Error("unreachable");
    fireEvent.submit(form());
    expect(await screen.findByText(w("boxChapterCheckError"))).toBeVisible();
    expect(saves).toHaveLength(0);
    expect(field(w("label"))).toHaveValue("Second box");
    state.readError = null;
    fireEvent.submit(form());
    await screen.findByText(w("saved"));
    expect(saves[0]).toMatchObject({ p_id: "twin", p_chapter_id: HILLVIEW.id, p_label: "Second box" });
  });

  it("reads every page of a long list, and shows a steward no form and reads no list", async () => {
    const many = Array.from({ length: 1001 }, (_, index) => ({ id: `c${index}`, name: `Chapter ${index}`, organization_id: ORG }));
    const { w, state } = await open({ chapters: many });
    newChapterBox(w);
    await listRead(w);
    expect(choices(w)).toHaveLength(1002);
    expect(state.ranges).toEqual([[0, 999], [1000, 1999]]);
    cleanup();
    const steward = await open({}, { as: { ...actor, selectedHat: "steward", organizationRoles: ["steward"] } });
    expect(form()).toBeNull();
    expect(steward.client.from).not.toHaveBeenCalled();
  });
});
