// #15812: a save on a staff desk reads the desk again. When that read only
// fails, the open case and what is typed in it stay under a notice with Try
// again; an answer that ends the person's access still takes them away.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { keepReadCaseload } from "../src/lib/keepReadCaseload.js";
import { loadCoordinatorCases, loadCoordinatorDesk, loadStewardDesk } from "../src/lib/memberApi.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// The Case Board's window is stood in for by one field and one save.
vi.mock("../src/views/StewardView.jsx", () => ({
  StewardCaseDialog: ({ item, onChanged }) => <div role="dialog" aria-label={item.reference}><textarea aria-label="note" /><button type="button" onClick={onChanged}>Save</button></div>,
}));
vi.mock("../src/views/CoordinatorView.jsx", async (importOriginal) => ({
  ...(await importOriginal()),
  CoordinatorCaseDialog: ({ item, afterWrite }) => <div role="dialog" aria-label={item.reference}><textarea aria-label="note" /><button type="button" onClick={afterWrite}>Save</button></div>,
}));

const NOTE = "Management will send the staffing sheets on Monday.";
const renataCase = /Renata Cole G-2418/;
// Every desk below is read by its own loader. Only the server is a double.
const NO_ANSWER = { data: null, status: 500, error: { code: "XX000", message: "server trouble" } };
const DROPPED = { data: null, status: 0, error: { code: "", message: "TypeError: Failed to fetch" } };
const REFUSED = { data: null, status: 403, error: { code: "42501", message: "permission denied" } };
const NO_CODE = { data: null, status: 401, error: { message: "Unauthorized" } };
const caseRow = (id, reference) => ({ id, user_id: "m1", chapter_id: null, reference, title: "Shift change", case_type: "Grievance", articles: "", step: "Step 1", status: "active", deadline: null, updated_at: "2026-12-01T12:00:00Z" });
const good = (...cases) => ({ data: cases, status: 200, error: null });
const GOOD = good(caseRow("c1", "GR-1"));

// A table read that answers with `data` whatever is asked of it.
const answers = (data) => {
  const chain = new Proxy({}, { get: (_target, key) => (key === "then" ? (resolve, reject) => Promise.resolve({ data, error: null }).then(resolve, reject) : () => chain) });
  return chain;
};
const next = (list) => (list.length > 1 ? list.shift() : list[0]);

function coordinatorApi(queue) {
  const client = {
    from: (table) => answers(table === "member_profiles" ? [{ id: "m1", full_name: "Renata Cole", initials: "RC" }] : []),
    rpc: async (name) => (name === "list_coordinator_cases" ? next(queue) : { data: name === "get_coordinator_kpis" ? {} : [], error: null }),
  };
  return {
    loadDesk: vi.fn((options) => loadCoordinatorDesk(client, "en", options)),
    loadCases: vi.fn((options) => loadCoordinatorCases(client, options)),
  };
}

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });

function coordinator(api, lang) {
  const path = "/m/coordinator/cases/queue";
  window.history.replaceState({}, "", path);
  return <LanguageProvider lang={lang}>
    <WorkspacePages view="coordinator" hat="coordinator" location={path} navigate={vi.fn()}>
      <CoordinatorView data={fallbackData} api={api} />
    </WorkspacePages>
  </LanguageProvider>;
}

describe.each(["en", "es"])("the campaign lead's queue, language=%s", (lang) => {
  const copy = catalogue[lang];
  async function openCase(failure) {
    const queue = good(caseRow("c1", "G-2418"));
    const api = {
      ...coordinatorApi([queue, failure, queue]),
      updateCase: vi.fn().mockResolvedValue({}), addCaseNote: vi.fn().mockResolvedValue({}),
      logCaseContact: vi.fn().mockResolvedValue({}), recordCaseOutcome: vi.fn(),
    };
    const { container } = render(coordinator(api, lang));
    fireEvent.click(await screen.findByRole("button", { name: renataCase }));
    const detail = container.querySelector(".gq-detail");
    const note = within(detail).getByLabelText(copy["caseNotes.staffNoteLabel"]);
    fireEvent.change(note, { target: { value: NOTE } });
    // Another form of the same case is saved while the note waits.
    fireEvent.change(within(detail).getByLabelText(copy["coordinator.contactWith"]), { target: { value: "management" } });
    fireEvent.change(within(detail).getByLabelText(copy["coordinator.contactTime"]), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(detail).getByLabelText(copy["coordinator.contactSummary"]), { target: { value: "Reviewed the deadline" } });
    fireEvent.click(within(detail).getByRole("button", { name: copy["coordinator.logContact"] }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    return { api, note };
  }

  it.each([["a server error", NO_ANSWER], ["a dropped connection", DROPPED]])("keeps the open case and the typed note through %s on the reread", async (_name, kind) => {
    const { api, note } = await openCase(kind);
    const notice = await screen.findByText(copy["toast.reloadFailed"]);
    expect(notice).toHaveAttribute("role", "alert");
    expect(note.isConnected).toBe(true);
    expect(note).toHaveValue(NOTE);
    fireEvent.click(within(notice.parentElement).getByRole("button", { name: copy["app.tryAgain"] }));
    await waitFor(() => expect(screen.queryByText(copy["toast.reloadFailed"])).not.toBeInTheDocument());
    expect(api.loadDesk).toHaveBeenCalledTimes(3);
    expect(note.isConnected).toBe(true);
    expect(note).toHaveValue(NOTE);
  });

  // #16739: the desk used to start over in the new language, without the case.
  it("keeps the open case and the typed note when the language changes", async () => {
    const api = { ...coordinatorApi([good(caseRow("c1", "G-2418"))]), updateCase: vi.fn(), addCaseNote: vi.fn() };
    const { container, rerender } = render(coordinator(api, lang));
    fireEvent.click(await screen.findByRole("button", { name: renataCase }));
    const note = within(container.querySelector(".gq-detail")).getByLabelText(copy["caseNotes.staffNoteLabel"]);
    fireEvent.change(note, { target: { value: NOTE } });
    const other = lang === "en" ? "es" : "en";
    rerender(coordinator(api, other));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText(catalogue[other]["caseNotes.staffNoteLabel"])).toBe(note);
    expect(note).toHaveValue(NOTE);
    expect(screen.getByRole("button", { name: renataCase })).toHaveAttribute("aria-expanded", "true");
  });

  it.each([["the database's refusal", REFUSED], ["a 401 with no code", NO_CODE]])("closes the queue on %s", async (_name, kind) => {
    const { note } = await openCase(kind);
    expect(await screen.findByText(copy["app.loadFailed"])).toBeInTheDocument();
    expect(note.isConnected).toBe(false);
    expect(screen.queryByRole("button", { name: renataCase })).not.toBeInTheDocument();
  });
});

it("a first load that fails still shows no queue", async () => {
  render(coordinator({ loadDesk: coordinatorApi([NO_ANSWER]).loadDesk }, "en"));
  expect(await screen.findByText(catalogue.en["app.loadFailed"])).toBeInTheDocument();
  expect(screen.queryByText(catalogue.en["toast.reloadFailed"])).not.toBeInTheDocument();
});

// The Steward's loader answers an outage with an unavailable caseload and never
// throws for it. `windows` answers the desk's first read, `pages` a later page.
function stewardClient(windows, pages = [good()]) {
  let answer = null;
  let refresh = true;
  return {
    startRead: () => { refresh = true; },
    auth: { getSession: async () => ({ data: { session: { user: { id: "s1" } } } }) },
    from: (table) => {
      if (table !== "member_cases") return answers([]);
      let status = null;
      let page = false;
      const chain = new Proxy({}, { get: (_target, key) => {
        if (key === "then") {
          if (page) return (resolve, reject) => Promise.resolve(next(pages)).then(resolve, reject);
          if (refresh) { answer = next(windows); refresh = false; }
          const result = answer.error || status === "active" ? answer : good();
          return (resolve, reject) => Promise.resolve(result).then(resolve, reject);
        }
        return (name, value) => { if (key === "eq" && name === "status") status = value; if (key === "range") page = true; return chain; };
      } });
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

function stewardReads(...windows) {
  const client = stewardClient(windows);
  return vi.fn((options) => { client.startRead(); return loadStewardDesk(client, options); });
}

it("a Steward's caseload that was refused stays away until a good read", async () => {
  const loadDesk = stewardReads(GOOD, NO_ANSWER, REFUSED, NO_ANSWER, GOOD);
  const seen = [];
  let desk = null;
  for (let read = 0; read < 5; read += 1) {
    desk = keepReadCaseload(desk, await loadDesk({ caseloadOnly: true }));
    seen.push([desk.caseload.length, desk.caseloadUnavailable, desk.caseloadNotReadAgain === true]);
  }
  expect(seen).toEqual([[1, false, false], [1, false, true], [0, true, false], [0, true, false], [1, false, false]]);
});
