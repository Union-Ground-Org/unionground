import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { useMemberUnions } from "../src/lib/useMemberUnions.js";
import { describe, expect, it, vi } from "vitest";
import { FormsView } from "../src/views/FormsView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { listArchivedFormDrafts, restoreFormDraft } from "../src/lib/memberApi.js";
import { restoreFailureKey } from "../src/lib/formArchive.js";

// #12411 (saved form drafts line): a discarded draft is archived; its author
// lists it under Archived drafts and restores it as a draft.
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const draft = { id: "grv-1", templateKey: "grievance", status: "draft", step: 0, answers: {}, cosigners: [] };

function hub({ lang = "en", forms = [draft], templates = {}, api = null, onDiscardDraft = vi.fn().mockResolvedValue({ discarded: true }), onRestoredDraft = vi.fn() } = {}) {
  render(
    <LanguageProvider lang={lang}>
      <FormsView data={{ member: { id: "m1" }, forms, ...templates }} onSaveDraft={vi.fn().mockResolvedValue("x")} onSubmit={vi.fn()}
        onDiscardDraft={onDiscardDraft} formArchiveApi={api} onRestoredDraft={onRestoredDraft} />
    </LanguageProvider>,
  );
  return { onDiscardDraft, onRestoredDraft };
}

const archived = [
  { id: "srv-1", templateKey: "service_request", templateVersion: 1, step: 2, archivedAt: "2026-12-05T15:00:00Z" },
  { id: "grv-0", templateKey: "grievance", templateVersion: 1, step: 0, archivedAt: "2026-12-04T15:00:00Z" },
];

describe("archived form drafts", () => {
  it.each([true, false])("counts a second union only while active, without a conversation (active: %s)", async (active) => {
    const data = [
      { organization_id: "first", created_at: "2026-01-01" },
      { organization_id: "second", created_at: "2026-02-01", revoked_at: active ? null : "2026-04-01" },
    ];
    const client = { from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data }) }) }) }) };
    const { result } = renderHook(() => useMemberUnions({ client, userId: "m1", organizationId: "first", conversations: [], forFormArchive: true }));
    await waitFor(() => expect(result.current.unions).toHaveLength(2));
    expect(result.current.multipleActive).toBe(active);
  });

  it.each([
    ["en", "Archived drafts", "To see or restore a form a committee member sent back, open the union it belongs to."],
    ["es", "Borradores archivados", "Para ver o restaurar un formulario que te devolvió tu miembro del comité, abre el sindicato al que pertenece."],
  ])("explains the open union limit even when there are no archived forms here (%s)", async (lang, title, note) => {
    const api = { multipleUnions: true, list: vi.fn().mockResolvedValue({ forms: [], nextCursor: null }), restore: vi.fn() };
    hub({ lang, api });
    fireEvent.click(screen.getByRole("button", { name: title }));
    await flush();
    expect(screen.getByText(note)).toBeVisible();
    expect(screen.getByText(lang === "en" ? "No archived drafts in this union." : "No hay borradores archivados en este sindicato.")).toBeVisible();
  });

  it("says a discarded draft moves to Archived drafts where the site archives it", async () => {
    hub({ api: { list: vi.fn(), restore: vi.fn() } });
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(screen.getByRole("alert")).toHaveTextContent("It moves to Archived drafts");
    expect(screen.getByRole("alert")).not.toHaveTextContent("cannot be undone");
  });

  it("lists archived drafts on request and restores one, keeping the others", async () => {
    const api = { list: vi.fn().mockResolvedValue({ forms: archived, nextCursor: null }), restore: vi.fn().mockResolvedValue({ formId: "srv-1", restored: true }) };
    const { onRestoredDraft } = hub({ api });
    expect(api.list).not.toHaveBeenCalled();
    const toggle = screen.getByRole("button", { name: "Archived drafts" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    await flush();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(api.list).toHaveBeenCalledWith(null);
    expect(screen.queryByText(/open the union it belongs to/)).toBeNull();
    const restoreOne = screen.getByRole("button", { name: /^Restore the draft Committee help request/ });
    fireEvent.click(restoreOne);
    await flush();
    expect(api.restore).toHaveBeenCalledWith("srv-1");
    expect(screen.getByRole("status")).toHaveTextContent("Draft restored.");
    expect(screen.queryByRole("button", { name: /^Restore the draft Committee help request/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Restore the draft Workplace issue report/ })).toBeInTheDocument();
    expect(onRestoredDraft).toHaveBeenCalledWith(archived[0]);
  });

  // #9300: the organization's own template names the draft filed under it.
  it("names an archived draft after its own template", async () => {
    const own = { key: "intake", version: 1_004_217, source: "db", titleKey: "Our intake", blurbKey: "", steps: [{ titleKey: "Details", fields: [] }] };
    const rows = [{ id: "own-1", templateKey: "intake", templateVersion: 1_004_217, step: 0, archivedAt: "2026-12-05T15:00:00Z" }];
    hub({ api: { list: vi.fn().mockResolvedValue({ forms: rows, nextCursor: null }), restore: vi.fn() }, templates: { formTemplates: [], formTemplateVersions: [own] } });
    fireEvent.click(screen.getByRole("button", { name: "Archived drafts" }));
    await flush();
    expect(screen.getByRole("button", { name: /^Restore the draft Our intake/ })).toBeInTheDocument();
  });

  it("keeps a row and says why when the restore is refused", async () => {
    const open = new MemberApiError("Restore draft", { code: "22023", message: "another draft of this form is open", details: "form_draft_open" });
    const api = { list: vi.fn().mockResolvedValue({ forms: archived.slice(1), nextCursor: null }), restore: vi.fn().mockRejectedValue(open) };
    hub({ api, lang: "es" });
    fireEvent.click(screen.getByRole("button", { name: "Borradores archivados" }));
    await flush();
    const list = screen.getByRole("list");
    fireEvent.click(within(list).getByRole("button", { name: /^Restaurar el borrador/ }));
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("Ya tienes un borrador abierto de este formulario.");
    expect(within(list).getByRole("button", { name: /^Restaurar el borrador/ })).toBeInTheDocument();
  });

  it("says so when the list cannot be read, and shows no archive without the archive API", async () => {
    const api = { list: vi.fn().mockRejectedValue(new Error("offline")), restore: vi.fn() };
    hub({ api });
    fireEvent.click(screen.getByRole("button", { name: "Archived drafts" }));
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("The archived drafts could not be loaded.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("offers no archive list where a discard removes the draft (the in-memory demo)", () => {
    hub({ api: null });
    expect(screen.queryByRole("button", { name: "Archived drafts" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(screen.getByRole("alert")).toHaveTextContent("cannot be undone");
  });

  it("names each refusal the server gives", () => {
    expect(restoreFailureKey(new MemberApiError("Restore draft", { code: "42501", message: "form restore not authorized" }))).toBe("mforms.restoreDraftForbidden");
    expect(restoreFailureKey(new MemberApiError("Restore draft", { code: "22023", message: "another draft of this form is open", details: "form_draft_open" }))).toBe("mforms.restoreDraftOpen");
    expect(restoreFailureKey(new MemberApiError("Restore draft", { code: "22023", message: "form not found" }))).toBe("mforms.restoreDraftFailed");
  });
});

describe("archived form draft adapters", () => {
  const client = (data, error = null) => ({ rpc: vi.fn().mockResolvedValue({ data, error }) });

  it("reads a page with its cursor and refuses a malformed one", async () => {
    const page = { forms: archived, nextCursor: { before: "2026-12-04T15:00:00Z", id: "grv-0" } };
    const reader = client(page);
    await expect(listArchivedFormDrafts(reader, { before: "2026-12-06T00:00:00Z", id: "x" })).resolves.toEqual(page);
    expect(reader.rpc).toHaveBeenCalledWith("list_my_archived_member_forms", { p_before: "2026-12-06T00:00:00Z", p_before_id: "x" });
    await expect(listArchivedFormDrafts(client({ forms: [{ id: 1 }], nextCursor: null }))).rejects.toThrow("Archived drafts");
    await expect(listArchivedFormDrafts(client({ forms: [], nextCursor: { before: 3 } }))).rejects.toThrow("Archived drafts");
  });

  it("confirms a restore by its id", async () => {
    await expect(restoreFormDraft(client({ formId: "f1", restored: true }), "f1")).resolves.toEqual({ formId: "f1", restored: true });
    await expect(restoreFormDraft(client({ formId: "f2", restored: true }), "f1")).rejects.toThrow("Restore draft");
    await expect(restoreFormDraft(client(null, { code: "42501", message: "form restore not authorized" }), "f1")).rejects.toMatchObject({ code: "42501" });
  });
});
