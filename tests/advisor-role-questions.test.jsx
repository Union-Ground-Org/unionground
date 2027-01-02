// UX-UNIONGROUND-ADVISOR-PAGES-UNSTYLED-AND-WRONG-WORDS-20261224, follow-up
// list: the role questions ask about what really happens (a unit for somebody
// who is a Steward already, a role without a region), name the person's member
// ID once, and write nothing when a colleague changed the role meanwhile.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { confirmButton, confirmChange } from "./helpers/confirmChange.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { AdminView } from "../src/views/AdminView.jsx";

const approval = vi.hoisted(() => ({ offered: vi.fn(() => true), enabled: false }));
vi.mock("../src/features/adminApprovals/ApprovalProvider.jsx", async (original) => ({ ...(await original()), useApprovalOffer: () => approval.offered, useApprovalsEnabled: () => approval.enabled }));
vi.mock("../src/lib/chapterAccessApi.js", async (original) => ({ ...(await original()), createChapterAccessApi: (client) => client?.access || null }));
vi.mock("../src/lib/unitSettings.js", async (original) => ({ ...(await original()), createUnitSettingsApi: (client) => client?.unitSettings || null }));
afterEach(() => { vi.useRealTimers(); approval.enabled = false; approval.offered.mockClear(); });

const ANA = { id: "10000000-0000-4000-8000-000000aaaaaa", name: "Fictional Ana" };
const BEN = { id: "20000000-0000-4000-8000-000000bbbbbb", name: "Fictional Ben" };
const workspace = (grants = [{ userId: ANA.id, role: "steward", unitId: "u", scopeName: "Garage" }], more = {}) => ({
  policy: { steward_grievances: false, steward_breadth: "chapter" }, members: [ANA, BEN],
  units: [{ id: "u", name: "Garage", members: [] }, { id: "v", name: "Night dispatch", members: [] }],
  committees: [{ id: "c", name: "Safety", purpose: "Review safety", starts_on: "2026-10-01", ends_on: "", grievance_access: false }], roles: [], settings: [], grants,
  grantableRoles: ["advisor", "coordinator", "steward", "admin"], hasMoreMembers: false, hasMoreUnits: false, hasMoreCommittees: false, ...more,
});
const access = (...reads) => {
  const load = vi.fn(async () => workspace());
  for (const read of reads) load.mockImplementationOnce(async () => { if (read instanceof Error) throw read; return read; });
  return { load, setRole: vi.fn(async () => {}), setMember: vi.fn(async () => {}), saveCommittee: vi.fn(async () => {}) };
};
const panel = async (api, { lang = "en", ...props } = {}) => {
  render(<LanguageProvider lang={lang}><ChapterAccessPanel client={{ access: api }} chapterId="ch" chapterName="Juniper" {...props} /></LanguageProvider>);
  return (await screen.findByRole("button", { name: lang === "es" ? "Dar acceso" : "Give access" })).closest("form");
};
const choose = (form, values) => { for (const [name, value] of Object.entries(values)) fireEvent.change(form.elements[name], { target: { value } }); };
const ask = (form, values) => { choose(form, values); fireEvent.submit(form); return screen.getByRole("dialog"); };

describe("the question about a role", () => {
  it.each([
    ["en", "Assign Fictional Ana to the unit Night dispatch?", "Assign unit", "This replaces what the role covers now: Unit: Garage (Juniper)."],
    ["es", "¿Asignar la unidad Night dispatch a Fictional Ana?", "Asignar unidad", "Esto reemplaza lo que el rol abarca ahora: Unidad: Garage (Juniper)."],
  ])("asks about the unit, not the role, for somebody who is a Steward already (%s)", async (lang, title, go, replaces) => {
    const api = access();
    const form = await panel(api, { lang });
    const dialog = ask(form, { member: ANA.id, role: "steward", scope: "unit:v" });
    expect(within(dialog).getByRole("heading", { name: title })).toBeVisible();
    expect(confirmButton()).toHaveTextContent(go);
    expect(dialog).toHaveTextContent(replaces);
    confirmChange();
    await waitFor(() => expect(api.setRole).toHaveBeenCalledExactlyOnceWith("ch", ANA.id, "steward", { unitId: "v" }, true));
  });

  it("still asks about the role for somebody who has none, and says the worker ID once", async () => {
    const dialog = ask(await panel(access()), { member: BEN.id, role: "steward", scope: "unit:v" });
    expect(within(dialog).getByRole("heading", { name: "Give Fictional Ben the Committee member role?" })).toBeVisible();
    expect(confirmButton()).toHaveTextContent("Give access");
    expect(dialog.textContent.match(/Worker ID ending BBBBBB/gu)).toHaveLength(1);
    expect(dialog).not.toHaveTextContent("This replaces");
  });

  it("names what this role covers now, never what another role of the same person covers", async () => {
    const api = access(workspace([{ userId: ANA.id, role: "steward", unitId: "u", scopeName: "Garage" }, { userId: ANA.id, role: "coordinator", unitId: "v", scopeName: "Night dispatch" }]));
    const dialog = ask(await panel(api), { member: ANA.id, role: "coordinator", scope: "chapter" });
    expect(dialog).toHaveTextContent("This replaces what the role covers now: Unit: Night dispatch (Juniper).");
    expect(dialog).not.toHaveTextContent("Garage");
  });

  it("speaks of a second Admin only for the Admin role, and offers one only for it", async () => {
    approval.enabled = true;
    const refusal = Object.assign(new Error("another admin must approve"), { code: "42501" });
    const api = access();
    api.setRole.mockRejectedValue(refusal);
    let form = await panel(api);
    expect(ask(form, { member: BEN.id, role: "coordinator", scope: "chapter" })).not.toHaveTextContent("Another Admin may have to approve");
    confirmChange();
    await within(form).findByRole("alert");
    expect(approval.offered).not.toHaveBeenCalled();
    form = screen.getByRole("button", { name: "Give access" }).closest("form");
    expect(ask(form, { member: BEN.id, role: "admin" })).toHaveTextContent("Another Admin may have to approve this first.");
    confirmChange();
    await waitFor(() => expect(approval.offered).toHaveBeenCalledExactlyOnceWith(refusal, { kind: "grant_chapter_admin", chapterId: "ch", targetUserId: BEN.id, targetName: BEN.name }));
  });

  it("says what a removal takes and what stays", async () => {
    await panel(access());
    fireEvent.click(screen.getByRole("button", { name: /^Remove access: Committee member, Fictional Ana/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Remove the Committee member role from Fictional Ana?" })).toBeVisible();
    expect(dialog).toHaveTextContent("This removes the role for: Unit: Garage (Juniper). The same role given for the whole organization or another campaign stays.");
  });

  it("names the coverage without a campaign's name where the page has none", async () => {
    const form = await panel(access(), { chapterName: "" });
    expect(ask(form, { member: BEN.id, role: "coordinator", scope: "chapter" })).toHaveTextContent("The role covers: Whole campaign.");
  });

  it("asks for the coverage again when the role changes", async () => {
    const form = await panel(access());
    choose(form, { member: BEN.id, role: "coordinator", scope: "chapter" });
    choose(form, { role: "advisor" });
    expect(form.elements.scope).toHaveValue("");
    fireEvent.submit(form);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("changes no unit or committee from a form left half empty", async () => {
    const api = access();
    await panel(api);
    const form = screen.getByRole("option", { name: "Add or remove" }).closest("form");
    choose(form, { member: BEN.id, scope: "unit:u" });
    fireEvent.submit(form);
    expect(screen.queryByRole("dialog")).toBeNull();
    choose(form, { action: "add" });
    expect(ask(form, {})).toHaveTextContent("Add Fictional Ben to Unit: Garage (Juniper)?");
    confirmChange();
    await waitFor(() => expect(api.setMember).toHaveBeenCalledExactlyOnceWith("ch", BEN.id, { unitId: "u" }, true));
  });

  it("keeps what was written about a committee whose answer is lost", async () => {
    const api = access();
    api.saveCommittee.mockRejectedValue(new TypeError("Failed to fetch"));
    await panel(api);
    fireEvent.click(screen.getByRole("button", { name: "Edit committee" }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Safety and health" } });
    fireEvent.submit(screen.getByLabelText("Name").closest("form"));
    expect(await screen.findByText(/^We couldn't confirm whether this committee was saved\./)).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Safety and health");
  });
});

describe("a colleague's change while the question is open", () => {
  const moved = workspace([{ userId: ANA.id, role: "steward", unitId: "v", scopeName: "Night dispatch" }]);
  const gone = workspace([]);

  it.each([
    ["en", "Nothing was saved, because someone else changed this first. Check it and save again."],
    ["es", "No se guardó nada, porque otra persona cambió esto antes. Revísalo y guarda de nuevo."],
  ])("writes nothing, says so and shows the list as it is now (%s)", async (lang, words) => {
    const api = access(workspace(), moved, moved);
    ask(await panel(api, { lang }), { member: ANA.id, role: "steward", scope: "unit:v" });
    confirmChange();
    const alert = await screen.findByText(words);
    expect(alert).toHaveAttribute("role", "alert");
    await waitFor(() => expect(alert).toHaveFocus());
    await waitFor(() => expect(api.load).toHaveBeenCalledTimes(3));
    expect(api.setRole).not.toHaveBeenCalled();
    expect((await screen.findByRole("button", { name: lang === "es" ? /^Quitar acceso/ : /^Remove access/ })).closest("li")).toHaveTextContent("Night dispatch");
  });

  it("removes nothing that has been removed already", async () => {
    const api = access(workspace(), gone, gone);
    await panel(api);
    fireEvent.click(screen.getByRole("button", { name: /^Remove access: Committee member, Fictional Ana/ }));
    confirmChange();
    expect(await screen.findByText(/someone else changed this first/)).toBeVisible();
    expect(api.setRole).not.toHaveBeenCalled();
  });

  it("writes nothing when it cannot check", async () => {
    const api = access(workspace(), new TypeError("Failed to fetch"));
    ask(await panel(api), { member: BEN.id, role: "advisor", scope: "chapter" });
    confirmChange();
    expect(await screen.findByText("We couldn't check what is saved now, so nothing was saved. Try again.")).toBeVisible();
    expect(api.setRole).not.toHaveBeenCalled();
  });

  it("sends nothing after the page has stopped waiting for a slow check", async () => {
    const api = access();
    const form = await panel(api);
    let answer;
    api.load.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    ask(form, { member: BEN.id, role: "advisor", scope: "chapter" });
    vi.useFakeTimers();
    confirmChange();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't check what is saved now, so nothing was saved. Try again.");
    await act(async () => { answer(workspace()); await vi.advanceTimersByTimeAsync(1); });
    expect(api.setRole).not.toHaveBeenCalled();
  });

  it("does not know whether it was saved once the change itself was sent", async () => {
    const api = access();
    const form = await panel(api);
    api.setRole.mockImplementationOnce(() => new Promise(() => {}));
    ask(form, { member: BEN.id, role: "advisor", scope: "chapter" });
    vi.useFakeTimers();
    confirmChange();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    expect(api.setRole).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't confirm whether this change was saved.");
  });
});

describe("the Admin's staff roster", () => {
const LONG = "Fictional Maximiliana Montserrat-Oyarzábal de la Vega";
async function roster({ roles = [], role, lang = "en", api = {} }) {
    const person = { userId: "30000000-0000-4000-8000-000000cccccc", fullName: LONG, initials: "FM", memberSince: 2019, chapterName: "Juniper", roles };
    const calls = { loadDesk: vi.fn().mockResolvedValue(fallbackData.adminDesk), grantRole: vi.fn(async () => ({ granted: true })), revokeRole: vi.fn(async () => ({ revoked: true })), searchMembers: vi.fn(async () => [person]),
      listChapterUnits: vi.fn(async () => [{ id: "u", chapterId: "c", chapterName: "Juniper", name: "South Unit" }]), ...api };
    render(<LanguageProvider lang={lang}><AdminView data={{ member: { initials: "AR", chapterName: "Juniper", organizationRoles: ["admin"] } }} api={calls} onNotice={vi.fn()} /></LanguageProvider>);
    await waitFor(() => expect(document.getElementById("admin-access")).not.toBeNull());
    const card = within(document.getElementById("admin-access"));
    fireEvent.change(await card.findByRole("searchbox"), { target: { value: "Fictional" } });
    fireEvent.submit(card.getByRole("searchbox").closest("form"));
    await card.findByText(LONG);
    fireEvent.change(card.getByRole("option", { name: lang === "es" ? "Elige un rol" : "Choose a role" }).closest("select"), { target: { value: role } });
    if (role === "steward") {
      fireEvent.change((await card.findByRole("option", { name: "Juniper" })).closest("select"), { target: { value: "c" } });
      fireEvent.change(card.getByRole("option", { name: "South Unit" }).closest("select"), { target: { value: "u" } });
    }
    return { card, calls, press: () => { fireEvent.click(card.getAllByRole("button").find((button) => button.classList.contains("xus-btn--go") && button.getAttribute("aria-label")?.includes(LONG))); return screen.getByRole("dialog"); } };
  }
  it("does not call a removal without an answer refused, and names the role holder once in the question", async () => {
    const revokeRole = vi.fn().mockRejectedValue(new DOMException("Request timed out", "TimeoutError"));
    const { card } = await roster({ role: "admin", api: { revokeRole } });
    const remove = (await screen.findAllByRole("button", { name: /^Remove .*Avery Nguyen/ }))[0];
    fireEvent.click(remove);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { level: 2 }).textContent).toMatch(/Avery Nguyen/);
    expect(within(dialog).getByRole("heading", { level: 2 }).textContent).not.toMatch(/Worker ID/);
    expect(dialog.textContent.match(/Worker ID ending/gu)).toHaveLength(1);
    confirmChange();
    expect(await card.findByRole("alert")).toHaveTextContent(/^We couldn't confirm whether Advisor was removed from Avery Nguyen/);
    expect(revokeRole).toHaveBeenCalledExactlyOnceWith("staff-an", "advisor");
  });

  it.each([
    [["steward"], `Assign ${LONG} to the unit South Unit?`, true],
    [[], `Give ${LONG} the Committee role?`, false],
  ])("asks about the unit only for a Steward (%j)", async (roles, title, replaces) => {
    const { press } = await roster({ roles, role: "steward" });
    const dialog = press();
    expect(within(dialog).getByRole("heading", { name: title })).toBeVisible();
    expect(dialog.textContent.includes("this replaces the unit they cover there now")).toBe(replaces);
    expect(dialog.textContent.match(/Worker ID ending/gu)).toHaveLength(1);
  });
});
