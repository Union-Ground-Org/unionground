import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createPreviewPulseApi } from "../src/features/pulse/pulsePreview.js";
import { createPulseApi, PulseReadError, sharedPulseBoards } from "../src/features/pulse/pulseApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { PulseView } from "../src/views/PulseView.jsx";

const fixture = () => createPreviewPulseApi({ now: () => new Date("2026-11-15T12:00:00Z") });
const page = (api, hat = "admin", scope = "a") =>
  <LanguageProvider lang="en"><PulseView api={api} hat={hat} historyScope={scope} /></LanguageProvider>;
const button = (name) => screen.getByRole("button", { name });
const cards = (name = "Pulse") => within(screen.getByRole("list", { name })).getAllByRole("listitem");
const titles = (name) => cards(name).map((card) => within(card).getByRole("heading").textContent);

it("moves only visible peers, retains focus and widths, and resets both sections without chart writes", async () => {
  const api = fixture();
  const save = vi.spyOn(api, "save");
  const read = vi.spyOn(api, "preview");
  render(page(api));
  await screen.findByText("My sign-ups");
  const original = titles();
  const saved = titles("Your charts");
  const before = read.mock.calls.length;
  fireEvent.click(button("Edit board"));
  const move = button("Move Meeting check-ins up");
  move.focus();
  fireEvent.keyDown(move, { key: "ArrowUp" });
  expect(move).toHaveFocus();
  expect(titles()).toEqual([original[0], original[2], original[1], original[3]]);
  fireEvent.click(button("Participation"));
  fireEvent.click(button("Move Your action sign-ups down"));
  fireEvent.click(button("All"));
  expect(titles()).toEqual([original[1], original[2], original[0], original[3]]);
  fireEvent.change(screen.getByLabelText("Card width · Meeting check-ins"), { target: { value: "wide" } });
  fireEvent.click(button("Pin on board · Meeting check-ins"));
  expect(cards()[0]).toHaveAttribute("data-board-size", "wide");
  expect(screen.queryByRole("button", { name: "Move Meeting check-ins down" })).toBeNull();
  fireEvent.click(button("Pin on board · Campaign action sign-ups"));
  fireEvent.click(button("Move Meeting check-ins down"));
  expect(titles().slice(0, 2)).toEqual(["Campaign action sign-ups", "Meeting check-ins"]);
  fireEvent.click(button("Pin on board · My sign-ups"));
  expect(titles("Your charts")).toEqual([...saved].reverse());
  fireEvent.click(button("Done"));
  expect(cards()[1]).toHaveAttribute("data-board-size", "wide");
  expect(button("Edit board")).toBeVisible();
  fireEvent.click(button("Edit board"));
  fireEvent.click(button("Reset board"));
  expect(titles()).toEqual(original);
  expect(titles("Your charts")).toEqual(saved);
  expect(cards()[1]).not.toHaveAttribute("data-board-size");
  expect(read).toHaveBeenCalledTimes(before);
  expect(save).not.toHaveBeenCalled();
});

it("allows dragging inside a group and never carries a draft across roles or chapters", async () => {
  const api = fixture();
  const { rerender } = render(page(api));
  await screen.findByText("My sign-ups");
  const initial = titles();
  fireEvent.click(button("Edit board"));
  const dataTransfer = { setData: vi.fn() };
  fireEvent.dragStart(within(cards()[2]).getByText("Drag"), { dataTransfer });
  fireEvent.drop(cards()[0], { dataTransfer });
  expect(titles()).toEqual([initial[2], initial[0], initial[1], initial[3]]);
  rerender(page(api, "admin", "b"));
  await screen.findByText("My sign-ups");
  expect(button("Edit board")).toBeVisible();
  expect(titles()).toEqual(initial);
  fireEvent.click(button("Edit board"));
  fireEvent.click(button("Pin on board · Meeting check-ins"));
  rerender(page(api, "member", "b"));
  await screen.findByText("My sign-ups");
  expect(button("Edit board")).toBeVisible();
  expect(titles()).toEqual(initial.slice(0, 3));
});

it("shows no preview layout controls on a connected Pulse", async () => {
  const api = { ...fixture(), isPreview: false };
  render(page(api));
  await screen.findByText("My sign-ups");
  await waitFor(() => expect(titles()).toHaveLength(4));
  expect(screen.queryByText("Edit board")).toBeNull();
  expect(screen.queryByLabelText(/Card width/)).toBeNull();
});

// What the server offers: the explorer measures and the person's own charts.
const MEASURES = ["my_actions", "published_actions", "meeting_turnout", "visible_cases"].map((measure) => `measure:${measure}`);
const everyCard = async (api) => [...MEASURES, ...(await api.list("admin")).map(({ id }) => `saved:${id}`)];
// #14614: a connected Pulse keeps the person's own board.
function connected({ stored = { customized: false, entries: [] }, readFails = 0, saveFails = 0, shareFails = 0, listFails = 0, shares = [] } = {}) {
  const api = { ...fixture(), isPreview: false };
  let reads = 0, saves = 0, shareCalls = 0, lists = 0;
  api.board = {
    read: vi.fn(async () => {
      if (reads++ < readFails) throw new Error("offline");
      return { shared: false, ...stored, options: await everyCard(api) };
    }),
    save: vi.fn(async () => {
      if (saves++ < saveFails) throw new Error("offline");
    }),
    share: vi.fn(async (_hat, _chapter, shared) => {
      if (shareCalls++ < shareFails) throw new Error("offline");
      return shared;
    }),
    shared: vi.fn(async () => {
      if (lists++ < listFails) throw new Error("offline");
      return shares;
    }),
  };
  return api;
}
const live = (api, hat = "admin", chapterId = "chapter-a") =>
  <LanguageProvider lang="en"><PulseView api={api} hat={hat} historyScope="a" chapterId={chapterId} /></LanguageProvider>;

it("draws the saved board, saves each change as measure and chart keys, and offers no second pin for built charts", async () => {
  const api = connected({ stored: { customized: true, entries: [{ key: "measure:meeting_turnout", pinned: true, size: "wide" }] } });
  render(live(api));
  await screen.findByText("My sign-ups");
  await screen.findByRole("button", { name: "Edit board" });
  expect(api.board.read).toHaveBeenCalledWith("admin", "chapter-a");
  expect(titles()[0]).toBe("Meeting check-ins");
  expect(cards()[0]).toHaveAttribute("data-board-size", "wide");
  const original = titles();
  fireEvent.click(button("Edit board"));
  expect(screen.getByText("Only you see this board. The phone apps keep their own Pulse layout.")).toBeVisible();
  fireEvent.click(button(`Move ${original[2]} down`));
  await waitFor(() => expect(api.board.save).toHaveBeenCalledTimes(1));
  const [hat, chapter, entries] = api.board.save.mock.calls[0];
  expect([hat, chapter]).toEqual(["admin", "chapter-a"]);
  expect(entries.slice(0, 4)).toEqual([
    { key: "measure:meeting_turnout", pinned: true, size: "wide" },
    { key: "measure:my_actions", pinned: false },
    expect.objectContaining({ key: expect.stringMatching(/^measure:/), pinned: false }),
    expect.objectContaining({ key: expect.stringMatching(/^measure:/), pinned: false }),
  ]);
  expect(entries.every(({ key }) => /^(measure|saved):/.test(key))).toBe(true);
  expect(entries.filter(({ key }) => key.startsWith("saved:")).every(({ pinned }) => pinned === false)).toBe(true);
  await screen.findByText("Board saved.", { exact: false });
  expect(screen.queryByRole("button", { name: /Pin on board · My sign-ups/ })).toBeNull();
  expect(screen.getAllByRole("button", { name: /Pin on board/ })).toHaveLength(4);
  fireEvent.click(button("Reset board"));
  await waitFor(() => expect(api.board.save).toHaveBeenLastCalledWith("admin", "chapter-a", null));
  expect(titles()).not.toEqual(original);
});

it("keeps a change that could not be saved on screen and retries it", async () => {
  const api = connected({ saveFails: 1 });
  render(live(api, "member"));
  await screen.findByRole("button", { name: "Edit board" });
  const original = titles();
  fireEvent.click(button("Edit board"));
  fireEvent.change(screen.getByLabelText(`Card width · ${original[0]}`), { target: { value: "half" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Your last board change could not be saved. It is still shown here.");
  expect(cards()[0]).toHaveAttribute("data-board-size", "half");
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
  await screen.findByText("Board saved.", { exact: false });
  expect(api.board.save).toHaveBeenCalledTimes(2);
  expect(api.board.save.mock.calls[1][2][0]).toEqual({ key: `measure:my_actions`, pinned: false, size: "half" });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("offers no editor until the saved board has been read", async () => {
  const api = connected({ readFails: 1 });
  const { unmount } = render(live(api, "member"));
  await screen.findByText("Your saved board could not be checked, so the standard board is shown and Edit board is unavailable.");
  expect(screen.queryByRole("button", { name: "Edit board" })).toBeNull();
  fireEvent.click(button("Try again"));
  await screen.findByRole("button", { name: "Edit board" });
  expect(api.board.save).not.toHaveBeenCalled();
  unmount();
  const none = connected();
  render(live(none, "member", null));
  await screen.findAllByText("My sign-ups");
  expect(none.board.read).not.toHaveBeenCalled();
});

it("retries a reset that could not be saved as a reset, never as the old board", async () => {
  const api = connected({ stored: { customized: true, entries: [{ key: "measure:meeting_turnout", pinned: true }] }, saveFails: 1 });
  render(live(api, "member"));
  await screen.findByRole("button", { name: "Edit board" });
  fireEvent.click(button("Edit board"));
  fireEvent.click(button("Reset board"));
  await screen.findByRole("alert");
  expect(api.board.save).toHaveBeenLastCalledWith("member", "chapter-a", null);
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
  await screen.findByText("Board saved.", { exact: false });
  expect(api.board.save).toHaveBeenCalledTimes(2);
  expect(api.board.save).toHaveBeenLastCalledWith("member", "chapter-a", null);
});

// #14614: share a board as a copy.
const dana = { share: "6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f", name: "Dana Rivera", entries: [
  { key: "measure:published_actions", pinned: true, size: "wide" }, { key: "measure:my_actions", pinned: false }] };

it("shares a saved board with the chapter, says what travels, and stops sharing", async () => {
  const api = connected({ stored: { customized: true, entries: [{ key: "measure:meeting_turnout", pinned: true }] }, shareFails: 1 });
  render(live(api, "member"));
  await screen.findByRole("button", { name: "Edit board" });
  fireEvent.click(button("Edit board"));
  const share = button("Share my board with my campaign");
  expect(share).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(share);
  expect(await screen.findByRole("alert")).toHaveTextContent("Your board could not be shared. Nothing changed.");
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Your board is shared with your campaign.")).toBeInTheDocument();
  expect(api.board.share.mock.calls).toEqual([["member", "chapter-a", true], ["member", "chapter-a", true]]);
  expect(button("Stop sharing my board")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/shared with your campaign as copies\. Each person gets only the cards they may see, never your built charts/)).toBeVisible();
  expect(screen.getByText("Your campaign can copy this board. Nobody else's board changes unless they choose it.")).toBeVisible();
  fireEvent.click(button("Stop sharing my board"));
  expect(await screen.findByText("Your board is no longer shared.")).toBeInTheDocument();
  expect(api.board.share).toHaveBeenLastCalledWith("member", "chapter-a", false);
  expect(button("Share my board with my campaign")).toHaveAttribute("aria-pressed", "false");
  expect(api.board.save).not.toHaveBeenCalled();
});

it("asks for a board change before sharing the standard board", async () => {
  const api = connected();
  render(live(api, "member"));
  await screen.findByRole("button", { name: "Edit board" });
  fireEvent.click(button("Edit board"));
  expect(screen.getByText("Change your board first to share it with your campaign.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Share my board with my campaign" })).toBeNull();
});

it("lists shared boards only when asked, copies one into the person's board, and undoes the copy", async () => {
  const unnamed = { share: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", name: null, entries: [{ key: "measure:meeting_turnout", pinned: false }] };
  const stored = [{ key: "measure:meeting_turnout", pinned: true, size: "half" }];
  const api = connected({ stored: { customized: true, entries: stored }, listFails: 1, shares: [dana, unnamed] });
  render(live(api, "member"));
  await screen.findByRole("button", { name: "Edit board" });
  fireEvent.click(button("Edit board"));
  expect(api.board.shared).not.toHaveBeenCalled();
  fireEvent.click(button("Show boards shared in your campaign"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Shared boards could not be loaded.");
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
  const list = await screen.findByRole("list", { name: "Boards shared in your campaign" });
  expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Dana Rivera's board · Cards you can see: 2 Use this board", "A campaign worker's board · Cards you can see: 1 Use this board"]);
  fireEvent.click(button("Use Dana Rivera's board"));
  await waitFor(() => expect(api.board.save).toHaveBeenCalledTimes(1));
  expect(api.board.save.mock.calls[0]).toEqual(["member", "chapter-a", dana.entries]);
  expect(titles().slice(0, 2)).toEqual(["Campaign action sign-ups", "Your action sign-ups"]);
  expect(cards()[0]).toHaveAttribute("data-board-size", "wide");
  expect(screen.getByText("Your board is now a copy of Dana Rivera's board.", { exact: false })).toBeVisible();
  fireEvent.click(button("Undo"));
  await waitFor(() => expect(api.board.save).toHaveBeenCalledTimes(2));
  expect(api.board.save.mock.calls[1]).toEqual(["member", "chapter-a", stored]);
  expect(titles()[0]).toBe("Meeting check-ins");
});

it("undoes a copy taken over the standard board as a reset, and says when nobody shares", async () => {
  const api = connected({ shares: [dana] });
  render(live(api, "member"));
  await screen.findByRole("button", { name: "Edit board" });
  fireEvent.click(button("Edit board"));
  fireEvent.click(button("Show boards shared in your campaign"));
  fireEvent.click(await screen.findByRole("button", { name: "Use Dana Rivera's board" }));
  await waitFor(() => expect(api.board.save).toHaveBeenCalledTimes(1));
  fireEvent.click(button("Undo"));
  await waitFor(() => expect(api.board.save).toHaveBeenLastCalledWith("member", "chapter-a", null));
  const empty = connected();
  render(live(empty, "member"));
  const edits = await screen.findAllByRole("button", { name: "Edit board" });
  fireEvent.click(edits.at(-1));
  fireEvent.click(screen.getAllByRole("button", { name: "Show boards shared in your campaign" }).at(-1));
  expect(await screen.findByText("No one else in your campaign is sharing a board right now.")).toBeVisible();
});

it("reads shared boards strictly and verifies the share reply", async () => {
  expect(sharedPulseBoards([{ ...dana, name: "  Dana Rivera ", entries: [...dana.entries, { key: "fixed:poll", pinned: false }, dana.entries[0]] },
    { share: dana.share.replace("6f", "7f"), name: "", entries: [{ key: "measure:x", pinned: "yes" }] }]))
    .toEqual([{ share: dana.share, name: "Dana Rivera", entries: dana.entries }]);
  for (const value of [null, {}, [null], [{ ...dana, share: "dana" }], [{ ...dana, entries: null }], [{ ...dana, name: 7 }]]) {
    expect(() => sharedPulseBoards(value), JSON.stringify(value)).toThrow("Shared boards could not be verified.");
  }
  const rpc = vi.fn(async (name) => ({ data: name === "share_pulse_board" ? { shared: false } : [dana], error: null }));
  const api = createPulseApi({ rpc });
  await expect(api.board.share("member", "chapter-a", true)).rejects.toThrow("Board sharing could not be verified.");
  expect(rpc).toHaveBeenCalledWith("share_pulse_board", { p_chapter_id: "chapter-a", p_shared: true, p_hat: "member" });
  await expect(api.board.shared("member", "chapter-a")).resolves.toEqual([dana]);
  expect(rpc).toHaveBeenLastCalledWith("list_shared_pulse_boards", { p_chapter_id: "chapter-a", p_surface: "web", p_hat: "member" });
});

// #15540.
const GONE = "saved:11111111-1111-4111-8111-111111111111";
const refusal = () => new PulseReadError("Pulse could not be verified.", { code: "42501", message: "layout unavailable" });
const keysOf = (call) => call[2].map(({ key }) => key);

const cases = { key: "measure:visible_cases", pinned: true };
const meetings = { key: "measure:meeting_turnout", pinned: true, size: "wide" };
const otherMeasures = MEASURES.filter((key) => key !== cases.key);
const caseBoard = { customized: true, entries: [meetings], shared: false, options: MEASURES };

async function caseShares(api, lang) {
  const label = (key, vars) => t(lang, "pulse." + key, vars);
  render(<LanguageProvider lang={lang}><PulseView api={api} hat="vp" chapterId="chapter-a" /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: label("boardEdit") }));
  fireEvent.click(button(label("boardSharedShow")));
  await screen.findByRole("list", { name: label("boardSharedList") });
  return label;
}

it.each(["en", "es"])("#16622 counts and copies only currently offered cards in %s", async (lang) => {
  const api = connected({ shares: [
    { ...dana, entries: [cases] },
    { share: "mixed", name: "Lee", entries: [cases, meetings] },
  ] });
  api.list = async () => [];
  api.board.read.mockResolvedValue(caseBoard);
  api.options = async () => ({ measures: ["meeting_turnout", "my_actions"], levels: ["chapter"], units: [] });
  const label = await caseShares(api, lang);
  const list = within(screen.getByRole("list", { name: label("boardSharedList") }));
  expect(list.getAllByRole("button")).toHaveLength(1);
  expect(list.getByText(label("boardSharedCards", { count: 1 }), { exact: false })).toHaveTextContent("Lee");
  fireEvent.click(list.getByRole("button"));
  expect(api.board.save).toHaveBeenCalledWith("vp", "chapter-a", [meetings]);
  await act(async () => {});
});

it.each(["en", "es"])("#16622 a refused copy cannot replace the board with zero shared cards in %s", async (lang) => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  api.board.save.mockRejectedValueOnce(refusal());
  const label = await caseShares(api, lang);
  const use = within(screen.getByRole("list", { name: label("boardSharedList") })).getByRole("button");
  use.focus();
  await act(async () => fireEvent.click(use));
  expect(api.board.save).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(label("boardSaved"), { exact: false })).toBeNull();
  expect(screen.queryByRole("button", { name: label("boardUndoUse") })).toBeNull();
  expect(screen.getByLabelText(label("boardWidth", { title: label("measures.meeting_turnout") }))).toHaveValue("wide");
  expect(screen.getByText(label("boardSharedCards", { count: 0 }), { exact: false })).toHaveFocus();
  expect(screen.queryByRole("alert")).toBeNull();
  const done = button(label("boardDone"));
  done.focus();
  await act(async () => fireEvent.click(done));
  expect(done).toHaveFocus();
});

it.each(["after a successful copy", "during a refused copy"])("#16622 saves an independent resize %s", async (when) => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  let rejectCopy;
  if (when === "during a refused copy") {
    api.board.save.mockImplementationOnce(() => new Promise((_, reject) => { rejectCopy = reject; }));
  } else {
    api.board.save.mockResolvedValueOnce().mockRejectedValueOnce(refusal());
  }
  await caseShares(api, "en");
  await act(async () => fireEvent.click(button("Use Dana Rivera's board")));
  if (!rejectCopy) expect(screen.getByText("Board saved.", { exact: false })).toBeInTheDocument();
  const width = () => screen.getByLabelText("Card width · Meeting check-ins");
  await act(async () => fireEvent.change(width(), { target: { value: "half" } }));
  expect(api.board.save.mock.calls[0][2]).toEqual([cases]);
  if (rejectCopy) {
    expect(width()).toHaveValue("half");
    expect(api.board.save).toHaveBeenCalledTimes(1);
    await act(async () => rejectCopy(refusal()));
  }
  expect(width()).toHaveValue("half");
  expect(api.board.save).toHaveBeenCalledTimes(rejectCopy ? 2 : 3);
  const stored = api.board.save.mock.calls.at(-1)[2];
  expect(stored).toContainEqual({ key: meetings.key, pinned: false, size: "half" });
  expect(stored.map(({ key }) => key)).not.toContain(cases.key);
  expect(screen.getByText("Board saved.", { exact: false })).toBeInTheDocument();
});

it("#16622 saves a second share queued behind a refused copy and can undo it", async () => {
  const api = connected({ shares: [
    { ...dana, entries: [cases] },
    { share: "mixed", name: "Lee", entries: [cases, { ...meetings, size: "half" }] },
  ] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  let rejectCopy;
  api.board.save.mockImplementationOnce(() => new Promise((_, reject) => { rejectCopy = reject; }));
  await caseShares(api, "en");
  fireEvent.click(button("Use Dana Rivera's board"));
  fireEvent.click(button("Use Lee's board"));
  await act(async () => rejectCopy(refusal()));
  expect(api.board.save).toHaveBeenLastCalledWith("vp", "chapter-a", [{ ...meetings, size: "half" }]);
  expect(screen.getByText("Your board is now a copy of Lee's board.", { exact: false })).toBeVisible();
  await act(async () => fireEvent.click(button("Undo")));
  expect(api.board.save).toHaveBeenLastCalledWith("vp", "chapter-a", [meetings]);
});

it.each(["en", "es"])("#16622 Undo of a copy made after a refused one goes back to the standard board in %s", async (lang) => {
  const api = connected({ shares: [
    { ...dana, entries: [cases] },
    { share: "second", name: "Lee", entries: [{ ...meetings, size: "half" }] },
  ] });
  api.list = async () => [];
  const standard = { ...caseBoard, customized: false, entries: [] };
  api.board.read.mockResolvedValueOnce(standard).mockResolvedValue({ ...standard, options: otherMeasures });
  api.board.save.mockRejectedValueOnce(refusal());
  const label = await caseShares(api, lang);
  const use = (name) => button(label("boardUseLabel", { board: label("boardOf", { name }) }));
  await act(async () => fireEvent.click(use("Dana Rivera")));
  expect(screen.getByText(label("boardShareFirst"))).toBeVisible();
  await act(async () => fireEvent.click(use("Lee")));
  expect(api.board.save).toHaveBeenLastCalledWith("vp", "chapter-a", [{ ...meetings, size: "half" }]);
  await act(async () => fireEvent.click(button(label("boardUndoUse"))));
  // null is the standard board; an empty list would be a board of the person's own with nothing on it.
  expect(api.board.save).toHaveBeenLastCalledWith("vp", "chapter-a", null);
  expect(screen.getByText(label("boardShareFirst"))).toBeVisible();
  expect(screen.queryByRole("button", { name: label("boardShare") })).toBeNull();
});

it("#16622 a change after a refused copy keeps the order of the standard board's other section", async () => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  const own = (await api.list("vp")).map(({ id }) => `saved:${id}`);
  expect(own.length).toBeGreaterThan(1);
  const standard = { ...caseBoard, customized: false, entries: [], options: [...MEASURES, ...own] };
  api.board.read.mockResolvedValueOnce(standard).mockResolvedValue({ ...standard, options: [...otherMeasures, ...own] });
  api.board.save.mockRejectedValueOnce(refusal());
  await caseShares(api, "en");
  await act(async () => fireEvent.click(button("Use Dana Rivera's board")));
  await act(async () => fireEvent.change(screen.getByLabelText("Card width · Meeting check-ins"), { target: { value: "half" } }));
  expect(keysOf(api.board.save.mock.calls.at(-1)).filter((key) => key.startsWith("saved:"))).toEqual(own);
});

// The count takes the focus only when the Use button that held it goes away.
const later = async (api, change) => {
  api.board.save.mockRejectedValueOnce(refusal());
  await act(async () => change());
};
it.each(["en", "es"])("#16622 a card withdrawn after a copy was saved leaves the focus where the person is, in %s", async (lang) => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  const label = await caseShares(api, lang);
  const use = within(screen.getByRole("list", { name: label("boardSharedList") })).getByRole("button");
  use.focus();
  await act(async () => fireEvent.click(use));
  const width = screen.getByLabelText(label("boardWidth", { title: label("measures.meeting_turnout") }));
  width.focus();
  await later(api, () => fireEvent.change(width, { target: { value: "half" } }));
  expect(screen.getByText(label("boardSharedCards", { count: 0 }), { exact: false })).not.toHaveFocus();
  expect(width).toHaveFocus();
});

it.each(["saved", "undone"])("#16622 a press that never took the focus is over once the copy is %s", async (how) => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  await caseShares(api, "en");
  // Safari does not focus a button that is clicked with the mouse.
  await act(async () => fireEvent.click(button("Use Dana Rivera's board")));
  if (how === "undone") await act(async () => fireEvent.click(button("Undo")));
  await later(api, () => fireEvent.change(screen.getByLabelText("Card width · Meeting check-ins"), { target: { value: "half" } }));
  expect(screen.getByText("Cards you can see: 0", { exact: false })).not.toHaveFocus();
});

it("#16622 a mouse press on a second board leaves the first one's refusal without the focus", async () => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }, { share: "second", name: "Lee", entries: [{ ...meetings, size: "half" }] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  let rejectCopy;
  api.board.save.mockImplementationOnce(() => new Promise((_, reject) => { rejectCopy = reject; }));
  await caseShares(api, "en");
  fireEvent.click(button("Use Dana Rivera's board"));
  fireEvent.click(button("Use Lee's board"));
  await act(async () => rejectCopy(refusal()));
  expect(screen.getByText("Cards you can see: 0", { exact: false })).not.toHaveFocus();
  expect(screen.getByText("Your board is now a copy of Lee's board.", { exact: false })).toBeVisible();
});

it.each(["en", "es"])("#16622 the count takes the focus when Try again is pressed and the copy is then refused, in %s", async (lang) => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  api.board.save.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(refusal());
  const label = await caseShares(api, lang);
  await act(async () => fireEvent.click(within(screen.getByRole("list", { name: label("boardSharedList") })).getByRole("button")));
  const again = within(screen.getByRole("alert")).getByRole("button");
  again.focus();
  await act(async () => fireEvent.click(again));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText(label("boardSharedCards", { count: 0 }), { exact: false })).toHaveFocus();
});

it("#16622 Try again hands its focus to the board's own control when the copy is then saved", async () => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }], saveFails: 1 });
  api.list = async () => [];
  api.board.read.mockResolvedValue(caseBoard);
  await caseShares(api, "en");
  await act(async () => fireEvent.click(button("Use Dana Rivera's board")));
  const again = within(screen.getByRole("alert")).getByRole("button");
  again.focus();
  await act(async () => fireEvent.click(again));
  expect(screen.getByText("Board saved.", { exact: false })).toBeInTheDocument();
  expect(button("Done")).toHaveFocus();
});

// Somebody goes to another control while a save is on its way, and leaves it
// again, so nothing has the focus when the answer comes.
const goElsewhere = (how) => {
  const width = screen.getByLabelText("Card width · Meeting check-ins");
  if (how === "presses elsewhere") return fireEvent.pointerDown(width);
  if (how === "leaves the page") return fireEvent.blur(window);
  if (how === "opens another tab") return fireEvent(document, new Event("visibilitychange"));
  width.focus();
  width.blur();
};
const pendingSave = (api) => {
  let settle;
  api.board.save.mockImplementationOnce(() => new Promise((resolve, reject) => { settle = { resolve, reject }; }));
  return () => settle;
};
const WAYS = ["stays", "focuses elsewhere", "presses elsewhere", "leaves the page", "opens another tab"];
it.each(WAYS)("#16622 a refused mouse press on Use when the person %s", async (how) => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  const answer = pendingSave(api);
  await caseShares(api, "en");
  const use = button("Use Dana Rivera's board");
  fireEvent.pointerDown(use);
  await act(async () => fireEvent.click(use));
  if (how !== "stays") goElsewhere(how);
  await act(async () => answer().reject(refusal()));
  const count = screen.getByText("Cards you can see: 0", { exact: false });
  if (how === "stays") expect(count).toHaveFocus(); else expect(document.body).toHaveFocus();
});

it.each(WAYS.flatMap((how) => [["lands", how], ["fails again", how]]))("#16622 a save that %s after Try again when the person %s", async (end, how) => {
  const api = connected();
  api.board.save.mockRejectedValueOnce(new Error("offline"));
  const answer = pendingSave(api);
  render(live(api, "vp"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  await act(async () => fireEvent.change(screen.getByLabelText("Card width · Meeting check-ins"), { target: { value: "half" } }));
  const again = within(screen.getByRole("alert")).getByRole("button");
  again.focus();
  await act(async () => fireEvent.click(again));
  if (how !== "stays") goElsewhere(how);
  await act(async () => (end === "lands" ? answer().resolve() : answer().reject(new Error("offline"))));
  const next = end === "lands" ? button("Done") : within(screen.getByRole("alert")).getByRole("button");
  if (how === "stays") expect(next).toHaveFocus(); else expect(document.body).toHaveFocus();
});

it.each([...WAYS, "leaves the page and comes back to it"])("#16622 a first read that answers after Try again when the person %s", async (how) => {
  const api = connected({ readFails: 1 });
  render(live(api, "vp"));
  const again = await screen.findByRole("button", { name: "Try again" });
  let answer;
  const read = api.board.read.getMockImplementation();
  api.board.read.mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(read()); }));
  again.focus();
  await act(async () => fireEvent.click(again));
  expect(again).toHaveFocus();
  if (how.endsWith("back to it")) {
    fireEvent.blur(window);
    fireEvent(document, new Event("visibilitychange"));
  } else if (how !== "stays") {
    // Then the person goes on: to the period, or away, and back to blank space.
    if (how === "focuses elsewhere") screen.getByLabelText("Period").focus();
    else if (how === "presses elsewhere") fireEvent.pointerDown(document.body);
    else if (how === "leaves the page") fireEvent.blur(window);
    else fireEvent(document, new Event("visibilitychange"));
    document.activeElement.blur();
  }
  await act(async () => answer());
  const edit = await screen.findByRole("button", { name: "Edit board" });
  if (how === "stays" || how.endsWith("back to it")) expect(edit).toHaveFocus(); else expect(document.body).toHaveFocus();
});

it.each(["en", "es"])("#16622 a Try again that fails again keeps the focus on Try again, and Undo hands it to the board's own control, in %s", async (lang) => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }], saveFails: 3 });
  api.list = async () => [];
  api.board.read.mockResolvedValue(caseBoard);
  const label = await caseShares(api, lang);
  await act(async () => fireEvent.click(within(screen.getByRole("list", { name: label("boardSharedList") })).getByRole("button")));
  const press = async (control) => { control.focus(); await act(async () => fireEvent.click(control)); };
  const again = () => within(screen.getByRole("alert")).getByRole("button");
  const first = again();
  await press(first);
  expect(first).not.toBeInTheDocument();
  expect(again()).toHaveFocus();
  await press(again());
  expect(again()).toHaveFocus();
  await press(button(label("boardUndoUse")));
  expect(api.board.save).toHaveBeenLastCalledWith("vp", "chapter-a", [meetings]);
  expect(button(label("boardDone"))).toHaveFocus();
});

it("#16622 a copy tried twice and then refused still hands the focus to its count", async () => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  api.board.save.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(refusal());
  await caseShares(api, "en");
  await act(async () => fireEvent.click(button("Use Dana Rivera's board")));
  for (let press = 0; press < 2; press += 1) {
    const again = within(screen.getByRole("alert")).getByRole("button");
    again.focus();
    await act(async () => fireEvent.click(again));
  }
  expect(screen.getByText("Cards you can see: 0", { exact: false })).toHaveFocus();
});

it("#16622 a Use button that goes away with the focus on it hands the focus to its count", async () => {
  const api = connected({ shares: [{ ...dana, entries: [cases] }] });
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  await caseShares(api, "en");
  await act(async () => fireEvent.click(button("Use Dana Rivera's board")));
  const width = screen.getByLabelText("Card width · Meeting check-ins");
  await later(api, () => { fireEvent.change(width, { target: { value: "half" } }); button("Use Dana Rivera's board").focus(); });
  expect(screen.getByText("Cards you can see: 0", { exact: false })).toHaveFocus();
});

it("#16622 restores an earlier copy and Undo when a retry loses every shared card but keeps a built chart", async () => {
  const api = connected({ shares: [
    { ...dana, entries: [cases] },
    { share: "first", name: "Lee", entries: [{ ...meetings, size: "half" }] },
  ] });
  const own = { key: GONE, pinned: false };
  api.list = async () => [];
  const board = { ...caseBoard, entries: [meetings, own], options: [...MEASURES, own.key] };
  api.board.read.mockResolvedValueOnce(board).mockResolvedValue({ ...board, options: [...otherMeasures, own.key] });
  api.board.save.mockResolvedValueOnce().mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(refusal());
  await caseShares(api, "en");
  await act(async () => fireEvent.click(button("Use Lee's board")));
  await act(async () => fireEvent.click(button("Use Dana Rivera's board")));
  await act(async () => fireEvent.click(within(screen.getByRole("alert")).getByRole("button")));
  expect(api.board.save).toHaveBeenCalledTimes(3);
  expect(api.board.save.mock.calls[2][2]).toEqual(expect.arrayContaining([cases, own]));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Board saved.", { exact: false })).toBeNull();
  expect(screen.getByLabelText("Card width · Meeting check-ins")).toHaveValue("half");
  expect(screen.getByText("Your board is now a copy of Lee's board.", { exact: false })).toBeVisible();
  await act(async () => fireEvent.click(button("Undo")));
  expect(api.board.save).toHaveBeenLastCalledWith("vp", "chapter-a", [meetings, own]);
});

it.each(["visible", "pending"])("#16622 withdraws %s figures before the trimmed save finishes", async (state) => {
  const api = connected();
  api.list = async () => [];
  api.board.read.mockResolvedValueOnce(caseBoard).mockResolvedValue({ ...caseBoard, options: otherMeasures });
  let finishRead, finishSave;
  const figures = { rows: [{ label: "2026-10", value: 789 }], floor: 25, person: false };
  const preview = api.preview;
  api.preview = (hat, spec) => {
    if (spec.measure !== "visible_cases") return preview(hat, spec);
    return state === "visible" ? figures : new Promise((resolve) => { finishRead = () => resolve(figures); });
  };
  api.board.save.mockRejectedValueOnce(refusal()).mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
  render(live(api, "vp"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  if (state === "visible") {
    expect(document.body).toHaveTextContent("789");
    fireEvent.click(button("Open details · Issues your role may read"));
  } else expect(finishRead).toBeTypeOf("function");
  const width = screen.getByLabelText("Card width · Meeting check-ins");
  width.focus();
  await act(async () => fireEvent.change(width, { target: { value: "half" } }));
  expect(finishSave).toBeTypeOf("function");
  await act(async () => finishRead?.());
  expect(document.body).not.toHaveTextContent("789");
  expect(screen.queryByRole("heading", { name: "Issues your role may read" })).toBeNull();
  expect(width).toHaveFocus();
  await act(async () => finishSave());
  expect(keysOf(api.board.save.mock.calls[1])).not.toContain(cases.key);
});

it("#16622 a withdrawn measure leaves the other cards' figures and open details alone, and reads only a measure offered again", async () => {
  const api = connected();
  api.list = async () => [];
  const every = [...otherMeasures, cases.key];
  let options = every;
  api.board.read = vi.fn(async () => ({ ...caseBoard, options }));
  const preview = vi.spyOn(api, "preview");
  const asked = () => preview.mock.calls.map(([, spec]) => spec.measure);
  render(live(api, "vp"));
  await screen.findByRole("button", { name: "Edit board" });
  await waitFor(() => expect(asked().sort()).toEqual(every.map((key) => key.slice("measure:".length)).sort()));
  fireEvent.click(await screen.findByRole("button", { name: "Open details · Meeting check-ins" }));
  const details = document.getElementById("pulse-detail-title");
  expect(details).toHaveTextContent("Meeting check-ins");
  const before = preview.mock.calls.length;
  // Sharing reads the board back when its answer is lost: Cases is withdrawn.
  const shareAgain = async () => {
    api.board.share.mockRejectedValueOnce(new Error("connection lost"));
    const reads = api.board.read.mock.calls.length;
    fireEvent.click(button("Share my board with my campaign"));
    await waitFor(() => expect(api.board.read).toHaveBeenCalledTimes(reads + 1));
    await act(async () => {});
  };
  fireEvent.click(button("Edit board"));
  options = otherMeasures;
  await shareAgain();
  expect(screen.queryByRole("heading", { name: "Issues your role may read" })).toBeNull();
  // The same answer again changes nothing either.
  await shareAgain();
  expect(preview).toHaveBeenCalledTimes(before);
  expect(details).toBeInTheDocument();
  options = every;
  await shareAgain();
  expect(await screen.findByRole("heading", { name: "Issues your role may read" })).toBeVisible();
  expect(asked().slice(before)).toEqual(["visible_cases"]);
  // A changed filter still reads every card.
  const now = preview.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Period"), { target: { value: "3m" } });
  await waitFor(() => expect(asked().slice(now).sort()).toEqual(asked().slice(0, before).sort()));
});

it("stores the Pulse cards as shown when the first change is to a built chart, so a share is never empty", async () => {
  const api = connected();
  render(live(api));
  await screen.findByText("My sign-ups");
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  const shown = cards().length;
  fireEvent.change(screen.getByLabelText("Card width · My sign-ups"), { target: { value: "half" } });
  await waitFor(() => expect(api.board.save).toHaveBeenCalledTimes(1));
  const keys = keysOf(api.board.save.mock.calls[0]);
  expect(keys.filter((key) => key.startsWith("measure:"))).toHaveLength(shown);
  expect(api.board.save.mock.calls[0][2].find(({ size }) => size === "half").key).toMatch(/^saved:/);
});

it("drops only the cards the server no longer offers and saves the rest", async () => {
  const api = connected({ stored: { customized: true, entries: [{ key: "measure:my_actions", pinned: false }, { key: GONE, pinned: false }] } });
  const offered = await everyCard(api);
  const { read } = api.board;
  api.board.read = vi.fn(async (...args) => ({ ...await read(...args), options: api.board.read.mock.calls.length > 1 ? offered : [...offered, GONE] }));
  api.board.save = vi.fn(async (_hat, _chapter, entries) => { if (entries.some(({ key }) => !offered.includes(key))) throw refusal(); });
  render(live(api, "member"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  fireEvent.change(screen.getByLabelText("Card width · Your action sign-ups"), { target: { value: "wide" } });
  await screen.findByText("Board saved.", { exact: false });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(keysOf(api.board.save.mock.calls[0])).toContain(GONE);
  const kept = api.board.save.mock.calls[1][2];
  expect(kept.every(({ key }) => offered.includes(key))).toBe(true);
  expect(kept[0]).toEqual({ key: "measure:my_actions", pinned: false, size: "wide" });
  // The withdrawn card does not come back with the next change.
  const before = api.board.save.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Card width · Your action sign-ups"), { target: { value: "half" } });
  await waitFor(() => expect(api.board.save).toHaveBeenCalledTimes(before + 1));
  expect(keysOf(api.board.save.mock.calls[before])).not.toContain(GONE);
});

it("keeps a refused change on screen with Try again when no card was withdrawn", async () => {
  const api = connected();
  api.board.read = vi.fn(async () => ({ customized: false, shared: false, entries: [], options: await everyCard(api) }));
  api.board.save = vi.fn(async () => { throw refusal(); });
  render(live(api, "member"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  fireEvent.change(screen.getByLabelText("Card width · Your action sign-ups"), { target: { value: "wide" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Your last board change could not be saved. It is still shown here.");
  expect(cards()[0]).toHaveAttribute("data-board-size", "wide");
});

it.each(["succeeds", "fails"])("never lets a save for one chapter that %s late touch the next chapter's board", async (outcome) => {
  const api = connected();
  const boards = { "chapter-a": [{ key: "measure:my_actions", pinned: false }, { key: GONE, pinned: false }], "chapter-b": [{ key: "measure:meeting_turnout", pinned: true }] };
  api.board.read = vi.fn(async (_hat, chapter) => ({ customized: true, shared: false, entries: boards[chapter], options: [...await everyCard(api), ...(chapter === "chapter-a" ? [GONE] : [])] }));
  let settle;
  api.board.save = vi.fn((_hat, chapter) => chapter === "chapter-a"
    ? new Promise((resolve, reject) => { settle = outcome === "succeeds" ? resolve : () => reject(new Error("offline")); }) : Promise.resolve());
  const { rerender } = render(live(api, "member"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  fireEvent.change(screen.getByLabelText("Card width · Your action sign-ups"), { target: { value: "wide" } });
  await waitFor(() => expect(settle).toBeTypeOf("function"));
  rerender(live(api, "member", "chapter-b"));
  await waitFor(() => expect(titles()[0]).toBe("Meeting check-ins"));
  await act(async () => { settle(); });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Board saved.", { exact: false })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  fireEvent.change(screen.getByLabelText("Card width · Meeting check-ins"), { target: { value: "half" } });
  await waitFor(() => expect(api.board.save.mock.calls.at(-1)[1]).toBe("chapter-b"));
  expect(keysOf(api.board.save.mock.calls.at(-1))).not.toContain(GONE);
});

it("ends Undo with the next change, and keeps the person's own board as the Undo of a second copy", async () => {
  const stored = [{ key: "measure:meeting_turnout", pinned: true, size: "wide" }];
  const other = { share: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", name: "Lee Park", entries: [{ key: "measure:my_actions", pinned: true }] };
  const api = connected({ stored: { customized: true, entries: stored }, shares: [dana, other] });
  render(live(api, "member"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  fireEvent.click(button("Show boards shared in your campaign"));
  fireEvent.click(await screen.findByRole("button", { name: "Use Dana Rivera's board" }));
  fireEvent.click(button("Use Lee Park's board"));
  fireEvent.click(button("Undo"));
  await waitFor(() => expect(api.board.save.mock.calls.at(-1)[2]).toEqual(stored));
  fireEvent.click(button("Use Dana Rivera's board"));
  expect(button("Undo")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Card width · Your action sign-ups"), { target: { value: "half" } });
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

// #15540: the answer lands while the next chapter is still
// loading, and again once it has loaded. Neither may change the next board.
const nextBoard = { customized: true, shared: false, entries: [{ key: "measure:meeting_turnout", pinned: true }], options: ["measure:meeting_turnout", "measure:my_actions", "measure:published_actions"] };
function switching(first) {
  const api = connected();
  let openNext;
  const next = new Promise((resolve) => { openNext = () => resolve(nextBoard); });
  api.board.read = vi.fn((_hat, chapter) => chapter === "chapter-a" ? first() : next);
  return { api, openNext: () => openNext() };
}

it.each(["while it loads", "after it loads"])("never lets a share answer for one chapter mark the next chapter's board shared %s", async (when) => {
  const { api, openNext } = switching(async () => ({ ...nextBoard, entries: [{ key: "measure:my_actions", pinned: true }] }));
  let answer;
  api.board.share = vi.fn(() => new Promise((resolve) => { answer = () => resolve(true); }));
  const { rerender } = render(live(api, "member"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  fireEvent.click(button("Share my board with my campaign"));
  rerender(live(api, "member", "chapter-b"));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Edit board" })).toBeNull());
  if (when === "while it loads") await act(async () => { answer(); });
  await act(async () => { openNext(); });
  await waitFor(() => expect(titles()[0]).toBe("Meeting check-ins"));
  if (when === "after it loads") await act(async () => { answer(); });
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  expect(button("Share my board with my campaign")).toHaveAttribute("aria-pressed", "false");
  expect(button("Share my board with my campaign")).not.toHaveAttribute("aria-busy");
  expect(screen.queryByText("Your board is shared with your campaign.")).toBeNull();
});

it.each(["while it loads", "after it loads"])("never lets a withdrawn-card retry for one chapter rearrange the next chapter's board %s", async (when) => {
  let reads = 0, retry;
  const first = () => reads++ === 0
    ? Promise.resolve({ ...nextBoard, entries: [{ key: "measure:my_actions", pinned: true }, { key: GONE, pinned: false }], options: [...nextBoard.options, GONE] })
    : new Promise((resolve) => { retry = () => resolve({ ...nextBoard, entries: [], options: ["measure:my_actions"] }); });
  const { api, openNext } = switching(first);
  api.board.save = vi.fn(async (_hat, chapter, entries) => { if (chapter === "chapter-a" && entries.some(({ key }) => key === GONE)) throw refusal(); });
  const { rerender } = render(live(api, "member"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  fireEvent.change(screen.getByLabelText("Card width · Your action sign-ups"), { target: { value: "wide" } });
  await waitFor(() => expect(retry).toBeTypeOf("function"));
  rerender(live(api, "member", "chapter-b"));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Edit board" })).toBeNull());
  if (when === "while it loads") await act(async () => { retry(); });
  await act(async () => { openNext(); });
  await waitFor(() => expect(titles()[0]).toBe("Meeting check-ins"));
  if (when === "after it loads") await act(async () => { retry(); });
  expect(titles()[0]).toBe("Meeting check-ins");
  expect(screen.queryByText("Board saved.", { exact: false })).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  fireEvent.change(screen.getByLabelText("Card width · Meeting check-ins"), { target: { value: "half" } });
  await waitFor(() => expect(api.board.save.mock.calls.at(-1)[1]).toBe("chapter-b"));
  expect(api.board.save.mock.calls.at(-1)[2][0]).toEqual({ key: "measure:meeting_turnout", pinned: true, size: "half" });
  expect(keysOf(api.board.save.mock.calls.at(-1))).not.toContain(GONE);
});

// Follow-ups to #15540.
const share = () => fireEvent.click(button("Share my board with my campaign"));
async function editing(api) {
  render(live(api, "member"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
}
const saved = { customized: true, entries: [{ key: "measure:my_actions", pinned: true }] };

it("reads back a share whose answer was lost, and says it is shared when it is", async () => {
  const api = connected({ stored: { ...saved } });
  api.board.share = vi.fn(async () => { api.board.read = vi.fn(async () => ({ ...saved, shared: true, options: MEASURES })); throw new Error("connection lost"); });
  await editing(api);
  share();
  expect(await screen.findByRole("button", { name: "Stop sharing my board" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Your campaign can copy this board. Nobody else's board changes unless they choose it.")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("never says a board is private or unchanged while its sharing is unknown, and settles it on request", async () => {
  const api = connected({ stored: { ...saved } });
  await editing(api);
  const lost = async () => { throw new Error("connection lost"); };
  api.board.share = vi.fn(lost);
  api.board.read = vi.fn(lost);
  share();
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("We couldn't confirm whether your board is shared.");
  expect(screen.queryByText(/Only you see this board/)).toBeNull();
  expect(screen.queryByText(/Nothing changed/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Share my board with my campaign" })).toBeNull();
  await act(async () => { fireEvent.click(button("Check again")); });
  expect(screen.getByRole("alert")).toHaveTextContent("We couldn't confirm whether your board is shared.");
  api.board.read = vi.fn(async () => ({ ...saved, shared: true, options: MEASURES }));
  fireEvent.click(button("Check again"));
  expect(await screen.findByRole("button", { name: "Stop sharing my board" })).toBeVisible();
  expect(api.board.share).toHaveBeenCalledTimes(1);
});

it.each(["PGRST001", "PGRST000", "08006", "57P01", undefined])("reads the share back after error code %s, which may follow a commit", async (code) => {
  const api = connected({ stored: { ...saved } });
  await editing(api);
  api.board.share = vi.fn(async () => { throw Object.assign(new PulseReadError("Pulse could not be verified.", { code, message: "connection lost" })); });
  let answer;
  api.board.read = vi.fn(() => new Promise((resolve) => { answer = () => resolve({ ...saved, shared: true, options: MEASURES }); }));
  share();
  await waitFor(() => expect(answer).toBeTypeOf("function"));
  // Nothing calls the board private while the read is out.
  expect(screen.queryByText(/Only you see this board/)).toBeNull();
  await act(async () => { answer(); });
  expect(button("Stop sharing my board")).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByText(/Nothing changed/)).toBeNull();
});

it("says nothing changed when the server refused the share, without asking again", async () => {
  const api = connected({ stored: { ...saved } });
  await editing(api);
  await waitFor(() => expect(api.board.read).toHaveBeenCalledTimes(1));
  api.board.share = vi.fn(async () => { throw refusal(); });
  share();
  expect(await screen.findByRole("alert")).toHaveTextContent("Your board could not be shared. Nothing changed.");
  expect(api.board.read).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Only you see this board/)).toBeVisible();
});

it("offers no board tools for a chart this role cannot open, never saves it, and adds tools for a chart offered later", async () => {
  const api = connected();
  const all = await everyCard(api);
  const chart = (await api.list("admin")).find(({ title }) => title === "My sign-ups");
  const without = all.filter((key) => key !== `saved:${chart.id}`);
  api.board.read = vi.fn(async () => ({ customized: false, shared: false, entries: [], options: without }));
  const { unmount } = render(live(api));
  await screen.findByText("My sign-ups");
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  expect(screen.queryByLabelText("Card width · My sign-ups")).toBeNull();
  expect(titles("Your charts")).toContain("My sign-ups");
  fireEvent.change(screen.getAllByLabelText(/^Card width/)[0], { target: { value: "wide" } });
  await waitFor(() => expect(api.board.save).toHaveBeenCalledTimes(1));
  expect(keysOf(api.board.save.mock.calls[0])).not.toContain(`saved:${chart.id}`);
  // Asked about once when the page listed it and once when Edit board opened,
  // never on a later change.
  expect(api.board.read).toHaveBeenCalledTimes(3);
  fireEvent.click(button("Done"));
  await act(async () => {});
  expect(api.board.read).toHaveBeenCalledTimes(3);
  unmount();
  api.board.read = vi.fn(async () => ({ customized: false, shared: false, entries: [], options: api.board.read.mock.calls.length > 1 ? all : without }));
  render(live(api));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  expect(await screen.findByLabelText("Card width · My sign-ups")).toBeVisible();
});

it("still saves a second edit that was waiting when another chapter's board starts saving", async () => {
  const api = connected();
  const settle = [];
  api.board.save = vi.fn((_hat, chapter) => chapter === "chapter-a" ? new Promise((resolve) => { settle.push(resolve); }) : Promise.resolve());
  const { rerender } = render(live(api, "member"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  const width = (value) => fireEvent.change(screen.getByLabelText("Card width · Your action sign-ups"), { target: { value } });
  width("half");
  await waitFor(() => expect(settle).toHaveLength(1));
  width("wide");
  rerender(live(api, "member", "chapter-b"));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  width("half");
  await waitFor(() => expect(api.board.save.mock.calls.at(-1)[1]).toBe("chapter-b"));
  await act(async () => { settle[0](); });
  const first = api.board.save.mock.calls.filter(([, chapter]) => chapter === "chapter-a");
  expect(first).toHaveLength(2);
  expect(first[1][2].find(({ key }) => key === "measure:my_actions").size).toBe("wide");
});

it("asks again about a chart when Edit board is next opened after a failed check, and counts only cards the board holds", async () => {
  const api = connected();
  const all = await everyCard(api);
  const charts = await api.list("admin");
  const chart = charts.find(({ title }) => title === "My sign-ups");
  let reads = 0;
  api.board.read = vi.fn(async () => {
    reads += 1;
    if (reads === 2) throw new Error("offline");
    return { customized: false, shared: false, entries: [], options: reads === 1 ? all.filter((key) => key !== `saved:${chart.id}`) : all };
  });
  render(live(api));
  await screen.findByText("My sign-ups");
  await waitFor(() => expect(reads).toBe(2));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  expect(await screen.findByLabelText("Card width · My sign-ups")).toBeVisible();
  expect(reads).toBe(3);
});

it("announces a move among only the cards the board can hold", async () => {
  const api = connected();
  const charts = await api.list("admin");
  const all = await everyCard(api);
  api.board.read = vi.fn(async () => ({ customized: false, shared: false, entries: [], options: all.filter((key) => key !== `saved:${charts[0].id}`) }));
  render(live(api));
  fireEvent.click(await screen.findByRole("button", { name: "Edit board" }));
  const last = charts.at(-1).title;
  fireEvent.change(await screen.findByLabelText(`Card width · ${last}`), { target: { value: "half" } });
  await screen.findByText(`${last}: position ${charts.length - 1} of ${charts.length - 1}.`, { exact: false });
});

// Migration 20261221021000 is on Main before a hosted database has it.
it.each(["PGRST202", "42883"])("shows the standard Pulse, with nothing about boards, where the server has none yet (%s)", async (code) => {
  const api = connected();
  api.board.read = vi.fn(async () => { throw new PulseReadError("Pulse could not be verified.", { code, message: "Could not find the function public.get_pulse_board" }); });
  render(live(api, "member"));
  await screen.findByText("Your action sign-ups");
  await waitFor(() => expect(api.board.read).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(titles().length).toBeGreaterThan(1);
  expect(screen.queryByText(/saved board/i)).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit board" })).toBeNull();
  expect(api.board.read).toHaveBeenCalledTimes(1);
});

it.each([["PGRST001"], ["42501"], ["57014"], [undefined]])("still says the saved board could not be checked in a real outage or refusal (%s)", async (code) => {
  const api = connected();
  api.board.read = vi.fn(async () => { throw new PulseReadError("Pulse could not be verified.", { code, message: "function get_pulse_board does not exist" }); });
  render(live(api, "member"));
  await screen.findByText("Your saved board could not be checked, so the standard board is shown and Edit board is unavailable.");
  expect(button("Try again")).toBeVisible();
});

it("says nothing about boards while the first read is still out", async () => {
  const api = connected();
  api.board.read = vi.fn(() => new Promise(() => {}));
  render(live(api, "member"));
  await screen.findByText("Your action sign-ups");
  expect(screen.queryByText(/saved board/i)).toBeNull();
});

it("asks again about a chart that a share read-back withdrew after it had been offered", async () => {
  const api = connected({ stored: { ...saved } });
  const all = await everyCard(api);
  const chart = (await api.list("member"))[0];
  const without = all.filter((key) => key !== `saved:${chart.id}`);
  const answers = [without, all, without, all];
  let reads = 0;
  api.board.read = vi.fn(async () => ({ ...saved, shared: false, options: answers[Math.min(reads++, 3)] }));
  api.board.share = vi.fn(async () => { throw new Error("connection lost"); });
  await editing(api);
  await screen.findByLabelText(`Card width · ${chart.title}`);
  expect(reads).toBe(2);
  share();
  await waitFor(() => expect(reads).toBe(4));
  expect(await screen.findByLabelText(`Card width · ${chart.title}`)).toBeVisible();
});

// The two notes left open by the final review of #15552.
it("says it is checking while a failed board read is tried again, and keeps the keyboard's place", async () => {
  const api = connected();
  const answers = [];
  const options = await everyCard(api);
  api.board.read = vi.fn(() => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }));
  render(live(api, "member"));
  await screen.findByText("Your action sign-ups");
  await act(async () => { answers[0].reject(new Error("offline")); });
  const retry = button("Try again");
  retry.focus();
  fireEvent.click(retry);
  expect(screen.getByText("Checking your saved board…")).toBeVisible();
  expect(button("Try again")).toBe(retry);
  expect(retry).toHaveFocus();
  expect(retry).toHaveAttribute("aria-busy", "true");
  fireEvent.click(retry);
  expect(api.board.read).toHaveBeenCalledTimes(2);
  await act(async () => { answers[1].reject(new Error("offline")); });
  expect(screen.getByText(/^Your saved board could not be checked/)).toBeVisible();
  expect(retry).not.toHaveAttribute("aria-busy");
  fireEvent.click(retry);
  await act(async () => { answers[2].resolve({ customized: false, shared: false, entries: [], options }); });
  expect(button("Edit board")).toHaveFocus();
  expect(screen.queryByText(/saved board/i)).toBeNull();
});

it("asks again about a chart that stayed listed while it was withdrawn when Edit board is next opened", async () => {
  const api = connected();
  const all = await everyCard(api);
  const chart = (await api.list("admin")).find(({ title }) => title === "My sign-ups");
  let options = all.filter((key) => key !== `saved:${chart.id}`);
  api.board.read = vi.fn(async () => ({ customized: false, shared: false, entries: [], options }));
  render(live(api));
  await screen.findByText("My sign-ups");
  await waitFor(() => expect(api.board.read).toHaveBeenCalledTimes(2));
  fireEvent.click(button("Edit board"));
  await waitFor(() => expect(api.board.read).toHaveBeenCalledTimes(3));
  expect(screen.queryByLabelText("Card width · My sign-ups")).toBeNull();
  options = all;
  fireEvent.click(button("Done"));
  fireEvent.click(button("Edit board"));
  expect(await screen.findByLabelText("Card width · My sign-ups")).toBeVisible();
});
