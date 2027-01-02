// #8568 part A: a new committee made with the form's
// defaults starts on today's Eastern date. The committee readers now count the
// Eastern day, so a start prefilled with the UTC date (tomorrow from 7 PM
// Eastern) would keep the committee's access closed until Eastern midnight.
// The form and the real chapter access API run here, at 7:30 PM Eastern on
// November 14, 2026 (00:30 UTC on November 15), over a fake RPC client.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { GroupTimeZonesProvider, HELD_GROUP_TIME_ZONES, normalizeGroupTimeZones, useGroupTimeZonesState } from "../src/lib/groupTimeZones.js";

// Unit settings and the notice desk have their own suites; this client carries none.
vi.mock("../src/lib/unitSettings.js", async (original) => ({ ...(await original()), createUnitSettingsApi: () => null }));
vi.mock("../src/features/notices/OfficerNoticeDesk.jsx", () => ({ OfficerNoticeDesk: () => null }));
vi.mock("../src/lib/memberApi.js", async (original) => ({ ...(await original()), listMyMemberNotices: vi.fn(), getMemberNoticeReceipts: vi.fn(), listAnnouncementDrafts: vi.fn(), resolveAnnouncementDraft: vi.fn() }));

const EVENING = new Date("2026-11-15T00:30:00Z");
const workspace = () => ({
  policy: { steward_grievances: true, steward_breadth: "chapter" },
  members: [{ id: "m", name: "Fictional Mira" }], units: [], committees: [], grants: [], roles: [], settings: [],
  grantableRoles: ["secretary"], hasMoreMembers: false, hasMoreUnits: false, hasMoreCommittees: false,
});

function CommitteePanelWithZoneRead({ client }) {
  const zones = useGroupTimeZonesState({ reader: client, writer: client, userId: "m", organizationId: "org" });
  return <GroupTimeZonesProvider value={zones}><ChapterAccessPanel client={client} chapterId="ch" /></GroupTimeZonesProvider>;
}

describe("a new committee made with the form defaults at an Eastern evening instant", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(EVENING); });
  afterEach(() => { vi.useRealTimers(); });

  it("prefills today's Eastern date and sends it to save_chapter_committee", async () => {
    const calls = [];
    const client = {
      rpc: vi.fn(async (name, fields) => {
        calls.push({ name, fields });
        const data = name === "get_chapter_access_workspace" ? workspace() : { released: false };
        return { data, error: null };
      }),
    };
    render(<LanguageProvider lang="en"><CommitteePanelWithZoneRead client={client} /></LanguageProvider>);
    const button = await screen.findByRole("button", { name: "New committee" });
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(button);
    expect(screen.getByLabelText("Starts")).toHaveValue("2026-11-14");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Evening committee" } });
    fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "Made after 7 PM Eastern" } });
    fireEvent.submit(screen.getByLabelText("Name").closest("form"));
    await waitFor(() => expect(calls.some((call) => call.name === "save_chapter_committee")).toBe(true));
    expect(calls.find((call) => call.name === "save_chapter_committee").fields).toMatchObject({
      p_chapter: "ch", p_name: "Evening committee", p_starts_on: "2026-11-14", p_ends_on: null,
    });
  });
});

// #9446 part 4c: the start is the committee's chapter's day,
// so New committee waits while the shell is still reading the zones (they
// answer New York's until the read lands) and then prefills the chapter's day.
describe("a new committee on its campaign's own day", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(EVENING); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    { data: null, error: { message: "Connection lost" } },
    { data: { released: true }, error: null },
  ])("asks for the start date when the chapter's time zone could not be loaded (%#)", async (reply) => {
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_group_time_zones") return reply;
      return { data: name === "get_chapter_access_workspace" ? workspace() : {}, error: null };
    }) };
    render(<LanguageProvider lang="en"><CommitteePanelWithZoneRead client={client} /></LanguageProvider>);
    const button = await screen.findByRole("button", { name: "New committee" });
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(button);
    const starts = screen.getByLabelText("Starts");
    expect(starts).toHaveValue("");
    expect(starts).toBeRequired();
    expect(starts).toHaveAccessibleDescription("We couldn’t load the campaign’s time zone. Enter the committee’s start date.");
    fireEvent.change(starts, { target: { value: "2026-11-15" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Chapter committee" } });
    fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "Chapter planning" } });
    fireEvent.submit(starts.closest("form"));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("save_chapter_committee", expect.objectContaining({ p_starts_on: "2026-11-15" })));
  });

  it.each([
    { lang: "en", action: "New committee", starts: "Starts", reason: "The campaign’s time zone is still loading." },
    { lang: "es", action: "Nuevo comité", starts: "Inicio", reason: "Todavía se está cargando la zona horaria de la campaña." },
  ])("explains the wait and then prefills the chapter's date ($lang)", async ({ lang, action, starts, reason }) => {
    const client = { rpc: vi.fn(async (name) => ({ data: name === "get_chapter_access_workspace" ? workspace() : {}, error: null })) };
    const zones = normalizeGroupTimeZones({
      released: true,
      organization: { timeZone: "America/New_York", confirmed: true, canChange: false },
      chapters: [{ chapterId: "ch", name: "Fictional Atoll Chapter", ownTimeZone: "Pacific/Kiritimati", timeZone: "Pacific/Kiritimati" }],
      units: [],
    });
    const panel = (value) => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={value}><ChapterAccessPanel client={client} chapterId="ch" /></GroupTimeZonesProvider></LanguageProvider>;
    const view = render(panel({ zones: HELD_GROUP_TIME_ZONES, ready: false, update: vi.fn() }));
    const button = await screen.findByRole("button", { name: action });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription(reason);
    expect(screen.getByText(reason)).toBeVisible();
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(screen.getByRole("alert")).toHaveTextContent(reason);
    expect(screen.queryByLabelText(starts)).toBeNull();

    view.rerender(panel({ zones, ready: true, update: vi.fn() }));
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(screen.queryByText(reason)).toBeNull();
    fireEvent.click(button);
    // 00:30 UTC on November 15 is 2:30 PM on November 15 in Kiritimati.
    expect(screen.getByLabelText(starts)).toHaveValue("2026-11-15");
  });
});
