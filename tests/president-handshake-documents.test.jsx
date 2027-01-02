// The President's handshake document page (/m/vp/handshake-documents) reuses
// the Admin card: it reads the selected chapter's handshakes and shares a
// published document through share_chapter_handshake_document, which the
// database admits for every chapter staff grant. It offers no binding or
// connection setup, which stay Admin-only. A chapter switch fences it, and a
// share whose follow-up read fails keeps its receipt (#14532 review).
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue, t as translate } from "../src/lib/i18n.js";
import { fencedChapterWrite } from "../src/lib/chapterWriteFence.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const lifecycleApi = vi.hoisted(() => ({ loadChapterLifecycleAdmin: vi.fn() }));
vi.mock("../src/lib/chapterLifecycleApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  loadChapterLifecycleAdmin: lifecycleApi.loadChapterLifecycleAdmin,
}));

const { PresidentHandshakeDocuments } = await import("../src/components/PresidentHandshakeDocuments.jsx");

const en = (key, vars) => translate("en", key, vars);
const client = { rpc: vi.fn(), from: vi.fn() };
const lifecycle = {
  chapterId: "chapter-1",
  chapterName: "Tamarack",
  memberships: [{ chapterId: "chapter-1", name: "Tamarack", selected: true }],
  binding: null,
  connections: [],
  handshakes: [
    { id: "hs-1", title: "Shared contract library", status: "active", data_scope: "docs_only" },
    { id: "hs-2", title: "Pending partnership", status: "requested", data_scope: "docs_only" },
  ],
  documents: [{ id: "doc-1", title: "Bargaining update", status: "published" }],
  events: [],
  sharedDocuments: [],
  latestHealth: null,
};

function page(props = {}) {
  const all = { client, share: vi.fn().mockResolvedValue({ ok: true }), ...props };
  const view = render(<LanguageProvider lang="en"><PresidentHandshakeDocuments {...all} /></LanguageProvider>);
  return { ...view, props: all, rerenderWith: (next) => view.rerender(<LanguageProvider lang="en"><PresidentHandshakeDocuments {...all} {...next} /></LanguageProvider>) };
}

async function chooseAndShare() {
  fireEvent.change(await screen.findByLabelText(en("admin.chapterLifecycle.activeHandshake")), { target: { value: "hs-1" } });
  fireEvent.change(screen.getByLabelText(en("admin.chapterLifecycle.publishedDocument")), { target: { value: "doc-1" } });
  fireEvent.click(screen.getByRole("button", { name: en("admin.chapterLifecycle.shareDocument") }));
}

beforeEach(() => {
  lifecycleApi.loadChapterLifecycleAdmin.mockReset();
});

describe("President handshake documents", () => {
  it("shares a published document into an active handshake and reads the chapter again", async () => {
    lifecycleApi.loadChapterLifecycleAdmin.mockResolvedValue(lifecycle);
    const { container, props } = page();
    const handshake = await screen.findByLabelText(en("admin.chapterLifecycle.activeHandshake"));
    expect(container.querySelector("#vp-handshake-documents")).not.toBeNull();
    expect(container.querySelector("#admin-handshake-documents")).toBeNull();
    // Only the active, document-sharing handshake is offered.
    expect([...handshake.querySelectorAll("option")].map((option) => option.textContent))
      .toEqual([en("admin.chapterLifecycle.chooseHandshake"), "Shared contract library"]);
    await chooseAndShare();
    await waitFor(() => expect(props.share).toHaveBeenCalledWith("hs-1", "doc-1", expect.any(String)));
    expect(await screen.findByText(en("admin.chapterLifecycle.documentShared"))).toBeInTheDocument();
    await waitFor(() => expect(lifecycleApi.loadChapterLifecycleAdmin).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).toBeNull();
    // No Admin-only binding or connection controls on the President's page.
    expect(screen.queryByText(en("admin.chapterLifecycle.title"))).toBeNull();
  });

  it("keeps the share receipt when the read after it fails, and says only the list is out of date", async () => {
    lifecycleApi.loadChapterLifecycleAdmin.mockResolvedValueOnce(lifecycle).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(lifecycle);
    const { props } = page();
    await chooseAndShare();
    await waitFor(() => expect(props.share).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(en("admin.chapterLifecycle.documentShared"))).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent(en("vp.handshakeDocumentsRefreshFailed"));
    expect(screen.queryByText(en("vp.handshakeDocumentsLoadFailed"))).toBeNull();
    expect(screen.queryByText(en("admin.chapterLifecycle.documentError"))).toBeNull();
    // The form stays, and Try again reads the list once more.
    expect(screen.getByLabelText(en("admin.chapterLifecycle.activeHandshake"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: en("app.tryAgain") }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText(en("admin.chapterLifecycle.documentShared"))).toBeInTheDocument();
  });

  it("hides the form while a chapter switch is pending and reads again only after the switch is confirmed", async () => {
    lifecycleApi.loadChapterLifecycleAdmin.mockResolvedValue(lifecycle);
    const { rerenderWith } = page();
    await screen.findByLabelText(en("admin.chapterLifecycle.activeHandshake"));
    expect(lifecycleApi.loadChapterLifecycleAdmin).toHaveBeenCalledTimes(1);

    rerenderWith({ chapterTransition: "loading" });
    expect(screen.getByRole("status")).toHaveTextContent(en("vp.handshakeDocumentsSwitching"));
    expect(screen.queryByRole("button", { name: en("admin.chapterLifecycle.shareDocument") })).toBeNull();
    expect(lifecycleApi.loadChapterLifecycleAdmin).toHaveBeenCalledTimes(1);

    const onRetryChapter = vi.fn();
    rerenderWith({ chapterTransition: "error", onRetryChapter });
    expect(screen.getByRole("alert")).toHaveTextContent(en("vp.handshakeDocumentsChapterUnconfirmed"));
    fireEvent.click(screen.getByRole("button", { name: en("app.tryAgain") }));
    expect(onRetryChapter).toHaveBeenCalledTimes(1);
    expect(lifecycleApi.loadChapterLifecycleAdmin).toHaveBeenCalledTimes(1);

    const second = { ...lifecycle, chapterId: "chapter-2", chapterName: "Cedar", handshakes: [{ id: "hs-9", title: "Cedar library", status: "active", data_scope: "docs_only" }] };
    lifecycleApi.loadChapterLifecycleAdmin.mockResolvedValue(second);
    rerenderWith({ chapterTransition: null });
    const handshake = await screen.findByLabelText(en("admin.chapterLifecycle.activeHandshake"));
    expect(lifecycleApi.loadChapterLifecycleAdmin).toHaveBeenCalledTimes(2);
    expect([...handshake.querySelectorAll("option")].map((option) => option.textContent)).toContain("Cedar library");
  });

  it("drops a read that was in flight when the switch started", async () => {
    let resolveOld;
    lifecycleApi.loadChapterLifecycleAdmin.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }));
    const { rerenderWith } = page();
    rerenderWith({ chapterTransition: "loading" });
    await act(async () => { resolveOld(lifecycle); });
    expect(screen.queryByLabelText(en("admin.chapterLifecycle.activeHandshake"))).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(en("vp.handshakeDocumentsSwitching"));
  });

  it("refuses a share that starts after the switch began, through the chapter write fence", async () => {
    lifecycleApi.loadChapterLifecycleAdmin.mockResolvedValue(lifecycle);
    const transitionRef = { current: null };
    const pending = { current: new Set() };
    const send = vi.fn().mockResolvedValue({ ok: true });
    const share = (...args) => fencedChapterWrite(transitionRef, pending, () => send(...args));
    page({ share });
    fireEvent.change(await screen.findByLabelText(en("admin.chapterLifecycle.activeHandshake")), { target: { value: "hs-1" } });
    fireEvent.change(screen.getByLabelText(en("admin.chapterLifecycle.publishedDocument")), { target: { value: "doc-1" } });
    // The switch starts before React repaints the page.
    transitionRef.current = { operation: { isCurrent: () => true } };
    fireEvent.click(screen.getByRole("button", { name: en("admin.chapterLifecycle.shareDocument") }));
    expect(await screen.findByText(en("admin.chapterLifecycle.documentError"))).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("says plainly why the page cannot open in the in-memory demo, with the way back", () => {
    page({ client: null, share: null });
    expect(screen.getByText(SPOKEN)).toHaveTextContent(en("vp.handshakeDocumentsUnavailable"));
    expect(screen.getByRole("heading", { name: "Handshake documents can't open in this demo" })).toBeInTheDocument();
    expect(en("vp.handshakeDocumentsUnavailable")).toMatch(/no campaign handshakes, so there are no documents to share/);
    expect(document.querySelector("[data-state-block=unavailable]")).not.toBeNull();
    expect(screen.getByRole("link", { name: `Back to ${en("vp.title")}` })).toHaveAttribute("href", "/m/vp");
    expect(lifecycleApi.loadChapterLifecycleAdmin).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: en("admin.chapterLifecycle.shareDocument") })).toBeNull();
  });

  it("keeps the demo card for the in-memory demo only: a signed-in session without the share write says sharing is unavailable", () => {
    page({ share: null });
    expect(screen.getByRole("status")).toHaveTextContent(en("vp.handshakeDocumentsNoShare"));
    expect(screen.queryByText(en("vp.handshakeDocumentsUnavailableTitle"))).toBeNull();
    expect(screen.queryByText(/practice demo/)).toBeNull();
    expect(screen.queryByRole("button", { name: en("admin.chapterLifecycle.shareDocument") })).toBeNull();
  });

  it("names a failed first read and offers to try again", async () => {
    lifecycleApi.loadChapterLifecycleAdmin.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(lifecycle);
    page();
    expect(await screen.findByRole("alert")).toHaveTextContent(en("vp.handshakeDocumentsLoadFailed"));
    fireEvent.click(screen.getByRole("button", { name: en("app.tryAgain") }));
    expect(await screen.findByLabelText(en("admin.chapterLifecycle.activeHandshake"))).toBeInTheDocument();
  });

  it("says when no chapter is selected", async () => {
    lifecycleApi.loadChapterLifecycleAdmin.mockResolvedValue({ ...lifecycle, chapterId: null, chapterName: null, handshakes: [], documents: [] });
    page();
    expect(await screen.findByText(en("admin.chapterLifecycle.noChapter"))).toBeInTheDocument();
  });

  it("has every line in English and Spanish", () => {
    for (const key of [
      "vp.handshakeDocumentsLoading", "vp.handshakeDocumentsLoadFailed", "vp.handshakeDocumentsUnavailable",
      "vp.handshakeDocumentsUnavailableTitle", "vp.handshakeDocumentsBackToDesk", "vp.handshakeDocumentsNoShare",
      "vp.handshakeDocumentsRefreshFailed", "vp.handshakeDocumentsSwitching", "vp.handshakeDocumentsChapterUnconfirmed",
      "pageExplainer.vpHandshakeDocuments.purpose", "nav.hint.voting",
    ]) {
      expect(catalogue.en[key], key).toEqual(expect.any(String));
      expect(catalogue.es[key], key).toEqual(expect.any(String));
      expect(catalogue.es[key], key).not.toBe(catalogue.en[key]);
    }
  });
});
