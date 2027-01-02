// UX-UNIONGROUND-COORDINATOR-NEXT-ACTIONS-SPAN-THE-ORGANIZATION-WHILE-THE-QUEUE-SHOWS-ONE-CHAPTER-20261124
// (#9794): under an organization-level coordinator grant the server reads the
// Coordinator's next actions across every chapter, while the Case queue,
// deadlines and funnel on the same page read the open chapter. The demo's
// "What to do next" listed three other chapters' Step 2 cases beside a funnel
// with no Step 2, and "Open case" on one of them did nothing. The panel now
// says what it covers, and an item outside the loaded queue says why it does
// not open.
import { createDeskPrefetch } from "../src/lib/deskPrefetch.js";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NextActionsPanel } from "../src/features/caseSignals/CaseSignals.jsx";
import { COORDINATOR_ACTIONABLE_READY_MARK, COORDINATOR_KPI_READY_MARK, CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const SCOPE_EN = "This list looks for next actions on issues you can access across the organization. Active issues and Upcoming deadlines include issues from the campaigns covered by your issue queue, plus issues shared with you.";
const SCOPE_ES = "Esta lista busca las próximas acciones en los asuntos que puedes consultar en toda la organización. Asuntos activos y Próximos plazos incluyen asuntos de las campañas que abarca tu Cola de asuntos, además de los asuntos compartidos contigo.";
const OUTSIDE_EN = "These issues are not among the issues loaded in the issue queue. They may come after the issues loaded here, or be issues the queue does not list for you.";

const desk = () => JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
const inQueue = desk().cases.find((item) => item.status === "active");

function signals(items) {
  const client = { rpc: vi.fn(async (name) => (name === "get_case_queue_next_actions"
    ? { data: { enabled: true, items, summary: { total: items.length, urgent: 0, missingOwner: 0 } }, error: null }
    : { data: null, error: null })) };
  return { client, scopeKey: "coordinator-test" };
}

const otherChapterItem = { id: "deadline_risk:other-1", kind: "deadline_risk", severity: "medium", caseId: "case-in-another-chapter", reference: "GR-2026-30993", step: "Step 2", memberId: "m-other", memberName: "Aisha Alvarado", dueDate: "2026-12-10", days: 16 };
const ownItem = { id: "deadline_risk:own", kind: "deadline_risk", severity: "medium", caseId: inQueue.id, reference: inQueue.reference, step: inQueue.step, memberId: "m-own", memberName: inQueue.memberName, dueDate: "2026-12-11", days: 17 };

function renderCoordinator({ organizationRoles = [], items = [otherChapterItem, ownItem], onNotice = vi.fn(), lang = "en", labelOverrides = null } = {}) {
  const api = { loadDesk: vi.fn().mockResolvedValue(desk()), loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })) };
  const { container } = render(
    <LanguageProvider lang={lang} labelOverrides={labelOverrides}>
      <CoordinatorView data={{ member: { initials: "TH", organizationRoles } }} api={api} onNotice={onNotice} caseSignals={signals(items)} />
    </LanguageProvider>,
  );
  return { onNotice, container };
}

describe("What to do next says what it covers (#9794)", () => {
  it("names the organization-wide scope in English and Spanish when asked to", async () => {
    const { unmount } = render(<LanguageProvider lang="en"><NextActionsPanel caseSignals={signals([])} hat="coordinator" scope="organization" /></LanguageProvider>);
    expect(await screen.findByTestId("next-actions-scope")).toHaveTextContent(SCOPE_EN);
    unmount();
    render(<LanguageProvider lang="es"><NextActionsPanel caseSignals={signals([])} hat="coordinator" scope="organization" /></LanguageProvider>);
    expect(await screen.findByTestId("next-actions-scope")).toHaveTextContent(SCOPE_ES);
  });

  it("says nothing about scope by default", async () => {
    render(<LanguageProvider lang="en"><NextActionsPanel caseSignals={signals([])} hat="coordinator" /></LanguageProvider>);
    expect(await screen.findByText("Nothing needs action right now.")).toBeInTheDocument();
    expect(screen.queryByTestId("next-actions-scope")).not.toBeInTheDocument();
  });

  it("shows the line on the Case queue page for a Coordinator with an organization-level grant", async () => {
    renderCoordinator({ organizationRoles: ["coordinator"] });
    expect(await screen.findByTestId("next-actions-scope")).toHaveTextContent(SCOPE_EN);
  });

  it("leaves it out for a Coordinator whose role is the chapter's only", async () => {
    renderCoordinator({ organizationRoles: [] });
    expect(await screen.findByTestId("next-actions-panel")).toBeInTheDocument();
    await screen.findByText("Aisha Alvarado");
    expect(screen.queryByTestId("next-actions-scope")).not.toBeInTheDocument();
  });
});

describe("opening a next action outside the loaded queue (#9794)", () => {
  it.each([
    ["en", "Open issue", OUTSIDE_EN],
    ["es", "Abrir asunto", "Estos asuntos no están entre los asuntos cargados en la Cola de asuntos. Pueden venir después de los cargados aquí o ser asuntos que la cola no te muestra."],
  ])("shows an inline explanation instead of offering an unavailable case in %s", async (lang, openLabel, explanation) => {
    const critical = { ...otherChapterItem, severity: "critical", reference: "GR-2026-42587" };
    renderCoordinator({ lang, organizationRoles: ["coordinator"], items: [critical, ownItem] });

    const panel = within(await screen.findByTestId("next-actions-panel"));
    await panel.findByRole("button", { name: `${openLabel} ${inQueue.reference}` });
    const unavailable = panel.getAllByRole("listitem").find((row) => row.textContent.includes(critical.reference));
    expect(within(unavailable).queryByRole("button")).not.toBeInTheDocument();
    // Said once, above those rows, not on each of them.
    expect(panel.getByText(explanation)).toBeVisible();
    expect(within(unavailable).queryByText(explanation)).not.toBeInTheDocument();
  });

  // Grade of December 24, 2026: 19 of the first 25 rows belonged to other
  // chapters and led nowhere.
  it.each([
    ["en", "Not loaded in your issue queue", "Show more from this list (2 remaining)"],
    ["es", "No cargados en tu Cola de asuntos", "Mostrar más de esta lista (2 restantes)"],
  ])("lists the open chapter first and keeps the others below, all reachable, in %s", async (lang, heading, more) => {
    const others = Array.from({ length: 7 }, (_, index) => ({ ...otherChapterItem, id: `deadline_risk:other-${index}`, caseId: `other-${index}`, severity: "critical", reference: `GR-2026-9000${index}` }));
    const source = signals([...others, ownItem]);
    const { container } = render(
      <LanguageProvider lang={lang}>
        <NextActionsPanel caseSignals={source} hat="coordinator" scope="organization" onOpenCase={vi.fn()} caseUnavailableReason={(id) => (id === inQueue.id ? null : "outside")} />
      </LanguageProvider>,
    );
    const outsideHeading = await screen.findByRole("heading", { level: 3, name: heading });
    expect(source.client.rpc).toHaveBeenCalledWith("get_case_queue_next_actions", { p_selected_hat: "coordinator", p_limit: 100 });
    const references = () => [...container.querySelectorAll(".cs-item strong")].map((node) => /GR-2026-\d+|ISS-\d+|G-\d+/u.exec(node.textContent)?.[0]);
    expect(references()[0]).toBe(inQueue.reference);
    expect(references()).toHaveLength(6);
    expect(screen.getAllByText("outside")).toHaveLength(1);
    const outsideList = screen.getByRole("list", { name: outsideHeading.textContent });
    fireEvent.click(screen.getByRole("button", { name: more }));
    expect(within(outsideList).getAllByRole("listitem")).toHaveLength(7);
    expect(within(outsideList).getAllByRole("listitem")[5]).toHaveFocus();
    expect(screen.queryByRole("button", { name: more })).not.toBeInTheDocument();
  });

  // One panel, two hats: a Steward's open alerts lead one flat list (#15838);
  // a Grievance coordinator's list is in two groups (#15845).
  describe.each([
    ["steward", ["ALERT", "GR-2026-90000", "GR-2026-90001", inQueue.reference], 0],
    ["coordinator", ["ALERT", inQueue.reference, "GR-2026-90000", "GR-2026-90001"], 1],
  ])("with an open alert, worn as %s", (hat, order, headings) => {
    const others = [0, 1].map((index) => ({ ...otherChapterItem, id: `other-${index}`, caseId: `other-${index}`, reference: `GR-2026-9000${index}` }));
    const panel = (items, lead) => (
      <LanguageProvider lang="en">
        <NextActionsPanel caseSignals={signals(items)} hat={hat} lead={lead} onOpenCase={vi.fn()} caseUnavailableReason={(id) => (id === inQueue.id ? null : "outside")} />
      </LanguageProvider>
    );
    const alert = { known: true, count: 1, notice: null, items: [<li key="alert" className="cs-item"><strong>ALERT</strong></li>] };
    const listed = (container) => [...container.querySelectorAll(".cs-item strong")].map((node) => /ALERT|GR-2026-\d+|ISS-\d+|G-\d+/u.exec(node.textContent)?.[0]);

    it("never says that nothing needs action beside an alert, or while the alerts are not known", async () => {
      const rows = hat === "coordinator" ? others : [];
      const shown = render(panel(rows, alert));
      await waitFor(() => expect(shown.container.querySelector(".cs-summary")).toBeInTheDocument());
      expect(listed(shown.container)[0]).toBe("ALERT");
      expect(screen.queryByText(/needs action right now|None of the actions below/)).not.toBeInTheDocument();
      shown.unmount();
      const { container } = render(panel(rows, { known: false, count: 0, notice: <p>Alerts not read</p>, items: [] }));
      await screen.findByText("Alerts not read");
      await waitFor(() => expect(screen.queryByText("Checking what needs action…")).not.toBeInTheDocument());
      if (rows.length) await screen.findByRole("heading", { level: 3 });
      expect(screen.queryByText(/needs action right now|None of the actions below/)).not.toBeInTheDocument();
      expect(container.querySelector(".cs-summary")).toBeNull();
    });

    it("puts the alert first, counts it, and keeps the hat's own list", async () => {
      const { container } = render(panel([...others, ownItem], alert));
      const alertBeforeCases = screen.getByText("ALERT");
      expect(screen.queryByRole("button", { name: `Open issue ${inQueue.reference}` })).not.toBeInTheDocument();
      await screen.findByRole("button", { name: `Open issue ${inQueue.reference}` });
      // The row already on screen is the same one once the cases arrive.
      expect(screen.getByText("ALERT")).toBe(alertBeforeCases);
      expect(listed(container)).toEqual(order);
      expect(container.querySelector(".cs-summary")).toHaveTextContent(/^4 .*1 urgent/);
      expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(headings);
      // A Steward reads the reason on each row, a coordinator once.
      expect(screen.getAllByText("outside")).toHaveLength(headings ? 1 : 2);
    });
});

  // The server sends the first 100 actions of every chapter together, so an
  // open chapter that is missing among them may still need action.
  it.each([
    ["en", "None of the actions below is for an issue loaded in your issue queue."],
    ["es", "Ninguna de las acciones de abajo es de un asunto cargado en tu Cola de asuntos."],
  ])("says what the list holds, not that nothing needs action, in %s", async (lang, sentence) => {
    render(<LanguageProvider lang={lang}><NextActionsPanel caseSignals={signals([otherChapterItem])} hat="coordinator" caseUnavailableReason={() => "outside"} /></LanguageProvider>);
    expect(await screen.findByText(sentence)).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("GR-2026-30993");
  });

  it("still opens a case that is in the queue, with no notice", async () => {
    const { onNotice, container } = renderCoordinator({ organizationRoles: ["coordinator"] });
    const panel = await screen.findByTestId("next-actions-panel");
    const queueRow = () => [...container.querySelectorAll(".gq-row__btn")].find((row) => row.textContent.includes(inQueue.memberName));
    await waitFor(() => expect(queueRow()).toHaveAttribute("aria-expanded", "false"));
    fireEvent.click(await within(panel).findByRole("button", { name: `Open issue ${inQueue.reference}` }));
    await waitFor(() => expect(queueRow()).toHaveAttribute("aria-expanded", "true"));
    expect(onNotice).not.toHaveBeenCalled();
  });
});

// Gate read of #9815: the panel renders only on the Case queue
// overview (/m/coordinator); Active cases, Upcoming deadlines and Escalation
// funnel are other pages of the same desk. The sentence names them as pages
// and is shown on the overview only.
describe("the scope sentence on the Coordinator's pages (#9794)", () => {
  function renderAt(path) {
    window.history.replaceState({}, "", path);
    const api = { loadDesk: vi.fn().mockResolvedValue(desk()), loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })) };
    return render(
      <LanguageProvider lang="en">
        <WorkspacePages view="coordinator" hat="coordinator" location={window.location.href} navigate={() => {}}>
          <CoordinatorView data={{ member: { initials: "TH", organizationRoles: ["coordinator"] } }} api={api} onNotice={vi.fn()} caseSignals={signals([otherChapterItem])} />
        </WorkspacePages>
      </LanguageProvider>,
    );
  }

  it("shows the sentence on the overview, /m/coordinator", async () => {
    renderAt("/m/coordinator");
    expect(await screen.findByTestId("next-actions-scope")).toHaveTextContent(SCOPE_EN);
    window.history.replaceState({}, "", "/m");
  });

  it.each([
    ["/m/coordinator/cases", "#coordinator-cases"],
    ["/m/coordinator/deadlines", "#coordinator-deadlines"],
  ])("leaves it out on %s", async (path, section) => {
    const { container } = renderAt(path);
    // The page's own section is on screen, so the absence below is not an empty render.
    await waitFor(() => expect(container.querySelector(section)).not.toBeNull());
    expect(screen.queryByTestId("next-actions-panel")).toBeNull();
    expect(screen.queryByTestId("next-actions-scope")).toBeNull();
    window.history.replaceState({}, "", "/m");
  });
});

// PERF-UNIONGROUND-DEMO-ROLE-SWITCH-STAFF-DESK-READS-START-LATE-20261124 (#9840):
// next actions waited for the whole desk (case list, its enrichment and the
// KPIs) before the panel mounted and read; on the hosted demo that put
// get_case_queue_next_actions 12 s after the role switch. They now read beside
// the desk and show in place while the queue loads.
describe("next actions beside the loading queue (#9840)", () => {
  it("marks KPI and actionable readiness independently", async () => {
    const mark = vi.spyOn(globalThis.performance, "mark").mockImplementation(() => {});
    try {
      const source = signals([ownItem]);
      const api = { loadDesk: vi.fn().mockResolvedValue(desk()), loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })) };
      render(
        <LanguageProvider lang="en">
          <CoordinatorView data={{ member: { initials: "TH", organizationRoles: [] } }} api={api} caseSignals={source} />
        </LanguageProvider>,
      );
      await screen.findByTestId("next-actions-panel");
      await waitFor(() => {
        expect(mark).toHaveBeenCalledWith(COORDINATOR_KPI_READY_MARK);
        expect(mark).toHaveBeenCalledWith(COORDINATOR_ACTIONABLE_READY_MARK);
      });
      expect(mark.mock.calls.filter(([name]) => name === COORDINATOR_KPI_READY_MARK)).toHaveLength(1);
      expect(mark.mock.calls.filter(([name]) => name === COORDINATOR_ACTIONABLE_READY_MARK)).toHaveLength(1);
    } finally {
      mark.mockRestore();
    }
  });

  it("shows next actions while the case queue is still loading, from one read, and opens a case once the queue is in", async () => {
    let finishDesk;
    const api = {
      loadDesk: vi.fn(() => new Promise((resolve) => { finishDesk = () => resolve(desk()); })),
      loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })),
    };
    const source = signals([ownItem]);
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <CoordinatorView data={{ member: { initials: "TH", organizationRoles: [] } }} api={api} onNotice={onNotice} caseSignals={source} />
      </LanguageProvider>,
    );
    expect(screen.getByText("Building the live issue work picture…")).toBeInTheDocument();
    const panel = await screen.findByTestId("next-actions-panel");
    expect(within(panel).getByText(inQueue.memberName)).toBeInTheDocument();
    // Before the queue it opens into has loaded, a row offers no Open case.
    expect(within(panel).queryByRole("button", { name: `Open issue ${inQueue.reference}` })).toBeNull();
    finishDesk();
    await waitFor(() => expect(screen.queryByText("Building the live issue work picture…")).toBeNull());
    const loaded = await screen.findByTestId("next-actions-panel");
    fireEvent.click(await within(loaded).findByRole("button", { name: `Open issue ${inQueue.reference}` }));
    expect(onNotice).not.toHaveBeenCalled();
    expect(source.client.rpc.mock.calls.filter(([name]) => name === "get_case_queue_next_actions")).toHaveLength(1);
  });

  it("takes a read the shell already started instead of reading again", async () => {
    const source = signals([ownItem]);
    const started = Promise.resolve({ enabled: true, items: [], summary: { total: 0, urgent: 0, missingOwner: 0 } });
    const takeNextActions = vi.fn((hat, read) => (hat === "coordinator" && takeNextActions.mock.calls.length === 1 ? started : read()));
    render(<LanguageProvider lang="en"><NextActionsPanel caseSignals={{ ...source, takeNextActions }} hat="coordinator" /></LanguageProvider>);
    expect(await screen.findByText("Nothing needs action right now.")).toBeInTheDocument();
    expect(takeNextActions).toHaveBeenCalledWith("coordinator", expect.any(Function));
    expect(source.client.rpc).not.toHaveBeenCalled();
  });

  // #9840: a started read that failed is not the panel's answer.
  it("reads for itself once when the read the shell started failed", async () => {
    const store = createDeskPrefetch();
    store.start("next:coordinator", async () => { throw new Error("transient"); });
    const source = signals([ownItem]);
    const takeNextActions = (hat, read) => store.take(`next:${hat}`, read);
    render(<LanguageProvider lang="en"><NextActionsPanel caseSignals={{ ...source, takeNextActions }} hat="coordinator" /></LanguageProvider>);
    const panel = await screen.findByTestId("next-actions-panel");
    expect(await within(panel).findByText(inQueue.memberName)).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Try again" })).toBeNull();
    expect(source.client.rpc.mock.calls.filter(([name]) => name === "get_case_queue_next_actions")).toHaveLength(1);
  });
});
  it.each([
    ["en", null, "Campaign"],
    ["es", null, "Campaña"],
    ["en", { "term.chapter": "bargaining unit" }, "Bargaining unit"],
    ["es", { "term.chapter": "unidad de negociación" }, "Campaña"],
  ])("shows the RPC's chapter names in %s with %j", async (lang, labelOverrides, label) => {
    const crossChapter = { ...otherChapterItem, chapterName: "Harbor Chapter" };
    const inChapter = { ...ownItem, chapterName: "County Services" };
    const staleContact = { ...otherChapterItem, id: "stale_contact:other", kind: "stale_contact", memberName: "Proof Member" };
    renderCoordinator({ lang, labelOverrides, organizationRoles: ["coordinator"], items: [crossChapter, inChapter, staleContact] });

    const panel = within(await screen.findByTestId("next-actions-panel"));
    const outsideRow = (await panel.findByText(new RegExp(crossChapter.reference))).closest("li");
    const insideRow = panel.getAllByRole("listitem").find((row) => row.textContent.includes(inChapter.reference));
    const olderPayloadRow = panel.getAllByRole("listitem").find((row) => row.textContent.includes("Proof Member"));
    expect(within(outsideRow).getByText(`${label}: Harbor Chapter`)).toBeVisible();
    expect(within(insideRow).getByText(`${label}: County Services`)).toBeVisible();
    expect(within(olderPayloadRow).queryByText(new RegExp(`^${label}:`))).not.toBeInTheDocument();
  });
