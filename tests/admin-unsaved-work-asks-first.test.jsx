// UX-UNIONGROUND-ADMIN-UNSAVED-WORK-IS-LOST-WITHOUT-A-QUESTION-20261224
// (#15804): a typed setting or name, an open member record and a chosen import
// file ask before they are lost, and nothing is asked when nothing changed.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdminSecurityConfiguration } from "../src/components/AdminSecurityConfiguration.jsx";
import { SAVE_WAIT_LIMIT_MS, useLeaveGuard } from "../src/components/useLeaveGuard.jsx";
import { MemberOperations } from "../src/features/memberOperations/MemberOperations.jsx";
import { EvidenceUploadPracticeContext } from "../src/lib/evidenceUploadPractice.js";
import { catalogue } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { agreeToSignOut, allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";

const reload = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const question = (lang = "en") => screen.queryByRole("dialog", { name: lang === "es" ? /^¿Descartar los cambios sin guardar de .+\?$/u : /^Discard unsaved changes to .+\?$/u });
const press = (name) => fireEvent.click(within(question(name === "Cancelar" || name === catalogue.es["leave.discard"] ? "es" : "en")).getByRole("button", { name }));

function leaveBy({ path = "/m/admin", ...options } = {}) {
  const retry = vi.fn();
  let allowed;
  act(() => { allowed = allowWorkspaceNavigation(path, { ...options, retry }); });
  return { allowed, retry };
}

function expectNothingAsked() {
  expect(leaveBy().allowed).toBe(true);
  expect(reload()).toBe(true);
  expect(question()).toBeNull();
}

// Every way out: a link or Back, a change of hat or chapter, Sign out, a reload.
async function expectAsked(name, lang = "en") {
  const t = catalogue[lang];
  const first = leaveBy();
  expect(first.allowed).toBe(false);
  expect(question(lang)).toHaveTextContent(name);
  press(lang === "es" ? "Cancelar" : "Cancel");
  expect(question(lang)).toBeNull();
  expect(first.retry).not.toHaveBeenCalled();
  expect(reload()).toBe(false);
  let left;
  act(() => { left = agreeToSignOut(); });
  press(lang === "es" ? "Cancelar" : "Cancel");
  await expect(left).resolves.toBe(false);
  const second = leaveBy({ scopeChange: true });
  press(t["leave.discard"]);
  await waitFor(() => expect(second.retry).toHaveBeenCalledTimes(1));
}

const setting = (value, updatedAt) => ({ key: "security.session_window_days", kind: "integer", label: "Session window", description: "Days.", value, defaultValue: 30, minimum: 1, maximum: 90, updatedAt });
const configuration = (value = 30, updatedAt = "v1") => ({ labelKeys: ["nav.home"], labelOverrides: {}, settings: [setting(value, updatedAt)] });

function renderSettings(lang = "en", api = {}, onNotice = vi.fn()) {
  const view = (current) => <LanguageProvider lang={lang}><AdminSecurityConfiguration configuration={current} failedLoginInbox={null} api={api} reload={vi.fn()} onNotice={onNotice} /></LanguageProvider>;
  const { rerender } = render(view(configuration()));
  return { field: () => document.querySelector('[data-setting-key="security.session_window_days"] input'), show: (current) => rerender(view(current)) };
}

describe("settings and names", () => {
  it.each(["en", "es"])("asks before a typed setting is lost, and not once it is typed back (%s)", async (lang) => {
    const { field } = renderSettings(lang);
    expectNothingAsked();
    fireEvent.change(field(), { target: { value: "45" } });
    await expectAsked(catalogue[lang]["admin.config.title"], lang);
    expect(field()).toHaveValue(45);
    fireEvent.change(field(), { target: { value: "30" } });
    expectNothingAsked();
  });

  // Back closing Compass on a phone, or the menu row of the page itself.
  it("asks nothing for a move that stays on the page, but asks for a change of hat there", () => {
    window.history.replaceState({}, "", "/m/admin/configuration");
    const { field } = renderSettings();
    fireEvent.change(field(), { target: { value: "45" } });
    expect(leaveBy({ path: "/m/admin/configuration?demo=1" }).allowed).toBe(true);
    expect(question()).toBeNull();
    expect(leaveBy({ path: "/m/admin/configuration", scopeChange: true }).allowed).toBe(false);
    window.history.replaceState({}, "", "/m");
  });

  it("asks nothing after the setting was saved, before the page has read it again", async () => {
    const { field } = renderSettings("en", { setOrganizationSetting: vi.fn().mockResolvedValue({ value: 45, updatedAt: "v2" }) });
    fireEvent.change(field(), { target: { value: "45" } });
    fireEvent.click(document.querySelector("[data-setting-save]"));
    await screen.findByTestId("admin-setting-confirmed");
    expectNothingAsked();
  });

  it("still asks after a save that failed", async () => {
    const { field } = renderSettings("en", { setOrganizationSetting: vi.fn().mockRejectedValue(new Error("Failed to fetch")) });
    fireEvent.change(field(), { target: { value: "45" } });
    fireEvent.click(document.querySelector("[data-setting-save]"));
    await screen.findByTestId("admin-setting-failed");
    await expectAsked("Feature switches & limits");
  });

  it("waits while the setting is being saved, also at Sign out, and lets the next press through once it is", async () => {
    let answer;
    const onNotice = vi.fn();
    const { field } = renderSettings("en", { setOrganizationSetting: vi.fn(() => new Promise((resolve) => { answer = resolve; })) }, onNotice);
    fireEvent.change(field(), { target: { value: "45" } });
    fireEvent.click(document.querySelector("[data-setting-save]"));
    expect(leaveBy().allowed).toBe(false);
    let left;
    act(() => { left = agreeToSignOut(); });
    await expect(left).resolves.toBe(false);
    expect(question()).toBeNull();
    expect(onNotice.mock.calls).toEqual(Array(2).fill(["“Feature switches & limits” is still being saved. It stays open until there is an answer."]));
    expect(reload()).toBe(false);
    // Nobody is held without an end: after a minute the page asks instead.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + SAVE_WAIT_LIMIT_MS + 1);
    expect(leaveBy().allowed).toBe(false);
    press("Cancel");
    clock.mockRestore();
    await act(async () => { answer({ value: 45, updatedAt: "v2" }); });
    await screen.findByTestId("admin-setting-confirmed");
    expectNothingAsked();
  });

  it("asks once when a setting and a name are both unsaved", () => {
    const { field } = renderSettings();
    fireEvent.change(field(), { target: { value: "45" } });
    fireEvent.change(document.querySelector('[data-label-key="nav.home"] input'), { target: { value: "Start" } });
    expect(leaveBy().allowed).toBe(false);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(question()).toHaveTextContent(catalogue.en["admin.config.title"]);
    expect(question()).toHaveTextContent(catalogue.en["admin.labels.title"]);
  });
});

const actor = { userId: "11111111-1111-4111-8111-111111111111", selectedOrganizationId: "22222222-2222-4222-8222-222222222222", membershipStatus: "active", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true };
const person = (id, fullName) => ({ userId: `${id}3333333-3333-4333-8333-333333333333`, fullName, initials: "AB", chapterId: "bos", chapterName: "Boston", version: 2, profile: { department: "Nursing" } });
const workspace = { state: "ready", organizationId: actor.selectedOrganizationId, deliveryConfigured: false, directory: { items: [person("3", "Avery Brooks"), person("4", "Noor Haddad")], nextCursor: null }, campaigns: [], imports: [] };

function renderOperations({ lang = "en", practice = false, stage = null, profile = null } = {}) {
  const personOf = (args) => workspace.directory.items.find((item) => Object.values(args ?? {}).includes(item.userId));
  const client = { rpc: vi.fn(async (name, args) => (stage && /import/u.test(name) ? stage() : (profile && personOf(args) && profile(personOf(args))) || {
    data: name === "get_member_operations_workspace" ? workspace
      : workspace.directory.items.find((item) => Object.values(args ?? {}).includes(item.userId)) ?? { updated: true },
    error: null,
  })) };
  render(<LanguageProvider lang={lang}><EvidenceUploadPracticeContext.Provider value={practice ? {} : null}><MemberOperations actor={actor} client={client} onNotice={vi.fn()} /></EvidenceUploadPracticeContext.Provider></LanguageProvider>);
  return client;
}

describe("a member record", () => {
  it("asks before a changed record is left, by a link or by choosing another person", async () => {
    renderOperations();
    fireEvent.click(await screen.findByRole("button", { name: /Avery Brooks/u }));
    const department = await screen.findByLabelText("Department", { selector: "form input[type=text]" });
    expectNothingAsked();
    fireEvent.change(department, { target: { value: "Pharmacy" } });
    await expectAsked("Avery Brooks");
    const other = screen.getByRole("button", { name: /Noor Haddad/u });
    fireEvent.click(other);
    press("Cancel");
    expect(department).toHaveValue("Pharmacy");
    fireEvent.click(other);
    press("Discard changes");
    expect(await screen.findByRole("heading", { name: "Noor Haddad" })).toBeVisible();
    expectNothingAsked();
  });
});

describe("a yes about one record", () => {
  function Elsewhere() {
    return useLeaveGuard({ atRisk: true, name: "Night shifts" }).question;
  }

  it("covers no other unsaved work, also while the next record is still loading", async () => {
    let load;
    renderOperations({ profile: (item) => item.fullName === "Noor Haddad" ? new Promise((resolve) => { load = () => resolve({ data: item, error: null }); }) : null });
    render(<LanguageProvider lang="en"><Elsewhere /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /Avery Brooks/u }));
    fireEvent.change(await screen.findByLabelText("Department", { selector: "form input[type=text]" }), { target: { value: "Pharmacy" } });
    fireEvent.click(screen.getByRole("button", { name: /Noor Haddad/u }));
    expect(question()).not.toHaveTextContent("Night shifts");
    press("Discard changes");
    await waitFor(() => expect(load).toBeTypeOf("function"));
    expect(leaveBy().allowed).toBe(false);
    expect(question()).toHaveTextContent("Night shifts");
    press("Cancel");
    await act(async () => { load(); });
    expect(leaveBy().allowed).toBe(false);
    expect(question()).toHaveTextContent("Night shifts");
  });
});

describe("a chosen import file", () => {
  async function choose(options) {
    renderOperations(options);
    fireEvent.click(await screen.findByRole("button", { name: catalogue[options?.lang ?? "en"]["memberOperations.tab.imports"] }));
    expectNothingAsked();
    const file = new File(["email,department\navery@example.test,Nursing"], "members.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => "email,department\navery@example.test,Nursing" });
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [file] } });
    await waitFor(() => expect(document.querySelector(".member-operations-mapping")).not.toBeNull());
  }

  it.each(["en", "es"])("asks before the file and its matched columns are lost (%s)", async (lang) => {
    await choose({ lang });
    await expectAsked("members.csv", lang);
    // Another tab of the page would drop a file that was not uploaded yet.
    act(() => { expect(allowWorkspaceNavigation("/m/admin/member-operations/welcome")).toBe(false); });
    expect(question(lang)).toHaveTextContent(catalogue[lang]["memberOperations.imports.leaveFile"]);
    expect(question(lang)).not.toHaveTextContent(catalogue[lang]["leave.effect"]);
  });

  it("asks about a started upload from another tab of the page too", async () => {
    await choose({ stage: async () => { throw new TypeError("Failed to fetch"); } });
    fireEvent.submit(document.querySelector(".member-operations-import"));
    await screen.findByRole("button", { name: catalogue.en["memberOperations.imports.stageRetry"] });
    // The tabs keep it, so they do not ask.
    expect(leaveBy({ path: "/m/admin/member-operations/directory" }).allowed).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: catalogue.en["memberOperations.tab.directory"] }));
    await screen.findByRole("button", { name: /Avery Brooks/u });
    await expectAsked("members.csv");
  });

  it("asks nothing in practice, where no file is ever uploaded", async () => {
    await choose({ practice: true });
    expectNothingAsked();
  });
});
