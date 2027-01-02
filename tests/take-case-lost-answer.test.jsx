import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StewardView } from "../src/views/StewardView.jsx";
import { StewardCaseIntake } from "../src/features/caseIntake/StewardCaseIntake.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { MemberApiError } from "../src/lib/memberApiError.js";

// #16739: a Steward takes a waiting case and the answer gets lost. The page said
// that somebody may have taken it first, although it can be the Steward's own.

afterEach(cleanup);

const REFERENCE = "GR-2026-60002";
const row = { id: "c1", reference: REFERENCE, title: "Pay · Intake", caseType: "Pay", step: "Intake", deadline: "2026-11-13", memberName: "Bernadette Szabo" };
const dropped = () => new MemberApiError("Take issue", { code: "", message: "TypeError: Failed to fetch" });
const refusal = (code) => new MemberApiError("Take issue", { code, message: "issue already has a committee worker" });

describe.each(["en", "es"])("Take this case, in %s", (lang) => {
  const say = (key, vars) => t(lang, key, vars);
  const taken = say("caseIntake.taken", { reference: REFERENCE });
  const failed = say("caseIntake.takeFailed");
  const unconfirmed = say("offline.unconfirmed");
  const openLabel = say("steward.requestOpenCase", { reference: REFERENCE });

  async function press(overrides) {
    const api = {
      searchCaseMembers: vi.fn(), openCaseForMember: vi.fn(),
      listUnassignedCases: vi.fn().mockResolvedValueOnce({ state: "ready", rows: [row] }).mockResolvedValue({ state: "ready", rows: [] }),
      claimCase: vi.fn().mockRejectedValue(dropped()),
      readCaseAssignment: vi.fn().mockResolvedValue({ stewardUserId: "steward-me" }),
      ...overrides,
    };
    const on = { onNotice: vi.fn(), onChanged: vi.fn(), onOpenCase: vi.fn() };
    render(<LanguageProvider lang={lang}><StewardCaseIntake api={api} actorId="steward-me" {...on} /></LanguageProvider>);
    const panel = screen.getByText(say("caseIntake.unassignedTitle")).closest("section");
    const button = await within(panel).findByRole("button", { name: say("caseIntake.take") });
    await act(async () => { fireEvent.click(button); });
    return { api, panel, ...on };
  }

  it("says that the case is the Steward's own after a lost answer, and leads to it", async () => {
    const { api, panel, onNotice, onChanged, onOpenCase } = await press();
    expect(api.readCaseAssignment).toHaveBeenCalledExactlyOnceWith("c1");
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(taken);
    expect(within(panel).getByText(taken, { exact: false })).toBeVisible();
    expect(onChanged).toHaveBeenCalledOnce();
    expect(api.listUnassignedCases).toHaveBeenCalledTimes(2);
    expect(api.claimCase).toHaveBeenCalledOnce();
    fireEvent.click(within(panel).getByRole("button", { name: openLabel }));
    expect(onOpenCase).toHaveBeenCalledExactlyOnceWith("c1");
  });

  it.each([
    ["nobody has it yet", { readCaseAssignment: vi.fn().mockResolvedValue({ stewardUserId: "" }) }],
    ["the issue can no longer be read", { readCaseAssignment: vi.fn().mockResolvedValue(null) }],
    ["the read fails too", { readCaseAssignment: vi.fn().mockRejectedValue(dropped()) }],
    ["this desk cannot read it", { readCaseAssignment: undefined }],
  ])("says that it could not be confirmed when %s", async (_case, overrides) => {
    const { api, panel, onNotice, onChanged } = await press(overrides);
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(unconfirmed);
    expect(onChanged).toHaveBeenCalledOnce();
    expect(api.listUnassignedCases).toHaveBeenCalledTimes(2);
    expect(within(panel).queryByRole("button", { name: openLabel })).toBeNull();
  });

  it("says that it could not be taken when the read shows that a colleague has it", async () => {
    const { api, panel, onNotice, onChanged } = await press({ readCaseAssignment: vi.fn().mockResolvedValue({ stewardUserId: "colleague" }) });
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(failed);
    expect(onChanged).toHaveBeenCalledOnce();
    expect(api.listUnassignedCases).toHaveBeenCalledTimes(2);
    expect(within(panel).queryByRole("button", { name: openLabel })).toBeNull();
  });

  it("does not name a colleague when a gateway answers or the database breaks off", async () => {
    for (const error of [Object.assign(refusal("42501"), { status: 502 }), refusal("XX000"), refusal("08006")]) {
      const { onNotice } = await press({ claimCase: vi.fn().mockRejectedValue(error), readCaseAssignment: vi.fn().mockResolvedValue({ stewardUserId: "" }) });
      expect(onNotice).toHaveBeenCalledExactlyOnceWith(unconfirmed);
      cleanup();
    }
  });

  it("keeps the sentence of a refusal, which reads no assignment", async () => {
    for (const code of ["42501", "22023", "PT409"]) {
      const { api, onNotice, onChanged } = await press({ claimCase: vi.fn().mockRejectedValue(refusal(code)) });
      expect(onNotice).toHaveBeenCalledExactlyOnceWith(failed);
      expect(api.readCaseAssignment).not.toHaveBeenCalled();
      expect(onChanged).not.toHaveBeenCalled();
      cleanup();
    }
  });

  // Both desks that offer the waiting list: the case opens there, with one access entry.
  const mine = { id: "c1", subjectUserId: "m1", memberName: "Bernadette Szabo", memberInitials: "BS", reference: REFERENCE, title: "Pay · Intake", caseType: "Pay", articles: "", step: "Intake",
    status: "active", deadline: "2026-11-13", updatedAt: "2026-11-01T12:00:00Z", assignedAt: "2026-11-01T12:00:00Z", coordinatorName: null, updates: [], updatesTotal: 0 };
  const deskOf = (caseload) => ({ caseload, caseloadUnavailable: false, caseloadTruncated: false, caseUpdatesUnavailable: false, queue: [], threads: [], broadcasts: [], formsInbox: [],
    formTemplateVersions: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 } });
  const deskApi = () => ({
    loadDesk: vi.fn().mockResolvedValueOnce(deskOf([])).mockResolvedValue(deskOf([mine])), recordAccess: vi.fn().mockResolvedValue({ ok: true }),
    searchCaseMembers: vi.fn(), openCaseForMember: vi.fn(), claimCase: vi.fn().mockRejectedValue(dropped()),
    listUnassignedCases: vi.fn().mockResolvedValueOnce({ state: "ready", rows: [row] }).mockResolvedValue({ state: "ready", rows: [] }),
    readCaseAssignment: vi.fn().mockResolvedValue({ stewardUserId: "steward-me" }),
  });
  const actor = { userId: "steward-me", organizationId: "o1", selectedOrganizationId: "o1", selectedHat: "steward", roles: ["steward"], membershipStatus: "active" };
  async function takeAndOpen(api, onNotice) {
    fireEvent.click(await screen.findByRole("button", { name: say("caseIntake.take") }));
    const button = await screen.findByRole("button", { name: openLabel });
    expect(onNotice).toHaveBeenCalledWith(taken);
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    // The list read again holds the case; the waiting list no longer does.
    await waitFor(() => expect(screen.queryByRole("button", { name: say("caseIntake.take") })).toBeNull());
    await screen.findAllByText(/Bernadette Szabo/);
    expect(api.recordAccess).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(await screen.findByRole("dialog", { name: new RegExp(REFERENCE) })).toBeInTheDocument();
    expect(api.recordAccess).toHaveBeenCalledOnce();
  }

  it("opens the case from the Steward's own desk", async () => {
    window.history.replaceState({}, "", "/m/steward");
    const api = deskApi();
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-me", initials: "SO" }, events: [] }} accessActor={actor} api={api} onNotice={onNotice} /></LanguageProvider>);
    await takeAndOpen(api, onNotice);
  });
});
