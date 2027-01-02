import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { StewardView } from "../src/views/StewardView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";

// #8040: the files and the signature of a handed-in form are fetched with the form, not with
// the desk. Until they stand on the screen nobody can approve, and a typed note stays.
const line = vi.hoisted(() => {
  const held = { broken: false };
  held.gate = new Promise((resolve) => { held.release = resolve; });
  return held;
});
vi.mock("../src/components/FormFilingFields.jsx", async (original) => {
  await line.gate; // the first download of this file waits for the first test
  const part = await original();
  return { get FormFilingFields() {
    if (line.broken) throw new TypeError("Failed to fetch dynamically imported module: https://example.invalid/assets/FormFilingFields.js");
    return part.FormFilingFields;
  } };
});
beforeEach(() => { line.broken = false; });
afterAll(() => line.release());

const form = { id: "form-1", userId: "member-1", memberInitials: "HD", memberName: "Hoa Dinh", templateKey: "grievance", status: "submitted", submittedAt: "2026-12-22T16:40:00Z",
  answers: { summary: "No notice of overtime", incident_date: "2026-12-18", narrative: "Third time.", remedy: "Follow the notice window", witnesses: "None" } };
const status = { formId: "form-1", status: "submitted", filerSigned: true, filerSignedAt: "2026-12-22T16:35:00Z", signatureRequired: true, filerSignatureKind: "drawn", filerTypedName: null,
  attachments: [{ id: "file-1", filename: "schedule.pdf", confirmedAt: "2026-12-22T16:40:00Z", scanCurrent: true }] };
const makeApi = () => ({
  loadDesk: vi.fn(async () => ({ queue: [], threads: [], broadcasts: [], formsInbox: [form], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 } })),
  loadForms: vi.fn(async () => ({ rows: [form], nextCursor: null, total: 1 })),
  startFormReview: vi.fn().mockResolvedValue({}), approveForm: vi.fn(async () => ({})), approveAndOpenCase: vi.fn(async () => ({})), returnForm: vi.fn(),
  formFilingStatus: vi.fn().mockResolvedValue(status),
});
async function review(lang) {
  const api = makeApi(), t = (key) => translate(lang, key);
  render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
  await waitFor(() => expect(document.getElementById("steward-forms")).not.toBeNull());
  fireEvent.click(await within(document.getElementById("steward-forms")).findByRole("button", { name: /Hoa Dinh/ }));
  const dialog = within(await screen.findByRole("dialog"));
  await waitFor(() => expect(api.formFilingStatus).toHaveBeenCalled());
  const approve = () => dialog.getByRole("button", { name: t("steward.approve") });
  const held = () => approve().disabled || approve().getAttribute("aria-disabled") === "true";
  return { api, t, dialog, approve, held };
}
const long = { timeout: 8000 };

// The part stays in memory once it has come, so the case that lets it come stands last.
it.each([["es", false], ["en", true]])("holds Approve while the files are on their way or did not arrive, keeps the note, and fetches them again (%s)", async (lang, arrives) => {
  line.broken = true;
  const { api, t, dialog, approve, held } = await review(lang);
  const note = dialog.getByPlaceholderText(t("steward.notePlaceholder"));
  fireEvent.change(note, { target: { value: "Ask about the second shift" } });
  const nobodyApproves = (reason) => {
    expect(dialog.queryByText("schedule.pdf")).toBeNull();
    expect(held()).toBe(true);
    expect(dialog.getAllByText(t(reason)).length).toBeGreaterThan(0);
    fireEvent.click(approve());
    expect(api.approveForm).not.toHaveBeenCalled();
  };
  if (!arrives) {
    expect(await dialog.findByText(t("pager.loading"), {}, long)).toBeVisible();
    nobodyApproves("steward.approvalLoading");
    line.release();
  }
  const failure = new RegExp(t("app.shellPartLoadFailed").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  expect(await dialog.findByText(failure, {}, long)).toHaveAttribute("role", "alert");
  nobodyApproves("steward.approvalReadFailed");
  fireEvent.click(dialog.getByRole("button", { name: t("app.tryAgain") }));
  // The second time a new tab is offered too: a request that hangs is not sent twice on one page.
  expect(await dialog.findByRole("link", { name: t("app.panelNewTab") }, long)).toHaveAttribute("target", "_blank");
  nobodyApproves("steward.approvalReadFailed");
  expect(note).toHaveValue("Ask about the second shift");
  if (!arrives) return;
  line.broken = false;
  fireEvent.click(dialog.getByRole("button", { name: t("app.tryAgain") }));
  expect(await dialog.findByText("schedule.pdf", {}, long)).toBeVisible();
  await waitFor(() => expect(held()).toBe(false));
  expect(note).toHaveValue("Ask about the second shift");
  fireEvent.click(approve());
  await waitFor(() => expect(api.approveForm).toHaveBeenCalledOnce());
});
