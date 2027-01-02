import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { UnitSettingsPanel } from "../src/features/chapterAccess/UnitSettingsPanel.jsx";
import { expectHeldWriteFocus, expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";

const units = [{ id: "a", name: "North" }, { id: "b", name: "South" }];
const workspace = (unitId = null, canSetChapter = false) => ({
  actorId: "actor", chapterId: "chapter", units, unitId, canSetChapter, allowed: { forms: true },
  defaults: { workload: [], forms: ["grievance", "fmla_self"], templates: [], capabilities: {} },
  effective: {}, overrides: {}, chapterVersion: 2, unitVersion: 4, audit: [],
});

describe.each([false, true])("custom form names in Spanish (unit: %s)", (unitMode) => {
  it.each(["", "   ", null, undefined])("uses distinct English names when Spanish is %j", async (labelEs) => {
    const api = { loadEditor: vi.fn(async (_chapter, unit) => ({
      ...workspace(unit, !unitMode),
      defaults: { workload: [], forms: ["shift_survey", "overtime_survey"], templates: [], capabilities: {} },
      formChoices: [
        { key: "shift_survey", labelEn: "Shift survey", labelEs },
        { key: "overtime_survey", labelEn: "Overtime survey", labelEs },
      ],
    })) };
    render(<LanguageProvider lang="es"><UnitSettingsPanel api={api} chapterId="chapter" /></LanguageProvider>);
    if (unitMode) fireEvent.change(await screen.findByLabelText("Ajustes para"), { target: { value: "a" } });
    const group = await screen.findByRole("group", { name: "Formularios" });
    expect(within(group).getByRole("checkbox", { name: "Shift survey" })).toBeInTheDocument();
    expect(within(group).getByRole("checkbox", { name: "Overtime survey" })).toBeInTheDocument();
  });
});

const settingsCopy = {
  en: {
    group: "Workload categories", field: "Category name", shown: "Shown", save: "Save",
    required: "Enter a category name.", forbidden: "Remove angle brackets or control characters from the category name.",
    hidden: "Keep at least one workload category visible.",
    unconfirmed: "Unit settings could not be confirmed. Your changes are still here. Try saving again.",
    conflict: "These settings changed since you opened them. Reloading will discard your unsaved changes.",
    access: "Settings or access may have changed. Reload before saving again.",
    reload: "Reload unit settings",
  },
  es: {
    group: "Categorías de carga de trabajo", field: "Nombre de categoría", shown: "Visible", save: "Guardar",
    required: "Escribe un nombre para la categoría.", forbidden: "Quita los signos < y > o los caracteres de control del nombre de la categoría.",
    hidden: "Deja visible al menos una categoría de carga de trabajo.",
    unconfirmed: "No se pudieron confirmar los ajustes de la unidad. Tus cambios siguen aquí. Intenta guardar de nuevo.",
    conflict: "Estos ajustes cambiaron desde que los abriste. Si los vuelves a cargar, se perderán los cambios sin guardar.",
    access: "Puede que los ajustes o tu acceso hayan cambiado. Recarga antes de guardar de nuevo.",
    reload: "Volver a cargar los ajustes de la unidad",
  },
};

describe.each(["en", "es"])("unit settings save refusals (%s)", (lang) => {
  const copy = settingsCopy[lang];

  async function mount() {
    const current = workspace(null, true);
    current.defaults.workload = [{ key: "cases", label: "Issues", visible: true }];
    const api = { loadEditor: vi.fn().mockResolvedValue(current), saveChapter: vi.fn().mockResolvedValue(current) };
    render(<LanguageProvider lang={lang}><UnitSettingsPanel api={api} chapterId="chapter" /></LanguageProvider>);
    const group = await screen.findByRole("group", { name: copy.group });
    const field = within(group).getByRole("textbox", { name: copy.field });
    return { api, group, field, save: screen.getByRole("button", { name: copy.save }) };
  }

  it.each([["", "required"], ["Case <notes>", "forbidden"]])("keeps a refused name (%j)", async (label, reason) => {
    const { api, group, field, save } = await mount();
    fireEvent.change(field, { target: { value: label } });
    save.focus();
    fireEvent.click(save);
    expect(within(group).getByRole("alert")).toHaveTextContent(copy[reason]);
    expect(within(group).getByText(copy.group)).toHaveFocus();
    expect(field).toHaveAccessibleDescription(copy[reason]);
    expect(field).toHaveValue(label);
    expect(api.saveChapter).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "New category" } });
    fireEvent.click(save);
    expect(api.saveChapter).toHaveBeenCalledWith("chapter", { workload: [{ key: "cases", label: "New category", visible: true }] }, { forms: true }, 2, "actor");
    expect(within(group).queryByRole("alert")).toBeNull();
    await screen.findByRole("status");
  });

  it("keeps a refused visibility change", async () => {
    const { api, group, save } = await mount();
    const shown = within(group).getByRole("checkbox", { name: copy.shown });
    fireEvent.click(shown);
    save.focus();
    fireEvent.click(save);
    expect(within(group).getByRole("alert")).toHaveTextContent(copy.hidden);
    expect(within(group).getByText(copy.group)).toHaveFocus();
    expect(shown).not.toBeChecked();
    expect(api.saveChapter).not.toHaveBeenCalled();
  });

  it("keeps a draft after a network failure and retries the same save", async () => {
    const { api, field, save } = await mount();
    api.saveChapter.mockRejectedValueOnce(new TypeError("Network request failed"));
    fireEvent.change(field, { target: { value: "New category" } });
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.unconfirmed);
    expect(screen.queryByRole("button", { name: copy.reload })).toBeNull();
    expect(field).toHaveValue("New category");
    fireEvent.click(save);
    expect(api.saveChapter.mock.calls[1]).toEqual(api.saveChapter.mock.calls[0]);
    expect(api.loadEditor).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it.each([["PT409", "conflict"], ["42501", "access"]])("keeps a draft after a %s refusal until the person reloads", async (code, reason) => {
    const { api, field, save } = await mount();
    api.saveChapter.mockRejectedValueOnce(Object.assign(new Error("Settings refused"), { code }));
    fireEvent.change(field, { target: { value: "New category" } });
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(copy[reason]);
    expect(field).toHaveValue("New category");
    expect(api.loadEditor).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: copy.reload }));
    expect(api.loadEditor).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("textbox", { name: copy.field })).toHaveValue("Issues");
  });
});

describe("unit settings editor", () => {
  it.each([
    ["en", "Nov 23, 2026, 7:30 PM EST", "Jul 12, 2026, 7:30 PM EDT", "Settings saved", "Time unavailable"],
    ["es", "23 nov 2026, 7:30 p. m. EST", "12 jul 2026, 7:30 p. m. EDT", "Ajustes guardados", "Hora no disponible"],
  ])("shows one zone label and explains missing timestamps (%s)", async (lang, winter, summer, saved, unavailable) => {
    const audit = [
      { id: "winter", unit_name: "North", created_at: "2026-11-24T00:30:45Z" },
      { id: "summer", unit_name: "North", created_at: "2026-07-12T23:30:45Z" },
      { id: "missing", unit_name: "North", created_at: null },
    ];
    const api = { loadEditor: vi.fn().mockResolvedValue({ ...workspace(), audit }) };
    render(<LanguageProvider lang={lang}><UnitSettingsPanel api={api} chapterId="chapter" /></LanguageProvider>);
    expect(await screen.findByText(`North · ${winter} · ${saved}`)).toBeInTheDocument();
    expect(screen.getByText(`North · ${summer} · ${saved}`)).toBeInTheDocument();
    expect(screen.getByText(`North · ${unavailable} · ${saved}`)).toBeInTheDocument();
  });

  it.each([["en", "Settings for", "South", "Forms", "Use campaign settings", "Save"], ["es", "Ajustes para", "South", "Formularios", "Usar los ajustes de la campaña", "Guardar"]])("asks a steward of several units, then saves only the selected unit (%s)", async (lang, label, south, forms, inherit, save) => {
    const api = { loadEditor: vi.fn().mockImplementation(async (_chapter, unit) => workspace(unit)), saveUnit: vi.fn().mockResolvedValue(workspace("b")) };
    render(<LanguageProvider lang={lang}><UnitSettingsPanel api={api} chapterId="chapter" /></LanguageProvider>);
    const select = await screen.findByLabelText(label);
    expect(select.value).toBe("");
    expect(screen.queryByRole("button", { name: save })).toBeNull();
    fireEvent.change(select, { target: { value: "b" } });
    const group = await screen.findByRole("group", { name: forms });
    expect(screen.getByLabelText(label).selectedOptions[0].textContent).toBe(south);
    fireEvent.click(within(group).getByLabelText(inherit));
    const choices = within(group).getAllByRole("checkbox");
    fireEvent.click(choices[1]); fireEvent.click(choices[2]);
    fireEvent.click(screen.getByRole("button", { name: save }));
    await waitFor(() => expect(api.saveUnit).toHaveBeenCalledWith("chapter", "b", { forms: [] }, 4, "actor"));
    expect(api.loadEditor).toHaveBeenCalledWith("chapter", "b");
  });
  it("keeps delegation out of the unit steward's form and disables undelegated groups", async () => {
    const api = { loadEditor: vi.fn().mockResolvedValue(workspace("a")), saveUnit: vi.fn() };
    render(<LanguageProvider lang="en"><UnitSettingsPanel api={api} chapterId="chapter" /></LanguageProvider>);
    fireEvent.change(await screen.findByLabelText("Settings for"), { target: { value: "a" } });
    await screen.findByRole("group", { name: "Officer permissions" });
    expect(screen.queryByLabelText("Allow unit committee members to customize these settings")).toBeNull();
    const inherited = within(screen.getByRole("group", { name: "Officer permissions" })).getByLabelText("Use campaign settings");
    expect(inherited.disabled).toBe(true);
  });
  it("discards a previous chapter's late reply", async () => {
    let release;
    const first = new Promise((resolve) => { release = resolve; });
    const api = { loadEditor: vi.fn().mockImplementation((chapter) => chapter === "old" ? first : Promise.resolve({ ...workspace(), units: [{ id: "new", name: "New unit" }] })) };
    const { rerender } = render(<LanguageProvider lang="en"><UnitSettingsPanel api={api} chapterId="old" /></LanguageProvider>);
    rerender(<LanguageProvider lang="en"><UnitSettingsPanel api={api} chapterId="new" /></LanguageProvider>);
    await screen.findByRole("option", { name: "New unit" });
    release(workspace());
    await waitFor(() => expect(screen.queryByRole("option", { name: "North" })).toBeNull());
  });
});

// Record 8435: Save keeps focus while a unit's settings are saved, and a second
// activation in the same tick sends no second save for that unit.
describe("unit settings save while it runs", () => {
  const mountUnit = async () => {
    const api = { loadEditor: vi.fn().mockImplementation(async (_chapter, unit) => workspace(unit)), saveUnit: vi.fn(async () => workspace("b")) };
    render(<LanguageProvider lang="en"><UnitSettingsPanel api={api} chapterId="chapter" /></LanguageProvider>);
    fireEvent.change(await screen.findByLabelText("Settings for"), { target: { value: "b" } });
    const group = await screen.findByRole("group", { name: "Forms" });
    fireEvent.click(within(group).getByLabelText("Use campaign settings"));
    return api;
  };

  it("keeps Save focused while the unit's settings are saved, and saves them once", async () => {
    const api = await mountUnit();
    await expectHeldWriteFocus(api.saveUnit, screen.getByRole("button", { name: "Save" }));
    expect(api.saveUnit).toHaveBeenCalledTimes(1);
  });

  it("saves a unit's settings once when Save is activated twice in one tick", async () => {
    const api = await mountUnit();
    const save = screen.getByRole("button", { name: "Save" });
    await expectOneWriteFromOneTick(api.saveUnit, [() => fireEvent.click(save), () => fireEvent.click(save)]);
  });
});

describe.each([
  ["en", { group: "Workload categories", first: "Move Issues up", second: "Move Calls up", reason: "This category is already first.", editing: "Settings for", inherited: "This unit uses the campaign’s settings. Untick “Use campaign settings” to change them here." }],
  ["es", { group: "Categorías de carga de trabajo", first: "Subir Issues", second: "Subir Calls", reason: "Esta categoría ya es la primera.", editing: "Ajustes para", inherited: "Esta unidad usa los ajustes de la campaña. Desmarca «Usar los ajustes de la campaña» para cambiarlos aquí." }],
])("workload category order says why Move up is blocked (%s)", (lang, copy) => {
  const categories = [{ key: "cases", label: "Issues", visible: true }, { key: "calls", label: "Calls", visible: true }];

  it("names the first category's reason and still moves the second", async () => {
    const current = workspace(null, true);
    current.defaults.workload = categories;
    const api = { loadEditor: vi.fn().mockResolvedValue(current), saveChapter: vi.fn().mockResolvedValue(current) };
    render(<LanguageProvider lang={lang}><UnitSettingsPanel api={api} chapterId="chapter" /></LanguageProvider>);
    const group = await screen.findByRole("group", { name: copy.group });
    const first = within(group).getByRole("button", { name: copy.first });
    expect(first).toHaveAttribute("aria-disabled", "true");
    expect(first).toHaveAccessibleDescription(copy.reason);
    fireEvent.click(first);
    expect(within(group).getAllByRole("textbox").map((field) => field.value)).toEqual(["Issues", "Calls"]);
    const second = within(group).getByRole("button", { name: copy.second });
    expect(second).not.toHaveAttribute("aria-disabled");
    fireEvent.click(second);
    expect(within(group).getAllByRole("textbox").map((field) => field.value)).toEqual(["Calls", "Issues"]);
  });

  it("says a unit on the chapter's settings must stop inheriting before its categories change", async () => {
    const api = { loadEditor: vi.fn().mockImplementation(async (_chapter, unit) => ({
      ...workspace(unit), allowed: { workload: true },
      defaults: { workload: categories, forms: [], templates: [], capabilities: {} },
    })) };
    render(<LanguageProvider lang={lang}><UnitSettingsPanel api={api} chapterId="chapter" /></LanguageProvider>);
    fireEvent.change(await screen.findByLabelText(copy.editing), { target: { value: "a" } });
    const group = await screen.findByRole("group", { name: copy.group });
    expect(within(group).getByText(copy.inherited)).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: copy.second })).toBeDisabled();
    expect(within(group).getByRole("button", { name: copy.first })).not.toHaveAccessibleDescription(copy.reason);
  });
});
