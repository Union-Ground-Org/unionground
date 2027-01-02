// #13582: on the website the
// inbox's Saved filter becomes Later, with In progress, Archived and Completed
// under it. Rows say who, where, when and the first line, open the message,
// and move between the parts or leave Later; a failure keeps the row and says so.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LaterList } from "../src/features/messaging/LaterList.jsx";
import { LATER_PARTS, afterLaterChange, laterCount, laterFirstLine, laterRowMoves, withLaterPage } from "../src/features/messaging/laterList.js";
import { t as translate } from "../src/lib/i18n.js";

const tr = (lang) => (key, vars) => translate(lang, key, vars);
const row = (n, extra = {}) => ({ id: String(n),
  status: "in_progress", savedAt: `2026-12-10T1${n}:00:00Z`, sourceKind: "private", messageId: `m${n}`, targetId: `c${n}`,
  author: "Dana R.", place: "night-shift", sentAt: "2026-12-10T09:00:00Z", firstLine: `Swap list ${n}`, firstLineEs: null, ...extra,
});
const counts = (inProgress, archived = 0, completed = 0) => ({ inProgress, archived, completed });

function fakeApi(pages) {
  return {
    listLater: vi.fn(async (part, before) => pages[`${part}:${before?.id ?? ""}`] ?? { items: [], next: null, counts: counts(0) }),
    setLaterStatus: vi.fn(async (id, status) => ({ id, status })),
    removeLaterItem: vi.fn(async () => ({ removed: true })),
  };
}

function mount(api, extra = {}) {
  const onOpen = vi.fn();
  const onNotice = vi.fn();
  const onCounts = vi.fn();
  render(<LaterList api={api} t={tr(extra.lang ?? "en")} lang={extra.lang ?? "en"} formatTime={() => "5h"} onOpen={onOpen} onNotice={onNotice} onCounts={onCounts} />);
  return { onOpen, onNotice, onCounts };
}

describe("Later's rules", () => {
  it("offers the other two parts and then Remove on every row", () => {
    expect(LATER_PARTS).toEqual(["in_progress", "archived", "completed"]);
    expect(laterRowMoves("in_progress")).toEqual(["completed", "archived"]);
    expect(laterRowMoves("archived")).toEqual(["in_progress", "completed"]);
    expect(laterRowMoves("completed")).toEqual(["in_progress", "archived"]);
  });

  it("counts only whole numbers, and a count it could not read is null (a dash), never zero", () => {
    expect(laterCount(counts(2), "in_progress")).toBe(2);
    expect(laterCount(counts(0), "in_progress")).toBe(0);
    expect(laterCount(null, "in_progress")).toBeNull();
    expect(laterCount({ inProgress: -1 }, "in_progress")).toBeNull();
    expect(laterCount({ inProgress: 1.5 }, "in_progress")).toBeNull();
  });

  it("moves the counts with the row, and leaves the state alone for a row it does not hold", () => {
    const state = { items: [row(1), row(2)], next: null, counts: counts(2, 1, 0) };
    expect(afterLaterChange(state, "1", "in_progress", "completed")).toEqual({ items: [row(2)], next: null, counts: counts(1, 1, 1) });
    expect(afterLaterChange(state, "2", "in_progress", null).counts).toEqual(counts(1, 1, 0));
    expect(afterLaterChange(state, "9", "in_progress", "archived")).toBe(state);
  });

  it("appends a page without repeating a row and keeps only a whole cursor", () => {
    const first = withLaterPage({ items: [], next: null, counts: null }, { items: [row(1), row(2)], next: { id: "2", savedAt: "x" }, counts: counts(3) });
    const second = withLaterPage(first, { items: [row(2), row(3)], next: { id: "3" }, counts: counts(3) }, { append: true });
    expect(second.items.map((item) => item.id)).toEqual(["1", "2", "3"]);
    expect(second.next).toBeNull();
  });

  it("reads the Spanish first line where the source carries one", () => {
    expect(laterFirstLine(row(1, { firstLineEs: "Lista de cambios" }), "es")).toBe("Lista de cambios");
    expect(laterFirstLine(row(1, { firstLineEs: "Lista de cambios" }), "en")).toBe("Swap list 1");
    expect(laterFirstLine(row(1), "es")).toBe("Swap list 1");
  });
});

describe("the Later list on the website", () => {
  it("shows In progress first with its count, and each row's who, where, when and first line", async () => {
    const api = fakeApi({ "in_progress:": { items: [row(1)], next: null, counts: counts(1, 2, 0) } });
    const { onOpen, onCounts } = mount(api);
    expect(await screen.findByText("Dana R. in night-shift")).toBeTruthy();
    expect(screen.getByText("Swap list 1")).toBeTruthy();
    expect(screen.getByText("5h")).toBeTruthy();
    const parts = screen.getByRole("toolbar", { name: "Parts of Later" });
    expect(within(parts).getByRole("button", { name: /In progress/ }).getAttribute("aria-pressed")).toBe("true");
    expect(within(parts).getByRole("button", { name: /In progress/ }).textContent).toContain("1");
    // A count shows on In progress only.
    expect(within(parts).getByRole("button", { name: "Archived" }).textContent).toBe("Archived");
    expect(onCounts).toHaveBeenCalledWith(counts(1, 2, 0));
    fireEvent.click(screen.getByText("Dana R. in night-shift"));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "1", targetId: "c1", sourceKind: "private" }), "in_progress");
  });

  it("completes a row: it leaves In progress, the count follows, and it says so", async () => {
    const api = fakeApi({ "in_progress:": { items: [row(1)], next: null, counts: counts(1) } });
    const { onNotice } = mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Mark completed: Swap list 1" }));
    await waitFor(() => expect(screen.queryByText("Swap list 1")).toBeNull());
    expect(api.setLaterStatus).toHaveBeenCalledWith("1", "completed");
    expect(onNotice).toHaveBeenCalledWith("Marked completed.");
    expect(screen.getByText("Messages you save for later appear here.")).toBeTruthy();
  });

  it("keeps the row and says so when a move or a removal fails", async () => {
    const api = fakeApi({ "in_progress:": { items: [row(1)], next: null, counts: counts(1) } });
    api.setLaterStatus.mockRejectedValueOnce(new Error("offline"));
    api.removeLaterItem.mockResolvedValueOnce({ removed: false });
    const { onNotice } = mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Archive: Swap list 1" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("That message could not be moved. It is still where it was."));
    fireEvent.click(screen.getByRole("button", { name: "Remove from Later: Swap list 1" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("That message could not be removed from Later. It is still there."));
    expect(screen.getByText("Swap list 1")).toBeTruthy();
  });

  it("opens Archived with the way back to In progress first, and pages on with Show more", async () => {
    const api = fakeApi({
      "in_progress:": { items: [], next: null, counts: counts(0, 2, 0) },
      "archived:": { items: [row(1, { status: "archived" })], next: { id: "1", savedAt: "2026-12-10T11:00:00Z" }, counts: counts(0, 2, 0) },
      "archived:1": { items: [row(2, { status: "archived" })], next: null, counts: counts(0, 2, 0) },
    });
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Archived" }));
    const actions = (await screen.findByRole("button", { name: "Move back to In progress: Swap list 1" })).parentElement;
    expect(within(actions).getAllByRole("button").map((button) => button.textContent)).toEqual(["Back to In progress", "Complete", "Remove"]);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Swap list 2")).toBeTruthy();
    expect(api.listLater).toHaveBeenLastCalledWith("archived", { id: "1", savedAt: "2026-12-10T11:00:00Z" }, 50);
  });

  it("says Later could not be loaded, with a dash for its count, and tries again", async () => {
    const api = fakeApi({});
    api.listLater.mockRejectedValueOnce(new Error("down"));
    mount(api);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Later could not be loaded. Nothing in it has changed.")).toBeTruthy();
    expect(within(screen.getByRole("toolbar", { name: "Parts of Later" })).getByRole("button", { name: /In progress/ }).textContent).toContain("–");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Messages you save for later appear here.")).toBeTruthy();
  });

  it("speaks Spanish", async () => {
    const api = fakeApi({ "in_progress:": { items: [row(1)], next: null, counts: counts(1) } });
    mount(api, { lang: "es" });
    expect(await screen.findByText("Dana R. en night-shift")).toBeTruthy();
    expect(screen.getByRole("toolbar", { name: "Partes de Para después" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Marcar como completado: Swap list 1" })).toBeTruthy();
  });
});

describe("the inbox wires Later in where the account can read it", () => {
  const view = readFileSync(resolve(process.cwd(), "src/views/MessagesView.jsx"), "utf8");
  const app = readFileSync(resolve(process.cwd(), "src/App.jsx"), "utf8");
  it("names the Saved filter Later in both languages and shows Later's In progress count on its chip", () => {
    expect(translate("en", "inbox.filter.saved")).toBe("Later");
    expect(translate("es", "inbox.filter.saved")).toBe("Para después");
    expect(view).toContain(': laterCounts === undefined ? "" : (laterCount(laterCounts, "in_progress") ?? "–");');
    // Nothing is read until Later is opened, so returning to the inbox costs no request.
    expect(view).not.toMatch(/countLater\(\)/);
  });
  it("puts the Later list in place of the filter's rows only when the account can read Later and nothing is searched", () => {
    expect(view).toContain('const laterActive = selectedFilter === "saved" && !lowered && typeof messagingApi?.listLater === "function";');
    expect(view).toContain("const listPreamble = laterActive ? <>{listNotice}{laterView}</> : (");
  });
  it("reads and writes Later through its own server functions, refreshing the saved rows after a write", () => {
    for (const name of ["listMemberLater", "setMemberLaterStatus", "removeMemberLaterItem"]) expect(app).toContain(name);
    expect(app).toMatch(/setLaterStatus: \(savedId, status\) => memberOperation\.run\(async \(\) => \{\s+const result = await memberOperation\.wait\(messagingApi\.setLaterStatus\(savedId, status\)\);\s+refreshMessageActivityAfter/);
  });
});
