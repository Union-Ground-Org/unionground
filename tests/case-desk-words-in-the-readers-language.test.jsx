// #16739: Staff case desks translate missing names and earlier feedback in the
// reader's current language, and explain the hourly limit on file checks.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StewardCaseFiles } from "../src/components/StewardCaseFiles.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { withMemberWords } from "../src/lib/caseMemberName.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t as text } from "../src/lib/i18n.js";
import { loadCoordinatorDesk } from "../src/lib/memberApi.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";

const other = { en: "es", es: "en" };
const languages = ["en", "es"];

beforeEach(() => { window.history.replaceState({}, "", "/m/coordinator/cases"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });

describe.each(languages)("a case without a member name (%s)", (lang) => {
  it("reads in the reader's language on the coordinator's desk", async () => {
    const answers = (data) => {
      const chain = new Proxy({}, { get: (_target, key) => (key === "then" ? (resolve, reject) => Promise.resolve({ data, error: null }).then(resolve, reject) : () => chain) });
      return chain;
    };
    const row = { id: "c1", user_id: "m1", chapter_id: null, reference: "GR-1", title: "Shift change", case_type: "Grievance", articles: "", step: "Step 1", status: "active", deadline: null, updated_at: "2026-12-01T12:00:00Z" };
    const client = { from: () => answers([]), rpc: async (name) => ({ data: name === "list_coordinator_cases" ? [row] : name === "get_coordinator_kpis" ? {} : [], error: null, status: 200 }) };
    const desk = await loadCoordinatorDesk(client, lang);
    expect(desk.cases.map((item) => item.memberName)).toEqual([text(lang, "caseList.member")]);
  });

  it("follows the reader on the coordinator's desk, also when the desk cannot be read again", async () => {
    const seed = structuredClone(fallbackData.coordinatorDesk);
    seed.cases = [{ ...seed.cases[0], memberName: text(lang, "caseList.member"), memberNameMissing: true }];
    const loadDesk = vi.fn().mockResolvedValueOnce(seed).mockRejectedValue(new Error("offline"));
    const page = (next) => <LanguageProvider lang={next}><CoordinatorView data={fallbackData} api={{ loadDesk }} onNotice={vi.fn()} /></LanguageProvider>;
    const { rerender } = render(page(lang));
    const opener = async () => (await screen.findAllByRole("button", { name: new RegExp(seed.cases[0].reference) })).find((button) => button.hasAttribute("aria-expanded"));
    expect(await opener()).toHaveAccessibleName(expect.stringContaining(text(lang, "caseList.member")));
    rerender(page(other[lang]));
    await waitFor(async () => expect(await opener()).toHaveAccessibleName(expect.stringContaining(text(other[lang], "caseList.member"))));
  });

  it.each([
    ["has no name", { memberName: "Worker", memberNameMissing: true }, "caseList.member"],
    ["could not be read", { memberName: "Name unavailable", memberNameUnavailable: true }, "caseList.memberNameUnavailable"],
  ])("follows the reader on the committee member's desk when the name %s", async (_name, fields, key) => {
    window.history.replaceState({}, "", "/m/steward");
    const item = { id: "case-1", reference: "GR-7", title: "Schedule review", memberInitials: "M", caseType: "other", articles: "", status: "active", step: "Intake", deadline: null, updates: [], ...fields };
    const api = { loadDesk: vi.fn(async () => ({ caseload: [item], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [], kpis: {} })) };
    const page = (next) => <LanguageProvider lang={next}><StewardView data={{ member: { initials: "TS" } }} api={api} /></LanguageProvider>;
    const { rerender } = render(page(lang));
    const opener = () => screen.findByRole("button", { name: /GR-7/ });
    expect(await opener()).toHaveAccessibleName(expect.stringContaining(text(lang, key)));
    rerender(page(other[lang]));
    await waitFor(async () => expect(await opener()).toHaveAccessibleName(expect.stringContaining(text(other[lang], key))));
  });
});

it("leaves rows with a name as they are", () => {
  const rows = [{ id: "a", memberName: "Worker", memberNameUnavailable: false, memberNameMissing: false }];
  expect(withMemberWords(rows, (key) => key)).toBe(rows);
});

const limited = () => Object.assign(new Error("Too many file checks."), { privateFileCode: "rate-limited" });
const stale = () => Object.assign(new Error("storage refused"), { privateFileCode: "stale" });
const file = { id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 };

async function openCoordinatorCase(lang, extra = {}, edit = () => {}) {
  const seed = structuredClone(fallbackData.coordinatorDesk);
  edit(seed.cases[0]);
  const api = { loadDesk: vi.fn(async () => structuredClone(seed)), loadCases: vi.fn(async () => ({ cases: seed.cases, nextCursor: null })), ...extra };
  const page = (next) => <LanguageProvider lang={next}><CoordinatorView data={fallbackData} api={api} onNotice={vi.fn()} /></LanguageProvider>;
  const { container, rerender } = render(page(lang));
  fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) }));
  await waitFor(() => expect(container.querySelector(".gq-detail")).not.toBeNull());
  return { api, detail: () => within(container.querySelector(".gq-detail")), change: async () => { await act(async () => { rerender(page(other[lang])); }); } };
}

describe.each(languages)("the hourly limit on file checks (%s)", (lang) => {
  const reason = text(lang, "uploads.rateLimited");
  beforeEach(() => { vi.spyOn(window, "open").mockImplementation(() => ({ location: "", opener: window, close: vi.fn() })); });

  it("is said on the committee member's case files, and the check can be asked for again", async () => {
    const api = { loadCaseFiles: vi.fn(async () => [file]), canWriteCaseFiles: vi.fn(async () => false), openCaseFile: vi.fn().mockRejectedValue(stale()), recheckCaseFile: vi.fn().mockRejectedValue(limited()) };
    render(<LanguageProvider lang={lang}><StewardCaseFiles caseId="c1" actorId="s1" api={api} onChanged={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: `${text(lang, "cases.openDocument")}: ${file.filename}` }));
    fireEvent.click(await screen.findByRole("button", { name: text(lang, "uploads.recheck") }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(reason));
    expect(screen.getByRole("button", { name: text(lang, "uploads.recheck") })).toBeInTheDocument();
  });

  it("is said on the coordinator's case files, also after the language changes", async () => {
    const { detail, change } = await openCoordinatorCase(lang, { openCaseFile: vi.fn().mockRejectedValue(stale()), recheckCaseFile: vi.fn().mockRejectedValue(limited()) }, (item) => { item.files = [file]; });
    fireEvent.click(detail().getByRole("button", { name: `${text(lang, "cases.openDocument")}: ${file.filename}` }));
    fireEvent.click(await detail().findByRole("button", { name: `${text(lang, "uploads.recheck")}: ${file.filename}` }));
    await waitFor(() => expect(detail().getByRole("alert")).toHaveTextContent(reason));
    expect(detail().getByRole("button", { name: `${text(lang, "uploads.recheck")}: ${file.filename}` })).toBeInTheDocument();
    await change();
    expect(detail().getByRole("alert")).toHaveTextContent(text(other[lang], "uploads.rateLimited"));
  });
});

describe.each(languages)("what a form of the coordinator has said (from %s)", (lang) => {
  const logContact = async (detail, now) => {
    fireEvent.change(detail().getByLabelText(text(now, "coordinator.contactWith")), { target: { value: "member" } });
    fireEvent.change(detail().getByLabelText(text(now, "coordinator.contactTime")), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(detail().getByLabelText(text(now, "coordinator.contactSummary")), { target: { value: "Reviewed the deadline" } });
    await act(async () => { fireEvent.click(detail().getByRole("button", { name: text(now, "coordinator.logContact") })); });
  };

  it("a saved note is told in the new language, from the form that can mention people", async () => {
    const { detail, change } = await openCoordinatorCase(lang, { updateCase: vi.fn(), addCaseNote: vi.fn(), logCaseContact: vi.fn(), loadMentionCandidates: vi.fn(async () => []), addCaseNoteWithMentions: vi.fn(async () => ({})) });
    const note = await detail().findByLabelText(text(lang, "caseNotes.staffNoteLabel"));
    fireEvent.change(note, { target: { value: "Call Ana on Monday." } });
    await act(async () => { fireEvent.submit(note.form); });
    expect(await detail().findByText(text(lang, "coordinator.writeSaved"))).toHaveAttribute("role", "status");
    await change();
    expect(detail().getByText(text(other[lang], "coordinator.writeSaved"))).toHaveAttribute("role", "status");
  });

  it("a saved contact is told in the new language", async () => {
    const { detail, change } = await openCoordinatorCase(lang, { updateCase: vi.fn(), logCaseContact: vi.fn(async () => ({})) });
    await logContact(detail, lang);
    expect(await detail().findByText(text(lang, "coordinator.writeSaved"))).toHaveAttribute("role", "status");
    await change();
    expect(detail().getByText(text(other[lang], "coordinator.writeSaved"))).toHaveAttribute("role", "status");
    expect(detail().queryByText(text(lang, "coordinator.writeSaved"))).toBeNull();
  });

  it("an assignment and its form stay, in the new language, without another read of the people", async () => {
    const loadAssignmentCandidates = vi.fn(async () => [{ userId: "s1", fullName: "Sam Okafor", roles: ["steward"] }]);
    const { detail, change } = await openCoordinatorCase(lang, { assignCase: vi.fn(async () => undefined), loadAssignmentCandidates });
    const steward = await detail().findByLabelText(text(lang, "coordinator.assignmentSteward"));
    fireEvent.change(steward, { target: { value: "s1" } });
    fireEvent.click(detail().getByLabelText(text(lang, "coordinator.assignmentConfirm")));
    await act(async () => { fireEvent.click(detail().getByRole("button", { name: text(lang, "coordinator.assignmentSave") })); });
    expect(await detail().findByText(text(lang, "coordinator.assignmentSaved"))).toBeInTheDocument();
    const reads = loadAssignmentCandidates.mock.calls.length;
    await change();
    expect(detail().getByText(text(other[lang], "coordinator.assignmentSaved"))).toBeInTheDocument();
    expect(detail().getByLabelText(text(other[lang], "coordinator.assignmentSteward"))).toBe(steward);
    expect(loadAssignmentCandidates).toHaveBeenCalledTimes(reads);
  });

  it("a refused assignment is told in the new language", async () => {
    const { detail, change } = await openCoordinatorCase(lang, { assignCase: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")), loadAssignmentCandidates: vi.fn(async () => [{ userId: "s1", fullName: "Sam Okafor", roles: ["steward"] }]) });
    fireEvent.change(await detail().findByLabelText(text(lang, "coordinator.assignmentSteward")), { target: { value: "s1" } });
    fireEvent.click(detail().getByLabelText(text(lang, "coordinator.assignmentConfirm")));
    await act(async () => { fireEvent.click(detail().getByRole("button", { name: text(lang, "coordinator.assignmentSave") })); });
    const before = (await detail().findByRole("alert")).textContent;
    await change();
    const after = detail().getByRole("alert").textContent;
    expect(after).not.toBe(before);
    expect(after).not.toBe("");
  });
});
