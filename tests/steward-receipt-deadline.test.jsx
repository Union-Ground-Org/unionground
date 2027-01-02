// #16621: the tools read the case again after access is recorded. That read
// can disagree with the approval receipt or include historical deadlines.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { afterRenderingUpdate, enableFocusFixup } from "./helpers/focusFixup.js";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { loadCaseworkCase } from "../src/lib/caseworkApi.js";
import { readOpenedFormCase } from "../src/lib/memberApi.js";
import { t } from "../src/lib/i18n.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

vi.mock("../src/lib/sensitiveContentApi.js", () => ({
  sensitiveContentRpc: async () => ({ data: { reports: [], nextCursor: null } }),
}));

const caseId = "03b15e05-b3bb-4e90-97b7-272bd25a67ac";
const member = { id: "steward", chapterId: "west", organizationId: "org" };
const actor = { userId: member.id, selectedOrganizationId: "org", roles: ["steward"], membershipStatus: "active" };
const form = {
  id: "filing", userId: "filer", memberInitials: "SL", memberName: "Sam Lee", templateKey: "grievance",
  status: "submitted", submittedAt: "2026-12-22T16:40:00Z", answers: { summary: "Shift change" },
};
const timeZone = "America/Los_Angeles";
const clock = {
  ready: true, readFailed: false,
  zones: { released: true, organization: { timeZone }, chapters: [{ chapterId: member.chapterId, timeZone }], units: [] },
};

afterEach(() => window.history.replaceState(null, "", "/"));

async function openFromReceipt({ loadedId = caseId, deadlines = [], lang = "en", reads = {} }) {
  const api = {
    loadDesk: async () => ({ formsInbox: [form], queue: [], threads: [], broadcasts: [], caseload: [] }),
    approveAndOpenCase: vi.fn(async () => caseId),
    readOpenedFormCase: vi.fn(async () => ({
      id: caseId, subjectUserId: form.userId, stewardUserId: member.id, status: "active", deadlineState: "missing",
    })),
    recordAccess: vi.fn(async () => ({ ok: true })),
    loadCaseworkCase: vi.fn(async () => ({
      scope: {
        id: loadedId, steward_user_id: member.id, chapter_id: member.chapterId, organization_id: member.organizationId,
        status: "active", step: "Intake", deadline: null, time_zone: timeZone,
      },
      deadlines, strength: [], transitions: [], checklists: [], alerts: [], management: [],
      retaliation: [], links: [], reminders: [], accessGrants: [],
    })),
    createCaseDeadline: vi.fn(),
    setDeadlineStatus: vi.fn(),
    ...reads,
  };
  render(
    <LanguageProvider lang={lang}>
      <GroupTimeZonesProvider value={clock}>
        <StewardView data={{ member }} accessActor={actor} api={api} onNotice={vi.fn()} />
      </GroupTimeZonesProvider>
    </LanguageProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Sam Lee/ }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: t(lang, "steward.approveCase") }));
  fireEvent.click(await dialog.findByRole("button", { name: t(lang, "steward.caseDeadlineAdd") }));
  await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenCalledWith(caseId));
  expect(api.recordAccess).toHaveBeenCalledWith(actor, {
    action: "viewed_case", entityType: "case", entityId: caseId, subjectUserId: form.userId,
  });
  return api;
}

function expectNoExtraWrites(api) {
  expect(api.approveAndOpenCase).toHaveBeenCalledTimes(1);
  expect(api.recordAccess).toHaveBeenCalledTimes(1);
  expect(api.createCaseDeadline).not.toHaveBeenCalled();
  expect(api.setDeadlineStatus).not.toHaveBeenCalled();
}

it("offers retry without an editor when the tools return a different case for the same Steward", async () => {
  const api = await openFromReceipt({ loadedId: "ee109ade-3959-4572-bcd9-099781b5fd3e" });
  expect(await screen.findByText("We couldn’t check the deadline.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(screen.queryByLabelText("Deadline label")).toBeNull();
  expectNoExtraWrites(api);
});

it("keeps met and waived steps in view but opens a blank deadline for the approved case", async () => {
  const step = { due_at: "2026-12-23T18:00:00Z", time_zone: timeZone, kind: "response", extensions: [] };
  const api = await openFromReceipt({ deadlines: [
    { ...step, id: "first", label: "Initial response", status: "met" },
    { ...step, id: "second", label: "Second response", status: "waived" },
  ] });
  const label = await screen.findByLabelText("Deadline label");
  expect(label).toBeVisible();
  expect(label).toHaveValue("");
  expect(label.form.elements.dueAt).toHaveValue("");
  expect(label.form.elements.reminderAt).toHaveValue("");
  expect(screen.getByText("No open deadline recorded")).toBeVisible();
  expect(screen.getByText("Initial response")).toBeVisible();
  expect(screen.getByText("Second response")).toBeVisible();
  expectNoExtraWrites(api);
});

// The desk reads scope, deadlines and related tools separately. A later
// joined read sees the current case and its open steps in one snapshot.
function changingCase(change, afterList = () => {}) {
  const row = { id: caseId, user_id: form.userId, steward_user_id: member.id, chapter_id: member.chapterId,
    organization_id: member.organizationId, status: "active", step: "Intake", deadline: null, time_zone: timeZone };
  const open = { status: "active", due_at: "2027-01-10T18:00:00Z", time_zone: timeZone };
  const current = { data: { ...row, casework_deadlines: [] } };
  const client = {
    rpc: async () => { afterList(current); return { data: null }; },
    from(table) {
      const query = {
        single: async () => ({ data: { ...row } }),
        maybeSingle: async () => current,
        then(resolve, reject) {
          if (table === "casework_deadlines") change(current, open);
          return Promise.resolve({ data: [] }).then(resolve, reject);
        },
      };
      for (const method of ["select", "eq", "neq", "order", "limit", "in"]) query[method] = () => query;
      return query;
    },
  };
  return {
    readOpenedFormCase: (id) => readOpenedFormCase(client, id, member.id),
    loadCaseworkCase: vi.fn((id) => loadCaseworkCase(client, id)),
  };
}

for (const lang of ["en", "es"]) {
  const label = lang === "en" ? "Deadline label" : "Nombre del plazo";
  const retry = t(lang, "app.tryAgain");
  const unchecked = "steward.caseDeadlineUnchecked";
  it.each([
    ["cached", false], ["cached", true],
    ["uncached", false], ["uncached", true],
  ])(`${lang}: delayed retry of a blank deadline after blocked Refresh (%s, moved focus: %s)`, async (tools, moveFocus) => {
    enableFocusFixup();
    const api = await openFromReceipt({ lang });
    expect(await screen.findByLabelText(label)).toHaveFocus();
    const confirm = api.readOpenedFormCase;
    const blank = await confirm.mock.results.at(-1).value;
    const pending = Promise.withResolvers();
    confirm.mockClear();
    if (tools === "cached") confirm.mockRejectedValueOnce(new Error("offline"));
    else confirm.mockResolvedValueOnce(null);
    confirm.mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Refresh" : "Actualizar" }));
    expect(await screen.findByText(t(lang, unchecked))).toBeVisible();
    expect(screen.queryByLabelText(label)).toBeNull();
    const button = screen.getByRole("button", { name: retry });
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    await afterRenderingUpdate();
    expect(screen.queryByLabelText(label)).toBeNull();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-busy", "true");
    const status = within(button.closest("section")).getByText(SPOKEN);
    expect(status).toBeVisible();
    expect(status).toHaveTextContent(lang === "en" ? "Loading issue tools…" : "Cargando herramientas…");
    expect(status).toHaveTextContent(t(lang, unchecked));
    const close = screen.getByRole("button", { name: t(lang, "dialogs.close") });
    if (moveFocus) close.focus();
    pending.resolve(blank);
    const trigger = await screen.findByRole("button", { name: t(lang, "casework.workspace.open.deadline") });
    if (moveFocus) {
      expect(close).toHaveFocus();
    } else {
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      const field = screen.getByLabelText(label);
      expect(field).toHaveFocus();
      expect(field).toHaveValue("");
      expect(field.form.elements.dueAt).toHaveValue("");
      expect(field.form.elements.reminderAt).toHaveValue("");
    }
    expect(api.loadCaseworkCase).toHaveBeenCalledTimes(3);
    expectNoExtraWrites(api);
  });

  it.each([
    ["lost case visibility", (reply) => { reply.data = null; }, unchecked],
    ["assignment removed", (reply) => { reply.data.steward_user_id = null; }, "steward.reviewCaseNoSteward"],
    ["resolution", (reply) => { reply.data.status = "resolved"; }, "cases.statusResolved"],
    ["reassignment with retained read access", (reply) => { reply.data.steward_user_id = "other"; }, "steward.reviewCaseOther"],
    ["a step visible again after a hidden list", (reply, step) => { reply.data.casework_deadlines = [step]; }, unchecked],
    ["partial confirmation", (reply) => { delete reply.data.casework_deadlines; }, unchecked],
    ["failed refresh with cached empty rows", (reply) => { reply.refreshFailure = { message: "offline" }; }, unchecked],
    ["failed confirmation", (reply) => { reply.error = { code: "42501", message: "refused" }; }, unchecked],
  ])(`${lang}: rejects an empty tools list after %s`, async (_reason, change, key) => {
    const api = await openFromReceipt({ lang, reads: changingCase(change) });
    await waitFor(() => expect(screen.queryByLabelText(label) || screen.queryByText(t(lang, key))).toBeTruthy());
    expect(screen.queryByLabelText(label)).toBeNull();
    expect(screen.getByText(t(lang, key))).toBeVisible();
    expect(screen.getByRole("button", { name: retry })).toBeVisible();
    expectNoExtraWrites(api);
  });

  it(`${lang}: withholds a stale editor if the holder changes after the deadline list and before the tools settle`, async () => {
    let moved = false;
    const reads = changingCase(() => {}, (reply) => { if (moved) reply.data.steward_user_id = "other"; });
    const api = await openFromReceipt({ lang, reads });
    const field = await screen.findByLabelText(label);
    fireEvent.change(field, { target: { value: "Unsaved filing" } });
    moved = true;
    fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Refresh" : "Actualizar" }));
    expect(await screen.findByText(t(lang, "steward.reviewCaseOther"))).toBeVisible();
    expect(screen.queryByLabelText(label)).toBeNull();
    expectNoExtraWrites(api);
  });

  it(`${lang}: saves a verified empty case once and withholds the editor when the reread loses access`, async () => {
    let saved = false;
    const reads = changingCase((reply) => { if (saved) reply.data = null; });
    const api = await openFromReceipt({ lang, reads });
    api.createCaseDeadline.mockImplementation(async () => { saved = true; return { id: "saved" }; });
    const field = await screen.findByLabelText(label);
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "Filing" } });
    fireEvent.change(field.form.elements.dueAt, { target: { value: "2027-01-12T21:30" } });
    fireEvent.submit(field.form);
    await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(t(lang, unchecked))).toBeVisible();
    expect(screen.queryByLabelText(label)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: retry }));
    await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(t(lang, unchecked))).toBeVisible();
    expect(screen.queryByLabelText(label)).toBeNull();
    expect(api.createCaseDeadline).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: caseId }),
      expect.objectContaining({ label: "Filing", dueAt: "2027-01-13T05:30:00.000Z" }));
    expect(api.approveAndOpenCase).toHaveBeenCalledTimes(1);
    expect(api.recordAccess).toHaveBeenCalledTimes(1);
  });
}
