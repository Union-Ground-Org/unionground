import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseDetailsSummary } from "../src/features/caseIntake/CaseDetailsFields.jsx";
import { loadMemberCaseDetails } from "../src/features/caseIntake/api.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorCaseDialog, CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

// The Grievance coordinator's case window shows the four answers the case was
// opened with, where the Steward's window shows them: above the case facts.
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const copy = (value) => JSON.parse(JSON.stringify(value));
const [first, second] = fallbackData.coordinatorDesk.cases;
const ANSWERS = {
  description: "Sent home without pay.\nNo reason was given.", incidentDate: "2026-10-01",
  remedySought: "Pay for the lost shift", filingStatus: "filed",
};

function renderDesk(api = {}, lang = "en") {
  const desk = { loadDesk: vi.fn(async () => copy(fallbackData.coordinatorDesk)), ...api };
  return render(<LanguageProvider lang={lang}><CoordinatorView data={{ member: { initials: "JP" } }} api={desk} /></LanguageProvider>);
}
const open = async (item, lang = "en") => fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(item, lang) }));
const deferred = () => {
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  return { promise, ...settle };
};

describe("the campaign lead's case window: what the case was opened with", () => {
  it("shows what happened, when, the remedy and the filing status above the case facts", async () => {
    const loadCaseDetails = vi.fn(async () => ANSWERS);
    renderDesk({ loadCaseDetails });
    await open(first);
    const block = await screen.findByRole("region", { name: "Issue details" });
    expect(loadCaseDetails).toHaveBeenCalledExactlyOnceWith(first.id);
    expect([...block.querySelectorAll("dt")].map((term) => [term.textContent, term.nextSibling.textContent])).toEqual([
      ["What happened", ANSWERS.description],
      ["Date it happened", "Oct 1, 2026"],
      ["Remedy sought", "Pay for the lost shift"],
      ["Informal or filed", "Filed with the employer"],
    ]);
    expect(block.compareDocumentPosition(screen.getByText("Issue facts")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows them in Spanish", async () => {
    render(<LanguageProvider lang="es"><CoordinatorCaseDialog item={copy(first)} api={{ loadCaseDetails: async () => ({ ...ANSWERS, filingStatus: "informal", remedySought: null }) }} onClose={() => {}} /></LanguageProvider>);
    const block = await screen.findByRole("region", { name: "Detalles del asunto" });
    expect(within(block).getByText("Informal: no presentado ante el empleador")).toBeInTheDocument();
    expect(within(block).getByText("1 oct 2026")).toBeInTheDocument();
  });

  it("shows them in the case the Case Board opens", async () => {
    render(<LanguageProvider lang="en"><CoordinatorCaseDialog item={copy(first)} api={{ loadCaseDetails: async () => ANSWERS }} onClose={() => {}} /></LanguageProvider>);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Pay for the lost shift")).toBeInTheDocument();
  });

  it.each([
    ["an older case with none of the four", { loadCaseDetails: vi.fn(async () => ({ description: null, incidentDate: null, remedySought: null, filingStatus: null })) }],
    // The row rule refuses the case to this reader (a unit's coordinator): no row, no block.
    ["a case the reader may not read", { loadCaseDetails: vi.fn((id) => loadMemberCaseDetails({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }, id)) }],
    ["a desk without the read", {}],
  ])("shows no empty block for %s", async (_, api) => {
    renderDesk(api);
    await open(first);
    expect(await screen.findByText("Issue facts")).toBeInTheDocument();
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Issue details" })).toBeNull();
    expect(screen.queryByText("Issue details could not be loaded.")).toBeNull();
  });

  it("never shows one case's answers on the other when two are opened quickly", async () => {
    const reads = { [first.id]: deferred(), [second.id]: deferred() };
    renderDesk({ loadCaseDetails: vi.fn((id) => reads[id].promise) });
    await open(first);
    await open(second);
    await act(async () => { reads[second.id].resolve({ ...ANSWERS, description: "The second issue" }); });
    expect(await screen.findByText("The second issue")).toBeInTheDocument();
    await act(async () => { reads[first.id].resolve({ ...ANSWERS, description: "The first issue" }); });
    expect(screen.queryByText("The first issue")).toBeNull();
    expect(screen.getByText("The second issue")).toBeInTheDocument();
  });
});

describe("a failed read of the case details", () => {
  const mount = (loadDetails, caseId = "c1", lang = "en") => <LanguageProvider lang={lang}><CaseDetailsSummary caseId={caseId} loadDetails={loadDetails} /></LanguageProvider>;

  it("says so in the coordinator's window and shows the answers on another try", async () => {
    const loadCaseDetails = vi.fn(async () => ANSWERS).mockRejectedValueOnce(new Error("offline"));
    renderDesk({ loadCaseDetails });
    await open(first);
    const notice = await screen.findByText("Issue details could not be loaded.");
    expect(notice).toHaveAttribute("aria-live", "polite");
    // Other parts of the desk have a Try again of their own.
    const retry = within(notice.parentElement).getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    const block = await screen.findByRole("region", { name: "Issue details" });
    expect(within(block).getByText("Pay for the lost shift")).toBeInTheDocument();
    expect(screen.queryByText("Issue details could not be loaded.")).toBeNull();
    // The pressed button is gone, so the keyboard lands on the block's heading.
    expect(within(block).getByRole("heading", { name: "Issue details" })).toHaveFocus();
  });

  it("reads once per press, keeps the button while it reads and says so when it fails again", async () => {
    const second = deferred();
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(second.promise);
    render(mount(load, "c1", "es"));
    const retry = await screen.findByRole("button", { name: "Intentar de nuevo" });
    retry.focus();
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(load).toHaveBeenCalledTimes(2);
    expect(retry).toHaveAttribute("aria-disabled", "true");
    expect(retry).toHaveFocus();
    expect(screen.queryByText("No se pudieron cargar los detalles del asunto.")).toBeNull();
    await act(async () => { second.reject(new Error("offline")); });
    expect(screen.getByText(SPOKEN)).toHaveTextContent("No se pudieron cargar los detalles del asunto.");
    expect(retry).not.toHaveAttribute("aria-disabled");
    expect(retry).toHaveFocus();
  });

  it("answers another try on a case with nothing recorded, and keeps the notice when nothing can be read", async () => {
    const blank = { description: null, incidentDate: null, remedySought: null, filingStatus: null };
    const { unmount } = render(mount(vi.fn(async () => blank).mockRejectedValueOnce(new Error("offline"))));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findAllByText("Not recorded")).toHaveLength(4);
    unmount();
    const none = vi.fn(async () => null).mockRejectedValueOnce(new Error("offline"));
    render(mount(none));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(none).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Issue details could not be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("treats coming back to a case as a first opening, not as an answer to Try again", async () => {
    const blank = { description: null, incidentDate: null, remedySought: null, filingStatus: null };
    const load = vi.fn((id) => Promise.resolve(id === "c2" ? ANSWERS : blank))
      .mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    const view = render(mount(load));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await screen.findByText("Issue details could not be loaded.");
    view.rerender(mount(load, "c2"));
    expect(await screen.findByText("Pay for the lost shift")).toBeInTheDocument();
    view.rerender(mount(load, "c1"));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(4));
    await act(async () => {});
    expect(screen.queryByText("Not recorded")).toBeNull();
    expect(view.container).toBeEmptyDOMElement();
  });

  it("shows nothing of the first case while the second case's answers are read", async () => {
    const held = deferred();
    const load = vi.fn((id) => (id === "c2" ? held.promise : Promise.resolve(ANSWERS)));
    const view = render(mount(load));
    expect(await screen.findByText("Pay for the lost shift")).toBeInTheDocument();
    view.rerender(mount(load, "c2"));
    expect(view.container).toBeEmptyDOMElement();
    await act(async () => { held.resolve({ ...ANSWERS, remedySought: "The second remedy" }); });
    expect(screen.getByText("The second remedy")).toBeInTheDocument();
  });

  it("leaves another case's notice and focus alone after a switch", async () => {
    const late = deferred();
    const load = vi.fn((id) => (id === "c2" ? Promise.resolve(ANSWERS) : late.promise)).mockRejectedValueOnce(new Error("offline"));
    const view = render(mount(load));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    view.rerender(mount(load, "c2"));
    expect(await screen.findByText("Pay for the lost shift")).toBeInTheDocument();
    await act(async () => { late.reject(new Error("offline")); });
    expect(screen.queryByText("Issue details could not be loaded.")).toBeNull();
    expect(screen.getByRole("heading", { name: "Issue details" })).not.toHaveFocus();
  });
});
