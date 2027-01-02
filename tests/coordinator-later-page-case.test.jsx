// #16739: every save and every change of language reads the Grievance
// coordinator's desk again, and that read holds the first page of cases only.
// A case that is open and stands on a later page used to close at that moment.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t as text } from "../src/lib/i18n.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });

const copy = (value) => JSON.parse(JSON.stringify(value));
const actor = { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
const member = { id: "coordinator-jordan", initials: "JP", chapterId: "ch-1", organizationId: "org-a" };
const seed = copy(fallbackData.coordinatorDesk);
for (const item of seed.cases) item.subjectUserId = `member-${item.id}`;
const later = { ...copy(seed.cases[0]), id: "later-1", reference: "G-LATER", title: "Shift moved without notice", memberName: "Ana Ruiz", subjectUserId: "member-ana" };
const NOTE = "Call Ana on Monday.";
const other = { en: "es", es: "en" };

async function openLater(lang, readCase = async () => copy(later)) {
  window.history.replaceState({}, "", "/m/coordinator/cases");
  const api = {
    loadDesk: vi.fn(async () => ({ ...copy(seed), nextCursor: "page-2" })),
    loadCases: vi.fn(async () => ({ cases: [copy(later)], nextCursor: null })),
    loadCoordinatorCase: vi.fn(readCase), recordAccess: vi.fn(async () => ({ ok: true })),
    updateCase: vi.fn(async () => ({})), addCaseNote: vi.fn(async () => ({})),
    logCaseContact: vi.fn(async () => ({})), recordCaseOutcome: vi.fn(async () => ({})),
  };
  const onNotice = vi.fn();
  const ui = (next) => <LanguageProvider lang={next}><CoordinatorView data={{ member }} api={api} accessActor={actor} onNotice={onNotice} /></LanguageProvider>;
  const { container, rerender } = render(ui(lang));
  const opener = () => screen.queryByRole("button", { name: caseListOpenerName(later) });
  await screen.findAllByRole("button", { name: text(lang, "coordinator.loadMoreCases") });
  for (let press = 0; press < 5 && !opener(); press += 1) {
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: text(lang, "coordinator.loadMoreCases") })[0]); });
  }
  await act(async () => { fireEvent.click(opener()); });
  await waitFor(() => expect(container.querySelector(".gq-detail")).not.toBeNull());
  const detail = () => container.querySelector(".gq-detail");
  const note = within(detail()).getByLabelText(text(lang, "caseNotes.staffNoteLabel"));
  const reason = within(detail()).getByLabelText(text(lang, "coordinator.changeReason"));
  const saveNote = () => act(async () => {
    fireEvent.change(note, { target: { value: NOTE } });
    fireEvent.submit(note.closest("form"));
  });
  return { api, onNotice, opener, detail, note, reason, saveNote, change: (next) => act(async () => { rerender(ui(next)); }) };
}

describe.each(["en", "es"])("an open case from a later page (%s)", (lang) => {

  it("stays open when the language changes", async () => {
    const { api, detail, note, change } = await openLater(lang);
    fireEvent.change(note, { target: { value: NOTE } });
    await change(other[lang]);
    await waitFor(() => expect(api.loadCoordinatorCase).toHaveBeenCalledTimes(1));
    expect(detail()).toContainElement(note);
    expect(note).toHaveValue(NOTE);
  });

  it("says when the case could not be read again, and Try again reads it", async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ...copy(later), memberName: "Worker 41" });
    const { onNotice, detail, note, saveNote } = await openLater(lang, read);
    await saveNote();
    const said = text(lang, "coordinator.caseNotReadAgain");
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(said, expect.objectContaining({ label: text(lang, "app.tryAgain") })));
    expect(detail()).toContainElement(note);
    await act(async () => { onNotice.mock.calls.find(([line]) => line === said)[1].run(); });
    await waitFor(() => expect(within(detail()).getAllByText(/Worker 41/).length).toBeGreaterThan(0));
  });
  it("stays open after a save, with what is typed in its other forms", async () => {
    const { api, detail, note, reason, saveNote, opener } = await openLater(lang, async () => ({ ...copy(later), memberName: "Worker 40" }));
    fireEvent.change(reason, { target: { value: "Typed before" } });
    await saveNote();
    expect(api.addCaseNote).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.loadCoordinatorCase).toHaveBeenCalledWith(later.id));
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
    expect(detail()).toContainElement(note);
    expect(reason).toHaveValue("Typed before");
    expect(screen.getByRole("button", { expanded: true, name: new RegExp(later.title, "u") })).toBeInTheDocument();
    // The row is the one just read, not the one from before the save.
    await waitFor(() => expect(within(detail()).getAllByText(/Worker 40/).length).toBeGreaterThan(0));
  });
});

it.each([["is closed by now", async () => ({ ...copy(later), status: "resolved" })], ["may not be opened any more", async () => null]])(
  "leaves the queue when it %s", async (_name, read) => {
    const { opener, detail, saveNote } = await openLater("en", read);
    await saveNote();
    await waitFor(() => expect(opener()).toBeNull());
    expect(detail()).toBeNull();
  });

it("ignores the answer to an earlier read of the issue", async () => {
  const answers = [];
  const { api, detail, saveNote } = await openLater("en", () => new Promise((resolve) => { answers.push(resolve); }));
  await saveNote();
  await waitFor(() => expect(answers).toHaveLength(1));
  await saveNote();
  await waitFor(() => expect(answers).toHaveLength(2));
  await act(async () => { answers[1]({ ...copy(later), memberName: "Worker 52" }); });
  await act(async () => { answers[0]({ ...copy(later), title: "Title 51" }); });
  expect(within(detail()).getAllByText(/Worker 52/).length).toBeGreaterThan(0);
  expect(within(detail()).queryByText(/Title 51/)).toBeNull();
  expect(api.loadDesk).toHaveBeenCalledTimes(3);
});

it("reads no single case while the open one is on the page just read", async () => {
  const { api, detail } = await openLater("en");
  const [first] = seed.cases;
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: caseListOpenerName(first) })); });
  await waitFor(() => expect(within(detail()).getByLabelText("Issue note")).toBeInTheDocument());
  await act(async () => {
    fireEvent.change(within(detail()).getByLabelText("Issue note"), { target: { value: NOTE } });
    fireEvent.submit(within(detail()).getByLabelText("Issue note").closest("form"));
  });
  await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
  expect(api.loadCoordinatorCase).not.toHaveBeenCalled();
});
