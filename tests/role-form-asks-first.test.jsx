// BUG-UG-ROLE-FORM-GIVES-A-ROLE-WITH-ONE-PRESS-20261224: one press on
// an untouched form made the first member an Advisor of the chapter. The forms
// that give or remove a role start empty, ask by name first, and never tell a
// lost reply as "not saved".
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdvisorRoles } from "../src/features/advisorLocal/AdvisorLocal.jsx";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { AdminView } from "../src/views/AdminView.jsx";
import { confirmChange } from "./helpers/confirmChange.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

vi.mock("../src/lib/chapterAccessApi.js", async (original) => ({ ...(await original()), createChapterAccessApi: (client) => client?.access || null }));
vi.mock("../src/lib/unitSettings.js", async (original) => ({ ...(await original()), createUnitSettingsApi: (client) => client?.unitSettings || null }));
vi.mock("../src/lib/memberApi.js", async (original) => ({ ...(await original()), loadMemberInvitations: vi.fn(async () => ({ chapters: [{ id: "ch", name: "Juniper", grantableRoles: ["advisor"] }] })) }));
afterEach(() => vi.useRealTimers());

const workspace = (more = {}) => ({
  policy: { steward_grievances: false, steward_breadth: "chapter" },
  members: [{ id: "a", name: "Fictional Ana" }, { id: "b", name: "Fictional Ben" }],
  units: [{ id: "u", name: "Garage", members: [] }], committees: [], roles: [], settings: [],
  grants: [{ userId: "a", role: "coordinator", unitId: "u", scopeName: "Garage" }],
  grantableRoles: ["advisor", "coordinator", "steward"], hasMoreMembers: false, hasMoreUnits: false, hasMoreCommittees: false, ...more,
});
const access = () => ({ load: vi.fn(async () => workspace()), setRole: vi.fn(async () => {}), setMember: vi.fn(async () => {}) });
const wrap = (node, lang = "en") => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
const words = {
  en: { give: "Give access", missing: "Choose first: Worker, Access role, Access scope.", noScope: "Choose first: Access scope.", ask: "Give Fictional Ben the Advisor role?", covers: "The role covers: Whole campaign: Juniper.",
    saved: "Fictional Ben (Worker ID ending B) now has the Advisor role. It covers: Whole campaign: Juniper.", cancel: "Cancel", remove: /^Remove access: Campaign lead, Fictional Ana \(Worker ID ending A\)$/, askRemove: "Remove the Campaign lead role from Fictional Ana?", loses: "The same role given for the whole organization or another campaign stays.", removed: "The Campaign lead role was removed from Fictional Ana (Worker ID ending A). It covered: Unit: Garage (Juniper)." },
  es: { give: "Dar acceso", missing: "Elige primero: Trabajador, Rol de acceso, Ámbito de acceso.", noScope: "Elige primero: Ámbito de acceso.", ask: "¿Dar a Fictional Ben el rol de Asesor/a?", covers: "rol abarca: Toda la campaña: Juniper.A",
    saved: "Fictional Ben (ID de trabajador terminado en B) ahora tiene el rol de Asesor/a. Abarca: Toda la campaña: Juniper.", cancel: "Cancelar", remove: /^Quitar acceso: Líder de campaña, Fictional Ana \(ID de trabajador terminado en A\)$/, askRemove: "¿Quitar a Fictional Ana el rol de Líder de campaña?", loses: "El mismo rol dado para toda la organización o en otra campaña se mantiene.", removed: "Se quitó a Fictional Ana (ID de trabajador terminado en A) el rol de Líder de campaña. Abarcaba: Unidad: Garage (Juniper)." },
};
const scope = { organizationWide: true, chapterId: "ch" };
async function openRoles(api, lang = "en") {
  render(wrap(<AdvisorRoles client={{ access: api }} selfId="self" lang={lang} scope={scope} />, lang));
  return (await screen.findByRole("button", { name: words[lang].give })).closest("form");
}
const choose = (form, values) => { for (const [name, value] of Object.entries(values)) fireEvent.change(form.elements[name], { target: { value } }); };

describe("Roles in the local", () => {
  it.each(["en", "es"])("gives nothing from an untouched form, and says what is missing (%s)", async (lang) => {
    const api = access(), w = words[lang];
    const form = await openRoles(api, lang);
    for (const name of ["member", "role", "scope"]) expect(form.elements[name]).toHaveValue("");
    const give = within(form).getByRole("button", { name: w.give });
    expect(give).toHaveAccessibleDescription(w.missing);
    fireEvent.click(give); fireEvent.submit(form);
    expect(within(form).getByRole("alert")).toHaveTextContent(w.missing);
    choose(form, { member: "b", role: "advisor" });
    expect(give).toHaveAccessibleDescription(w.noScope);
    fireEvent.click(give); fireEvent.submit(form);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.setRole).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("asks by name before giving and removing a role, and answers by name (%s)", async (lang) => {
    const api = access(), w = words[lang];
    let form = await openRoles(api, lang);
    choose(form, { member: "b", role: "advisor", scope: "chapter" });
    fireEvent.submit(form);
    expect(screen.getByRole("dialog", { name: new RegExp(w.ask.replace(/[?/¿()]/gu, "\\$&")) })).toHaveTextContent(w.covers);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: w.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.setRole).not.toHaveBeenCalled();
    expect(form.elements.member).toHaveValue("b");
    fireEvent.submit(form); confirmChange();
    const saved = await screen.findByText(w.saved);
    expect(api.setRole).toHaveBeenCalledExactlyOnceWith("ch", "b", "advisor", {}, true);
    await waitFor(() => expect(saved).toHaveFocus());
    form = (await screen.findByRole("button", { name: w.give })).closest("form");
    expect(form.elements.member).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: w.remove }));
    expect(screen.getByRole("dialog")).toHaveTextContent(w.askRemove);
    expect(screen.getByRole("dialog")).toHaveTextContent(w.loses);
    expect(api.setRole).toHaveBeenCalledTimes(1);
    confirmChange();
    expect(await screen.findByText(w.removed)).toBeVisible();
    expect(api.setRole).toHaveBeenLastCalledWith("ch", "a", "coordinator", {}, false);
  });

  it("says a lost reply could not be confirmed and reads the list again", async () => {
    const api = access();
    api.setRole.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const form = await openRoles(api);
    choose(form, { member: "b", role: "advisor", scope: "chapter" });
    fireEvent.submit(form); confirmChange();
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't confirm whether this change was saved.");
    expect(screen.queryByText(/could not be saved/)).toBeNull();
    // The list, the check just before the write, and the list again.
    await waitFor(() => expect(api.load).toHaveBeenCalledTimes(3));
    await screen.findByRole("button", { name: "Give access" });
    expect(screen.getByRole("alert")).toHaveTextContent("Check the list below before you try again.");
  });

  it("ends a save that never answers the same way", async () => {
    const api = access();
    api.setRole.mockReturnValueOnce(new Promise(() => {}));
    const form = await openRoles(api);
    choose(form, { member: "b", role: "advisor", scope: "chapter" });
    vi.useFakeTimers();
    fireEvent.submit(form); confirmChange();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't confirm whether this change was saved.");
  });

  it("tells two members with one name apart in the list, the question and the answer", async () => {
    const api = access();
    const twins = [{ id: "10000000-0000-4000-8000-00000000aaaa", name: "Fictional Maria" }, { id: "20000000-0000-4000-8000-00000000bbbb", name: "Fictional Maria" }];
    api.load.mockImplementation(async () => workspace({ members: twins, grants: [{ userId: twins[0].id, role: "advisor" }] }));
    const form = await openRoles(api);
    expect([...form.elements.member.options].slice(1).map((option) => option.textContent)).toEqual(["Fictional Maria (Worker ID ending 00AAAA)", "Fictional Maria (Worker ID ending 00BBBB)"]);
    expect(screen.getByRole("button", { name: "Remove access: Advisor, Fictional Maria (Worker ID ending 00AAAA)" })).toBeVisible();
    choose(form, { member: twins[1].id, role: "advisor", scope: "chapter" });
    fireEvent.submit(form);
    expect(screen.getByRole("dialog")).toHaveTextContent(/Give Fictional Maria the Advisor role\?.*Who is affected: Fictional Maria \(Worker ID ending 00BBBB\)/);
    confirmChange();
    expect(await screen.findByText(/^Fictional Maria \(Worker ID ending 00BBBB\) now has the Advisor role\./)).toBeVisible();
    expect(api.setRole).toHaveBeenCalledExactlyOnceWith("ch", twins[1].id, "advisor", {}, true);
  });

  it("says nothing is replaced when the same coverage is given again", async () => {
    const form = await openRoles(access());
    choose(form, { member: "a", role: "coordinator", scope: "unit:u" });
    fireEvent.submit(form);
    expect(screen.getByRole("dialog")).not.toHaveTextContent("This replaces");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    choose(form, { scope: "chapter" });
    fireEvent.submit(form);
    expect(screen.getByRole("dialog")).toHaveTextContent("This replaces what the role covers now: Unit: Garage (Juniper).");
  });

  it("closes the question, and writes nothing, when the chapter changes under it", async () => {
    const client = { access: access() };
    const view = render(wrap(<ChapterAccessPanel client={client} chapterId="one" />));
    const form = (await screen.findByRole("button", { name: "Give access" })).closest("form");
    choose(form, { member: "b", role: "advisor", scope: "chapter" });
    fireEvent.submit(form);
    expect(screen.getByRole("dialog")).toBeVisible();
    view.rerender(wrap(<ChapterAccessPanel client={client} chapterId="two" />));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(client.access.setRole).not.toHaveBeenCalled();
  });

  it("carries no choice from one chapter to the next", async () => {
    const client = { access: access() };
    const view = render(wrap(<ChapterAccessPanel client={client} chapterId="one" />));
    choose((await screen.findByRole("button", { name: "Give access" })).closest("form"), { member: "b", role: "advisor", scope: "chapter" });
    view.rerender(wrap(<ChapterAccessPanel client={client} chapterId="two" />));
    await waitFor(() => expect(client.access.load).toHaveBeenCalledTimes(2));
    const form = (await screen.findByRole("button", { name: "Give access" })).closest("form");
    for (const name of ["member", "role", "scope"]) expect(form.elements[name]).toHaveValue("");
  });
});

describe("the Admin's staff roster", () => {
  const person = { userId: "member-dw", fullName: "Dee Whitcombe", initials: "DW", memberSince: 2019, roles: [] };
  function openRoster(grantRole, units = []) {
    const api = { loadDesk: vi.fn().mockResolvedValue(fallbackData.adminDesk), grantRole, revokeRole: vi.fn(), searchMembers: vi.fn().mockResolvedValue([person]), listChapterUnits: vi.fn().mockResolvedValue(units) };
    return render(wrap(<AdminView data={{ member: { initials: "AR", chapterName: "Juniper", organizationRoles: ["admin"] } }} api={api} onNotice={vi.fn()} />));
  }
  async function find(role) {
    await screen.findAllByText("Alex Rivera");
    const card = within(document.getElementById("admin-access"));
    fireEvent.change(card.getByRole("searchbox"), { target: { value: "Dee" } });
    fireEvent.click(card.getByRole("button", { name: "Search" }));
    await card.findByText("Dee Whitcombe");
    if (role) fireEvent.change(card.getByLabelText("Access role to grant"), { target: { value: role } });
    return card;
  }

  it("remembers no role from an earlier visit", async () => {
    const first = openRoster(vi.fn());
    await find("admin");
    first.unmount();
    openRoster(vi.fn());
    const card = await find();
    expect(card.getByLabelText("Access role to grant")).toHaveValue("");
    expect(card.getByRole("button", { name: /^Grant a role to Dee Whitcombe/ })).toHaveAccessibleDescription("Choose the role above first.");
  });

  it.each([
    ["a dropped connection", new TypeError("Failed to fetch")],
    ["a time limit", new DOMException("Request timed out", "TimeoutError")],
    ["a gateway's page", new Error("<html><body>504 Gateway Time-out</body></html>")],
    ["a gateway's sentence", new Error("An invalid response was received from the upstream server")],
  ])("asks who gets which role, and does not call %s a refusal", async (_, failure) => {
    const grantRole = vi.fn().mockRejectedValue(failure);
    openRoster(grantRole);
    const card = await find("admin");
    fireEvent.click(card.getByRole("button", { name: /^Grant organization-wide Admin to Dee Whitcombe/ }));
    expect(screen.getByRole("dialog", { name: /Give organization-wide Admin to Dee Whitcombe/ })).toHaveTextContent("They get Admin access across every campaign in this organization.");
    expect(grantRole).not.toHaveBeenCalled();
    confirmChange();
    const alert = await card.findByRole("alert");
    expect(alert).toHaveTextContent(/We couldn't confirm whether Dee Whitcombe .* now holds Admin\./);
    expect(alert).not.toHaveTextContent("was not granted");
    expect(grantRole).toHaveBeenCalledExactlyOnceWith("member-dw", "admin");
  });

  it("says that a Steward's unit is replaced", async () => {
    person.roles = ["steward"];
    openRoster(vi.fn(), [{ id: "u", chapterId: "c", chapterName: "Juniper", name: "South Unit" }]);
    const card = await find("steward");
    fireEvent.change(card.getByRole("option", { name: "Juniper" }).closest("select"), { target: { value: "c" } });
    fireEvent.change(card.getByRole("option", { name: "South Unit" }).closest("select"), { target: { value: "u" } });
    fireEvent.click(card.getByRole("button", { name: /^Assign a committee member unit to Dee Whitcombe/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent("If they already are a committee member in this campaign, this replaces the unit they cover there now.");
    person.roles = [];
  });
});
