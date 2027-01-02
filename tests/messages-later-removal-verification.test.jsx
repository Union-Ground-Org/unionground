// Tooling ledger 1781 (#13582, website Later): when a removal reports that
// nothing was removed, only a settled read of the whole list that no longer
// holds the save shows "Message unavailable". A failed, refused or drifting
// read keeps the list's own failure and Retry; a read that stopped before the
// end without the save says it could not be confirmed, and only a read
// that still shows it says it is still there. None brings back an old row.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LaterList } from "../src/features/messaging/LaterList.jsx";
import { t as translate } from "../src/lib/i18n.js";

const row = (n) => ({ id: String(n),
  status: "in_progress", savedAt: `2026-12-10T1${n}:00:00Z`, sourceKind: "private", messageId: `m${n}`, targetId: `c${n}`,
  author: "Dana R.", place: "night-shift", sentAt: "2026-12-10T09:00:00Z", firstLine: `Swap list ${n}`, firstLineEs: null,
});
const counts = (inProgress) => ({ inProgress, archived: 0, completed: 0 });
const page = (items, total, next = null) => ({ items, next, counts: counts(total) });
const cursor = (n) => ({ id: String(n), savedAt: `2026-12-10T1${n}:00:00Z` });

function mount(lang, listLater, scope = "member-1") {
  const t = (key, vars) => translate(lang, key, vars);
  const api = { pollScope: scope, listLater, setLaterStatus: vi.fn(), removeLaterItem: vi.fn(async () => ({ removed: false })) };
  const onNotice = vi.fn();
  const view = (next = api) => <LaterList api={next} t={t} lang={lang} formatTime={() => "5h"} onOpen={vi.fn()} onNotice={onNotice} onCounts={vi.fn()} />;
  const { rerender } = render(view());
  return { api, onNotice, rerender: (next) => rerender(view(next)) };
}

describe.each(["en", "es"])("Later removal that reports nothing removed (%s)", lang => {
  const text = key => translate(lang, key);
  // A Later row's Remove button is named for the row's first line.
  const remove = async line => {
    const button = await screen.findByRole("button", { name: translate(lang, "inbox.later.remove.label", { line }) });
    await act(async () => { fireEvent.click(button); });
  };

  it.each([
    ["offline", () => Promise.reject(new Error("offline"))],
    ["refused", () => Promise.reject(Object.assign(new Error("denied"), { code: "42501" }))],
  ])("keeps the failure and Retry when the check read is %s, and never calls the save unavailable", async (_name, failing) => {
    const listLater = vi.fn().mockResolvedValueOnce(page([row(1), row(2)], 2)).mockImplementationOnce(failing);
    const { onNotice } = mount(lang, listLater);
    await remove("Swap list 1");
    expect(await screen.findByText(text("inbox.later.loadFailed"))).toBeTruthy();
    expect(screen.getByRole("button", { name: text("inbox.later.retry") })).toBeTruthy();
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.sourceUnavailable"));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeFailed"));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeUnconfirmed"));
    expect(screen.queryByText("Swap list 1")).toBeNull();
    expect(screen.queryByText("Swap list 2")).toBeNull();
    listLater.mockResolvedValueOnce(page([row(1), row(2)], 2));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: text("inbox.later.retry") })); });
    expect(await screen.findByText("Swap list 1")).toBeTruthy();
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.sourceUnavailable"));
  });

  it("keeps the failure when the count drifts between the pages of the check read", async () => {
    // Show more reads page one again with page two; the check read after the
    // removal does the same, and its second page reports a smaller total.
    const listLater = vi.fn()
      .mockResolvedValueOnce(page([row(1)], 2, cursor(1)))
      .mockResolvedValueOnce(page([row(1)], 2, cursor(1)))
      .mockResolvedValueOnce(page([row(2)], 2))
      .mockResolvedValueOnce(page([row(1)], 2, cursor(1)))
      .mockResolvedValueOnce(page([], 1));
    const { onNotice } = mount(lang, listLater);
    await screen.findByText("Swap list 1");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: text("inbox.later.more") })); });
    await screen.findByText("Swap list 2");
    await remove("Swap list 2");
    expect(await screen.findByText(text("inbox.later.loadFailed"))).toBeTruthy();
    expect(listLater).toHaveBeenCalledTimes(5);
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeUnconfirmed"));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.sourceUnavailable"));
    expect(screen.queryByText("Swap list 2")).toBeNull();
  });

  it("says only that it could not confirm when the check read stopped before the end without the save", async () => {
    const listLater = vi.fn()
      .mockResolvedValueOnce(page([row(1)], 1))
      .mockResolvedValueOnce(page([row(4)], 2, cursor(4)))
      .mockResolvedValueOnce(page([row(4)], 2, cursor(4)))
      .mockResolvedValueOnce(page([row(1)], 2));
    const { onNotice } = mount(lang, listLater);
    await remove("Swap list 1");
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(text("inbox.later.removeUnconfirmed")));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.sourceUnavailable"));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeFailed"));
    expect(screen.getByText("Swap list 4")).toBeTruthy();
    expect(screen.queryByText("Swap list 1")).toBeNull();
    // Show more stays and reads on from the first page.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: text("inbox.later.more") })); });
    expect(await screen.findByText("Swap list 1")).toBeTruthy();
    expect(listLater).toHaveBeenLastCalledWith("in_progress", cursor(4), 50);
  });

  it("says it is still there when a check read that stopped early still shows the save", async () => {
    const listLater = vi.fn()
      .mockResolvedValueOnce(page([row(1)], 2, cursor(1)))
      .mockResolvedValueOnce(page([row(1)], 2, cursor(1)));
    const { onNotice } = mount(lang, listLater);
    await remove("Swap list 1");
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(text("inbox.later.removeFailed")));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeUnconfirmed"));
    expect(screen.getByText("Swap list 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: text("inbox.later.more") })).toBeTruthy();
  });

  it("calls a save unavailable only after a whole settled read no longer holds it", async () => {
    const listLater = vi.fn()
      .mockResolvedValueOnce(page([row(1), row(2)], 2))
      .mockResolvedValueOnce(page([row(2)], 1));
    const { onNotice } = mount(lang, listLater);
    await remove("Swap list 1");
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(text("inbox.sourceUnavailable")));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeUnconfirmed"));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeFailed"));
    expect(screen.queryByText("Swap list 1")).toBeNull();
  });

  it("says it could not be removed when the settled read still holds the save", async () => {
    const listLater = vi.fn().mockResolvedValue(page([row(1)], 1));
    const { onNotice } = mount(lang, listLater);
    await remove("Swap list 1");
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(text("inbox.later.removeFailed")));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeUnconfirmed"));
    expect(screen.getByText("Swap list 1")).toBeTruthy();
  });

  it("says nothing about a removal whose check read finishes for another reader", async () => {
    const late = Promise.withResolvers();
    const listLater = vi.fn().mockResolvedValueOnce(page([row(1), row(2)], 2)).mockReturnValueOnce(late.promise);
    const { api, onNotice, rerender } = mount(lang, listLater);
    await remove("Swap list 1");
    const next = { ...api, pollScope: "member-2", listLater: vi.fn().mockResolvedValue(page([], 0)) };
    rerender(next);
    await act(async () => { late.resolve(page([row(2)], 1)); });
    await screen.findByText(text("inbox.later.empty.in_progress"));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeUnconfirmed"));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.sourceUnavailable"));
    expect(onNotice).not.toHaveBeenCalledWith(text("inbox.later.removeFailed"));
    expect(screen.queryByText("Swap list 2")).toBeNull();
  });
});
