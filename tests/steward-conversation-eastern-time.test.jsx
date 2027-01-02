import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";

const instants = ["2026-01-15T17:05:00Z", "2026-07-15T17:05:00Z", "invalid", null];

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("Steward conversation Eastern timestamps", () => {
  it.each(["America/Los_Angeles", "Asia/Tokyo"].flatMap((zone) => ["en", "es"].map((lang) => [zone, lang])))(
    "labels messages and staff-only contact notes in %s, app language %s", async (zone, lang) => {
      vi.stubEnv("TZ", zone);
      const NativeDateTimeFormat = Intl.DateTimeFormat;
      vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function(locale, options) {
        return new NativeDateTimeFormat(locale, { timeZone: zone, ...options });
      });
      const api = {
        loadDesk: vi.fn().mockResolvedValue({
          queue: [], broadcasts: [], formsInbox: [], kpis: {},
          threads: [{ id: "tamarack-conversation", memberName: "Simone Nguyen", memberInitials: "SN",
            preview: "Tamarack scheduling question", updatedAt: instants[1],
            messages: instants.map((created_at, index) => ({ id: `message-${index}`, created_at,
              sender_kind: index % 2 ? "steward" : "member", sender_name: "Tamarack steward", body: `Message ${index}` })),
          }],
        }),
        listEmailIntakes: vi.fn().mockResolvedValue(instants.map((receivedAt, index) => ({ id: `email-${index}`, receivedAt, subject: `Tamarack email ${index}`, status: "pending" }))),
        listScheduled: vi.fn().mockResolvedValue(instants.map((scheduled_for, index) => ({ id: `scheduled-${index}`, scheduled_for, body: `Scheduled ${index}`, status: "pending" }))),
        listContactNotes: vi.fn().mockResolvedValue(instants.map((createdAt, index) => ({ id: `note-${index}`, createdAt, note: `Private note ${index}` }))),
      };
      render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "tamarack-steward", initials: "TS" } }} api={api} /></LanguageProvider>);
      fireEvent.click(await screen.findByText("Tamarack scheduling question"));
      const dialog = await screen.findByRole("dialog", { name: "Simone Nguyen" });
      await within(dialog).findByText("Private note 3");
      expect(await screen.findByText("Tamarack email 3")).toBeInTheDocument();
      for (const selector of [".thread-list time", ".cwk-contact-notes time"]) {
        const stamps = [...dialog.querySelectorAll(selector)];
        expect(stamps).toHaveLength(4);
        expect(stamps[0]).toHaveTextContent(lang === "es" ? "15 ene 2026, 12:05 p. m. EST" : "Jan 15, 2026, 12:05 PM EST");
        expect(stamps[1]).toHaveTextContent(lang === "es" ? "15 jul 2026, 1:05 p. m. EDT" : "Jul 15, 2026, 1:05 PM EDT");
        expect(stamps[0]).toHaveAttribute("datetime", "2026-01-15T17:05:00.000Z");
        expect(stamps[1]).toHaveAttribute("datetime", "2026-07-15T17:05:00.000Z");
        for (const missing of stamps.slice(2)) {
          expect(missing).toHaveTextContent(lang === "es" ? "Hora no disponible" : "Time unavailable");
          expect(missing).not.toHaveAttribute("datetime");
        }
      }
      for (const selector of [".inbox-scheduled__row p", ".cwk-email time"]) {
        const stamps = [...document.querySelectorAll(selector)];
        expect(stamps).toHaveLength(4);
        expect(stamps[0]).toHaveTextContent(lang === "es" ? "15 ene 2026, 12:05 p. m. EST" : "Jan 15, 2026, 12:05 PM EST");
        expect(stamps[1]).toHaveTextContent(lang === "es" ? "15 jul 2026, 1:05 p. m. EDT" : "Jul 15, 2026, 1:05 PM EDT");
        for (const missing of stamps.slice(2)) expect(missing).toHaveTextContent(lang === "es" ? "Hora no disponible" : "Time unavailable");
      }
    },
  );

  // #9530: once group zones are released the desk reads the steward's open
  // chapter clock (their unit clock inside that chapter), never Eastern.
  const zones = (memberChapterId) => normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/Chicago" },
    chapters: [{ chapterId: "tamarack", timeZone: "America/Denver" }, { chapterId: "cedar", timeZone: "Asia/Tokyo" }],
    memberClock: { chapterId: memberChapterId, timeZone: "America/Phoenix" } });
  it.each([
    ["unit clock in the open chapter", "tamarack", /10:05.*MST/u],
    ["chapter clock when the unit is elsewhere", "cedar", /11:05.*MDT/u],
  ].flatMap(([label, ...row]) => ["en", "es"].map((lang) => [label, lang, ...row])))(
    "uses the %s once group zones are released (%s)", async (_label, lang, memberChapterId, summerTime) => {
      vi.stubEnv("TZ", "Asia/Tokyo");
      const summer = instants[1];
      const api = {
        loadDesk: vi.fn().mockResolvedValue({ queue: [], broadcasts: [], formsInbox: [], kpis: {},
          threads: [{ id: "tamarack-conversation", memberName: "Simone Nguyen", memberInitials: "SN", preview: "Tamarack scheduling question",
            updatedAt: summer, messages: [{ id: "message", created_at: summer, sender_kind: "member", sender_name: "Simone", body: "Summer message" }] }] }),
        listEmailIntakes: vi.fn().mockResolvedValue([{ id: "email", receivedAt: summer, subject: "Tamarack email", status: "pending" }]),
        listScheduled: vi.fn().mockResolvedValue([{ id: "scheduled", scheduled_for: summer, body: "Scheduled", status: "pending" }]),
        listContactNotes: vi.fn().mockResolvedValue([{ id: "note", createdAt: summer, note: "Private note" }]),
      };
      render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones: zones(memberChapterId), ready: true }}>
        <StewardView data={{ member: { id: "tamarack-steward", initials: "TS", chapterId: "tamarack" } }} api={api} />
      </GroupTimeZonesProvider></LanguageProvider>);
      fireEvent.click(await screen.findByText("Tamarack scheduling question"));
      const dialog = await screen.findByRole("dialog", { name: "Simone Nguyen" });
      await within(dialog).findByText("Private note");
      expect(await screen.findByText("Tamarack email")).toBeInTheDocument();
      const stamps = [...dialog.querySelectorAll(".thread-list time, .cwk-contact-notes time"), ...document.querySelectorAll(".inbox-scheduled__row p, .cwk-email time")];
      expect(stamps).toHaveLength(4);
      for (const stamp of stamps) {
        expect(stamp).toHaveTextContent(summerTime);
        expect(stamp).toHaveTextContent(lang === "es" ? /15 jul 2026/u : /Jul 15, 2026/u);
        expect(stamp).not.toHaveTextContent(/EDT|EST|JST|GMT\+9/u);
      }
      expect(dialog.querySelector(".thread-list time")).toHaveAttribute("datetime", "2026-07-15T17:05:00.000Z");
    },
  );

  // A request's row and its detail dialog read one clock, so a released
  // non-Eastern chapter never shows two times for the same request.
  it.each(["en", "es"])("shows a request row and its detail dialog on the same chapter clock (%s)", async (lang) => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    const api = {
      loadDesk: vi.fn().mockResolvedValue({ broadcasts: [], formsInbox: [], threads: [], kpis: {},
        queue: [{ id: "request", userId: "member", memberName: "Renata Cole", memberInitials: "RC", lessonLabel: "", status: "requested", createdAt: instants[1] }] }),
      triage: vi.fn(),
    };
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones: zones("cedar"), ready: true }}>
      <StewardView data={{ member: { id: "tamarack-steward", initials: "TS", chapterId: "tamarack" } }} api={api} />
    </GroupTimeZonesProvider></LanguageProvider>);
    const rowTime = await waitFor(() => {
      const node = document.querySelector("#steward-requests .cwk-time");
      if (!node) throw new Error("requests panel not mounted yet");
      return node;
    });
    expect(rowTime).toHaveTextContent(/11:05.*MDT/u);
    fireEvent.click(screen.getByRole("button", { name: "Renata Cole" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(rowTime.textContent)).toBeInTheDocument();
  });
});

