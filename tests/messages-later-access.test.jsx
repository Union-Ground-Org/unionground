import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LaterList } from "../src/features/messaging/LaterList.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { MemberApiError } from "../src/lib/memberApiError.js";

const saved = (id, line) => ({ id, sourceKind: "task", messageId: "note-" + id, targetId: "task-" + id,
  author: "Alex", place: "Meeting " + id, firstLine: line, firstLineEs: line + " ES" });
const old = saved("a", "Old preview");
const fresh = saved("b", "Fresh preview");
const last = saved("c", "Final row");
const cursor = id => ({ id, savedAt: "2026-12-10T12:30:00.000123Z" });
const page = (items, next = null, total = items.length) => ({
  items, next, counts: { inProgress: total, completed: 0, archived: 0 },
});
const denied = code => new MemberApiError("Later", { code, message: "unavailable" });
function client() {
  return {
    listLater: vi.fn().mockResolvedValueOnce(page([old], cursor(old.id), 2)),
    setLaterStatus: vi.fn(), removeLaterItem: vi.fn(),
  };
}
const click = name => fireEvent.click(screen.getByRole("button", { name }));
function show(api, lang = "en") {
  const onCounts = vi.fn();
  const onNotice = vi.fn();
  const view = source => <LaterList api={source} t={(key, vars) => translate(lang, key, vars)} lang={lang}
    onOpen={vi.fn()} formatTime={() => ""} onNotice={onNotice} onCounts={onCounts} />;
  const { rerender } = render(view(api));
  return { onCounts, onNotice, replace: source => rerender(view(source)) };
}

describe("Later checks the visible prefix again", () => {
  it("does not run a stale write after a read is interrupted by a new login on the same transport", async () => {
    const api = client();
    const next = Promise.withResolvers();
    api.pollScope = "viewer:1";
    api.listLater.mockReturnValueOnce(next.promise).mockResolvedValue(page([fresh]));
    const { replace } = show(api);
    await screen.findByText(old.firstLine);
    click("Show more");
    click(/Archive:/);
    expect(api.setLaterStatus).not.toHaveBeenCalled();
    api.pollScope = "viewer:2";
    replace(api);
    await screen.findByText(fresh.firstLine);
    await act(async () => { next.reject(new Error("network")); });
    expect(screen.queryByText(old.firstLine)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("rejects an acknowledgment for the wrong save without losing the authorized row", async () => {
    const api = client();
    api.setLaterStatus.mockResolvedValue({ id: fresh.id, status: "archived" });
    const { onNotice } = show(api);
    await screen.findByText(old.firstLine);
    click(/Archive:/);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("That message could not be moved. It is still where it was."));
    expect(screen.getByText(old.firstLine)).toBeTruthy();
  });

  it.each([["en", false], ["es", false], ["en", true], ["es", true]])(
    "drops a delayed continuation when the inbox changes role and session (%s, alternate=%s)", async (lang, alt) => {
      const { MessagesView } = await import("../src/views/MessagesView.jsx");
      const { LanguageProvider } = await import("../src/lib/LanguageContext.jsx");
      const pending = Promise.withResolvers();
      const previous = { ...client(), pollScope: "member:one" };
      previous.listLater.mockReturnValueOnce(pending.promise);
      const replacement = { ...client(), pollScope: "member:two", listLater: vi.fn().mockResolvedValue(page([fresh])) };
      const inbox = (api, staff) => <LanguageProvider lang={lang}>
        <MessagesView desktop alt={alt} staffAccess={staff} messagingApi={api}
          data={{ member: { id: "member", chapterId: "ch" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] } }}
          onNotice={vi.fn()} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()} />
      </LanguageProvider>;
      const { rerender } = render(inbox(previous, true));
      click(lang === "es" ? "Para después" : "Later");
      await screen.findByText(/Old preview/);
      click(lang === "es" ? "Ver más" : "Show more");
      expect(previous.listLater).toHaveBeenCalledTimes(2);
      rerender(inbox(replacement, false));
      await screen.findByText(/Fresh preview/);
      await act(async () => { pending.resolve(page([last])); });
      expect(screen.queryByText(/Old preview/)).toBeNull();
      expect(screen.queryByText(/Final row/)).toBeNull();
    },
  );

  it.each(["en", "es"])("replaces a revoked source even when counts and the continuation are nonempty (%s)", async lang => {
    const api = client();
    api.listLater.mockImplementation(async (_, before) => before ? page([last], null, 2) : page([fresh], cursor(fresh.id), 2));
    show(api, lang);
    await screen.findByText(/Old preview/);
    click(lang === "en" ? "Show more" : "Ver más");
    await screen.findByText(/Final row/);
    expect(screen.queryByText(/Old preview|Meeting a/)).toBeNull();
    expect(screen.getByText(lang === "en" ? "Fresh preview" : "Fresh preview ES")).toBeTruthy();
    expect(api.listLater).toHaveBeenLastCalledWith("in_progress", cursor("b"), 50);
  });

  it("clears the title and preview when all access ends without an RPC error", async () => {
    const api = client();
    api.listLater.mockResolvedValue(page([]));
    const { onCounts } = show(api);
    await screen.findByText(old.firstLine);
    click("Show more");
    await screen.findByText("Messages you save for later appear here.");
    expect(screen.queryByText(/Meeting a|Old preview/)).toBeNull();
    expect(onCounts).toHaveBeenLastCalledWith(page([]).counts);
  });

  it.each(["offline", "refused", "changed"])("handles an interrupted replay: %s", async reason => {
    const api = client();
    api.listLater.mockResolvedValueOnce(page([fresh], cursor("b"), 2));
    if (reason === "changed") api.listLater.mockResolvedValueOnce(page([]));
    else api.listLater.mockRejectedValueOnce(reason === "offline" ? new Error("Offline") : denied("42501"));
    api.listLater.mockResolvedValue(page([last]));
    show(api);
    await screen.findByText(old.firstLine);
    click("Show more");
    await screen.findByRole("button", { name: /Try again/ });
    expect(screen.queryByText(old.firstLine)).toBeNull();
    if (reason === "offline") expect(screen.getByText(fresh.firstLine)).toBeTruthy();
    else expect(screen.queryByText(fresh.firstLine)).toBeNull();
    click(/Try again/);
    await screen.findByText(last.firstLine);
  });

  it.each([true, false])("reads only current siblings after removal (%s)", async removed => {
    const api = client();
    const replacement = { ...old, id: "new", firstLine: "Saved again" };
    api.removeLaterItem.mockResolvedValue({ removed });
    api.listLater.mockResolvedValue(page(removed ? [] : [replacement]));
    const { onNotice } = show(api);
    await screen.findByText(old.firstLine);
    click(/Remove from Later:/);
    await screen.findByText(removed ? /Messages you save/ : replacement.firstLine);
    expect(api.removeLaterItem).toHaveBeenCalledExactlyOnceWith(old.id);
    expect(screen.queryByText(old.firstLine)).toBeNull();
    expect(onNotice).not.toHaveBeenCalledWith("That message could not be removed from Later. It is still there.");
  });

  it("clears a refused move, but keeps the authorized row on a transport failure", async () => {
    const api = client();
    api.setLaterStatus.mockRejectedValueOnce(new Error("network")).mockRejectedValueOnce(denied("22023"));
    const { onNotice } = show(api);
    await screen.findByText(old.firstLine);
    click(/Archive:/);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("That message could not be moved. It is still where it was."));
    click(/Archive:/);
    await screen.findByRole("alert");
    expect(screen.queryByText(old.firstLine)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("reports an accepted removal even when the new read is interrupted", async () => {
    const api = client();
    api.removeLaterItem.mockResolvedValue({ removed: true });
    api.listLater.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(page([fresh]));
    const { onNotice } = show(api);
    await screen.findByText(old.firstLine);
    click(/Remove from Later:/);
    await screen.findByRole("alert");
    expect(onNotice).toHaveBeenCalledWith("Removed from Later.");
    expect(screen.queryByText(old.firstLine)).toBeNull();
    click("Try again");
    await screen.findByText(fresh.firstLine);
    expect(api.removeLaterItem).toHaveBeenCalledTimes(1);
  });

  it.each(["read", "move"])("ignores a late %s after the session API is replaced", async kind => {
    const api = client();
    const delayed = Promise.withResolvers();
    api.listLater.mockReturnValueOnce(delayed.promise);
    api.setLaterStatus.mockReturnValueOnce(delayed.promise);
    const { replace, onNotice, onCounts } = show(api);
    await screen.findByText(old.firstLine);
    click(kind === "read" ? "Show more" : /Archive:/);
    replace({ ...client(), listLater: vi.fn().mockResolvedValue(page([fresh])) });
    await screen.findByText(fresh.firstLine);
    await act(async () => { delayed.resolve(kind === "read" ? page([last]) : { id: old.id, status: "archived" }); });
    expect(screen.getByText(fresh.firstLine)).toBeTruthy();
    expect(screen.queryByText(last.firstLine)).toBeNull();
    expect(onNotice).not.toHaveBeenCalled();
    expect(onCounts).toHaveBeenLastCalledWith(page([fresh]).counts);
  });
});
