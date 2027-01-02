import { StrictMode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { applyDeviceParityState, clearDeviceParityState, deviceParityValue } from "../src/lib/deviceParity.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

const thread = {
  id: "thread-1", title: "Overtime scheduling", kind: "issue", status: "open",
  posts: [{ id: "post-1", body: "Initial report", created_at: "2026-07-27T12:00:00Z" }],
};
const data = {
  member: { id: "user-1", initials: "MV", fullName: "Member Voice" },
  roles: ["steward"], conversations: [], broadcasts: [],
  product: {
    spaces: [{ id: "space-1", name: "Workplace issues", description: "Ongoing issues", visibility: "chapter", threads: [thread] }],
    documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [],
  },
};

function hub(onUpdateSpace = vi.fn()) {
  return <StrictMode><LanguageProvider lang="en"><ProductHubView data={data} onUpdateSpace={onUpdateSpace} onSendPost={vi.fn()} /></LanguageProvider></StrictMode>;
}

function deferredSave() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve, onUpdateSpace: vi.fn(() => promise) };
}

describe("hub space save lifecycle", () => {
  it("keeps a remounted hub's topic open when the old space save finishes", async () => {
    const save = deferredSave();
    const first = render(hub(save.onUpdateSpace));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save.onUpdateSpace).toHaveBeenCalledOnce();
    first.unmount();

    render(hub());
    fireEvent.click(screen.getByRole("button", { name: /Overtime scheduling/ }));
    const currentDialog = deviceParityValue("hub.dialog");
    expect(screen.getByText("Initial report")).toBeInTheDocument();

    await act(async () => { save.resolve({}); await save.promise; });
    expect(screen.getByText("Initial report")).toBeInTheDocument();
    expect(deviceParityValue("hub.dialog")).toEqual(currentDialog);
  });

  it("still closes a mounted editor and its paired view after a successful save", async () => {
    const save = deferredSave();
    const first = render(hub(save.onUpdateSpace));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const paired = render(hub());
    // Modal isolation hides the peer tree in this shared test document.
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);
    fireEvent.click(within(first.container).getByRole("button", { name: "Save", hidden: true }));
    expect(save.onUpdateSpace).toHaveBeenCalledWith("space-1", expect.objectContaining({ name: "Workplace issues" }), false);
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);

    await act(async () => { save.resolve({}); await save.promise; });
    expect(within(first.container).queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();
    expect(within(paired.container).queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();
    expect(deviceParityValue("hub.dialog")).toBeNull();
  });
});

// Tooling ledger 430: a dialog's save, archive or convert that answers after
// the paired screen replaced the dialog closed the newer one and dropped what
// was typed in it. A late answer now closes only the dialog it was made in.
describe("hub dialogs answered late", () => {
  const source = (id, title) => ({
    id, chapterId: "chapter-1", kind: "contract", title, ref: "CBA · Article 9", body: `${title} body`,
    keywords: [], status: "draft", isSample: false, version: 1,
  });
  const sourceA = source("kb-a", "Source A");
  const sourceB = source("kb-b", "Source B");
  const doc = (id, title) => ({ id, title, body: `${title} body`, status: "draft", visibility: "chapter", updated_at: "2026-07-27T12:00:00Z" });
  const library = {
    ...data,
    member: { ...data.member, chapterId: "chapter-1" },
    product: { ...data.product, compassKnowledge: [sourceA, sourceB], documents: [doc("doc-a", "Handbook A"), doc("doc-b", "Handbook B")] },
  };
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject, call: vi.fn(() => promise) };
  };
  const view = (props) => render(<LanguageProvider lang="en"><ProductHubView data={library} {...props} /></LanguageProvider>);

  it("keeps source B open with its typing when source A's save answers after the paired screen opened B", async () => {
    clearDeviceParityState();
    const save = deferred();
    view({ onSaveKnowledge: save.call });
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    fireEvent.click(screen.getByRole("button", { name: /Source A/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save.call).toHaveBeenCalledWith(expect.objectContaining({ articleId: "kb-a" }));

    act(() => { applyDeviceParityState("hub.dialog", { type: "knowledge", article: sourceB }); });
    const title = screen.getByRole("textbox", { name: "Title" });
    expect(title).toHaveValue("Source B");
    fireEvent.change(title, { target: { value: "Source B, revised" } });

    await act(async () => { save.resolve({}); await save.promise; });
    expect(deviceParityValue("hub.dialog")).toEqual({ type: "knowledge", article: sourceB });
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Source B, revised");
  });

  it("still closes source A's editor when its own save answers", async () => {
    clearDeviceParityState();
    const save = deferred();
    view({ onSaveKnowledge: save.call });
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    fireEvent.click(screen.getByRole("button", { name: /Source A/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await act(async () => { save.resolve({}); await save.promise; });
    expect(deviceParityValue("hub.dialog")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument();
  });

  it("keeps the newer dialog open when a document's archive answers after the paired screen moved on", async () => {
    clearDeviceParityState();
    const archive = deferred();
    view({ onUpdateDocument: archive.call });
    act(() => { applyDeviceParityState("hub.dialog", { type: "documentEdit", item: library.product.documents[0] }); });
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm archive" }));
    expect(archive.call).toHaveBeenCalledWith("doc-a", expect.any(Object), "archive");

    const next = { type: "documentEdit", item: library.product.documents[1] };
    act(() => { applyDeviceParityState("hub.dialog", next); });
    await act(async () => { archive.resolve({}); await archive.promise; });
    expect(deviceParityValue("hub.dialog")).toEqual(next);
  });

  // #14493: a late 22023/42501 refusal from a departed Hub mount
  // or an earlier dialog visit must never close or clear an unrelated draft
  // opened after navigation (or after reopening the same document ID).
  it.each(["22023", "42501"])("keeps document B and its unsaved text when document A's deferred save fails with %s after navigating away and back", async (code) => {
    clearDeviceParityState();
    const saveA = deferred();
    const oldNotice = vi.fn();
    const first = view({ onUpdateDocument: saveA.call, onNotice: oldNotice });
    act(() => { applyDeviceParityState("hub.dialog", { type: "documentEdit", item: library.product.documents[0] }); });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(saveA.call).toHaveBeenCalledWith("doc-a", expect.any(Object), "save");

    // Dismiss A, navigate away (unmount old Hub), navigate back (mount new Hub), open B and type.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    first.unmount();

    const newNotice = vi.fn();
    view({ onUpdateDocument: vi.fn(), onNotice: newNotice });
    const docB = { type: "documentEdit", item: library.product.documents[1] };
    act(() => { applyDeviceParityState("hub.dialog", docB); });
    const title = screen.getByRole("textbox", { name: "Title" });
    expect(title).toHaveValue("Handbook B");
    fireEvent.change(title, { target: { value: "Handbook B, unsaved edits" } });

    await act(async () => {
      saveA.reject(Object.assign(new Error("refused"), { code }));
      await saveA.promise.catch(() => {});
    });

    expect(deviceParityValue("hub.dialog")).toEqual(docB);
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Handbook B, unsaved edits");
    expect(oldNotice).not.toHaveBeenCalled();
    expect(newNotice).not.toHaveBeenCalled();
  });

  it("keeps a reopened editor for the same document ID and its unsaved text when an earlier save rejects with 22023", async () => {
    clearDeviceParityState();
    const saveA = deferred();
    const onNotice = vi.fn();
    view({ onUpdateDocument: saveA.call, onNotice });
    const docA = { type: "documentEdit", item: library.product.documents[0] };
    act(() => { applyDeviceParityState("hub.dialog", docA); });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(saveA.call).toHaveBeenCalledWith("doc-a", expect.any(Object), "save");

    // Close and reopen the same document ID, then type fresh text.
    act(() => { applyDeviceParityState("hub.dialog", null); });
    act(() => { applyDeviceParityState("hub.dialog", { type: "documentEdit", item: library.product.documents[0] }); });
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Handbook A, reopened draft" } });

    await act(async () => {
      saveA.reject(Object.assign(new Error("refused"), { code: "22023" }));
      await saveA.promise.catch(() => {});
    });

    expect(deviceParityValue("hub.dialog")).toMatchObject({ type: "documentEdit", item: { id: "doc-a" } });
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Handbook A, reopened draft");
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("keeps document B and its unsaved text when an old thread reply fails with 42501 after Hub remount", async () => {
    clearDeviceParityState();
    const sendReply = deferred();
    const oldNotice = vi.fn();
    const first = view({ onSendPost: sendReply.call, onNotice: oldNotice });
    fireEvent.click(screen.getByRole("button", { name: /Overtime scheduling/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), { target: { value: "Old reply" } });
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(sendReply.call).toHaveBeenCalledTimes(1);

    first.unmount();

    const newNotice = vi.fn();
    view({ onSendPost: vi.fn(), onNotice: newNotice });
    const docB = { type: "documentEdit", item: library.product.documents[1] };
    act(() => { applyDeviceParityState("hub.dialog", docB); });
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Handbook B, safe from old reply" } });

    await act(async () => {
      sendReply.reject(Object.assign(new Error("refused"), { code: "42501" }));
      await sendReply.promise.catch(() => {});
    });

    expect(deviceParityValue("hub.dialog")).toEqual(docB);
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Handbook B, safe from old reply");
    expect(oldNotice).not.toHaveBeenCalled();
    expect(newNotice).not.toHaveBeenCalled();
  });

  it("keeps document B in a new chapter when an earlier chapter's deferred save rejects with 22023", async () => {
    clearDeviceParityState();
    const saveA = deferred();
    const onNotice = vi.fn();
    const chapter1Data = { ...library, member: { ...library.member, chapterId: "chapter-1" } };
    const chapter2Data = { ...library, member: { ...library.member, chapterId: "chapter-2" } };
    const rendered = render(
      <LanguageProvider lang="en">
        <ProductHubView data={chapter1Data} scope="user-1::chapter-1" onUpdateDocument={saveA.call} onNotice={onNotice} />
      </LanguageProvider>,
    );
    act(() => { applyDeviceParityState("hub.dialog", { type: "documentEdit", item: library.product.documents[0] }); });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(saveA.call).toHaveBeenCalledWith("doc-a", expect.any(Object), "save");

    rendered.rerender(
      <LanguageProvider lang="en">
        <ProductHubView data={chapter2Data} scope="user-1::chapter-2" onUpdateDocument={vi.fn()} onNotice={onNotice} />
      </LanguageProvider>,
    );
    onNotice.mockClear();

    const docB = { type: "documentEdit", item: library.product.documents[1] };
    act(() => { applyDeviceParityState("hub.dialog", docB); });
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Chapter 2 draft" } });

    await act(async () => {
      saveA.reject(Object.assign(new Error("refused"), { code: "22023" }));
      await saveA.promise.catch(() => {});
    });

    expect(deviceParityValue("hub.dialog")).toEqual(docB);
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Chapter 2 draft");
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("keeps document B open when an old mounted Archive resolves late after navigating away and back", async () => {
    clearDeviceParityState();
    const archiveA = deferred();
    const first = view({ onUpdateDocument: archiveA.call });
    act(() => { applyDeviceParityState("hub.dialog", { type: "documentEdit", item: library.product.documents[0] }); });
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm archive" }));
    first.unmount();

    view({ onUpdateDocument: vi.fn() });
    const docB = { type: "documentEdit", item: library.product.documents[1] };
    act(() => { applyDeviceParityState("hub.dialog", docB); });
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Handbook B, safe from old archive" } });

    await act(async () => {
      archiveA.resolve({});
      await archiveA.promise;
    });

    expect(deviceParityValue("hub.dialog")).toEqual(docB);
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Handbook B, safe from old archive");
  });
});
