// Tooling ledger 1641, three follow-ups of #13987 (record #13582, the website's Later):
// (c) the shared demo persona's Later moves and removals stay on the page and call no server function;
// (a) a part shows only its own rows and cursor, never the previous part's while loading or after a failed read;
// (b) opening a saved message lands on that message, hydrating a conversation the inbox has not loaded.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LaterList } from "../src/features/messaging/LaterList.jsx";
import { PRACTICE_LATER_WRITES } from "../src/features/messaging/laterList.js";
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

function mount(api, lang = "en") {
  const onNotice = vi.fn();
  render(<LaterList api={api} t={tr(lang)} lang={lang} formatTime={() => "5h"} onOpen={vi.fn()} onNotice={onNotice} onCounts={vi.fn()} />);
  return { onNotice };
}

describe("(c) the shared demo persona practises Later on the page", () => {
  const app = readFileSync(resolve(process.cwd(), "src/App.jsx"), "utf8");

  it("gives practice writes that call nothing and say they are practice", async () => {
    await expect(PRACTICE_LATER_WRITES.setLaterStatus("1", "archived")).resolves.toEqual({ id: "1", status: "archived", practice: true });
    await expect(PRACTICE_LATER_WRITES.removeLaterItem("1")).resolves.toEqual({ removed: true, practice: true });
  });

  it("uses them in place of the real Later writes for a shared persona", () => {
    expect(app).toMatch(/\.\.\.\(sharedPersonaSession \? PRACTICE_LATER_WRITES : \{\s+\/\/ Later's moves and removals/);
  });

  it("moves the row on the page and says it was practice, without reaching the server", async () => {
    const api = { ...fakeApi({ "in_progress:": { items: [row(1), row(2)], next: null, counts: counts(2) } }), ...PRACTICE_LATER_WRITES };
    const real = fakeApi({});
    const { onNotice } = mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Archive: Swap list 1" }));
    await waitFor(() => expect(screen.queryByText("Swap list 1")).toBeNull());
    expect(onNotice).toHaveBeenLastCalledWith("Practice only. Your saved messages have not changed.");
    fireEvent.click(screen.getByRole("button", { name: "Remove from Later: Swap list 2" }));
    await waitFor(() => expect(screen.queryByText("Swap list 2")).toBeNull());
    expect(onNotice).toHaveBeenLastCalledWith("Practice only. Your saved messages have not changed.");
    expect(real.setLaterStatus).not.toHaveBeenCalled();
    expect(translate("es", "inbox.later.practice")).toBe("Solo para practicar. Tus mensajes guardados no han cambiado.");
  });
});

describe("(a) a part shows only its own rows", () => {
  it("clears the previous part's rows and Show more while the next part loads and after it fails", async () => {
    let failArchived;
    const archived = new Promise((_, reject) => { failArchived = reject; });
    const api = fakeApi({});
    api.listLater.mockImplementation(async (part) => (part === "archived" ? archived
      : { items: [row(1)], next: { id: "1", savedAt: "2026-12-10T11:00:00Z" }, counts: counts(2) }));
    mount(api);
    await screen.findByText("Swap list 1");
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archived" }));
    expect(screen.queryByText("Swap list 1")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    failArchived(new Error("offline"));
    await screen.findByRole("alert");
    expect(screen.queryByText("Swap list 1")).toBeNull();
    expect(screen.queryByRole("button", { name: "Move back to In progress: Swap list 1" })).toBeNull();
  });

  it("keeps a part's own rows when only its next page fails", async () => {
    const api = fakeApi({ "archived:": { items: [row(1, { status: "archived" })], next: { id: "1", savedAt: "2026-12-10T11:00:00Z" }, counts: counts(0, 2) } });
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Archived" }));
    await screen.findByText("Swap list 1");
    api.listLater.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("button", { name: "More could not be loaded. Try again" })).toBeTruthy();
    expect(screen.getByText("Swap list 1")).toBeTruthy();
  });

  it("moves a row's count from the part it was shown in", async () => {
    const api = fakeApi({ "archived:": { items: [row(1, { status: "archived" })], next: null, counts: counts(3, 1) } });
    const onCounts = vi.fn();
    render(<LaterList api={api} t={tr("en")} lang="en" formatTime={() => "5h"} onOpen={vi.fn()} onNotice={vi.fn()} onCounts={onCounts} />);
    fireEvent.click(await screen.findByRole("button", { name: "Archived" }));
    fireEvent.click(await screen.findByRole("button", { name: "Move back to In progress: Swap list 1" }));
    await waitFor(() => expect(onCounts).toHaveBeenLastCalledWith(counts(4, 0)));
  });
});

describe("(b) opening a saved message lands on it", () => {
  it("hydrates a saved conversation the inbox has not loaded and asks for the exact message", async () => {
    const { MessagesView } = await import("../src/views/MessagesView.jsx");
    const { LanguageProvider } = await import("../src/lib/LanguageContext.jsx");
    const item = row(1, { targetId: "older-conversation", messageId: "older-message" });
    const api = fakeApi({ "in_progress:": { items: [item], next: null, counts: counts(1) } });
    api.loadSourceLanding = vi.fn(async () => ({ conversation: null, message: { id: "older-message", body: "Saved source text" } }));
    render(<LanguageProvider lang="en"><MessagesView desktop data={{ member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] } }}
      messagingApi={api} onNotice={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    fireEvent.click(await screen.findByText("Dana R. in night-shift"));
    await waitFor(() => expect(api.loadSourceLanding).toHaveBeenCalledWith({ conversationId: "older-conversation", messageId: "older-message" }));
  });

  it("opens a loaded conversation with the saved message as its landing", () => {
    const view = readFileSync(resolve(process.cwd(), "src/views/MessagesView.jsx"), "utf8");
    expect(view).toContain("onOpen={openSavedMessage}");
    // #15273: the private landing is one object, passed to setLanding and to
    // its held read receipt.
    expect(view).toMatch(/function openSavedMessage\(item, laterPart = null\) \{[\s\S]*?const opening = \{ savedId: item\.id, laterRow, savedScope, conversationId: item\.targetId, messageId: item\.messageId \?\? null \};\s*setLanding\(opening\)/);
    expect(view).toMatch(/function openSavedMessage\(item, laterPart = null\) \{[\s\S]*?setLanding\(\{ savedId: item\.id, laterRow, savedScope, taskId: item\.targetId, messageId: item\.messageId \?\? null \}\)/);
  });
});
