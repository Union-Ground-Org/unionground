import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DirectoryCard } from "../src/components/AdminCommandCenter.jsx";
import { ApprovalProvider } from "../src/features/adminApprovals/ApprovalProvider.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { directoryRoleApi } from "../src/lib/directoryRoleApi.js";
import { t as translate } from "../src/lib/i18n.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const ana = { userId: "ana", fullName: "Ana Ruiz", roles: ["steward"] };
const bo = { userId: "bo", fullName: "Bo Park", roles: ["steward", "coordinator"] };
const eve = { userId: "eve", fullName: "Eve Soto", roles: [] };
const context = { organizationId: "org", chapterId: "east" };
const chapters = [{ id: "east", name: "East" }];
const plan = {
  organizationId: "org", userId: "ana", fingerprint: "first", sessions: 3,
  organizationRoles: ["steward"], chapterRoles: [], blocked: [], stewardUnits: [], regions: [],
  caseAccess: [], leadershipClaims: [], staleCases: [], staleCoverage: [], handoffs: [], budgetOffices: [],
  invitations: [{ invitationId: "i", fullName: "Luz", action: "keep" }, { invitationId: "j", fullName: "Kay", initialRole: "admin", action: "revoke" }],
  cases: [{ caseId: "c", reference: "G-3", chapterId: "east", steward: true, coordinator: true }],
  tasks: [{ taskId: "t", title: "Call", chapterId: "east" }],
  coverage: [{ memberUserId: "eve", memberName: "Eve", chapterId: "east" }],
};
const ok = data => ({ data });
const stale = details => ({ error: { details, code: "P0001", message: "preview again" } });
const button = name => screen.getByRole("button", { name });
const ORG = "organization:all";
const click = name => fireEvent.click(button(name));
const pick = (label, value) => fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value } });
function mount(rpc, props = {}, lang = "en", approvals = false) {
  const reload = vi.fn();
  const api = { directoryRoles: directoryRoleApi({ rpc }), loadMemberDirectory: vi.fn() };
  const data = { member: { id: "eve", ...context }, organizationConfiguration: { switches: { "features.admin_desk.two_person_rule": approvals } } };
  render(<LanguageProvider lang={lang}><ApprovalProvider client={{ rpc }} data={data}>
    <DirectoryCard roleAdmin selfUserId="eve" chapters={chapters}
      initial={{ items: [ana, bo, eve], context }} api={api} reload={reload} {...props} />
  </ApprovalProvider></LanguageProvider>);
  return { reload, api };
}

describe("member directory role tools", () => {
  it.each([{ officer: true }, { roleAdmin: false }])("keeps read-only directories free of organization actions %o", props => {
    mount(vi.fn(), props);
    expect(screen.queryByRole("button", { name: /Offboard|Change roles/ })).toBeNull();
  });

  // #15991: a cancelled removal came back as "Remove role" for everyone.
  it("opens with Add role again after a cancelled removal", () => {
    mount(vi.fn());
    click("Change roles");
    pick("Change for everyone", "remove");
    click("Cancel");
    click("Change roles");
    expect(screen.getByRole("combobox", { name: "Change for everyone" })).toHaveValue("add");
  });

  // #15873: the whole organization stood chosen before anyone chose it.
  it.each([
    ["en", "Change roles", "Where", "Role to change", "Preview changes", "Choose where first: the whole organization or one campaign."],
    ["es", "Cambiar roles", "Ámbito", "Rol que se cambiará", "Revisar cambios", "Elige primero el ámbito: toda la organización o una campaña."],
  ])("starts with no place chosen, asks for one and forgets it on cancel (%s)", async (lang, start, where, role, preview, reason) => {
    const rpc = vi.fn();
    mount(rpc, {}, lang);
    click(start);
    fireEvent.click(screen.getByRole("checkbox", { name: /Ana/ }));
    expect(screen.getByRole("combobox", { name: where })).toHaveValue("");
    expect(screen.queryByRole("combobox", { name: role })).toBeNull();
    expect(button(preview)).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(reason)).toBeVisible();
    click(preview);
    expect(rpc).not.toHaveBeenCalled();
    pick(where, ORG);
    pick(role, "advisor");
    expect(screen.queryByText(reason)).toBeNull();
    click(lang === "es" ? "Cancelar" : "Cancel");
    click(start);
    expect(screen.getByRole("combobox", { name: where })).toHaveValue("");
  });

  it("never offers Steward in bulk at either scope, and explains why only when removing (#15268)", async () => {
    const change = { userId: "ana", role: "coordinator", scope: "chapter", chapterId: "east", action: "remove" };
    const rpc = vi.fn().mockResolvedValue(ok({ ...context, fingerprint: "c", rows: [{ ...change, status: "change" }] }));
    mount(rpc);
    click("Change roles");
    fireEvent.click(screen.getByRole("checkbox", { name: /Select Ana/ }));
    pick("Where", ORG);
    const roleBox = () => screen.getByRole("combobox", { name: "Role to change" });
    const steward = () => within(roleBox()).queryByRole("option", { name: /^(?:Committee|Committee member|Steward)$/ });
    const note = /can't remove committee member roles in bulk.*Roles, units and committees.*one campaign at a time.*doesn't revoke an organization-wide committee member role.*coverage carried over for all units, you can't restore it/;
    expect(screen.queryByText(note)).toBeNull();
    expect(roleBox()).not.toHaveAttribute("aria-describedby");
    for (const [where, what] of [[ORG, "add"], [ORG, "remove"], ["east", "add"], ["east", "remove"]]) {
      pick("Where", where);
      pick("Change for everyone", what);
      expect(steward()).toBeNull();
      expect(Boolean(screen.queryByText(note))).toBe(what === "remove");
    }
    const described = roleBox().getAttribute("aria-describedby");
    expect(document.getElementById(described)).toHaveTextContent(note);
    expect(document.getElementById(described)).toHaveAttribute("aria-live", "polite");
    pick("Role to change", "coordinator");
    click("Preview changes");
    await screen.findByText(/Will be removed/);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("preview_bulk_role_changes", { p_changes: [change] });
  });

  it("explains coverage loss and the limits of region delegation in Spanish", () => {
    mount(vi.fn(), {}, "es");
    click("Cambiar roles");
    pick("Ámbito", ORG);
    expect(screen.getByText(/rol de Asesor\/a.*Delegación regional y gestión local.*mismo nombre.*no puedes quitarles el rol ni cambiar los grupos que cubren/)).toBeVisible();
    pick("Cambio para todos", "remove");
    expect(screen.getByRole("combobox", { name: "Rol que se cambiará" })).toHaveAccessibleDescription(
      /asignaciones de unidad.*Roles, unidades y comités.*campaña por campaña.*Cambiar de unidad no quita el rol.*cobertura anterior de todas las unidades, no podrás recuperarla/,
    );
  });

  it("distinguishes same-title tasks and same-name members in visible and accessible assignment labels", async () => {
    mount(vi.fn().mockResolvedValue(ok({ ...plan, cases: [],
      tasks: ["a123456", "b123456"].map(taskId => ({ taskId, title: "File appeal", chapterId: "east" })),
      coverage: ["100001", "100002"].map(memberUserId => ({ memberUserId, memberName: "Sam Park", chapterId: "east" })),
    })));
    click(/Offboard Ana/);
    const dialog = within(await screen.findByRole("dialog", { name: "Offboard Ana Ruiz?" }));
    for (const text of ["File appeal · Task ID ending A123456", "File appeal · Task ID ending B123456",
      "Sam Park · Worker ID ending 100001", "Sam Park · Worker ID ending 100002"]) {
      expect(dialog.getByText(text + " · East")).toBeVisible();
      expect(dialog.getByRole("combobox", { name: new RegExp(text) })).toBeVisible();
    }
  });

  it.each(["offboard", "bulk"])("returns focus to the %s opener after loading and cancelling", async mode => {
    const rpc = vi.fn().mockResolvedValue(ok(mode === "offboard" ? plan : {
      ...context, fingerprint: "read", rows: [{ userId: "ana", role: "advisor", action: "add", status: "change" }],
    }));
    const { reload } = mount(rpc);
    if (mode === "bulk") {
      click("Change roles");
      fireEvent.click(screen.getByRole("checkbox", { name: /Select Ana/ }));
      pick("Where", ORG);
      pick("Role to change", "advisor");
    }
    const opener = button(mode === "offboard" ? /Offboard Ana/ : "Preview changes");
    opener.focus();
    fireEvent.click(opener);
    const cancel = await waitFor(() => within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    cancel.focus();
    fireEvent.click(cancel);
    await waitFor(() => expect(opener).toHaveFocus());
    expect(reload).not.toHaveBeenCalled();
  });

  it("requires every successor, refreshes a stale plan without applying it and drops obsolete work", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok(plan)).mockResolvedValueOnce(stale("offboarding:preview_again"))
      .mockResolvedValueOnce(ok({ ...plan, fullName: "Ana Sol", tasks: [], fingerprint: "fresh" })).mockResolvedValueOnce(ok({ offboarded: true, counts: { casesWithoutAnyone: 2 },
        casesWithoutAnyone: [{ caseId: "c9", chapterId: "east", reference: "G-9" }] }));
    const { reload } = mount(rpc);
    expect(button(/Offboard Eve/)).toHaveAttribute("aria-disabled", "true");
    click(/Offboard Ana/);
    await screen.findByText(/Luz.*Keep/);
    expect(screen.getByText(/Kay.*Withdraw/)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("preview_member_offboarding", { p_user_id: "ana" });
    const confirm = "Remove roles and end sessions";
    expect(button(confirm)).toBeDisabled();
    const fields = within(screen.getByRole("dialog")).getAllByRole("combobox");
    expect(fields).toHaveLength(4);
    for (const field of fields) fireEvent.change(field, { target: { value: "bo" } });
    click(confirm);
    await screen.findByText(/Roles or assignments changed/);
    expect(rpc).toHaveBeenCalledTimes(3);
    const expected = { cases: [{ caseId: "c", stewardUserId: "bo", coordinatorUserId: "bo" }],
      tasks: [{ taskId: "t", assigneeUserId: "bo" }], coverage: [{ memberUserId: "eve", chapterId: "east", stewardUserId: "bo" }] };
    expect(rpc).toHaveBeenNthCalledWith(2, "offboard_member", { p_user_id: "ana", p_expected: "first", p_plan: expected });
    const updated = await screen.findByRole("dialog", { name: "Offboard Ana Sol?" });
    expect(updated).toHaveTextContent("Ana Sol · Worker ID ending ANA");
    fireEvent.click(within(updated).getByRole("button", { name: confirm }));
    expect((await screen.findByText(/Ana Sol keeps their participation/)).textContent)
      .toMatch(/^Ana Sol keeps their participation\. Roles were removed and all sessions ended\.(?:Open issues with no committee member|$)/);
    // #16112: a case nobody covers any more is named, one this Admin cannot open only counted.
    expect(screen.getByRole("dialog")).toHaveTextContent(/no committee member and no campaign lead now: 2\..*campaign lead role for the whole campaign.*Issue G-9 · East.*Restricted issues and issues you can’t open.*not named/);
    // One line says both facts: of two lines that arrive together Orca may say only one (#17086).
    expect(screen.getByText(SPOKEN)).toHaveTextContent(/^Ana Sol keeps their participation\..*no committee member and no campaign lead now: 2\./);
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Ana Sol · Worker ID ending ANA");
    expect(rpc).toHaveBeenLastCalledWith("offboard_member", { p_user_id: "ana", p_expected: "fresh", p_plan: { ...expected, tasks: [] } });
    expect(reload).not.toHaveBeenCalled();
    click("Close");
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it("reports a cleared case without claiming a transfer in Spanish", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok({ ...plan, cases: [], tasks: [], coverage: [], staleCases: plan.cases }))
      .mockResolvedValueOnce(ok({ offboarded: true, counts: { casesWithoutAnyone: 1 }, casesWithoutAnyone: plan.cases }));
    mount(rpc, {}, "es");
    click(/^Retirar funciones a Ana Ruiz/);
    fireEvent.click(await screen.findByRole("button", { name: "Quitar roles y cerrar sesiones" }));
    expect((await screen.findByText(/Ana Ruiz conserva su participación/)).textContent)
      .toMatch(/^Ana Ruiz conserva su participación\. Se quitaron los roles y se cerraron todas las sesiones\.(?:Asuntos abiertos que ahora no tienen miembro del comité|$)/);
    expect(screen.getByRole("dialog")).toHaveTextContent(/ni líder de campaña: 1\..*Asunto G-3 · East/);
  });

  // #16158: a restricted case this Admin cannot open has a number for a name.
  it.each([
    ["en", { open: "Offboard Ana Ruiz", first: "Restricted issue 1 · East", second: "Restricted issue 2 · Campaign not shown", steward: "Steward",
      access: "Revoke access to restricted issue 1 · East", clear: "Clear assignment on restricted issue 2 · Worker left its campaign · Campaign not shown", replace: "Check the replacement for this assignment." }],
    ["es", { open: /Ana Ruiz/, first: "Asunto restringido 1 · East", second: "Asunto restringido 2 · Campaña no mostrada", steward: "Delegado/a",
      access: "Revocar acceso al asunto restringido 1 · East", clear: "Quitar asignación del asunto restringido 2 · El trabajador salió de su campaña · Campaña no mostrada", replace: "Revisa el reemplazo para esta asignación." }],
  ])("tells restricted cases apart by number, and keeps a refusal at its own field (%s)", async (lang, words) => {
    const hidden = (caseId, restrictedNumber, more = {}) => ({ caseId, reference: `Restricted ${restrictedNumber}`, restrictedNumber, chapterId: "east", steward: true, coordinator: false, ...more });
    const away = { chapterHidden: true, chapterId: "Campaign not shown" };
    const rpc = vi.fn().mockResolvedValueOnce(ok({ ...plan, tasks: [], coverage: [], cases: [hidden("c1", 1), hidden("c2", 2, away)],
      caseAccess: [{ grantId: "g", caseId: "1", restrictedNumber: 1, chapterId: "east" }], staleCases: [hidden("c2", 2, away)] }))
      .mockResolvedValueOnce({ error: { code: "23514", details: "case:c2", message: "successor cannot take this issue" } });
    mount(rpc, {}, lang);
    fireEvent.click(screen.getAllByRole("button", { name: lang === "en" ? /^Offboard/ : /Retirar|retirar/ })[0]);
    const first = await screen.findByRole("combobox", { name: new RegExp(`^${words.first}`) });
    const second = screen.getByRole("combobox", { name: new RegExp(`^${words.second}`) });
    expect(screen.getByText(words.access)).toBeInTheDocument();
    expect(screen.getByText(words.clear)).toBeInTheDocument();
    for (const field of [first, second]) fireEvent.change(field, { target: { value: "bo" } });
    const confirm = within(screen.getByRole("dialog")).getAllByRole("button").find((item) => /Remove roles and end|Retirar|Quitar/.test(item.textContent));
    fireEvent.click(confirm);
    expect(await screen.findByText(words.replace)).toBeVisible();
    expect(screen.getByRole("combobox", { name: new RegExp(`^${words.second}`) })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("combobox", { name: new RegExp(`^${words.first}`) })).toHaveValue("bo");
    expect(rpc).toHaveBeenLastCalledWith("offboard_member", expect.objectContaining({ p_plan: { cases: [{ caseId: "c1", stewardUserId: "bo" }, { caseId: "c2", stewardUserId: "bo" }], tasks: [], coverage: [] } }));
  });

  it("keeps the confirmation open through a slow write and preserves the rejected assignment for correction", async () => {
    let finish;
    const response = new Promise(resolve => { finish = resolve; });
    const rpc = vi.fn().mockResolvedValueOnce(ok({ ...plan, cases: [], coverage: [] })).mockReturnValueOnce(response);
    mount(rpc);
    click(/Offboard Ana/);
    const field = await screen.findByRole("combobox", { name: /Call · East/ });
    fireEvent.change(field, { target: { value: "bo" } });
    click("Remove roles and end sessions");
    expect(button("Close")).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    finish({ error: { code: "22023", details: "task:t", message: "assignee must be a member of the task's chapter" } });
    await screen.findByText(/Choose a worker of the task/);
    expect(field).toHaveValue("bo");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(button("Close")).toBeEnabled();
  });

  it("names a blocked chapter and prevents the last Admin leaving", async () => {
    mount(vi.fn().mockResolvedValue(ok({ ...plan, blocked: [{ reason: "last_chapter_admin", chapterId: "east" }] })));
    click(/Offboard Ana/);
    await screen.findByText(/East: Make another worker/);
    expect(button("Remove roles and end sessions")).toBeDisabled();
  });

  it.each(["42883", "PGRST202"])("handles unapplied functions inline (%s)", async code => {
    mount(vi.fn().mockResolvedValue({ error: { code, message: "missing" } }), {}, "es");
    click(/Retirar funciones a Ana/);
    await screen.findByText(/aún no está disponible/);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("previews a handover and retries just the refused person with a new fingerprint", async () => {
    const changes = ["ana", "bo", "eve"].map(userId => ({
      userId, action: userId === "ana" ? "remove" : "add", role: "admin", scope: "chapter", chapterId: "east",
    }));
    const rows = changes.map(change => ({ ...change, status: "change" }));
    const rpc = vi.fn().mockResolvedValueOnce(ok({ ...context, rows, fingerprint: "first" }))
      .mockResolvedValueOnce(stale("bulk_role_change:preview_again"))
      .mockResolvedValueOnce(ok({ ...context, rows, fingerprint: "second" }))
      .mockResolvedValueOnce(ok({ results: [
        { userId: "bo", changed: true, retry: false },
        { userId: "ana", changed: false, retry: true, reason: "cannot remove the last chapter admin" },
        { userId: "eve", changed: false, retry: false, reason: "already so" },
      ] }))
      .mockResolvedValueOnce(ok({ ...context, fingerprint: "third", rows: rows.slice(0, 1) }));
    const { reload } = mount(rpc);
    click("Change roles");
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    pick("Where", "east");
    pick("Role to change", "admin");
    pick(/Change for Ana/, "remove");
    click("Preview changes");
    await screen.findByText(/Will be removed/);
    expect(rpc).toHaveBeenCalledWith("preview_bulk_role_changes", { p_changes: changes });
    click("Apply changes");
    await screen.findByText(/Roles or assignments changed/);
    fireEvent.click(await screen.findByRole("button", { name: "Apply changes" }));
    await screen.findByText(/Add role · Changed/);
    expect(reload).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenNthCalledWith(4, "apply_bulk_role_changes", { p_changes: changes, p_expected: "second" });
    click("Retry the rest");
    await screen.findByText(/Will be removed/);
    expect(rpc).toHaveBeenLastCalledWith("preview_bulk_role_changes", { p_changes: changes.slice(0, 1) });
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(button("Change roles")).toHaveFocus());
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each([
    ["en", "Practice only. The demo did not keep this.", "Retry the rest"],
    ["es", "Solo para practicar. La demostración no guardó esto.", "Reintentar los pendientes"],
  ])("calls a change the shared demo refuses practice, with nothing to retry (%s, #16464)", async (lang, sentence, retry) => {
    const rows = [{ userId: "ana", action: "add", role: "admin", scope: "chapter", chapterId: "east", status: "change" }];
    const rpc = vi.fn().mockResolvedValueOnce(ok({ ...context, rows, fingerprint: "first" }))
      .mockResolvedValueOnce(ok({ results: [{ userId: "ana", changed: false, retry: false, reason: "Shared demo regions are practice only." }] }));
    mount(rpc, {}, lang);
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "admin.batch.start") }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Ana/ }));
    pick(translate(lang, "admin.batch.scope"), "east");
    pick(translate(lang, "admin.batch.role"), "admin");
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "admin.batch.preview") }));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "admin.batch.apply") }));
    expect(await screen.findByText(new RegExp(sentence))).toBeVisible();
    expect(screen.queryByRole("button", { name: retry })).toBeNull();
  });

  it("caps selection at 50 and keeps individual actions after a missing bulk RPC", async () => {
    const items = Array.from({ length: 51 }, (_, i) => ({ ...ana, userId: String(i), fullName: "Ana " + i }));
    const rpc = vi.fn().mockResolvedValue({ error: { code: "PGRST202", message: "not installed" } });
    mount(rpc, { initial: { items, context } });
    click("Change roles");
    const boxes = screen.getAllByRole("checkbox");
    for (const box of boxes.slice(0, 50)) fireEvent.click(box);
    expect(boxes[50]).toBeDisabled();
    expect(screen.getByText(SPOKEN)).toHaveTextContent("Selected: 50 of 50");
    pick("Where", ORG);
    pick("Role to change", "advisor");
    click("Preview changes");
    await screen.findByText(/isn’t available yet/);
    expect(rpc.mock.calls[0][1].p_changes).toHaveLength(50);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["", "east"])("asks per refused Admin grant in scope '%s', keeping retry keys and checking the listed requester", async chapterId => {
    const kind = chapterId ? "grant_chapter_admin" : "grant_organization_admin";
    const grant = { kind, chapterId: chapterId || null, status: "pending", approvers: [{ name: "Dani" }] };
    const mine = { ...grant, id: "one", requestedBy: "eve", targetUserId: "ana" };
    const other = { ...grant, id: "two", requestedBy: "another", targetUserId: "bo" };
    const list = ok({ enabled: true, requests: [other, mine] });
    const rpc = vi.fn().mockImplementationOnce((_, { p_changes }) => ok({
      ...context, actorId: "eve", fingerprint: "read", rows: p_changes.toReversed().map(change => ({
        ...change, status: "refused", reason: "needs a second Admin's approval",
      })),
    })).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(ok({ required: true, request: mine })).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(list).mockResolvedValueOnce(ok({ required: true, request: other })).mockResolvedValueOnce(list);
    mount(rpc, {}, "en", true);
    click("Change roles");
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    pick("Where", chapterId || ORG);
    pick("Role to change", "admin");
    pick(/Change for Eve/, "remove");
    click("Preview changes");
    const ask = /Ask another Admin to approve/;
    expect(await screen.findAllByRole("button", { name: ask })).toHaveLength(2);
    expect(rpc).toHaveBeenCalledOnce();
    click(/Ask another Admin to approve.*Ana/);
    fireEvent.click(await screen.findByRole("button", { name: /Try again.*Ana/ }));
    await screen.findByText(/couldn’t load approvals/);
    click(/Try again.*Ana/);
    expect(await screen.findByText(/Waiting for approval/)).toHaveTextContent("Can approve: Dani");
    click(/Ask another Admin to approve.*Bo/);
    await screen.findByText(/Another Admin has already asked/);
    expect(screen.getAllByText(/Waiting for approval/)).toHaveLength(1);
    const writes = rpc.mock.calls.filter(([name]) => name === "request_admin_approval").map(([, args]) => args);
    const args = { p_kind: kind, p_details: {}, p_chapter_id: chapterId || null, p_request_key: expect.any(String) };
    expect(writes).toEqual(["ana", "ana", "bo"].map(p_target_user => ({ ...args, p_target_user })));
    expect(writes[0].p_request_key).toBe(writes[1].p_request_key);
    expect(writes[0].p_request_key).not.toBe(writes[2].p_request_key);
  });

  it.each(["en", "es"])("announces each pending grant's expiry in the open review (%s)", async lang => {
    const es = lang === "es";
    const expired = es ? "Solicitud vencida" : "Request expired";
    const duplicate = es ? /ya lo solicitó/ : /already asked/;
    const grant = { kind: "grant_organization_admin", chapterId: null, status: "pending", approvers: [{ name: "Dani" }] };
    const mine = { ...grant, id: "one", requestedBy: "eve", targetUserId: "ana" };
    const other = { ...grant, id: "two", requestedBy: "another", targetUserId: "bo" };
    const rpc = vi.fn().mockImplementationOnce((_, { p_changes }) => ok({
      ...context, actorId: "eve", fingerprint: "read", rows: p_changes.map(change => ({
        ...change, status: "refused", reason: "needs a second Admin's approval",
      })),
    }));
    mount(rpc, {}, lang, true);
    click(es ? "Cambiar roles" : "Change roles");
    for (const name of [/Ana/, /Bo/]) fireEvent.click(screen.getByRole("checkbox", { name }));
    pick(es ? "Ámbito" : "Where", ORG);
    pick(es ? "Rol que se cambiará" : "Role to change", "admin");
    click(es ? "Revisar cambios" : "Preview changes");
    const ask = es ? /Pedir la aprobación.*Ana/ : /Ask another Admin.*Ana/;
    const first = await screen.findByRole("button", { name: ask });
    vi.useFakeTimers();
    try {
      const requests = [{ ...mine, expiresAt: new Date(Date.now() + 2000).toISOString() },
        { ...other, expiresAt: new Date(Date.now() + 50).toISOString() }];
      for (const request of requests) {
        rpc.mockResolvedValueOnce(ok({ required: true, request })).mockResolvedValueOnce(ok({ enabled: true, requests }));
      }
      await act(async () => { fireEvent.click(first); });
      await act(async () => { click(es ? /Pedir la aprobación.*Bo/ : /Ask another Admin.*Bo/); });
      const region = screen.getByText(duplicate);
      expect(region).toHaveAttribute("aria-live", "polite");
      await act(() => vi.advanceTimersByTimeAsync(50));
      expect(region).toHaveTextContent(expired);
      expect(screen.getByText(/Dani/)).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(1950));
      expect(screen.getAllByText(expired)).toHaveLength(2);
      expect(screen.queryByText(/Dani/)).toBeNull();
      expect(rpc).toHaveBeenCalledTimes(5);
    } finally { vi.useRealTimers(); }
  });

  it("keeps a submitted grant through a mixed receipt and retry without sending it again", async () => {
    const refused = { userId: "ana", action: "add", role: "admin", scope: "organization", chapterId: null,
      status: "refused", reason: "needs a second Admin's approval" };
    const removal = { ...refused, userId: "bo", action: "remove", status: "change", reason: null };
    const preview = { ...context, actorId: "eve", fingerprint: "read", rows: [refused, removal] };
    const grant = { id: "one", kind: "grant_organization_admin", targetUserId: "ana", requestedBy: "eve",
      status: "pending", approvers: [{ name: "Dani" }] };
    const rpc = vi.fn().mockResolvedValueOnce(ok(preview))
      .mockResolvedValueOnce(ok({ required: true, request: grant }))
      .mockResolvedValueOnce(ok({ enabled: true, requests: [grant] }))
      .mockResolvedValueOnce(ok({ results: [
        { userId: "bo", changed: true }, { userId: "ana", changed: false, retry: true, reason: refused.reason },
      ] })).mockResolvedValueOnce(ok({ ...preview, rows: [refused] }));
    mount(rpc, {}, "en", true);
    click("Change roles");
    for (const name of [/Select Ana/, /Select Bo/]) fireEvent.click(screen.getByRole("checkbox", { name }));
    pick("Where", ORG);
    pick("Role to change", "admin");
    pick(/Change for Bo/, "remove");
    click("Preview changes");
    fireEvent.click(await screen.findByRole("button", { name: /Ask another Admin to approve.*Ana/ }));
    await screen.findByText(/Can approve: Dani/);
    click("Apply changes");
    await screen.findByText(/Remove role · Changed/);
    expect(screen.getByText(/Can approve: Dani/)).toBeVisible();
    click("Retry the rest");
    await screen.findByText(/Can approve: Dani/);
    expect(rpc.mock.calls.filter(([name]) => name === "request_admin_approval")).toHaveLength(1);
  });

  it("explains a refused Admin grant without offering to send an approval request while held", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(ok({ ...context, fingerprint: "read", rows: [
      { userId: "ana", role: "admin", scope: "organization", action: "add", reason: "needs a second Admin's approval", status: "refused" },
    ] }));
    mount(rpc);
    click("Change roles");
    fireEvent.click(screen.getByRole("checkbox", { name: /Select Ana/ }));
    pick("Where", ORG);
    pick("Role to change", "admin");
    click("Preview changes");
    await waitFor(() => expect(button("Apply changes")).toBeDisabled());
    expect(screen.getByText(/Another Admin must approve this grant/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ask another Admin to approve/ })).toBeNull();
    expect(rpc).toHaveBeenCalledOnce();
  });
});
