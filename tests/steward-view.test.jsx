import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StewardView } from "../src/views/StewardView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { chooseReminder } from "./helpers/reminderPicker.js";
import { catalogue, t as translate, t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SHELL_LOAD_DEADLINE_MS } from "../src/lib/loadDeadline.js";
import { caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { openCaseToolsForm, openCaseToolsTab } from "./helpers/caseToolsTabs.js";
import { expectHeldWriteFocus, expectOneWriteFromOneTick, expectPendingFocus } from "./helpers/busyWriteFocus.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const desk = {
  queue: [
    { id: "req-1", memberName: "Renata Cole", memberInitials: "RC", lessonLabel: "Section 7", status: "requested", createdAt: "2026-07-20T14:00:00Z" },
    { id: "req-2", memberName: "Devon Pratt", memberInitials: "DP", lessonLabel: "", status: "acknowledged", createdAt: "2026-07-18T14:00:00Z" },
  ],
  threads: [
    {
      id: "conv-1",
      memberName: "Renata Cole",
      memberInitials: "RC",
      preview: "They mandated me again last night.",
      updatedAt: "2026-07-21T09:00:00Z",
      awaitingReply: true,
      messages: [{ id: "m-1", sender_kind: "member", sender_name: "Renata Cole", body: "They mandated me again last night.", created_at: "2026-07-21T09:00:00Z" }],
    },
  ],
  broadcasts: [
    { id: "bc-1", title: "Card-count update", body: "Management moved on scheduling.", publishedAt: "2026-07-19T17:00:00Z", retracted: false, readCount: 3 },
  ],
  formsInbox: [
    { id: "form-inbox-1", userId: "demo-member-2", memberInitials: "JM", memberName: "Jordan Mills", templateKey: "grievance", status: "submitted", submittedAt: "2026-07-21T16:40:00Z",
      answers: { summary: "Mandated overtime without the 48-hour notice", incident_date: "2026-07-18", narrative: "Third mandate this month; the notice arrived after the shift had already started.", remedy: "Follow the notice window and make the extra hours voluntary", witnesses: "A. Reyes" } },
    { id: "form-inbox-2", userId: "demo-member-3", memberInitials: "AR", memberName: "Ava Ramos", templateKey: "alt_work", status: "in_review", submittedAt: "2026-07-20T13:05:00Z",
      answers: { requested: "Telework Tuesdays and Thursdays", reason: "Recurring medical appointments" } },
  ],
  kpis: { openRequests: 2, membersCovered: 38, awaitingReply: 1, broadcasts30d: 1 },
};

function makeApi() {
  return {
    loadDesk: vi.fn().mockResolvedValue(desk),
    triage: vi.fn().mockResolvedValue({}),
    reply: vi.fn().mockResolvedValue({}),
    toggleReaction: vi.fn().mockResolvedValue({ reacted: true }),
    toggleSaved: vi.fn().mockResolvedValue({ saved: true }),
    remind: vi.fn().mockResolvedValue({ id: "reminder-1" }),
    schedule: vi.fn().mockResolvedValue({ id: "scheduled-1" }),
    sendResource: vi.fn().mockResolvedValue({ messageId: "resource-message-1" }),
    listScheduled: vi.fn().mockResolvedValue([]),
    publish: vi.fn().mockResolvedValue({}),
    retract: vi.fn().mockResolvedValue({}),
    startFormReview: vi.fn().mockResolvedValue({}),
    approveForm: vi.fn().mockResolvedValue({}),
    returnForm: vi.fn().mockResolvedValue({}),
    approveAndOpenCase: vi.fn().mockResolvedValue({}),
    formFilingStatus: vi.fn().mockResolvedValue({ filerSigned: true, attachments: [{ id: "att-1", filename: "schedule.pdf", confirmedAt: "2026-08-12T12:00:00Z" }] }),
    scan: vi.fn().mockResolvedValue({ memberUserId: "m-1", memberName: "Marisol Vega", checkedIn: true, alreadyCheckedIn: false, memberAwardedPoints: 50, scannerAwardedPoints: 15 }),
  };
}


// Closing a request opens a confirmation first (Lovable audit APP-STEWARD-14).
async function confirmClose() {
  const dialog = await screen.findByTestId("confirm-action");
  fireEvent.click(within(dialog).getByRole("button", { name: "Close request" }));
}

describe("Recent broadcasts sender presentation", () => {
  const broadcasts = [
    { ...desk.broadcasts[0], sender: "Chapter steward" },
    { ...desk.broadcasts[0], id: "bc-2", title: "Office hours", sender: "Chapter steward" },
  ];

  async function showBroadcasts(rows, lang = "en", options = {}) {
    const api = { ...makeApi(), ...options.api };
    api.loadDesk.mockResolvedValue({ ...desk, broadcasts: rows, ...options.desk });
    const view = render(<LanguageProvider lang={lang}><StewardView data={{ member: {} }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    await screen.findByText(translate(lang, "steward.recentBroadcasts"));
    await waitFor(() => expect(view.container.querySelectorAll(".cwk-panel .cwk-row .cwk-name").length).toBeGreaterThan(0));
    const panel = screen.getByText(translate(lang, "steward.recentBroadcasts")).closest(".cwk-panel");
    return { panel, api };
  }

  it.each([
    ["en", "From Campaign committee member"],
    ["es", "De Miembro del comité de la campaña"],
  ])("names one shared sender in the header and removes repeated avatars (%s)", async (lang, label) => {
    const { panel } = await showBroadcasts(broadcasts, lang);
    expect(within(panel.querySelector(".cwk-panel__head")).getByText(label)).toBeVisible();
    expect(panel.querySelectorAll(".cwk-av")).toHaveLength(0);
    expect(within(panel).getAllByText(label)).toHaveLength(1);
    expect(panel.querySelectorAll(".cwk-row")).toHaveLength(2);
    expect(within(panel).getAllByText(translate(lang, "steward.readByMany", { count: 3 }))).toHaveLength(2);
  });

  it("keeps mixed senders identifiable on their own rows", async () => {
    const { panel } = await showBroadcasts([broadcasts[0], { ...broadcasts[1], sender: "Union officers" }]);
    expect(panel.querySelectorAll(".cwk-av")).toHaveLength(2);
    expect(within(panel.querySelector(".cwk-panel__head")).queryByText(/^From /)).toBeNull();
    const rows = panel.querySelectorAll(".cwk-row");
    expect(within(rows[0]).getByText("Campaign committee member")).toBeVisible();
    expect(within(rows[1]).getByText("Union officers")).toBeVisible();
  });

  it("does not infer a common sender when a row has no recorded sender", async () => {
    const { panel } = await showBroadcasts([broadcasts[0], { ...broadcasts[1], sender: null }]);
    // Only the named sender has initials; nobody is drawn as a question mark.
    expect(panel.querySelectorAll(".cwk-av")).toHaveLength(1);
    expect(within(panel).queryByText("?")).toBeNull();
    expect(within(panel.querySelector(".cwk-panel__head")).queryByText(/^From /)).toBeNull();
    expect(within(panel.querySelector(".cwk-row")).getByText("Campaign committee member")).toBeVisible();
  });

  it("keeps an authored sender name unchanged in Spanish", async () => {
    const { panel } = await showBroadcasts(broadcasts.map((row) => ({ ...row, sender: "Night Chapter team" })), "es");
    expect(within(panel).getByText("De Night Chapter team")).toBeVisible();
    expect(panel.querySelectorAll(".cwk-av")).toHaveLength(0);
  });

  it("restores row senders when a later page adds a different sender, then clears the header during a filter read", async () => {
    let finishFilter;
    const loadBroadcasts = vi.fn()
      .mockResolvedValueOnce({ rows: [{ ...broadcasts[1], sender: "Union officers" }], nextCursor: null, total: 2 })
      .mockImplementationOnce(() => new Promise((resolve) => { finishFilter = resolve; }));
    const { panel } = await showBroadcasts([broadcasts[0]], "en", {
      api: { loadBroadcasts }, desk: { broadcastsCursor: { id: "bc-1", publishedAt: broadcasts[0].publishedAt }, broadcastsTotal: 2 },
    });
    expect(within(panel).getByText("From Campaign committee member")).toBeVisible();
    fireEvent.click(within(panel).getByRole("button", { name: "Load more" }));
    expect(await within(panel).findByText("Union officers")).toBeVisible();
    expect(panel.querySelectorAll(".cwk-av")).toHaveLength(2);
    expect(within(panel).queryByText(/^From /)).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Archived" }));
    expect(within(panel).queryByText(/^From /)).toBeNull();
    await act(async () => finishFilter({ rows: [], nextCursor: null, total: 0 }));
    expect(panel.querySelectorAll(".cwk-row")).toHaveLength(0);
    expect(within(panel).queryByText(/^From /)).toBeNull();
  });
});

describe("independent steward workspaces", () => {
  it("loads appointments without waiting for the unrelated casework desk", async () => {
    window.history.replaceState({}, "", "/m/steward/appointments");
    const api = { ...makeApi(), loadDesk: vi.fn(() => new Promise(() => {})),
      loadAppointments: vi.fn().mockResolvedValue({ schedule: null, windows: [], upcoming: [], recent: [] }) };
    try {
      render(<WorkspacePages view="steward" location="/m/steward/appointments" navigate={vi.fn()} hat="steward">
        <StewardView data={{ member: {} }} api={api} onNotice={vi.fn()} />
      </WorkspacePages>);
      expect(await screen.findByRole("button", { name: "Set availability" })).toBeInTheDocument();
      expect(api.loadDesk).not.toHaveBeenCalled();
    } finally { window.history.replaceState({}, "", "/"); }
  });

  it("keeps the Guide and Work in the appointments page header", async () => {
    window.history.replaceState({}, "", "/m/steward/appointments");
    const api = { ...makeApi(), loadDesk: vi.fn(() => new Promise(() => {})),
      loadAppointments: vi.fn().mockResolvedValue({ schedule: null, windows: [], upcoming: [], recent: [] }) };
    const onAssistant = vi.fn();
    const onOpenTasks = vi.fn();
    try {
      render(<WorkspacePages view="steward" location="/m/steward/appointments" navigate={vi.fn()} hat="steward">
        <StewardView data={{ member: {} }} api={api} onNotice={vi.fn()} onAssistant={onAssistant} onOpenTasks={onOpenTasks} />
      </WorkspacePages>);
      await screen.findByRole("button", { name: "Set availability" });
      fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
      expect(onOpenTasks).toHaveBeenCalledTimes(1);
      fireEvent.click(document.querySelector(".phead__btn--assistant"));
      expect(onAssistant).toHaveBeenCalledTimes(1);
      expect(api.loadDesk).not.toHaveBeenCalled();
    } finally { window.history.replaceState({}, "", "/"); }
  });

  it("shows a failed initial requests read as unavailable rather than empty and retries it", async () => {
    const api = makeApi();
    api.loadDesk.mockResolvedValueOnce({ ...desk, queue: [], requestsUnavailable: true }).mockResolvedValue(desk);
    const { container } = render(<StewardView data={{ member: {} }} api={api} onNotice={vi.fn()} />);
    await screen.findByText("Worker requests");
    const requests = container.querySelector("#steward-requests");
    await within(requests).findByText("This list could not be loaded.");
    expect(requests.querySelector(".cwk-count")).toBeNull();
    fireEvent.click(within(requests).getByRole("button", { name: "Try again" }));
    expect(await within(requests).findByRole("button", { name: "Renata Cole" })).toBeInTheDocument();
  });
});

// REQ-UG-CASEWORK-CONSOLE-54: the steward hub mounts the same five tiles
// the coordinator gets as a tab. The aggregates scope themselves to the caller,
// so this is the steward's own assigned caseload, and the tiles deep-link back
// into the steward's caseload rather than the coordinator's queue.
describe("steward case dashboards", () => {
  const aggregates = (count) => ({
    byStep: [], dueSoon: [], overdue: [], medianDays: [],
    byAssignee: [{ userId: "steward-1", name: "Sam Ortiz", role: "steward", caseCount: count }],
  });
  const ignoreNotice = () => {};

  function stewardPage(api, chapterId = "chapter-1", section = "caseload") {
    const path = `/m/steward/${section}`;
    window.history.replaceState({}, "", path);
    return <WorkspacePages view="steward" location={path} navigate={vi.fn()} hat="steward">
      <StewardView data={{ member: { id: "steward-1", organizationId: "org-1", chapterId } }} api={api} onNotice={ignoreNotice} />
    </WorkspacePages>;
  }

  afterEach(() => window.history.replaceState({}, "", "/"));

  it("loads dashboard numbers while the authorized caseload read is still pending", async () => {
    let finishDesk;
    const pendingDesk = new Promise((resolve) => { finishDesk = resolve; });
    const api = {
      ...makeApi(),
      loadDesk: vi.fn(() => pendingDesk),
      loadCaseDashboards: vi.fn().mockResolvedValue(aggregates(37)),
    };
    render(stewardPage(api));
    try {
      const tile = await screen.findByRole("figure", { name: "Open issues per assignee" });
      expect(within(tile).getAllByText("37").length).toBeGreaterThan(0);
      expect(screen.getByText("Loading Your issues…")).toBeVisible();
      expect(api.loadDesk).toHaveBeenCalledTimes(1);
      expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { finishDesk(caseWriteDesk); });
    }
    expect(await screen.findByRole("button", { name: /GRV-1.*Schedule case/ })).toBeVisible();
  });

  it("discards chart data from a retired chapter while the new chapter is loading", async () => {
    let finishOld;
    let finishNew;
    const oldRead = new Promise((resolve) => { finishOld = resolve; });
    const newRead = new Promise((resolve) => { finishNew = resolve; });
    const api = {
      ...makeApi(),
      loadCaseDashboards: vi.fn().mockReturnValueOnce(oldRead).mockReturnValue(newRead),
    };
    const view = render(stewardPage(api));
    await waitFor(() => expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1));
    view.rerender(stewardPage(api, "chapter-2"));
    await act(async () => { finishOld(aggregates(91)); });
    expect(screen.queryByRole("heading", { name: "Issue dashboards" })).toBeNull();
    await act(async () => { finishNew(aggregates(17)); });
    const tile = await screen.findByRole("figure", { name: "Open issues per assignee" });
    expect(within(tile).getAllByText("17").length).toBeGreaterThan(0);
    expect(within(tile).queryByText("91")).toBeNull();
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(2);
  });

  it("keeps the dashboard ready when returning from Workload within the same Steward visit", async () => {
    const api = {
      ...makeApi(),
      loadCaseDashboards: vi.fn().mockResolvedValue(aggregates(37)),
    };
    const workload = () => stewardPage(api, "chapter-1", "workload");
    const view = render(workload());
    expect(api.loadCaseDashboards).not.toHaveBeenCalled();

    view.rerender(stewardPage(api));
    const tile = await screen.findByRole("figure", { name: "Open issues per assignee" });
    expect(within(tile).getAllByText("37").length).toBeGreaterThan(0);

    view.rerender(workload());
    expect(screen.queryByRole("heading", { name: "Issue dashboards" })).not.toBeInTheDocument();
    view.rerender(stewardPage(api));

    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("figure", { name: "Open issues per assignee" })).toBeVisible();
  });

  it("waits for the caseload before reading dashboard tiles for a replacement chapter", async () => {
    const api = {
      ...makeApi(),
      loadCaseDashboards: vi.fn().mockResolvedValueOnce(aggregates(37)).mockResolvedValueOnce(aggregates(18)),
    };
    const view = render(stewardPage(api));
    await screen.findByRole("figure", { name: "Open issues per assignee" });

    view.rerender(stewardPage(api, "chapter-2", "workload"));
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
    view.rerender(stewardPage(api, "chapter-2"));
    expect(screen.queryByRole("figure", { name: "Open issues per assignee" })).not.toBeInTheDocument();
    const tile = await screen.findByRole("figure", { name: "Open issues per assignee" });
    expect(within(tile).getAllByText("18").length).toBeGreaterThan(0);
    expect(within(tile).queryByText("37")).not.toBeInTheDocument();
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(2);
  });

  it("refreshes dashboard counts after visiting the hub that can bulk update cases", async () => {
    const api = {
      ...makeApi(),
      loadCaseDashboards: vi.fn().mockResolvedValueOnce(aggregates(37)).mockResolvedValueOnce(aggregates(18)),
    };
    const view = render(stewardPage(api));
    await screen.findByRole("figure", { name: "Open issues per assignee" });

    view.rerender(stewardPage(api, "chapter-1", "casework-hub"));
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
    view.rerender(stewardPage(api));
    expect(screen.queryByRole("figure", { name: "Open issues per assignee" })).not.toBeInTheDocument();
    const tile = await screen.findByRole("figure", { name: "Open issues per assignee" });
    expect(within(tile).getAllByText("18").length).toBeGreaterThan(0);
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(2);
  });

  it("keeps the dashboard when the list fails and retries only the list", async () => {
    const api = {
      ...makeApi(),
      loadDesk: vi.fn().mockRejectedValueOnce(new Error("List unavailable")).mockResolvedValue(caseWriteDesk),
      loadCaseDashboards: vi.fn().mockResolvedValue(aggregates(37)),
    };
    render(stewardPage(api));
    expect(await screen.findByText("Committee desk could not load.")).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Issue dashboards" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /GRV-1.*Schedule case/ })).toBeVisible();
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
  });

  it("keeps the list when the dashboard fails and retries only the tiles", async () => {
    const api = {
      ...makeApi(),
      loadDesk: vi.fn().mockResolvedValue(caseWriteDesk),
      loadCaseDashboards: vi.fn().mockRejectedValueOnce(new Error("Dashboard unavailable")).mockResolvedValue(aggregates(37)),
    };
    render(stewardPage(api));
    expect(await screen.findByText("The issue dashboards are unavailable.")).toBeVisible();
    expect(screen.getByRole("button", { name: /GRV-1.*Schedule case/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Issue dashboards" })).toBeVisible();
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
  });

  it("mounts the dashboards section and aims its deep links at the steward's own caseload", async () => {
    const api = {
      ...makeApi(),
      loadCaseDashboards: vi.fn().mockResolvedValue({
        dueSoon: [],
        overdue: [{ kind: "response", deadlineCount: 2, caseCount: 2, oldestDueAt: "2026-07-10T12:00:00Z" }],
        byAssignee: [],
      }),
    };
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Issue dashboards" })).toBeInTheDocument();
    const tile = await screen.findByRole("figure", { name: "Overdue deadlines" });
    expect(within(tile).getAllByRole("link")[0]).toHaveAttribute("href", "/m/steward/caseload?deadline=overdue&kind=response");
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
    // Union Ground issues have no grievance steps: no by-step or
    // median-per-step tile, and no tile deep-links to a step filter.
    expect(screen.queryByRole("figure", { name: /by step|per step/i })).toBeNull();
    expect(document.querySelector('a[href*="step="]')).toBeNull();
  });

  it("renders nothing at all when the desk carries no aggregate read", async () => {
    render(<StewardView data={{ member: { initials: "SO" } }} api={makeApi()} onNotice={() => {}} />);
    // Wait for the desk itself to land, so the absence below is a decision
    // rather than a race with the load.
    expect((await screen.findAllByText("Renata Cole")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: "Issue dashboards" })).toBeNull();
    expect(screen.queryByText("Loading the issue dashboards…")).toBeNull();
  });
});

// scan_event_checkin accepts only events of the steward's own chapter, so the
// scan fixtures carry that chapter on the member and on each event.
const scanMember = { initials: "SO", chapterId: "chapter-harbor" };
const scanEvents = [
  { id: "evt-1", title: "campaign meeting", dateLabel: "Thu, Jul 30", chapterId: "chapter-harbor" },
  { id: "evt-2", title: "Caseload rally", dateLabel: "Tue, Aug 11", chapterId: "chapter-harbor" },
];

async function startCamera() {
  const button = await screen.findByRole("button", { name: "Use the camera" });
  await waitFor(() => expect(button).toBeEnabled(), { timeout: 3_000 });
  fireEvent.click(button);
}

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

afterEach(() => {
  if (originalMediaDevices) Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
  else delete navigator.mediaDevices;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Wave 2e (pixel-match, prototype pg.casework): the desk adopts the shared
// staff-plane anatomy. `.strip-head` was a Wave-2b placeholder and this view
// was its last consumer, so its absence is pinned here rather than left to a
// sweep — a re-added strip header would otherwise pass every assertion below.
describe("casework desk plane anatomy", () => {
  it("announces Committee desk loading as a polite status", () => {
    const api = makeApi();
    api.loadDesk.mockReturnValue(new Promise(() => {}));
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Loading the committee desk");
    expect(status).toHaveAttribute("aria-live", "polite");
  });

  // Ledger 1360 (U03-2): the desk's figures line under the title is held
  // while the desk loads, so the title and the page do not move when the
  // figures arrive.
  it("holds the header's figures line while the desk loads", () => {
    const api = makeApi();
    api.loadDesk.mockReturnValue(new Promise(() => {}));
    const { container } = render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    const sub = container.querySelector(".phead__sub");
    expect(sub).not.toBeNull();
    expect(sub.textContent).toBe("\u00a0");
  });

  it("renders the shared plane header with real desk counts and both actions", async () => {
    const onAssistant = vi.fn();
    const onOpenTasks = vi.fn();
    render(
      <StewardView
        data={{ member: { initials: "SO" } }}
        api={makeApi()}
        onNotice={() => {}}
        onAssistant={onAssistant}
        onOpenTasks={onOpenTasks}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Committee desk" })).toBeInTheDocument();
    expect(document.querySelector(".phead")).not.toBeNull();
    expect(document.querySelector(".strip-head")).toBeNull();
    expect(document.querySelector(".plane-tools")).toBeNull();
    // The toolbar wrap belongs to the strips that carry full toolbars (Case
    // queue, work tool); this two-button strip stays a one-line strip at
    // every width.
    expect(document.querySelector(".phead--toolbar")).toBeNull();
    // Both header actions are wired to the callbacks they were given.
    fireEvent.click(screen.getByRole("button", { name: "Ask Union Ground Guide" }));
    expect(onAssistant).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(onOpenTasks).toHaveBeenCalledTimes(1);
    // The Chapter-work entrance is the strip variant: its label rides in its
    // own span so the ≤720px rule can hide it visually (the Spanish label
    // starved the strip title otherwise) while the accessible name stays put.
    const work = screen.getByRole("button", { name: "Tasks" });
    expect(work.classList.contains("cwk-btn--strip")).toBe(true);
    expect(work.querySelector(".cwk-btn__label")).not.toBeNull();
    expect(work.querySelector(".cwk-btn__ic").getAttribute("aria-hidden")).toBe("true");
  });

  // The <=720px stylesheet rule IS the Spanish-crush fix, and jsdom never
  // enters media queries: the markup pins above stay green if the rule is
  // deleted and the crush quietly returns. Same text-level assertion over the
  // sheet as the density-floor guard, for the same reason.
  it("keeps the phone-width label-hide rule for the strip action", () => {
    const css = readFileSync(join(repoRoot, "src/styles.css"), "utf8").replace(/\r\n/g, "\n");
    const blocks = [...css.matchAll(/@media \(max-width: 720px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
    const strip = blocks.find((body) => body.includes(".cwk-btn--strip"));
    expect(strip).toBeDefined();
    // 48px: the mobile web support tier's touch-target floor (design Step 2 raised it from 44px).
    expect(strip).toContain(".cwk-btn--strip { justify-content: center; min-width: 48px;");
    expect(strip).toContain(
      ".cwk-btn--strip .cwk-btn__label { position: absolute; width: 1px; height: 1px;",
    );
  });

  it("renders four KPI tiles off desk.kpis, not the prototype's seeded numbers", async () => {
    render(<StewardView data={{ member: { initials: "SO" } }} api={makeApi()} onNotice={() => {}} />);
    await screen.findByText("Worker requests");
    // #12758 area 2: both looks open the Fern steward summary.
    const tiles = [...document.querySelectorAll(".fern-desk-summary__tile")];
    expect(tiles).toHaveLength(4);
    await waitFor(() => expect(tiles.map((tile) => tile.querySelector("strong").textContent)).toEqual(["2", "1", "38", "1"]));
    // The prototype's hardcoded subline is gone; the strip states the real
    // open/covered pair instead. The interpolated key lands with the wave's
    // central i18n merge, so only the numbers are asserted here.
    expect(document.querySelector(".phead__sub")).not.toBeNull();
  });

  // The dark Compass card carries no invented member question and no invented
  // answer — only the entrance. With no assistant to open, it must not render
  // at all rather than render a dead control.
  it("omits the Compass card entirely when no assistant callback is given", async () => {
    render(<StewardView data={{ member: { initials: "SO" } }} api={makeApi()} onNotice={() => {}} />);
    await screen.findByText("Worker requests");
    expect(document.querySelector(".cwk-compass")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask Union Ground Guide" })).toBeNull();
  });
});

describe("steward desk view", () => {
  it.each([
    ["en", "Dec 31, 2025, 8:00 PM EST"],
    ["es", "31 dic 2025, 8:00 p. m. EST"],
  ])("shows the form submission moment in the group clock (%s)", async (lang, expected) => {
    const submittedAt = "2026-01-01T01:00:00Z";
    const unitName = "Facilities and Building Services";
    const form = { ...desk.formsInbox[0], submittedAt, unitName };
    const api = makeApi();
    api.loadDesk.mockResolvedValue({ ...desk, formsInbox: [form] });
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    const row = await screen.findByRole("button", { name: /Jordan Mills/ });
    expect(row).toHaveTextContent(`${expected} · ${unitName}`);
    expect(within(row).getByText(expected)).toHaveAttribute("datetime", submittedAt);
  });

  it.each([
    ["en", "Open requests", "Open requests and worker conversations awaiting a reply are limited to what you can see. Broadcasts include notices you can see from this organization."],
    ["es", "Solicitudes abiertas", "Las cifras de solicitudes abiertas y conversaciones con trabajadores pendientes de respuesta incluyen solo las que puedes consultar. El total de avisos incluye los comunicados de esta organización que puedes consultar."],
  ])("names the count population in %s", async (lang, metric, scope) => {
    render(
      <LanguageProvider lang={lang}>
        <StewardView data={{ member: { initials: "SO" } }} api={makeApi()} onNotice={() => {}} />
      </LanguageProvider>,
    );
    const group = (await screen.findByText(metric)).closest('[role="group"]');
    expect(within(group).getByText(scope)).toBeVisible();
    expect(group).toHaveAccessibleDescription(scope);
  });

  it.each(["en", "es"])("counts email intake only after the first successful read (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    const first = Promise.withResolvers();
    const retry = Promise.withResolvers();
    const api = makeApi();
    api.listEmailIntakes = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise);
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    const panel = (await screen.findByText(t("steward.emailIntakeTitle"))).closest("section");
    const intake = within(panel);
    const empty = t("steward.emailIntakeEmpty");
    expect(panel.querySelector(".cwk-count")).toBeNull();
    expect(intake.queryByText(empty)).toBeNull();
    expect(intake.getByText(t("steward.emailIntakeLoading"))).toHaveAttribute("role", "status");

    await act(async () => { first.reject(new Error("refused")); });
    expect(intake.getByText(t("steward.emailIntakeUnavailable"), { exact: false })).toBeVisible();
    expect(panel.querySelector(".cwk-count")).toBeNull();
    expect(intake.queryByText(empty)).toBeNull();
    fireEvent.click(intake.getByRole("button", { name: t("steward.tryAgain") }));
    expect(panel.querySelector(".cwk-count")).toBeNull();

    await act(async () => { retry.resolve([]); });
    expect(panel.querySelector(".cwk-count")).toHaveTextContent("0");
    expect(intake.getByText(empty)).toBeVisible();
  });

  it("does not let a late email read report a count for the selected filter", async () => {
    const pending = Promise.withResolvers();
    const accepted = Promise.withResolvers();
    const api = makeApi();
    api.listEmailIntakes = vi.fn().mockReturnValueOnce(pending.promise).mockReturnValueOnce(accepted.promise);
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={vi.fn()} />);
    const panel = (await screen.findByText("Committee email intake")).closest("section");
    const intake = within(panel);
    fireEvent.click(intake.getByRole("button", { name: translate("en", "steward.emailStatus.accepted") }));
    await act(async () => { accepted.resolve([]); });
    await act(async () => { pending.resolve([{ id: "older", status: "pending", subject: "Pending only" }]); });
    expect(panel.querySelector(".cwk-count")).toHaveTextContent("0");
    expect(intake.queryByText("Pending only")).not.toBeInTheDocument();
    expect(api.listEmailIntakes.mock.calls).toEqual([["pending"], ["accepted"]]);
  });

  it.each([
    ["en", "Refreshing email intake…"],
    ["es", "Actualizando la recepción de correo…"],
  ])("keeps the last email count during a same-filter refresh (%s)", async (lang, refreshing) => {
    const t = (key) => translate(lang, key);
    const refresh = Promise.withResolvers();
    const otherFilter = Promise.withResolvers();
    const api = makeApi();
    api.listEmailIntakes = vi.fn()
      .mockResolvedValueOnce([{ id: "email", status: "reviewing", subject: "Email awaiting review" }])
      .mockReturnValueOnce(refresh.promise)
      .mockReturnValueOnce(otherFilter.promise);
    api.reviewEmailIntake = vi.fn().mockResolvedValue({ updated: true });
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    const panel = (await screen.findByText(t("steward.emailIntakeTitle"))).closest("section");
    const intake = within(panel);
    fireEvent.click(await intake.findByRole("button", { name: t("steward.emailAccept") }));
    await waitFor(() => expect(api.listEmailIntakes).toHaveBeenCalledTimes(2));
    expect(panel.querySelector(".cwk-count")).toHaveTextContent("1");
    expect(intake.getByRole("status")).toHaveTextContent(refreshing);
    await act(async () => { refresh.resolve([]); });
    expect(panel.querySelector(".cwk-count")).toHaveTextContent("0");
    expect(intake.queryByText(refreshing)).not.toBeInTheDocument();

    fireEvent.click(intake.getByRole("button", { name: t("steward.emailStatus.accepted") }));
    expect(panel.querySelector(".cwk-count")).toBeNull();
    expect(intake.getByRole("status")).toHaveTextContent(t("steward.emailIntakeLoading"));
    await act(async () => { otherFilter.resolve([]); });
  });

  it.each(["en", "es"])("keeps a refused email review beside the pressed row (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    const api = makeApi();
    const row = { id: "target-email", status: "reviewing", subject: "Please review this", from: "review@example.test", text: "Can we follow up?", receivedAt: "2026-08-13T12:00:00Z" };
    const other = { ...row, id: "other-email", subject: "Another email" };
    api.listEmailIntakes = vi.fn().mockResolvedValueOnce([other, row]).mockResolvedValue([other]);
        const raw = "driver-only intake policy detail";
    api.reviewEmailIntake = vi.fn().mockRejectedValueOnce({ code: "42501", message: raw }).mockResolvedValue({ updated: true });
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={onNotice} /></LanguageProvider>);
    const article = (await screen.findByText(row.subject)).closest("article");
    const accept = within(article).getByRole("button", { name: t("steward.emailAccept") });
    accept.focus();
    fireEvent.click(accept);

    const failure = t("rpcError.notPermitted");
    const alert = await within(article).findByRole("alert");
    expect(alert).toHaveTextContent(failure);
    expect(alert).not.toHaveTextContent(raw);
    expect(screen.getAllByText(failure)).toHaveLength(1);
    expect(accept).toHaveFocus();
    expect(onNotice).not.toHaveBeenCalled();
    fireEvent.click(accept);
    await waitFor(() => expect(article).not.toBeInTheDocument());
    expect(screen.getByText(other.subject)).toBeInTheDocument();
    expect(screen.queryByText(failure)).not.toBeInTheDocument();
    expect(onNotice).toHaveBeenCalledWith(t("steward.emailIntakeUpdated"));
    expect(api.reviewEmailIntake.mock.calls).toEqual([[row.id, "accept"], [row.id, "accept"]]);
  });

  it("accepts a reviewing external-email intake and reloads its bounded queue", async () => {
    const api = makeApi();
    api.listEmailIntakes = vi.fn().mockResolvedValue([{
      id: "email-1",
      status: "reviewing",
      subject: "Worker Follow-up",
      from: "member@example.test",
      text: "Please contact me.",
      receivedAt: "2026-08-13T12:00:00Z",
    }]);
    api.reviewEmailIntake = vi.fn().mockResolvedValue({ updated: true });
    const onNotice = vi.fn();
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
    await waitFor(() => expect(api.reviewEmailIntake).toHaveBeenCalledWith("email-1", "accept"));
    await waitFor(() => expect(api.listEmailIntakes).toHaveBeenCalledTimes(2));
    expect(onNotice).toHaveBeenCalledWith("Email intake review updated");
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(api.reviewEmailIntake).toHaveBeenCalledWith("email-1", "reject"));
  });

  it("allows only this origin to use the camera while denying unrelated sensors", () => {
    const config = JSON.parse(readFileSync(join(repoRoot, "vercel.json"), "utf8"));
    const globalHeaders = config.headers.find((entry) => entry.source === "/(.*)" && !entry.has)?.headers || [];
    expect(globalHeaders.find((header) => header.key === "Permissions-Policy")?.value)
      .toBe("camera=(self), microphone=(), geolocation=()");
  });

  it("draws only the trend categories the server published (#7180)", async () => {
    const api = makeApi();
    api.loadDesk.mockResolvedValue({
      ...desk,
      workloadIntelligence: {
        available: true,
        eligibleWeeks: 2,
        categories: [{ key: "priority", slope: 0, latest: 9, forecast4Weeks: 9, points: 2 }, { key: "pending", slope: 0, latest: 9, forecast4Weeks: 9, points: 2 }],
        rebalancing: { stewards: [], suggestions: [] },
      },
    });
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    const workload = (await screen.findByRole("heading", { name: "Workplace log insights" })).closest("section");
    expect(workload.querySelectorAll(".cwk-workload__trend")).toHaveLength(2);
    expect(within(workload).queryByText("Aged issues")).toBeNull();
  });

  it("renders bounded trends, counts-only rebalancing rows, and the privacy disclaimer copy", async () => {
    const api = makeApi();
    api.loadDesk.mockResolvedValue({
      ...desk,
      workloadIntelligence: {
        available: true,
        eligibleWeeks: 6,
        categories: [{ key: "pending", slope: 1.5, latest: 20, forecast4Weeks: 26, points: 6 }],
        rebalancing: {
          stewards: [
            { id: "s1", name: "R. Cole", activeCases: 18, dueSoon: 4, overdue: 2 },
            { id: "s2", name: "A. Ramos", activeCases: 7, dueSoon: 1, overdue: 0 },
          ],
          suggestions: [{ fromId: "s1", fromName: "R. Cole", toId: "s2", toName: "A. Ramos", reviewCount: 3 }],
        },
      },
    });
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Workplace log insights" })).toBeInTheDocument();
    const workload = screen.getByRole("heading", { name: "Workplace log insights" }).closest("section");
    expect(within(workload).getByText("Pending")).toBeInTheDocument();
    // Record 12881 (U04-103, U04-109): the chip names what it counts.
    expect(workload.querySelector(".cwk-count")).toHaveTextContent("6 weeks of data");
    // Record 12880 (U04-110, U04-R2-52): the numbers stand alone on their
    // line, the timing is the caption, and the review is a section title.
    expect(within(workload).getByText("20 → 26", { selector: ".cwk-workload__value" })).toBeInTheDocument();
    expect(within(workload).getByText("Forecast for four weeks from now")).toBeInTheDocument();
    expect(within(workload).getByRole("heading", { level: 2, name: "Assignment review" })).toHaveClass("cwk-workload__section-title");
    expect(screen.getByText(/Review 3 assignments from R\. Cole with A\. Ramos/)).toBeInTheDocument();
    expect(screen.getByText(/assigned-issue counts.*never private worker logs/i)).toBeInTheDocument();
  });

  it("never renders an unexpected field from the rebalancing payload", async () => {
    const PRIVATE_FIELD_SENTINEL = "WLPRIV-knee-sx-followup-20261002";
    const api = makeApi();
    api.loadDesk.mockResolvedValue({
      ...desk,
      workloadIntelligence: {
        available: true,
        eligibleWeeks: 6,
        categories: [{ key: "pending", slope: 1.5, latest: 20, forecast4Weeks: 26, points: 6 }],
        rebalancing: {
          stewards: [
            {
              id: "s1",
              name: "R. Cole",
              activeCases: 18,
              dueSoon: 4,
              overdue: 2,
              privateNote: `knee surgery follow-up 2026-10-02 ${PRIVATE_FIELD_SENTINEL}`,
            },
            {
              id: "s2",
              name: "A. Ramos",
              activeCases: 7,
              dueSoon: 1,
              overdue: 0,
              medicalAccommodation: `reduced caseload — medical appointments ${PRIVATE_FIELD_SENTINEL}`,
            },
          ],
          suggestions: [{
            fromId: "s1",
            fromName: "R. Cole",
            toId: "s2",
            toName: "A. Ramos",
            reviewCount: 3,
            privateNote: PRIVATE_FIELD_SENTINEL,
          }],
        },
      },
    });
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Workplace log insights" })).toBeInTheDocument();
    const workload = screen.getByRole("heading", { name: "Workplace log insights" }).closest("section");
    expect(within(workload).getByText(/R\. Cole: 18 active/)).toBeInTheDocument();
    expect(within(workload).getByText(/A\. Ramos: 7 active/)).toBeInTheDocument();
    expect(within(workload).getByText(/Review 3 assignments from R\. Cole with A\. Ramos/)).toBeInTheDocument();
    expect(within(workload).queryByText(new RegExp(PRIVATE_FIELD_SENTINEL))).toBeNull();
    expect(document.body.textContent).not.toContain(PRIVATE_FIELD_SENTINEL);
    expect(workload.innerHTML).not.toContain(PRIVATE_FIELD_SENTINEL);
  });

  it("renders an honest unavailable state below the anonymity floor", async () => {
    const api = makeApi();
    api.loadDesk.mockResolvedValue({
      ...desk,
      workloadIntelligence: {
        available: false,
        reason: "anonymity_floor",
        eligibleWeeks: 0,
        categories: [],
        rebalancing: { stewards: [], suggestions: [] },
      },
    });
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    expect(await screen.findByText(/Trend data appears after at least 25 campaign workers/)).toBeInTheDocument();
    expect(screen.queryByText("No material issue-count imbalance to review.")).toBeNull();
  });

  it("renders queue, threads, and composer from desk data", async () => {
    render(<StewardView data={{ member: { initials: "SO" } }} api={makeApi()} onNotice={() => {}} />);
    expect(await screen.findByText("Worker requests")).toBeInTheDocument();
    // Rows seed through the paged-queue effect (UB-DESK-01) one commit after
    // the desk shell — the first row query must be awaited.
    expect((await screen.findAllByText("Renata Cole")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Acknowledge" })).toBeInTheDocument();
    expect(screen.getByText("Read by 3 workers", { exact: false })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Card-count update — what moved at yesterday's huddle…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish broadcast" })).toBeInTheDocument();
  });

  it.each([
    ["en", "Up to 120 characters.", "119 of 120 characters.", "Pasted text beyond the limit is cut.", "Limit reached."],
    ["es", "Hasta 120 caracteres.", "119 de 120 caracteres.", "El texto pegado que supere el límite se recorta.", "Llegaste al límite."],
  ])("explains the broadcast title limit before input and at the cap in %s", async (lang, cap, nearCap, paste, reached) => {
    const draftTitle = "x".repeat(119);
    const api = { ...makeApi(), listDrafts: vi.fn().mockResolvedValue([{ id: "d1", title: draftTitle, body: "Fictional broadcast." }]) };
    render(<LanguageProvider lang={lang}><StewardView data={{ member: {} }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    const field = await screen.findByRole("textbox", { name: catalogue[lang]["steward.broadcastTitleLabel"] });
    expect(field).toHaveAttribute("maxlength", "120");
    expect(field).toHaveAccessibleDescription(`${cap} ${paste}`);

    fireEvent.click(await screen.findByRole("button", { name: `${catalogue[lang]["steward.draftUse"]}: ${draftTitle}` }));
    expect(field).toHaveValue(draftTitle);
    expect(field).toHaveAccessibleDescription(`${nearCap} ${paste}`);
    expect(screen.queryByText(reached)).not.toBeInTheDocument();

    fireEvent.change(field, { target: { value: `${draftTitle}Z` } });
    expect(screen.getByText(reached)).toHaveAttribute("aria-live", "polite");
    expect(field).toHaveAccessibleDescription(expect.stringContaining(reached));
    expect(api.publish).not.toHaveBeenCalled();
  });

  it("keeps a page-scoped count without repeating the newest-20 read", async () => {
    const api = makeApi();
    api.getBroadcastReadCounts = vi.fn().mockResolvedValue([{ broadcastId: "bc-1", readCount: 8 }]);
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    expect(await screen.findByText("Read by 3 workers", { exact: false })).toBeInTheDocument();
    expect(api.getBroadcastReadCounts).not.toHaveBeenCalled();
    expect(screen.getByText("Read by 3 workers", { exact: false })).toBeInTheDocument();
  });

  it("fills a missing page-scoped count from get_broadcast_read_counts", async () => {
    const api = makeApi();
    api.loadDesk = vi.fn().mockResolvedValue({
      ...desk,
      broadcasts: [{ id: "bc-2", title: "Safety huddle", body: "Bring cards.", publishedAt: "2026-07-19T17:00:00Z", retracted: false, readCount: null }],
    });
    api.getBroadcastReadCounts = vi.fn().mockResolvedValue([{ broadcastId: "bc-2", readCount: 4 }]);
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    expect(await screen.findByText("Safety huddle")).toBeInTheDocument();
    expect(await screen.findByText("Read by 4 workers", { exact: false })).toBeInTheDocument();
    expect(api.getBroadcastReadCounts).toHaveBeenCalledTimes(1);
  });

  it.each(["en", "es"])("cancels a scheduled steward reply and translates the refusal (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    const api = makeApi();
    api.listScheduled = vi.fn().mockResolvedValue([{
      id: "sched-1", conversation_id: "conv-1", body: "Follow up tomorrow",
      scheduled_for: "2026-09-18T12:00:00Z", status: "pending",
    }]);
    api.cancelScheduled = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("scheduled message unavailable"), { code: "22023" }))
      .mockResolvedValueOnce({ cancelled: true });
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} /></LanguageProvider>);
    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    expect(await within(dialog).findByText(/Follow up tomorrow/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: t("inbox.cancelScheduled") }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t("inbox.scheduledUnavailable")));
    fireEvent.click(within(dialog).getByRole("button", { name: t("inbox.cancelScheduled") }));
    await waitFor(() => expect(api.cancelScheduled).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t("inbox.scheduledCancelled")));
  });

  it("exposes steward reactions, saves, reminders, scheduling, and member-readable resource drops", async () => {
    const api = makeApi();
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" }, product: { documents: [{ id: "doc-1", title: "Chapter policy", status: "published", visibility: "chapter" }, { id: "doc-2", title: "Staff notes", status: "published", visibility: "staff" }] } }} api={api} onNotice={() => {}} />);
    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.click(within(dialog).getByRole("button", { name: "React" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Care" }));
    await waitFor(() => expect(api.toggleReaction).toHaveBeenCalledWith("private", "m-1", "care"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.toggleSaved).toHaveBeenCalledWith("private", "m-1"));
    const remindAt = chooseReminder(dialog);
    await waitFor(() => expect(api.remind).toHaveBeenCalledWith("private", "m-1", remindAt));
    expect(within(dialog).queryByRole("option", { name: "Staff notes" })).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByPlaceholderText("Reply as Committee…"), { target: { value: "Scheduled reply" } });
    fireEvent.change(within(dialog).getByLabelText(/^Schedule for \(/), { target: { value: "2099-08-12T12:30" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(api.schedule).toHaveBeenCalledWith("conv-1", "Scheduled reply", "2099-08-12T16:30:00.000Z", expect.any(String)));
  });

  it("acknowledges a request through the api and reloads the desk", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Request acknowledged"));
    expect(api.triage).toHaveBeenCalledWith("req-1", "acknowledge");
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
  });

  it.each(["en", "es"])("explains a conflict while acknowledging a request (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    const api = makeApi();
    const onNotice = vi.fn();
    api.triage.mockRejectedValue({ code: "PT409", message: "internal request write conflict" });
    render(<LanguageProvider lang={lang}><StewardView data={{ member: {} }} api={api} onNotice={onNotice} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t("steward.acknowledge") }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("rpcError.conflict")));
  });

  it.each(["en", "es"])("localizes a refused broadcast and keeps its draft (%s)", async (lang) => {
    const t = (key, vars) => translate(lang, key, vars);
    const api = makeApi();
    const onNotice = vi.fn();
    api.publish.mockRejectedValueOnce({ code: "42501", message: "internal broadcast write policy" })
      .mockRejectedValueOnce({ code: "54000", message: "Publish broadcast: broadcast limit reached: 5 per steward per day" });
    render(<LanguageProvider lang={lang}><StewardView data={{ member: {} }} api={api} onNotice={onNotice} /></LanguageProvider>);
    const publish = await screen.findByRole("button", { name: t("steward.publish") });
    const composer = within(publish.closest("form"));
    const title = composer.getByRole("textbox", { name: t("steward.broadcastTitleLabel") });
    const body = composer.getByRole("textbox", { name: t("steward.broadcastBodyLabel") });
    fireEvent.change(title, { target: { value: "Bargaining news" } });
    fireEvent.change(body, { target: { value: "An update for members." } });
    fireEvent.submit(publish.closest("form"));
    const confirm = within(await screen.findByTestId("broadcast-publish-confirm"));
    const language = t(lang === "es" ? "broadcastConfirm.spanish" : "broadcastConfirm.english");
    const other = t(lang === "es" ? "broadcastConfirm.english" : "broadcastConfirm.spanish");
    fireEvent.click(confirm.getByRole("radio", { name: t("broadcastConfirm.publishThenAdd", { language, other }) }));
    const send = confirm.getByRole("button", { name: t("broadcastConfirm.publish", { language }) });
    fireEvent.click(send);
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("rpcError.notPermitted")));
    fireEvent.click(send);
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(t("steward.publishLimit", { limit: 5 })));
    expect(title).toHaveValue("Bargaining news");
    expect(body).toHaveValue("An update for members.");
  });

  it.each(["en", "es"])("localizes private-note and event refusals without clearing drafts, and keeps the dialog and note on 42501 (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    const api = makeApi();
    const onNotice = vi.fn();
    api.createContactNote = vi.fn()
      .mockRejectedValueOnce({ code: "23514", message: "internal note write rule" })
      .mockRejectedValueOnce({ code: "42501", message: "internal note write policy" });
    api.createEventFromMessage = vi.fn().mockRejectedValue({ code: "23514", message: "internal event write rule" });
    render(<LanguageProvider lang={lang}><StewardView data={{ member: {} }} api={api} onNotice={onNotice} canCreateMessageEvent /></LanguageProvider>);
    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = within(await screen.findByRole("dialog", { name: "Renata Cole" }));
    const note = dialog.getByPlaceholderText(t("steward.contactNotePlaceholder"));
    fireEvent.change(note, { target: { value: "A private note" } });
    fireEvent.click(dialog.getByRole("button", { name: t("steward.contactNoteSave") }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(t("rpcError.checkViolation"));
    expect(note).toHaveValue("A private note");
    expect(dialog.queryByRole("button", { name: t("steward.tryAgain") })).not.toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole("button", { name: t("steward.messageToEvent") }));
    const create = dialog.getByRole("button", { name: t("steward.messageEventCreate") });
    const form = create.closest("form");
    fireEvent.change(form.elements.startsAt, { target: { value: "2027-02-01T10:00" } });
    fireEvent.change(form.elements.title, { target: { value: "campaign meeting" } });
    fireEvent.submit(form);
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("rpcError.checkViolation")));
    expect(form.elements.title).toHaveValue("campaign meeting");

    // #15027: a 42501 refusal keeps the dialog and the typed note, and says the
    // localized refusal beside it without leaking raw policy text.
    fireEvent.click(dialog.getByRole("button", { name: t("steward.contactNoteSave") }));
    await waitFor(() => expect(dialog.getByText(t("rpcError.notPermitted"))).toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();
    expect(note).toHaveValue("A private note");
    expect(document.body.textContent).not.toContain("internal note write policy");
  });

  // BUG-UG-PAGES-FAIL-HARD-ON-MISSING-OR-SLOW-FUNCTION-20261003: a
  // failed KPI read used to fail the whole desk; now the tiles read "—", say
  // why, and the queues still work.
  it("keeps the queues working with dash tiles when the desk counts could not load", async () => {
    const api = makeApi();
    api.loadDesk.mockResolvedValue({ ...desk, kpis: { openRequests: null, membersCovered: 38, awaitingReply: null, broadcasts30d: null, unavailable: true } });
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    expect(await screen.findByText("The desk counts could not load just now. Your lists below still work.")).toBeInTheDocument();
    const tiles = screen.getByRole("group", { name: "Committee desk summary" });
    expect(within(tiles).getAllByText("—")).toHaveLength(3);
    expect(within(tiles).getByText("38")).toBeInTheDocument();
    expect(screen.queryByText("Committee desk could not load.")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Acknowledge" }).length).toBeGreaterThan(0);
  });

  it("shows an inline error card instead of blanking when the desk read fails", async () => {
    const api = makeApi();
    api.loadDesk.mockRejectedValueOnce(new Error("Member roster: permission denied"));
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    expect(await screen.findByText("Committee desk could not load.")).toBeInTheDocument();
    expect(screen.queryByText("Member roster: permission denied")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it.each([
    ["en", "Practice only. The demo did not keep this."],
    ["es", "Solo para practicar. La demostración no guardó esto."],
  ])("explains a demo-only Direct refusal and keeps the draft (%s)", async (lang, expected) => {
    const api = makeApi();
    const raw = "messaging writes are practice only for shared demo accounts";
    api.reply.mockRejectedValueOnce({
      code: "42501", details: null, hint: "shared-demo-practice-only", message: raw,
    }).mockRejectedValueOnce(new Error("driver-only reply trace"))
      .mockRejectedValueOnce({ code: "42501", message: "message unavailable" });
    const onNotice = vi.fn();
    const t = (key) => translate(lang, key);
    render(<LanguageProvider lang={lang}>
      <StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />
    </LanguageProvider>);
    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = within(await screen.findByRole("dialog", { name: "Renata Cole" }));
    const input = dialog.getByPlaceholderText(t("steward.threadPlaceholder"));
    const send = dialog.getByRole("button", { name: t("steward.threadSend") });
    fireEvent.change(input, { target: { value: "A reply to keep" } });

    fireEvent.click(send);
    expect(await dialog.findByRole("alert")).toHaveTextContent(expected);
    expect(onNotice).not.toHaveBeenCalledWith(raw);
    expect(input).toHaveValue("A reply to keep");
    expect(api.reply).toHaveBeenLastCalledWith("conv-1", "A reply to keep", expect.any(String));

    fireEvent.click(send);
    await waitFor(() => expect(dialog.getByRole("alert")).toHaveTextContent(t("inbox.notSent")));
    expect(dialog.getByRole("alert")).not.toHaveTextContent("driver-only reply trace");
    expect(input).toHaveValue("A reply to keep");

    fireEvent.click(dialog.getByRole("button", { name: t("inbox.notSentRetry") }));
    // #15014: an access refusal keeps the dialog and the typed reply, with the
    // refusal beside it and no Retry.
    await waitFor(() => expect(dialog.getByRole("alert")).toHaveTextContent(t("inbox.sourceUnavailable")));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();
    expect(input).toHaveValue("A reply to keep");
    expect(dialog.queryByRole("button", { name: t("inbox.notSentRetry") })).toBeNull();
    expect(api.reply).toHaveBeenCalledTimes(3);
    expect(api.reply).toHaveBeenLastCalledWith("conv-1", "A reply to keep", expect.any(String));
  });

  it("reconciles shared action edits and chronological replies in the open conversation, and closes the dialog on a refused inline reply", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    let refuseNextReply = false;
    api.messageAction = vi.fn(async (_kind, id, action, body) => {
      if (action === "state") return { canEdit: true, saved: false, reminders: [], reactions: [] };
      if (action === "edit") return { id, body, edited_at: "2026-09-07T00:00:00Z" };
      if (refuseNextReply) throw { code: "42501", message: "message unavailable" };
      return { id: "reply-1", body, parent_message_id: id, created_at: "2026-09-07T00:00:00Z", sender_kind: "steward", sender_name: "Sam" };
    });
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Edit message" }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Edit message" }), { target: { value: "Confirmed correction" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save edit" }));
    await within(dialog).findByText("Confirmed correction");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Reply", exact: true }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply to message" }), { target: { value: "Confirmed threaded response" } });
    const composer = within(dialog).getByRole("textbox", { name: "Reply to message" }).closest(".thread-composer");
    fireEvent.click(within(composer).getByRole("button", { name: "Send reply" }));
    await within(dialog).findByText("Confirmed threaded response");
    expect(within(dialog).getByText("Confirmed correction")).toBeInTheDocument();

    // After revocation, a 42501 refusal on an inline reply must close the whole thread dialog.
    refuseNextReply = true;
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Reply", exact: true })[0]);
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply to message" }), { target: { value: "Revoked inline reply" } });
    const refusedComposer = within(dialog).getByRole("textbox", { name: "Reply to message" }).closest(".thread-composer");
    fireEvent.click(within(refusedComposer).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Renata Cole" })).toBeNull());
    expect(onNotice).toHaveBeenCalledWith(translate("en", "inbox.sourceUnavailable"));
  });

  // Tooling ledger 934: a registry template's checkbox answer saved as false
  // read as the raw word "false"; only true was translated.
  it.each([
    ["en", "Safety report", "Yes", "No"],
    ["es", "Informe de seguridad", "Sí", "No"],
  ])("shows checkbox answers as Yes and No in the form review in %s", async (lang, title, yes, no) => {
    const safety = {
      key: "safety_report", version: 2, label_en: "Safety report", label_es: "Informe de seguridad",
      field_schema: { steps: [{ title: { en: "Details", es: "Detalles" }, fields: [
        { key: "told_supervisor", type: "checkbox", label: { en: "Told a supervisor", es: "Avisó a supervisión" } },
        { key: "witness_present", type: "checkbox", label: { en: "A witness was there", es: "Hubo un testigo" } },
      ] }] },
    };
    const inbox = { id: "form-inbox-safety", userId: "demo-member-4", memberInitials: "KL", memberName: "Kai Lee", templateKey: "safety_report",
      templateVersion: 2, status: "submitted", submittedAt: "2026-07-21T16:40:00Z", answers: { told_supervisor: false, witness_present: true } };
    const api = { ...makeApi(), loadDesk: vi.fn().mockResolvedValue({ ...desk, formsInbox: [inbox], formTemplateVersions: [safety] }) };
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(title) }));
    const dialog = await screen.findByRole("dialog");
    const answer = (label) => within(dialog).getByText(label).closest("div")?.querySelector("dd")?.textContent;
    expect(answer(lang === "es" ? "Avisó a supervisión" : "Told a supervisor")).toBe(no);
    expect(answer(lang === "es" ? "Hubo un testigo" : "A witness was there")).toBe(yes);
    expect(within(dialog).queryByText("false")).toBeNull();
  });

  it("renders the forms review inbox and approves through the api", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    // The review inbox heading, in Union Ground's Committee vocabulary.
    const inboxTitle = t("en", "steward.formsInboxTitle");
    expect(inboxTitle).not.toMatch(/steward|grievance/i);
    expect(await screen.findByText(inboxTitle)).toBeInTheDocument();
    // The paged queues seed through an effect (UB-DESK-01), so rows land one
    // commit after the desk shell — the row button must be awaited.
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    expect(screen.getByText("Mandated overtime without the 48-hour notice")).toBeInTheDocument();
    expect(await screen.findByText(/^Signed by Jordan Mills\./)).toBeInTheDocument();
    expect(screen.getByText("schedule.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Form approved — the worker has been notified"));
    expect(api.approveForm).toHaveBeenCalledWith("form-inbox-1", "", expect.objectContaining({ templateKey: "grievance", cosignerIds: [] }));
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["en", "Workplace issue report", "Submitted", "Form name unavailable", "Status unavailable"],
    ["es", "Reporte de asunto laboral", "Enviado", "Nombre del formulario no disponible", "Estado no disponible"],
  ])("shows readable labels for missing form names and unknown statuses in %s", async (lang, knownName, submitted, unavailableName, unavailableStatus) => {
    const api = makeApi();
    const unknownForm = {
      ...desk.formsInbox[1], memberName: "Inez Nolan",
      templateKey: "historic_template_without_title", status: "future_form_review_status",
    };
    api.loadDesk.mockResolvedValue({ ...desk, formsInbox: [desk.formsInbox[0], unknownForm] });
    render(<LanguageProvider lang={lang}>
      <StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={vi.fn()} />
    </LanguageProvider>);
    const known = within(await screen.findByRole("button", { name: /Jordan Mills/ }));
    expect(known.getByText(knownName, { exact: false })).toBeVisible();
    expect(known.getByText(submitted, { exact: true })).toBeVisible();
    const unknown = await screen.findByRole("button", { name: /Inez Nolan/ });
    fireEvent.click(unknown);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleName(`Inez Nolan — ${unavailableName}`);
    expect(unknown).toHaveTextContent(unavailableName);
    expect(within(unknown).getByText(unavailableStatus)).toBeVisible();
    expect(unknown).not.toHaveTextContent(/historic_template_without_title|future_form_review_status/);
  });

  it("uses singular copy for one all-status form", async () => {
    const api = makeApi();
    api.loadDesk.mockResolvedValue({ ...desk, formsInbox: [desk.formsInbox[0]], formsTotal: 1 });
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={vi.fn()} />);
    expect(await screen.findByText("1 form")).toBeInTheDocument();
    expect(screen.queryByText("1 forms")).toBeNull();
  });

  // #8707: the approval names what the dialog showed. When the filing changed
  // after the steward opened it (a resubmission, a co-signer joining or
  // withdrawing), nothing is approved and the approval is not retried. Tooling
  // The dialog closes rather than keep the old answers on screen;
  // the inbox is read again and reopening the form shows what is filed now.
  it("sends what the review showed and, when the filing changed, closes the review without approving", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    const resubmitted = { ...desk, formsInbox: [{ ...desk.formsInbox[0], answers: { ...desk.formsInbox[0].answers, summary: "Resubmitted after a return" } }, desk.formsInbox[1]] };
    api.loadDesk.mockResolvedValueOnce(desk).mockResolvedValue(resubmitted);
    api.approveForm.mockRejectedValueOnce(Object.assign(new Error("form changed since review"), { code: "PT409", details: "form_changed_since_review" }));
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("changed after you opened it")));
    expect(api.approveForm).toHaveBeenCalledTimes(1);
    expect(api.approveForm).toHaveBeenCalledWith("form-inbox-1", "", {
      templateKey: "grievance", answers: desk.formsInbox[0].answers, dataVersion: null, attachmentIds: ["att-1"], cosignerIds: [],
    });
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("Open it again from the inbox"));
    // The dialog closes, so the notice says a typed note was not kept.
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("Your note was not saved."));
    expect(api.loadDesk.mock.calls.length).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    expect(await screen.findByText("Resubmitted after a return")).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalledWith("Form approved — the worker has been notified");
  });

  // The open form left the
  // loaded queue after the refusal's refresh (here: no longer on page one).
  // The dialog used to stay open from its cache with the old answers, and
  // every Approve was refused again. It now closes, so no old answers are
  // shown as current and no second approval goes out on them.
  it("closes the review when the form has left the loaded queue after a refusal, so Approve cannot repeat on old answers", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    const withoutIt = { ...desk, formsInbox: [desk.formsInbox[1]] };
    api.loadDesk.mockResolvedValueOnce(desk).mockResolvedValue(withoutIt);
    api.approveForm.mockRejectedValueOnce(Object.assign(new Error("form changed since review"), { code: "PT409", details: "form_changed_since_review" }));
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
    expect(screen.getByText(desk.formsInbox[0].answers.narrative)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("changed after you opened it")));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull());
    expect(screen.queryByRole("button", { name: /Workplace issue report/ })).toBeNull();
    // The old answers are gone from the page, not only the Approve button.
    expect(screen.queryByText(desk.formsInbox[0].answers.narrative)).toBeNull();
    expect(api.approveForm).toHaveBeenCalledTimes(1);
  });

  // a review note, from the  review. (1) The notice says where a
  // form that is no longer listed may be. (2) The review hands focus back to
  // its inbox row; when the re-read drops that row, focus moves to the forms
  // inbox instead of falling to the page.
  describe("after a review closes and its row leaves the inbox", () => {
    const changed = () => Object.assign(new Error("form changed since review"), { code: "PT409", details: "form_changed_since_review" });
    const openFromRow = async () => {
      const row = await screen.findByRole("button", { name: /Workplace issue report/ });
      row.focus();
      fireEvent.click(row);
      await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
      return row;
    };

    // The inbox has Load more, not numbered pages, so
    // the notice names that control.
    it.each(["en", "es"])("says to use Load more or another filter when the form is not listed (%s)", (lang) => {
      const text = catalogue[lang]["steward.reviewChangedSinceRead"];
      expect(text).toContain(lang === "en" ? "if it is not listed, select Load more or try another filter" : "si no aparece en la lista, selecciona Cargar más o prueba otro filtro");
      expect(text).toContain(catalogue[lang]["steward.loadMore"]);
      expect(text).not.toMatch(/later page|página posterior/);
      expect(text).toContain(lang === "en" ? "Your note was not saved." : "Tu nota no se guardó.");
    });

    it("moves focus to the forms inbox when a refused approval's re-read drops the row", async () => {
      const api = makeApi();
      const onNotice = vi.fn();
      api.loadDesk.mockResolvedValueOnce(desk).mockResolvedValue({ ...desk, formsInbox: [desk.formsInbox[1]] });
      api.approveForm.mockRejectedValueOnce(changed());
      render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
      await openFromRow();
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      await waitFor(() => expect(onNotice).toHaveBeenCalledWith(catalogue.en["steward.reviewChangedSinceRead"]));
      await waitFor(() => expect(screen.queryByRole("button", { name: /Workplace issue report/ })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(document.getElementById("steward-forms")));
    });

    it("moves focus to the forms inbox when an approved form leaves the list", async () => {
      const api = makeApi();
      const onNotice = vi.fn();
      api.loadDesk.mockResolvedValueOnce(desk).mockResolvedValue({ ...desk, formsInbox: [desk.formsInbox[1]] });
      render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
      await openFromRow();
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Form approved — the worker has been notified"));
      await waitFor(() => expect(screen.queryByRole("button", { name: /Workplace issue report/ })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(document.getElementById("steward-forms")));
    });

    it("leaves focus on the row when the form is still listed after the re-read", async () => {
      const api = makeApi();
      const onNotice = vi.fn();
      const resubmitted = { ...desk, formsInbox: [{ ...desk.formsInbox[0], answers: { ...desk.formsInbox[0].answers, summary: "Resubmitted after a return" } }, desk.formsInbox[1]] };
      api.loadDesk.mockResolvedValueOnce(desk).mockResolvedValue(resubmitted);
      api.approveForm.mockRejectedValueOnce(changed());
      render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
      await openFromRow();
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      await waitFor(() => expect(onNotice).toHaveBeenCalledWith(catalogue.en["steward.reviewChangedSinceRead"]));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull());
      const row = await screen.findByRole("button", { name: /Workplace issue report/ });
      await waitFor(() => expect(document.activeElement).toBe(row));
    });

    // A re-read that failed drops the pending move, so a
    // later re-read (here the error banner's Try again) does not move focus.
    it("drops the focus move when the re-read after the review fails", async () => {
      const api = makeApi();
      const onNotice = vi.fn();
      api.loadDesk.mockResolvedValueOnce(desk).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ...desk, formsInbox: [desk.formsInbox[1]] });
      render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
      await openFromRow();
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      // The desk's own banner (each queue panel has its own Try again too).
      const banner = (await screen.findByText(catalogue.en["steward.deskLoadFailed"])).closest(".cwk-alert");
      const retry = within(banner).getByRole("button", { name: "Try again" });
      expect(screen.getByRole("button", { name: /Workplace issue report/ })).toBeInTheDocument();
      document.activeElement?.blur();
      fireEvent.click(retry);
      await waitFor(() => expect(screen.queryByRole("button", { name: /Workplace issue report/ })).toBeNull());
      await act(async () => { await Promise.resolve(); });
      expect(document.activeElement).toBe(document.body);
    });

    // Opening another review while a move waits drops
    // it, so the re-read landing later never pulls focus to the inbox. Ledger
    // 321a: focus leaves the new review's controls first (here: blurred to the
    // page), so the only thing that keeps the move from firing is that drop,
    // not the check that focus was lost.
    it("keeps focus in a review opened while a focus move waits", async () => {
      const api = makeApi();
      const onNotice = vi.fn();
      let finishReload;
      api.loadDesk.mockResolvedValueOnce(desk).mockImplementation(() => new Promise((resolve) => { finishReload = () => resolve({ ...desk, formsInbox: [desk.formsInbox[1]] }); }));
      render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
      await openFromRow();
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull());
      await waitFor(() => expect(finishReload).toBeTypeOf("function"));
      fireEvent.click(screen.getByRole("button", { name: new RegExp(desk.formsInbox[1].memberName) }));
      const dialog = await screen.findByRole("dialog");
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      document.activeElement.blur();
      await act(async () => { finishReload(); });
      await waitFor(() => expect(screen.queryByRole("button", { name: /Workplace issue report/ })).toBeNull());
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByRole("dialog")).toBe(dialog);
      expect(document.activeElement).not.toBe(document.getElementById("steward-forms"));
      expect(document.activeElement).toBe(document.body);
    });

    // When the forms queue itself fails on the re-read, it
    // empties its rows; focus goes to the forms inbox, which shows the error
    // and its Try again, instead of staying on the page.
    it("moves focus to the forms inbox when the re-read marks the forms unavailable", async () => {
      const api = makeApi();
      const onNotice = vi.fn();
      api.loadDesk.mockResolvedValueOnce(desk).mockResolvedValue({ ...desk, formsInbox: [], formsUnavailable: true });
      render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
      await openFromRow();
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Form approved — the worker has been notified"));
      await waitFor(() => expect(screen.queryByRole("button", { name: /Workplace issue report/ })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(document.getElementById("steward-forms")));
      expect(within(document.getElementById("steward-forms")).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });

    // The section focus moves to is named by its title.
    it("names the forms inbox section by its title", async () => {
      render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={makeApi()} onNotice={vi.fn()} />);
      await screen.findByRole("button", { name: /Workplace issue report/ });
      expect(screen.getByRole("region", { name: "Committee review inbox" })).toBe(document.getElementById("steward-forms"));
    });

    it("does not take focus the steward has moved elsewhere", async () => {
      const api = makeApi();
      const onNotice = vi.fn();
      let finishReload;
      api.loadDesk.mockResolvedValueOnce(desk).mockImplementation(() => new Promise((resolve) => { finishReload = () => resolve({ ...desk, formsInbox: [desk.formsInbox[1]] }); }));
      render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
      await openFromRow();
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull());
      await waitFor(() => expect(finishReload).toBeTypeOf("function"));
      const other = screen.getByRole("button", { name: new RegExp(desk.formsInbox[1].memberName) });
      other.focus();
      await act(async () => { finishReload(); });
      await waitFor(() => expect(screen.queryByRole("button", { name: /Workplace issue report/ })).toBeNull());
      expect(document.activeElement).toBe(other);
    });

  // #8715: Start review moves the form out of the Submitted
  // filter; the cached dialog stays open, and Approve & open case must still
  // name the co-signers that dialog showed (none), so one who accepted since is
  // refused rather than approved unseen.
  it("names the shown form when Start review has moved it out of the loaded queue", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    api.loadForms = vi.fn()
      .mockResolvedValueOnce({ rows: [desk.formsInbox[0]], nextCursor: null, total: 1 })
      .mockResolvedValue({ rows: [], nextCursor: null, total: 0 });
    api.loadDesk
      .mockResolvedValueOnce(desk)
      .mockResolvedValue({ ...desk, formsInbox: [{ ...desk.formsInbox[0], status: "in_review" }, desk.formsInbox[1]] });
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    const formsSection = (await screen.findByText(translate("en", "steward.formsInboxTitle"))).closest("#steward-forms");
    fireEvent.click(within(formsSection).getByRole("button", { name: translate("en", "steward.formStatusSubmitted") }));
    await waitFor(() => expect(api.loadForms).toHaveBeenCalledWith({ status: "submitted", search: "", sort: "oldest", cursor: null }));
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Start review" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    await waitFor(() => expect(api.startFormReview).toHaveBeenCalledWith("form-inbox-1"));
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(api.loadForms).toHaveBeenCalledTimes(2));
    const approveCase = await screen.findByRole("button", { name: /open issue/i });
    await waitFor(() => expect(approveCase).toBeEnabled());
    fireEvent.click(approveCase);
    await waitFor(() => expect(api.approveAndOpenCase).toHaveBeenCalledTimes(1));
    expect(api.approveAndOpenCase.mock.calls[0][2]).toEqual(expect.objectContaining({
      templateKey: "grievance", answers: desk.formsInbox[0].answers, attachmentIds: ["att-1"], cosignerIds: [],
    }));
  });
  });

  // Start review moves the form out of the Submitted
  // filter; the cached dialog stays open, and Approve & open issue must still
  // name the co-signers that dialog showed (none), so one who accepted since is
  // refused rather than approved unseen.

  // #15811: a case opened from a form is the Steward's own. Without a Steward
  // the page says so and leads only to a place where this person can really act on it.
  it.each([
    ["en", "the case, when they are its Steward", { listed: "another-case", steward: "steward-1" }, "You are its committee member.", ["Open the issue", "/m/steward/caseload?case=case-9", "steward"]],
    ["en", "the waiting list when only it can see the case", { listed: "case-9", steward: null }, "It has no committee member yet. You can take it under issues waiting for a committee member.", ["See waiting issues", "/m/steward/caseload", "steward"]],
    ["en", "the waiting list, when it holds the case", { listed: "case-9" }, "It has no committee member yet. You can take it under issues waiting for a committee member.", ["See waiting issues", "/m/steward/caseload", "steward"]],
    ["en", "the Issue queue, for a Campaign lead", { listed: "another-case", roles: ["steward", "coordinator"] }, "It has no committee member yet. You can assign one in the issue queue.", ["Open the issue queue", "/m/coordinator/cases/queue", "coordinator"]],
    ["en", "a Campaign lead, for a Steward who cannot see it", { listed: "another-case" }, "It has no committee member yet. Ask a campaign lead to assign one in the issue queue.", null],
    ["es", "a Campaign lead, when the list cannot be read", { listed: null }, "Todavía no tiene miembro del comité. Quien sea líder de campaña puede asignar a alguien en la Cola de asuntos. Pídeselo.", null],
  ])("after opening a case from a form, points in %s to %s", async (lang, _where, { listed, steward = "", roles = ["steward"] }, said, link) => {
    const api = makeApi();
    api.approveAndOpenCase.mockResolvedValue("case-9");
    api.readCaseAssignment = vi.fn().mockResolvedValue(steward === null ? null : { stewardUserId: steward });
    api.listUnassignedCases = listed ? vi.fn().mockResolvedValue({ state: "ready", rows: [{ id: listed }] }) : vi.fn().mockRejectedValue(new Error("offline"));
    const onNotice = vi.fn();
    const open = vi.fn();
    window.history.replaceState(null, "", "/m/steward/forms");
    render(<LanguageProvider lang={lang}><WorkspacePages view="steward" location="/m/steward/forms" hat="steward" navigate={open}>
      <StewardView data={{ roles, member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />
    </WorkspacePages></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report|Reporte de asunto laboral/ }));
    const approve = await screen.findByRole("button", { name: translate(lang, "steward.approveCase") });
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    await waitFor(() => expect(onNotice).toHaveBeenCalled());
    window.history.replaceState(null, "", "/");
    const [message, action] = onNotice.mock.lastCall;
    expect(message).toBe(`${translate(lang, "steward.reviewApprovedCase")}. ${said} ${translate(lang, "steward.caseDeadlineUnchecked")}`);
    if (!link) { expect(action).toBeUndefined(); return; }
    expect(action.label).toBe(link[0]);
    action.run();
    expect(open).toHaveBeenLastCalledWith(link[2], link[1], null, { replace: false });
  });

  it("says that the case was opened even when the waiting list never answers", async () => {
    const api = makeApi();
    api.approveAndOpenCase.mockResolvedValue("case-9");
    api.readCaseAssignment = vi.fn().mockResolvedValue({ stewardUserId: "" });
    api.listUnassignedCases = vi.fn(() => new Promise(() => {}));
    const onNotice = vi.fn();
    render(<StewardView data={{ roles: ["steward"], member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    const approve = await screen.findByRole("button", { name: translate("en", "steward.approveCase") });
    await waitFor(() => expect(approve).toBeEnabled());
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(approve);
      await waitFor(() => expect(api.listUnassignedCases).toHaveBeenCalledTimes(1));
      expect(onNotice).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(SHELL_LOAD_DEADLINE_MS); });
      expect(onNotice).toHaveBeenCalledExactlyOnceWith("Form approved and issue opened for the worker. It has no committee member yet. Ask a campaign lead to assign one in the issue queue. We couldn’t check the deadline.");
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ["en", "Form approved and issue opened for the worker.", "Open your issue list"],
    ["es", "Formulario aprobado y asunto abierto para la persona trabajadora.", "Abrir tus asuntos"],
  ])("makes no claim about who holds the case in %s when reading its assignment fails", async (lang, expectedMessage, expectedLink) => {
    const api = makeApi();
    api.approveAndOpenCase.mockResolvedValue("case-9");
    api.readCaseAssignment = vi.fn().mockRejectedValue(new Error("offline"));
    api.listUnassignedCases = vi.fn().mockResolvedValue({ state: "ready", rows: [] });
    const onNotice = vi.fn();
    const open = vi.fn();
    window.history.replaceState(null, "", "/m/steward/forms");
    render(<LanguageProvider lang={lang}><WorkspacePages view="steward" location="/m/steward/forms" hat="steward" navigate={open}>
      <StewardView data={{ roles: ["steward"], member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />
    </WorkspacePages></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report|Reporte de asunto laboral/ }));
    const approve = await screen.findByRole("button", { name: translate(lang, "steward.approveCase") });
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    await waitFor(() => expect(onNotice).toHaveBeenCalled());
    window.history.replaceState(null, "", "/");
    const [message, action] = onNotice.mock.lastCall;
    expect(message).toBe(`${expectedMessage} ${translate(lang, "steward.caseDeadlineAsk")} ${translate(lang, "steward.caseDeadlineUnchecked")}`);
    expect(action?.label).toBe(expectedLink);
    action.run();
    expect(open).toHaveBeenLastCalledWith("steward", "/m/steward/caseload", null, { replace: false });
    expect(api.listUnassignedCases).not.toHaveBeenCalled();
  });

  it("wires readCaseAssignment into scopedStewardApi and keeps it readable in practice mode", () => {
    const appSource = readFileSync(join(repoRoot, "src/App.jsx"), "utf8");
    const match = appSource.match(/const scopedStewardApi = useMemo\(\(\) => \(\{[\s\S]*?\}\), \[[^\]]*\]\);/);
    expect(match).not.toBeNull();
    expect(match[0]).toContain("readCaseAssignment: coordinatorApi.readCaseAssignment");
    const reader = vi.fn();
    expect(caseDeskPracticeWrites({ readCaseAssignment: reader }).readCaseAssignment).toBe(reader);
    expect(match[0]).toContain("readOpenedFormCase(sessionDataClient, caseId, session?.user?.id)");
    expect(caseDeskPracticeWrites({ readOpenedFormCase: reader }).readOpenedFormCase).toBe(reader);
  });

  it("explains why approval is blocked when the filer signature is missing", async () => {
    const api = makeApi();
    api.formFilingStatus.mockResolvedValue({ filerSigned: false, attachments: [] });
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    expect(await screen.findByText("Not signed yet. The filer must save a signature for this exact version before you can approve it.")).toBeInTheDocument();
    const dialog = within(screen.getByRole("dialog"));
    for (const name of [/^Approve$/, /^Approve.*open issue/i]) {
      const approval = dialog.getByRole("button", { name });
      expect(approval).toBeEnabled();
      expect(approval).toHaveAttribute("aria-disabled", "true");
      expect(approval).toHaveAccessibleDescription("The filer must save a signature before you can approve.");
      approval.focus();
      expect(approval).toHaveFocus();
      fireEvent.keyDown(approval, { key: "Enter" });
    }
    expect(dialog.getAllByRole("alert").map((alert) => alert.textContent)).toContain("The filer must save a signature before you can approve.");
    expect(api.approveForm).not.toHaveBeenCalled();
    expect(api.approveAndOpenCase).not.toHaveBeenCalled();
  });

  // A SUBMITTED FORM'S ATTACHMENTS CAN OUTLIVE THEIR CLEAN VERDICT.
  //
  // The approval gate refuses while any attachment lacks a current inspection,
  // and the filer can no longer edit a submitted form — so the reviewer is the
  // only person left who can renew it. Without a re-check on this surface the
  // gate had no path out of it at all.
  it("names the stale attachments and renews them from the review dialog", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    api.formFilingStatus
      .mockResolvedValueOnce({
        filerSigned: true,
        attachments: [
          { id: "att-1", filename: "schedule.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: false },
          { id: "att-2", filename: "roster.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: true },
        ],
      })
      .mockResolvedValue({
        filerSigned: true,
        attachments: [
          { id: "att-1", filename: "schedule.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: true },
          { id: "att-2", filename: "roster.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: true },
        ],
      });
    api.recheckFormFile = vi.fn().mockResolvedValue({ fileId: "att-1", status: "clean" });

    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));

    // The refusal names the file, not "an attachment".
    const blocked = await screen.findByRole("alert");
    expect(blocked).toHaveTextContent("schedule.pdf");
    expect(blocked).not.toHaveTextContent("roster.pdf");
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(approve).toHaveAttribute("aria-disabled", "true");
    expect(approve).toHaveAccessibleDescription("Re-check the listed files before approving.");

    // Exactly one re-check button — the current attachment does not get one.
    const recheck = screen.getAllByRole("button", { name: "Re-check this file: schedule.pdf" });
    expect(recheck).toHaveLength(1);
    fireEvent.click(recheck[0]);

    await waitFor(() => expect(api.recheckFormFile).toHaveBeenCalledWith("att-1"));
    // The renewed status clears the gate in the same dialog.
    await waitFor(() => expect(approve).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(api.approveForm).toHaveBeenCalledWith("form-inbox-1", "", expect.objectContaining({ templateKey: "grievance", cosignerIds: [] })));
  });

  it("names the stale attachments when the approval gate itself refuses", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    // The status read raced the verdict expiring, so the GATE — not the UI —
    // is the one that refuses, in one sentence about "an attachment". Re-reading
    // the status is what turns that into a file name and a re-check button.
    api.formFilingStatus
      .mockResolvedValueOnce({
        filerSigned: true,
        attachments: [{ id: "att-1", filename: "schedule.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: true }],
      })
      .mockResolvedValue({
        filerSigned: true,
        attachments: [{ id: "att-1", filename: "schedule.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: false }],
      });
    api.approveForm.mockRejectedValue(new Error("Form: form has an attachment without a current inspection"));
    api.recheckFormFile = vi.fn().mockResolvedValue({ fileId: "att-1", status: "clean" });

    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(
      "These attachments need a fresh safety check before you can approve: schedule.pdf. Re-check each one above.",
    ));
    // The refreshed status also re-arms the affordance that clears the gate.
    expect(await screen.findByRole("button", { name: "Re-check this file: schedule.pdf" })).toBeInTheDocument();
  });

  it("scans a member's code without scoring either person", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={onNotice} />);
    expect(await screen.findByText("Scan check-ins")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("7-character code"), { target: { value: "abc1234" } });
    const button = screen.getByRole("button", { name: "Check in worker" });
    fireEvent.click(button);
    const receipt = await within(button.closest("form")).findByText(/Marisol Vega — Worker/);
    expect(receipt).toHaveAttribute("role", "status");
    expect(receipt).toHaveTextContent("campaign meeting — Marisol Vega — Worker checked in.");
    expect(api.scan).toHaveBeenCalledWith("evt-1", "abc1234");
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("surfaces the already-checked-in state without point language", async () => {
    const api = makeApi();
    api.scan.mockResolvedValueOnce({ memberUserId: "m-1", memberName: "Marisol Vega", checkedIn: true, alreadyCheckedIn: true, memberAwardedPoints: 0, scannerAwardedPoints: 0 });
    const onNotice = vi.fn();
    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={onNotice} />);
    fireEvent.change(await screen.findByPlaceholderText("7-character code"), { target: { value: "abc1234" } });
    const button = screen.getByRole("button", { name: "Check in worker" });
    fireEvent.click(button);
    const receipt = await within(button.closest("form")).findByText(/Marisol Vega — Worker/);
    expect(receipt).toHaveAttribute("role", "status");
    expect(receipt).toHaveTextContent("Marisol Vega — Worker was already checked in.");
    expect(onNotice).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("keeps a refused check-in beside the scanner until retry (%s)", async (lang) => {
    const t = (key, vars) => translate(lang, key, vars);
    const api = makeApi();
    api.scan.mockRejectedValueOnce({ details: "checkin_code_invalid", message: "raw backend response" });
    api.scan.mockRejectedValueOnce(new Error("unclassified backend response"));
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={onNotice} /></LanguageProvider>);
    const button = await screen.findByRole("button", { name: t("steward.scanSubmit") });
    const form = within(button.closest("form"));
    const code = form.getByRole("textbox", { name: t("steward.scanCodeLabel") });
    fireEvent.change(form.getByRole("combobox", { name: t("steward.scanEventLabel") }), { target: { value: "evt-2" } });
    fireEvent.change(code, { target: { value: "ABC1234" } });
    button.focus();
    fireEvent.click(button);

    const refused = await form.findByRole("alert");
    expect(refused).toHaveTextContent(`Caseload rally — ${t("rpcError.checkin_code_invalid")}`);
    expect(screen.getAllByText(/Caseload rally — /)).toHaveLength(1);
    expect(code).toHaveValue("ABC1234");
    expect(button).toHaveFocus();

    fireEvent.click(button);
    await waitFor(() => expect(form.getByRole("alert")).toHaveTextContent(t("steward.scanFailed")));
    expect(form.getByRole("alert")).not.toHaveTextContent("unclassified backend response");
    fireEvent.click(button);
    const confirmed = await form.findByText(/Marisol Vega/);
    expect(confirmed).toHaveAttribute("role", "status");
    expect(confirmed).toHaveTextContent(`Caseload rally — Marisol Vega — ${t("steward.scanCheckedIn")}`);
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
    expect(code).toHaveValue("");
    expect(onNotice).not.toHaveBeenCalled();
    expect(api.scan.mock.calls).toEqual(Array.from({ length: 3 }, () => ["evt-2", "ABC1234"]));
  });

  it("scans a member QR with the rear camera, submits it once, and stops every track", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    const detect = vi.fn()
      .mockResolvedValueOnce([{ rawValue: "ABC1234" }])
      .mockResolvedValue([]);
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = detect;
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={onNotice} />);
    await startCamera();

    await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: { facingMode: { ideal: "environment" } },
    }), { timeout: 3_000 });
    await waitFor(() => expect(api.scan).toHaveBeenCalledWith("evt-1", "ABC1234"), { timeout: 3_000 });
    expect(api.scan).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Stop the camera" })).not.toBeInTheDocument();
  });

  it("keeps manual entry available and stops the camera on explicit stop and unmount", async () => {
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = vi.fn().mockResolvedValue([]);
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

    const view = render(<StewardView data={{ member: scanMember, events: scanEvents }} api={makeApi()} onNotice={() => {}} />);
    expect(await screen.findByPlaceholderText("7-character code")).toBeInTheDocument();
    await startCamera();
    expect(await screen.findByRole("button", { name: "Stop the camera" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop the camera" }));
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1), { timeout: 3_000 });

    await startCamera();
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    view.unmount();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it("explains unsupported camera scanning without removing the manual form", async () => {
    vi.stubGlobal("BarcodeDetector", undefined);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={makeApi()} onNotice={() => {}} />);
    expect(await screen.findByText("This browser cannot scan with the camera. Type the code instead.")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("7-character code")).toBeInTheDocument();
  });

  it("stops an acquired stream and keeps manual entry when camera startup is refused", async () => {
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = vi.fn().mockResolvedValue([]);
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new DOMException("denied", "NotAllowedError"));

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={makeApi()} onNotice={() => {}} />);
    await startCamera();
    expect(await screen.findByText("Camera access was refused. Type the code instead.")).toBeInTheDocument();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(screen.getByPlaceholderText("7-character code")).toBeInTheDocument();
  });

  it.each([
    ["SecurityError", "Camera access was refused. Type the code instead."],
    ["NotFoundError", "No usable camera was found. Type the code instead."],
    ["NotReadableError", "No usable camera was found. Type the code instead."],
    ["OverconstrainedError", "No usable camera was found. Type the code instead."],
    ["AbortError", "The camera could not start. Type the code instead."],
  ])("names the camera start failure %s without blaming permission unless it was refused", async (name, message) => {
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException("start failed", name));
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = vi.fn().mockResolvedValue([]);
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={makeApi()} onNotice={() => {}} />);
    await startCamera();
    expect(await screen.findByText(message)).toBeInTheDocument();
    if (name !== "SecurityError") {
      expect(screen.queryByText("Camera access was refused. Type the code instead.")).not.toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Use the camera" })).toBeEnabled();
    expect(screen.getByPlaceholderText("7-character code")).toBeInTheDocument();
  });

  it("says the camera is starting while the permission prompt is open", async () => {
    let resolveStream;
    const getUserMedia = vi.fn(() => new Promise((resolve) => { resolveStream = resolve; }));
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = vi.fn().mockResolvedValue([]);
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={makeApi()} onNotice={() => {}} />);
    await startCamera();
    const pending = await screen.findByRole("button", { name: "Starting the camera…" });
    // It stays focusable and refuses a second start while the
    // permission prompt is open.
    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(pending).toBeEnabled();
    fireEvent.click(pending);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Use the camera" })).not.toBeInTheDocument();
    resolveStream({ getTracks: () => [{ stop: vi.fn() }] });
    expect(await screen.findByRole("button", { name: "Stop the camera" })).toBeInTheDocument();
  });

  it("explains an unrelated QR code and submits a later valid check-in code only once", async () => {
    const api = makeApi();
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    const detect = vi.fn()
      .mockResolvedValue([{ rawValue: "ABCI234" }]);
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = detect;
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={() => {}} />);
    await startCamera();
    const message = "That code is not a check-in code. Ask the worker to open their check-in code in the app.";
    expect(await screen.findByText(message)).toHaveAttribute("aria-live", "polite");
    expect(api.scan).not.toHaveBeenCalled();
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 3_000 });
    expect(screen.getAllByText(message)).toHaveLength(1);
    detect.mockResolvedValue([{ rawValue: "0101010" }, { rawValue: "Z9Y8X7W" }]);
    await waitFor(() => expect(api.scan).toHaveBeenCalledWith("evt-1", "0101010"), { timeout: 3_000 });
    expect(api.scan).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it("stops the active camera when the steward changes the selected event", async () => {
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = vi.fn().mockResolvedValue([]);
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={makeApi()} onNotice={() => {}} />);
    await startCamera();
    expect(await screen.findByRole("button", { name: "Stop the camera" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Meeting"), { target: { value: "evt-2" } });
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    expect(screen.queryByRole("button", { name: "Stop the camera" })).not.toBeInTheDocument();
  });

  it("invalidates a deferred camera grant when the steward changes events", async () => {
    const api = makeApi();
    const stop = vi.fn();
    let resolveStream;
    const getUserMedia = vi.fn(() => new Promise((resolve) => { resolveStream = resolve; }));
    const detect = vi.fn().mockResolvedValue([{ rawValue: "ABC1234" }]);
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = detect;
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={() => {}} />);
    await startCamera();
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    fireEvent.change(screen.getByLabelText("Meeting"), { target: { value: "evt-2" } });
    resolveStream({ getTracks: () => [{ stop }] });

    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    expect(play).not.toHaveBeenCalled();
    expect(detect).not.toHaveBeenCalled();
    expect(api.scan).not.toHaveBeenCalled();
  });

  it("invalidates deferred playback when manual submission stops the camera", async () => {
    const api = makeApi();
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    let resolvePlay;
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => new Promise((resolve) => { resolvePlay = resolve; }));
    const detect = vi.fn().mockResolvedValue([{ rawValue: "ABC1234" }]);
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = detect;
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={() => {}} />);
    await startCamera();
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    fireEvent.change(screen.getByPlaceholderText("7-character code"), { target: { value: "ABC1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Check in worker" }));
    await waitFor(() => expect(api.scan).toHaveBeenCalledWith("evt-1", "ABC1234"), { timeout: 3_000 });
    resolvePlay();

    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    expect(detect).not.toHaveBeenCalled();
    expect(api.scan).toHaveBeenCalledTimes(1);
  });

  it("invalidates a deferred detector result when the steward stops scanning", async () => {
    const api = makeApi();
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
    let resolveDetect;
    const detect = vi.fn(() => new Promise((resolve) => { resolveDetect = resolve; }));
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = detect;
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={() => {}} />);
    await startCamera();
    fireEvent.click(await screen.findByRole("button", { name: "Stop the camera" }));
    await waitFor(() => expect(detect).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    resolveDetect([{ rawValue: "ABC1234" }]);

    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    expect(api.scan).not.toHaveBeenCalled();
  });

  it("shows the scanner's empty state when no events are on the calendar", async () => {
    render(<StewardView data={{ member: { initials: "SO" } }} api={makeApi()} onNotice={() => {}} />);
    expect(await screen.findByText("No upcoming meetings right now — scanning opens when a meeting is on the calendar.")).toBeInTheDocument();
  });

  it("keeps completed event history out of the check-in picker", async () => {
    render(
      <StewardView
        data={{
          member: scanMember,
          events: [
            ...scanEvents,
            { id: "evt-history", title: "Summer member meeting", dateLabel: "Thu, Jul 30", isPast: true, chapterId: "chapter-harbor" },
          ],
        }}
        api={makeApi()}
        onNotice={() => {}}
      />,
    );

    const picker = await screen.findByRole("combobox", { name: "Meeting" });
    expect(within(picker).getByRole("option", { name: "campaign meeting · Thu, Jul 30" })).toBeInTheDocument();
    expect(within(picker).queryByRole("option", { name: /Summer member meeting/ })).toBeNull();
  });

  it.each([
    ["en", "Meeting", "Under way", "Ended", "Started"],
    ["es", "Reunión", "En curso", "Finalizada", "Iniciada"],
  ])("labels check-in picker timing without changing option values (%s)", async (lang, eventLabel, underWay, ended, started) => {
    const events = [
      { title: "Work allocation briefing", timingStatus: "underWay" },
      { title: "Relief coverage meeting", timingStatus: "ended" },
      { title: "Shift handover update", timingStatus: "started" },
      { title: "Calendar deadline", eventDate: "2026-07-30", timingStatus: "started" },
      { title: "Cancelled briefing", cancelledAt: "2026-07-30T16:00:00Z", timingStatus: "underWay" },
    ].map((event, index) => ({ ...scanEvents[0], id: `event-${index}`, ...event }));
    render(<LanguageProvider lang={lang}><StewardView data={{ member: scanMember, events }} api={makeApi()} onNotice={() => {}} /></LanguageProvider>);
    const picker = await screen.findByRole("combobox", { name: eventLabel });
    const options = within(picker).getAllByRole("option");
    expect(options.map((option) => option.value)).toEqual(events.map((event) => event.id));
    expect(picker).toHaveValue(events[0].id);
    for (const [option, status] of [[options[0], underWay], [options[1], ended], [options[2], started]]) {
      expect(option).toHaveTextContent(`· ${status}`);
    }
    expect(options[3]).not.toHaveTextContent(started);
    expect(options[4]).not.toHaveTextContent(underWay);
  });

  // BUG-UG-STEWARD-SCAN-PICKER-LISTS-OTHER-CHAPTERS-EVENTS-20261125
  // (#10050, demo walk row 80): the member event feed also carries other
  // chapters' organization-wide and region-visible events, which
  // scan_event_checkin refuses. The picker offers only the steward's chapter.
  const otherChapterEvents = [
    { id: "evt-alder", title: "Alder Falls Residential: relief coverage update", dateLabel: "Fri, Nov 27", chapterId: "chapter-alder", isPublic: true },
    { id: "evt-eastgate", title: "Eastgate Campus: training access update", dateLabel: "Sat, Nov 28", chapterId: "chapter-eastgate", isPublicAcrossAgencies: true },
  ];

  it.each([
    ["en", "Meeting", "Scan check-ins", "Check in worker"],
    ["es", catalogue.es["steward.scanEventLabel"], catalogue.es["steward.scanTitle"], catalogue.es["steward.scanSubmit"]],
  ])("offers only the steward's own chapter's events in the check-in picker (%s)", async (lang, eventLabel, title, submit) => {
    const api = makeApi();
    render(
      <LanguageProvider lang={lang}>
        <StewardView data={{ member: scanMember, events: [otherChapterEvents[0], ...scanEvents, otherChapterEvents[1]] }} api={api} onNotice={() => {}} />
      </LanguageProvider>,
    );

    expect(await screen.findByText(title)).toBeInTheDocument();
    const picker = screen.getByRole("combobox", { name: eventLabel });
    expect(within(picker).getAllByRole("option").map((option) => option.value)).toEqual(["evt-1", "evt-2"]);
    expect(within(picker).queryByRole("option", { name: /Alder Falls|Eastgate Campus/ })).toBeNull();
    // The first own-chapter event is the default, so a scan never goes to
    // another chapter's event the server would refuse.
    fireEvent.change(screen.getByRole("textbox", { name: catalogue[lang]["steward.scanCodeLabel"] }), { target: { value: "abc1234" } });
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(api.scan).toHaveBeenCalledWith("evt-1", "abc1234"));
  });

  it.each(["en", "es"])("says no events are open for scanning when only other chapters have upcoming events (%s)", async (lang) => {
    render(
      <LanguageProvider lang={lang}>
        <StewardView data={{ member: scanMember, events: otherChapterEvents }} api={makeApi()} onNotice={() => {}} />
      </LanguageProvider>,
    );
    expect(await screen.findByText(catalogue[lang]["steward.scanEmpty"])).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: catalogue[lang]["steward.scanEventLabel"] })).toBeNull();
  });

  // Regression (L17): the busy guard used to be a single string, so a second
  // action overwrote the first key and whichever call settled first cleared it
  // — re-enabling a button whose write was still in flight. Acknowledge req-1
  // and close req-2 concurrently, then settle only the FIRST: the second must
  // still read as busy.
  it("tracks each in-flight action under its own busy key", async () => {
    const api = makeApi();
    const settle = [];
    api.triage.mockImplementation(() => new Promise((resolve) => { settle.push(resolve); }));
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);

    const acknowledge = await screen.findByRole("button", { name: "Acknowledge" });
    // req-1 is "requested" (Acknowledge + Close); req-2 is "acknowledged" (Close only).
    const closeButtons = screen.getAllByRole("button", { name: "Close" });
    fireEvent.click(acknowledge);
    fireEvent.click(closeButtons[1]);
    await confirmClose();
    await waitFor(() => expect(api.triage).toHaveBeenCalledTimes(2));
    // Pending, not natively disabled, so focus stays on them.
    await waitFor(() => expect(closeButtons[1]).toHaveAttribute("aria-disabled", "true"));
    expect(acknowledge).toHaveAttribute("aria-disabled", "true");

    // Only the acknowledge call resolves. The close is untouched by it.
    settle[0]({});
    await waitFor(() => expect(acknowledge).not.toHaveAttribute("aria-disabled"));
    expect(screen.getAllByRole("button", { name: "Close" })[1]).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps Return disabled until a note is entered, then returns with it", async () => {
    const api = makeApi();
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    const returnButton = screen.getByRole("button", { name: "Return with note" });
    expect(returnButton).toHaveAttribute("aria-disabled", "true");
    expect(returnButton).toHaveAccessibleDescription("Write a note to return the form.");
    fireEvent.change(screen.getByPlaceholderText("What needs to change before this is ready…"), { target: { value: "Add the incident date" } });
    expect(returnButton).not.toHaveAttribute("aria-disabled");
    fireEvent.click(returnButton);
    await waitFor(() => expect(api.returnForm).toHaveBeenCalledWith("form-inbox-1", "Add the incident date"));
  });

  it.each([
    ["en", "returnForm", "steward.returnWithNote", "steward.reviewReturned"],
    ["es", "approveForm", "steward.approve", "steward.reviewApproved"],
  ])("keeps ordinary form review refusals beside the pressed controls (%s)", async (lang, method, action, success) => {
    const api = makeApi();
    api[method].mockRejectedValueOnce(new Error("raw backend refusal"));
    const onNotice = vi.fn();
    const t = (key) => translate(lang, key);
    render(<LanguageProvider lang={lang}>
      <StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />
    </LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    const dialog = within(screen.getByRole("dialog"));
    const button = dialog.getByRole("button", { name: t(action) });
    await waitFor(() => expect(dialog.getByRole("button", { name: t("steward.approve") })).toBeEnabled());
    const note = dialog.getByRole("textbox", { name: t("steward.noteLabel") });
    fireEvent.change(note, { target: { value: "Add the incident date" } });
    button.focus();
    fireEvent.click(button);

    const refusal = await within(button.closest("form")).findByRole("alert");
    expect(refusal).toHaveTextContent(t("steward.reviewFailed"));
    expect(refusal).not.toHaveTextContent("raw backend refusal");
    expect(note).toHaveValue("Add the incident date");
    expect(button).toHaveFocus();
    expect(onNotice).not.toHaveBeenCalled();

    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api[method].mock.calls.map(([id, value]) => [id, value])).toEqual([
      ["form-inbox-1", "Add the incident date"], ["form-inbox-1", "Add the incident date"],
    ]);
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(t(success));
  });
});

// BUG-UG-FORMS-REVIEW-LATE-REPLY-CLOSES-ANOTHER-MEMBERS-REVIEW-20261119
//: the review dialog can be closed while its action runs. When the
// steward has opened another member's form and is writing a note there, the
// first form's late reply must not close that review or lose its note; the
// inbox is still read again so the first form shows its new status.
describe("a late reply to one member's form review (#9200)", () => {
  const notePlaceholder = "What needs to change before this is ready…";
  const changed = () => Object.assign(new Error("form changed since review"), { code: "PT409", details: "form_changed_since_review" });

  async function returnJordanThenOpenAva(api, onNotice) {
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    fireEvent.change(screen.getByPlaceholderText(notePlaceholder), { target: { value: "Add the incident date" } });
    fireEvent.click(screen.getByRole("button", { name: "Return with note" }));
    await waitFor(() => expect(api.returnForm).toHaveBeenCalledWith("form-inbox-1", "Add the incident date"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: catalogue.en["dialogs.close"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: new RegExp(desk.formsInbox[1].memberName) }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(desk.formsInbox[1].memberName);
    fireEvent.change(within(dialog).getByPlaceholderText(notePlaceholder), { target: { value: "Note for Ava" } });
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
    return dialog;
  }

  it("leaves the open review and its note alone when the first form's return succeeds late, and reads the inbox again", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    let settle;
    api.returnForm.mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));
    const dialog = await returnJordanThenOpenAva(api, onNotice);
    await act(async () => { settle({}); });
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(catalogue.en["steward.reviewReturned"]));
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(dialog).toHaveTextContent(desk.formsInbox[1].memberName);
    expect(within(dialog).getByPlaceholderText(notePlaceholder)).toHaveValue("Note for Ava");
  });

  it("leaves the open review and its note alone when the first form's refusal (changed since review) lands late", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    let refuse;
    api.returnForm.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    const dialog = await returnJordanThenOpenAva(api, onNotice);
    await act(async () => { refuse(changed()); });
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(catalogue.en["steward.reviewChangedSinceRead"]));
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(dialog).toHaveTextContent(desk.formsInbox[1].memberName);
    expect(within(dialog).getByPlaceholderText(notePlaceholder)).toHaveValue("Note for Ava");
  });

  it("keeps a late ordinary form review refusal out of the next member's review", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    let refuse;
    api.returnForm.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    const dialog = await returnJordanThenOpenAva(api, onNotice);
    await act(async () => { refuse(new Error("raw backend refusal")); });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(dialog).getByPlaceholderText(notePlaceholder)).toHaveValue("Note for Ava");
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("still closes the review when its own return succeeds", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    fireEvent.change(screen.getByPlaceholderText(notePlaceholder), { target: { value: "Add the incident date" } });
    fireEvent.click(screen.getByRole("button", { name: "Return with note" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(catalogue.en["steward.reviewReturned"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
  });
});

// BUG-UG-FORMS-REVIEW-LATE-FILING-STATUS-DISABLES-ANOTHER-MEMBERS-APPROVE-20261119
//: a filing-status read for one member's
// form that finishes after the steward moved to another member's review
// leaves that review's filing status, Approve and note alone. A read for the
// form that is still open updates it as before (the re-check and stale-file
// tests above).
describe("a late filing-status read for one member's form (#9213)", () => {
  const notePlaceholder = "What needs to change before this is ready…";
  const current = { filerSigned: true, attachments: [{ id: "att-1", filename: "schedule.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: true }] };
  const stale = { filerSigned: true, attachments: [{ id: "att-1", filename: "schedule.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: false }] };
  const avaStatus = { filerSigned: true, attachments: [{ id: "att-9", filename: "letter.pdf", confirmedAt: "2026-08-12T12:00:00Z", scanCurrent: true }] };

  async function closeAndOpenAva() {
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: catalogue.en["dialogs.close"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: new RegExp(desk.formsInbox[1].memberName) }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(desk.formsInbox[1].memberName);
    fireEvent.change(within(dialog).getByPlaceholderText(notePlaceholder), { target: { value: "Note for Ava" } });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Approve" })).toBeEnabled());
    return dialog;
  }

  function expectAvaUntouched(dialog) {
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(dialog).toHaveTextContent(desk.formsInbox[1].memberName);
    expect(within(dialog).getByPlaceholderText(notePlaceholder)).toHaveValue("Note for Ava");
    expect(within(dialog).getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(within(dialog).queryByRole("button", { name: /Re-check this file/ })).toBeNull();
  }

  it("keeps Ava's Approve when Jordan's approval is refused late for an attachment that needs a current inspection", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    let jordanReads = 0;
    api.formFilingStatus.mockImplementation(async (id) => (id === "form-inbox-1" ? (jordanReads++ === 0 ? current : stale) : avaStatus));
    let refuse;
    api.approveForm.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(api.approveForm).toHaveBeenCalledTimes(1));
    const dialog = await closeAndOpenAva();
    await act(async () => { refuse(new Error("Form: form has an attachment without a current inspection")); });
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(
      "These attachments need a fresh safety check before you can approve: schedule.pdf. Re-check each one above.",
    ));
    expect(api.formFilingStatus).toHaveBeenCalledWith("form-inbox-1");
    expectAvaUntouched(dialog);
  });

  it("keeps Ava's Approve when Jordan's attachment re-check finishes after Ava's review was opened", async () => {
    const api = makeApi();
    const onNotice = vi.fn();
    let jordanReads = 0;
    api.formFilingStatus.mockImplementation(async (id) => (id === "form-inbox-1" ? (jordanReads++ === 0 ? stale : current) : avaStatus));
    let finishRecheck;
    api.recheckFormFile = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finishRecheck = resolve; }));
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Re-check this file: schedule.pdf" }));
    await waitFor(() => expect(api.recheckFormFile).toHaveBeenCalledWith("att-1"));
    const dialog = await closeAndOpenAva();
    await act(async () => { finishRecheck({ fileId: "att-1", status: "clean" }); });
    await waitFor(() => expect(jordanReads).toBe(2));
    expectAvaUntouched(dialog);
  });
});

// REQ-UG-DORMANT-62-ADMIN-MFA-RESET-LEGAL-HOLD-20260917: the preservation
// order marker on the desk and in the thread dialog. Only a server-confirmed
// `true` renders the chip; an unknown status (no read, failed read) must not
// read as "not held". Place/release render only when the server says the
// caller can manage — never from a client-side role guess.
describe("conversation legal hold on the steward desk", () => {
  function heldDesk(legalHold) {
    return { ...desk, threads: desk.threads.map((row) => ({ ...row, legalHold })) };
  }

  it("marks a held conversation on its row and in the dialog, and hides the controls from a steward", async () => {
    const api = makeApi();
    api.loadDesk = vi.fn().mockResolvedValue(heldDesk(true));
    api.loadLegalHold = vi.fn().mockResolvedValue({ held: true, reasonCode: null, placedAt: null, canManage: false });
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={() => {}} />);
    const row = (await screen.findByText("They mandated me again last night.")).closest("button");
    expect(within(row).getByText("Legal hold")).toBeInTheDocument();
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    const marker = await within(dialog).findByTestId("legal-hold-marker");
    expect(marker).toHaveTextContent("Under legal hold");
    // A steward sees the order, never the reason, and gets no button.
    expect(marker).not.toHaveTextContent("Arbitration");
    expect(within(dialog).queryByRole("button", { name: /legal hold/i })).not.toBeInTheDocument();
    expect(api.loadLegalHold).toHaveBeenCalledWith("conv-1");
  });

  it("renders no chip for an unknown status and no marker or controls for an api double without the read", async () => {
    const api = makeApi();
    api.loadDesk = vi.fn().mockResolvedValue(heldDesk(null));
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={() => {}} />);
    const row = (await screen.findByText("They mandated me again last night.")).closest("button");
    expect(within(row).queryByText("Legal hold")).not.toBeInTheDocument();
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    await within(dialog).findByPlaceholderText("Reply as Committee…");
    expect(within(dialog).queryByTestId("legal-hold-marker")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /legal hold/i })).not.toBeInTheDocument();
  });

  it("lets an organization admin place a hold from the dialog and reflects it on the row at once", async () => {
    const api = makeApi();
    let status = { held: false, reasonCode: null, placedAt: null, canManage: true };
    api.loadDesk = vi.fn().mockResolvedValue(heldDesk(false));
    api.loadLegalHold = vi.fn(async () => status);
    api.placeLegalHold = vi.fn(async (_, reasonCode) => { status = { ...status, held: true, reasonCode, placedAt: "2026-09-17T12:00:00Z" }; return { held: true, reasonCode }; });
    const onNotice = vi.fn();
    render(<StewardView data={{ member: { id: "admin-1", initials: "AR" }, roles: ["admin"] }} api={api} onNotice={onNotice} />);
    const row = (await screen.findByText("They mandated me again last night.")).closest("button");
    expect(within(row).queryByText("Legal hold")).not.toBeInTheDocument();
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Place legal hold" }));
    // Nothing is sent until the reason is confirmed.
    expect(api.placeLegalHold).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Reason for the hold" }), { target: { value: "agency_charge" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Place hold" }));
    await waitFor(() => expect(api.placeLegalHold).toHaveBeenCalledWith("conv-1", "agency_charge"));
    expect(onNotice).toHaveBeenCalledWith("Legal hold placed — this conversation is now preserved.");
    expect(await within(dialog).findByTestId("legal-hold-marker")).toHaveTextContent("Agency charge");
    // The list row behind the dialog carries the chip without a desk reload.
    expect(within(row).getByText("Legal hold")).toBeInTheDocument();
    expect(await within(dialog).findByRole("button", { name: "Release legal hold" })).toBeInTheDocument();
  });
});

const caseWriteRow = {
  id: "case-1",
  subjectUserId: "member-1",
  reference: "GRV-1",
  title: "Schedule case",
  memberName: "Proof member",
  memberInitials: "PM",
  status: "active",
  step: "Intake",
  caseType: "Scheduling",
  updates: [],
  updatesTotal: 0,
};

const caseWriteDesk = {
  caseload: [caseWriteRow],
  queue: [],
  threads: [],
  broadcasts: [],
  formsInbox: [],
  formTemplateVersions: [],
  kpis: {},
};

const caseWritePayload = {
  scope: {
    id: "case-1",
    organization_id: "org-1",
    chapter_id: "ch-1",
    step: "Intake",
    status: "active",
    is_restricted: false,
  },
  strength: [],
  deadlines: [],
  checklists: [],
  transitions: [],
  alerts: [],
  management: [],
  retaliation: [],
  links: [],
  reminders: [],
};

const accessActor = {
  userId: "steward-sam",
  selectedOrganizationId: "org-1",
  roles: ["steward"],
  membershipStatus: "active",
};

describe("steward plane case writes and access history", () => {
  // #14598: the write records the member's updated_case entry in its own
  // transaction; the desk sends none after it and only rereads.
  it("rereads the caseload after a steward saves a case-tools write and sends no updated_case of its own", async () => {
    const api = {
      ...makeApi(),
      loadDesk: vi.fn().mockResolvedValue(caseWriteDesk),
      recordAccess: vi.fn().mockResolvedValue({ ok: true }),
      loadCaseworkCase: vi.fn().mockResolvedValue(caseWritePayload),
      createCaseDeadline: vi.fn().mockResolvedValue({}),
      scoreCase: vi.fn(),
      setCaseRestriction: vi.fn(),
      requestDeadlineExtension: vi.fn(),
      decideDeadlineExtension: vi.fn(),
      advanceCaseStep: vi.fn(),
      createCaseAlert: vi.fn(),
      acknowledgeCaseAlert: vi.fn(),
      createCaseReminder: vi.fn(),
      setReminderStatus: vi.fn(),
      setChecklistItem: vi.fn(),
      logManagementBehavior: vi.fn(),
      addManagementAddendum: vi.fn(),
      linkCases: vi.fn(),
    };
    render(
      <StewardView
        data={{ member: { initials: "SO" } }}
        accessActor={accessActor}
        api={api}
        onNotice={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /GRV-1/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Issue tools")).toBeInTheDocument();
    await waitFor(() => expect(api.recordAccess).toHaveBeenCalledWith(accessActor, expect.objectContaining({
      action: "viewed_case",
      entityId: "case-1",
    })));

    await openCaseToolsTab("steps", dialog);
    const deadline = within(dialog).getByRole("heading", { name: "Deadline center" }).closest("article");
    openCaseToolsForm("New deadline", deadline);
    fireEvent.change(within(deadline).getByLabelText("Deadline label"), { target: { value: "Arbitration filing" } });
    fireEvent.change(within(deadline).getByLabelText("Due date and time"), { target: { value: "2026-09-10T12:00" } });
    fireEvent.click(within(deadline).getByRole("button", { name: "Add deadline" }));

    const deskReads = api.loadDesk.mock.calls.length;
    await waitFor(() => expect(api.createCaseDeadline).toHaveBeenCalled());
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(deskReads));
    expect(api.recordAccess.mock.calls.filter(([, event]) => event.action === "updated_case")).toEqual([]);
  });

  it("opens a case without waiting when the desk has no access-logging adapter", async () => {
    const api = {
      ...makeApi(),
      loadDesk: vi.fn().mockResolvedValue(caseWriteDesk),
      loadCaseworkCase: vi.fn().mockResolvedValue(caseWritePayload),
    };
    expect(api.recordAccess).toBeUndefined();
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /GRV-1/ }));
    expect(await screen.findByRole("dialog", { name: /GRV-1/ })).toBeInTheDocument();
  });
});

// The case facts are read-only and the steward's writes live in the case
// tools below them; the desk also carries the steward's private reminders.
// Union Ground issues have no grievance procedure,
// so the facts offer no step or article and no step editor.
describe("steward desk case controls entry and private reminders", () => {
  it("offers no step facts or step editor while case tools load, fail, and recover", async () => {
    let rejectRead, resolveRetry;
    const read = new Promise((resolve, reject) => { rejectRead = reject; });
    const retry = new Promise((resolve) => { resolveRetry = resolve; });
    const api = {
      ...makeApi(),
      loadDesk: vi.fn().mockResolvedValue({ ...caseWriteDesk, caseload: [{ ...caseWriteRow, articles: "Art. 12" }] }),
      loadCaseworkCase: vi.fn().mockReturnValueOnce(read).mockReturnValueOnce(retry),
    };
    render(<StewardView data={{ member: {} }} api={api} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /GRV-1/ }));
    const dialog = await screen.findByRole("dialog");
    const facts = dialog.querySelector(".detail-facts");
    expect(within(facts).getByText("Scheduling")).toBeInTheDocument();
    // A step or contract article carried on the row never becomes a fact.
    expect(within(facts).queryByText("Intake")).toBeNull();
    expect(within(facts).queryByText("Art. 12")).toBeNull();
    expect(within(facts).queryByText(/^(Step|Articles)$/)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Change step or add a deadline" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /change step/i })).toBeNull();
    await act(async () => rejectRead(new Error("offline")));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Try again" }));
    await act(async () => resolveRetry(caseWritePayload));
    await openCaseToolsTab("steps", dialog);
    const deadline = (await within(dialog).findByRole("heading", { name: "Deadline center" })).closest("article");
    expect(within(dialog).queryByRole("heading", { name: "Step progression" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /change step/i })).toBeNull();
    // Deadline kinds are response and follow-up only.
    openCaseToolsForm("New deadline", deadline);
    expect([...deadline.querySelectorAll('select[name="kind"] option')].map((option) => option.value)).toEqual(["response", "follow_up"]);
  });

  it("reads back a committed rename with no access write after it", async () => {
    const title = "Overtime denial";
    let currentDesk = caseWriteDesk;
    let currentCase = { ...caseWritePayload, scope: { ...caseWritePayload.scope, title: caseWriteRow.title } };
    const api = {
      ...makeApi(),
      loadDesk: vi.fn(async () => currentDesk),
      loadCaseDashboards: vi.fn().mockResolvedValue({ byStep: [], dueSoon: [], overdue: [], byAssignee: [], medianDays: [] }),
      recordAccess: vi.fn().mockResolvedValue({ ok: true }),
      loadCaseworkCase: vi.fn(async () => currentCase),
      renameCase: vi.fn(async () => {
        currentDesk = { ...caseWriteDesk, caseload: [{ ...caseWriteRow, title }] };
        currentCase = { ...currentCase, scope: { ...currentCase.scope, title } };
        return { changed: true };
      }),
      listPrivateReminders: vi.fn().mockResolvedValue([{ id: "r-1", title: "Filing window closes", remindOn: "2026-10-16", caseId: null, caseReference: null }]),
    };
    render(<StewardView data={{ member: {} }} accessActor={accessActor} api={api} onNotice={vi.fn()} />);
    await screen.findByRole("option", { name: "GRV-1 · Schedule case" });
    fireEvent.click(await screen.findByRole("button", { name: /GRV-1/ }));
    const dialog = await screen.findByRole("dialog");
    const section = (await within(dialog).findByRole("heading", { name: "Issue title" })).closest("article");
    openCaseToolsForm("Change the title", section);
    fireEvent.change(within(section).getByLabelText("New title"), { target: { value: title } });
    fireEvent.click(within(section).getByRole("button", { name: "Rename issue" }));
    expect(await within(dialog).findByRole("heading", { name: `GRV-1 — ${title}` })).toBeInTheDocument();
    await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenCalledTimes(2));
    expect(await within(section).findByText(title)).toBeInTheDocument();
    // Only the open was recorded; the rename records its own entry (#14598).
    expect(api.recordAccess.mock.calls.map(([, event]) => event.action)).toEqual(["viewed_case"]);
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /GRV-1.*Overtime denial/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: `GRV-1 · ${title}` })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "GRV-1 · Schedule case" })).toBeNull();
  });

  it("lists private reminders on the desk and opens a case with no step editor", async () => {
    const api = {
      ...makeApi(),
      loadDesk: vi.fn().mockResolvedValue(caseWriteDesk),
      recordAccess: vi.fn().mockResolvedValue({ ok: true }),
      loadCaseworkCase: vi.fn().mockResolvedValue(caseWritePayload),
      listPrivateReminders: vi.fn().mockResolvedValue([{ id: "r-1", title: "Filing window closes", remindOn: "2026-10-16", caseId: null, caseReference: null }]),
      savePrivateReminder: vi.fn(),
      attachPrivateReminder: vi.fn(),
      archivePrivateReminder: vi.fn(),
    };
    render(<StewardView data={{ member: { initials: "SO" } }} accessActor={accessActor} api={api} onNotice={() => {}} />);
    expect(await screen.findByText("Filing window closes")).toBeInTheDocument();
    expect(screen.getByText("My private reminders")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /GRV-1/ }));
    const dialog = await screen.findByRole("dialog");
    await openCaseToolsTab("steps", dialog);
    expect(await within(dialog).findByRole("heading", { name: "Deadline center" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("heading", { name: "Step progression" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Change step or add a deadline" })).toBeNull();
    expect(dialog.querySelector('[id^="casework-step-"]')).toBeNull();
  });
});

// UX-UG-WORDING-AND-SPANISH-GAPS-FROM-REVIEWS-20261117 (
// 386, from the  review): a function-missing answer to Approve used to
// reach the steward as the driver's English ("Approve form: Could not find the
// function ..."). It now reads as the shared service-busy sentence; the note
// typed stays and the approval is sent once.
describe("form approval refused because the function is missing", () => {
  it.each(["PGRST202", "42883"])("shows the service-busy sentence, never the driver text, for %s", async (code) => {
    const { approveForm } = await import("../src/lib/memberApi.js");
    const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: { code, message: "Could not find the function public.approve_form" }, status: 404 })
      .mockResolvedValue({ data: { status: "approved" }, error: null });
    const api = makeApi();
    api.approveForm = vi.fn((...args) => approveForm({ rpc }, ...args));
    const onNotice = vi.fn();
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "My review note" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const alert = await within(screen.getByRole("dialog")).findByRole("alert");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("textbox")).toHaveValue("My review note");
    expect(alert).toHaveTextContent(catalogue.en["error.serviceBusy"]);
    expect(alert).not.toHaveTextContent("Could not find the function");
    expect(onNotice).not.toHaveBeenCalled();
  });
});

// Each steward desk control that starts a write stays focusable
// as a pending control while that write runs, refuses a second activation,
// and its write takes a synchronous lock. Each test turns the browser's focus
// fixup on (expectHeldWriteFocus, expectPendingFocus).
describe("steward desk controls keep focus while their own writes run", () => {
  const openThread = async (api, props = {}) => {
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={() => {}} {...props} />);
    fireEvent.click(await screen.findByText("They mandated me again last night."));
    return screen.findByRole("dialog", { name: "Renata Cole" });
  };

  it("keeps an email intake action focused, and lets one tick review the row once", async () => {
    const api = makeApi();
    api.listEmailIntakes = vi.fn().mockResolvedValue([{
      id: "email-1", status: "reviewing", subject: "Worker Follow-up", from: "member@example.test",
      text: "Please contact me.", receivedAt: "2026-08-13T12:00:00Z",
    }]);
    api.reviewEmailIntake = vi.fn().mockResolvedValue({ updated: true });
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    const accept = await screen.findByRole("button", { name: "Accept" });
    const reject = screen.getByRole("button", { name: "Reject" });
    await expectOneWriteFromOneTick(api.reviewEmailIntake, [() => fireEvent.click(accept), () => fireEvent.click(reject)]);
    await waitFor(() => expect(accept).not.toHaveAttribute("aria-disabled"));
    await expectHeldWriteFocus(api.reviewEmailIntake, accept);
    expect(api.reviewEmailIntake).toHaveBeenLastCalledWith("email-1", "accept");
  });

  it("keeps Acknowledge focused while its triage runs", async () => {
    const api = makeApi();
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    const acknowledge = await screen.findByRole("button", { name: "Acknowledge" });
    await expectHeldWriteFocus(api.triage, acknowledge);
    expect(api.triage).toHaveBeenCalledWith("req-1", "acknowledge");
  });

  it("keeps Check in worker and Use the camera focusable while a check-in runs", async () => {
    class BarcodeDetectorMock {
      static getSupportedFormats = vi.fn().mockResolvedValue(["qr_code"]);
      detect = vi.fn().mockResolvedValue([]);
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetectorMock);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn() } });
    const api = makeApi();
    render(<StewardView data={{ member: scanMember, events: scanEvents }} api={api} onNotice={() => {}} />);
    const camera = await screen.findByRole("button", { name: "Use the camera" });
    await waitFor(() => expect(camera).toBeEnabled(), { timeout: 3_000 });
    fireEvent.change(screen.getByPlaceholderText("7-character code"), { target: { value: "abc1234" } });
    const checkIn = screen.getByRole("button", { name: "Check in worker" });
    await expectHeldWriteFocus(api.scan, checkIn, () => {
      fireEvent.click(checkIn);
      if (api.scan.mock.calls.length === 1) {
        expect(camera).toHaveAttribute("aria-disabled", "true");
        expect(camera).toBeEnabled();
        fireEvent.click(camera);
        expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
      }
    });
    expect(api.scan).toHaveBeenCalledWith("evt-1", "abc1234");
  });

  it("keeps Approve focused while the review's approval runs", async () => {
    const api = makeApi();
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    expect(await screen.findByText(/^Signed by Jordan Mills\./)).toBeInTheDocument();
    const approve = screen.getByRole("button", { name: "Approve" });
    await expectHeldWriteFocus(api.approveForm, approve);
    expect(api.approveForm).toHaveBeenCalledWith("form-inbox-1", "", expect.objectContaining({ templateKey: "grievance" }));
  });

  it("keeps a review's actions under one lock, so one tick starts one write", async () => {
    const api = makeApi();
    render(<StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Workplace issue report/ }));
    expect(await screen.findByText(/^Signed by Jordan Mills\./)).toBeInTheDocument();
    const start = screen.getByRole("button", { name: "Start review" });
    const approve = screen.getByRole("button", { name: "Approve" });
    await expectOneWriteFromOneTick([api.startFormReview, api.approveForm], [() => fireEvent.click(start), () => fireEvent.click(approve)]);
  });

  it("keeps Send reply focused while the reply sends", async () => {
    const api = makeApi();
    const dialog = await openThread(api);
    fireEvent.change(within(dialog).getByPlaceholderText("Reply as Committee…"), { target: { value: "On it today." } });
    const send = within(dialog).getByRole("button", { name: "Send reply" });
    await expectHeldWriteFocus(api.reply, send);
    expect(api.reply).toHaveBeenCalledWith("conv-1", "On it today.", expect.any(String));
  });

  it("keeps Cancel scheduled send focused while it cancels", async () => {
    const api = makeApi();
    api.listScheduled = vi.fn().mockResolvedValue([{ id: "sched-1", conversation_id: "conv-1", body: "Follow up tomorrow", scheduled_for: "2026-09-18T12:00:00Z", status: "pending" }]);
    api.cancelScheduled = vi.fn().mockResolvedValue({ cancelled: true });
    const dialog = await openThread(api);
    const cancel = await within(dialog).findByRole("button", { name: "Cancel scheduled send" });
    await expectHeldWriteFocus(api.cancelScheduled, cancel);
    expect(api.cancelScheduled).toHaveBeenCalledWith("sched-1");
  });

  it("keeps Save private note focused while the note saves", async () => {
    const api = { ...makeApi(), listContactNotes: vi.fn().mockResolvedValue([]), createContactNote: vi.fn().mockResolvedValue({ id: "note-1" }) };
    const dialog = await openThread(api);
    fireEvent.change(within(dialog).getByPlaceholderText("Add a staff-only contact note…"), { target: { value: "Prefers calls after 3 PM" } });
    const save = within(dialog).getByRole("button", { name: "Save private note" });
    await expectHeldWriteFocus(api.createContactNote, save);
    expect(api.createContactNote).toHaveBeenCalledWith("conv-1", "Prefers calls after 3 PM", null);
  });

  it("keeps Create campaign-only meeting focused while the event is created", async () => {
    const api = { ...makeApi(), createEventFromMessage: vi.fn().mockResolvedValue({ created: true }) };
    const dialog = await openThread(api, { canCreateMessageEvent: true });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create meeting" }));
    for (const [label, value] of [
      ["Meeting ID", "overtime-meeting"], ["Meeting title", "Overtime meeting"], ["Starts", "2026-11-20T18:00"],
      ["Location", "Union hall"], ["Public summary", "Overtime rules."], ["Check-in code", "SG-ABC123"],
    ]) fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    const create = within(dialog).getByRole("button", { name: "Create campaign-only meeting" });
    await expectHeldWriteFocus(api.createEventFromMessage, create);
    expect(api.createEventFromMessage).toHaveBeenCalledWith("m-1", expect.objectContaining({ title: "Overtime meeting" }));
  });

  it("keeps a broadcast's Archive focusable while it runs", async () => {
    const api = makeApi();
    let release;
    api.retract = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    render(<StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />);
    const retract = await screen.findByRole("button", { name: "Archive “Card-count update”" });
    fireEvent.click(retract);
    fireEvent.click(within(await screen.findByTestId("confirm-action")).getByRole("button", { name: "Archive notice" }));
    await waitFor(() => expect(api.retract).toHaveBeenCalledTimes(1));
    try {
      await expectPendingFocus(retract);
      fireEvent.click(retract);
      expect(screen.queryByTestId("confirm-action")).toBeNull();
    } finally {
      await act(async () => { release({}); });
    }
  });
});
