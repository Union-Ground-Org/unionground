// REQ-UG-CHAPTER-UNITS-WORKSITES-AND-LOCAL-PROFILE-20261030:
// units and worksites inside a chapter with headcounts, inviting straight into
// a chapter or unit, one Save for the organization's words, and the local's
// profile.
import { fireEvent, render, screen, waitFor, within, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChapterUnitsCard, LocalProfileCard } from "../src/features/orgSetup/ChapterUnitsCard.jsx";
import { CHAPTER_SETUP_CHANGED_EVENT } from "../src/lib/onboardingGuide.js";
import {
  deleteChapterUnit, listArchivedChapterUnits, listChapterUnits, loadLocalProfile, normalizeArchivedUnits, normalizeLocalProfile, normalizeUnits,
  restoreChapterUnit, saveChapterUnit, saveLocalProfile, unitsForChapter,
} from "../src/features/orgSetup/unitsApi.js";
import { inviteMember } from "../src/lib/adminInvitationApi.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { expectHeldWriteFocus, expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";
import { AdminView } from "../src/views/AdminView.jsx";
import { AdminSecurityConfiguration } from "../src/components/AdminSecurityConfiguration.jsx";
import { ORG_START_MILESTONES, orgStartGuide } from "../src/features/onboardingGuideEngine/orgStart.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { invitationUnitsFor } from "../src/views/AdminView.jsx";


// #12771: the headcount summary is a table (name, chapter, headcount); each row
// reads as the "name · chapter · headcount" line the list used to print.
function headcountLines() {
  return [...document.querySelectorAll("table.unit-headcounts tbody tr")]
    .map((row) => [...row.cells].map((cell) => cell.textContent).filter(Boolean).join(" · "));
}

const CHAPTERS = [{ id: "fleet", name: "Fleet Maintenance" }, { id: "ops", name: "Operations" }];
const GARAGE = { id: "6a1f2c43-1d2e-4c5b-9a8f-0b1c2d3e4f50", chapterId: "fleet", chapterName: "Fleet Maintenance", name: "Garage 4", kind: "worksite", headcount: 38 };
const NIGHTS = { id: "7b2f3d54-2e3f-4d6c-8b9a-1c2d3e4f5061", chapterId: "fleet", chapterName: "Fleet Maintenance", name: "Night crew", kind: "unit", headcount: null };

function inEnglish(node) {
  return render(<LanguageProvider lang="en">{node}</LanguageProvider>);
}

describe("units API", () => {
  it("normalizes rows and drops malformed ones", () => {
    expect(normalizeUnits([GARAGE, { id: 1 }, null, { ...NIGHTS, kind: "x", headcount: -3 }])).toEqual([
      GARAGE,
      { ...NIGHTS, kind: "unit", headcount: null },
    ]);
    expect(normalizeUnits("nope")).toEqual([]);
    expect(normalizeLocalProfile(null)).toBeNull();
    expect(normalizeLocalProfile({ employer: " ", timeZone: "America/New_York", units: [GARAGE], canEdit: true }))
      .toMatchObject({ employer: null, timeZone: "America/New_York", units: [GARAGE], canEdit: true });
    expect(unitsForChapter([GARAGE, { ...NIGHTS, chapterId: "ops" }], "fleet")).toEqual([GARAGE]);
    expect(unitsForChapter(null, "fleet")).toEqual([]);
  });

  it("calls one RPC per action and wraps errors", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [GARAGE], error: null });
    const client = { rpc };
    expect(await listChapterUnits(client)).toEqual([GARAGE]);
    await saveChapterUnit(client, { chapterId: "fleet", name: "  Garage 4 ", kind: "worksite", headcount: 38 });
    expect(rpc).toHaveBeenLastCalledWith("save_chapter_unit", { p_unit_id: null, p_chapter_id: "fleet", p_name: "Garage 4", p_kind: "worksite", p_headcount: 38 });
    await saveChapterUnit(client, { id: GARAGE.id, chapterId: "fleet", name: "Garage 4", kind: "other", headcount: 1.5 });
    expect(rpc).toHaveBeenLastCalledWith("save_chapter_unit", { p_unit_id: GARAGE.id, p_chapter_id: "fleet", p_name: "Garage 4", p_kind: "unit", p_headcount: null });
    await deleteChapterUnit(client, GARAGE.id);
    expect(rpc).toHaveBeenLastCalledWith("delete_chapter_unit", { p_unit_id: GARAGE.id });
    await restoreChapterUnit(client, GARAGE.id);
    expect(rpc).toHaveBeenLastCalledWith("restore_chapter_unit", { p_unit_id: GARAGE.id });
    rpc.mockResolvedValueOnce({ data: { units: [{ ...GARAGE, archivedAt: "2026-12-06T10:00:00Z" }, { id: 2 }], more: true }, error: null });
    expect(await listArchivedChapterUnits(client)).toEqual({ units: [{ ...GARAGE, archivedAt: "2026-12-06T10:00:00Z" }], more: true });
    expect(rpc).toHaveBeenLastCalledWith("list_archived_chapter_units", {});
    expect(normalizeArchivedUnits(null)).toEqual({ units: [], more: false });
    rpc.mockResolvedValue({ data: { employer: "Port Kinsey Transit", units: [], canEdit: false }, error: null });
    expect(await loadLocalProfile(client)).toMatchObject({ employer: "Port Kinsey Transit", canEdit: false });
    await saveLocalProfile(client, { employer: " Port Kinsey Transit ", phone: "" });
    expect(rpc).toHaveBeenLastCalledWith("save_organization_local_profile", { p_profile: expect.objectContaining({ employer: "Port Kinsey Transit", phone: null, timeZone: null }) });
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "admin role required" } });
    await expect(listChapterUnits(client)).rejects.toMatchObject({ code: "42501" });
  });

  it("sends a unit only on an ordinary invitation", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ accepted: true }) });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const session = { access_token: "token" };
      await inviteMember(session, { email: "pete@example.org", fullName: "Pete Halvorsen", chapterId: "fleet", unitId: GARAGE.id, locale: "en" });
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ unitId: GARAGE.id });
      await inviteMember(session, { email: "pete@example.org", chapterId: "fleet", unitId: GARAGE.id, formerMember: true, locale: "en" });
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty("unitId");
      await inviteMember(session, { email: "pete@example.org", fullName: "Pete", chapterId: "fleet", unitId: GARAGE.id, source: "roster", locale: "en" });
      expect(JSON.parse(fetchMock.mock.calls[2][1].body)).not.toHaveProperty("unitId");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Units and worksites card", () => {
  it.each([
    ["en", "Enter a whole headcount from 0 to 1,000,000."],
    ["es", "Ingresa un número entero de personas entre 0 y 1.000.000."],
  ])("explains an invalid headcount before Save (%s)", async (lang, reason) => {
    const units = api();
    const { container } = render(<LanguageProvider lang={lang}><ChapterUnitsCard api={units} chapters={CHAPTERS} /></LanguageProvider>);
    await screen.findByText("Garage 4");
    const form = container.querySelector("#admin-units form");
    const headcount = within(form).getByRole("spinbutton");
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "Dispatch" } });
    const save = form.querySelector('button[type="submit"]');
    for (const value of ["12.5", "-3", "1000001"]) {
      fireEvent.input(headcount, { target: { value } });
      expect(headcount).toHaveAttribute("aria-invalid", "true");
      expect(headcount).toHaveAccessibleDescription(expect.stringContaining(reason));
      expect(save).toHaveAccessibleDescription(reason);
      fireEvent.click(save);
      expect(within(form).getByRole("alert")).toHaveTextContent(reason);
    }
    fireEvent.input(headcount, { target: { value: "12" } });
    // A browser can expose an empty value and badInput for a draft such as a comma-separated number.
    const validity = vi.spyOn(headcount, "validity", "get").mockReturnValue({ badInput: true });
    fireEvent.input(headcount, { target: { value: "" } });
    expectRefusedEveryWay(save, reason, () => units.saveChapterUnit.mock.calls.length > 0);
    const previousAlert = within(form).getByRole("alert");
    fireEvent.submit(form);
    expect(within(form).getByRole("alert")).not.toBe(previousAlert);
    validity.mockRestore();
    fireEvent.input(headcount, { target: { value: "" } });
    expect(headcount).not.toHaveAttribute("aria-invalid");
    fireEvent.click(save);
    await waitFor(() => expect(units.saveChapterUnit).toHaveBeenCalledExactlyOnceWith({
      id: null, chapterId: "fleet", name: "Dispatch", kind: "unit", headcount: null,
    }));
  });

  it.each([
    ["en", "Choose a campaign first."],
    ["es", "Elige primero una campaña."],
  ])("explains a missing campaign after the campaign list refreshes (%s)", async (lang, reason) => {
    const units = api();
    const card = (chapters) => <LanguageProvider lang={lang}><ChapterUnitsCard api={units} chapters={chapters} /></LanguageProvider>;
    const { container, rerender } = render(card(CHAPTERS));
    await screen.findByText("Garage 4");
    const form = container.querySelector("#admin-units form");
    const chapter = within(form).getAllByRole("combobox")[0];
    const save = form.querySelector('button[type="submit"]');
    fireEvent.change(chapter, { target: { value: "ops" } });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "Dispatch" } });
    rerender(card([CHAPTERS[0]]));
    expect(chapter).toHaveValue("");
    expectRefusedEveryWay(save, reason, () => units.saveChapterUnit.mock.calls.length > 0);
    fireEvent.change(chapter, { target: { value: "fleet" } });
    expect(save).not.toHaveAttribute("aria-disabled");
    expect(save).not.toHaveAccessibleDescription();
    expect(within(form).queryByRole("alert")).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(units.saveChapterUnit).toHaveBeenCalledExactlyOnceWith({
      id: null, chapterId: "fleet", name: "Dispatch", kind: "unit", headcount: null,
    }));
  });

  function api(overrides = {}) {
    return {
      listChapterUnits: vi.fn().mockResolvedValue([GARAGE, NIGHTS]),
      saveChapterUnit: vi.fn().mockResolvedValue([GARAGE, NIGHTS]),
      deleteChapterUnit: vi.fn().mockResolvedValue([NIGHTS]),
      ...overrides,
    };
  }

  it("lists units inside their campaign with headcounts and a total", async () => {
    const onUnitsChange = vi.fn();
    inEnglish(<ChapterUnitsCard api={api()} chapters={CHAPTERS} onUnitsChange={onUnitsChange} />);
    const chapter = await screen.findByRole("region", { name: "Fleet Maintenance" });
    expect(within(chapter).getByText("Garage 4")).toBeInTheDocument();
    expect(within(chapter).getByText("38 people")).toBeInTheDocument();
    expect(within(chapter).getByText("Headcount not set")).toBeInTheDocument();
    expect(within(chapter).getByText("Worksite")).toBeInTheDocument();
    expect(screen.getByText("38 people counted across units and worksites")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Operations" })).not.toBeInTheDocument();
    expect(onUnitsChange).toHaveBeenCalledWith([GARAGE, NIGHTS]);
  });

  it("adds a unit to the chosen campaign, then edits and removes one", async () => {
    const units = api();
    const onNotice = vi.fn();
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} onNotice={onNotice} />);
    await screen.findByText("Garage 4");
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(screen.getByLabelText("Campaign"), { target: { value: "ops" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dispatch desk" } });
    fireEvent.input(screen.getByLabelText("Headcount"), { target: { value: "-1" } });
    expect(save).toHaveAttribute("aria-disabled", "true");
    fireEvent.input(screen.getByLabelText("Headcount"), { target: { value: "12" } });
    fireEvent.click(save);
    await waitFor(() => expect(units.saveChapterUnit).toHaveBeenCalledWith({ id: null, chapterId: "ops", name: "Dispatch desk", kind: "unit", headcount: 12 }));
    expect(onNotice).toHaveBeenCalledWith("Saved “Dispatch desk” in Operations.");

    fireEvent.click(screen.getByRole("button", { name: "Edit Garage 4" }));
    expect(screen.getByRole("heading", { name: "Edit unit or worksite" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Garage 4");
    fireEvent.input(screen.getByLabelText("Headcount"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(units.saveChapterUnit).toHaveBeenLastCalledWith({ id: GARAGE.id, chapterId: "fleet", name: "Garage 4", kind: "worksite", headcount: null }));

    fireEvent.click(screen.getByRole("button", { name: "Archive Garage 4" }));
    const confirm = screen.getByRole("group", { name: /Archive Garage 4\?/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /Archive Garage 4\?/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive Garage 4" }));
    fireEvent.click(within(screen.getByRole("group", { name: /Archive Garage 4\?/ })).getByRole("button", { name: "Yes, archive" }));
    await waitFor(() => expect(units.deleteChapterUnit).toHaveBeenCalledWith(GARAGE.id));
    await waitFor(() => expect(screen.queryByText("Garage 4")).not.toBeInTheDocument());
  });

  // Save and Yes, remove keep focus while their write runs, and a
  // second activation in the same tick writes nothing more for that unit.
  it("keeps Save focused while a unit is saved, and saves it once", async () => {
    const units = api({ saveChapterUnit: vi.fn(async () => [GARAGE, NIGHTS]) });
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Garage 4" }));
    await expectHeldWriteFocus(units.saveChapterUnit, screen.getByRole("button", { name: "Save" }));
    expect(units.saveChapterUnit).toHaveBeenCalledTimes(1);
  });

  it("keeps Yes, remove focused while a unit is removed, and removes it once", async () => {
    const units = api({ deleteChapterUnit: vi.fn(async () => [NIGHTS]) });
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
    fireEvent.click(await screen.findByRole("button", { name: "Archive Garage 4" }));
    const confirm = screen.getByRole("group", { name: /Archive Garage 4\?/ });
    await expectHeldWriteFocus(units.deleteChapterUnit, within(confirm).getByRole("button", { name: "Yes, archive" }));
    expect(units.deleteChapterUnit).toHaveBeenCalledExactlyOnceWith(GARAGE.id);
  });

  it("writes once for a unit when Save or Yes, remove is activated twice in one tick", async () => {
    const units = api({ saveChapterUnit: vi.fn(async () => [GARAGE, NIGHTS]), deleteChapterUnit: vi.fn(async () => [NIGHTS]) });
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Garage 4" }));
    const save = screen.getByRole("button", { name: "Save" });
    await expectOneWriteFromOneTick(units.saveChapterUnit, [() => fireEvent.click(save), () => fireEvent.click(save)]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Archive Garage 4" })).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(screen.getByRole("button", { name: "Archive Garage 4" }));
    const remove = within(screen.getByRole("group", { name: /Archive Garage 4\?/ })).getByRole("button", { name: "Yes, archive" });
    await expectOneWriteFromOneTick(units.deleteChapterUnit, [() => fireEvent.click(remove), () => fireEvent.click(remove)]);
  });

  it("names a duplicate, a failed save, a failed remove and a failed read", async () => {
    const units = api({
      saveChapterUnit: vi.fn().mockRejectedValueOnce({ code: "23505" }).mockRejectedValueOnce(new Error("down")),
      deleteChapterUnit: vi.fn().mockRejectedValue(new Error("down")),
    });
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
    await screen.findByText("Garage 4");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Garage 4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This campaign already has a unit or worksite with that name.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("That change could not be saved. Try again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive Night crew" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, archive" }));
    await waitFor(() => expect(units.deleteChapterUnit).toHaveBeenCalled());
    expect(await within(screen.getByRole("group", { name: /Archive Night crew\?/ })).findByText("That unit could not be archived. Try again.")).toBeInTheDocument();
    expect(screen.getByText("Night crew")).toBeInTheDocument();
  });

  // #14279 (ledger 1758): the server refuses a new or changed unit name with no
  // letter or number, or with hidden or text-direction characters (22023, hint
  // name-characters). The card says why in the reader's language and keeps the
  // typed name; any other 22023 keeps the generic failure.
  it.each([
    ["en", { chapter: "Campaign", name: "Name", save: "Save",
      refused: "Use at least one letter or number in the name. Hidden characters and text-direction marks are not allowed.",
      failed: "That change could not be saved. Try again." }],
    ["es", { chapter: "Campaña", name: "Nombre", save: "Guardar",
      refused: "Usa al menos una letra o un número en el nombre. No se permiten caracteres ocultos ni marcas de dirección del texto.",
      failed: "No se pudo guardar ese cambio. Inténtalo de nuevo." }],
  ])("explains a refused unit name and keeps it typed (%s)", async (lang, labels) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "22023", message: "invalid unit name", hint: "name-characters" } });
    const transport = await saveChapterUnit({ rpc }, { chapterId: "fleet", name: "\u2800" }).catch((error) => error);
    expect(transport).toMatchObject({ code: "22023", hint: "name-characters" });
    const units = api({
      saveChapterUnit: vi.fn().mockRejectedValueOnce(transport)
        .mockRejectedValueOnce({ code: "22023", message: "Save campaign unit: invalid unit" }),
    });
    render(<LanguageProvider lang={lang}><ChapterUnitsCard api={units} chapters={CHAPTERS} /></LanguageProvider>);
    await screen.findByText("Garage 4");
    const typed = "\u2066Garage\u2069";
    fireEvent.change(screen.getByLabelText(labels.chapter), { target: { value: "ops" } });
    fireEvent.change(screen.getByLabelText(labels.name), { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: labels.save }));
    expect(await screen.findByText(labels.refused)).toHaveAttribute("role", "alert");
    expect(screen.getByLabelText(labels.name)).toHaveValue(typed);
    fireEvent.click(screen.getByRole("button", { name: labels.save }));
    expect(await screen.findByText(labels.failed)).toBeInTheDocument();
    expect(screen.queryByText(labels.refused)).toBeNull();
    expect(units.saveChapterUnit).toHaveBeenCalledTimes(2);
    expect(units.saveChapterUnit).toHaveBeenLastCalledWith(expect.objectContaining({ chapterId: "ops", name: typed }));
  });

  it("names a unit an open Committee member invitation still reserves, on a move and on a removal (#7663)", async () => {
    const reserved = { code: "23514", message: "Save unit: unit is reserved by an open steward invitation: revoke the invitation or resend it with another unit before moving the unit" };
    const units = api({ saveChapterUnit: vi.fn().mockRejectedValue(reserved), deleteChapterUnit: vi.fn().mockRejectedValue({ ...reserved, message: "Delete unit: unit is reserved by an open steward invitation: revoke the invitation or resend it with another unit first" }) });
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
    await screen.findByText("Garage 4");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Garage 5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const text = "An open Committee member invitation still needs this unit. Revoke that invitation, or resend it with another unit, first.";
    expect(await screen.findByText(text)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive Night crew" }));
    const confirm = screen.getByRole("group", { name: /Archive Night crew\?/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Yes, archive" }));
    await waitFor(() => expect(units.deleteChapterUnit).toHaveBeenCalled());
    expect(await within(confirm).findByRole("alert")).toHaveTextContent(text);
  });

  // #12411: removing a unit archives it; the archived list restores only the
  // unit, and every refusal is named where it happened.
  const ARCHIVED_GARAGE = { ...GARAGE, archivedAt: "2026-12-06T10:00:00Z" };
  function archiveApi(overrides = {}) {
    return api({
      listChapterUnits: vi.fn().mockResolvedValue([NIGHTS]),
      listArchivedChapterUnits: vi.fn().mockResolvedValue({ units: [ARCHIVED_GARAGE], more: false }),
      restoreChapterUnit: vi.fn().mockResolvedValue([GARAGE, NIGHTS]),
      ...overrides,
    });
  }

  it("names each archive refusal inside the unit's own confirm box and keeps the unit", async () => {
    const refusals = [
      [{ code: "23514", hint: "unit_is_default" }, "This is the campaign's default unit, so it cannot be archived."],
      [{ code: "23514", hint: "unit_is_last" }, "A campaign keeps at least one unit or worksite, so this one cannot be archived."],
      [{ code: "23503", hint: "unit_has_assignments" }, "Committee members or officers are still assigned to this unit. Move them to another unit first."],
      [{ code: "23503", hint: "unit_limits_access" }, "Records, documents or broadcasts are still limited to this unit. Change who can see them first."],
      [{ code: "P0002", hint: "unit_not_found" }, "This unit is no longer in your scope, or it was already archived."],
      [new Error("down"), "That unit could not be archived. Try again."],
    ];
    const deleteChapterUnit = vi.fn();
    for (const [failure] of refusals) deleteChapterUnit.mockRejectedValueOnce(failure);
    const units = archiveApi({ deleteChapterUnit });
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
    await screen.findByText("Night crew");
    fireEvent.click(screen.getByRole("button", { name: "Archive Night crew" }));
    const confirm = screen.getByRole("group", { name: /Archive Night crew\?/ });
    for (const [index, [, text]] of refusals.entries()) {
      fireEvent.click(within(confirm).getByRole("button", { name: "Yes, archive" }));
      await waitFor(() => expect(deleteChapterUnit).toHaveBeenCalledTimes(index + 1));
      await waitFor(() => expect(within(confirm).getByRole("alert")).toHaveTextContent(text));
    }
    expect(screen.getAllByText("Night crew").length).toBeGreaterThan(0);
  });

  it("lists archived units and restores only the unit, then refreshes both lists", async () => {
    const listArchivedChapterUnits = vi.fn()
      .mockResolvedValueOnce({ units: [ARCHIVED_GARAGE], more: true })
      .mockResolvedValue({ units: [], more: false });
    const units = archiveApi({ listArchivedChapterUnits });
    const onNotice = vi.fn();
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} onNotice={onNotice} />);
    const archived = await screen.findByRole("region", { name: "Archived units and worksites" });
    expect(await within(archived).findByText("Garage 4")).toBeInTheDocument();
    expect(within(archived).getByText("Fleet Maintenance")).toBeInTheDocument();
    expect(within(archived).getByText(/^Archived Dec \d+, 2026$/)).toBeInTheDocument();
    expect(within(archived).getByText("This list shows up to 100 of the most recently archived units and worksites.")).toBeInTheDocument();
    fireEvent.click(within(archived).getByRole("button", { name: "Restore Garage 4" }));
    await waitFor(() => expect(units.restoreChapterUnit).toHaveBeenCalledExactlyOnceWith(GARAGE.id));
    expect(onNotice).toHaveBeenCalledWith("Unit or worksite restored. Its workers and assignments were not brought back.");
    expect(await within(archived).findByText("No archived units or worksites.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Fleet Maintenance" })).getByText("Garage 4")).toBeInTheDocument();
  });

  it.each([["en", false], ["es", false], ["en", true], ["es", true]])(
    "reconciles the last visible archive with a newer active row and a later archive (%s, more: %s)", async (lang, more) => {
      const word = (key, values) => t(lang, `units.${key}`, values);
      const latest = { ...GARAGE, name: "West Garage", headcount: 42 };
      const active = Promise.withResolvers();
      const units = archiveApi({
        listChapterUnits: vi.fn(() => active.promise),
        listArchivedChapterUnits: vi.fn().mockResolvedValueOnce({ units: [ARCHIVED_GARAGE], more })
          .mockResolvedValue({ units: [latest], more: false }),
      });
      render(<LanguageProvider lang={lang}><ChapterUnitsCard api={units} chapters={CHAPTERS} /></LanguageProvider>);
      const page = within(screen.getByRole("region", { name: word("archived.title") }));
      expect(await page.findByRole("button", { name: word("restore", GARAGE) })).toBeEnabled();
      expect(page.getByText(word("archived.note"))).toBeVisible();

      await act(async () => { active.resolve([latest, NIGHTS]); });
      expect(screen.getByRole("button", { name: word("edit", latest) })).toBeEnabled();
      expect(screen.getByText(word("headcountValue", { count: 42 }))).toBeVisible();
      expect.soft(page.queryByRole("button")).toBeNull();
      expect.soft(page.queryByText(word("archived.note"))).toBeNull();
      expect.soft(Boolean(page.queryByText(word("archived.empty")))).toBe(!more);
      expect.soft(Boolean(page.queryByText(word("archived.more")))).toBe(more);
      expect(units.restoreChapterUnit).not.toHaveBeenCalled();
      expect(units.listArchivedChapterUnits).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole("button", { name: word("remove", latest) }));
      const confirm = screen.getByRole("group", { name: word("removeConfirm", latest) });
      expect(units.deleteChapterUnit).not.toHaveBeenCalled();
      fireEvent.click(within(confirm).getByRole("button", { name: word("removeYes") }));
      expect(await page.findByRole("button", { name: word("restore", latest) })).toBeEnabled();
      expect(units.deleteChapterUnit).toHaveBeenCalledExactlyOnceWith(GARAGE.id);
      expect(screen.queryByRole("button", { name: word("edit", latest) })).toBeNull();
      expect(page.getByText(word("archived.note"))).toBeVisible();
      expect(page.queryByText(word("archived.empty"))).toBeNull();
      expect(page.queryByText(word("archived.more"))).toBeNull();
    },
  );

  it("names a restore refusal on the archived row and keeps it", async () => {
    const restoreChapterUnit = vi.fn()
      .mockRejectedValueOnce({ code: "23505", hint: "unit_name_taken" })
      .mockRejectedValueOnce({ code: "P0002", hint: "unit_not_found" })
      .mockRejectedValueOnce(new Error("down"));
    const units = archiveApi({ restoreChapterUnit });
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
    const archived = await screen.findByRole("region", { name: "Archived units and worksites" });
    const restore = await within(archived).findByRole("button", { name: "Restore Garage 4" });
    for (const [index, text] of [
      "This campaign already has a unit or worksite with that name. Rename that one first, then restore.",
      "This archived unit is no longer in your scope, or it was already restored.",
      "That unit could not be restored. Try again.",
    ].entries()) {
      fireEvent.click(restore);
      await waitFor(() => expect(restoreChapterUnit).toHaveBeenCalledTimes(index + 1));
      await waitFor(() => expect(within(archived).getByRole("alert")).toHaveTextContent(text));
    }
    expect(within(archived).getByText("Garage 4")).toBeInTheDocument();
  });

  it("never shows an unavailable archived list as empty, and retries it", async () => {
    const listArchivedChapterUnits = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ units: [], more: false });
    inEnglish(<ChapterUnitsCard api={archiveApi({ listArchivedChapterUnits })} chapters={CHAPTERS} />);
    const archived = await screen.findByRole("region", { name: "Archived units and worksites" });
    expect(await within(archived).findByText("Archived units and worksites could not be loaded.")).toBeInTheDocument();
    expect(within(archived).queryByText("No archived units or worksites.")).toBeNull();
    fireEvent.click(within(archived).getByRole("button", { name: "Try again" }));
    expect(await within(archived).findByText("No archived units or worksites.")).toBeInTheDocument();
    expect(within(archived).queryByText("Archived units and worksites could not be loaded.")).toBeNull();
  });

  it("shows the archive and restore copy in Spanish", async () => {
    render(<LanguageProvider lang="es"><ChapterUnitsCard api={archiveApi()} chapters={CHAPTERS} /></LanguageProvider>);
    expect(await screen.findByRole("button", { name: "Archivar Night crew" })).toBeInTheDocument();
    const archived = await screen.findByRole("region", { name: "Unidades y lugares de trabajo archivados" });
    expect(await within(archived).findByRole("button", { name: "Restaurar Garage 4" })).toBeInTheDocument();
  });

  it("says when units cannot be read, shows an empty state, and hides without an API", async () => {
    const { unmount } = inEnglish(<ChapterUnitsCard api={api({ listChapterUnits: vi.fn().mockRejectedValue(new Error("x")) })} chapters={CHAPTERS} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Units and worksites could not be loaded.");
    unmount();
    const empty = inEnglish(<ChapterUnitsCard api={api({ listChapterUnits: vi.fn().mockResolvedValue([]) })} chapters={CHAPTERS} />);
    expect(await screen.findByText("No units or worksites yet.")).toBeInTheDocument();
    empty.unmount();
    const { container } = inEnglish(<ChapterUnitsCard api={{}} chapters={CHAPTERS} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Local profile card", () => {
  const profile = {
    officeAddress: "12 Harbor St", phone: "555 0100", officeHours: "Mon–Fri 9–5", employer: "Port Kinsey Transit",
    contractStartsOn: "2024-07-01", contractEndsOn: "2027-06-30", boardSchedule: "Second Tuesday, 6 PM", timeZone: "America/New_York",
    units: [GARAGE], canEdit: true,
  };

  it.each([
    ["en", "Office phone", "Save campaign profile",
      "Use 7 to 40 characters: digits, spaces, and + ( ) . - only.",
      "Check the office phone. Use 7 to 40 characters: digits, spaces, and + ( ) . - only.",
      "The campaign profile could not be saved. Try again."],
    ["es", "Teléfono de la oficina", "Guardar perfil de la campaña",
      "Usa de 7 a 40 caracteres: solo dígitos, espacios y + ( ) . -.",
      "Revisa el teléfono de la oficina. Usa de 7 a 40 caracteres: solo dígitos, espacios y + ( ) . -.",
      "No se pudo guardar el perfil de la campaña. Inténtalo de nuevo."],
  ])("explains local profile input rules and keeps what was typed when a save is refused (%s)", async (lang, phoneLabel, saveLabel, phoneHint, phoneError, saveError) => {
    const save = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("Save local profile: invalid profile"), { code: "22023" }))
      .mockResolvedValueOnce(profile);
    render(<LanguageProvider lang={lang}><LocalProfileCard api={{ loadLocalProfile: async () => profile, saveLocalProfile: save }} /></LanguageProvider>);
    const phone = await screen.findByRole("textbox", { name: phoneLabel });
    const submit = screen.getByRole("button", { name: saveLabel });
    expect(phone).toHaveAccessibleDescription(phoneHint);
    fireEvent.change(phone, { target: { value: "1".repeat(32) } });
    expect(screen.getByText("32 / 40")).toBeVisible();

    fireEvent.change(phone, { target: { value: "508-555-0100 ext. 12" } });
    fireEvent.click(submit);
    expect(screen.getByRole("alert")).toHaveTextContent(phoneError);
    expect(phone).toHaveAttribute("aria-invalid", "true");
    expect(phone).toHaveValue("508-555-0100 ext. 12");
    expect(save).not.toHaveBeenCalled();

    fireEvent.change(phone, { target: { value: "+1 (508) 555.0100" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(saveError);
    expect(phone).toHaveValue("+1 (508) 555.0100");
    fireEvent.click(submit);
    await waitFor(() => expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ phone: "+1 (508) 555.0100", timeZone: "America/New_York" })));
  });

  // #9507: nothing reads the profile's old time zone (each group's zone lives
  // on the Time zones card since #9446), so the card never asks for it, and a
  // saved value goes back unchanged because the save replaces the whole row.
  it.each([
    ["en", "Save campaign profile", "25 people"],
    ["es", "Guardar perfil de la campaña", "25 personas"],
  ])("never asks for the old time zone, keeps a saved one and lists the starting unit once (%s)", async (lang, saveLabel, people) => {
    const existing = {
      ...profile,
      timeZone: "US/Eastern",
      units: [{ ...GARAGE, name: GARAGE.chapterName, kind: "unit", headcount: 25 }, NIGHTS],
    };
    const save = vi.fn(async (fields) => ({ ...existing, ...fields }));
    render(<LanguageProvider lang={lang}><LocalProfileCard api={{ loadLocalProfile: async () => existing, saveLocalProfile: save }} /></LanguageProvider>);

    const submit = await screen.findByRole("button", { name: saveLabel });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText("US/Eastern")).toBeNull();
    expect(headcountLines()).toContain(`Fleet Maintenance · ${people}`);
    expect(headcountLines().some((line) => line.startsWith("Night crew · Fleet Maintenance"))).toBe(true);
    fireEvent.click(submit);
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ timeZone: "US/Eastern" })));
  });

  it("saves a contract edit without collecting or clearing the legacy board schedule", async () => {
    const saveLocal = vi.fn().mockImplementation(async (fields) => ({ ...profile, ...fields }));
    const onNotice = vi.fn();
    inEnglish(<LocalProfileCard api={{ loadLocalProfile: vi.fn().mockResolvedValue(profile), saveLocalProfile: saveLocal }} onNotice={onNotice} />);
    expect(await screen.findByLabelText("Employer")).toHaveValue("Port Kinsey Transit");
    expect(screen.getByLabelText("Office address")).toHaveValue("12 Harbor St");
    expect(headcountLines()).toContain("Garage 4 · Fleet Maintenance · 38 people");
    fireEvent.change(screen.getByLabelText("Contract expires"), { target: { value: "2023-01-01" } });
    expect(screen.getByRole("alert")).toHaveTextContent("The contract cannot expire before it starts.");
    expect(screen.getByRole("button", { name: "Save campaign profile" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Contract expires"), { target: { value: "2028-06-30" } });
    expect(screen.queryByRole("textbox", { name: "Board meeting schedule" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save campaign profile" }));
    await waitFor(() => expect(saveLocal).toHaveBeenCalledWith(expect.objectContaining({ contractEndsOn: "2028-06-30", boardSchedule: "Second Tuesday, 6 PM", timeZone: "America/New_York" })));
    expect(onNotice).toHaveBeenCalledWith("Campaign profile saved.");
  });

  // Save local profile keeps focus while it saves, and a second
  // activation in the same tick sends no second save.
  it("keeps Save local profile focused while it saves, and saves once in one tick", async () => {
    const saveLocal = vi.fn(async (fields) => ({ ...profile, ...fields }));
    inEnglish(<LocalProfileCard api={{ loadLocalProfile: vi.fn().mockResolvedValue(profile), saveLocalProfile: saveLocal }} />);
    await screen.findByLabelText("Employer");
    await expectHeldWriteFocus(saveLocal, screen.getByRole("button", { name: "Save campaign profile" }));
    expect(saveLocal).toHaveBeenCalledTimes(1);
    const save = screen.getByRole("button", { name: "Save campaign profile" });
    await waitFor(() => expect(save).not.toHaveAttribute("aria-disabled"));
    await expectOneWriteFromOneTick(saveLocal, [() => fireEvent.click(save), () => fireEvent.click(save)]);
  });

  it("shows the Units card's latest headcounts instead of its own first read", async () => {
    const { rerender } = inEnglish(<LocalProfileCard api={{ loadLocalProfile: vi.fn().mockResolvedValue(profile) }} units={null} />);
    await waitFor(() => expect(headcountLines()).toContain("Garage 4 · Fleet Maintenance · 38 people"));
    rerender(<LanguageProvider lang="en"><LocalProfileCard api={{ loadLocalProfile: vi.fn().mockResolvedValue(profile) }} units={[{ ...GARAGE, headcount: 50 }]} /></LanguageProvider>);
    expect(headcountLines()).toContain("Garage 4 · Fleet Maintenance · 50 people");
    expect(screen.queryByText(/38 people/)).not.toBeInTheDocument();
  });

  it("says a refused save failed, reads only for non-admins, and reports an unreadable profile", async () => {
    const failing = vi.fn().mockRejectedValue(new Error("22023"));
    const { unmount } = inEnglish(<LocalProfileCard api={{ loadLocalProfile: vi.fn().mockResolvedValue(profile), saveLocalProfile: failing }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Save campaign profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The campaign profile could not be saved.");
    unmount();
    const reader = inEnglish(<LocalProfileCard api={{ loadLocalProfile: vi.fn().mockResolvedValue({ ...profile, employer: null, units: [], canEdit: false }) }} />);
    expect(await screen.findByText("Not set")).toBeInTheDocument();
    expect(screen.getByText("12 Harbor St")).toBeInTheDocument();
    expect(screen.queryByText("Second Tuesday, 6 PM")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("No units or worksites yet.")).toBeInTheDocument();
    reader.unmount();
    const broken = inEnglish(<LocalProfileCard api={{ loadLocalProfile: vi.fn().mockRejectedValue(new Error("x")) }} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The campaign profile could not be loaded.");
    broken.unmount();
    const { container } = inEnglish(<LocalProfileCard api={{}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("organization words in the labels card", () => {
  const configuration = { settings: [], labelKeys: ["nav.home", "nav.myChapter"], labelOverrides: { "term.chapter": "Shop" } };

  it("lists the campaign and worksite words first and saves every change with one Save", async () => {
    const updateOrganizationLabel = vi.fn().mockResolvedValue({ updated: true });
    const reload = vi.fn();
    const onNotice = vi.fn();
    const { container } = inEnglish(<AdminSecurityConfiguration configuration={configuration} failedLoginInbox={null}
      api={{ updateOrganizationLabel, updateOrganizationSetting: vi.fn() }} reload={reload} onNotice={onNotice} />);
    const labels = within(container.querySelector("#admin-labels"));
    expect(labels.getByRole("heading", { name: "Words used everywhere" })).toBeInTheDocument();
    const textboxes = labels.getAllByRole("textbox");
    expect(textboxes[0]).toHaveValue("Shop");
    expect(textboxes).toHaveLength(6);
    const worksite = labels.getByRole("textbox", { name: "worksite" });
    fireEvent.change(worksite, { target: { value: "<garage>" } });
    expect(worksite).toHaveAttribute("aria-invalid", "true");
    expect(worksite).toHaveAccessibleDescription("Start with a letter. Use letters, spaces, hyphens, apostrophes or ampersands, up to 30 characters.");
    expectRefusedEveryWay(labels.getByRole("button", { name: "Save labels" }), "Fix the highlighted labels before saving.", () => updateOrganizationLabel.mock.calls.length > 0);
    fireEvent.change(labels.getByRole("textbox", { name: "worksite" }), { target: { value: "Garage" } });
    fireEvent.change(labels.getByRole("textbox", { name: "Home" }), { target: { value: "Start" } });
    fireEvent.click(labels.getByRole("button", { name: "Save labels" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Organization labels saved."));
    expect(updateOrganizationLabel.mock.calls).toEqual([["term.worksite", "Garage"], ["nav.home", "Start"]]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("explains the invalid term beside its Spanish field and Save", () => {
    const updateOrganizationLabel = vi.fn();
    const { container } = render(<LanguageProvider lang="es">
      <AdminSecurityConfiguration configuration={configuration} failedLoginInbox={null}
        api={{ updateOrganizationLabel, updateOrganizationSetting: vi.fn() }} reload={vi.fn()} onNotice={vi.fn()} />
    </LanguageProvider>);
    const labels = within(container.querySelector("#admin-labels"));
    const field = within(container.querySelector('[data-label-key="term.worksite"]')).getByRole("textbox");
    const validTerm = within(container.querySelector('[data-label-key="term.chapter"]')).getByRole("textbox");
    fireEvent.change(field, { target: { value: "Taller 2" } });
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("Empieza con una letra. Usa letras, espacios, guiones, apóstrofos o el signo &, hasta 30 caracteres.");
    expect(validTerm).toHaveAccessibleDescription("Empieza con una letra. Usa letras, espacios, guiones, apóstrofos o el signo &, hasta 30 caracteres.");
    const save = labels.getByRole("button", { name: "Guardar etiquetas" });
    expectRefusedEveryWay(save, "Corrige las etiquetas marcadas antes de guardar.", () => updateOrganizationLabel.mock.calls.length > 0);
    fireEvent.change(field, { target: { value: "Taller & Garaje" } });
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(save).not.toHaveAttribute("aria-disabled");
  });

  it("stops writing as soon as a write answers without a result (a superseded session)", async () => {
    const updateOrganizationLabel = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue({ updated: true });
    const onNotice = vi.fn();
    const reload = vi.fn();
    const { container } = inEnglish(<AdminSecurityConfiguration configuration={configuration} failedLoginInbox={null}
      api={{ updateOrganizationLabel, updateOrganizationSetting: vi.fn() }} reload={reload} onNotice={onNotice} />);
    const labels = within(container.querySelector("#admin-labels"));
    fireEvent.change(labels.getByRole("textbox", { name: "worksite" }), { target: { value: "Garage" } });
    fireEvent.change(labels.getByRole("textbox", { name: "Home" }), { target: { value: "Start" } });
    fireEvent.click(labels.getByRole("button", { name: "Save labels" }));
    await waitFor(() => expect(updateOrganizationLabel).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(updateOrganizationLabel).toHaveBeenCalledTimes(1);
    expect(onNotice).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps the drafts and says so when a save fails", async () => {
    const updateOrganizationLabel = vi.fn().mockRejectedValue(new Error("22023"));
    const { container } = inEnglish(<AdminSecurityConfiguration configuration={configuration} failedLoginInbox={null}
      api={{ updateOrganizationLabel, updateOrganizationSetting: vi.fn() }} reload={vi.fn()} onNotice={vi.fn()} />);
    const labels = within(container.querySelector("#admin-labels"));
    fireEvent.change(labels.getByRole("textbox", { name: "campaigns" }), { target: { value: "Shops" } });
    fireEvent.click(labels.getByRole("button", { name: "Save labels" }));
    expect(await labels.findByRole("alert")).toBeInTheDocument();
    expect(labels.getByRole("textbox", { name: "campaigns" })).toHaveValue("Shops");
  });
});

describe("one unit list across the Organization page", () => {

  it("lets a save win over the Units card's own slower first read", async () => {
    let finishFirstRead;
    const units = {
      listChapterUnits: vi.fn().mockReturnValueOnce(new Promise((resolve) => { finishFirstRead = resolve; })),
      saveChapterUnit: vi.fn().mockResolvedValue([GARAGE, { ...NIGHTS, chapterId: "ops", name: "Dispatch" }]),
      deleteChapterUnit: vi.fn(),
    };
    inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dispatch" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Dispatch")).toBeInTheDocument();
    finishFirstRead([]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText("Dispatch")).toBeInTheDocument();
    expect(screen.queryByText("No units or worksites yet.")).not.toBeInTheDocument();
  });

  it("keeps Local profile on the saved headcount when the desk's first units read answers late", async () => {
    const desk = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    desk.organization = { ...(desk.organization ?? {}), chapters: CHAPTERS };
    let finishDeskRead;
    const listChapterUnits = vi.fn()
      .mockReturnValueOnce(new Promise((resolve) => { finishDeskRead = resolve; }))
      .mockResolvedValue([GARAGE]);
    const adminApi = {
      loadDesk: vi.fn().mockResolvedValue(desk),
      listChapterUnits,
      saveChapterUnit: vi.fn().mockResolvedValue([{ ...GARAGE, headcount: 50 }]),
      deleteChapterUnit: vi.fn(),
      loadLocalProfile: vi.fn().mockResolvedValue({ employer: "Port Kinsey Transit", units: [GARAGE], canEdit: false }),
      grantRole: vi.fn(), revokeRole: vi.fn(), searchMembers: vi.fn(), createEvent: vi.fn(), updateEvent: vi.fn(), resetMfa: vi.fn(),
    };
    inEnglish(<AdminView data={{ member: { initials: "PH" }, rewardItems: [] }} api={adminApi} onNotice={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Garage 4" }));
    fireEvent.input(screen.getByLabelText("Headcount"), { target: { value: "50" } });
    fireEvent.click(within(screen.getByRole("heading", { name: "Edit unit or worksite" }).closest("form")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(headcountLines()).toContain("Garage 4 · Fleet Maintenance · 50 people"));
    finishDeskRead([GARAGE]);
    await waitFor(() => expect(listChapterUnits).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(headcountLines()).toContain("Garage 4 · Fleet Maintenance · 50 people");
    expect(headcountLines()).not.toContain("Garage 4 · Fleet Maintenance · 38 people");
  });
});

describe("org-start guide structure step", () => {
  it("opens the Organization page, where units and worksites are set up, before Feature switches", () => {
    expect(ORG_START_MILESTONES.find((entry) => entry.id === "structure").opens.map((entry) => entry.path)).toEqual(["/m/admin/organization", "/m/admin/configuration"]);
    const payload = { state: "active", organizationName: "Port Kinsey", viewer: { isAdmin: true }, milestones: [] };
    const structure = orgStartGuide(payload, { reachable: () => true }).view.milestones.find((entry) => entry.id === "structure");
    expect(structure.open.path).toBe("/m/admin/organization");
  });

  // REQ-UG-MULTI-UNIT-SETUP-GUIDE-20261109: a landed unit write tells
  // the staff guide to read the units step's facts again; a failed one does not.
  it("announces a campaign setup change after a unit is saved or removed, and not after a failure", async () => {
    const heard = vi.fn();
    window.addEventListener(CHAPTER_SETUP_CHANGED_EVENT, heard);
    try {
      const units = {
        listChapterUnits: vi.fn().mockResolvedValue([GARAGE, NIGHTS]),
        saveChapterUnit: vi.fn().mockResolvedValue([GARAGE, NIGHTS]),
        deleteChapterUnit: vi.fn().mockResolvedValue([NIGHTS]),
      };
      inEnglish(<ChapterUnitsCard api={units} chapters={CHAPTERS} />);
      await screen.findByText("Garage 4");
      fireEvent.change(screen.getByLabelText("Campaign"), { target: { value: "ops" } });
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Dispatch desk" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
      units.saveChapterUnit.mockRejectedValueOnce(new Error("down"));
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Second desk" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(units.saveChapterUnit).toHaveBeenCalledTimes(2));
      expect(heard).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Archive Garage 4" }));
      fireEvent.click(within(screen.getByRole("group", { name: /Archive Garage 4\?/ })).getByRole("button", { name: "Yes, archive" }));
      await waitFor(() => expect(units.deleteChapterUnit).toHaveBeenCalledWith(GARAGE.id));
      await waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
    } finally {
      window.removeEventListener(CHAPTER_SETUP_CHANGED_EVENT, heard);
    }
  });
});


describe("invite into a campaign's unit", () => {
  it("announces the ask-an-administrator instruction in the mounted unit live region", async () => {
    const desk = structuredClone(fallbackData.adminDesk);
    desk.invitations = {
      chapter: { id: "fleet", name: "Fleet Maintenance" },
      chapters: [{ id: "fleet", name: "Fleet Maintenance", grantsAccess: true }],
      items: [],
    };
    let finishRead;
    const api = {
      loadDesk: vi.fn().mockResolvedValue(desk),
      listChapterUnits: vi.fn(() => new Promise((resolve) => { finishRead = resolve; })),
    };
    inEnglish(<AdminView data={{ member: { initials: "PH", chapterRoles: ["admin"] } }} api={api} onNotice={vi.fn()} />);
    const card = within((await screen.findByRole("heading", { name: "Invite a worker" })).closest("article"));
    fireEvent.change(card.getByLabelText("Starting access"), { target: { value: "steward" } });
    const live = (await card.findByText("Loading campaign units…")).closest('[aria-live="polite"]');
    expect(live).toBeInTheDocument();
    await act(async () => { finishRead([]); });
    const instruction = await card.findByText("This campaign has no units yet. Ask an Admin to add one.");
    expect(instruction.closest('[aria-live="polite"]')).toBe(live);
  });

  it("retries the required steward unit read without clearing the invitation draft", async () => {
    const desk = structuredClone(fallbackData.adminDesk);
    desk.invitations = {
      chapter: { id: "fleet", name: "Fleet Maintenance" },
      chapters: [{ id: "fleet", name: "Fleet Maintenance", grantsAccess: true }],
      items: [],
    };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(desk),
      listChapterUnits: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([GARAGE]),
    };
    inEnglish(<AdminView data={{ member: { initials: "PH", organizationRoles: ["admin"] } }} api={api} onNotice={vi.fn()} />);
    const card = within((await screen.findByRole("heading", { name: "Invite a worker" })).closest("article"));
    fireEvent.change(card.getByLabelText("Full name"), { target: { value: "Avery Example" } });
    fireEvent.change(card.getByLabelText("Starting access"), { target: { value: "steward" } });
    expect(await card.findByText("Campaign units could not be loaded.")).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: "Try again" }));
    expect(await card.findByRole("option", { name: "Garage 4 · Worksite" })).toBeVisible();
    expect(card.getByLabelText("Full name")).toHaveValue("Avery Example");
  });

  it("offers the chosen chapter's units and sends the picked one", async () => {
    const desk = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    desk.invitations = {
      chapter: { id: "fleet", name: "Fleet Maintenance" },
      chapters: [{ id: "fleet", name: "Fleet Maintenance", grantsAccess: true }, { id: "ops", name: "Operations", grantsAccess: true }],
      items: [],
    };
    const adminApi = {
      loadDesk: vi.fn().mockResolvedValue(desk),
      listChapterUnits: vi.fn().mockResolvedValue([GARAGE, NIGHTS]),
      saveChapterUnit: vi.fn(), deleteChapterUnit: vi.fn(),
      inviteMember: vi.fn().mockResolvedValue({ accepted: true }),
      grantRole: vi.fn(), revokeRole: vi.fn(), searchMembers: vi.fn(), createEvent: vi.fn(), updateEvent: vi.fn(), resetMfa: vi.fn(),
    };
    inEnglish(<AdminView data={{ member: { initials: "PH" }, rewardItems: [] }} api={adminApi} onNotice={vi.fn()} />);
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    const unit = await within(card).findByLabelText(/Unit or worksite/);
    expect([...unit.options].map((option) => option.textContent)).toEqual(["None", "Garage 4 · Worksite", "Night crew · Unit"]);
    fireEvent.change(unit, { target: { value: GARAGE.id } });
    fireEvent.change(within(card).getByLabelText("Campaign"), { target: { value: "ops" } });
    expect(within(card).queryByLabelText(/Unit or worksite/)).not.toBeInTheDocument();
    fireEvent.change(within(card).getByLabelText("Campaign"), { target: { value: "fleet" } });
    fireEvent.change(within(card).getByLabelText(/Unit or worksite/), { target: { value: GARAGE.id } });
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Pete Halvorsen" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "pete@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(adminApi.inviteMember).toHaveBeenCalledWith(expect.objectContaining({ chapterId: "fleet", unitId: GARAGE.id })));
  });

  // #6604: set_member_invitation_unit needs chapter-admin
  // authority, so a chapter the inviter only presides over (grantsAccess
  // false) offers no unit and never sends one.
  it("offers and sends no unit for a chapter the inviter only presides over", async () => {
    const presided = { chapter: { id: "fleet", name: "Fleet Maintenance" }, chapters: [{ id: "fleet", name: "Fleet Maintenance", grantsAccess: false }] };
    expect(invitationUnitsFor(presided, "fleet", [GARAGE, NIGHTS])).toEqual([]);
    expect(invitationUnitsFor({ ...presided, chapters: [{ ...presided.chapters[0], grantsAccess: true }] }, "fleet", [GARAGE, NIGHTS]).map((unit) => unit.id)).toEqual([GARAGE.id, NIGHTS.id]);
    expect(invitationUnitsFor(null, "fleet", [GARAGE])).toEqual([]);

    const desk = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    desk.invitations = { ...presided, items: [] };
    const adminApi = {
      loadDesk: vi.fn().mockResolvedValue(desk),
      listChapterUnits: vi.fn().mockResolvedValue([GARAGE, NIGHTS]),
      saveChapterUnit: vi.fn(), deleteChapterUnit: vi.fn(),
      inviteMember: vi.fn().mockResolvedValue({ accepted: true }),
      grantRole: vi.fn(), revokeRole: vi.fn(), searchMembers: vi.fn(), createEvent: vi.fn(), updateEvent: vi.fn(), resetMfa: vi.fn(),
    };
    inEnglish(<AdminView data={{ member: { initials: "PH" }, rewardItems: [] }} api={adminApi} onNotice={vi.fn()} />);
    const card = (await screen.findByRole("heading", { name: "Invite a worker" })).closest("article");
    await waitFor(() => expect(adminApi.listChapterUnits).toHaveBeenCalled());
    expect(within(card).queryByLabelText(/Unit or worksite/)).not.toBeInTheDocument();
    fireEvent.change(within(card).getByLabelText("Full name"), { target: { value: "Pete Halvorsen" } });
    fireEvent.change(within(card).getByLabelText("Email address"), { target: { value: "pete@example.org" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(adminApi.inviteMember).toHaveBeenCalled());
    expect(adminApi.inviteMember.mock.calls[0][0]).not.toHaveProperty("unitId");
  });
});
