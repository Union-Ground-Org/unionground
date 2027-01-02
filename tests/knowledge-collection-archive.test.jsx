// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): the
// Archived collections view in the Knowledge workspace. Staff see archived
// collections and removed links, restore one in place, and a refusal or a
// failed read is said beside the list (never an empty list).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  listArchivedKnowledgeCollections,
  restoreKnowledgeCollection,
  restoreKnowledgeCollectionItem,
} from "../src/features/knowledge/knowledgeApi.js";
import { KnowledgeCollectionArchive, archiveRefusalKey } from "../src/features/knowledge/KnowledgeCollectionArchive.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

function rpcClient(answers) {
  return {
    rpc: vi.fn(async (name, params) => {
      const answer = typeof answers[name] === "function" ? answers[name](params) : answers[name];
      return answer instanceof Error ? { data: null, error: answer } : { data: answer ?? null, error: null };
    }),
  };
}

function refusal(code, message) {
  return Object.assign(new Error(message), { code });
}

const archiveRead = {
  collections: [{ id: "c-old", title: "Contract basics", linkCount: 2 }, { id: "c-one", title: "Holidays", linkCount: 1 }],
  links: [{ id: "p-1", collectionId: "c-live", collectionTitle: "Start here", kind: "kb_article", itemId: "a-1", title: "Overtime" }],
  collectionsMore: false,
  linksMore: false,
};

describe("Knowledge collection archive API", () => {
  it("reads the archive list and both restores with the selected campaign", async () => {
    const client = rpcClient({
      list_archived_knowledge_collections: { ...archiveRead, linksMore: true },
      restore_knowledge_collection: [{ id: "c-old" }],
      restore_knowledge_collection_item: [{ id: "c-live" }],
    });
    expect(await listArchivedKnowledgeCollections(client, "chapter-b")).toEqual({ ...archiveRead, linksMore: true });
    expect(await restoreKnowledgeCollection(client, "c-old", "chapter-b")).toEqual([{ id: "c-old" }]);
    expect(await restoreKnowledgeCollectionItem(client, "p-1")).toEqual([{ id: "c-live" }]);
    expect(client.rpc.mock.calls).toEqual([
      ["list_archived_knowledge_collections", { p_chapter_id: "chapter-b" }],
      ["restore_knowledge_collection", { p_collection_id: "c-old", p_chapter_id: "chapter-b" }],
      ["restore_knowledge_collection_item", { p_placement_id: "p-1", p_chapter_id: null }],
    ]);
  });

  it("refuses an unreadable archive answer instead of treating it as empty", async () => {
    await expect(listArchivedKnowledgeCollections(rpcClient({ list_archived_knowledge_collections: null })))
      .rejects.toThrow("unreadable archive list");
    await expect(listArchivedKnowledgeCollections(rpcClient({ list_archived_knowledge_collections: { collections: [] } })))
      .rejects.toThrow("unreadable archive list");
    await expect(listArchivedKnowledgeCollections(rpcClient({ list_archived_knowledge_collections: refusal("42501", "not authorized") })))
      .rejects.toMatchObject({ code: "42501" });
  });

  it("names a refusal by its code", () => {
    expect(archiveRefusalKey({ code: "P0002" })).toBe("knowledge.archive.gone");
    expect(archiveRefusalKey({ code: "42501" })).toBe("knowledge.archive.notAllowed");
    expect(archiveRefusalKey(new Error("offline"))).toBe("");
    expect(archiveRefusalKey(null)).toBe("");
  });
});

describe("Archived collections view", () => {
  let run;
  beforeEach(() => {
    run = vi.fn(async (action, { onFailure } = {}) => {
      try { return await action(); } catch (cause) { onFailure?.(cause); return null; }
    });
  });

  function show(client, props = {}, lang = "en") {
    return render(<LanguageProvider lang={lang}><KnowledgeCollectionArchive client={client} chapterId="chapter-b" run={run} {...props} /></LanguageProvider>);
  }

  it("lists archived collections and removed links and restores a collection", async () => {
    let restored = false;
    const client = rpcClient({
      list_archived_knowledge_collections: () => restored ? { ...archiveRead, collections: archiveRead.collections.slice(1) } : archiveRead,
      restore_knowledge_collection: () => { restored = true; return [{ id: "c-old", items: [] }]; },
    });
    show(client);
    expect(screen.getByRole("status")).toHaveTextContent("Loading archived collections…");
    expect(await screen.findByText("Contract basics")).toBeInTheDocument();
    expect(screen.getByText("2 links")).toBeInTheDocument();
    expect(screen.getByText("1 link")).toBeInTheDocument();
    expect(screen.getByText("Overtime")).toBeInTheDocument();
    expect(screen.getByText("In Start here")).toBeInTheDocument();
    expect(screen.getByText(/does not change, publish or announce/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Restore collection Contract basics" }));
    await waitFor(() => expect(screen.queryByText("Contract basics")).not.toBeInTheDocument());
    expect(client.rpc).toHaveBeenCalledWith("restore_knowledge_collection", { p_collection_id: "c-old", p_chapter_id: "chapter-b" });
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("restores a removed link and confirms it is back in its collection", async () => {
    const client = rpcClient({
      list_archived_knowledge_collections: archiveRead,
      restore_knowledge_collection_item: [{ id: "c-live", items: [{ id: "p-1" }] }],
    });
    show(client);
    fireEvent.click(await screen.findByRole("button", { name: "Restore Overtime to Start here" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("restore_knowledge_collection_item", { p_placement_id: "p-1", p_chapter_id: "chapter-b" }));
    await waitFor(() => expect(client.rpc.mock.calls.filter(([name]) => name === "list_archived_knowledge_collections")).toHaveLength(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says when a restore landed somewhere it cannot confirm", async () => {
    const client = rpcClient({
      list_archived_knowledge_collections: archiveRead,
      restore_knowledge_collection_item: [{ id: "c-live", items: [] }],
      restore_knowledge_collection: { unexpected: true },
    });
    show(client);
    fireEvent.click(await screen.findByRole("button", { name: "Restore Overtime to Start here" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The restore could not be confirmed.");
    fireEvent.click(screen.getByRole("button", { name: "Restore collection Holidays" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("restore_knowledge_collection", expect.anything()));
    expect(await screen.findByRole("alert")).toHaveTextContent("The restore could not be confirmed.");
  });

  it("names each refusal beside the list and reloads it", async () => {
    const answers = [refusal("P0002", "not found"), refusal("42501", "not authorized"), new Error("network down")];
    const client = rpcClient({
      list_archived_knowledge_collections: archiveRead,
      restore_knowledge_collection: () => answers.shift(),
    });
    show(client);
    const button = await screen.findByRole("button", { name: "Restore collection Contract basics" });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer archived here");
    fireEvent.click(screen.getByRole("button", { name: "Restore collection Contract basics" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("no longer allows this restore"));
    fireEvent.click(screen.getByRole("button", { name: "Restore collection Contract basics" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The restore could not be completed. Nothing has been changed."));
    expect(client.rpc.mock.calls.filter(([name]) => name === "list_archived_knowledge_collections")).toHaveLength(4);
  });

  it("says a failed read and retries it, never showing an empty archive", async () => {
    let calls = 0;
    const client = rpcClient({
      list_archived_knowledge_collections: () => (++calls === 1 ? refusal("42501", "not authorized") : calls === 2 ? new Error("offline") : { ...archiveRead, collections: [], links: [] }),
    });
    show(client);
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer allows this restore");
    expect(screen.queryByText("No archived collections here.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Archived collections could not be loaded."));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No archived collections here.")).toBeInTheDocument();
    expect(screen.getByText("No removed links here.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says when older entries are not shown, in Spanish too", async () => {
    const client = rpcClient({ list_archived_knowledge_collections: { ...archiveRead, collectionsMore: true, linksMore: true } });
    show(client, {}, "es");
    const region = await screen.findByRole("region", { name: "Colecciones archivadas" });
    await within(region).findByText("Contract basics");
    expect(within(region).getAllByText("Se muestran los 100 más recientes. Restaura algunos para ver los anteriores.")).toHaveLength(2);
    expect(within(region).getByRole("button", { name: "Restaurar la colección Contract basics" })).toBeInTheDocument();
    expect(within(region).getByText("En Start here")).toBeInTheDocument();
    expect(within(region).getByText("2 enlaces")).toBeInTheDocument();
  });

  it("reads again for another chapter or a new archive, and keeps a stale read off screen", async () => {
    const pending = [];
    const client = { rpc: vi.fn((name, params) => new Promise((resolve) => pending.push({ params, resolve }))) };
    const view = show(client);
    view.rerender(<LanguageProvider lang="en"><KnowledgeCollectionArchive client={client} chapterId="chapter-c" run={run} /></LanguageProvider>);
    await waitFor(() => expect(pending).toHaveLength(2));
    pending[1].resolve({ data: { ...archiveRead, collections: [{ id: "c-new", title: "West", linkCount: 0 }] }, error: null });
    expect(await screen.findByText("West")).toBeInTheDocument();
    pending[0].resolve({ data: archiveRead, error: null });
    await waitFor(() => expect(screen.queryByText("Contract basics")).not.toBeInTheDocument());
    expect(pending.map(({ params }) => params.p_chapter_id)).toEqual(["chapter-b", "chapter-c"]);
    view.rerender(<LanguageProvider lang="en"><KnowledgeCollectionArchive client={client} chapterId="chapter-c" revision={1} run={run} /></LanguageProvider>);
    await waitFor(() => expect(pending).toHaveLength(3));
    pending[2].resolve({ data: new Error("x"), error: Object.assign(new Error("offline"), {}) });
    expect(await screen.findByRole("alert")).toHaveTextContent("Archived collections could not be loaded.");
  });
});
