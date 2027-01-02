import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, useGroupTimeZonesState } from "../src/lib/groupTimeZones.js";
import { CasesView } from "../src/views/CasesView.jsx";
import { EventAuthoringCard } from "../src/components/EventAuthoringCard.jsx";
import { announceChapterSetupChanged } from "../src/lib/onboardingGuide.js";

// #9530, rows of the design note's table (DESIGN-GROUP-CLOCK.md), mounted on
// the real shell hook and provider. Probe instant 2027-01-01T05:30:00Z.
// Chapters: LA (Los Angeles, member unit Honolulu), CHI (Chicago, member unit
// Kiritimati, plus a Denver unit).

const AT = "2027-01-01T05:30:00Z";

function table({ chi = "America/Chicago", member } = {}) {
  return {
    released: true,
    organization: { timeZone: "America/New_York", confirmed: true, canChange: true },
    chapters: [{ chapterId: "la", timeZone: "America/Los_Angeles" }, { chapterId: "chi", timeZone: chi }],
    units: [{ unitId: "u-den", chapterId: "chi", timeZone: "America/Denver" }],
    ...(member === "la" ? { memberClock: { chapterId: "la", timeZone: "Pacific/Honolulu" } } : {}),
    ...(member === "chi" ? { memberClock: { chapterId: "chi", timeZone: "Pacific/Kiritimati" } } : {}),
  };
}

function client() {
  const reads = [];
  const saves = [];
  return {
    reads, saves,
    rpc: vi.fn((name) => new Promise((resolve) => (name === "set_group_time_zone" ? saves : reads).push(resolve))),
  };
}

function Shell({ api, chapterId, children }) {
  const value = useGroupTimeZonesState({ reader: api, writer: api, userId: "m1", organizationId: "org", chapterId, sessionKey: 1 });
  return <LanguageProvider lang="en"><GroupTimeZonesProvider value={value}>
    {children(value)}
  </GroupTimeZonesProvider></LanguageProvider>;
}

const answer = (resolve, data) => act(async () => resolve(data ? { data, error: null } : { data: null, error: { message: "read failed" } }));

afterEach(() => vi.restoreAllMocks());

describe("My cases on the shell's group clock", () => {
  const item = { id: "case-1", reference: "GR-1", title: "Schedule grievance", type: "Grievance", status: "active", step: "Step 1",
    deadline: "Not set", deadlineValue: "", overdue: false, files: [], updates: [{ id: "n1", body: "Filed.", created_at: AT }] };

  function mountCases() {
    const api = client();
    const tree = (chapterId) => <Shell api={api} chapterId={chapterId}>{() => (
      <CasesView data={{ member: { id: "m1", organizationId: "org", chapterId }, cases: [item] }} />
    )}</Shell>;
    const view = render(tree("la"));
    return { api, view, note: () => view.container.querySelector(".fern-case__note time")?.textContent, // #12758 area 2: the Fern case cards in both looks
      switchTo: (chapterId) => view.rerender(tree(chapterId)) };
  }

  it("rows 1 and 2: a switch shows the new chapter's clock while its read is pending, then the worker's unit clock there", async () => {
    const shell = mountCases();
    await answer(shell.api.reads[0], table({ member: "la" }));
    expect(shell.note()).toBe("Dec 31, 2026, 7:30 PM HST");
    shell.switchTo("chi");
    expect(shell.note()).toBe("Dec 31, 2026, 11:30 PM CST");
    await answer(shell.api.reads[1], table({ member: "chi" }));
    expect(shell.note()).toBe("Jan 1, 2027, 7:30 PM GMT+14");
  });

  // The return read's success carries a different LA unit clock (Pago Pago),
  // so keeping the earlier answer would show.
  it.each([["fails", null, "Dec 31, 2026, 7:30 PM HST"], ["succeeds", { ...table(), memberClock: { chapterId: "la", timeZone: "Pacific/Pago_Pago" } }, "Dec 31, 2026, 6:30 PM GMT-11"]])(
    "rows 4 and 5: a return to LA while CHI is pending keeps LA's member clock when the return read %s",
    async (_outcome, data, note) => {
      const shell = mountCases();
      await answer(shell.api.reads[0], table({ member: "la" }));
      shell.switchTo("chi");
      shell.switchTo("la");
      expect(shell.note()).toBe("Dec 31, 2026, 7:30 PM HST");
      await answer(shell.api.reads[2], data);
      expect(shell.note()).toBe(note);
      await answer(shell.api.reads[1], table({ member: "chi" }));
      expect(shell.note()).toBe(note);
    },
  );
});

describe("event authoring on the shell's group clock", () => {
  function mountAuthoring() {
    const api = client();
    const events = { createEvent: vi.fn().mockResolvedValue({ created: true }), updateEvent: vi.fn() };
    let shellValue = null;
    const tree = (chapterId) => <Shell api={api} chapterId={chapterId}>{(value) => {
      shellValue = value;
      return <EventAuthoringCard chapterId="chi" events={[]} api={events} onNotice={vi.fn()} reload={vi.fn()} />;
    }}</Shell>;
    const view = render(tree("la"));
    return { api, events, view, tree, shell: () => shellValue };
  }

  function fillMeeting() {
    for (const [label, value] of [["Web name", "chapter-meeting"], ["Title", "Chapter meeting"], ["Starts", "2027-06-15T09:00"], ["Location", "Hall"], ["Summary", "Monthly meeting"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
  }

  it("row 20: submit stays disabled while the open chapter's read is pending", async () => {
    const authoring = mountAuthoring();
    await answer(authoring.api.reads[0], table({ member: "la" }));
    authoring.view.rerender(authoring.tree("chi"));
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    // A blocked control stays focusable and says why (#9458).
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "true");
    await answer(authoring.api.reads[1], table({ member: "chi" }));
    expect(screen.getByRole("button", { name: "Save" })).not.toHaveAttribute("aria-disabled");
  });

  it.each([["fails", null], ["succeeds with the worker's Kiritimati clock", table({ chi: "America/Phoenix", member: "chi" })]])(
    "row 7: a save acknowledged after a committed switch sends the meeting from the acknowledged table when the read %s",
    async (_outcome, data) => {
      const authoring = mountAuthoring();
      await answer(authoring.api.reads[0], table({ member: "la" }));
      let saved;
      await act(async () => { saved = authoring.shell().update({ chapterId: "chi", timeZone: "America/Phoenix" }); });
      authoring.view.rerender(authoring.tree("chi"));
      await act(async () => { authoring.api.saves[0]({ data: table({ chi: "America/Phoenix" }), error: null }); await saved; });
      // The CHI read started before the acknowledgment is stale (S4); its
      // answer brings a fresh read, which is answered the same way.
      const asked = authoring.api.reads.length;
      await answer(authoring.api.reads.at(-1), data);
      if (authoring.api.reads.length > asked) await answer(authoring.api.reads.at(-1), data);
      expect(authoring.shell().ready).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
      fillMeeting();
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(authoring.events.createEvent).toHaveBeenCalledOnce());
      // 9:00 AM in Phoenix on June 15 is 16:00 UTC (noon Eastern), never the
      // member's own Kiritimati clock and never Chicago's.
      expect(authoring.events.createEvent).toHaveBeenCalledWith(expect.objectContaining({ startsAt: "2027-06-15T16:00:00.000Z", timezone: "America/Phoenix" }));
    },
  );

  // #12307: the CHI read answers with the database as
  // it was before the setter committed, then the setter acknowledges Phoenix.
  // The acknowledged save wins and the meeting goes out at 16:00 UTC, not 14:00.
  it("row 7, read first: a CHI read that saw the database before the save committed does not outlast the acknowledged save", async () => {
    const authoring = mountAuthoring();
    await answer(authoring.api.reads[0], table({ member: "la" }));
    let saved;
    await act(async () => { saved = authoring.shell().update({ chapterId: "chi", timeZone: "America/Phoenix" }); });
    authoring.view.rerender(authoring.tree("chi"));
    await answer(authoring.api.reads[1], table({ member: "chi" }));
    // S2: not ready while the save is unsettled, whatever the read saw.
    expect(authoring.shell().ready).toBe(false);
    const readsBefore = authoring.api.reads.length;
    await act(async () => { authoring.api.saves[0]({ data: table({ chi: "America/Phoenix" }), error: null }); await saved; });
    // The member clock the save could have changed is read again; ready stays.
    expect(authoring.api.reads.length).toBe(readsBefore + 1);
    expect(authoring.shell().ready).toBe(true);
    expect(authoring.shell().zones.memberClock).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    fillMeeting();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(authoring.events.createEvent).toHaveBeenCalledOnce());
    expect(authoring.events.createEvent).toHaveBeenCalledWith(expect.objectContaining({ startsAt: "2027-06-15T16:00:00.000Z", timezone: "America/Phoenix" }));
  });

  // The #12307 second hold's two probes, with CHI open (rows 21 and 22 of the
  // note's last round). Each sent the 9:00 AM meeting at 14:00 UTC at c99aeeae.
  function settleChicago(authoring) {
    authoring.view.rerender(authoring.tree("chi"));
    return answer(authoring.api.reads.at(-1), table({ member: "chi" }));
  }

  it("row 21: a second save waits for the first, and the form stays blocked until both settle", async () => {
    const authoring = mountAuthoring();
    await answer(authoring.api.reads[0], table({ member: "la" }));
    await settleChicago(authoring);
    let first;
    let second;
    await act(async () => {
      first = authoring.shell().update({ chapterId: "la", timeZone: "America/Denver" });
      second = authoring.shell().update({ chapterId: "chi", timeZone: "America/Phoenix" });
    });
    expect(authoring.api.saves).toHaveLength(1); // S1: one save on the wire
    await act(async () => announceChapterSetupChanged());
    await answer(authoring.api.reads.at(-1), { ...table({ chi: "America/Phoenix", member: "chi" }), chapters: [{ chapterId: "la", timeZone: "America/Denver" }, { chapterId: "chi", timeZone: "America/Phoenix" }] });
    await act(async () => { authoring.api.saves[0]({ data: { ...table(), chapters: [{ chapterId: "la", timeZone: "America/Denver" }, { chapterId: "chi", timeZone: "America/Chicago" }] }, error: null }); await first; });
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    // S2: the second save is unsettled, so nothing can be sent on Chicago's old clock.
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "true");
    expect(authoring.api.saves).toHaveLength(2);
    await act(async () => { authoring.api.saves[1]({ data: table({ chi: "America/Phoenix" }), error: null }); await second; });
    await answer(authoring.api.reads.at(-1), table({ chi: "America/Phoenix", member: "chi" }));
    fillMeeting();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(authoring.events.createEvent).toHaveBeenCalledOnce());
    expect(authoring.events.createEvent).toHaveBeenCalledWith(expect.objectContaining({ startsAt: "2027-06-15T16:00:00.000Z", timezone: "America/Phoenix" }));
  });

  it("row 22: a failed save reply is settled only by a later read, never by the read it overtook", async () => {
    const authoring = mountAuthoring();
    await answer(authoring.api.reads[0], table({ member: "la" }));
    await settleChicago(authoring);
    let saved;
    await act(async () => { saved = authoring.shell().update({ chapterId: "chi", timeZone: "America/Phoenix" }).catch(() => "not saved"); });
    await act(async () => announceChapterSetupChanged());
    const overtaken = authoring.api.reads.at(-1);
    await act(async () => { authoring.api.saves[0]({ data: null, error: { message: "network" } }); await saved; });
    // The recovery read fails, then the overtaken read's good answer arrives.
    await answer(authoring.api.reads.at(-1), null);
    await answer(overtaken, table({ chi: "America/Phoenix", member: "chi" }));
    expect(authoring.shell()).toMatchObject({ ready: false, readFailed: true });
    fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "true");
    // Returning to the window reads again; its success settles the save.
    await act(async () => window.dispatchEvent(new Event("focus")));
    await answer(authoring.api.reads.at(-1), table({ chi: "America/Phoenix", member: "chi" }));
    expect(authoring.shell().ready).toBe(true);
    fillMeeting();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(authoring.events.createEvent).toHaveBeenCalledOnce());
    expect(authoring.events.createEvent).toHaveBeenCalledWith(expect.objectContaining({ startsAt: "2027-06-15T16:00:00.000Z", timezone: "America/Phoenix" }));
  });
});
