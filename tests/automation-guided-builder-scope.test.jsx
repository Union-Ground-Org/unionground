import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AutomationGuidedBuilder } from "../src/features/automation/AutomationGuidedBuilder.jsx";
import { AUTOMATION_ACTION_METADATA, AUTOMATION_TRIGGER_METADATA } from "../src/features/automation/capabilities.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { createAutomationApi } from "../src/lib/mi1AutomationWiring.js";
import { automationStrings as englishAutomation } from "../src/lib/i18n/locales/en/automation.js";
import { automationStrings as spanishAutomation } from "../src/lib/i18n/locales/es/automation.js";

const organizationId = "50900000-0000-4000-8000-000000000108";
const chapterId = "chapter-a";
const personId = "50900000-0000-4000-8000-000000000111";
// A non-approver author: a steward with MFA satisfied and no approval role.
const session = {
  authenticated: true, selectedOrganizationId: organizationId, mfaSatisfied: true,
  role: "steward", selectedHat: "steward", organizationRoles: ["steward"],
  membershipStatus: "active", organizationStatus: "active", canApprove: false,
};
const capabilities = {
  schemaVersion: 2, triggers: AUTOMATION_TRIGGER_METADATA.map((item) => item.id),
  actions: AUTOMATION_ACTION_METADATA.map((item) => item.id),
  cadences: ["hourly", "daily", "weekly"], maxThresholdDays: 90,
};
const scopeOptions = () => ({
  ok: true,
  data: {
    chapters: { rows: [{ id: chapterId, label: "Chapter one" }], total: 1, page: 1, pageSize: 6 },
    assignees: { rows: [{ id: personId, label: "Eligible staff" }], total: 1, page: 1, pageSize: 6 },
    recipients: { rows: [{ id: personId, label: "Eligible staff" }], total: 1, page: 1, pageSize: 6 },
  },
});

function Harness({ actionKind = "create_standard_task", lang = "en", triggerKind = "overdue_task", onSave, scopeApi }) {
  const [draft, setDraft] = useState({
    schemaVersion: 2, name: "", triggerKind, thresholdDays: "1",
    cadence: "daily", taskPriority: "medium", conditions: {}, actionKind, actionConfig: {},
  });
  // Stable identity: the builder refetches scope whenever `api` changes.
  const [stableApi] = useState(() => scopeApi ?? { getScopeOptions: vi.fn().mockImplementation(scopeOptions) });
  return <LanguageProvider lang={lang}>
    <AutomationGuidedBuilder draft={draft} setDraft={setDraft} capabilities={capabilities}
      api={stableApi} session={session} busy={false} onSave={() => onSave(draft)} onCancel={() => {}} />
  </LanguageProvider>;
}

async function finishBuilder({ personField }) {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Steward weekly sweep" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  const chapter = await screen.findByLabelText("Campaign / task board");
  await waitFor(() => expect(chapter).not.toBeDisabled());
  // The steward's one authorized chapter is offered as a real option.
  expect(within(chapter).getByRole("option", { name: "Chapter one" })).toBeInTheDocument();
  fireEvent.change(chapter, { target: { value: chapterId } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  if (personField) {
    const field = await screen.findByLabelText(personField);
    await waitFor(() => expect(field).not.toBeDisabled());
    fireEvent.change(field, { target: { value: personField === "Raise priority to" ? "high" : personId } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
}

describe("guided builder scope for a non-approver author", () => {
  it.each([
    ["en", "Name", "Continue", "Campaign / task board", "multi-factor authentication required", "Complete two-step verification to load these choices."],
    ["es", "Nombre", "Continuar", "Campaña / tablero de tareas", "automation author role required", "Esta sesión no tiene acceso a estas opciones."],
  ])("explains a confirmed chapter read refusal in %s", async (lang, name, next, label, message, notice) => {
    const scopeApi = createAutomationApi({ rpc: async () => ({ error: { code: "42501", message } }) });
    render(<Harness lang={lang} onSave={vi.fn()} scopeApi={scopeApi} />);
    fireEvent.change(screen.getByLabelText(name), { target: { value: "Weekly sweep" } });
    fireEvent.click(screen.getByRole("button", { name: next }));
    expect(await screen.findByText(notice)).toHaveAttribute("aria-live", "polite");
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.queryByRole("option", { name: "Chapter one" })).not.toBeInTheDocument();
  });

  it("keeps an unconfirmed people read distinct from a refusal", async () => {
    const scopeApi = createAutomationApi({ rpc: async (_, { p_search }) => {
      if (p_search === "Fail the next read") throw new TypeError("Failed to fetch");
      return { data: { organizationId, ...scopeOptions().data } };
    } });
    render(<Harness actionKind="assign_task" onSave={vi.fn()} scopeApi={scopeApi} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Weekly sweep" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByLabelText("Campaign / task board")).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByLabelText("Assign to")).not.toBeDisabled());
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Fail the next read" } });
    expect(await screen.findByText("People choices couldn’t be loaded. Your draft is still here.")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByLabelText("Assign to")).toBeDisabled();
    expect(screen.queryByRole("option", { name: "Eligible staff" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Weekly sweep" })).toBeInTheDocument();
  });

  it.each([
    ["create_standard_task", null],
    ["assign_task", "Assign to"],
    ["raise_task_priority", "Raise priority to"],
    ["notify_in_app", "Notify in the app"],
  ])("saves a %s draft scoped to the author's only authorized campaign", async (actionKind, personField) => {
    const onSave = vi.fn();
    render(<Harness actionKind={actionKind} onSave={onSave} />);
    await finishBuilder({ personField });
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved.conditions).toEqual({ chapterId });
    expect(saved).toMatchObject({ actionKind, triggerKind: "overdue_task", schemaVersion: 2 });
  });

  it("asks the scope picker with the non-approver session, not an approval role", async () => {
    const onSave = vi.fn();
    const getScopeOptions = vi.fn().mockImplementation(scopeOptions);
    const stableApi = { getScopeOptions };
    function ScopedHarness() {
      const [draft, setDraft] = useState({
        schemaVersion: 2, name: "", triggerKind: "overdue_task", thresholdDays: "1",
        cadence: "daily", taskPriority: "medium", conditions: {}, actionKind: "create_standard_task", actionConfig: {},
      });
      return <LanguageProvider lang="en">
        <AutomationGuidedBuilder draft={draft} setDraft={setDraft} capabilities={capabilities}
          api={stableApi} session={session} busy={false} onSave={() => onSave(draft)} onCancel={() => {}} />
      </LanguageProvider>;
    }
    render(<ScopedHarness />);
    await finishBuilder({ personField: null });
    expect(onSave).toHaveBeenCalledTimes(1);
    for (const call of getScopeOptions.mock.calls) expect(call[0]).toBe(session);
  });
});

describe("the guided builder day window", () => {
  const copies = [
    ["en", "Name", "Continue", "Day threshold", "Enter a whole number of days from 0 to 90.",
      "Saving them won’t turn the automation on.", "Save the draft, then preview which items match now."],
    ["es", "Nombre", "Continuar", "Umbral de días", "Ingresa un número entero de días entre 0 y 90.",
      "Guardarlos no pone en marcha la automatización.", "Guarda el borrador y abre la vista previa para ver qué elementos coinciden ahora."],
  ];

  it.each(copies)("states the range and explains out-of-range and fractional days in %s",
    async (lang, name, next, threshold, rule, draftHelp, previewHelp) => {
      const onSave = vi.fn();
      render(<Harness lang={lang} onSave={onSave} />);
      expect(screen.getByText(draftHelp, { exact: false })).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText(name), { target: { value: "Weekly sweep" } });
      fireEvent.click(screen.getByRole("button", { name: next }));
      const days = screen.getByRole("spinbutton", { name: threshold });
      expect(days).toHaveAccessibleDescription(expect.stringContaining(rule));
      expect(days).not.toHaveAttribute("aria-invalid");
      for (const value of ["91", "1.5"]) {
        fireEvent.change(days, { target: { value } });
        fireEvent.click(screen.getByRole("button", { name: next }));
        expect(screen.getByRole("alert")).toHaveTextContent(rule);
        expect(days).toHaveAttribute("aria-invalid", "true");
        expect(days).toHaveFocus();
        expect(days.value).toBe(value);
        expect(onSave).not.toHaveBeenCalled();
      }
      fireEvent.change(days, { target: { value: "90" } });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(days).not.toHaveAttribute("aria-invalid");
      fireEvent.click(screen.getByRole("button", { name: next }));
      await waitFor(() => expect(days).not.toBeInTheDocument());
      fireEvent.click(screen.getByRole("button", { name: next }));
      fireEvent.click(screen.getByRole("button", { name: next }));
      expect(onSave).not.toHaveBeenCalled();
      expect(screen.getByText(previewHelp, { exact: false })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Save draft" : "Guardar borrador" }));
      expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ thresholdDays: "90" }));
    },
  );

  it("names the contact follow-up minimum and keeps zero at the field for correction", () => {
    render(<Harness triggerKind="stale_member_contact" onSave={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Follow up on issues" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const days = screen.getByRole("spinbutton", { name: "Day threshold" });
    const rule = "Enter a whole number of days from 1 to 90.";
    expect(days).toHaveAccessibleDescription(expect.stringContaining(rule));
    fireEvent.change(days, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(days).toHaveValue(0);
    expect(screen.getByRole("alert")).toHaveTextContent(rule);
  });

  it("explains why the window is disabled for a trigger without one", () => {
    render(<Harness triggerKind="blocked_task" onSave={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Follow blocked work" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const days = screen.getByRole("spinbutton", { name: "Day threshold" });
    expect(days).toBeDisabled();
    expect(days).toHaveAccessibleDescription("This trigger does not use a day window.");
  });
});

// #9529: staff read how the day window and the schedule work in plain words.
// "Server UTC instants" was developer wording, and no longer true for every
// trigger (overdue and due-soon days follow the Eastern or case calendar since
// #8876); run times show in the group's zone with a label, not the device's.
describe("the guided builder explains days and times in plain words", () => {
  const developerWords = /UTC|instant|server|servidor|device|dispositivo|revalidat|revalida/i;
  const copies = [
    ["en", "Name", "Continue", "Campaign / task board",
      "How many days ahead or back to look. A record with no date never matches a date-based trigger.",
      "Upcoming triggers look ahead; follow-up looks back; overdue or stale work matches once its due date or last change is at least that many days past. At 0 days, overdue also includes tasks due today. Recorded deadlines may already be overdue.",
      "Meetings count from their recorded start time, not their end or who attended. Upcoming meetings look ahead; follow-up looks back.",
      "Union Ground checks current records on this schedule, not in real time. Run times are shown with their time zone. A planned time is not a delivery guarantee."],
    ["es", "Nombre", "Continuar", "Campaña / tablero de tareas",
      "Cuántos días hacia adelante o hacia atrás se revisan. Un registro sin fecha nunca coincide con un criterio de fecha.",
      "Los criterios próximos miran hacia adelante; el seguimiento mira hacia atrás; el trabajo vencido o sin progreso coincide cuando su fecha límite o su último cambio quedó atrás al menos esa cantidad de días. Con 0 días, lo vencido también incluye las tareas que vencen hoy. Los plazos registrados pueden estar vencidos.",
      "Las reuniones cuentan desde su hora de inicio registrada, no desde su final ni según la asistencia. Las reuniones próximas miran hacia adelante; el seguimiento mira hacia atrás.",
      "Union Ground revisa los registros actuales con esta frecuencia, no en tiempo real. Las horas de ejecución se muestran con su zona horaria. Una hora prevista no garantiza la entrega."],
  ];

  it.each(copies)("for a task trigger in %s", async (lang, name, next, chapterLabel, windowHelp, dayHelp, _eventHelp, cadenceNote) => {
    const { container } = render(<Harness lang={lang} onSave={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(name), { target: { value: "Weekly sweep" } });
    fireEvent.click(screen.getByRole("button", { name: next }));
    expect(screen.getByRole("spinbutton")).toHaveAccessibleDescription(expect.stringContaining(windowHelp));
    expect(screen.getByText(dayHelp)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(developerWords);
    const chapter = await screen.findByLabelText(chapterLabel);
    await waitFor(() => expect(chapter).not.toBeDisabled());
    fireEvent.change(chapter, { target: { value: chapterId } });
    fireEvent.click(screen.getByRole("button", { name: next }));
    fireEvent.click(screen.getByRole("button", { name: next }));
    expect(screen.getByText(cadenceNote)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(developerWords);
    // The summary names the chosen chapter in words while its name is not loaded.
    expect(container).toHaveTextContent(lang === "en" ? "Chosen campaign (access is checked again when you save)" : "Campaña elegida (el acceso se vuelve a comprobar al guardar)");
  });

  it.each(copies)("for an event trigger in %s", (lang, name, next, _chapter, _window, dayHelp, eventHelp) => {
    const { container } = render(<Harness lang={lang} triggerKind="event_upcoming" onSave={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(name), { target: { value: "Event reminders" } });
    fireEvent.click(screen.getByRole("button", { name: next }));
    expect(screen.getByText(eventHelp)).toBeInTheDocument();
    expect(screen.queryByText(dayHelp)).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent(developerWords);
  });

  it.each([["en", englishAutomation], ["es", spanishAutomation]])("in no %s automation line about days or times", (_lang, catalogue) => {
    const keys = ["automation.builder.dayWindowHelp", "automation.builder.eventTimeHelp", "automation.builder.dayWindowUtcHelp",
      "automation.builder.schedulerCadenceNote", "automation.pages.plannedNotRealtime", "automation.builder.selectionNeedsRevalidation",
      "automation.builder.chapterNeedsRevalidation", "automation.builder.personNeedsRevalidation"];
    for (const key of keys) expect(catalogue[key], key).toEqual(expect.any(String));
    expect(Object.entries(catalogue).filter(([, text]) => /UTC instant|instantes UTC|device’s timezone|zona de tu dispositivo/.test(text))).toEqual([]);
    expect(keys.filter((key) => developerWords.test(catalogue[key]))).toEqual([]);
  });

  // #12230 review: a zero-day overdue rule also acts on tasks due today, and
  // preview counts matching records without checking destinations or
  // recipients; access is checked at save and again at run.
  it.each([
    ["en", englishAutomation, /At 0 days, overdue also includes tasks due today\./, /Preview shows how many records match now; it does not check destinations or recipients\./, /checked when you save and again when the automation runs/],
    ["es", spanishAutomation, /Con 0 días, lo vencido también incluye las tareas que vencen hoy\./, /La vista previa muestra cuántos registros coinciden ahora; no comprueba destinos ni destinatarios\./, /se comprueba al guardar y otra vez cuando la automatización se ejecuta/],
  ])("says what a zero-day overdue rule and a preview actually do in %s", (_lang, catalogue, zeroDay, preview, access) => {
    expect(catalogue["automation.builder.dayWindowUtcHelp"]).toMatch(zeroDay);
    expect(catalogue["automation.pages.plannedNotRealtime"]).toMatch(preview);
    expect(catalogue["automation.pages.plannedNotRealtime"]).toMatch(access);
  });
});
