import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";

const rows = [
  { id: "case-1", reference: "GRV-1", title: "Schedule issue", status: "active", case_type: "Scheduling", step: "Intake", is_restricted: false, member: { full_name: "Member Active" } },
  { id: "case-2", reference: "GRV-2", title: "Safety issue", status: "resolved", case_type: "Safety", step: "Closed", is_restricted: false, member: { full_name: "Member Resolved" } },
  { id: "case-3", reference: "GRV-3", title: "Private issue", status: "active", case_type: "Discipline", step: "Intake", is_restricted: true, member: { full_name: "Member Restricted" } },
  { id: "case-4", reference: "GRV-4", title: "Legacy issue", status: "escalated_legacy", case_type: "Pay", step: "Intake", is_restricted: false, member: { full_name: "Member Unknown" } },
];

function chipFor(name) {
  return screen.getByText(name).closest(".cwk-row").querySelector(".cwk-chip");
}

describe("casework hub history status chip", () => {
  for (const [lang, heading, expected] of [
    ["en", "Advanced issue operations", { active: "Active", resolved: "Resolved", restricted: "Restricted", unknown: "Status unavailable" }],
    ["es", "Operaciones avanzadas de asuntos", { active: "Activo", resolved: "Resuelto", restricted: "Restringido", unknown: "Estado no disponible" }],
  ]) {
    it(`shows a singular localized status label, never the raw token (${lang})`, async () => {
      const api = {
        loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], drafts: [], patterns: [] }),
        loadCaseworkHistory: vi.fn().mockResolvedValue({ rows, total: rows.length, page: 0, pageSize: 50 }),
        bulkUpdateCases: vi.fn(),
      };
      render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} /></LanguageProvider>);
      expect(await screen.findByText("Member Active")).toBeInTheDocument();
      expect(chipFor("Member Active")).toHaveTextContent(new RegExp(`^${expected.active}$`));
      expect(chipFor("Member Resolved")).toHaveTextContent(new RegExp(`^${expected.resolved}$`));
      expect(chipFor("Member Restricted")).toHaveTextContent(new RegExp(`^${expected.restricted}$`));
      expect(chipFor("Member Unknown")).toHaveTextContent(new RegExp(`^${expected.unknown}$`));
      const history = screen.getByRole("heading", { name: heading }).closest("article");
      expect(within(history).queryByText(/^(active|resolved|escalated_legacy)$/)).toBeNull();
    });
  }
});

// BUG-UNIONGROUND-WEB-CASEWORK-HUB-RENDERS-EVERY-FORM-OPEN-20261002: the hub
// drew every bargaining workspace with every form open (about 95,000px on
// desktop with 50 workspaces), and the intake and case-search tools sat below
// all of it. Tables are now compact rows that open one at a time, ten to a
// page, under a tool index; typing survives collapsing and paging.
const fiftyWorkspaces = Array.from({ length: 50 }, (_, index) => ({
  id: `ws-${index + 1}`, title: `Table ${String(index + 1).padStart(2, "0")}`, status: index === 0 ? "live" : "planning", starts_at: null,
  proposals: [{ id: `p-${index + 1}`, side: "union", title: `Proposal ${index + 1}`, body: "Initial language for the table.", status: "proposed", response_due_at: new Date(Date.now() - 3600000).toISOString() }],
  events: [],
}));

function hubApi(overrides = {}) {
  return {
    loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: fiftyWorkspaces, drafts: [], patterns: [] }),
    loadCaseworkHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, page: 0, pageSize: 50 }),
    setBargainingStatus: vi.fn().mockResolvedValue({}), transitionBargainingProposal: vi.fn().mockResolvedValue({}),
    addBargainingProposal: vi.fn().mockResolvedValue({}), addBargainingEvent: vi.fn().mockResolvedValue({}),
    createBargainingWorkspace: vi.fn().mockResolvedValue({}), saveIntakeDraft: vi.fn().mockResolvedValue({ id: "d", revision: 1, updated_at: new Date().toISOString() }),
    bulkUpdateCases: vi.fn(),
    ...overrides,
  };
}

// The app keeps typed words for the whole page (#15831).
function Kept({ children }) { return <KeptDraftsProvider keeper={useKeeper("one")}>{children}</KeptDraftsProvider>; }
async function renderHub(api = hubApi(), lang = "en") {
  const view = render(<LanguageProvider lang={lang}><Kept><CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} /></Kept></LanguageProvider>);
  await screen.findByRole("heading", { name: lang === "es" ? "Negociación" : "Bargaining" });
  return { api, view, bargaining: screen.getByRole("heading", { name: lang === "es" ? "Negociación" : "Bargaining" }).closest("article") };
}

describe("Casework Hub chapter clock", () => {
  it.each([
    ["en", /Nov 19/],
    ["es", /19 nov/],
  ])("keeps the chapter date and time on bargaining and draft timestamps (%s)", async (lang, date) => {
    const zones = normalizeGroupTimeZones({
      released: true,
      organization: { timeZone: "Europe/Berlin" },
      chapters: [{ chapterId: "ch-1", timeZone: "America/Los_Angeles" }],
    });
    const workspace = {
      id: "ws-local", title: "Chapter agreement", status: "live", starts_at: "2026-11-20T05:30:00Z",
      proposals: [], events: [{ id: "e-local", event_type: "note", body: "Confirmed agenda", created_at: "2026-11-20T05:40:00Z" }],
    };
    const drafts = [{ id: "d-local", revision: 1, payload: { title: "Draft" }, updated_at: "2026-11-20T05:50:00Z" }];
    const api = hubApi({ loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [workspace], drafts, patterns: [] }) });
    render(<LanguageProvider lang={lang}>
      <GroupTimeZonesProvider value={{ zones }}>
        <CaseworkHubPanel chapterId="ch-1" api={api} />
      </GroupTimeZonesProvider>
    </LanguageProvider>);
    for (const minute of ["30", "40", "50"]) {
      expect(await screen.findByText(new RegExp(`${date.source}.*9:${minute}.*PST$`))).toBeVisible();
    }
    expect(api.saveIntakeDraft).not.toHaveBeenCalled();
  });
});

describe("Issue work hub unavailable labels", () => {
  it.each([
    ["en", "Unavailable"],
    ["es", "No disponible"],
  ])("does not show unfamiliar workspace, proposal, or pattern values in %s", async (lang, unavailable) => {
    const workspace = {
      ...fiftyWorkspaces[0],
      status: "new_workspace_state",
      proposals: [{ ...fiftyWorkspaces[0].proposals[0], side: "another_party" }],
    };
    const patterns = [{ id: "pattern-1", subject_label: "Schedule changes", report_count: 2, status: "new_review_state" }];
    const api = hubApi({
      scanRetaliationPatterns: vi.fn(),
      loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [workspace], drafts: [], patterns }),
    });
    const { bargaining } = await renderHub(api, lang);
    const patternRow = screen.getByText("Schedule changes", { exact: false }).closest("p");
    expect(screen.getByText(workspace.title).closest("p")).toHaveTextContent(unavailable);
    expect(within(bargaining).getByText(workspace.proposals[0].title).closest("p")).toHaveTextContent(unavailable);
    expect(patternRow).toHaveTextContent(unavailable);
    expect(bargaining).not.toHaveTextContent(/new[ _]workspace[ _]state|another[ _]party/);
    expect(patternRow).not.toHaveTextContent(/new[ _]review[ _]state/);
  });
});

describe("Issue work hub bargaining timeline window", () => {
  it.each([
    ["en", "Live timeline update", "Timelines show up to 300 of the newest updates across the workspaces shown here.", "No updates for this workspace in the recent results."],
    ["es", "Actualización en vivo", "Las cronologías muestran hasta 300 de las novedades más recientes entre los espacios que aparecen aquí.", "No hay novedades de este espacio en los resultados recientes."],
  ])("explains the shared limit even when this workspace has no recent results (%s)", async (lang, heading, limit, empty) => {
    const { bargaining } = await renderHub(hubApi({
      loadCaseworkHub: vi.fn().mockResolvedValue({
        workspaces: [fiftyWorkspaces[0]],
        drafts: [], bargainingEventLimit: 300, bargainingEventsAtLimit: true,
      }),
    }), lang);
    const workspace = within(bargaining);
    expect(workspace.getByRole("heading", { name: heading })).toBeVisible();
    expect(workspace.getByRole("status")).toHaveTextContent(limit);
    expect(workspace.getByText(empty)).toBeVisible();
  });

  it("keeps the ordinary empty state when the shared window has room", async () => {
    const { bargaining } = await renderHub(hubApi({
      loadCaseworkHub: vi.fn().mockResolvedValue({
        workspaces: [fiftyWorkspaces[0]],
        drafts: [], bargainingEventLimit: 300, bargainingEventsAtLimit: false,
      }),
    }));
    expect(within(bargaining).getByText("No live updates yet.")).toBeVisible();
  });
});

const workspaceSection = (title) => screen.getByText(title).closest("section");
const toggleFor = (title) => within(workspaceSection(title)).getByRole("button", { name: /workspace$/ });
const shownTitles = (bargaining) => [...bargaining.querySelectorAll("section.cwk-hub-workspace strong[id]")].map((node) => node.textContent);

describe("casework hub with many bargaining workspaces", () => {
  it.each([
    ["en", "Proposal status", "Live timeline update", "Next", "Previous", "Showing 11–13 of 13"],
    ["es", "Estado de propuesta", "Actualización en vivo", "Siguiente", "Anterior", "Mostrando 11–13 de 13"],
  ])("bounds the proposal forms and timeline of an open workspace independently (%s)", async (lang, proposalsLabel, timelineLabel, next, previous, range) => {
    const table = fiftyWorkspaces[0];
    const proposals = Array.from({ length: 13 }, (_, index) => ({
      ...table.proposals[0], id: `p-${index + 1}`, title: `Bargaining item ${index + 1}`,
    }));
    const events = Array.from({ length: 13 }, (_, index) => ({
      id: `e-${index + 1}`, event_type: "proposal_status", body: `Timeline note ${index + 1}`, created_at: "2026-08-28T15:00:00Z",
    }));
    await renderHub(hubApi({ loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [{ ...table, proposals, events }], drafts: [], patterns: [] }) }), lang);
    const tableContent = within(workspaceSection("Table 01"));
    expect(tableContent.queryByText("Bargaining item 11")).not.toBeInTheDocument();
    expect(tableContent.queryByText("Timeline note 11")).not.toBeInTheDocument();
    const proposalPager = within(tableContent.getByRole("navigation", { name: proposalsLabel }));
    const timelinePager = within(tableContent.getByRole("navigation", { name: timelineLabel }));
    fireEvent.change(tableContent.getAllByLabelText(proposalsLabel)[0], { target: { value: "countered" } });

    fireEvent.click(proposalPager.getByRole("button", { name: next }));
    expect(tableContent.getByText("Bargaining item 13")).toBeInTheDocument();
    expect(tableContent.queryByText("Bargaining item 1")).not.toBeInTheDocument();
    expect(proposalPager.getByText(range)).toBeInTheDocument();
    expect(tableContent.getByText("Timeline note 1")).toBeInTheDocument();
    fireEvent.click(timelinePager.getByRole("button", { name: next }));
    expect(tableContent.getByText("Timeline note 13")).toBeInTheDocument();
    expect(tableContent.queryByText("Timeline note 1")).not.toBeInTheDocument();
    expect(timelinePager.getByText(range)).toBeInTheDocument();
    fireEvent.click(proposalPager.getByRole("button", { name: previous }));
    expect(tableContent.getAllByLabelText(proposalsLabel)[0]).toHaveValue("countered");
    expect(tableContent.getByText("Timeline note 13")).toBeInTheDocument();
  });

  it("renders a bounded page of compact rows with at most one workspace's forms open", async () => {
    const { bargaining } = await renderHub();
    expect(shownTitles(bargaining)).toHaveLength(10);
    expect(within(bargaining).getByText("Showing 1–10 of 50 workspaces")).toBeInTheDocument();
    expect(within(bargaining).queryAllByLabelText("Session status")).toHaveLength(0);
    expect(within(workspaceSection("Table 01")).getByText("1 proposal · 1 overdue")).toBeInTheDocument();
    fireEvent.click(toggleFor("Table 03"));
    expect(toggleFor("Table 03")).toHaveAttribute("aria-expanded", "true");
    expect(within(bargaining).getAllByLabelText("Session status")).toHaveLength(1);
    expect(within(workspaceSection("Table 03")).getByLabelText("Session status")).toBeInTheDocument();
    fireEvent.click(toggleFor("Table 05"));
    expect(within(bargaining).getAllByLabelText("Session status")).toHaveLength(1);
    expect(within(workspaceSection("Table 05")).getByLabelText("Session status")).toBeInTheDocument();
    expect(toggleFor("Table 03")).toHaveAttribute("aria-expanded", "false");
    expect(within(bargaining).getAllByRole("heading", { name: "New proposal" })).toHaveLength(1);
  });

  it("indexes every tool before the first workspace and moves focus to the one chosen", async () => {
    await renderHub();
    const index = screen.getByRole("navigation", { name: "Jump to a tool" });
    expect(index).toHaveClass("workspace-subpages");
    const links = within(index).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Bargaining", "Intake draft autosave", "Advanced issue operations"]);
    const firstWorkspace = workspaceSection("Table 01");
    for (const link of links) expect(link.compareDocumentPosition(firstWorkspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(index).getByRole("link", { name: "Intake draft autosave" }));
    expect(screen.getByRole("heading", { name: "Intake draft autosave" }).closest("article")).toHaveFocus();
    fireEvent.click(within(index).getByRole("link", { name: "Advanced issue operations" }));
    expect(screen.getByRole("heading", { name: "Advanced issue operations" }).closest("article")).toHaveFocus();
  });

  it("reaches every workspace through the pager and puts focus on the new page's range", async () => {
    const { bargaining } = await renderHub();
    const seen = new Set(shownTitles(bargaining));
    const previous = within(bargaining).getByRole("button", { name: "Previous" });
    expect(previous).toHaveAttribute("aria-disabled", "true");
    for (let page = 2; page <= 5; page += 1) {
      fireEvent.click(within(bargaining).getByRole("button", { name: "Next" }));
      const range = within(bargaining).getByText(`Showing ${(page - 1) * 10 + 1}–${page * 10} of 50 workspaces`).closest("p");
      await waitFor(() => expect(range).toHaveFocus());
      for (const title of shownTitles(bargaining)) seen.add(title);
    }
    expect(seen.size).toBe(50);
    expect(within(bargaining).getByRole("button", { name: "Next" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(bargaining).getByRole("button", { name: "Previous" }));
    expect(within(bargaining).getByText("Showing 31–40 of 50 workspaces")).toBeInTheDocument();
  });

  it("keeps unsaved typing through collapse, another workspace and paging, and drops it after a save", async () => {
    const { api, bargaining } = await renderHub();
    fireEvent.click(toggleFor("Table 02"));
    const section = () => workspaceSection("Table 02");
    fireEvent.change(within(section()).getByLabelText("Proposal title"), { target: { value: "Article 9 overtime" } });
    fireEvent.change(within(section()).getByLabelText("Live timeline update"), { target: { value: "Caucus ran long" } });
    fireEvent.change(within(section()).getAllByLabelText("Proposal status")[0], { target: { value: "countered" } });

    fireEvent.click(toggleFor("Table 02"));
    expect(within(section()).queryByLabelText("Proposal title")).toBeNull();
    fireEvent.click(toggleFor("Table 04"));
    fireEvent.click(within(bargaining).getByRole("button", { name: "Next" }));
    fireEvent.click(within(bargaining).getByRole("button", { name: "Previous" }));
    fireEvent.click(toggleFor("Table 02"));
    expect(within(section()).getByLabelText("Proposal title")).toHaveValue("Article 9 overtime");
    expect(within(section()).getByLabelText("Live timeline update")).toHaveValue("Caucus ran long");
    expect(within(section()).getAllByLabelText("Proposal status")[0]).toHaveValue("countered");

    fireEvent.change(within(section()).getByLabelText("Team pulse"), { target: { value: "watch" } });
    fireEvent.click(within(section()).getByRole("button", { name: "Add update" }));
    await waitFor(() => expect(api.addBargainingEvent).toHaveBeenCalledWith("ws-2", "pulse", "Caucus ran long", "watch"));
    await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(2));
    fireEvent.click(toggleFor("Table 02"));
    fireEvent.click(toggleFor("Table 02"));
    expect(within(section()).getByLabelText("Live timeline update")).toHaveValue("");
    // The proposal draft was not saved, so it is still there.
    expect(within(section()).getByLabelText("Proposal title")).toHaveValue("Article 9 overtime");
  });

  it("keeps the typing when the save is refused", async () => {
    const api = hubApi({ addBargainingEvent: vi.fn().mockRejectedValue(new Error("offline")) });
    await renderHub(api);
    fireEvent.click(toggleFor("Table 06"));
    const section = () => workspaceSection("Table 06");
    fireEvent.change(within(section()).getByLabelText("Live timeline update"), { target: { value: "Management walked out" } });
    fireEvent.click(within(section()).getByRole("button", { name: "Add update" }));
    await waitFor(() => expect(api.addBargainingEvent).toHaveBeenCalled());
    fireEvent.click(toggleFor("Table 06"));
    fireEvent.click(toggleFor("Table 06"));
    expect(within(section()).getByLabelText("Live timeline update")).toHaveValue("Management walked out");
  });

  it("keeps a campaign's only workspace open with no toggle", async () => {
    await renderHub(hubApi({ loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [fiftyWorkspaces[0]], drafts: [], patterns: [] }) }));
    expect(within(workspaceSection("Table 01")).getByLabelText("Session status")).toBeInTheDocument();
    expect(within(workspaceSection("Table 01")).queryByRole("button", { name: /workspace$/ })).toBeNull();
    expect(screen.queryByText(/^Showing .* workspaces$/)).toBeNull();
  });

  it("pins 48px targets for the index, the row toggles and the pager", () => {
    const css = readFileSync(resolve(process.cwd(), "src/components/caseworkHubPanel.css"), "utf8").replace(/\s+/g, " ");
    const sharedTabs = readFileSync(resolve(process.cwd(), "src/components/routedTabs.css"), "utf8");
    expect(sharedTabs).toMatch(/\.workspace-subpages\s*>\s*a\s*\{[^}]*\bmin-height:\s*48px\b/);
    expect(css).toContain(".cwk-hub-toggle, .cwk-hub-pager .cwk-btn { min-height: 48px; }");
  });
});

// BUG-UNIONGROUND-WEB-CASEWORK-HUB-TIMELINE-RAW-EVENT-TYPES-20261002, a
// recurrence of UX-UG-CASEWORK-PANEL-CHIPS-EXPOSE-RAW-ENUMS-20260920: a
// timeline update with no pulse printed its stored event_type (shown in caps
// as SESSION_STATUS). Chips now carry a localized label, with the stored code
// kept in the chip's title for operators.
describe("casework hub timeline chips", () => {
  const events = [
    { id: "e-1", event_type: "session_status", pulse: null, body: "planning → live", created_at: "2026-08-28T15:00:00Z" },
    { id: "e-2", event_type: "proposal_status", pulse: null, body: "Proposal created as draft", created_at: "2026-08-28T15:05:00Z" },
    { id: "e-3", event_type: "pulse", pulse: "urgent", body: "planning → live", created_at: "2026-08-28T15:10:00Z" },
    { id: "e-4", event_type: "retired_kind", pulse: null, body: "Older row", created_at: "2026-08-28T15:15:00Z" },
    { id: "e-5", event_type: "proposal_status", pulse: null, body: "draft → proposed", created_at: "2026-08-28T15:20:00Z" },
  ];
  const workspace = { id: "ws-1", title: "2027 bargaining", status: "live", starts_at: null, proposals: [], events };
  for (const [lang, labels, bodies] of [
    ["en", ["Session change", "Proposal change", "Urgent", "Update", "Proposal change"], ["Planning → Live", "Draft proposal created.", "planning → live", "Older row", "Draft → Proposed"]],
    ["es", ["Cambio de sesión", "Cambio de propuesta", "Urgente", "Actualización", "Cambio de propuesta"], ["Planificación → En vivo", "Se creó un borrador de la propuesta.", "planning → live", "Older row", "Borrador → Presentada"]],
  ]) {
    it(`translates recorded changes in ${lang} and keeps staff updates as written`, async () => {
      const api = { loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [workspace], drafts: [], patterns: [] }) };
      render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} /></LanguageProvider>);
      const chips = await waitFor(() => bodies.map((body) => screen.getByText(body).closest("p").querySelector(".cwk-chip")));
      expect(chips.map((chip) => chip.textContent)).toEqual(labels);
      expect(chips.map((chip) => chip.getAttribute("title"))).toEqual(["session_status", "proposal_status", "pulse · urgent", "retired_kind", "proposal_status"]);
      for (const [index, chip] of chips.entries()) {
        const event = events[index];
        expect(chip.textContent).not.toBe(event.pulse || event.event_type);
        expect(chip.textContent).not.toMatch(/session_status|proposal_status|retired_kind|session status|proposal status|retired kind/i);
      }
    });
  }
});

it.each(["en", "es"])("preserves invalid bargaining text and explains each trimmed boundary before sending (%s)", async lang => {
  const api = hubApi({ loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [fiftyWorkspaces[0]], drafts: [], patterns: [] }) });
  const { bargaining } = await renderHub(api, lang);
  const title = within(bargaining).getByLabelText(lang === "es" ? "Título de la propuesta" : "Proposal title");
  const body = within(bargaining).getByLabelText(lang === "es" ? "Texto de la propuesta" : "Proposal text");
  expect(title).toHaveAccessibleDescription(lang === "es" ? /3 a 200 caracteres/ : /3 to 200 characters/);
  expect(body).toHaveAccessibleDescription(lang === "es" ? /8 a 20000 caracteres/ : /8 to 20000 characters/);
  const submit = () => fireEvent.submit(title.form);
  fireEvent.change(title, { target: { value: "  A😀  " } });
  expect(title).toHaveAccessibleDescription(/2\/200/);
  expect(title).not.toHaveAttribute("aria-invalid");
  fireEvent.blur(title);
  expect(title).toHaveAttribute("aria-invalid", "true");
  submit();
  expect(title).toHaveFocus();
  expect(within(bargaining).getByRole("alert")).toHaveTextContent(title.labels[0].textContent);
  fireEvent.change(title, { target: { value: " ABC " } });
  expect(title).not.toHaveAttribute("aria-invalid");
  for (const text of ["1234567", "x".repeat(20001)]) {
    fireEvent.change(body, { target: { value: text } });
    submit();
    expect(body).toHaveFocus();
    expect(body).toHaveValue(text);
    expect(api.addBargainingProposal).not.toHaveBeenCalled();
  }
  fireEvent.change(body, { target: { value: "12345678" } });
  submit();
  await waitFor(() => expect(api.addBargainingProposal).toHaveBeenCalledWith("ws-1", expect.objectContaining({ title: "ABC", body: "12345678" })));
});

it("a late save cannot erase the next update written after reopening", async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const api = hubApi({ addBargainingEvent: vi.fn(() => pending) });
  await renderHub(api);
  const toggle = () => fireEvent.click(toggleFor("Table 06"));
  toggle();
  const field = () => within(workspaceSection("Table 06")).getByLabelText("Live timeline update");
  fireEvent.change(field(), { target: { value: "First" } });
  fireEvent.submit(field().form);
  toggle();
  toggle();
  expect(field()).toHaveAccessibleDescription(/5\/4000/);
  fireEvent.change(field(), { target: { value: "Next" } });
  finish();
  await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(2));
  toggle();
  toggle();
  expect(field()).toHaveValue("Next");
});

it.each([
  ["Session status", "paused", "setBargainingStatus"],
  ["Proposal status", "accepted", "transitionBargainingProposal"],
])("keeps the saved %s selected after reloading the hub", async (label, next, method) => {
  const workspace = fiftyWorkspaces[0];
  const saved = label === "Session status"
    ? { ...workspace, status: next }
    : { ...workspace, proposals: [{ ...workspace.proposals[0], status: next }] };
  const response = row => ({ workspaces: [row], drafts: [], patterns: [] });
  const api = hubApi({ loadCaseworkHub: vi.fn()
    .mockResolvedValueOnce(response(workspace))
    .mockResolvedValue(response(saved)) });
  const { bargaining } = await renderHub(api);
  const field = () => within(bargaining).getByLabelText(label);
  const title = within(bargaining).getByLabelText("Proposal title");
  fireEvent.change(title, { target: { value: "Unsent proposal" } });
  fireEvent.change(field(), { target: { value: next } });
  fireEvent.submit(field().form);
  await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(2));
  expect(api[method]).toHaveBeenCalledOnce();
  expect(field()).toHaveValue(next);
  expect(title).toHaveValue("Unsent proposal");
});

