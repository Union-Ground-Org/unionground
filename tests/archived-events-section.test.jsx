// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
// "Saved published events": event staff find deleted events under Archived
// events and restore them quietly; a refusal is said in place, and a list
// that could not be read is never drawn as empty.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArchivedEventsSection, archivedEventRefusalKey } from "../src/components/ArchivedEventsSection.jsx";
import { EventAuthoringCard } from "../src/components/EventAuthoringCard.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { listArchivedAdminEvents, restoreArchivedAdminEvent, ARCHIVED_EVENT_PAGE_SIZE } from "../src/lib/memberApi.js";

const archived = {
  archiveId: "8d0c8e8e-1111-4c1b-9b7a-000000000001", eventId: "spring-meeting", title: "Spring meeting",
  startsAt: "2026-12-14T23:00:00Z", endsAt: null, eventKind: "meeting", eventDate: null, location: "Union hall",
  wasPublic: true, wasCancelled: false, goingCount: 3, idTaken: false,
  archivedAt: "2026-12-06T12:00:00Z", archivedByName: "Proof Steward",
};
const taken = { ...archived, archiveId: "8d0c8e8e-1111-4c1b-9b7a-000000000002", eventId: "general", title: "Old general meeting", wasPublic: false, idTaken: true };

function mount({ api: overrides = {}, lang = "en" } = {}) {
  const api = {
    listArchivedEvents: vi.fn().mockResolvedValue({ rows: [archived, taken], hasMore: false }),
    restoreArchivedEvent: vi.fn().mockResolvedValue({ restored: true, rsvps: 3, organizerCleared: false, minutesNoticesNotRescheduled: 0 }),
    ...overrides,
  };
  const onNotice = vi.fn();
  const reload = vi.fn();
  render(<LanguageProvider lang={lang}><ArchivedEventsSection api={api} onNotice={onNotice} reload={reload} /></LanguageProvider>);
  return { api, onNotice, reload, open: () => fireEvent.click(screen.getByText(t(lang, "admin.archivedEventsTitle"))) };
}

afterEach(() => clearDeviceParityState());

describe("Archived meetings", () => {
  it.each(["en", "es"])("reads only when opened, then lists each deleted event in %s", async (lang) => {
    const { api, open } = mount({ lang });
    expect(api.listArchivedEvents).not.toHaveBeenCalled();
    open();
    expect(await screen.findByText("Spring meeting")).toBeInTheDocument();
    expect(api.listArchivedEvents).toHaveBeenCalledWith(null);
    const row = document.querySelector(`[data-automation-source-id="${archived.archiveId}"]`);
    expect(row).toHaveTextContent(t(lang, "admin.archivedEventGoing", { count: 3 }));
    expect(row).toHaveTextContent("Proof Steward");
    expect(row).toHaveTextContent(t(lang, "admin.archivedEventWasShared"));
    expect(screen.getByText(t(lang, "admin.archivedEventsHelp"))).toBeInTheDocument();
  });

  it("restores quietly, says so once, and re-reads the list and the meetings", async () => {
    const { api, onNotice, reload, open } = mount();
    open();
    const row = await screen.findByText("Spring meeting").then((title) => title.closest("li"));
    fireEvent.click(within(row).getByRole("button", { name: "Restore Spring meeting" }));
    await waitFor(() => expect(api.restoreArchivedEvent).toHaveBeenCalledWith(archived.archiveId));
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(t("en", "admin.archivedEventRestored", { title: "Spring meeting" })));
    expect(reload).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.listArchivedEvents).toHaveBeenCalledTimes(2));
  });

  it("names a cleared organizer and an unsent minutes notice in the restore notice", async () => {
    const { onNotice, open } = mount({ api: { restoreArchivedEvent: vi.fn().mockResolvedValue({ restored: true, organizerCleared: true, minutesNoticesNotRescheduled: 1 }) } });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Restore Spring meeting" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    expect(onNotice.mock.calls[0][0]).toBe([
      t("en", "admin.archivedEventRestored", { title: "Spring meeting" }),
      t("en", "admin.archivedEventOrganizerCleared"),
      t("en", "admin.archivedEventMinutesNotRescheduled"),
    ].join(" "));
  });

  it.each(["en", "es"])("blocks a restore whose web name is taken and says why in %s", async (lang) => {
    const { api, open } = mount({ lang });
    open();
    const row = await screen.findByText("Old general meeting").then((title) => title.closest("li"));
    const button = within(row).getByRole("button", { name: t(lang, "admin.archivedEventRestoreFor", { title: "Old general meeting" }) });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(row).toHaveTextContent(t(lang, "admin.archivedEventIdTaken", { id: "general" }));
    fireEvent.click(button);
    expect(api.restoreArchivedEvent).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: "55000", details: "event_id_taken" }, "admin.archivedEventIdTaken"],
    [{ code: "22023", details: "archived_event_missing" }, "admin.archivedEventMissing"],
    [{ code: "42501", message: "staff role required" }, "admin.archivedEventsNoAccess"],
  ])("shows a refused restore beside its row (%o)", async (error, key) => {
    const { onNotice, reload, open } = mount({ api: { restoreArchivedEvent: vi.fn().mockRejectedValue(error) } });
    open();
    const row = await screen.findByText("Spring meeting").then((title) => title.closest("li"));
    fireEvent.click(within(row).getByRole("button", { name: "Restore Spring meeting" }));
    expect(await within(row).findByRole("alert")).toHaveTextContent(t("en", key, { id: "spring-meeting" }));
    expect(screen.getByText("Spring meeting")).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("never shows an unreadable list as empty, and retries in %s", async (lang) => {
    const listArchivedEvents = vi.fn()
      .mockRejectedValueOnce({ code: "42501", message: "staff role required" })
      .mockResolvedValueOnce({ rows: [], hasMore: false });
    const { open } = mount({ lang, api: { listArchivedEvents } });
    open();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t(lang, "admin.archivedEventsUnavailable", { reason: t(lang, "admin.archivedEventsNoAccess") }));
    expect(screen.queryByText(t(lang, "admin.archivedEventsEmpty"))).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: t(lang, "admin.archivedEventsRetry") }));
    expect(await screen.findByText(t(lang, "admin.archivedEventsEmpty"))).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("pages with Show more after the last row shown, and never shows a row twice (ledger 1220)", async () => {
    const later = { ...archived, archiveId: "8d0c8e8e-1111-4c1b-9b7a-000000000003", title: "Later meeting" };
    const listArchivedEvents = vi.fn()
      .mockResolvedValueOnce({ rows: [archived], hasMore: true })
      // A server that still returned the shown row (an older client's page)
      // does not draw it again.
      .mockResolvedValueOnce({ rows: [archived, later], hasMore: false });
    const { open } = mount({ api: { listArchivedEvents } });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Show more archived meetings" }));
    expect(await screen.findByText("Later meeting")).toBeInTheDocument();
    expect(listArchivedEvents).toHaveBeenLastCalledWith({ archivedAt: archived.archivedAt, archiveId: archived.archiveId });
    expect(screen.getAllByText("Spring meeting")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Show more archived meetings" })).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("blocks the restore of a name a learning-period delete still holds, with the reason, in %s (ledger 1220)", async (lang) => {
    const held = { ...archived, archiveId: "8d0c8e8e-1111-4c1b-9b7a-000000000004", eventId: "held-meeting", title: "Held meeting", idHeld: true };
    const { open } = mount({ lang, api: { listArchivedEvents: vi.fn().mockResolvedValue({ rows: [held], hasMore: false }) } });
    open();
    const row = await screen.findByText("Held meeting").then((title) => title.closest("li"));
    expect(row).toHaveTextContent(t(lang, "admin.archivedEventIdHeld", { id: "held-meeting" }));
    expect(within(row).getByRole("button", { name: t(lang, "admin.archivedEventRestoreFor", { title: "Held meeting" }) })).toHaveAttribute("aria-disabled", "true");
  });

  it("maps an unconfirmed failure to the connection message", () => {
    expect(archivedEventRefusalKey(new Error("Failed to fetch"))).toMatch(/^(offline\.unconfirmed|admin\.archivedEventsUnconfirmed)$/);
    expect(archivedEventRefusalKey({ code: "XX000" })).toBe("admin.archivedEventsUnconfirmed");
    expect(archivedEventRefusalKey({ code: "55000", details: "event_id_held" })).toBe("admin.archivedEventIdHeld");
  });
});

describe("event card and the archive", () => {
  const event = {
    id: "member-meeting", title: "Member meeting", startsAt: "2036-08-14T16:00:00Z", startsLabel: "Aug 14, noon",
    location: "Union hall", summary: "Updates", checkInCode: "SG-MEET", chapterName: "Harborview Care United", rsvpCount: 2, checkinCount: 0,
  };

  it("offers the archive only when the desk can list and restore, and re-reads an open list after a delete", async () => {
    const api = {
      deleteEvent: vi.fn().mockResolvedValue({ deleted: true, archived: true }),
      listArchivedEvents: vi.fn().mockResolvedValue({ rows: [], hasMore: false }),
      restoreArchivedEvent: vi.fn(),
    };
    const onNotice = vi.fn();
    render(<LanguageProvider lang="en"><EventAuthoringCard events={[event]} api={api} onNotice={onNotice} reload={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByText("Archived meetings"));
    await waitFor(() => expect(api.listArchivedEvents).toHaveBeenCalledTimes(1));
    const row = document.querySelector('[data-automation-source-id="member-meeting"]');
    fireEvent.click(row.querySelector(".xus-action-menu summary"));
    fireEvent.click(within(row).getByRole("button", { name: "Delete meeting" }));
    expect(within(row).getByText(t("en", "admin.eventDeleteConfirm"))).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Yes, delete it" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Meeting deleted. It is in Archived meetings."));
    await waitFor(() => expect(api.listArchivedEvents).toHaveBeenCalledTimes(2));
  });

  it("leaves the archive out for a desk without it", () => {
    render(<LanguageProvider lang="en"><EventAuthoringCard events={[event]} api={{ deleteEvent: vi.fn() }} onNotice={vi.fn()} reload={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByText("Archived meetings")).not.toBeInTheDocument();
  });
});

describe("archived events API", () => {
  it("asks for one row past the page and maps the rows", async () => {
    const rows = Array.from({ length: ARCHIVED_EVENT_PAGE_SIZE + 1 }, (_, index) => ({
      archive_id: `a-${index}`, event_id: `e-${index}`, title: `Event ${index}`, starts_at: null, ends_at: null,
      event_kind: "deadline", event_date: "2026-12-20", location: "Hall", was_public: false, was_cancelled: true,
      rsvp_count: 2, id_taken: false, id_held: false, archived_at: "2026-12-06T12:00:00Z", archived_by_name: null,
    }));
    const client = { rpc: vi.fn().mockResolvedValue({ data: rows, error: null }) };
    const page = await listArchivedAdminEvents(client, { archivedAt: "2026-12-06T13:00:00Z", archiveId: "a-x" });
    expect(client.rpc).toHaveBeenCalledWith("list_archived_member_events", { p_before_archived_at: "2026-12-06T13:00:00Z", p_before_id: "a-x", p_limit: ARCHIVED_EVENT_PAGE_SIZE + 1 });
    await listArchivedAdminEvents(client);
    expect(client.rpc).toHaveBeenLastCalledWith("list_archived_member_events", { p_before_archived_at: null, p_before_id: null, p_limit: ARCHIVED_EVENT_PAGE_SIZE + 1 });
    expect(page.hasMore).toBe(true);
    expect(page.rows).toHaveLength(ARCHIVED_EVENT_PAGE_SIZE);
    expect(page.rows[0]).toEqual({
      archiveId: "a-0", eventId: "e-0", title: "Event 0", startsAt: null, endsAt: null, eventKind: "deadline",
      eventDate: "2026-12-20", location: "Hall", wasPublic: false, wasCancelled: true, goingCount: 2, idTaken: false, idHeld: false,
      archivedAt: "2026-12-06T12:00:00Z", archivedByName: null,
    });
  });

  it("restores by archive id", async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: { restored: true }, error: null }) };
    await expect(restoreArchivedAdminEvent(client, "a-1")).resolves.toEqual({ restored: true });
    expect(client.rpc).toHaveBeenCalledWith("restore_archived_member_event", { p_archive_id: "a-1" });
  });
});
