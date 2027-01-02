// #9491 S5: the settings the chapters of a region start from, on the website. Held
// with per-unit settings, so a held or older server shows nothing at all.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GroupSettings } from "../src/features/orgSetup/GroupSettings.jsx";
import { createOrganizationGroupApi } from "../src/features/orgSetup/groupsApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const north = { id: "north", name: "North region", path: "North region" };
const organization = {
  forms: ["grievance", "overtime"], templates: ["call"],
  workload: [{ key: "calls", label: "Calls", visible: true }, { key: "visits", label: "Visits", visible: true }],
};
const answer = (over = {}) => ({
  released: true, groupId: "north", defaults: {}, organization, inherited: organization, inheritedFrom: {},
  formChoices: [{ key: "grievance", labelEn: "Grievance", labelEs: "Asunto" }, { key: "overtime", labelEn: "Overtime", labelEs: "Horas extra" }],
  templateChoices: [{ key: "call", labelEn: "Call a member", labelEs: "Llamar a un miembro" }], ...over,
});
function server(first = {}) {
  let stored = first;
  return {
    settings: vi.fn(async () => answer({ defaults: stored })),
    saveSettings: vi.fn(async ({ defaults }) => { stored = defaults; return answer({ defaults }); }),
  };
}
const mount = (api, lang = "en") => render(<LanguageProvider lang={lang}><GroupSettings api={api} group={north} /></LanguageProvider>);
const failure = (code, message = "refused") => Object.assign(new Error(message), { code });

afterEach(cleanup);

describe("a group's own settings", () => {
  it("says where each setting comes from, and saves one with what was read", async () => {
    const api = server({ templates: ["call"] });
    api.settings.mockResolvedValueOnce(answer({ defaults: { templates: ["call"] }, inheritedFrom: { workload: "National" } }));
    mount(api);
    const section = await screen.findByRole("region", { name: "Settings its campaigns start from" });
    expect([...section.querySelectorAll(".xus-rowmain")].map(row => [row.querySelector("strong").textContent, row.querySelector("span").textContent])).toEqual([
      ["Forms", "Comes from the organization"], ["Task templates", "Set in this group"], ["Workload categories", "Comes from National"]]);
    expect(within(section).getByRole("button", { name: "Stop setting Task templates here" })).toBeVisible();
    expect(within(section).queryByRole("button", { name: "Stop setting Forms here" })).toBeNull();
    fireEvent.click(within(section).getByRole("button", { name: "Change Forms" }));
    const form = screen.getByRole("form", { name: "Change Forms" });
    expect(within(form).getByLabelText("Overtime")).toBeChecked();
    fireEvent.click(within(form).getByLabelText("Overtime"));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Forms saved for North region.")).toBeVisible();
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith({ groupId: "north", defaults: { templates: ["call"], forms: ["grievance"] }, previous: { templates: ["call"] } });
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("stops setting one here, and leaves the others", async () => {
    const api = server({ forms: ["grievance"], templates: [] });
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Stop setting Forms here" }));
    expect(await screen.findByText("Forms is no longer set in North region.")).toBeVisible();
    expect(api.saveSettings).toHaveBeenCalledWith({ groupId: "north", defaults: { templates: [] }, previous: { forms: ["grievance"], templates: [] } });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop setting Forms here" })).toBeNull());
  });

  it("holds a save with no change, an empty category name, and one that hides every category", async () => {
    const api = server({ forms: ["grievance"] });
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Change Forms" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing has changed yet.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Change Workload categories" }));
    const names = () => screen.getAllByLabelText("Category name");
    fireEvent.change(names()[0], { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a category name.")).toBeVisible();
    fireEvent.change(names()[0], { target: { value: "Phone calls" } });
    for (const shown of screen.getAllByLabelText("Shown")) fireEvent.click(shown);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Keep at least one workload category visible.")).toBeVisible();
    expect(api.saveSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByLabelText("Shown")[1]);
    fireEvent.click(screen.getByRole("button", { name: "Move Visits up" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Workload categories saved for North region.");
    expect(api.saveSettings.mock.calls[0][0].defaults).toEqual({ forms: ["grievance"], workload: [{ key: "visits", label: "Visits", visible: true }, { key: "calls", label: "Phone calls", visible: false }] });
  });

  it.each([["PT409", /^Someone else changed these settings\./], ["42501", /^Nothing was saved\./], ["", /^The save could not be confirmed\./]])("keeps the choices after %s and saves over what is stored now", async (code, words) => {
    const api = server({}); mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Change Forms" }));
    fireEvent.click(screen.getByLabelText("Overtime"));
    api.saveSettings.mockRejectedValueOnce(failure(code));
    api.settings.mockResolvedValueOnce(answer({ defaults: { templates: [] } }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(screen.getByLabelText("Overtime")).not.toBeChecked();
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop setting Task templates here" })).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Forms saved for North region.");
    expect(api.saveSettings).toHaveBeenLastCalledWith({ groupId: "north", defaults: { templates: [], forms: ["grievance"] }, previous: { templates: [] } });
  });

  // The organization retired a form and added a category after this group stored its own.
  const outdated = { forms: ["retired", "overtime"], workload: [{ key: "gone", label: "Gone", visible: true }, { key: "visits", label: "Home visits", visible: true }] };
  const current = [{ key: "visits", label: "Home visits", visible: true }, { key: "calls", label: "Calls", visible: true }];

  it("brings the settings that stay up to date with what the organization has now", async () => {
    const api = server(outdated);
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Stop setting Forms here" }));
    await screen.findByText("Forms is no longer set in North region.");
    expect(api.saveSettings).toHaveBeenLastCalledWith({ groupId: "north", defaults: { workload: current }, previous: outdated });
    cleanup();
    const again = server(outdated);
    mount(again);
    fireEvent.click(await screen.findByRole("button", { name: "Change Workload categories" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Workload categories saved for North region.");
    expect(again.saveSettings).toHaveBeenLastCalledWith({ groupId: "north", defaults: { forms: ["overtime"], workload: current }, previous: outdated });
  });

  it("adds what the organization added while a setting was open, and keeps what was typed", async () => {
    const api = server({}); mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Change Workload categories" }));
    fireEvent.change(screen.getAllByLabelText("Category name")[0], { target: { value: "Phone calls" } });
    api.saveSettings.mockRejectedValueOnce(failure("22023"));
    const more = { ...organization, workload: [organization.workload[0], { key: "mail", label: "Mail", visible: true }] };
    api.settings.mockResolvedValue(answer({ organization: more }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getAllByLabelText("Category name").map(field => field.value)).toEqual(["Phone calls", "Mail"]));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Workload categories saved for North region.");
    expect(api.saveSettings.mock.calls.at(-1)[0].defaults).toEqual({ workload: [{ key: "calls", label: "Phone calls", visible: true }, { key: "mail", label: "Mail", visible: true }] });
  });

  it("keeps the choices of an open setting when another one is no longer set here", async () => {
    const api = server({ templates: ["call"] });
    mount(api);
    fireEvent.click(await screen.findByRole("button", { name: "Change Forms" }));
    fireEvent.click(screen.getByLabelText("Overtime"));
    fireEvent.click(screen.getByRole("button", { name: "Stop setting Task templates here" }));
    await screen.findByText("Task templates is no longer set in North region.");
    expect(screen.getByLabelText("Overtime")).not.toBeChecked();
    expect(screen.getByRole("heading", { name: "Settings its campaigns start from" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Forms saved for North region.");
    expect(api.saveSettings).toHaveBeenLastCalledWith({ groupId: "north", defaults: { forms: ["grievance"] }, previous: {} });
  });

  it("leaves out a form the organization retired, and speaks Spanish", async () => {
    const api = server({ forms: ["retired", "overtime"] });
    mount(api, "es");
    expect(await screen.findByText("Definido en este grupo")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Cambiar Formularios" }));
    expect(screen.getByLabelText("Horas extra")).toBeChecked();
    fireEvent.click(screen.getByLabelText("Asunto"));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await screen.findByText("Formularios: guardado para North region.");
    expect(api.saveSettings.mock.calls[0][0].defaults).toEqual({ forms: ["grievance", "overtime"] });
  });

  it("shows nothing while held, on an older server or without access, and offers another try after a failure", async () => {
    for (const settings of [vi.fn().mockResolvedValue(null), ...["PGRST202", "42883", "42501"].map(code => vi.fn().mockRejectedValue(failure(code)))]) {
      const { container, unmount } = mount({ settings });
      await waitFor(() => expect(settings).toHaveBeenCalled());
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
    const api = server(); api.settings.mockRejectedValueOnce(new Error("down"));
    mount(api);
    expect(await screen.findByRole("alert")).toHaveTextContent("The settings of this group could not be read. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("A campaign that sets its own keeps it.");
  });

  it("reads the receipts strictly, and a held or chapterless answer as nothing", async () => {
    const rpc = vi.fn(async () => ({ data: answer(), error: null }));
    const api = createOrganizationGroupApi({ rpc }, "org", "me");
    expect(await api.settings("north")).toEqual(answer());
    expect(rpc).toHaveBeenCalledWith("get_organization_group_settings", { p_selected_hat: "admin", p_expected_organization_id: "org", p_group_id: "north" });
    // 034000 without this lane's read answers the group's own values alone: nothing to choose from, so nothing is shown.
    for (const quiet of [{ released: false }, answer({ organization: null }), { released: true, groupId: "north", defaults: {} }]) {
      rpc.mockResolvedValueOnce({ data: quiet, error: null });
      expect(await api.settings("north")).toBeNull();
    }
    for (const broken of [null, answer({ groupId: "south" }), answer({ defaults: [] }), answer({ inherited: {} }), answer({ formChoices: null })]) {
      rpc.mockResolvedValueOnce({ data: broken, error: null });
      await expect(api.settings("north")).rejects.toThrow("Invalid group settings receipt");
    }
    rpc.mockResolvedValueOnce({ data: { released: true, groupId: "north", defaults: { forms: [] } }, error: null });
    await api.saveSettings({ groupId: "north", defaults: { forms: [] }, previous: {} });
    expect(rpc).toHaveBeenLastCalledWith("set_organization_group_settings", { p_selected_hat: "admin", p_expected_organization_id: "org", p_group_id: "north", p_defaults: { forms: [] }, p_previous: {} });
    rpc.mockResolvedValueOnce({ data: { released: false }, error: null });
    await expect(api.saveSettings({ groupId: "north", defaults: {}, previous: {} })).rejects.toThrow("Invalid group settings receipt");
  });
});
