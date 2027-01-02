import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StewardCaseDialog, StewardView } from "../src/views/StewardView.jsx";
import { CasesView } from "../src/views/CasesView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";

const imports = vi.hoisted(() => {
  const reject = () => { throw new TypeError("Failed to fetch dynamically imported module"); };
  return { pay: vi.fn(reject), ended: vi.fn(reject), editor: vi.fn(reject) };
});
vi.mock("../src/features/payProofLog/PayAndProofSharedPanels.jsx", () => imports.pay());
vi.mock("../src/components/StewardCaseEnded.jsx", () => imports.ended());
vi.mock("../src/components/FormFilingControls.jsx", () => imports.editor());

const member = { id: "steward-1", initials: "SO" };
const item = {
  id: "case-a", subjectUserId: "member-a", reference: "GR-A", title: "Overtime",
  memberName: "Lena Ortiz", status: "active", step: "Intake", updates: [], files: [],
};
const client = { rpc: vi.fn().mockResolvedValue({ data: null }) };
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => {
  window.history.replaceState({}, "", "/");
  vi.restoreAllMocks();
});

function desk(api, props) {
  window.history.replaceState({}, "", "/m/steward/caseload");
  return render(<WorkspacePages view="steward" hat="steward" location="/m/steward/caseload" navigate={vi.fn()}>
    <StewardView data={{ member, events: [] }} api={api} onNotice={vi.fn()} {...props} />
  </WorkspacePages>);
}

it("shows reviewed files and signature before either approval even if the editor cannot download", async () => {
  const form = { id: "form-1", userId: "member-1", memberName: "Hoa Dinh", memberInitials: "HD",
    templateKey: "grievance", status: "submitted", submittedAt: "2026-12-22T16:40:00Z", answers: {} };
  const filing = Promise.withResolvers();
  const api = {
    loadDesk: async () => ({ formsInbox: [form], queue: [], threads: [], broadcasts: [], kpis: {} }),
    formFilingStatus: () => filing.promise, approveForm: vi.fn(), approveAndOpenCase: vi.fn(),
  };
  render(<StewardView data={{ member }} api={api} onNotice={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Hoa Dinh/ }));
  const dialog = within(await screen.findByRole("dialog"));
  const buttons = ["Approve", "Approve & open issue"].map((name) => dialog.getByRole("button", { name }));
  for (const button of buttons) expect(button).toHaveAttribute("aria-disabled", "true");
  await act(async () => filing.resolve({
    formId: form.id, filerSigned: true, filerSignedAt: form.submittedAt, filerSignatureKind: "drawn",
    attachments: [{ filename: "schedule.pdf", confirmedAt: form.submittedAt, id: "file-1", scanCurrent: true }],
  }));
  // The files and the signature are fetched with the form (#8040): while their names are
  // not on the screen both approvals stay held, and they are free only once they are.
  const held = () => buttons.map((button) => button.getAttribute("aria-disabled") === "true");
  const freedUnseen = [];
  const watch = new MutationObserver(() => { if (!dialog.queryByText("schedule.pdf") && held().includes(false)) freedUnseen.push(held()); });
  watch.observe(document.body, { subtree: true, childList: true, attributes: true });
  expect(await dialog.findByText("schedule.pdf", {}, { timeout: 8000 })).toBeVisible();
  await waitFor(() => expect(held()).toEqual([false, false]));
  watch.disconnect();
  expect(freedUnseen).toEqual([]);
  expect(dialog.getByText(/Signed by Hoa Dinh/)).toBeVisible();
  expect(imports.editor).not.toHaveBeenCalled();
});

it("skips unavailable desk tools and disabled or inapplicable case panels before importing", async () => {
  const api = {
    loadDesk: async () => ({ kpis: {}, caseload: [item], queue: [], threads: [], broadcasts: [], formsInbox: [] }),
    listCaseDeadlines: async () => ({ state: "ready", rows: [] }),
  };
  const view = desk(api, { payProofClient: client });
  await screen.findByText("No open deadlines on your issues.");
  await vi.dynamicImportSettled();
  expect(imports.pay).not.toHaveBeenCalled();
  expect(screen.queryByText(/Part of the app didn't load/)).toBeNull();
  view.unmount();
});

it("does not load closed-case tools without a resolved case, switch and client", async () => {
  const draw = (status, enabled, payProofClient) => <StewardCaseDialog item={{ ...item, status }} actorId={member.id} api={{}}
    payProofClient={payProofClient} organizationConfiguration={{ switches: { "features.casework.steward_lost_case": enabled } }}
    onClose={vi.fn()} />;
  const dialog = render(draw("active", true, client));
  await vi.dynamicImportSettled();
  dialog.rerender(draw("resolved", false, client));
  await vi.dynamicImportSettled();
  dialog.rerender(draw("resolved", true, null));
  await vi.dynamicImportSettled();
  expect(imports.ended).not.toHaveBeenCalled();
  expect(imports.pay).not.toHaveBeenCalled();
  expect(screen.queryByText(/Part of the app didn't load/)).toBeNull();
});

it("skips disabled pay and proof on the member case", async () => {
  render(<CasesView data={{ cases: [item], member }} payProofClient={client}
    focus={{ caseId: item.id }} organizationConfiguration={{ switches: { "features.rights.pay_and_proof_log": false } }} />);
  await screen.findByRole("dialog");
  await vi.dynamicImportSettled();
  expect(imports.pay).not.toHaveBeenCalled();
});
