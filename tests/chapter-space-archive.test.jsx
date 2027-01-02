import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { listArchivedChapterSpaces, moveDemoChapterSpace, restoreArchivedChapterSpace } from "../src/lib/chapterSpaceArchive.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

const archivedAt = "2026-12-03T14:00:00Z";
const archived = { id: "shift-space", chapter_id: "chapter-a", name: "Night shift", name_es: "Turno de noche",
  visibility: "private", archived_at: archivedAt, threads: [{ id: "thread-1", title: "Shift coverage", kind: "topic", status: "open", posts: [] }] };

function Hub({ lang, onRestore, staffAccess = true }) {
  const [product, setProduct] = useState(() => {
    const active = { ...archived, archived_at: null };
    return moveDemoChapterSpace({ spaces: [active] }, active, archivedAt);
  });
  const data = { member: { id: "staff-a", chapterId: "chapter-a", organizationId: "org-a" },
    roles: ["steward"], product };
  async function restore(row) {
    await onRestore(row);
    setProduct((current) => moveDemoChapterSpace(current, row, null));
  }
  return <LanguageProvider lang={lang}><ProductHubView preview data={data} staffAccess={staffAccess} onRestoreArchivedSpace={restore} /></LanguageProvider>;
}

it.each([
  ["en", "Archived spaces", "Back to spaces", "Night shift", "Restore Night shift", "Space restored."],
  ["es", "Espacios archivados", "Volver a los espacios", "Turno de noche", "Restaurar Turno de noche", "Espacio restaurado."],
])("restores a saved space through the scoped %s archive without listing its topics there", async (lang, open, back, name, restore, receipt) => {
  const onRestore = vi.fn().mockResolvedValue(undefined);
  render(<Hub lang={lang} onRestore={onRestore} />);
  expect(screen.queryByText(name)).not.toBeInTheDocument();
  expect(screen.queryByText("Shift coverage")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: open }));
  expect(screen.getByText(name)).toBeInTheDocument();
  expect(screen.queryByText("Shift coverage")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: restore }));
  expect(await screen.findByText(receipt)).toBeInTheDocument();
  expect(onRestore).toHaveBeenCalledExactlyOnceWith(archived);
  expect(screen.queryByRole("button", { name: restore })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: back }));
  await waitFor(() => expect(screen.getByText("Shift coverage")).toBeInTheDocument());
});

it("keeps demo archives out of the shared active source used by unread counts and links", () => {
  const active = { ...archived, archived_at: null };
  const snapshot = { spaces: [active] };
  const next = moveDemoChapterSpace(snapshot, active, archivedAt);
  expect(next).toEqual({ spaces: [], archivedSpaces: [archived] });
  expect(moveDemoChapterSpace(next, { ...archived, archived_at: "stale" }, null)).toBe(next);
  expect(moveDemoChapterSpace(next, archived, null)).toEqual({ spaces: [active], archivedSpaces: [] });
});

it("does not expose the archive in the worker role", () => {
  render(<Hub lang="en" staffAccess={false} onRestore={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Archived spaces" })).not.toBeInTheDocument();
  expect(screen.queryByText("Night shift")).not.toBeInTheDocument();
});

it("reads one chapter's archive and restores only the exact saved archive marker", async () => {
  const responses = { chapterA: [archived], restored: { id: archived.id } };
  const query = Object.fromEntries(["select", "eq", "not", "order", "update"].map((method) => [method, vi.fn(() => query)]));
  query.range = vi.fn(async () => ({ data: responses.chapterA }));
  query.maybeSingle = vi.fn(async () => ({ data: responses.restored }));
  const client = { from: vi.fn(() => query) };

  expect((await listArchivedChapterSpaces(client, "chapter-a", 1)).spaces).toEqual([archived]);
  expect(query.eq).toHaveBeenCalledWith("chapter_id", "chapter-a");
  expect(query.not).toHaveBeenCalledWith("archived_at", "is", null);
  expect(query.range).toHaveBeenCalledWith(0, 20);
  query.eq.mockClear();
  await expect(restoreArchivedChapterSpace(client, "chapter-b", archived)).rejects.toThrow("Archive entry unavailable");
  expect(query.update).not.toHaveBeenCalled();

  await expect(restoreArchivedChapterSpace(client, "chapter-a", archived)).resolves.toEqual({ id: archived.id });
  expect(query.update).toHaveBeenCalledExactlyOnceWith({ archived_at: null });
  expect(query.eq.mock.calls).toEqual([["chapter_id", "chapter-a"], ["id", archived.id], ["archived_at", archivedAt]]);
  responses.restored = null;
  await expect(restoreArchivedChapterSpace(client, "chapter-a", archived)).rejects.toThrow("Archive entry no longer available");
});
