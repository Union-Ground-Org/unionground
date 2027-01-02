import { confirmChange } from "./helpers/confirmChange.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { chapterAccessCatalogue } from "../src/lib/i18n/chapterAccess.js";
import { CHAPTER_SETUP_CHANGED_EVENT } from "../src/lib/onboardingGuide.js";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { ChapterOfficePanel } from "../src/features/chapterAccess/ChapterOfficePanel.jsx";
import { DraftSharingPanel } from "../src/features/chapterAccess/DraftSharingPanel.jsx";
import { StewardSharedAccessPanel } from "../src/features/chapterAccess/StewardSharedAccessPanel.jsx";
import { GrievanceIdentityControl } from "../src/features/chapterAccess/GrievanceIdentityControl.jsx";
import { FormAnswerReview } from "../src/components/FormAnswerReview.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');
vi.mock("../src/lib/chapterAccessApi.js", async (original) => ({ ...(await original()), createChapterAccessApi: (client) => client?.access || null }));
// Unit settings have their own suite (unit-settings-editor); these access clients carry none.
vi.mock("../src/lib/unitSettings.js", async (original) => ({ ...(await original()), createUnitSettingsApi: (client) => client?.unitSettings || null }));
vi.mock("../src/features/notices/OfficerNoticeDesk.jsx", () => ({ OfficerNoticeDesk: ({ api, canPostOrganization }) => <div><span>{String(canPostOrganization)}</span><button onClick={() => { void api.publish("Notice", "Text", "es"); void api.listMine(); void api.receipts("n"); void api.listDrafts(); void api.resolveDraft("n", "publish"); }}>Test notice</button></div> }));
vi.mock("../src/lib/memberApi.js", () => ({ listMyMemberNotices: vi.fn(), getMemberNoticeReceipts: vi.fn(), listAnnouncementDrafts: vi.fn(), resolveAnnouncementDraft: vi.fn() }));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
// Fills the grant form as a person has to: nothing in it is chosen before.
function chooseGrant(form, { member = "m", role = "secretary", scope = "chapter" } = {}) {
  fireEvent.change(form.elements.member, { target: { value: member } });
  fireEvent.change(form.elements.role, { target: { value: role } });
  if (scope) fireEvent.change(form.elements.scope, { target: { value: scope } });
}
function chooseMembership(form, scope, action) {
  for (const [name, value] of [["member", "m"], ["scope", scope], ["action", action]]) fireEvent.change(form.elements[name], { target: { value } });
}
const wrap = (node, lang = "en") => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
const baseWorkspace = () => ({
  policy: { steward_grievances: true, steward_breadth: "chapter" },
  members: [{ id: "m", name: "Fictional Mira" }], units: [{ id: "u", name: "Garage", members: ["m"] }],
  committees: [{ id: "c", name: "Safety", purpose: "Review safety", starts_on: "2026-10-01", ends_on: "", grievance_access: false }],
  grants: [{ userId: "m", role: "secretary" }, { userId: "old", role: "steward", unitId: "u", scopeName: "Garage" }, { userId: "m", role: "records", committeeId: "c", scopeName: "Safety" }],
  roles: [{ role: "secretary", capability: "records" }, { role: "records", capability: "documents" }], settings: [{ role: "secretary", capability: "records", enabled: false }],
  grantableRoles: ["secretary", "records", "steward", "admin", "vp"], hasMoreMembers: true, hasMoreUnits: true, hasMoreCommittees: true,
});
const leadership = (workspace = baseWorkspace()) => ({ load: vi.fn(async () => workspace), setPolicy: vi.fn(async () => {}), setRole: vi.fn(async () => {}), setMember: vi.fn(async () => {}), saveCommittee: vi.fn(async () => {}), setCapability: vi.fn(async () => {}) });
describe("chapter leadership access", () => {
  it.each([
    ["en", "Edit committee", "Name", "Ends (optional)", "The end date must be on or after the start date.", "Enter a committee name. Leave out <, > and control characters."],
    ["es", "Editar comité", "Nombre", "Fin (opcional)", "La fecha de fin debe coincidir con la de inicio o ser posterior.", "Escribe un nombre para el comité. Evita los signos < y > y los caracteres de control."],
  ])("explains committee refusals inside the form without losing the draft (%s)", async (lang, edit, name, ends, dateError, nameError) => {
    const api = leadership();
    const refusal = (constraint) => Object.assign(new Error(`save_chapter_committee: new row for relation "chapter_committees" violates check constraint "${constraint}"`), {
      code: "23514", label: "save_chapter_committee",
    });
    api.saveCommittee.mockRejectedValueOnce(refusal("chapter_committees_check"))
      .mockRejectedValueOnce(refusal("chapter_committees_name_check"));
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />, lang));
    fireEvent.click(await screen.findByRole("button", { name: edit }));
    const nameInput = screen.getByLabelText(name);
    const endInput = screen.getByLabelText(ends);
    const form = nameInput.closest("form");
    fireEvent.change(nameInput, { target: { value: "Training" } });
    fireEvent.change(endInput, { target: { value: "2026-09-30" } });
    fireEvent.submit(form);
    expect(await within(form).findByRole("alert")).toHaveTextContent(dateError);
    expect(endInput).toHaveAccessibleDescription(dateError);
    expect(endInput).toHaveValue("2026-09-30");
    expect(nameInput).toHaveValue("Training");
    fireEvent.change(endInput, { target: { value: "2026-10-01" } });
    fireEvent.change(nameInput, { target: { value: "<Training>" } });
    fireEvent.submit(form);
    expect(await within(form).findByRole("alert")).toHaveTextContent(nameError);
    expect(nameInput).toHaveAccessibleDescription(nameError);
    expect(nameInput).toHaveValue("<Training>");
    expect(api.saveCommittee).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["en", "Give access", "Choose an active worker of this campaign."],
    ["es", "Dar acceso", "Elige a un trabajador activo de esta campaña."],
  ])("names the inactive member refusal beside Give access (%s)", async (lang, button, reason) => {
    const api = leadership();
    api.setRole.mockRejectedValueOnce(Object.assign(new Error("set_member_access_role: active chapter membership required"), {
      code: "22023", label: "set_member_access_role",
    }));
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />, lang));
    const grant = await screen.findByRole("button", { name: button });
    chooseGrant(grant.closest("form"));
    fireEvent.click(grant);
    confirmChange();
    expect(await within(grant.closest("form")).findByRole("alert")).toHaveTextContent(reason);
    expect(chapterAccessCatalogue[lang]["access.activeMemberRequired"]).toBe(reason);
    expect(api.setRole).toHaveBeenCalledTimes(1);
  });

  // UX-UNIONGROUND-LAST-ADMIN-REFUSALS-SAY-WHY-20261219: the chapter last-Admin
  // guard's refusal says why and what to do, not the generic rule text.
  it.each([
    ["en", "Remove access"],
    ["es", "Quitar acceso"],
  ])("explains a refused removal of the chapter's last Admin (%s)", async (lang, remove) => {
    const api = leadership({ ...baseWorkspace(), grants: [{ userId: "m", role: "admin" }] });
    api.setRole.mockRejectedValueOnce(Object.assign(new Error("set_member_access_role: cannot remove the last chapter admin"), {
      code: "23514", label: "set_member_access_role",
    }));
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />, lang));
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${remove}`) }));
    confirmChange();
    expect(await screen.findByRole("alert")).toHaveTextContent(chapterAccessCatalogue[lang]["access.lastChapterAdmin"]);
    expect(chapterAccessCatalogue[lang]["access.lastChapterAdmin"]).toMatch(lang === "en" ? /Make another worker of this campaign an Admin first\./u : /sea Administrador\/a\./u);
  });

  it.each([
    ["en", "Give access", "Access role", "Fictional Mira (Worker ID ending M) now has the Secretary role. It covers: Whole campaign.", "Choose a campaign unit for the committee member."],
    ["es", "Dar acceso", "Rol de acceso", "Fictional Mira (ID de trabajador terminado en M) ahora tiene el rol de Secretario/a. Abarca: Toda la campaña.", "Elige una unidad de la campaña para esta persona como miembro del comité."],
  ])("replaces an earlier grant success with the missing steward unit alert (%s)", async (lang, grant, role, success, refusal) => {
    const api = leadership();
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />, lang));
    const first = (await screen.findByRole("button", { name: grant })).closest("form");
    chooseGrant(first);
    fireEvent.submit(first);
    confirmChange();
    expect(await screen.findByText(success)).toHaveAttribute("role", "status");
    await waitFor(() => expect(screen.getByText(success)).toHaveFocus());

    const form = (await screen.findByRole("button", { name: grant })).closest("form");
    expect(within(form).getByLabelText(role)).toHaveValue("");
    chooseGrant(form, { role: "steward", scope: null });
    const press = within(form).getByRole("button", { name: grant });
    fireEvent.click(press); fireEvent.submit(form);

    expect(within(form).getByRole("alert")).toHaveTextContent(refusal);
    expect(press).toHaveAccessibleDescription(expect.stringContaining(refusal));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.setRole).toHaveBeenCalledTimes(1);
  });

  it("names an organization-backed steward outside the worker picker and only offers the unit choice", async () => {
    const workspace = baseWorkspace();
    workspace.grants = [{ userId: "organization-only", name: "Fictional Rowan", role: "steward", unitId: "u", legacyChapterCoverage: true, organizationGrantBacked: true }];
    const api = leadership(workspace);
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />));
    const form = await screen.findByRole("form", { name: "Assign a committee member unit to Fictional Rowan (Worker ID ending ONLY)" });
    expect(within(form.closest("li")).getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("option", { name: "Fictional Rowan" })).not.toBeInTheDocument();
    fireEvent.change(within(form).getByRole("combobox"), { target: { value: "u" } });
    fireEvent.submit(form);
    expect(screen.getByRole("dialog", { name: /Assign Fictional Rowan to the unit Garage\?/ })).toHaveTextContent("Once replaced or removed, it can't be given back.");
    confirmChange();
    await waitFor(() => expect(api.setRole).toHaveBeenCalledExactlyOnceWith("ch", "organization-only", "steward", { unitId: "u" }, true));
  });
  // REQ-UNIONGROUND-MULTI-UNIT-SETUP-GUIDE-20261109: placing a steward tells the
  // staff guide to read the units step's facts again, once the write lands.
  it("announces a campaign setup change after a steward is placed, and not after a refused write", async () => {
    const heard = vi.fn();
    window.addEventListener(CHAPTER_SETUP_CHANGED_EVENT, heard);
    try {
      const workspace = baseWorkspace();
      workspace.grants = [{ userId: "organization-only", name: "Fictional Rowan", role: "steward", unitId: "u", legacyChapterCoverage: true, organizationGrantBacked: true }];
      const api = leadership(workspace);
      api.setRole.mockRejectedValueOnce(Error("refused"));
      render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />));
      const form = await screen.findByRole("form", { name: "Assign a committee member unit to Fictional Rowan (Worker ID ending ONLY)" });
      fireEvent.change(within(form).getByRole("combobox"), { target: { value: "u" } });
      fireEvent.submit(form); confirmChange();
      await waitFor(() => expect(api.setRole).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByRole("button", { name: /Assign|Asignar/ })).not.toBeDisabled());
      expect(heard).not.toHaveBeenCalled();
      const again = await screen.findByRole("form", { name: "Assign a committee member unit to Fictional Rowan (Worker ID ending ONLY)" });
      fireEvent.change(within(again).getByRole("combobox"), { target: { value: "u" } });
      fireEvent.submit(again); confirmChange();
      await waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    } finally {
      window.removeEventListener(CHAPTER_SETUP_CHANGED_EVENT, heard);
    }
  });
  it.each(["en", "es"])("lets a campaign lead narrow an existing steward without offering a fresh steward grant (%s)", async (lang) => {
    const workspace = baseWorkspace();
    workspace.grantableRoles = ["secretary", "records"];
    workspace.grants = [{ userId: "m", role: "steward", unitId: "u", legacyChapterCoverage: true }];
    workspace.units.push({ id: "v", name: "Other unit", members: [] });
    const api = leadership(workspace);
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />, lang));
    const name = lang === "es" ? "Asignar una unidad de miembro del comité a Fictional Mira (ID de trabajador terminado en M)" : "Assign a committee member unit to Fictional Mira (Worker ID ending M)";
    const form = await screen.findByRole("form", { name });
    expect(within(form.closest("li")).getAllByRole("button")).toHaveLength(1);
    const select = within(form).getByRole("combobox");
    expect(select).toBeRequired(); expect(select).toHaveValue("");
    expect(within(form).getByRole("button")).toHaveAttribute("aria-disabled", "true");
    expect(within(form).getByRole("button")).toHaveAccessibleDescription(lang === "es" ? "Elige una unidad para asignarla." : "Choose a unit to assign.");
    const roles = screen.getByLabelText(lang === "es" ? "Rol de acceso" : "Access role");
    expect(within(roles).queryByRole("option", { name: lang === "es" ? "Delegado/a" : "Steward" })).not.toBeInTheDocument();
    fireEvent.submit(form); expect(api.setRole).not.toHaveBeenCalled();
    fireEvent.change(select, { target: { value: "v" } }); fireEvent.submit(form); confirmChange();
    await waitFor(() => expect(api.setRole).toHaveBeenCalledExactlyOnceWith("ch", "m", "steward", { unitId: "v" }, true));
  });
  it.each(["en", "es"])("says why a page button and the membership save are blocked, and draws no pager over a single page (%s)", async (lang) => {
    const c = chapterAccessCatalogue[lang];
    const api = leadership();
    const paged = render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />, lang));
    const pager = await screen.findByRole("navigation", { name: c["access.members"] });
    const back = within(pager).getByRole("button", { name: c["access.previous"] });
    expect(back).toHaveAttribute("aria-disabled", "true");
    expect(back).toHaveAccessibleDescription(c["access.firstPage"]);
    fireEvent.click(back);
    expect(api.load).toHaveBeenCalledTimes(1);
    expect(within(pager).getByRole("button", { name: c["access.next"] })).not.toHaveAttribute("aria-disabled");
    paged.unmount();

    const single = { ...baseWorkspace(), members: [], grants: [], hasMoreMembers: false, hasMoreUnits: false, hasMoreCommittees: false };
    const quiet = leadership(single);
    render(wrap(<ChapterAccessPanel client={{ access: quiet }} chapterId="ch" />, lang));
    const membership = (await screen.findByRole("combobox", { name: c["access.membership"] })).closest("form");
    const save = within(membership).getByRole("button", { name: c["access.save"] });
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).toHaveAccessibleDescription(c["access.noMembersToChange"]);
    fireEvent.click(save); fireEvent.submit(membership);
    expect(quiet.setMember).not.toHaveBeenCalled();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
  it("shows carried-over coverage and requires an explicit unit choice without a campaign or committee escape", async () => {
    const workspace = baseWorkspace();
    workspace.grants.push({ userId: "m", role: "steward", unitId: "u", legacyChapterCoverage: true });
    const api = leadership(workspace); render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />));
    expect(await screen.findByText(/All units, kept from before units were required/)).toBeInTheDocument();
    const form = screen.getByRole("button", { name: "Give access" }).closest("form");
    chooseGrant(form, { role: "steward", scope: null });
    const scope = within(form).getByLabelText("Access scope");
    expect(scope).toBeRequired(); expect(scope).toHaveValue("");
    expect(within(scope).queryByText("Whole campaign")).not.toBeInTheDocument();
    expect(within(scope).queryByText(/Safety/)).not.toBeInTheDocument();
    fireEvent.submit(form); expect(api.setRole).not.toHaveBeenCalled();
    fireEvent.click(within(form).getByRole("button", { name: "Give access" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a campaign unit");
    fireEvent.change(scope, { target: { value: "unit:u" } }); fireEvent.submit(form); confirmChange();
    await waitFor(() => expect(api.setRole).toHaveBeenCalledWith("ch", "m", "steward", { unitId: "u" }, true));
  });
  it("grants Treasurer only at chapter scope and changes its financial capabilities", async () => {
    const workspace=baseWorkspace();workspace.grantableRoles.push("treasurer");workspace.roles.push({role:"treasurer",capability:"finance_records"});
    const api=leadership(workspace);render(wrap(<ChapterAccessPanel client={{access:api}} chapterId="ch"/>));
    await screen.findByLabelText("Access role");
    const form=screen.getByRole("button",{name:"Give access"}).closest("form");
    chooseGrant(form,{role:"treasurer",scope:null});
    expect(within(form).getByLabelText("Access scope")).toBeDisabled();
    await expectHeldWriteFocus(api.setRole, form.querySelector('button[type="submit"], button:not([type]), input[type="submit"]'), () => { fireEvent.submit(form); if (screen.queryByTestId("confirm-action")) confirmChange(); });await waitFor(()=>expect(api.setRole).toHaveBeenCalledWith("ch","m","treasurer",{},true));
    await act(async()=>{});
    fireEvent.click(await screen.findByLabelText("Treasurer · Financial records and requests"));
    await waitFor(()=>expect(api.setCapability).toHaveBeenCalledWith("ch","treasurer","finance_records",false));
  });
  it("keeps a capability switch focused while its change is saved (#8435)", async () => {
    const api = leadership(); render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />));
    const toggle = await screen.findByLabelText("Secretary · Minutes and records");
    await expectHeldWriteFocus(api.setCapability, toggle);
    await waitFor(() => expect(api.setCapability).toHaveBeenCalledWith("ch", "secretary", "records", true));
    expect(api.setCapability).toHaveBeenCalledTimes(1);
  });

  it("saves one capability change when two land before the first one commits (#8435)", async () => {
    const api = leadership(); render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />));
    const toggle = await screen.findByLabelText("Secretary · Minutes and records");
    let finish;
    api.setCapability.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    // Both changes arrive in one React batch, before `busy` commits, so only
    // run()'s own lock can refuse the second.
    act(() => { fireEvent.click(toggle); fireEvent.click(toggle); });
    await waitFor(() => expect(api.setCapability).toHaveBeenCalledTimes(1));
    await act(async () => { finish(); });
    expect(api.setCapability).toHaveBeenCalledTimes(1);
  });

  it("grants, narrows and removes roles, changes policy and membership, and edits committees", async () => {
    const api = leadership(); render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />));
    await screen.findAllByText("Fictional Mira (Worker ID ending M)", { selector: "option" });
    expect(screen.getByText(/Committee member · Unit: Garage/)).toBeInTheDocument();
    expect(screen.getByText(/Records only · Committee: Safety/)).toBeInTheDocument();
    const policy = screen.getByRole("heading", { name: "Issue visibility" }).closest("form");
    fireEvent.click(within(policy).getByRole("checkbox")); fireEvent.change(within(policy).getByRole("combobox"), { target: { value: "local" } }); fireEvent.submit(policy);
    await waitFor(() => expect(api.setPolicy).toHaveBeenCalledWith("ch", false, "local", expect.objectContaining({ steward_grievances: true, steward_breadth: "chapter" })));
    await act(async () => {});
    await screen.findByRole("button", { name: "Give access" });
    const grant = screen.getByRole("button", { name: "Give access" }).closest("form");
    chooseGrant(grant, { scope: "unit:u" }); fireEvent.submit(grant);
    // Mira already holds this role for the whole chapter: the question says what it replaces.
    expect(screen.getByRole("dialog", { name: /Give Fictional Mira the Secretary role\?/ })).toHaveTextContent("This replaces what the role covers now: Whole campaign.");
    confirmChange();
    await waitFor(() => expect(api.setRole).toHaveBeenCalledWith("ch", "m", "secretary", { unitId: "u" }, true));
    await act(async () => {});
    await screen.findByRole("button", { name: "Give access" });
    fireEvent.change(screen.getByLabelText("Access role"), { target: { value: "admin" } }); expect(screen.getAllByLabelText("Access scope")[0]).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Access role"), { target: { value: "vp" } }); expect(screen.getAllByLabelText("Access scope")[0]).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: /^Remove access/ })[0]); confirmChange();
    await waitFor(() => expect(api.setRole).toHaveBeenCalledWith("ch", "m", "secretary", {}, false));
    await act(async () => {});
    await screen.findByRole("button", { name: "Give access" });
    fireEvent.click(screen.getByLabelText("Secretary · Minutes and records"));
    await waitFor(() => expect(api.setCapability).toHaveBeenCalledWith("ch", "secretary", "records", true));
    await act(async () => {});
    await screen.findByRole("button", { name: "Give access" });
    const membership = screen.getByRole("option", { name: "Add worker" }).closest("form");
    expect(within(membership).getByRole("button", { name: "Save" })).toHaveAccessibleDescription("Choose first: Worker, Access scope, Unit or committee participation.");
    chooseMembership(membership, "committee:c", "add"); fireEvent.submit(membership);
    expect(screen.getByRole("dialog", { name: /Add Fictional Mira to Committee: Safety\?/ })).toBeVisible(); confirmChange();
    await waitFor(() => expect(api.setMember).toHaveBeenCalledWith("ch", "m", { committeeId: "c" }, true));
    await act(async () => {});
    await screen.findByRole("button", { name: "Give access" });
    const remove = screen.getByRole("option", { name: "Add worker" }).closest("form");
    chooseMembership(remove, "unit:u", "remove"); fireEvent.submit(remove); confirmChange();
    await waitFor(() => expect(api.setMember).toHaveBeenLastCalledWith("ch", "m", { unitId: "u" }, false));
    await act(async () => {});
    await screen.findByRole("button", { name: "New committee" }); fireEvent.click(screen.getByRole("button", { name: "New committee" }));
    expect(screen.getByLabelText("Allow this committee to read issues")).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Training" } }); fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "Training plan" } });
    fireEvent.submit(screen.getByLabelText("Name").closest("form"));
    await waitFor(() => expect(api.saveCommittee).toHaveBeenCalledWith("ch", expect.objectContaining({ name: "Training", grievanceAccess: false }), null));
    await act(async () => {});
    await screen.findByRole("button", { name: "Edit committee" }); fireEvent.click(screen.getByRole("button", { name: "Edit committee" }));
    fireEvent.change(screen.getByLabelText("Ends (optional)"), { target: { value: "2026-11-01" } }); fireEvent.click(screen.getByLabelText("Allow this committee to read issues"));
    fireEvent.submit(screen.getByLabelText("Name").closest("form"));
    await waitFor(() => expect(api.saveCommittee).toHaveBeenLastCalledWith("ch", expect.objectContaining({ id: "c", endsOn: "2026-11-01", grievanceAccess: true }), expect.objectContaining({ id: "c" })));
    await act(async () => {});
    await screen.findByRole("button", { name: "New committee" }); fireEvent.click(screen.getByRole("button", { name: "New committee" })); fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });
  it("paginates independently, searches, retries failures and renders Spanish empty states", async () => {
    const api = leadership(); api.load.mockRejectedValueOnce(Error("offline"));
    const view = render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" })); await screen.findByRole("button", { name: "Give access" });
    for (const label of ["Workers", "Units and worksites", "Committees"]) {
      fireEvent.click(within(screen.getByRole("navigation", { name: label })).getByRole("button", { name: "Next" }));
      await waitFor(() => { expect(within(screen.getByRole("navigation", { name: label })).getByRole("button", { name: "Previous" })).not.toBeDisabled(); expect((within(screen.getByRole("navigation", { name: label })).getByRole("button", { name: "Previous" })).closest('[aria-disabled="true"]')).toBeNull(); });
      fireEvent.click(within(screen.getByRole("navigation", { name: label })).getByRole("button", { name: "Previous" }));
      await screen.findByRole("button", { name: "Give access" });
    }
    fireEvent.change(screen.getByLabelText("Find a worker"), { target: { value: "Mira" } }); fireEvent.submit(screen.getByLabelText("Find a worker").closest("form"));
    await waitFor(() => expect(api.load).toHaveBeenLastCalledWith("ch", { members: 0, units: 0, committees: 0 }, "Mira"));
    await act(async () => {});
    await screen.findByRole("button", { name: "Give access" }); api.setRole.mockRejectedValueOnce(Error("refused")); fireEvent.click(screen.getAllByRole("button", { name: /^Remove access/ })[0]); confirmChange();
    await screen.findByRole("alert"); view.unmount();
    const empty = baseWorkspace(); empty.members = []; empty.grants = []; empty.units = []; empty.committees = [];
    const spanish = render(wrap(<ChapterAccessPanel client={{ access: leadership(empty) }} chapterId="ch" />, "es"));
    // #14661: the blocked button stays focusable and names why (visible-control honesty, rule a).
    await screen.findByText("No hay resultados en esta página."); expect(screen.getByRole("button", { name: "Dar acceso" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("No hay ningún trabajador en esta página a quien dar un rol.")).toBeInTheDocument(); spanish.unmount();
    render(wrap(<ChapterAccessPanel client={null} chapterId="" />)); expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });
  it("discards late reads and writes after changing campaigns", async () => {
    const read = deferred(), write = deferred(); const api = leadership(); api.load.mockImplementationOnce(() => read.promise);
    const client = { access: api }; const view = render(wrap(<ChapterAccessPanel client={client} chapterId="old" />));
    view.rerender(wrap(<ChapterAccessPanel client={client} chapterId="new" />)); await screen.findByRole("button", { name: "Give access" });
    await act(async () => read.resolve({ ...baseWorkspace(), members: [{ id: "old", name: "Stale member" }] })); expect(screen.queryByText("Stale member")).not.toBeInTheDocument();
    api.setRole.mockImplementationOnce(() => write.promise); fireEvent.click(screen.getAllByRole("button", { name: /^Remove access/ })[0]); confirmChange();
    view.rerender(wrap(<ChapterAccessPanel client={client} chapterId="third" />)); await screen.findByRole("button", { name: "Give access" });
    await act(async () => write.resolve()); expect(screen.queryByText("Access updated.")).not.toBeInTheDocument();
  });
  it("does not report old chapter failures after moving to another campaign", async () => {
    const read = deferred(), write = deferred(); const api = leadership(); api.load.mockImplementationOnce(() => read.promise);
    const client = { access: api }; const view = render(wrap(<ChapterAccessPanel client={client} chapterId="old" />));
    view.rerender(wrap(<ChapterAccessPanel client={client} chapterId="new" />)); await screen.findByRole("button", { name: "Give access" });
    await act(async () => read.reject(Error())); api.setRole.mockImplementationOnce(() => write.promise); fireEvent.click(screen.getAllByRole("button", { name: /^Remove access/ })[0]); confirmChange();
    view.rerender(wrap(<ChapterAccessPanel client={client} chapterId="third" />)); await screen.findByRole("button", { name: "Give access" }); await act(async () => write.reject(Error())); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("explicit draft sharing", () => {
  it.each([
    ["en", "Could not load the committee members you can share this draft with.", "Try again"],
    ["es", "No se pudo cargar la lista de miembros del comité con quienes puedes compartir este borrador.", "Intentar de nuevo"],
  ])("describes a failed draft-sharing read and lets the worker retry (%s)", async (lang, message, retry) => {
    const sharing = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue([]);
    render(wrap(<DraftSharingPanel api={{ sharing }} formId="f" />, lang));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    fireEvent.click(screen.getByRole("button", { name: retry }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(sharing.mock.calls).toEqual([["f"], ["f"]]);
  });
  // #9470 (W9-5): a member with no covering steward is told why the list is empty.
  it.each([["en", "No committee member is assigned to you yet, so there is no one to share this draft with. Your campaign can assign one."], ["es", "Aún no tienes un miembro del comité asignado, así que no hay con quién compartir este borrador. Tu campaña puede asignarte a alguien."]])("says no steward is assigned yet instead of an empty page (%s)", async (lang, noSteward) => {
    render(wrap(<DraftSharingPanel api={{ sharing: vi.fn().mockResolvedValue([]), share: vi.fn() }} formId="f" />, lang));
    await waitFor(() => expect(screen.getByText(SPOKEN)).toHaveTextContent(noSteward));
    expect(screen.queryByText("None on this page.")).not.toBeInTheDocument();
  });
  it("shares and revokes only the selected steward, and recovers from errors", async () => {
    const api = { sharing: vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue([{ id: "s", name: "Fictional Lee", shared: false }]), share: vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue(undefined) };
    render(wrap(<DraftSharingPanel api={api} formId="f" />)); fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Share with Fictional Lee" })); await screen.findByText("That change could not be confirmed. The list was read again just now; check who this draft is shared with, and try again if it is not what you wanted.");
    api.sharing.mockResolvedValue([{ id: "s", name: "Fictional Lee", shared: true }]); fireEvent.click(screen.getByRole("button", { name: "Share with Fictional Lee" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop sharing with Fictional Lee" })); await waitFor(() => expect(api.share).toHaveBeenLastCalledWith("f", "s", false));
    await act(async () => {});
    expect(api.share).toHaveBeenCalledWith("f", "s", true);
  });
  it("clears old recipients and ignores late reads, failures and save results", async () => {
    const read = deferred(), write = deferred(); const api = { sharing: vi.fn().mockImplementationOnce(() => read.promise).mockResolvedValue([]), share: vi.fn(() => write.promise) };
    const view = render(wrap(<DraftSharingPanel api={api} formId="old" />)); view.rerender(wrap(<DraftSharingPanel api={api} formId="new" />));
    await screen.findByText("No committee member is assigned to you yet, so there is no one to share this draft with. Your campaign can assign one."); await act(async () => read.reject(Error())); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    api.sharing.mockResolvedValue([{ id: "s", name: "Fictional Lee", shared: false }]); view.rerender(wrap(<DraftSharingPanel api={api} formId="third" />)); fireEvent.click(await screen.findByRole("button", { name: "Share with Fictional Lee" }));
    view.rerender(wrap(<DraftSharingPanel api={api} formId="fourth" />)); await screen.findByRole("button", { name: "Share with Fictional Lee" }); await act(async () => write.reject(Error())); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("discards a prior draft's successful read and share after switching drafts", async () => {
    const read = deferred(), write = deferred(); const api = { sharing: vi.fn().mockImplementationOnce(() => read.promise).mockResolvedValue([{ id: "s", name: "New steward", shared: false }]), share: vi.fn(() => write.promise) };
    const view = render(wrap(<DraftSharingPanel api={api} formId="old" />)); view.rerender(wrap(<DraftSharingPanel api={api} formId="new" />));
    fireEvent.click(await screen.findByRole("button", { name: "Share with New steward" })); view.rerender(wrap(<DraftSharingPanel api={api} formId="third" />)); await screen.findByRole("button", { name: "Share with New steward" });
    await act(async () => { read.resolve([{ id: "old", name: "Stale steward" }]); write.resolve(); }); expect(screen.queryByText("Stale steward")).not.toBeInTheDocument(); expect(api.sharing).toHaveBeenCalledTimes(3);
  });
});

describe("Secretary document and notice workspace", () => {
  const office = { chapterId: "ch", documents: true, notices: true, unscopedDocuments: true, scopes: [{ role: "secretary", name: "Garage", unitId: "u", documents: true }, { role: "records", name: "Safety", committeeId: "c", documents: true }] };
  const makeApi = () => ({ office: vi.fn(async () => office), documents: vi.fn(async () => [{ id: "d", title: "Minutes", summary: "Decisions", body: "Meeting record", status: "draft" }]), saveDocument: vi.fn(async () => {}), publishNotice: vi.fn(async () => {}) });
  it("keeps notices out of the Records-only selected role even when the account also holds Secretary", async () => {
    render(wrap(<ChapterOfficePanel client={{access:makeApi()}} chapterId="ch" role="records"/>));
    await screen.findByRole("button",{name:"New document"});
    expect(screen.queryByRole("button",{name:"Test notice"})).toBeNull();
  });
  it("preserves the staff audience and original category when republishing an existing document", async () => {
    const api = makeApi();
    api.documents.mockResolvedValue([{ id: "d", title: "Staff minutes", summary: "Decisions", body: "Private meeting record", status: "published", visibility: "staff", document_type: "minutes" }]);
    render(wrap(<ChapterOfficePanel client={{ access: api }} chapterId="ch" />));
    fireEvent.click(await screen.findByRole("button", { name: "Edit document" }));
    await expectHeldWriteFocus(api.saveDocument, screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(api.saveDocument).toHaveBeenCalledWith("d", expect.objectContaining({ visibility: "staff", documentType: "minutes" }), "republish"));
  });
  it.each(["en", "es"])("says the documents are on their first page, and draws no pager when one page holds them (%s)", async (lang) => {
    const c = chapterAccessCatalogue[lang];
    const api = makeApi();
    const single = render(wrap(<ChapterOfficePanel client={{ access: api }} chapterId="ch" />, lang));
    await screen.findByRole("button", { name: c["access.editDocument"] });
    expect(screen.queryByRole("navigation", { name: c["access.documents"] })).not.toBeInTheDocument();
    single.unmount();
    api.documents.mockResolvedValue(Array.from({ length: 21 }, (_, i) => ({ id: String(i), title: `Document ${i}`, body: "Body", summary: "Summary", status: "draft" })));
    render(wrap(<ChapterOfficePanel client={{ access: api }} chapterId="ch" />, lang));
    const pager = await screen.findByRole("navigation", { name: c["access.documents"] });
    const back = within(pager).getByRole("button", { name: c["access.previous"] });
    expect(back).toHaveAccessibleDescription(c["access.firstPage"]);
    const calls = api.documents.mock.calls.length;
    fireEvent.click(back);
    expect(api.documents).toHaveBeenCalledTimes(calls);
    fireEvent.click(within(pager).getByRole("button", { name: c["access.next"] }));
    await waitFor(() => expect(api.documents).toHaveBeenLastCalledWith("ch", 1));
  });
  it("creates scoped drafts, publishes and archives documents, and uses only chapter notice publication", async () => {
    const api = makeApi(), onNotice = vi.fn(); render(wrap(<ChapterOfficePanel client={{ access: api }} chapterId="ch" onNotice={onNotice} />));
    fireEvent.click(await screen.findByRole("button", { name: "New document" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "New minutes" } }); fireEvent.change(screen.getByLabelText("Document text"), { target: { value: "Recorded" } });
    fireEvent.change(screen.getByLabelText("Access scope"), { target: { value: "committee:c" } }); fireEvent.submit(screen.getByLabelText("Title").closest("form"));
    await waitFor(() => expect(api.saveDocument).toHaveBeenCalledWith(undefined, expect.objectContaining({ chapterId: "ch", title: "New minutes", accessScope: "committee:c", status: "draft" }), "save", expect.any(String)));
    await act(async () => {});
    await screen.findByRole("button", { name: "Edit document" }); fireEvent.click(screen.getByRole("button", { name: "Edit document" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(api.saveDocument).toHaveBeenLastCalledWith("d", expect.objectContaining({ title: "Minutes", status: "published" }), "republish"));
    await act(async () => {});
    await screen.findByRole("button", { name: "Edit document" }); fireEvent.click(screen.getByRole("button", { name: "Edit document" })); fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(api.saveDocument).toHaveBeenLastCalledWith("d", expect.any(Object), "archive"));
    await act(async () => {});
    await screen.findByRole("button", { name: "Test notice" }); fireEvent.click(screen.getByRole("button", { name: "Test notice" })); expect(api.publishNotice).toHaveBeenCalledWith("ch", "Notice", "Text", "es", "", undefined);
    expect(screen.getByText("false")).toBeInTheDocument(); expect(onNotice).toHaveBeenCalledWith("Access updated.");
  });
  it("shows scoped options, refuses invalid input and recovers from a document save failure", async () => {
    const api = makeApi(); api.office.mockResolvedValue({ ...office, unscopedDocuments: false }); api.documents.mockResolvedValue([]); api.saveDocument.mockRejectedValueOnce(Error());
    render(wrap(<ChapterOfficePanel client={{ access: api }} chapterId="ch" />)); await screen.findByText("None on this page."); fireEvent.click(screen.getByRole("button", { name: "New document" }));
    expect(screen.queryByRole("option", { name: "Whole campaign" })).not.toBeInTheDocument(); fireEvent.click(screen.getByRole("button", { name: "Publish" })); expect(api.saveDocument).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Title" } }); fireEvent.change(screen.getByLabelText("Document text"), { target: { value: "Body" } }); fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await screen.findByText("Changes could not be saved. Try again."); api.saveDocument.mockResolvedValue(undefined); fireEvent.click(screen.getByRole("button", { name: "Publish" })); await waitFor(() => expect(screen.queryByLabelText("Title")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "New document" })); fireEvent.click(screen.getByRole("button", { name: "Cancel" })); expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
  });
  it("paginates, hides draft-save for published rows and retries rollout/context failures", async () => {
    const api = makeApi(); api.office.mockResolvedValueOnce({ ...office, chapterId: "old" });
    api.documents.mockResolvedValue(Array.from({ length: 21 }, (_, i) => ({ id: String(i), title: `Document ${i}`, body: "Body", summary: "Summary", status: "published" })));
    const client = { access: api }; const view = render(wrap(<ChapterOfficePanel client={client} chapterId="ch" />)); fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Next" })); await waitFor(() => expect(api.documents).toHaveBeenLastCalledWith("ch", 1));
    await act(async () => {});
    await screen.findByRole("button", { name: "Previous" }); fireEvent.click(screen.getByRole("button", { name: "Previous" })); await waitFor(() => expect(api.documents).toHaveBeenLastCalledWith("ch", 0));
    await act(async () => {});
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit document" }))[0]); expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    view.unmount(); render(wrap(<ChapterOfficePanel client={null} chapterId="" />)); expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });
  it("does not load unauthorized documents or settle an old chapter's work", async () => {
    const read = deferred(), write = deferred(); const api = makeApi(); api.office.mockImplementationOnce(() => read.promise).mockResolvedValue({ ...office, documents: false, notices: false, unscopedNotices: false });
    const client = { access: api }; const view = render(wrap(<ChapterOfficePanel client={client} chapterId="old" />)); view.rerender(wrap(<ChapterOfficePanel client={client} chapterId="ch" />));
    await act(async () => read.reject(Error())); expect(api.documents).not.toHaveBeenCalled(); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    api.office.mockResolvedValue(office); view.rerender(wrap(<ChapterOfficePanel client={client} chapterId="ch" key="reset" />));
    fireEvent.click(await screen.findByRole("button", { name: "Edit document" })); api.saveDocument.mockImplementationOnce(() => write.promise); fireEvent.submit(screen.getByLabelText("Title").closest("form"));
    view.rerender(wrap(<ChapterOfficePanel client={client} chapterId="other" key="other" />)); await act(async () => write.resolve()); expect(screen.queryByText("Access updated.")).not.toBeInTheDocument();
  });
  it("publishes only to the selected office scope and clears the composer when it changes", async () => {
    const api = makeApi(); const scopes = [{ role: "secretary", unitId: "u", name: "Garage", notices: true }, { role: "secretary", committeeId: "c", name: "Safety", notices: true }];
    api.office.mockResolvedValue({ ...office, documents: false, unscopedNotices: false, scopes });
    const client = { access: api }; const view = render(wrap(<ChapterOfficePanel client={client} chapterId="ch" />));
    fireEvent.click(await screen.findByRole("button", { name: "Test notice" })); expect(api.publishNotice).toHaveBeenLastCalledWith("ch", "Notice", "Text", "es", "unit:u", undefined);
    expect(screen.queryByRole("option", { name: "Whole campaign" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Notice audience"), { target: { value: "committee:c" } }); fireEvent.click(screen.getByRole("button", { name: "Test notice" })); expect(api.publishNotice).toHaveBeenLastCalledWith("ch", "Notice", "Text", "es", "committee:c", undefined);
    view.unmount(); api.office.mockResolvedValue({ ...office, documents: false, unscopedNotices: true, scopes });
    render(wrap(<ChapterOfficePanel client={client} chapterId="ch" />)); await screen.findByRole("option", { name: "Whole campaign" });
    fireEvent.change(screen.getByLabelText("Notice audience"), { target: { value: "unit:u" } }); fireEvent.click(screen.getByRole("button", { name: "Test notice" })); expect(api.publishNotice).toHaveBeenLastCalledWith("ch", "Notice", "Text", "es", "unit:u", undefined);
    fireEvent.change(screen.getByLabelText("Notice audience"), { target: { value: "" } }); fireEvent.click(screen.getByRole("button", { name: "Test notice" })); expect(api.publishNotice).toHaveBeenLastCalledWith("ch", "Notice", "Text", "es", "", undefined);
  });
});

describe("private grievance controls and shared readers", () => {
  it("revalidates the assigned steward's identity toggle, handles errors, and offers no control without permission", async () => {
    const api = { loadIdentityVisibility: vi.fn(async () => ({ canChange: true, private: false })), setIdentityPrivate: vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue(undefined) };
    const view = render(wrap(<GrievanceIdentityControl api={api} caseId="c" />)); fireEvent.click(await screen.findByRole("checkbox")); await screen.findByRole("alert");
    api.loadIdentityVisibility.mockResolvedValue({ canChange: true, private: true }); fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked()); expect(api.setIdentityPrivate).toHaveBeenLastCalledWith("c", true);
    view.rerender(wrap(<GrievanceIdentityControl api={{}} caseId="other" />)); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
  it("ignores a case's late toggle/read after leaving it", async () => {
    const read = deferred(), write = deferred(); const api = { loadIdentityVisibility: vi.fn().mockImplementationOnce(() => read.promise).mockResolvedValue({ canChange: true, private: false }), setIdentityPrivate: vi.fn(() => write.promise) };
    const view = render(wrap(<GrievanceIdentityControl api={api} caseId="old" />)); view.rerender(wrap(<GrievanceIdentityControl api={api} caseId="new" />));
    await screen.findByRole("checkbox"); await act(async () => read.reject(Error())); fireEvent.click(screen.getByRole("checkbox")); view.rerender(wrap(<GrievanceIdentityControl api={api} caseId="third" />));
    await screen.findByRole("checkbox"); await act(async () => write.resolve()); expect(screen.getByRole("checkbox")).not.toBeChecked();
  });
  it("discards a prior case's successful visibility read and failed toggle", async () => {
    const read = deferred(), write = deferred(); const api = { loadIdentityVisibility: vi.fn().mockImplementationOnce(() => read.promise).mockResolvedValue({ canChange: true, private: false }), setIdentityPrivate: vi.fn(() => write.promise) };
    const view = render(wrap(<GrievanceIdentityControl api={api} caseId="old" />)); view.rerender(wrap(<GrievanceIdentityControl api={api} caseId="new" />));
    fireEvent.click(await screen.findByRole("checkbox")); view.rerender(wrap(<GrievanceIdentityControl api={api} caseId="third" />)); await screen.findByRole("checkbox");
    await act(async () => { read.resolve({ canChange: true, private: true }); write.reject(Error()); }); expect(screen.getByRole("checkbox")).not.toBeChecked(); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("reads labeled pinned answers and only safe grievance summaries, with retry and stale-response protection", async () => {
    const read = deferred(); const draft = { id: "f", answers: { answer: "Shared answer" }, template: { key: "custom", version: 1, label_en: "Shared form", label_es: "Formulario compartido", field_schema: { steps: [{ fields: [{ key: "answer", type: "text", label: { en: "Question", es: "Pregunta" } }] }] } } };
    const api = { sharedDrafts: vi.fn().mockImplementationOnce(() => read.promise).mockResolvedValue([draft]), privateGrievances: vi.fn(async () => [{ id: "c", status: "active" }, { id: "done", status: "resolved" }]) };
    const view = render(wrap(<StewardSharedAccessPanel api={api} />)); view.unmount(); await act(async () => read.resolve([]));
    api.sharedDrafts.mockRejectedValueOnce(Error()); const ready = render(wrap(<StewardSharedAccessPanel api={api} />, "es"));
    fireEvent.click(await screen.findByRole("button", { name: "Intentar de nuevo" })); await screen.findByText("Formulario compartido"); expect(screen.getByText("Shared answer")).toBeInTheDocument(); expect(screen.getByText("Pregunta")).toBeInTheDocument(); expect(screen.getAllByText(/Queja privada/)).toHaveLength(2);
    ready.unmount(); api.sharedDrafts.mockResolvedValue([]); api.privateGrievances.mockResolvedValue([]); const empty = render(wrap(<StewardSharedAccessPanel api={api} />)); await waitFor(() => expect(api.privateGrievances).toHaveBeenCalledTimes(4)); await act(async () => {}); expect(empty.container).toBeEmptyDOMElement();
  });
  it("does not report a late shared-workspace failure after unmounting", async () => {
    const read = deferred(); const api = { sharedDrafts: () => read.promise, privateGrievances: async () => [] };
    const view = render(wrap(<StewardSharedAccessPanel api={api} />)); view.unmount(); await act(async () => read.reject(Error())); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("formats empty, scalar, check and translated option answers without showing internal keys", () => {
    const fields = [{ key: "a", type: "multiselect", options: [{ value: "x", labelKey: "Chosen" }] }, { key: "b", type: "multiselect" }, { key: "c", type: "select", options: [{ value: "x", labelKey: "Chosen" }] }, { key: "d", type: "radio" }, { key: "e", type: "checkbox" }, { key: "f", type: "text" }, { key: "g", type: "text" }, { key: "h", type: "select" }].map((field) => ({ ...field, labelKey: `Question ${field.key}` }));
    const template = { steps: [{ fields }] }; const t = (key) => key;
    const view = render(<FormAnswerReview template={template} answers={{ a: ["x", "legacy"], b: "invalid", c: "x", d: "free", e: true, f: "  ", h: "" }} t={t} />);
    expect(screen.getByText("Chosen, legacy")).toBeInTheDocument(); expect(screen.getByText("Chosen")).toBeInTheDocument(); expect(screen.getByText("free")).toBeInTheDocument(); expect(screen.getByText("✓")).toBeInTheDocument(); expect(screen.getAllByText("forms.notAnswered")).toHaveLength(4);
    view.rerender(<FormAnswerReview template={template} answers={{ a: [], b: ["raw"], c: null, d: null, e: false, f: " trimmed " }} t={t} lead={false} />);
    expect(screen.getByText("trimmed")).toBeInTheDocument(); expect(screen.queryByText("forms.reviewLead")).not.toBeInTheDocument();
  });
});
