import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// Ledger 1645: while a case-history read is out, Apply is announced as busy,
// and a filter chosen and applied then used to be dropped with no feedback.
// It is now kept and applied as soon as that read lands; the newest choice wins.
const empty = { rows: [], total: 0, page: 0, pageSize: 50 };

function heldApi() {
  const releases = [];
  const api = {
    loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], drafts: [] }),
    loadCaseworkHistory: vi.fn(() => new Promise((resolve) => { releases.push(() => resolve(empty)); })),
  };
  return { api, release: (index) => act(async () => { releases[index](); }) };
}

describe("case history filter applied while a read is loading (ledger 1645)", () => {
  it.each([
    ["en", "Issue type", "Apply filters"],
    ["es", "Tipo de asunto", "Aplicar filtros"],
  ])("applies the filter chosen during the first read once it lands (%s)", async (lang, label, applyName) => {
    const { api, release } = heldApi();
    render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} /></LanguageProvider>);
    const field = await screen.findByLabelText(label);
    const apply = within(field.closest("form")).getByRole("button", { name: applyName });
    await waitFor(() => expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1));
    // The read is out: Apply says so, and stays a real, focusable button.
    expect(apply).toHaveAttribute("aria-busy", "true");
    expect(apply).toBeEnabled();

    fireEvent.change(field, { target: { value: "Scheduling" } });
    fireEvent.click(apply);
    // No second read races the first one.
    expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1);

    await release(0);
    await waitFor(() => expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(2));
    expect(api.loadCaseworkHistory).toHaveBeenLastCalledWith(expect.objectContaining({ caseType: "Scheduling", page: 0 }));
    expect(apply).toHaveAttribute("aria-busy", "true");
    await release(1);
    await waitFor(() => expect(apply).not.toHaveAttribute("aria-busy"));
    expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(2);
  });

  it("applies only the newest of several choices made during one read", async () => {
    const { api, release } = heldApi();
    render(<LanguageProvider lang="en"><CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} /></LanguageProvider>);
    const field = await screen.findByLabelText("Issue type");
    const form = field.closest("form");
    await waitFor(() => expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1));
    fireEvent.change(field, { target: { value: "Scheduling" } });
    fireEvent.submit(form);
    fireEvent.change(field, { target: { value: "Telework" } });
    fireEvent.click(within(form).getByRole("button", { name: "Apply filters" }));

    await release(0);
    await waitFor(() => expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(2));
    expect(api.loadCaseworkHistory).toHaveBeenLastCalledWith(expect.objectContaining({ caseType: "Telework" }));
    await release(1);
    await waitFor(() => expect(within(form).getByRole("button", { name: "Apply filters" })).not.toHaveAttribute("aria-busy"));
    expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(2);
  });

  // #13995: a queued choice dies with the panel, and a
  // choice equal to the filters being read adds no read (ledger 1594).
  async function openHeld(api, chapter = "ch-1") {
    const view = render(<LanguageProvider lang="en"><CaseworkHubPanel chapterId={chapter} caseOptions={[]} api={api} /></LanguageProvider>);
    const field = await screen.findByLabelText("Issue type");
    await waitFor(() => expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1));
    return { ...view, field, apply: within(field.closest("form")).getByRole("button", { name: "Apply filters" }) };
  }

  it("does not send the queued read after the panel unmounts", async () => {
    const { api, release } = heldApi();
    const view = await openHeld(api);
    fireEvent.change(view.field, { target: { value: "Scheduling" } });
    fireEvent.click(view.apply);
    view.unmount();
    await release(0);
    expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1);
  });

  it("does not replay an old chapter's queued read after a new chapter's panel takes over", async () => {
    const old = heldApi();
    const next = heldApi();
    const view = await openHeld(old.api);
    fireEvent.change(view.field, { target: { value: "Scheduling" } });
    fireEvent.click(view.apply);
    view.rerender(<LanguageProvider lang="en"><CaseworkHubPanel chapterId="ch-2" caseOptions={[]} api={next.api} /></LanguageProvider>);
    await waitFor(() => expect(next.api.loadCaseworkHistory).toHaveBeenCalledTimes(1));
    await old.release(0);
    expect(old.api.loadCaseworkHistory).toHaveBeenCalledTimes(1);
    await next.release(0);
    expect(next.api.loadCaseworkHistory).toHaveBeenCalledTimes(1);
  });

  it("adds no read for a repeat Apply with the filters already being read", async () => {
    const { api, release } = heldApi();
    const view = await openHeld(api);
    fireEvent.click(view.apply);
    fireEvent.submit(view.field.closest("form"));
    expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1);
    await release(0);
    await waitFor(() => expect(view.apply).not.toHaveAttribute("aria-busy"));
    expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1);
  });

  it("drops a queued choice when the person goes back to the filters being read", async () => {
    const { api, release } = heldApi();
    const view = await openHeld(api);
    fireEvent.change(view.field, { target: { value: "Scheduling" } });
    fireEvent.click(view.apply);
    fireEvent.change(view.field, { target: { value: "" } });
    fireEvent.click(view.apply);
    await release(0);
    await waitFor(() => expect(view.apply).not.toHaveAttribute("aria-busy"));
    expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1);
  });
});
