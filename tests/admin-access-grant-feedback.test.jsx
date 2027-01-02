// BUG-UNIONGROUND-PRESIDENT-GRANT-UNCONFIRMED-AND-NOT-APPLIED-20261006: a
// founder granted President and "never saw whether the grant stuck". The
// access card now keeps the outcome in place, names the member and role, says
// when the grantee will see it, and says when the staff two-step policy will
// hold the role back (loadMemberApp gives such a grantee no staff roles).
import { confirmChange } from "./helpers/confirmChange.js";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdminView } from "../src/views/AdminView.jsx";
import { directoryRoleApi } from "../src/lib/directoryRoleApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { mergeSelectedMembershipRoles, revokeMemberRole } from "../src/lib/memberApi.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const DEE = { userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", memberSince: 2019, roles: [] };

function desk({ requireStaffMfa = false, staff } = {}) {
  const value = JSON.parse(JSON.stringify(fallbackData.adminDesk));
  value.mfaPolicy = { requireStaffMfa, staffTotal: 2, staffEnrolled: 1, callerEnrolled: true };
  if (staff) value.mfa = { ...value.mfa, staff };
  return value;
}

function renderAccess({ lang = "en", grantRole, deskValue = desk(), afterWrite, listChapterUnits, rpc } = {}) {
  const loadDesk = vi.fn().mockResolvedValue(afterWrite ?? deskValue);
  if (afterWrite) loadDesk.mockResolvedValueOnce(deskValue);
  const api = {
    loadDesk,
    directoryRoles: rpc && directoryRoleApi({ rpc }),
    grantRole: grantRole || vi.fn().mockResolvedValue({ granted: true }),
    revokeRole: vi.fn().mockResolvedValue({ revoked: true }),
    searchMembers: vi.fn().mockResolvedValue([DEE]),
    loadFormTemplates: vi.fn().mockResolvedValue([]),
    loadFailedLoginInbox: vi.fn().mockResolvedValue({ items: [], openLast24Hours: 0, attentionThreshold: 5 }),
    loadAdministrativeEvidence: vi.fn().mockResolvedValue({ fieldNoteBlocks: [], packets: [], actions: [], history: [] }),
    listChapterUnits,
  };
  const onNotice = vi.fn();
  const view = (nextApi, member = {}) => (
    <LanguageProvider lang={lang}>
      <AdminView data={{ member: { initials: "CR", chapterName: "Copperline Library", organizationRoles: ["admin"], ...(rpc && { organizationId: "org", id: "viewer" }), ...member } }} api={nextApi} onNotice={onNotice} />
    </LanguageProvider>
  );
  const { rerender } = render(view(api));
  return { api, onNotice, refresh: (nextApi, member) => rerender(view(nextApi, member)) };
}

describe("Admin steward chapter units", () => {
  const garage = { id: "garage", chapterId: "fleet", chapterName: "Fleet Maintenance", name: "Garage" };
  const accessCard = () => within(document.getElementById("admin-access"));

  async function chooseSteward() {
    fireEvent.change(await screen.findByRole("combobox", { name: "Access role to grant" }), { target: { value: "steward" } });
    return accessCard();
  }

  async function chooseFleet(access) {
    const chapter = (await access.findByRole("option", { name: "Fleet Maintenance" })).closest("select");
    fireEvent.change(chapter, { target: { value: "fleet" } });
  }

  it("explains a failed chapter units read and restores selection after retry", async () => {
    const listChapterUnits = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([garage]);
    renderAccess({ listChapterUnits });
    const access = await chooseSteward();
    expect(await access.findByText("Campaign units could not be loaded.")).toBeVisible();
    expect(access.queryByText("No campaign units are available.")).not.toBeInTheDocument();
    fireEvent.click(access.getByRole("button", { name: "Try again" }));
    await chooseFleet(access);
    expect(access.getByRole("option", { name: "Garage" })).toBeVisible();
    expect(access.queryByText("Campaign units could not be loaded.")).not.toBeInTheDocument();
  });

  it("links to unit setup after a successful empty read", async () => {
    renderAccess({ listChapterUnits: vi.fn().mockResolvedValue([]) });
    const access = await chooseSteward();
    expect(await access.findByText("No campaign units are available.")).toBeVisible();
    expect(access.getByRole("link", { name: "Open Organization" })).toHaveAttribute("href", "/m/admin/organization");
    expect(access.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("keeps the picked unit after a failed refresh and drops it after a successful empty read", async () => {
    const listChapterUnits = vi.fn()
      .mockResolvedValueOnce([garage])
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([]);
    const { api, refresh } = renderAccess({ listChapterUnits });
    const access = await chooseSteward();
    await chooseFleet(access);
    fireEvent.change(access.getByRole("option", { name: "Garage" }).closest("select"), { target: { value: "garage" } });

    refresh({ ...api });
    await screen.findByText("Campaign units could not be loaded.");
    const picked = accessCard().getByRole("option", { name: "Garage" });
    expect(picked.closest("select")).toHaveValue("garage");
    fireEvent.click(accessCard().getByRole("button", { name: "Try again" }));
    expect(await accessCard().findByText("No campaign units are available.")).toBeVisible();
    expect(accessCard().queryByRole("option", { name: "Garage" })).not.toBeInTheDocument();
  });

  it("shows unit setup for the selected campaign when only another chapter has units", async () => {
    const listChapterUnits = vi.fn().mockResolvedValueOnce([garage])
      .mockResolvedValueOnce([{ ...garage, id: "ridge-unit", chapterId: "ridge", chapterName: "Ridge", name: "Ridge unit" }]);
    const { api, refresh } = renderAccess({ listChapterUnits });
    await chooseFleet(await chooseSteward());
    refresh({ ...api });
    const empty = await screen.findByText("No campaign units are available.");
    expect(empty).toBeVisible();
    expect(accessCard().queryByRole("option", { name: "Ridge unit" })).not.toBeInTheDocument();
    expect(accessCard().queryByText(/^Choose a campaign unit for the committee member/)).not.toBeInTheDocument();
  });

  it("discards the old rows when the desk scope changes and the new read fails", async () => {
    const listChapterUnits = vi.fn().mockResolvedValueOnce([garage]).mockRejectedValueOnce(new Error("offline"));
    const { api, refresh } = renderAccess({ listChapterUnits });
    const access = await chooseSteward();
    await chooseFleet(access);
    expect(access.getByRole("option", { name: "Garage" })).toBeVisible();

    refresh(api, { chapterId: "ridge" });
    const newAccess = await chooseSteward();
    expect(await newAccess.findByText("Campaign units could not be loaded.")).toBeVisible();
    expect(newAccess.queryByRole("option", { name: "Garage" })).not.toBeInTheDocument();
  });
});

async function grantPresident({ search, role, grant }) {
  await screen.findAllByText("Alex Rivera");
  const access = within(document.getElementById("admin-access"));
  fireEvent.change(access.getByRole("searchbox", { name: search }), { target: { value: "Dee" } });
  fireEvent.submit(access.getByRole("searchbox", { name: search }).closest("form"));
  await access.findByText("Dee Whitcombe");
  fireEvent.change(access.getByRole("combobox", { name: role }), { target: { value: "vp" } });
  fireEvent.click(access.getByRole("button", { name: new RegExp(`^${grant}`) }));
  confirmChange();
  return access;
}

const VISIBLE = "They will see it the next time they open or refresh Union Ground; they do not need to sign in again.";
const UNKNOWN = "If two-step sign-in is required for staff here and Dee Whitcombe has no authenticator app, Campaign chair stays paused for them.";
const PAUSED = "Your organization requires two-step sign-in for staff and Dee Whitcombe has no authenticator app yet, so Campaign chair stays paused for them until they set one up in Settings.";

const EN = { search: "Search workers by name (min 2 characters)", role: "Access role to grant", grant: "Grant organization-wide Campaign chair to Dee Whitcombe" };

describe("access card grant result", () => {
  it.each([
    ["en", "Committee", /units.*groups.*permanent/i],
    ["es", "Comité", /unidades.*grupos.*permanente/i],
  ])("explains the paused removal in %s without offering a submit", async (lang, steward, units) => {
    const value = desk();
    value.roster = [{ userId: "one", fullName: "Avery Tamarack", initials: "AT", roles: ["steward", "admin"] }];
    const { api } = renderAccess({ lang, deskValue: value });
    const row = within((await screen.findByText("Avery Tamarack")).closest(".ach-roster__row"));
    expect(row.getAllByRole("button")).toHaveLength(1);
    expect(row.getByRole("button")).toHaveAccessibleName(/Admin/);
    for (const [name, reason] of [[steward, units]]) {
      const chip = row.getByRole("group", { name });
      expect(chip).toHaveAccessibleDescription(reason);
      expect(document.getElementById(chip.getAttribute("aria-describedby"))).toBeVisible();
      fireEvent.click(chip);
    }
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.revokeRole).not.toHaveBeenCalled();
  });

  it.each(["steward"])("rejects a stale %s roster submit before the shared RPC", async (role) => {
    const rpc = vi.fn().mockResolvedValue({ data: { changed: true } });
    await expect(revokeMemberRole({ rpc }, "one", role)).rejects.toThrow(/preview/i);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["cancel", "escape"])("keeps organization-wide access and returns focus on %s", async (dismissal) => {
    const value = desk();
    value.roster = [{ userId: "tamarack-avery", fullName: "Avery Tamarack", initials: "AT", roles: ["advisor"] }];
    const { api } = renderAccess({ deskValue: value });
    const opener = await screen.findByRole("button", { name: "Remove organization-wide Advisor from Avery Tamarack" });
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: /Remove organization-wide Advisor from Avery Tamarack/ });
    expect(dialog).toHaveTextContent("They lose organization-wide Advisor access across every campaign in this organization. Campaign-specific access remains unchanged.");
    expect(api.revokeRole).not.toHaveBeenCalled();
    if (dismissal === "cancel") fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    else fireEvent.keyDown(document, { key: "Escape" });
    // Keep the close/focus assertions, with headroom for the 234ms exit
    // transition when an instrumented runner's event loop is under load.
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), { timeout: 5_000 });
    expect(api.revokeRole).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();
    expect(opener).toBeEnabled();
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
  });

  it("confirms only the named person's displayed role and leaves other grants", async () => {
    const value = desk();
    const avery = { userId: "tamarack-avery", fullName: "Avery Tamarack", initials: "AT", roles: ["advisor", "admin"] };
    const blake = { userId: "tamarack-blake", fullName: "Blake Tamarack", initials: "BT", roles: ["advisor"] };
    value.roster = [avery, blake];
    const after = { ...value, roster: [{ ...avery, roles: ["admin"] }, blake] };
    const { api } = renderAccess({ deskValue: value, afterWrite: after });
    fireEvent.click(await screen.findByRole("button", { name: "Remove organization-wide Advisor from Avery Tamarack" }));
    expect(api.revokeRole).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove organization-wide Advisor" }));
    await vi.waitFor(() => expect(api.revokeRole).toHaveBeenCalledExactlyOnceWith("tamarack-avery", "advisor"));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Remove organization-wide Advisor from Avery Tamarack" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Remove organization-wide Admin from Avery Tamarack" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove organization-wide Advisor from Blake Tamarack" })).toBeInTheDocument();
  });

  it("localizes organization-wide role confirmation in Spanish", async () => {
    const value = desk();
    value.roster = [{ userId: "tamarack-avery", fullName: "Avery Tamarack", initials: "AT", roles: ["advisor"] }];
    const { api } = renderAccess({ lang: "es", deskValue: value });
    fireEvent.click(await screen.findByRole("button", { name: "Quitar el rol Asesor/a de toda la organización a Avery Tamarack" }));
    const dialog = screen.getByRole("dialog", { name: /¿Quitar el rol Asesor\/a de toda la organización a Avery Tamarack/ });
    expect(dialog).toHaveTextContent("El acceso específico de cada campaña no cambia.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.revokeRole).not.toHaveBeenCalled();
  });

  it("keeps a named success on the card and says when the grantee will see it", async () => {
    const { api, onNotice } = renderAccess();
    const access = await grantPresident(EN);
    const result = await access.findByText(SPOKEN);
    expect(api.grantRole).toHaveBeenCalledWith("member-dw", "vp");
    expect(result).toHaveTextContent("Dee Whitcombe (With the campaign since 2019 · Worker ID ending DW) now holds Campaign chair.");
    expect(result).toHaveTextContent(VISIBLE);
    expect(result).not.toHaveTextContent("two-step");
    // The desk reloads after the write; the result survives the reload.
    await vi.waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    expect(access.getByText(SPOKEN)).toHaveTextContent("Dee Whitcombe (With the campaign since 2019 · Worker ID ending DW) now holds Campaign chair.");
    expect(onNotice).toHaveBeenCalledWith("Role granted");
  });

  // #4096: the next-load promise must not sit beside the
  // pause, because loadMemberApp gives that grantee no staff roles.
  it("says the role stays paused, and promises nothing, when staff two-step is required and the grantee has no authenticator", async () => {
    renderAccess({ deskValue: desk({ requireStaffMfa: true, staff: [{ userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", roles: ["vp"], totpVerified: false }] }) });
    const access = await grantPresident(EN);
    const result = await access.findByText(SPOKEN);
    expect(result).toHaveTextContent(PAUSED);
    expect(result).not.toHaveTextContent("they do not need to sign in again");
    expect(result).not.toHaveTextContent("next time they open");
  });

  it("points to Ajustes in the Spanish notice when the role stays paused", async () => {
    renderAccess({
      lang: "es",
      deskValue: desk({ requireStaffMfa: true, staff: [{ userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", roles: ["vp"], totpVerified: false }] }),
    });
    const access = await grantPresident({
      search: "Busca trabajadores por nombre (mín. 2 caracteres)",
      role: "Rol de acceso para conceder",
      grant: "Otorgar Presidencia de campaña para toda la organización a Dee Whitcombe",
    });
    const result = await access.findByText(SPOKEN);
    expect(result).toHaveTextContent("el rol Presidencia de campaña queda en pausa");
    expect(result).toHaveTextContent("queda en pausa hasta que configure una en Ajustes.");
  });

  it("drops the two-step warning when the grantee already has an authenticator", async () => {
    renderAccess({ deskValue: desk({ requireStaffMfa: true, staff: [{ userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", roles: ["vp"], totpVerified: true }] }) });
    const access = await grantPresident(EN);
    const result = await access.findByText(SPOKEN);
    expect(result).toHaveTextContent("Dee Whitcombe (With the campaign since 2019 · Worker ID ending DW) now holds Campaign chair.");
    expect(result).toHaveTextContent(VISIBLE);
    expect(result).not.toHaveTextContent("two-step");
  });

  // #4096: the MFA roster lists role holders only, so a first
  // grant is absent from the pre-grant desk. Absence is not "no authenticator".
  it("calls a first-time grantee unknown before the reload, then promises visibility once it lists them enrolled", async () => {
    const { api } = renderAccess({
      deskValue: desk({ requireStaffMfa: true }),
      afterWrite: desk({ requireStaffMfa: true, staff: [{ userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", roles: ["vp"], totpVerified: true }] }),
    });
    // Hold the post-grant reload open: the note first paints on the
    // pre-grant desk, whose roster does not list Dee at all.
    let finishReload;
    api.loadDesk.mockReturnValueOnce(new Promise((resolve) => { finishReload = resolve; }));
    const access = await grantPresident(EN);
    expect(await access.findByText(SPOKEN)).toHaveTextContent("Dee Whitcombe (With the campaign since 2019 · Worker ID ending DW) now holds Campaign chair.");
    await vi.waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    // Absent from the pre-grant roster: unknown, so neither paused nor promised.
    expect(access.getByText(SPOKEN)).toHaveTextContent(UNKNOWN);
    expect(access.getByText(SPOKEN)).not.toHaveTextContent(PAUSED);
    expect(access.getByText(SPOKEN)).not.toHaveTextContent(VISIBLE);
    finishReload(desk({ requireStaffMfa: true, staff: [{ userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", roles: ["vp"], totpVerified: true }] }));
    await screen.findAllByText("Dee Whitcombe");
    await vi.waitFor(() => expect(access.getByText(SPOKEN)).toHaveTextContent(VISIBLE));
    expect(access.getByText(SPOKEN)).not.toHaveTextContent("two-step");
  });

  it("names the pause once the post-grant reload lists a first-time grantee without an authenticator", async () => {
    const access = await (async () => {
      renderAccess({
        deskValue: desk({ requireStaffMfa: true }),
        afterWrite: desk({ requireStaffMfa: true, staff: [{ userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", roles: ["vp"], totpVerified: false }] }),
      });
      return grantPresident(EN);
    })();
    await vi.waitFor(() => expect(access.getByText(SPOKEN)).toHaveTextContent(PAUSED));
    expect(access.getByText(SPOKEN)).not.toHaveTextContent(VISIBLE);
  });

  it("treats an unread MFA roster as unknown, not unenrolled", async () => {
    const unread = desk({ requireStaffMfa: true });
    unread.mfa = null;
    renderAccess({ deskValue: unread });
    const access = await grantPresident(EN);
    const result = await access.findByText(SPOKEN);
    expect(result).toHaveTextContent("Dee Whitcombe (With the campaign since 2019 · Worker ID ending DW) now holds Campaign chair.");
    expect(result).toHaveTextContent(UNKNOWN);
    expect(result).not.toHaveTextContent(PAUSED);
    expect(result).not.toHaveTextContent(VISIBLE);
  });

  it("names a refusal from catalogue copy, never the server's English, in Spanish", async () => {
    const grantRole = vi.fn().mockRejectedValue(new MemberApiError("Grant role", { code: "42501", message: "organization admin required" }));
    renderAccess({ lang: "es", grantRole });
    const access = await grantPresident({
      search: "Busca trabajadores por nombre (mín. 2 caracteres)",
      role: "Rol de acceso para conceder",
      grant: "Otorgar Presidencia de campaña para toda la organización a Dee Whitcombe",
    });
    const alert = await access.findByRole("alert");
    expect(alert).toHaveTextContent("No se otorgó Presidencia de campaña a Dee Whitcombe (En la campaña desde 2019 · ID de trabajador terminado en DW). Tu rol no permite este cambio, así que no se cambió nada.");
    expect(alert).not.toHaveTextContent("organization admin required");
  });

  it("drops the note when the same role is removed again", async () => {
    const after = desk();
    after.roster = [...after.roster, { userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", memberSince: 2019, roles: ["vp"] }];
    const { api } = renderAccess({ afterWrite: after });
    const access = await grantPresident(EN);
    expect(await access.findByText(SPOKEN)).toHaveTextContent("Dee Whitcombe (With the campaign since 2019 · Worker ID ending DW) now holds Campaign chair.");
    fireEvent.click(await access.findByRole("button", { name: "Remove organization-wide Campaign chair from Dee Whitcombe" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove organization-wide Campaign chair" }));
    await vi.waitFor(() => expect(api.revokeRole).toHaveBeenCalledWith("member-dw", "vp"));
    await vi.waitFor(() => expect(access.queryByText(/now holds Campaign chair/)).not.toBeInTheDocument());
    // #4104: the search row drops the removed role too, so
    // its Grant button (disabled while the role is held) is offered again.
    await vi.waitFor(() => expect(access.getByRole("button", { name: new RegExp(`^${EN.grant}`) })).not.toBeDisabled());
  });

  // REQ-UNIONGROUND-FOUNDER-SOLE-ADMIN-HANDOFF-TO-OFFICERS-20261006: the
  // president removing the founder's Admin role needs the same in-place
  // confirmation as a grant.
  it("confirms a removal in place, naming the worker and role", async () => {
    const { api } = renderAccess();
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.click(access.getByRole("button", { name: "Remove organization-wide Admin from Alex Rivera" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove organization-wide Admin" }));
    await vi.waitFor(() => expect(api.revokeRole).toHaveBeenCalledWith("staff-ar", "admin"));
    expect(await access.findByText(SPOKEN)).toHaveTextContent("Alex Rivera (With the campaign since 2018 · Worker ID ending AR) no longer holds Admin.");
  });

  // #4104: a founder removing their own Admin role loses the
  // admin reads, so the reload fails; the confirmation must not be hidden
  // behind the failure card.
  it("confirms a founder's own Admin removal even though the desk can no longer load", async () => {
    const loadDesk = vi.fn().mockResolvedValueOnce(desk())
      .mockRejectedValue(new MemberApiError("Staff roster", { code: "42501", message: "organization admin required" }));
    const api = { loadDesk, revokeRole: vi.fn().mockResolvedValue({ revoked: true }), searchMembers: vi.fn().mockResolvedValue([]), loadFormTemplates: vi.fn().mockResolvedValue([]), loadFailedLoginInbox: vi.fn().mockResolvedValue({ items: [], openLast24Hours: 0, attentionThreshold: 5 }), loadAdministrativeEvidence: vi.fn().mockResolvedValue({ fieldNoteBlocks: [], packets: [], actions: [], history: [] }) };
    render(
      <LanguageProvider lang="en">
        <AdminView data={{ member: { id: "staff-ar", initials: "AR", chapterName: "Copperline Library", organizationRoles: ["admin"] } }} api={api} onNotice={vi.fn()} />
      </LanguageProvider>,
    );
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.click(access.getByRole("button", { name: "Remove organization-wide Admin from Alex Rivera" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove organization-wide Admin" }));
    await vi.waitFor(() => expect(loadDesk).toHaveBeenCalledTimes(2));
    // The admin's Home also carries the drag announcer's own status region
    // (#13183), so the result is the status that names the change.
    await waitFor(() => expect(screen.getAllByText(SPOKEN).find((node) => node.textContent.includes("no longer holds Admin")))
      .toHaveTextContent("Alex Rivera (With the campaign since 2018 · Worker ID ending AR) no longer holds Admin."));
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("names the last-admin refusal from catalogue copy", async () => {
    const { api } = renderAccess();
    api.revokeRole.mockRejectedValue(new MemberApiError("Revoke role", { code: "22023", message: "cannot remove the last organization admin" }));
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.click(access.getByRole("button", { name: "Remove organization-wide Admin from Alex Rivera" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove organization-wide Admin" }));
    const alert = await access.findByRole("alert");
    expect(alert).toHaveTextContent("Admin was not removed from Alex Rivera (With the campaign since 2018 · Worker ID ending AR). Union Ground always keeps at least one Admin, so another worker must hold Admin first.");
    expect(alert).not.toHaveTextContent("cannot remove the last");
  });

  it("names a refused grant and its reason in place", async () => {
    const grantRole = vi.fn().mockRejectedValue(new MemberApiError("Grant role", { code: "57014", message: "canceling statement due to statement timeout" }));
    renderAccess({ grantRole });
    const access = await grantPresident(EN);
    const alert = await access.findByRole("alert");
    expect(alert).toHaveTextContent("Campaign chair was not granted to Dee Whitcombe (With the campaign since 2019 · Worker ID ending DW). Union Ground is busy right now, so that did not finish. Try again in a moment.");
    expect(alert).not.toHaveTextContent("canceling statement");
    expect(access.queryByText(SPOKEN)).not.toBeInTheDocument();
  });

  it.each([
    ["en", EN, "This person already has the Campaign chair role.", "Choose the committee member’s unit above first.", /^Assign a committee member unit to Dee Whitcombe/],
    ["es", { search: "Busca trabajadores por nombre (mín. 2 caracteres)", role: "Rol de acceso para conceder", grant: "Otorgar Presidencia de campaña para toda la organización a Dee Whitcombe" },
      "Esta persona ya tiene el rol de Presidencia de campaña.", "Primero elige arriba la unidad de esta persona como miembro del comité.", /^Asignar una unidad de miembro del comité a Dee Whitcombe/],
  ])("says why Grant is blocked for a role already held and for a Steward with no unit chosen (%s)", async (lang, copy, held, needsUnit, assign) => {
    const grantRole = vi.fn().mockResolvedValue({ granted: true });
    const { api } = renderAccess({ lang, grantRole });
    api.searchMembers.mockResolvedValue([{ ...DEE, roles: ["vp"] }]);
    await screen.findAllByText("Alex Rivera");
    const access = within(document.getElementById("admin-access"));
    fireEvent.change(access.getByRole("searchbox", { name: copy.search }), { target: { value: "Dee" } });
    fireEvent.submit(access.getByRole("searchbox", { name: copy.search }).closest("form"));
    await access.findByText("Dee Whitcombe");
    fireEvent.change(access.getByRole("combobox", { name: copy.role }), { target: { value: "vp" } });
    const grant = access.getByRole("button", { name: new RegExp(`^${copy.grant}`) });
    expect(grant).toHaveAttribute("aria-disabled", "true");
    expect(grant).toHaveAccessibleDescription(held);
    fireEvent.click(grant);
    fireEvent.change(access.getByRole("combobox", { name: copy.role }), { target: { value: "steward" } });
    const unit = access.getByRole("button", { name: assign });
    expect(unit).toHaveAccessibleDescription(needsUnit);
    fireEvent.click(unit);
    expect(grantRole).not.toHaveBeenCalled();
  });

  it("says nothing changed when the worker already held the role", async () => {
    renderAccess({ grantRole: vi.fn().mockResolvedValue({ granted: false }) });
    const access = await grantPresident(EN);
    expect(await access.findByText(SPOKEN)).toHaveTextContent("Dee Whitcombe (With the campaign since 2019 · Worker ID ending DW) already holds Campaign chair. Nothing changed.");
  });

  it("reports the result in Spanish", async () => {
    renderAccess({ lang: "es" });
    const access = await grantPresident({
      search: "Busca trabajadores por nombre (mín. 2 caracteres)",
      role: "Rol de acceso para conceder",
      grant: "Otorgar Presidencia de campaña para toda la organización a Dee Whitcombe",
    });
    expect(await access.findByText(SPOKEN)).toHaveTextContent("Dee Whitcombe (En la campaña desde 2019 · ID de trabajador terminado en DW) ahora tiene el rol");
  });

  // The grantee half: every load re-reads get_my_chapter_memberships, whose
  // roles include organization_role_grants, so the next load carries the new
  // hat with no new sign-in or token refresh.
  it("gives the grantee the granted hat from the next load's membership projection", () => {
    const memberships = [{ chapterId: "c1", organizationId: "org-1", selected: true, roles: ["vp"], organizationRoles: ["vp"], chapterRoles: [] }];
    expect(mergeSelectedMembershipRoles([], memberships)).toEqual(["vp"]);
  });
});

// #15804: a gateway that answers instead of the server has not refused anything,
// so the page never says "was not granted" and "could not confirm" in one breath.
describe("a role given or removed when the gateway answers", () => {
  it.each([
    ["502", "An invalid response was received from the upstream server"],
    ["504", "The upstream server is timing out"],
  ])("says it could not confirm, and nothing else (%s)", async (_status, message) => {
    const lost = () => new MemberApiError("Role", { message });
    const { api, onNotice } = renderAccess({ grantRole: vi.fn().mockRejectedValue(lost()) });
    const access = await grantPresident(EN);
    const given = await access.findByRole("alert");
    expect(given).toHaveTextContent(/confirm whether Dee Whitcombe/u);
    expect(given).not.toHaveTextContent(/was not granted/u);

    api.revokeRole.mockRejectedValue(lost());
    fireEvent.click(access.getByRole("button", { name: "Remove organization-wide Admin from Alex Rivera" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove organization-wide Admin" }));
    await waitFor(() => expect(access.getByRole("alert")).toHaveTextContent(/confirm whether Admin was removed from Alex Rivera/u));
    expect(access.getByRole("alert")).not.toHaveTextContent(/was not removed/u);
    for (const [notice] of onNotice.mock.calls) expect(notice).toMatch(/could not confirm/u);
  });
});
