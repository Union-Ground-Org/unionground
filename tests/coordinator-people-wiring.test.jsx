import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { STAFF_ROLE_NAVIGATION } from "../src/lib/staffNavigation.js";
import { visibleOrganizationWorkspaceLinks, withoutChapterOnlyAdminPages } from "../src/lib/organizationWorkspaceAccess.js";
import { OrganizationWorkspaceScopeContext } from "../src/lib/OrganizationWorkspaceScopeContext.js";
import { staffNavGroups } from "../src/alt/nav.js";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { CoordinatorPeopleWorkspace } from "../src/features/organizerPeople/CoordinatorPeopleWorkspace.jsx";
import { OrganizerPeopleSetup } from "../src/features/organizerPeople/OrganizerPeopleSetup.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { AdminView } from "../src/views/AdminView.jsx";

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

const member = { id: "m-1", name: "Amina Reed", role: "Worker", chapter: "North", stageId: "st-1", revision: 4, nextStep: "Arrange a meeting", needsFollowUp: false, lastContactAt: "2026-12-08T18:00:00Z", timeZone: "America/Chicago" };
const list = { id: "list-1", revision: 2, name: "Welcome conversations", chapterId: "ch-1", timeZone: "America/Chicago", chapters: [{ value: "ch-1", label: "North" }], stages: [{ id: "st-1", en: "Contacted", es: "Contactado" }], goal: null };

describe("Coordinator People website desk wiring (#13238)", () => {

  it("loads, retries, paginates, closes and revokes contact timeline entries in CoordinatorPeopleWorkspace", async () => {
    const service = {
      loadLists: vi.fn().mockResolvedValue([list]),
      loadPage: vi.fn().mockResolvedValue({ people: [member], filterCounts: null, goal: { hidden: true }, nextCursor: null }),
      loadPerson: vi.fn().mockResolvedValue(member),
      saveCurrent: vi.fn().mockResolvedValue(member),
      loadHistory: vi.fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({
          entries: [
            { id: "h-2", kind: "contact", recordedAt: "2026-12-10T18:00:00Z", nextStep: null },
            { id: "h-1", kind: "next_step", recordedAt: "2026-12-09T18:00:00Z", nextStep: "Arrange a meeting" },
          ],
          nextCursor: { before: "2026-12-09T18:00:00Z", id: "h-1" },
        })
        .mockResolvedValueOnce({
          entries: [{ id: "h-0", kind: "next_step", recordedAt: "2026-12-08T18:00:00Z", nextStep: "Initial outreach" }],
          nextCursor: null,
        })
        .mockRejectedValueOnce({ code: "42501" }),
    };
    render(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={service} scopeKey="coord:1" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Amina Reed" });

    const openBtn = screen.getByRole("button", { name: "Contact timeline for Amina Reed" });
    openBtn.focus();
    fireEvent.click(openBtn);
    expect((await screen.findByRole("alert")).textContent).toContain("Contact timeline could not be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(service.loadHistory).toHaveBeenCalledWith({ listId: "list-1", memberId: "m-1", before: null, beforeId: null }));
    const timeline = await screen.findByRole("region", { name: "Contact timeline · Amina Reed" });
    expect(within(timeline).getByText("Contact recorded")).toBeTruthy();
    expect(within(timeline).getByText("Arrange a meeting")).toBeTruthy();

    fireEvent.click(within(timeline).getByRole("button", { name: "Load older entries" }));
    await waitFor(() => expect(service.loadHistory).toHaveBeenCalledWith({ listId: "list-1", memberId: "m-1", before: "2026-12-09T18:00:00Z", beforeId: "h-1" }));
    expect(await within(timeline).findByText("Initial outreach")).toBeTruthy();

    fireEvent.click(within(timeline).getByRole("button", { name: "Close timeline" }));
    expect(screen.queryByRole("region", { name: "Contact timeline · Amina Reed" })).toBeNull();
    expect(document.activeElement).toBe(openBtn);

    // Reopening hits 42501 -> revokes entire workspace cleanly
    fireEvent.click(openBtn);
    expect(await screen.findByText("You no longer have access to this list.")).toBeTruthy();
    expect(screen.queryByText("Amina Reed")).toBeNull();
  });

  it("clears list cards, drafts and history when addMember 42501 reveals the list is gone or recheck fails (Finding 1)", async () => {
    const otherList = { ...list, id: "list-2", name: "Other list" };
    // Case A: list-1 disappeared from loadLists (archived or revoked) while editor draft is open
    const revokedService = {
      loadLists: vi.fn()
        .mockResolvedValueOnce([list])
        .mockResolvedValueOnce([otherList]),
      loadPage: vi.fn().mockResolvedValue({ people: [member], filterCounts: null, goal: null, nextCursor: null }),
      loadPerson: vi.fn().mockResolvedValue(member),
      saveCurrent: vi.fn().mockResolvedValue(member),
      searchCandidates: vi.fn().mockResolvedValue([{ userId: "m-2", fullName: "Luis Chen", chapterName: "North" }]),
      addMember: vi.fn().mockRejectedValue({ code: "42501" }),
    };
    render(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={revokedService} scopeKey="coord:f1a" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Amina Reed" });
    fireEvent.click(screen.getByRole("button", { name: "Update Amina Reed" }));
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Sensitive draft" } });
    fireEvent.change(screen.getByLabelText("Find a worker to add"), { target: { value: "Luis" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add Luis Chen" }));
    expect(await screen.findByText("You no longer have access to this list.")).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Amina Reed" })).toBeNull();
    expect(screen.queryByDisplayValue("Sensitive draft")).toBeNull();
    cleanup();

    // Case B: loadLists fails transiently during 42501 recheck -> clears cards/history and enters error state
    const errorService = {
      loadLists: vi.fn()
        .mockResolvedValueOnce([list])
        .mockRejectedValueOnce(new Error("offline")),
      loadPage: vi.fn().mockResolvedValue({ people: [member], filterCounts: null, goal: null, nextCursor: null }),
      loadPerson: vi.fn().mockResolvedValue(member),
      saveCurrent: vi.fn().mockResolvedValue(member),
      loadHistory: vi.fn().mockResolvedValue({ entries: [{ id: "h-1", kind: "contact", recordedAt: "2026-12-10T18:00:00Z", nextStep: null }], nextCursor: null }),
      searchCandidates: vi.fn().mockResolvedValue([{ userId: "m-2", fullName: "Luis Chen", chapterName: "North" }]),
      addMember: vi.fn().mockRejectedValue({ code: "42501" }),
    };
    render(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={errorService} scopeKey="coord:f1b" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Amina Reed" });
    fireEvent.click(screen.getByRole("button", { name: "Contact timeline for Amina Reed" }));
    await screen.findByRole("region", { name: "Contact timeline · Amina Reed" });
    fireEvent.change(screen.getByLabelText("Find a worker to add"), { target: { value: "Luis" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add Luis Chen" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Amina Reed" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Contact timeline · Amina Reed" })).toBeNull();
    cleanup();

    // Case C: loadLists still includes list-1, but loadPage throws 42501 -> revokes cleanly
    const pageDeniedService = {
      loadLists: vi.fn().mockResolvedValue([list]),
      loadPage: vi.fn()
        .mockResolvedValueOnce({ people: [member], filterCounts: null, goal: null, nextCursor: null })
        .mockRejectedValueOnce({ code: "42501" }),
      loadPerson: vi.fn().mockResolvedValue(member),
      saveCurrent: vi.fn().mockResolvedValue(member),
      searchCandidates: vi.fn().mockResolvedValue([{ userId: "m-2", fullName: "Luis Chen", chapterName: "North" }]),
      addMember: vi.fn().mockRejectedValue({ code: "42501" }),
    };
    render(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={pageDeniedService} scopeKey="coord:f1c" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Amina Reed" });
    fireEvent.change(screen.getByLabelText("Find a worker to add"), { target: { value: "Luis" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add Luis Chen" }));
    expect(await screen.findByText("You no longer have access to this list.")).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Amina Reed" })).toBeNull();
  });

  it("clears previous member hold on check failure and revokes setup when hold 42501 reveals list disappeared (Findings 1 & 3)", async () => {
    const setupData = { chapters: [{ id: "ch-1", name: "North", timeZone: "America/Chicago" }], lists: [list] };
    const service = {
      loadSetup: vi.fn()
        .mockResolvedValueOnce(setupData)
        .mockResolvedValueOnce({ chapters: setupData.chapters, lists: [] }),
      saveSetup: vi.fn().mockResolvedValue(setupData),
      searchMembers: vi.fn().mockResolvedValue([
        { userId: "m-1", fullName: "Amina Reed", chapterName: "North" },
        { userId: "m-2", fullName: "Luis Chen", chapterName: "North" },
      ]),
      loadArchiveHold: vi.fn()
        .mockResolvedValueOnce({ listId: "list-1", memberId: "m-1", held: true, placedAt: "2026-12-14T12:00:00Z", releasedAt: null })
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({ listId: "list-1", memberId: "m-1", held: true, placedAt: "2026-12-14T12:00:00Z", releasedAt: null })
        .mockRejectedValueOnce({ code: "42501" }),
      setArchiveHold: vi.fn(),
    };
    render(<LanguageProvider lang="en"><OrganizerPeopleSetup api={service} scopeKey="admin:f3" /></LanguageProvider>);
    await screen.findByRole("textbox", { name: "List name" });

    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Am" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));
    expect(await screen.findByText("Archive hold active for Amina Reed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Release archive hold" })).toBeTruthy();

    // Checking Luis fails -> Amina's hold status, date and Release button MUST disappear (never shown under Luis!)
    fireEvent.click(screen.getByRole("button", { name: "Check hold for Luis Chen" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Archive hold could not be updated");
    expect(screen.queryByText(/Archive hold active/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Release archive hold" })).toBeNull();

    // Mismatched memberId response for Luis is rejected and never rendered under Luis
    fireEvent.click(screen.getByRole("button", { name: "Check hold for Luis Chen" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Archive hold could not be updated");
    expect(screen.queryByText(/Archive hold active/)).toBeNull();

    // Hold 42501 when list-1 disappeared from loadSetup -> revokes setup cleanly
    fireEvent.click(screen.getByRole("button", { name: "Check hold for Amina Reed" }));
    expect(await screen.findByText("You no longer have access to list setup.")).toBeTruthy();
    cleanup();

    // Hold 42501 when loadSetup fails transiently -> clears setup into error state
    const transientSetupService = {
      loadSetup: vi.fn()
        .mockResolvedValueOnce(setupData)
        .mockRejectedValueOnce(new Error("offline")),
      saveSetup: vi.fn().mockResolvedValue(setupData),
      searchMembers: vi.fn().mockResolvedValue([{ userId: "m-1", fullName: "Amina Reed", chapterName: "North" }]),
      loadArchiveHold: vi.fn().mockRejectedValue({ code: "42501" }),
      setArchiveHold: vi.fn(),
    };
    render(<LanguageProvider lang="en"><OrganizerPeopleSetup api={transientSetupService} scopeKey="admin:f3b" /></LanguageProvider>);
    await screen.findByRole("textbox", { name: "List name" });
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));
    expect((await screen.findByRole("alert")).textContent).toContain("List setup could not be loaded");
    expect(screen.queryByRole("textbox", { name: "List name" })).toBeNull();
  });

  it("unmounts Admin setup, draft, options and member names immediately during deferred hold recheck and on late A->B->A denial", async () => {
    const deferred = () => {
      let resolve; let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
    const listA = list;
    const listB = { ...list, id: "list-2", name: "South outreach" };
    const chapters = [{ id: "ch-1", name: "North", timeZone: "America/Chicago" }];
    const recheck1 = deferred();
    const service1 = {
      loadSetup: vi.fn()
        .mockResolvedValueOnce({ chapters, lists: [listA, listB] })
        .mockImplementationOnce(() => recheck1.promise),
      saveSetup: vi.fn(),
      searchMembers: vi.fn().mockResolvedValue([{ userId: "m-1", fullName: "Amina Reed", chapterName: "North" }]),
      loadArchiveHold: vi.fn().mockRejectedValueOnce({ code: "42501" }),
      setArchiveHold: vi.fn(),
    };
    render(<LanguageProvider lang="en"><OrganizerPeopleSetup api={service1} scopeKey="admin:c1583-p1a" /></LanguageProvider>);
    const nameInput = await screen.findByRole("textbox", { name: "List name" });
    fireEvent.change(nameInput, { target: { value: "Unsaved setup draft" } });
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));

    // While loadSetup recheck is pending: ALL protected setup, draft, list options and searched names must already be unmounted.
    await waitFor(() => expect(service1.loadSetup).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("textbox", { name: "List name" })).toBeNull();
    expect(screen.queryByDisplayValue("Unsaved setup draft")).toBeNull();
    expect(screen.queryByLabelText("People list")).toBeNull();
    expect(screen.queryByText("Amina Reed")).toBeNull();
    expect(screen.getByText("Loading list setup…")).toBeTruthy();

    // Resolving with fresh authorized snapshot restores fresh setup and shows member-specific refusal.
    recheck1.resolve({ chapters, lists: [{ ...listA, name: "Welcome conversations refreshed" }, listB] });
    expect((await screen.findByRole("textbox", { name: "List name" })).value).toBe("Welcome conversations refreshed");
    expect((await screen.findByRole("alert")).textContent).toContain("Archive hold status is unavailable");
    cleanup();

    // Late A denial after switching A -> B -> A must immediately unmount the replacement panel while recheck is pending.
    const lateHoldA = deferred();
    const recheck2 = deferred();
    const service2 = {
      loadSetup: vi.fn()
        .mockResolvedValueOnce({ chapters, lists: [listA, listB] })
        .mockImplementationOnce(() => recheck2.promise),
      saveSetup: vi.fn(),
      searchMembers: vi.fn().mockResolvedValue([{ userId: "m-1", fullName: "Amina Reed", chapterName: "North" }]),
      loadArchiveHold: vi.fn().mockImplementationOnce(() => lateHoldA.promise),
      setArchiveHold: vi.fn(),
    };
    render(<LanguageProvider lang="en"><OrganizerPeopleSetup api={service2} scopeKey="admin:c1583-p1b" /></LanguageProvider>);
    await screen.findByRole("textbox", { name: "List name" });
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));

    // Switch A -> B -> A so a replacement panel for A is mounted.
    fireEvent.change(screen.getByLabelText("People list"), { target: { value: "list-2" } });
    fireEvent.change(screen.getByLabelText("People list"), { target: { value: "list-1" } });
    expect((await screen.findByRole("textbox", { name: "List name" })).value).toBe("Welcome conversations");
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    await screen.findByRole("button", { name: "Check hold for Amina Reed" });

    // Late 42501 from original A check arrives -> replacement panel must unmount immediately while recheck2 is pending.
    lateHoldA.reject({ code: "42501" });
    await waitFor(() => expect(service2.loadSetup).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("textbox", { name: "List name" })).toBeNull();
    expect(screen.queryByLabelText("People list")).toBeNull();
    expect(screen.queryByText("Amina Reed")).toBeNull();

    // Recheck reveals access revoked -> stays revoked.
    recheck2.reject({ code: "42501" });
    expect(await screen.findByText("You no longer have access to list setup.")).toBeTruthy();
    cleanup();

    // Immediate same-revision loadSetup recovery after late A->B->A denial
    // must still unmount and clear replacement draft, member name, active hold and Release action.
    const immediateHoldA = deferred();
    const sameSnapshot = { chapters, lists: [listA, listB] };
    const service3 = {
      loadSetup: vi.fn().mockResolvedValue(sameSnapshot),
      saveSetup: vi.fn(),
      searchMembers: vi.fn().mockResolvedValue([{ userId: "m-1", fullName: "Amina Reed", chapterName: "North" }]),
      loadArchiveHold: vi.fn()
        .mockImplementationOnce(() => immediateHoldA.promise)
        .mockResolvedValueOnce({ listId: "list-1", memberId: "m-1", held: true, placedAt: "2026-12-14T12:00:00Z", releasedAt: null }),
      setArchiveHold: vi.fn(),
    };
    render(<LanguageProvider lang="en"><OrganizerPeopleSetup api={service3} scopeKey="admin:c1588-p1" /></LanguageProvider>);
    await screen.findByRole("textbox", { name: "List name" });
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));

    // Switch A -> B -> A, edit replacement draft, search again, and load an active hold.
    fireEvent.change(screen.getByLabelText("People list"), { target: { value: "list-2" } });
    fireEvent.change(screen.getByLabelText("People list"), { target: { value: "list-1" } });
    fireEvent.change(await screen.findByRole("textbox", { name: "List name" }), { target: { value: "Stale replacement draft" } });
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));
    expect(await screen.findByText("Archive hold active for Amina Reed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Release archive hold" })).toBeTruthy();

    // Reject first Check with 42501 while loadSetup resolves immediately with the exact same lists & revision.
    immediateHoldA.reject({ code: "42501" });
    expect((await screen.findByRole("alert")).textContent).toContain("Archive hold status is unavailable");
    expect(screen.getByRole("textbox", { name: "List name" }).value).toBe("Welcome conversations");
    expect(screen.queryByDisplayValue("Stale replacement draft")).toBeNull();
    expect(screen.queryByText("Amina Reed")).toBeNull();
    expect(screen.queryByText("Archive hold active for Amina Reed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Release archive hold" })).toBeNull();
    expect(service3.setArchiveHold).not.toHaveBeenCalled();
  });

  it("restores intended list B with B's refusal across overlapping hold denials A then B", async () => {
    const deferred = () => {
      let resolve; let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
    const listA = list;
    const listB = { ...list, id: "list-2", name: "South outreach" };
    const chapters = [{ id: "ch-1", name: "North", timeZone: "America/Chicago" }];
    const overlapHoldA = deferred();
    const overlapHoldB = deferred();
    const overlapRecheckA = deferred();
    const overlapRecheckB = deferred();
    const service4 = {
      loadSetup: vi.fn()
        .mockResolvedValueOnce({ chapters, lists: [listA, listB] })
        .mockImplementationOnce(() => overlapRecheckA.promise)
        .mockImplementationOnce(() => overlapRecheckB.promise),
      saveSetup: vi.fn(),
      searchMembers: vi.fn().mockResolvedValue([{ userId: "m-1", fullName: "Amina Reed", chapterName: "North" }]),
      loadArchiveHold: vi.fn()
        .mockImplementationOnce(() => overlapHoldA.promise)
        .mockImplementationOnce(() => overlapHoldB.promise),
      setArchiveHold: vi.fn(),
    };
    render(<LanguageProvider lang="en"><OrganizerPeopleSetup api={service4} scopeKey="admin:c1588-p2" /></LanguageProvider>);
    await screen.findByRole("textbox", { name: "List name" });
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));

    // Switch to B and start Check on B.
    fireEvent.change(screen.getByLabelText("People list"), { target: { value: "list-2" } });
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));

    // Refuse A (recheckA starts and stays pending), then refuse B while recheckA is pending.
    overlapHoldA.reject({ code: "42501" });
    await waitFor(() => expect(service4.loadSetup).toHaveBeenCalledTimes(2));
    overlapHoldB.reject({ code: "42501" });
    await waitFor(() => expect(service4.loadSetup).toHaveBeenCalledTimes(3));

    // Resolve both authorized with B present -> must restore B (not blank New empty list) with refusal message.
    overlapRecheckA.resolve({ chapters, lists: [listA, listB] });
    overlapRecheckB.resolve({ chapters, lists: [listA, listB] });
    expect((await screen.findByRole("textbox", { name: "List name" })).value).toBe("South outreach");
    expect(screen.getByLabelText("People list").value).toBe("list-2");
    expect((await screen.findByRole("alert")).textContent).toContain("Archive hold status is unavailable");
  });

  it("never publishes list A page under selected list B on delayed addMember 42501 recovery in either completion order", async () => {
    const deferred = () => {
      let resolve; let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
    const listA = list;
    const listB = { ...list, id: "list-2", name: "South outreach" };
    const memberA = member;
    const memberB = { ...member, id: "m-b", name: "Bina Patel" };
    const memberBFresh = { ...member, id: "m-b2", name: "Bina Fresh" };

    // Order 1: Start Add on A (deferred) -> switch to B (B loads) -> A's Add rejects 42501 -> must reload fresh B, never publish A under B.
    const addA1 = deferred();
    let order1BCalls = 0;
    const service1 = {
      loadLists: vi.fn().mockResolvedValue([listA, listB]),
      loadPage: vi.fn(async ({ listId }) => {
        if (listId === "list-1") return { people: [memberA], filterCounts: null, goal: null, nextCursor: null };
        order1BCalls += 1;
        return { people: [order1BCalls === 1 ? memberB : memberBFresh], filterCounts: null, goal: null, nextCursor: null };
      }),
      loadPerson: vi.fn(),
      saveCurrent: vi.fn(),
      searchCandidates: vi.fn().mockResolvedValue([{ userId: "m-x", fullName: "Luis Chen", chapterName: "North" }]),
      addMember: vi.fn().mockImplementationOnce(() => addA1.promise),
    };
    render(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={service1} scopeKey="coord:c1583-o1" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Amina Reed" });
    fireEvent.change(screen.getByLabelText("Find a worker to add"), { target: { value: "Luis" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add Luis Chen" }));

    // Switch to list B while Add on A is pending.
    fireEvent.change(screen.getByLabelText("People list"), { target: { value: "list-2" } });
    await screen.findByRole("article", { name: "Bina Patel" });

    // Now Add on A rejects 42501 -> must reload fresh B (distinct from pre-recovery B) and never publish A under B.
    addA1.reject({ code: "42501" });
    await screen.findByRole("article", { name: "Bina Fresh" });
    expect(screen.getByLabelText("People list").value).toBe("list-2");
    expect(screen.queryByRole("article", { name: "Amina Reed" })).toBeNull();
    expect(screen.queryByRole("article", { name: "Bina Patel" })).toBeNull();
    expect(screen.queryByText(/could not be added to this list/i)).toBeNull();
    cleanup();

    // Order 2: Start Add on A -> switch to B (B's loadPage is deferred) -> A rejects 42501 & recovery finishes for B -> stale initial loadPage(B) resolves later and is retired.
    const addA2 = deferred();
    const stalePageB = deferred();
    let bCalls = 0;
    const service2 = {
      loadLists: vi.fn().mockResolvedValue([listA, listB]),
      loadPage: vi.fn(({ listId }) => {
        if (listId === "list-1") return Promise.resolve({ people: [memberA], filterCounts: null, goal: null, nextCursor: null });
        bCalls += 1;
        if (bCalls === 1) return stalePageB.promise;
        return Promise.resolve({ people: [memberBFresh], filterCounts: null, goal: null, nextCursor: null });
      }),
      loadPerson: vi.fn(),
      saveCurrent: vi.fn(),
      searchCandidates: vi.fn().mockResolvedValue([{ userId: "m-x", fullName: "Luis Chen", chapterName: "North" }]),
      addMember: vi.fn().mockImplementationOnce(() => addA2.promise),
    };
    render(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={service2} scopeKey="coord:c1583-o2" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Amina Reed" });
    fireEvent.change(screen.getByLabelText("Find a worker to add"), { target: { value: "Luis" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add Luis Chen" }));

    fireEvent.change(screen.getByLabelText("People list"), { target: { value: "list-2" } });
    await waitFor(() => expect(bCalls).toBe(1));

    // A rejects 42501 before stalePageB settles; recovery completes with memberBFresh.
    addA2.reject({ code: "42501" });
    await screen.findByRole("article", { name: "Bina Fresh" });
    expect(screen.queryByRole("article", { name: "Amina Reed" })).toBeNull();

    // Earlier deferred loadPage(B) resolves late -> must be retired and NOT overwrite Bina Fresh.
    stalePageB.resolve({ people: [memberB], filterCounts: null, goal: null, nextCursor: null });
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.getByRole("article", { name: "Bina Fresh" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Bina Patel" })).toBeNull();
  });

  it("hides admin-people-lists from chapter-only admin navigation across rail, page menu, overview and alt shell while keeping it for org admins (Finding 5)", () => {
    const adminItems = STAFF_ROLE_NAVIGATION.admin;
    const chapterAdminScope = { hat: "admin", roles: ["admin"], organizationRoles: [], compassOperator: false };
    const orgAdminScope = { hat: "admin", roles: ["admin"], organizationRoles: ["admin"], compassOperator: false };

    expect(visibleOrganizationWorkspaceLinks(adminItems, chapterAdminScope, "admin").map((item) => item.key)).not.toContain("admin-people-lists");
    expect(withoutChapterOnlyAdminPages(adminItems, chapterAdminScope).map((item) => item.key)).not.toContain("admin-people-lists");
    expect(visibleOrganizationWorkspaceLinks(adminItems, orgAdminScope, "admin").map((item) => item.key)).toContain("admin-people-lists");
    expect(withoutChapterOnlyAdminPages(adminItems, orgAdminScope).map((item) => item.key)).toContain("admin-people-lists");

    const altChapterKeys = staffNavGroups((key) => key, "admin", { workspaceScope: chapterAdminScope }).flatMap((g) => g.items.map((item) => item.key));
    expect(altChapterKeys).not.toContain("admin-people-lists");
    const altOrgKeys = staffNavGroups((key) => key, "admin", { workspaceScope: orgAdminScope }).flatMap((g) => g.items.map((item) => item.key));
    expect(altOrgKeys).toContain("admin-people-lists");

    // WorkspacePages overview directory hides People lists for chapter-only admin
    window.history.replaceState({}, "", "/m/admin");
    const { container } = render(
      <LanguageProvider lang="en">
        <OrganizationWorkspaceScopeContext.Provider value={chapterAdminScope}>
          <WorkspacePages view="admin" location="/m/admin" navigate={vi.fn()} hat="admin" explainer={false}>
            <div>Admin overview</div>
          </WorkspacePages>
        </OrganizationWorkspaceScopeContext.Provider>
      </LanguageProvider>,
    );
    const dirPaths = [...container.querySelectorAll(".workspace-directory a")].map((link) => new URL(link.href).pathname);
    expect(dirPaths).not.toContain("/m/admin/people-lists");
  });

  it("wires list archive, organizing archive window policy and metadata-only archive holds in OrganizerPeopleSetup", async () => {
    const setupData = { chapters: [{ id: "ch-1", name: "North", timeZone: "America/Chicago" }], lists: [list] };
    const service = {
      loadSetup: vi.fn().mockResolvedValue(setupData),
      saveSetup: vi.fn().mockResolvedValue(setupData),
      archiveList: vi.fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({ chapters: setupData.chapters, lists: [], savedListId: "" }),
      loadArchivePolicy: vi.fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({ years: 3, confirmed: false, confirmedAt: null }),
      saveArchivePolicy: vi.fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({ years: 4, confirmed: true, confirmedAt: "2026-12-14T12:00:00Z" }),
      searchMembers: vi.fn().mockResolvedValue([{ userId: "m-1", fullName: "Amina Reed", chapterName: "North" }]),
      loadArchiveHold: vi.fn()
        .mockRejectedValueOnce({ code: "42501" })
        .mockResolvedValueOnce({ listId: "list-1", memberId: "m-1", held: false, placedAt: null, releasedAt: null }),
      setArchiveHold: vi.fn()
        .mockResolvedValueOnce({ listId: "list-1", memberId: "m-1", held: true, placedAt: "2026-12-14T12:00:00Z", releasedAt: null })
        .mockResolvedValueOnce({ listId: "list-1", memberId: "m-1", held: false, placedAt: "2026-12-14T12:00:00Z", releasedAt: "2026-12-14T12:05:00Z" }),
    };
    render(<LanguageProvider lang="en"><OrganizerPeopleSetup api={service} scopeKey="admin:1" /></LanguageProvider>);
    await screen.findByRole("textbox", { name: "List name" });

    // Archive window policy: error + retry + invalid + save error + save success
    expect((await screen.findByRole("alert")).textContent).toContain("Archive window could not be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const yearsInput = await screen.findByLabelText("Archive window (years, 1 to 7)");
    fireEvent.change(yearsInput, { target: { value: "9" } });
    expect(screen.getByRole("button", { name: "Save archive window" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(yearsInput, { target: { value: "4" } });
    fireEvent.click(screen.getByLabelText("Confirm automatic archiving"));
    fireEvent.click(screen.getByRole("button", { name: "Save archive window" }));
    await screen.findByText(/could not reach the service/i);
    fireEvent.click(screen.getByRole("button", { name: "Save archive window" }));
    await waitFor(() => expect(service.saveArchivePolicy).toHaveBeenCalledWith({ years: 4, confirm: true }));
    expect(await screen.findByText("Archive window saved.")).toBeTruthy();

    // Metadata-only archive hold: flat 42501 refusal clears prior search results -> re-search -> load -> place -> release
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Archive hold status is unavailable");
    expect(screen.queryByRole("button", { name: "Check hold for Amina Reed" })).toBeNull();
    expect(screen.queryByText("Amina Reed")).toBeNull();
    fireEvent.change(screen.getByLabelText("Find a worker for archive hold"), { target: { value: "Amina" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check hold for Amina Reed" }));
    await waitFor(() => expect(service.loadArchiveHold).toHaveBeenCalledWith({ listId: "list-1", memberId: "m-1" }));
    fireEvent.click(await screen.findByRole("button", { name: "Place archive hold" }));
    await waitFor(() => expect(service.setArchiveHold).toHaveBeenCalledWith({ listId: "list-1", memberId: "m-1", held: true }));
    expect(await screen.findByText("Archive hold active for Amina Reed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Release archive hold" }));
    await waitFor(() => expect(service.setArchiveHold).toHaveBeenCalledWith({ listId: "list-1", memberId: "m-1", held: false }));
    expect(await screen.findByText("No active archive hold for Amina Reed")).toBeTruthy();

    // Two-step destructive archive list: cancel, error, then confirm
    fireEvent.click(screen.getByRole("button", { name: "Archive this list" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Confirm archive" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Archive this list" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm archive" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The list could not be archived");
    fireEvent.click(screen.getByRole("button", { name: "Confirm archive" }));
    await waitFor(() => expect(service.archiveList).toHaveBeenCalledWith({ listId: "list-1" }));
    expect(await screen.findByText("List archived.")).toBeTruthy();
  });

  it("mounts CoordinatorPeopleWorkspace inside CoordinatorView on /m/coordinator/people without case search or desk read", async () => {
    window.history.replaceState({}, "", "/m/coordinator/people");
    const loadDesk = vi.fn().mockRejectedValue(new Error("should not be called on people-only visit"));
    const peopleApi = {
      loadLists: vi.fn().mockResolvedValue([list]),
      loadPage: vi.fn().mockResolvedValue({ people: [member], filterCounts: null, goal: null, nextCursor: null }),
      loadPerson: vi.fn().mockResolvedValue(member),
      saveCurrent: vi.fn().mockResolvedValue(member),
    };
    render(
      <LanguageProvider lang="en">
        <WorkspacePages view="coordinator" location="/m/coordinator/people" navigate={vi.fn()} hat="coordinator" menu={false} explainer={false}>
          <CoordinatorView
            data={{ member: { id: "u-1", organizationId: "org-1", chapterId: "ch-1", chapterName: "North", initials: "CR" } }}
            api={{ loadDesk }}
            peopleApi={peopleApi}
            onNotice={vi.fn()}
          />
        </WorkspacePages>
      </LanguageProvider>,
    );
    expect(await screen.findByRole("article", { name: "Amina Reed" })).toBeTruthy();
    expect(loadDesk).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/Filter issues/i)).toBeNull();
  });

  it("mounts OrganizerPeopleSetup inside AdminView on /m/admin/people-lists for organization admins and refuses chapter-only admins", async () => {
    window.history.replaceState({}, "", "/m/admin/people-lists");
    const setupApi = {
      loadSetup: vi.fn().mockResolvedValue({ chapters: [{ id: "ch-1", name: "North", timeZone: "America/Chicago" }], lists: [list] }),
      saveSetup: vi.fn().mockResolvedValue({ chapters: [{ id: "ch-1", name: "North", timeZone: "America/Chicago" }], lists: [list], savedListId: "list-1" }),
    };
    const baseDesk = {
      counts: { members: 1, staff: 1 },
      staff: [],
      audit: [],
      organization: { id: "org-1", name: "Tamarack", chapters: [{ id: "ch-1", name: "North" }] },
      configuration: { organizationId: "org-1" },
      canManageOrganizationRoles: true,
    };
    const { rerender } = render(
      <LanguageProvider lang="en">
        <WorkspacePages view="admin" location="/m/admin/people-lists" navigate={vi.fn()} hat="admin" menu={false} explainer={false}>
          <AdminView
            data={{ member: { id: "u-admin", organizationId: "org-1", chapterId: "ch-1", chapterName: "North", initials: "AD", organizationRoles: ["admin"] }, roles: ["admin"] }}
            api={{ loadDesk: vi.fn().mockResolvedValue(baseDesk) }}
            peopleSetupApi={setupApi}
            onNotice={vi.fn()}
          />
        </WorkspacePages>
      </LanguageProvider>,
    );
    expect(await screen.findByRole("heading", { name: "People list setup" })).toBeTruthy();
    expect((await screen.findByRole("textbox", { name: "List name" })).value).toBe("Welcome conversations");

    rerender(
      <LanguageProvider lang="en">
        <WorkspacePages view="admin" location="/m/admin/people-lists" navigate={vi.fn()} hat="admin" menu={false} explainer={false}>
          <AdminView
            data={{ member: { id: "u-ch-admin", organizationId: "org-1", chapterId: "ch-1", chapterName: "North", initials: "CA", organizationRoles: [] }, roles: ["admin"] }}
            api={{ loadDesk: vi.fn().mockResolvedValue(baseDesk) }}
            peopleSetupApi={setupApi}
            onNotice={vi.fn()}
          />
        </WorkspacePages>
      </LanguageProvider>,
    );
    expect(await screen.findByText("People list setup needs organization-wide Admin access")).toBeTruthy();
  });

  it("handles candidate search, out-of-scope refusal vs revocation, and adding a member", async () => {
    const service = {
      loadLists: vi.fn().mockResolvedValue([list]),
      loadPage: vi.fn().mockResolvedValue({ people: [member], filterCounts: null, goal: null, nextCursor: null }),
      loadPerson: vi.fn().mockResolvedValue(member),
      saveCurrent: vi.fn().mockResolvedValue(member),
      searchCandidates: vi.fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ userId: "m-2", fullName: "Luis Chen", chapterName: "North" }]),
      addMember: vi.fn()
        .mockRejectedValueOnce({ code: "42501" })
        .mockResolvedValueOnce({ id: "m-2", revision: 1 }),
    };
    render(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={service} scopeKey="coord:2" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Amina Reed" });

    fireEvent.change(screen.getByLabelText("Find a worker to add"), { target: { value: "Lu" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Worker search could not reach the service");

    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    expect(await screen.findByText("No worker of North has that name. Check the spelling and search again.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Find a worker to add"), { target: { value: "Luis" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    await waitFor(() => expect(service.searchCandidates).toHaveBeenCalledWith({ listId: "list-1", query: "Luis" }));
    const addBtn = await screen.findByRole("button", { name: "Add Luis Chen" });

    // Out-of-scope 42501 where loadLists still includes list-1 AND loadPage succeeds shows refusal with refreshed cards
    fireEvent.click(addBtn);
    expect((await screen.findByRole("alert")).textContent).toContain("could not be added to this list");
    expect(screen.getByRole("article", { name: "Amina Reed" })).toBeTruthy();

    // Re-search and retry succeeds
    fireEvent.change(screen.getByLabelText("Find a worker to add"), { target: { value: "Luis" } });
    service.searchCandidates.mockResolvedValueOnce([{ userId: "m-2", fullName: "Luis Chen", chapterName: "North" }]);
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add Luis Chen" }));
    await waitFor(() => expect(service.addMember).toHaveBeenCalledWith({ listId: "list-1", memberId: "m-2" }));
    expect(await screen.findByText("Added Luis Chen to this list.")).toBeTruthy();
  });
});
