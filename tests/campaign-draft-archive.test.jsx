// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
// "Ballot and Pulse campaign drafts": staff archive a never-published draft
// instead of deleting it, find it under Archived drafts, and restore it as a
// draft. Restoring publishes and sends nothing.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArchivedCampaignDrafts } from "../src/features/elections/ArchivedCampaignDrafts.jsx";
import { listArchivedCampaignDrafts, restoreCampaignDraft } from "../src/lib/campaignApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CampaignsView } from "../src/views/CampaignsView.jsx";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const wrap = (ui, lang = "en") => render(<LanguageProvider lang={lang}>{ui}</LanguageProvider>);
const archivedPulse = {
  kind: "pulse", id: "pulse-draft", title: "Overtime list poll", titleEs: "Encuesta de horas extra",
  scope: "chapter", archivedAt: "2026-12-05T20:00:00.000Z", optionCount: 2,
};
const pulseDraft = {
  id: "pulse-draft", kind: "pulse", scope: "chapter", chapterId: "wor",
  titleEn: "Overtime list poll", titleEs: "Encuesta de horas extra", bodyEn: "", bodyEs: "",
  closesAt: "2026-12-20T16:00:00.000Z", quorumTarget: null, state: "draft", active: false,
  options: [{ id: "a", labelEn: "Yes", labelEs: "Sí", orderIndex: 1 }, { id: "b", labelEn: "No", labelEs: "No", orderIndex: 2 }],
};

describe("campaign draft archive API", () => {
  it("lists and restores through the archive functions", async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: { items: [archivedPulse] }, error: null }) };
    expect(await listArchivedCampaignDrafts(client)).toEqual({ items: [archivedPulse], more: false });
    expect(client.rpc).toHaveBeenCalledWith("list_archived_vote_campaign_drafts", { p_limit: 51 });
    client.rpc.mockResolvedValueOnce({ data: { id: "pulse-draft", kind: "pulse", state: "draft" }, error: null });
    await restoreCampaignDraft(client, "pulse", "pulse-draft");
    expect(client.rpc).toHaveBeenLastCalledWith("restore_vote_campaign_draft", { p_kind: "pulse", p_campaign_id: "pulse-draft" });
  });

  it("shows the newest 50 and says when older archived drafts exist (ledger 1162)", async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({ ...archivedPulse, id: `pulse-${index}` }));
    const client = { rpc: vi.fn().mockResolvedValue({ data: { items: rows }, error: null }) };
    const page = await listArchivedCampaignDrafts(client);
    expect(page.items).toHaveLength(50);
    expect(page.items.at(-1).id).toBe("pulse-49");
    expect(page.more).toBe(true);
  });
});

describe("Archived drafts follow-ups (ledger 1162)", () => {
  it("sits inside the registry column, so an open editor keeps the second column", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [pulseDraft], canManageUnion: false, chapterId: "wor" }),
      listArchived: vi.fn().mockResolvedValue({ items: [] }),
      restore: vi.fn(),
    };
    const { container } = wrap(<CampaignsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Edit Overtime list poll/ }));
    const shell = container.querySelector(".cam-shell");
    expect(shell.className).not.toContain("cam-shell--single");
    expect(container.querySelector(".cam-registry .cam-archived")).not.toBeNull();
    expect([...shell.children].some((child) => child.classList.contains("cam-archived"))).toBe(false);
  });

  it("reads an open archive list again after a draft is archived", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [pulseDraft], canManageUnion: false, chapterId: "wor" }),
      delete: vi.fn().mockResolvedValue({ id: "pulse-draft", state: "archived" }),
      listArchived: vi.fn().mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [archivedPulse] }),
      restore: vi.fn(),
    };
    wrap(<CampaignsView api={api} />);
    await screen.findByRole("button", { name: "Archive draft Overtime list poll" });
    fireEvent.click(screen.getByRole("button", { name: "Show archived drafts" }));
    expect(await screen.findByText("No archived drafts.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive draft Overtime list poll" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Archive this draft?" })).getByRole("button", { name: "Archive draft" }));
    expect(await screen.findByRole("button", { name: "Restore draft Overtime list poll" })).toBeInTheDocument();
    expect(api.listArchived).toHaveBeenCalledTimes(2);
  });

  it("says the list didn't load, not 'Showing the 0', when a restore empties the shown list and the re-read fails (ledger 1168)", async () => {
    const api = {
      listArchived: vi.fn().mockResolvedValueOnce({ items: [archivedPulse], more: true }).mockRejectedValueOnce(new Error("offline")),
      restore: vi.fn().mockResolvedValue({ id: "pulse-draft", kind: "pulse", state: "draft" }),
    };
    const onRestored = vi.fn();
    wrap(<ArchivedCampaignDrafts api={api} onRestored={onRestored} />);
    fireEvent.click(screen.getByRole("button", { name: "Show archived drafts" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore draft Overtime list poll" }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Archived drafts didn't load.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText(/most recently archived drafts/)).toBeNull();
    expect(screen.queryByText("No archived drafts.")).toBeNull();
  });

  it("says the list didn't load when two restores at once empty it and the re-reads fail (ledger 1171)", async () => {
    const older = { ...archivedPulse, id: "older", title: "Older poll" };
    const replies = [];
    const api = {
      listArchived: vi.fn().mockResolvedValueOnce({ items: [archivedPulse, older], more: true }).mockRejectedValue(new Error("offline")),
      restore: vi.fn(() => new Promise((resolve) => { replies.push(resolve); })),
    };
    const onRestored = vi.fn();
    wrap(<ArchivedCampaignDrafts api={api} onRestored={onRestored} />);
    fireEvent.click(screen.getByRole("button", { name: "Show archived drafts" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore draft Overtime list poll" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore draft Older poll" }));
    await waitFor(() => expect(api.restore).toHaveBeenCalledTimes(2));
    replies.forEach((resolve) => resolve({ state: "draft" }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("alert")).toHaveTextContent("Archived drafts didn't load.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText(/most recently archived drafts/)).toBeNull();
  });

  it("keeps the shown list when the read after a restore fails (R-OPUS-12652)", async () => {
    const api = {
      listArchived: vi.fn().mockResolvedValueOnce({ items: [archivedPulse, { ...archivedPulse, id: "older", title: "Older poll" }], more: true }).mockRejectedValueOnce(new Error("offline")),
      restore: vi.fn().mockResolvedValue({ id: "pulse-draft", kind: "pulse", state: "draft" }),
    };
    const onRestored = vi.fn();
    wrap(<ArchivedCampaignDrafts api={api} onRestored={onRestored} />);
    fireEvent.click(screen.getByRole("button", { name: "Show archived drafts" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore draft Overtime list poll" }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(api.listArchived).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Restore draft Older poll" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when older archived drafts are not shown, and reads again after a restore", async () => {
    const api = {
      listArchived: vi.fn().mockResolvedValueOnce({ items: [archivedPulse], more: true }).mockResolvedValue({ items: [{ ...archivedPulse, id: "older", title: "Older poll" }], more: false }),
      restore: vi.fn().mockResolvedValue({ id: "pulse-draft", kind: "pulse", state: "draft" }),
    };
    wrap(<ArchivedCampaignDrafts api={api} onRestored={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Show archived drafts" }));
    expect(await screen.findByText("Showing the 1 most recently archived drafts. Restore some to see older ones.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore draft Overtime list poll" }));
    expect(await screen.findByRole("button", { name: "Restore draft Older poll" })).toBeInTheDocument();
    expect(api.listArchived).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/most recently archived drafts/)).toBeNull();
  });
});

describe("Archived drafts on the Campaigns page", () => {
  it("says an archived draft can be restored, then lists and restores it as a draft", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [pulseDraft], canManageUnion: false, chapterId: "wor" }),
      delete: vi.fn().mockResolvedValue({ id: "pulse-draft", state: "archived" }),
      listArchived: vi.fn().mockResolvedValue({ items: [archivedPulse] }),
      restore: vi.fn().mockResolvedValue({ id: "pulse-draft", kind: "pulse", state: "draft" }),
    };
    wrap(<CampaignsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Archive draft Overtime list poll" }));
    const dialog = screen.getByRole("dialog", { name: "Archive this draft?" });
    expect(dialog.textContent).toContain("you can restore it as a draft");
    expect(dialog.textContent).not.toMatch(/cannot be undone/i);
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive draft" }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("pulse", "pulse-draft"));
    expect(await screen.findByText("Draft archived. You can restore it under Archived drafts.")).toBeInTheDocument();

    // The confirmation's fade never ends in jsdom, so the page opens again
    // without it, as it does after the dialog closes.
    cleanup();
    api.load.mockResolvedValue({ campaigns: [], canManageUnion: false, chapterId: "wor" });
    wrap(<CampaignsView api={api} />);
    expect(api.listArchived).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show archived drafts" }));
    const restore = await screen.findByRole("button", { name: "Restore draft Overtime list poll" });
    expect(screen.getByText(/Archived .* · 2 options/)).toBeInTheDocument();
    const loads = api.load.mock.calls.length;
    fireEvent.click(restore);
    await waitFor(() => expect(api.restore).toHaveBeenCalledWith("pulse", "pulse-draft"));
    expect(await screen.findByText("Draft restored. It is back in the list as a draft.")).toBeInTheDocument();
    expect(api.load.mock.calls.length).toBeGreaterThan(loads);
    expect(screen.getByText("No archived drafts.")).toBeInTheDocument();
  });

  it("offers no archive list when the API cannot list or restore", async () => {
    wrap(<CampaignsView api={{ load: vi.fn().mockResolvedValue({ campaigns: [pulseDraft], canManageUnion: false, chapterId: "wor" }) }} />);
    await screen.findByRole("button", { name: /Edit Overtime list poll/ });
    expect(screen.queryByRole("button", { name: "Show archived drafts" })).toBeNull();
  });

  it("says 1 option, not 1 options, for a one-option draft", async () => {
    const api = { listArchived: vi.fn().mockResolvedValue({ items: [{ ...archivedPulse, optionCount: 1 }] }), restore: vi.fn() };
    wrap(<ArchivedCampaignDrafts api={api} onRestored={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Show archived drafts" }));
    expect(await screen.findByText(/Archived .* · 1 option$/)).toBeInTheDocument();
    cleanup();
    wrap(<ArchivedCampaignDrafts api={api} onRestored={vi.fn()} />, "es");
    fireEvent.click(screen.getByRole("button", { name: "Ver borradores archivados" }));
    expect(await screen.findByText(/Archivado .* · 1 opción$/)).toBeInTheDocument();
  });

  it("reads in Spanish and says why a list or restore failed", async () => {
    const api = {
      listArchived: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ items: [archivedPulse] }),
      restore: vi.fn().mockRejectedValue(new Error("campaign not found")),
    };
    const onRestored = vi.fn();
    wrap(<ArchivedCampaignDrafts api={api} onRestored={onRestored} />, "es");
    expect(screen.getByRole("heading", { name: "Borradores archivados" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver borradores archivados" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se cargaron los borradores archivados.");
    fireEvent.click(screen.getByRole("button", { name: "Intentar de nuevo" }));
    const restore = await screen.findByRole("button", { name: "Restaurar el borrador Encuesta de horas extra" });
    fireEvent.click(restore);
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo restaurar ese borrador.");
    expect(onRestored).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Restaurar el borrador Encuesta de horas extra" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ocultar borradores archivados" }));
    expect(screen.queryByRole("button", { name: /Restaurar el borrador/ })).toBeNull();
  });
});
