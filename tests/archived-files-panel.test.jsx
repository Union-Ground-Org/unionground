// #12411: the archived files of a case or form. Closed until asked for; an
// unreadable list says so and offers Retry instead of showing an empty one; a
// refused restore says why and keeps the file listed; a restored file leaves
// the list and goes back through onRestored. English and Spanish.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ArchivedFilesPanel } from "../src/components/ArchivedFilesPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

const FILE = { id: "f-1", filename: "statement.pdf", sizeBytes: 2048, archivedAt: "2026-12-06T12:00:00Z" };

function renderPanel(props, lang = "en") {
  return render(<LanguageProvider lang={lang}><ArchivedFilesPanel {...props} /></LanguageProvider>);
}

describe("ArchivedFilesPanel", () => {
  it("reads nothing until opened, then lists and restores a file", async () => {
    const onLoad = vi.fn(async () => ({ files: [FILE], nextCursor: null }));
    const onRestore = vi.fn(async (file) => ({ ...file, restored: true }));
    const onRestored = vi.fn();
    renderPanel({ onLoad, onRestore, onRestored });
    expect(onLoad).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.show") }));
    expect(await screen.findByText("statement.pdf")).toBeTruthy();
    expect(onLoad).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.restoreNamed", { name: "statement.pdf" }) }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith(expect.objectContaining({ id: "f-1" })));
    expect(screen.queryByText("statement.pdf")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(t("en", "archivedFiles.restored", { name: "statement.pdf" }));
  });

  it("never shows an unreadable list as empty, and retries", async () => {
    const onLoad = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("offline"), { code: "" }))
      .mockResolvedValueOnce({ files: [], nextCursor: null });
    renderPanel({ onLoad, onRestore: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.show") }));
    expect((await screen.findByRole("alert")).textContent).toBe(t("en", "archivedFiles.loadError"));
    expect(screen.queryByText(t("en", "archivedFiles.empty"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.retry") }));
    expect(await screen.findByText(t("en", "archivedFiles.empty"))).toBeTruthy();
    expect(onLoad).toHaveBeenLastCalledWith(null);
  });

  it("says why a refused restore failed and keeps the file, in Spanish too", async () => {
    const onLoad = vi.fn(async () => ({ files: [FILE], nextCursor: null }));
    const onRestore = vi.fn(async () => { throw Object.assign(new Error("archived file unavailable"), { code: "22023" }); });
    const onRestored = vi.fn();
    renderPanel({ onLoad, onRestore, onRestored }, "es");
    fireEvent.click(screen.getByRole("button", { name: t("es", "archivedFiles.show") }));
    fireEvent.click(await screen.findByRole("button", { name: t("es", "archivedFiles.restoreNamed", { name: "statement.pdf" }) }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent.length).toBeGreaterThan(0);
    expect(alert.textContent).not.toContain("archived file unavailable");
    expect(screen.getByText("statement.pdf")).toBeTruthy();
    expect(onRestored).not.toHaveBeenCalled();
    expect(t("es", "archivedFiles.title")).not.toBe(t("en", "archivedFiles.title"));
  });

  // Ledger 1215: a removal above changes refreshKey; an open list reads its
  // first page again, and a closed one waits until it is opened.
  it("reads an open list again when a removal changes refreshKey, and a closed one not at all", async () => {
    const SECOND = { ...FILE, id: "f-2", filename: "notes.txt" };
    const onLoad = vi.fn()
      .mockResolvedValueOnce({ files: [FILE], nextCursor: null })
      .mockResolvedValueOnce({ files: [SECOND, FILE], nextCursor: null });
    const view = renderPanel({ onLoad, onRestore: vi.fn(), refreshKey: 0 });
    view.rerender(<LanguageProvider lang="en"><ArchivedFilesPanel onLoad={onLoad} onRestore={vi.fn()} refreshKey={1} /></LanguageProvider>);
    expect(onLoad).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.show") }));
    expect(await screen.findByText("statement.pdf")).toBeTruthy();
    view.rerender(<LanguageProvider lang="en"><ArchivedFilesPanel onLoad={onLoad} onRestore={vi.fn()} refreshKey={2} /></LanguageProvider>);
    expect(await screen.findByText("notes.txt")).toBeTruthy();
    expect(onLoad).toHaveBeenCalledTimes(2);
    expect(onLoad).toHaveBeenLastCalledWith(null);
  });

  // #13116: Delete for good, for a form's filer.
  it("offers no Delete for good unless the host passes onDelete", async () => {
    renderPanel({ onLoad: vi.fn(async () => ({ files: [FILE], nextCursor: null })), onRestore: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.show") }));
    expect(await screen.findByText("statement.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("en", "archivedFiles.deleteNamed", { name: "statement.pdf" }) })).toBeNull();
  });

  it("confirms that the file cannot be restored, then deletes it and drops it from the list", async () => {
    const onLoad = vi.fn(async () => ({ files: [FILE, { ...FILE, id: "f-2", filename: "other.pdf" }], nextCursor: null }));
    const onDelete = vi.fn(async (file) => ({ id: file.id, deleted: true }));
    const onDeleted = vi.fn();
    renderPanel({ onLoad, onRestore: vi.fn(), onDelete, onDeleted });
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.show") }));
    fireEvent.click(await screen.findByRole("button", { name: t("en", "archivedFiles.deleteNamed", { name: "statement.pdf" }) }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain(t("en", "archivedFiles.deleteConfirmTitle", { name: "statement.pdf" }));
    expect(dialog.textContent).toContain(t("en", "archivedFiles.deleteUndo"));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.deleteConfirm") }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(expect.objectContaining({ id: "f-1" })));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("statement.pdf")).toBeNull();
    expect(screen.getByText("other.pdf")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(t("en", "archivedFiles.deleted", { name: "statement.pdf" }));
  });

  it("deletes nothing when the confirmation is cancelled", async () => {
    const onDelete = vi.fn();
    renderPanel({ onLoad: vi.fn(async () => ({ files: [FILE], nextCursor: null })), onRestore: vi.fn(), onDelete });
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.show") }));
    fireEvent.click(await screen.findByRole("button", { name: t("en", "archivedFiles.deleteNamed", { name: "statement.pdf" }) }));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: t("en", "confirmAction.cancel") }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText("statement.pdf")).toBeTruthy();
  });

  it.each([
    ["a refusal", async () => { throw Object.assign(new Error("not-authorized"), { code: "" }); }],
    ["an unconfirmed receipt", async (file) => ({ id: file.id })],
  ])("keeps the file listed and says it is still archived after %s, then deletes it on a retry, in Spanish too", async (_label, failure) => {
    const onDelete = vi.fn().mockImplementationOnce(failure).mockImplementationOnce(async (file) => ({ id: file.id, deleted: true }));
    const onDeleted = vi.fn();
    renderPanel({ onLoad: vi.fn(async () => ({ files: [FILE], nextCursor: null })), onRestore: vi.fn(), onDelete, onDeleted }, "es");
    fireEvent.click(screen.getByRole("button", { name: t("es", "archivedFiles.show") }));
    fireEvent.click(await screen.findByRole("button", { name: t("es", "archivedFiles.deleteNamed", { name: "statement.pdf" }) }));
    fireEvent.click(await screen.findByRole("button", { name: t("es", "archivedFiles.deleteConfirm") }));
    expect((await screen.findByRole("alert")).textContent).toBe(t("es", "archivedFiles.deleteError", { name: "statement.pdf" }));
    expect(screen.getByText("statement.pdf")).toBeTruthy();
    expect(onDeleted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: t("es", "archivedFiles.deleteNamed", { name: "statement.pdf" }) }));
    fireEvent.click(await screen.findByRole("button", { name: t("es", "archivedFiles.deleteConfirm") }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("statement.pdf")).toBeNull();
    expect(t("es", "archivedFiles.deleteError", { name: "x" })).not.toBe(t("en", "archivedFiles.deleteError", { name: "x" }));
  });
  // Ledger 1475 (b): a deletion that was recorded but did not finish says it
  // started, holds that file's Restore with its reason, and finishes on a retry.
  it("says a started deletion did not finish, holds Restore with its reason, and finishes on a retry", async () => {
    const onDelete = vi.fn()
      .mockImplementationOnce(async () => { throw Object.assign(new Error("Delete archived form file: form-file-deletion-pending"), { code: "deletion-pending" }); })
      .mockImplementationOnce(async (file) => ({ id: file.id, deleted: true }));
    const onRestore = vi.fn();
    const onDeleted = vi.fn();
    renderPanel({ onLoad: vi.fn(async () => ({ files: [FILE], nextCursor: null })), onRestore, onDelete, onDeleted });
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.show") }));
    fireEvent.click(await screen.findByRole("button", { name: t("en", "archivedFiles.deleteNamed", { name: "statement.pdf" }) }));
    fireEvent.click(await screen.findByRole("button", { name: t("en", "archivedFiles.deleteConfirm") }));
    expect((await screen.findByRole("alert")).textContent).toBe(t("en", "archivedFiles.deleteStarted", { name: "statement.pdf" }));
    const restore = screen.getByRole("button", { name: t("en", "archivedFiles.restoreNamed", { name: "statement.pdf" }) });
    expect(restore.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(t("en", "archivedFiles.restoreAfterDeleteStarted"))).toBeTruthy();
    fireEvent.click(restore);
    expect(onRestore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: t("en", "archivedFiles.deleteNamed", { name: "statement.pdf" }) }));
    fireEvent.click(await screen.findByRole("button", { name: t("en", "archivedFiles.deleteConfirm") }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("statement.pdf")).toBeNull();
    expect(t("es", "archivedFiles.deleteStarted", { name: "x" })).not.toBe(t("en", "archivedFiles.deleteStarted", { name: "x" }));
  });

  it.each(["en", "es"])("keeps a reloaded pending deletion retryable and Restore held in %s", async (lang) => {
    const pending = { ...FILE, deletionRequestedAt: "2026-12-10T12:00:00Z" };
    const onRestore = vi.fn();
    const onDelete = vi.fn(async (file) => ({ id: file.id, deleted: true }));
    const onDeleted = vi.fn();
    renderPanel({ onLoad: vi.fn(async () => ({ files: [pending], nextCursor: null })), onRestore, onDelete, onDeleted }, lang);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "archivedFiles.show") }));
    const restore = await screen.findByRole("button", { name: t(lang, "archivedFiles.restoreNamed", { name: FILE.filename }) });
    expect(restore.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(t(lang, "archivedFiles.restoreAfterDeleteStarted"))).toBeTruthy();
    fireEvent.click(restore);
    expect(onRestore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: t(lang, "archivedFiles.deleteNamed", { name: FILE.filename }) }));
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "archivedFiles.deleteConfirm") }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(pending));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(FILE.filename)).toBeNull();
  });
});
