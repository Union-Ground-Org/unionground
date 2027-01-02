import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { NotificationOpenContext } from "../src/lib/notificationOpenContext.js";
import { StewardView } from "../src/views/StewardView.jsx";

const actor = {
  userId: "steward-sam",
  selectedOrganizationId: "org-a",
  roles: ["steward"],
  membershipStatus: "active",
};

const cases = [
  {
    id: "case-a",
    subjectUserId: "member-a",
    memberName: "Renata Cole",
    memberInitials: "RC",
    reference: "GRV-2026-014",
    title: "Mandated overtime without notice",
    caseType: "Grievance",
    articles: "Art. 21 §3",
    step: "Step 2",
    status: "active",
    deadline: "2026-10-15",
    updatedAt: "2026-09-20T12:00:00Z",
    assignedAt: "2026-09-18T09:00:00Z",
    coordinatorName: "Dana Ortiz",
    updates: [],
    updatesTotal: 0,
  },
  {
    id: "case-b",
    subjectUserId: "member-b",
    memberName: "Devon Pratt",
    memberInitials: "DP",
    reference: "GRV-2026-015",
    title: "Denied schedule accommodation",
    caseType: "Grievance",
    articles: "",
    step: "Step 1",
    status: "active",
    deadline: "2026-10-20",
    updatedAt: "2026-09-20T13:00:00Z",
    assignedAt: "2026-09-19T09:00:00Z",
    coordinatorName: null,
    updates: [],
    updatesTotal: 0,
  },
];

const threads = [
  {
    id: "thread-a",
    memberName: "Renata Cole",
    memberInitials: "RC",
    preview: "They mandated me again last night.",
    updatedAt: "2026-09-20T14:00:00Z",
    awaitingReply: true,
    messages: [{
      id: "message-a",
      sender_kind: "member",
      sender_name: "Renata Cole",
      body: "They mandated me again last night.",
      created_at: "2026-09-20T14:00:00Z",
    }],
  },
  {
    id: "thread-b",
    memberName: "Devon Pratt",
    memberInitials: "DP",
    preview: "Can we review my schedule request?",
    updatedAt: "2026-09-20T15:00:00Z",
    awaitingReply: false,
    messages: [{
      id: "message-b",
      sender_kind: "member",
      sender_name: "Devon Pratt",
      body: "Can we review my schedule request?",
      created_at: "2026-09-20T15:00:00Z",
    }],
  },
];

function desk(overrides = {}) {
  return {
    caseload: cases,
    caseloadUnavailable: false,
    caseloadTruncated: false,
    caseUpdatesUnavailable: false,
    queue: [{
      id: "request-a",
      memberName: "Avery Rivera",
      memberInitials: "AR",
      lessonLabel: "",
      status: "requested",
      createdAt: "2026-09-20T16:00:00Z",
    }],
    threads,
    broadcasts: [],
    formsInbox: [],
    formTemplateVersions: [],
    kpis: { openRequests: 1, membersCovered: 2, awaitingReply: 1, broadcasts30d: 0 },
    ...overrides,
  };
}

function makeApi(readDesk = () => desk()) {
  return {
    loadDesk: vi.fn(async () => structuredClone(readDesk())),
    recordAccess: vi.fn().mockResolvedValue({ ok: true }),
    triage: vi.fn().mockResolvedValue({}),
    reply: vi.fn().mockResolvedValue({}),
    publish: vi.fn().mockResolvedValue({}),
    retract: vi.fn().mockResolvedValue({}),
    startFormReview: vi.fn().mockResolvedValue({}),
    approveForm: vi.fn().mockResolvedValue({}),
    returnForm: vi.fn().mockResolvedValue({}),
    approveAndOpenCase: vi.fn().mockResolvedValue({}),
    scan: vi.fn().mockResolvedValue({}),
  };
}

function renderDesk(api, lang = "en") {
  return render(
    <LanguageProvider lang={lang}>
      <StewardView
        data={{ member: { id: actor.userId, initials: "SO" }, events: [] }}
        accessActor={actor}
        api={api}
        onNotice={() => {}}
      />
    </LanguageProvider>,
  );
}

function finishDialogClose() {
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
}

async function reloadDeskBehindDialog(api) {
  fireEvent.click(screen.getByRole("button", { name: "Acknowledge", hidden: true }));
  await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
}

afterEach(() => {
  window.history.replaceState({}, "", "/m/steward");
});

describe("steward desk deep links", () => {
  it("keeps the switch refusal inline and loads a linked issue only in its selected section", async () => {
    const path = "/m/steward/workplace-issues?issue=i1";
    window.history.replaceState({}, "", path);
    const api = makeApi();
    const get = vi.fn(async () => { throw Object.assign(new Error("refused"), { hint: "other_chapter", code: "42501" }); });
    const list = vi.fn(async () => ({ issues: [], counts: { open: 0 }, worksites: [] }));
    const desk = (tracker) => (
      <LanguageProvider lang="es">
        <WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()} menu={false}>
          <StewardView data={{ member: { id: actor.userId, chapterId: "ch-1" }, events: [] }}
            accessActor={actor} api={api} workplaceIssues={{ api: tracker }} onNotice={vi.fn()} />
        </WorkspacePages>
      </LanguageProvider>
    );
    const { rerender } = render(desk(null));
    expect(await screen.findByText(/El registro de asuntos del lugar de trabajo todavía no/)).toHaveAttribute("role", "status");
    rerender(desk({ list, get }));
    expect(await screen.findByText(/Este asunto pertenece a una campaña/)).toHaveAttribute("role", "alert");
    expect(get).toHaveBeenCalledWith("i1");
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ chapterId: "ch-1" }));
  });

  it("opens a linked case once, records one access event, and stays closed after a fresh desk read", async () => {
    window.history.replaceState({}, "", "/m/steward?case=case-a");
    const api = makeApi();
    renderDesk(api);

    const linked = await screen.findByRole("dialog", { name: /GRV-2026-014/ });
    await waitFor(() => expect(api.recordAccess).toHaveBeenCalledTimes(1));
    // Union Ground issues carry no grievance step or contract article: the
    // linked record states neither, even when the row still carries them.
    expect(within(linked).queryByText("Step 2")).toBeNull();
    expect(within(linked).queryByText("Art. 21 §3")).toBeNull();
    expect(within(linked.querySelector(".detail-facts")).queryByText(/^(Step|Articles)$/)).toBeNull();
    expect(within(linked).queryByRole("button", { name: /change step/i })).toBeNull();
    // Nor does the caseload behind it chip a step on any row.
    expect(screen.queryByText("Step 1")).toBeNull();

    finishDialogClose();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.recordAccess).toHaveBeenCalledTimes(1);
  });

  // #16739: a second notice about the case names the same address.
  it("opens the case again for a second notice about it, and records each opening once", async () => {
    window.history.replaceState({}, "", "/m/steward/caseload?case=case-a");
    const api = makeApi();
    const accessActor = { userId: "steward-1", selectedOrganizationId: "org-1", roles: ["steward"] };
    const view = (id) => <NotificationOpenContext.Provider value={{ id, path: "/m/steward/caseload?case=case-a" }}>
      <StewardView data={{ member: { initials: "SO", id: "steward-1" } }} api={api} accessActor={accessActor} onNotice={() => {}} />
    </NotificationOpenContext.Provider>;
    const { rerender } = render(view(1));
    await screen.findByRole("dialog", { name: /GRV-2026-014/ });
    finishDialogClose();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(view(1));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(view(2));
    expect(await screen.findByRole("dialog", { name: /GRV-2026-014/ })).toBeInTheDocument();
    expect(api.recordAccess).toHaveBeenCalledTimes(2);
  });

  // #16739: a case is known by the newest notice of the desk, so Back found it new.
  it.each([["another conversation", "/m/steward?thread=thread-a"], ["another case", "/m/steward/caseload?case=case-b"]])("leaves a closed case closed on Back after a notice about %s", async (_what, other) => {
    const mine = "/m/steward/caseload?case=case-a";
    window.history.replaceState({}, "", mine);
    const api = makeApi();
    const accessActor = { userId: "steward-1", selectedOrganizationId: "org-1", roles: ["steward"] };
    const view = (id, path) => <NotificationOpenContext.Provider value={{ id, path }}>
      <StewardView data={{ member: { initials: "SO", id: "steward-1" } }} api={api} accessActor={accessActor} onNotice={() => {}} />
    </NotificationOpenContext.Provider>;
    const { rerender } = render(view(1, mine));
    await screen.findByRole("dialog", { name: /GRV-2026-014/ });
    finishDialogClose();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    window.history.replaceState({}, "", other);
    rerender(view(2, other));
    await screen.findByRole("dialog");
    finishDialogClose();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const opened = api.recordAccess.mock.calls.length;
    window.history.replaceState({}, "", mine);
    act(() => { window.dispatchEvent(new PopStateEvent("popstate")); });
    rerender(view(2, other));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.recordAccess).toHaveBeenCalledTimes(opened);
    // A new notice about it still opens it.
    rerender(view(3, mine));
    expect(await screen.findByRole("dialog", { name: /GRV-2026-014/ })).toBeInTheDocument();
  });

  // #16908: Steward Home mounts the desk anew, and the closed cases went with it.
  // The Appointments page draws no desk at all, so nobody listened for Back there.
  it.each([["Steward Home", "/m/steward"], ["One-on-ones", "/m/steward/appointments"]])("leaves a closed case closed on Back after another notice and a visit to %s", async (_page, away) => {
    const mine = "/m/steward/caseload?case=case-a", other = "/m/steward?thread=thread-a";
    const api = makeApi();
    const view = (location, id, opened, chapterId = "ch-1") => {
      window.history.replaceState({}, "", location);
      return <NotificationOpenContext.Provider value={{ id, path: opened }}>
        <WorkspacePages view="steward" hat="steward" location={location} navigate={() => {}} menu={false}>
          <StewardView data={{ member: { initials: "SO", id: actor.userId, chapterId }, events: [] }} api={api} accessActor={actor} onNotice={() => {}} />
        </WorkspacePages>
      </NotificationOpenContext.Provider>;
    };
    const { rerender } = render(view(mine, 1, mine));
    await screen.findByRole("dialog", { name: /GRV-2026-014/ });
    finishDialogClose();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(view(other, 2, other));
    await screen.findByRole("dialog");
    finishDialogClose();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(view(away, 2, other));
    await act(async () => {});
    expect(document.getElementById("steward-caseload")).toBeNull();
    if (away.endsWith("appointments")) expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/One-on-ones/);
    const opened = api.recordAccess.mock.calls.length, reads = api.loadDesk.mock.calls.length;
    window.history.replaceState({}, "", mine);
    act(() => { window.dispatchEvent(new PopStateEvent("popstate")); });
    rerender(view(mine, 2, other));
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(reads));
    await screen.findByRole("button", { name: /GRV-2026-014/ });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.recordAccess).toHaveBeenCalledTimes(opened);
    // A new notice about it still opens it.
    rerender(view(mine, 3, mine));
    expect(await screen.findByRole("dialog", { name: /GRV-2026-014/ })).toBeInTheDocument();
  });

  it("keeps a deliberately opened case selected when the linked case remains in the URL", async () => {
    window.history.replaceState({}, "", "/m/steward?case=case-a");
    const api = makeApi();
    renderDesk(api);

    await screen.findByRole("dialog", { name: /GRV-2026-014/ });
    finishDialogClose();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /GRV-2026-015/ }));
    expect(await screen.findByRole("dialog", { name: /GRV-2026-015/ })).toBeInTheDocument();
    await reloadDeskBehindDialog(api);

    expect(screen.getByRole("dialog", { name: /GRV-2026-015/ })).toBeInTheDocument();
    expect(api.recordAccess).toHaveBeenCalledTimes(2);
  });

  it("keeps a linked thread closed and preserves a draft in another thread across reload", async () => {
    window.history.replaceState({}, "", "/m/steward?thread=thread-a");
    const api = makeApi();
    renderDesk(api);

    await screen.findByRole("dialog", { name: "Renata Cole" });
    finishDialogClose();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByText("Can we review my schedule request?").closest("button"));
    const devonDialog = await screen.findByRole("dialog", { name: "Devon Pratt" });
    const reply = within(devonDialog).getByPlaceholderText("Reply as Committee…");
    fireEvent.change(reply, { target: { value: "Draft response for Devon" } });
    await reloadDeskBehindDialog(api);

    expect(screen.getByRole("dialog", { name: "Devon Pratt" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Draft response for Devon")).toBeInTheDocument();
  });

  it("waits for a linked case that arrives in a later desk read, then consumes it once", async () => {
    window.history.replaceState({}, "", "/m/steward?case=case-a");
    let currentDesk = desk({ caseload: [] });
    const api = makeApi(() => currentDesk);
    renderDesk(api);

    await screen.findByText(/No issues are assigned to you right now/);
    expect(screen.queryByRole("dialog")).toBeNull();
    currentDesk = desk();
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));

    expect(await screen.findByRole("dialog", { name: /GRV-2026-014/ })).toBeInTheDocument();
    expect(api.recordAccess).toHaveBeenCalledTimes(1);
  });

  it("waits for a linked thread that arrives in a later desk read, then consumes it once", async () => {
    window.history.replaceState({}, "", "/m/steward?thread=thread-a");
    let currentDesk = desk({ threads: [] });
    const api = makeApi(() => currentDesk);
    renderDesk(api);

    await screen.findByText("No worker conversations yet.");
    expect(screen.getByText("When workers message their committee member privately, open the conversation here to reply.")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    currentDesk = desk();
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));

    expect(await screen.findByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();
  });

  it("does not open a dialog or record access when the desk has no deep-link query", async () => {
    const api = makeApi();
    renderDesk(api);

    await screen.findByText("Your issues");
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.recordAccess).not.toHaveBeenCalled();
  });
});

it("explains where Steward Messages come from and how to reply in Spanish (#9596)", async () => {
  renderDesk(makeApi(), "es");

  expect(await screen.findByText("Cuando los trabajadores envían un mensaje privado a su miembro del comité, abre aquí la conversación para responder.")).toBeVisible();
  fireEvent.click(screen.getByText("They mandated me again last night.").closest("button"));
  expect(await screen.findByRole("dialog", { name: "Renata Cole" })).toBeVisible();
});
