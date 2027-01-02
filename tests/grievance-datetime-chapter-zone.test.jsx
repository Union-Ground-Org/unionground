import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { CasesView } from "../src/views/CasesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, useGroupTimeZonesState, zonePlaceLabel } from "../src/lib/groupTimeZones.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

const NY = "America/New_York";
const LA = "America/Los_Angeles";
const CHI = "America/Chicago";

function releasedClock(chapterZone, { chapterId = "ch-1", viewerZone = null } = {}) {
  return {
    zones: {
      released: true,
      organization: { timeZone: NY, confirmed: true, canChange: false },
      chapters: [{ chapterId, name: "Chapter One", ownTimeZone: chapterZone, timeZone: chapterZone, canChange: false }],
      units: [],
      ...(viewerZone ? { memberClock: { chapterId, timeZone: viewerZone } } : {}),
    },
    ready: true,
    readFailed: false,
  };
}

function heldClock() {
  return { zones: { released: false }, ready: true, readFailed: false };
}

const baseScope = {
  id: "case-1",
  organization_id: "org-1",
  chapter_id: "ch-1",
  title: "Schedule dispute",
  step: "Step 1",
  status: "active",
  is_restricted: false,
  time_zone: NY,
};

function operationsApi(overrides = {}, dataOverrides = {}) {
  return {
    loadCaseworkCase: vi.fn().mockResolvedValue({
      scope: baseScope,
      strength: [],
      deadlines: [{
        id: "dl-1",
        label: "Step 1 response",
        kind: "response",
        due_at: "2027-01-13T01:00:00Z", // Jan 12, 2027 5:00 PM PST / 8:00 PM EST
        time_zone: LA,
        status: "active",
        reminder_at: "2027-01-12T23:00:00Z", // Jan 12, 2027 3:00 PM PST / 6:00 PM EST
        reminder_disposition: null,
        extensions: [{
          id: "ext-1",
          status: "requested",
          requested_due_at: "2027-01-15T01:00:00Z", // Jan 14, 2027 5:00 PM PST
        }],
      }],
      checklists: [],
      transitions: [],
      alerts: [],
      management: [],
      retaliation: [],
      links: [],
      reminders: [],
      accessGrants: [],
      ...dataOverrides,
    }),
    createCaseDeadline: vi.fn().mockResolvedValue({}),
    requestDeadlineExtension: vi.fn().mockResolvedValue({}),
    createCaseReminder: vi.fn().mockResolvedValue({}),
    createCaseAlert: vi.fn().mockResolvedValue({}),
    logManagementBehavior: vi.fn().mockResolvedValue({}),
    ...overrides,
  };
}

const zoneHelpText = (zone, lang) => `${lang === "es" ? "Zona horaria" : "Time zone"}: ${zonePlaceLabel(zone, lang)}`;

describe("CaseworkOperationsPanel chapter time-zone labeling and parsing (#9446)", () => {

  const TABS = {
    en: { steps: "Steps", signals: "Signals" },
    es: { steps: "Pasos", signals: "Señales" },
  };
  const LABELS = {
    en: {
      deadlines: "Deadline center",
      openDeadline: "New deadline",
      deadlineLabel: "Deadline label",
      dueAt: "Due date and time",
      reminderAt: "Reminder (optional)",
      addDeadline: "Add deadline",
      openExtension: "Extension request: Step 1 response",
      extensionDate: "Requested extension",
      extensionReason: "Extension reason",
      requestExtension: "Request extension",
      reminders: "Follow-up reminders",
      openReminder: "New reminder",
      reminderTitle: "Reminder",
      remindAt: "Remind me",
      addReminder: "Add reminder",
      alerts: "Alerts",
      openAlert: "New alert",
      alertMessage: "Alert message",
      escalation: "Escalate if unacknowledged (optional)",
      addAlert: "Add alert",
      management: "Management behavior log",
      openObservation: "New observation",
      person: "Management person",
      occurredAt: "Occurred",
      summary: "Observation",
      logBehavior: "Log behavior",
      invalidTime: "That time does not exist in this time zone, for example an hour the clocks skip. Choose another time.",
      clockUnavailable: "Your campaign's time zone could not be checked yet. Try again in a moment.",
    },
    es: {
      deadlines: "Centro de plazos",
      openDeadline: "Nuevo plazo",
      deadlineLabel: "Nombre del plazo",
      dueAt: "Fecha y hora límite",
      reminderAt: "Recordatorio (opcional)",
      addDeadline: "Agregar plazo",
      openExtension: "Solicitud de prórroga: Step 1 response",
      extensionDate: "Prórroga solicitada",
      extensionReason: "Motivo de la prórroga",
      requestExtension: "Solicitar prórroga",
      reminders: "Recordatorios de seguimiento",
      openReminder: "Nuevo recordatorio",
      reminderTitle: "Recordatorio",
      remindAt: "Recordarme",
      addReminder: "Agregar recordatorio",
      alerts: "Alertas",
      openAlert: "Nueva alerta",
      alertMessage: "Mensaje de alerta",
      escalation: "Escalar si no se confirma (opcional)",
      addAlert: "Agregar alerta",
      management: "Registro de conducta gerencial",
      openObservation: "Nueva observación",
      person: "Persona de la gerencia",
      occurredAt: "Ocurrió",
      summary: "Observación",
      logBehavior: "Registrar conducta",
      invalidTime: "Esa hora no existe en esta zona horaria, por ejemplo una hora que el cambio de horario se salta. Elige otra hora.",
      clockUnavailable: "Todavía no se pudo comprobar la zona horaria de tu campaña. Inténtalo de nuevo en un momento.",
    },
  };

  it.each([
    // Held clock (New York): 9:30 PM on Jan 12 is 2027-01-13T02:30:00.000Z regardless of browser TZ (even in America/Los_Angeles where local 9:30 PM would shift to Jan 13 05:30Z = Jan 13 12:30 AM EST!).
    ["en", heldClock(), NY, "2027-01-12T21:30", "2027-01-13T02:30:00.000Z", "2027-01-12T17:00", "2027-01-12T22:00:00.000Z"],
    ["es", heldClock(), NY, "2027-01-12T21:30", "2027-01-13T02:30:00.000Z", "2027-01-12T17:00", "2027-01-12T22:00:00.000Z"],
    // Released Los Angeles chapter: 9:30 PM on Jan 12 is 2027-01-13T05:30:00.000Z regardless of browser TZ (even in America/New_York!).
    ["en", releasedClock(LA), LA, "2027-01-12T21:30", "2027-01-13T05:30:00.000Z", "2027-01-12T17:00", "2027-01-13T01:00:00.000Z"],
    ["es", releasedClock(LA), LA, "2027-01-12T21:30", "2027-01-13T05:30:00.000Z", "2027-01-12T17:00", "2027-01-13T01:00:00.000Z"],
  ])("names %s chapter zone %s on all six datetime-local fields and saves exact UTC instants", async (lang, clock, zone, lateLocal, lateIso, afternoonLocal, afternoonIso) => {
    const api = operationsApi();
    const copy = LABELS[lang];
    const zoneHelp = zoneHelpText(zone, lang);
    render(
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={clock}>
          <CaseworkOperationsPanel caseId="case-1" api={api} onChanged={vi.fn().mockResolvedValue(undefined)} />
        </GroupTimeZonesProvider>
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("tab", { name: TABS[lang].steps }));

    // 1. New deadline (dueAt + reminderAt)
    const deadlines = screen.getByRole("heading", { name: copy.deadlines }).closest("article");
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.openDeadline }));
    const dueInput = within(deadlines).getByLabelText(copy.dueAt);
    const reminderInput = within(deadlines).getByLabelText(copy.reminderAt);
    expect(dueInput).toHaveAccessibleDescription(zoneHelp);
    expect(reminderInput).toHaveAccessibleDescription(zoneHelp);
    fireEvent.change(within(deadlines).getByLabelText(copy.deadlineLabel), { target: { value: "Step 2 filing" } });
    fireEvent.change(dueInput, { target: { value: lateLocal } });
    fireEvent.change(reminderInput, { target: { value: afternoonLocal } });
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.addDeadline }));
    await waitFor(() => expect(api.createCaseDeadline).toHaveBeenCalledWith(baseScope, expect.objectContaining({
      label: "Step 2 filing",
      dueAt: lateIso,
      reminderAt: afternoonIso,
    })));

    // 2. Extension request (extensionDate)
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.openExtension }));
    const extInput = within(deadlines).getByLabelText(copy.extensionDate);
    expect(extInput).toHaveAccessibleDescription(zoneHelp);
    fireEvent.change(extInput, { target: { value: lateLocal } });
    fireEvent.change(within(deadlines).getByLabelText(copy.extensionReason), { target: { value: "Awaiting employer attendance records" } });
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.requestExtension }));
    await waitFor(() => expect(api.requestDeadlineExtension).toHaveBeenCalledWith("dl-1", lateIso, "Awaiting employer attendance records"));

    // 3. Follow-up reminder (remindAt)
    const reminders = screen.getByRole("heading", { name: copy.reminders }).closest("article");
    fireEvent.click(within(reminders).getByRole("button", { name: copy.openReminder }));
    const remindInput = within(reminders).getByLabelText(copy.remindAt);
    expect(remindInput).toHaveAccessibleDescription(zoneHelp);
    fireEvent.change(within(reminders).getByLabelText(copy.reminderTitle), { target: { value: "Check reply" } });
    fireEvent.change(remindInput, { target: { value: afternoonLocal } });
    fireEvent.click(within(reminders).getByRole("button", { name: copy.addReminder }));
    await waitFor(() => expect(api.createCaseReminder).toHaveBeenCalledWith(baseScope, expect.objectContaining({
      title: "Check reply",
      remindAt: afternoonIso,
    })));

    // 4. Alert escalation + 5. Management behavior observation
    fireEvent.click(screen.getByRole("tab", { name: TABS[lang].signals }));
    const alerts = screen.getByRole("heading", { name: copy.alerts }).closest("article");
    fireEvent.click(within(alerts).getByRole("button", { name: copy.openAlert }));
    const escInput = within(alerts).getByLabelText(copy.escalation);
    expect(escInput).toHaveAccessibleDescription(zoneHelp);
    fireEvent.change(within(alerts).getByLabelText(copy.alertMessage), { target: { value: "Escalation notice" } });
    fireEvent.change(escInput, { target: { value: lateLocal } });
    fireEvent.click(within(alerts).getByRole("button", { name: copy.addAlert }));
    await waitFor(() => expect(api.createCaseAlert).toHaveBeenCalledWith(baseScope, expect.objectContaining({
      escalationDueAt: lateIso,
    })));

    const management = screen.getByRole("heading", { name: copy.management }).closest("article");
    fireEvent.click(within(management).getByRole("button", { name: copy.openObservation }));
    const occurredInput = within(management).getByLabelText(copy.occurredAt);
    expect(occurredInput).toHaveAccessibleDescription(zoneHelp);
    fireEvent.change(within(management).getByLabelText(copy.person), { target: { value: "Supervisor Lee" } });
    fireEvent.change(occurredInput, { target: { value: afternoonLocal } });
    fireEvent.change(within(management).getByLabelText(copy.summary), { target: { value: "Refused steward presence at meeting" } });
    fireEvent.click(within(management).getByRole("button", { name: copy.logBehavior }));
    await waitFor(() => expect(api.logManagementBehavior).toHaveBeenCalledWith("case-1", expect.objectContaining({
      occurredAt: afternoonIso,
    })));
  });

  it.each([
    ["en", "Jan 12, 2027, 5:00 PM PST", "Jan 12, 2027, 8:00 PM EST", "Jan 12, 2027, 3:00 PM PST", "Jan 14, 2027, 5:00 PM PST"],
    ["es", "12 ene 2027, 5:00 p. m. PST", "12 ene 2027, 8:00 p. m. EST", "12 ene 2027, 3:00 p. m. PST", "14 ene 2027, 5:00 p. m. PST"],
  ])("renders DeadlineItem due_at, reminder and extension using deadline.time_zone in %s (with viewer zone when different)", async (lang, storedText, viewerText, reminderText, extensionText) => {
    const api = operationsApi();
    render(
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={releasedClock(NY, { viewerZone: NY })}>
          <CaseworkOperationsPanel caseId="case-1" api={api} onChanged={vi.fn().mockResolvedValue(undefined)} />
        </GroupTimeZonesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("tab", { name: TABS[lang].steps }));
    const deadlines = screen.getByRole("heading", { name: LABELS[lang].deadlines }).closest("article");
    expect(deadlines).toHaveTextContent(`${storedText} (${viewerText})`);
    expect(deadlines).toHaveTextContent(reminderText);
    expect(deadlines).toHaveTextContent(extensionText);
  });

  it.each(["en", "es"])("refuses DST-skipped wall times (required and optional), uses the later fold on repeated times, and refuses an unreadable clock in %s", async (lang) => {
    const api = operationsApi();
    const onNotice = vi.fn();
    const copy = LABELS[lang];
    const view = render(
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={heldClock()}>
          <CaseworkOperationsPanel caseId="case-1" api={api} onNotice={onNotice} onChanged={vi.fn().mockResolvedValue(undefined)} />
        </GroupTimeZonesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("tab", { name: TABS[lang].steps }));
    const deadlines = screen.getByRole("heading", { name: copy.deadlines }).closest("article");
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.openDeadline }));

    // Skipped DST gap in America/New_York: 2027-03-14T02:30
    fireEvent.change(within(deadlines).getByLabelText(copy.deadlineLabel), { target: { value: "Spring gap check" } });
    fireEvent.change(within(deadlines).getByLabelText(copy.dueAt), { target: { value: "2027-03-14T02:30" } });
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.addDeadline }));
    expect(within(deadlines).getByRole("alert")).toHaveTextContent(copy.invalidTime);
    expect(api.createCaseDeadline).not.toHaveBeenCalled();
    expect(within(deadlines).getByLabelText(copy.deadlineLabel)).toHaveValue("Spring gap check");

    // Valid dueAt, skipped DST gap in optional reminderAt: must refuse rather than silently dropping reminderAt
    fireEvent.change(within(deadlines).getByLabelText(copy.dueAt), { target: { value: "2027-11-07T01:30" } });
    fireEvent.change(within(deadlines).getByLabelText(copy.reminderAt), { target: { value: "2027-03-14T02:30" } });
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.addDeadline }));
    expect(within(deadlines).getByRole("alert")).toHaveTextContent(copy.invalidTime);
    expect(api.createCaseDeadline).not.toHaveBeenCalled();

    // Fall-back repeated time 2027-11-07T01:30 in America/New_York takes the later (EST) occurrence: 06:30Z
    fireEvent.change(within(deadlines).getByLabelText(copy.reminderAt), { target: { value: "" } });
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.addDeadline }));
    await waitFor(() => expect(api.createCaseDeadline).toHaveBeenCalledWith(baseScope, expect.objectContaining({
      dueAt: "2027-11-07T06:30:00.000Z",
      reminderAt: null,
    })));

    // Unreadable group clock refuses without guessing
    view.rerender(
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={{ zones: { released: false }, ready: false, readFailed: true }}>
          <CaseworkOperationsPanel caseId="case-1" api={api} onNotice={onNotice} onChanged={vi.fn().mockResolvedValue(undefined)} />
        </GroupTimeZonesProvider>
      </LanguageProvider>,
    );
    fireEvent.change(within(deadlines).getByLabelText(copy.deadlineLabel), { target: { value: "Unread clock" } });
    fireEvent.change(within(deadlines).getByLabelText(copy.dueAt), { target: { value: "2027-01-12T17:00" } });
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.addDeadline }));
    expect(within(deadlines).getByRole("alert")).toHaveTextContent(copy.clockUnavailable);
    expect(api.createCaseDeadline).toHaveBeenCalledTimes(1);
    expect(within(deadlines).getByLabelText(copy.deadlineLabel)).toHaveValue("Unread clock");
  });

  it.each(["en", "es"])("retries a failed group-clock read on refusal and saves on the next press without reloading (%s)", async (lang) => {
    const copy = LABELS[lang];
    const reads = [];
    const clockClient = {
      rpc: vi.fn((name) => {
        if (name !== "get_group_time_zones") return Promise.resolve({ data: null, error: null });
        return new Promise((resolve) => { reads.push(resolve); });
      }),
    };
    const api = operationsApi();
    function Shell() {
      const value = useGroupTimeZonesState({ reader: clockClient, writer: clockClient, userId: "u-1", organizationId: "org-1", chapterId: "ch-1", sessionKey: "s-1" });
      return (
        <LanguageProvider lang={lang}>
          <GroupTimeZonesProvider value={value}>
            <CaseworkOperationsPanel caseId="case-1" api={api} onChanged={vi.fn().mockResolvedValue(undefined)} />
          </GroupTimeZonesProvider>
        </LanguageProvider>
      );
    }
    render(<Shell />);
    await waitFor(() => expect(reads).toHaveLength(1));
    // First clock read fails (e.g. brief drop at page open).
    await act(async () => { reads[0]({ data: null, error: { message: "offline" } }); });

    fireEvent.click(await screen.findByRole("tab", { name: TABS[lang].steps }));
    const deadlines = screen.getByRole("heading", { name: copy.deadlines }).closest("article");
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.openDeadline }));
    fireEvent.change(within(deadlines).getByLabelText(copy.deadlineLabel), { target: { value: "Step 2 filing" } });
    fireEvent.change(within(deadlines).getByLabelText(copy.dueAt), { target: { value: "2027-01-12T21:30" } });

    // Refusal keeps typed input, asks to try again in a moment, and starts a second clock read.
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.addDeadline }));
    expect(within(deadlines).getByRole("alert")).toHaveTextContent(copy.clockUnavailable);
    expect(api.createCaseDeadline).not.toHaveBeenCalled();
    expect(within(deadlines).getByLabelText(copy.deadlineLabel)).toHaveValue("Step 2 filing");
    await waitFor(() => expect(reads).toHaveLength(2));

    // Second clock read succeeds with Los Angeles chapter zone; pressing Add deadline again saves without retyping.
    await act(async () => {
      reads[1]({
        data: {
          released: true,
          organization: { timeZone: NY, confirmed: true, canChange: false },
          chapters: [{ chapterId: "ch-1", name: "Chapter One", ownTimeZone: LA, timeZone: LA, canChange: false }],
          units: [],
        },
        error: null,
      });
    });
    const zoneHelp = zoneHelpText(LA, lang);
    await waitFor(() => {
      const dueInput = within(deadlines).getByLabelText(copy.dueAt);
      expect(dueInput).toHaveValue("2027-01-12T21:30");
      expect(dueInput).toHaveAccessibleDescription(zoneHelp);
    });
    fireEvent.click(within(deadlines).getByRole("button", { name: copy.addDeadline }));
    await waitFor(() => expect(api.createCaseDeadline).toHaveBeenCalledWith(baseScope, expect.objectContaining({
      label: "Step 2 filing",
      dueAt: "2027-01-13T05:30:00.000Z",
    })));
  });
});

describe("CoordinatorView Contacted at chapter time zone (#9446)", () => {
  it.each([
    ["en", heldClock(), NY, "Contacted at", "Contact summary", "Log contact", "2027-01-12T21:30", "2027-01-13T02:30:00.000Z", "Jan 12, 2027, 9:30 PM EST"],
    ["es", heldClock(), NY, "Hora del contacto", "Resumen del contacto", "Registrar contacto", "2027-01-12T21:30", "2027-01-13T02:30:00.000Z", "12 ene 2027, 9:30 p. m. EST"],
    ["en", releasedClock(CHI, { chapterId: fallbackData.member.chapterId }), CHI, "Contacted at", "Contact summary", "Log contact", "2027-01-12T21:30", "2027-01-13T03:30:00.000Z", "Jan 12, 2027, 9:30 PM CST"],
    ["es", releasedClock(CHI, { chapterId: fallbackData.member.chapterId }), CHI, "Hora del contacto", "Resumen del contacto", "Registrar contacto", "2027-01-12T21:30", "2027-01-13T03:30:00.000Z", "12 ene 2027, 9:30 p. m. CST"],
  ])("names %s chapter zone %s on Contacted at, saves in chapter zone, and formats contact log", async (lang, clock, zone, timeLabel, summaryLabel, submitLabel, typedLocal, expectedIso, expectedLogStamp) => {
    const desk = structuredClone(fallbackData.coordinatorDesk);
    desk.cases[0].contacts = [{
      id: "c-1",
      type: "phone",
      direction: "outbound",
      summary: "Confirmed hearing room",
      contactedAt: "legacy",
      contactedAtValue: expectedIso,
    }];
    const api = {
      loadDesk: vi.fn().mockResolvedValue(desk),
      updateCase: vi.fn().mockResolvedValue({}),
      addCaseNote: vi.fn().mockResolvedValue({}),
      logCaseContact: vi.fn().mockResolvedValue({}),
      recordCaseOutcome: vi.fn().mockResolvedValue({}),
    };
    window.history.replaceState({}, "", "/m/coordinator/cases/queue");
    const { container } = render(
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={clock}>
          <WorkspacePages view="coordinator" hat="coordinator" location="/m/coordinator/cases/queue" navigate={vi.fn()}>
            <CoordinatorView data={{ member: fallbackData.member }} api={api} />
          </WorkspacePages>
        </GroupTimeZonesProvider>
      </LanguageProvider>,
    );
    const firstCase = desk.cases[0];
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(firstCase.reference) }));
    const detail = container.querySelector(".gq-detail");
    expect(detail).toHaveTextContent(expectedLogStamp);

    const zoneHelp = zoneHelpText(zone, lang);
    const contactedInput = within(detail).getByLabelText(timeLabel);
    expect(contactedInput).toHaveAccessibleDescription(zoneHelp);
    fireEvent.change(contactedInput.form.elements.with, { target: { value: "management" } });
    // DST-skipped wall time is refused honestly and keeps typed summary
    fireEvent.change(contactedInput, { target: { value: "2027-03-14T02:30" } });
    fireEvent.change(within(detail).getByLabelText(summaryLabel), { target: { value: "Left voicemail" } });
    fireEvent.click(within(detail).getByRole("button", { name: submitLabel }));
    expect(within(detail).getByRole("alert")).toHaveTextContent(lang === "en" ? "That time does not exist" : "Esa hora no existe");
    expect(api.logCaseContact).not.toHaveBeenCalled();
    expect(within(detail).getByLabelText(summaryLabel)).toHaveValue("Left voicemail");

    fireEvent.change(contactedInput, { target: { value: typedLocal } });
    fireEvent.click(within(detail).getByRole("button", { name: submitLabel }));
    await waitFor(() => expect(api.logCaseContact).toHaveBeenCalledWith(firstCase.id, expect.objectContaining({
      summary: "Left voicemail",
      contactedAt: expectedIso,
    })));
  });
});

describe("CasesView Retaliation report incidentAt chapter time zone (#9446)", () => {
  it.each([
    ["en", releasedClock(LA, { chapterId: "ch-la" }), LA, "Safety", "Incident date and time", "Management person", "Protected activity", "Adverse action", "Submit report", "2027-01-12T21:30", "2027-01-13T05:30:00.000Z"],
    ["es", releasedClock(LA, { chapterId: "ch-la" }), LA, "Seguridad", "Fecha y hora del incidente", "Persona de la gerencia", "Actividad protegida", "Acción adversa", "Enviar informe", "2027-01-12T21:30", "2027-01-13T05:30:00.000Z"],
  ])("names %s chapter zone %s and saves retaliation incidentAt in chapter zone", async (lang, clock, zone, safetyTab, incidentLabel, personLabel, activityLabel, actionLabel, submitLabel, typedLocal, expectedIso) => {
    const submitRetaliationReport = vi.fn().mockResolvedValue({ id: "ret-1" });
    const caseworkApi = {
      loadRetaliationReports: vi.fn().mockResolvedValue([]),
      submitRetaliationReport,
      withdrawRetaliationReport: vi.fn(),
    };
    const item = {
      id: "case-la-1",
      chapterId: "ch-la",
      reference: "GR-2027-99",
      title: "Overtime retaliation",
      type: "Grievance",
      status: "active",
      step: "Intake",
      deadline: "Not set",
      deadlineValue: "",
      overdue: false,
      files: [],
      updates: [],
    };
    render(
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={clock}>
          <CasesView data={{ member: { id: "m-1", chapterId: "ch-la" }, cases: [item] }} caseworkApi={caseworkApi} onNotice={vi.fn()} />
        </GroupTimeZonesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Overtime retaliation/ }));
    const dialog = screen.getByRole("dialog", { name: "Overtime retaliation" });
    fireEvent.click(within(dialog).getByRole("tab", { name: safetyTab }));
    const zoneHelp = zoneHelpText(zone, lang);
    fireEvent.change(await within(dialog).findByLabelText(personLabel), { target: { value: "Supervisor Kim" } });
    const incidentInput = within(dialog).getByLabelText(incidentLabel);
    expect(incidentInput).toHaveAccessibleDescription(zoneHelp);
    fireEvent.change(incidentInput, { target: { value: typedLocal } });
    fireEvent.change(within(dialog).getByLabelText(activityLabel), { target: { value: "Raised scheduling safety issue" } });
    fireEvent.change(within(dialog).getByLabelText(actionLabel), { target: { value: "Removed from weekend shift" } });
    fireEvent.click(within(dialog).getByRole("button", { name: submitLabel }));
    await waitFor(() => expect(submitRetaliationReport).toHaveBeenCalledWith(expect.objectContaining({
      caseId: "case-la-1",
      incidentAt: expectedIso,
    })));
  });
});

describe("CaseworkHubPanel bargaining datetime-local fields (#9446)", () => {
  it.each([
    ["en", releasedClock(CHI, { chapterId: "ch-1" }), CHI, "Session starts (optional)", "Workspace title", "Create workspace", "2027-01-12T21:30", "2027-01-13T03:30:00.000Z"],
    ["es", releasedClock(CHI, { chapterId: "ch-1" }), CHI, "Inicio de sesión (opcional)", "Nombre del espacio", "Crear espacio", "2027-01-12T21:30", "2027-01-13T03:30:00.000Z"],
  ])("names %s chapter zone %s on bargaining schedules and saves in chapter zone", async (lang, clock, zone, startsLabel, titleLabel, submitLabel, typedLocal, expectedIso) => {
    const api = {
      loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], drafts: [], patterns: [] }),
      createBargainingWorkspace: vi.fn().mockResolvedValue({ id: "ws-new" }),
    };
    render(
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={clock}>
          <CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} onNotice={vi.fn()} />
        </GroupTimeZonesProvider>
      </LanguageProvider>,
    );
    const zoneHelp = zoneHelpText(zone, lang);
    fireEvent.change(await screen.findByLabelText(titleLabel), { target: { value: "2027 Bargaining" } });
    const startsInput = screen.getByLabelText(startsLabel);
    expect(startsInput).toHaveAccessibleDescription(zoneHelp);
    fireEvent.change(startsInput, { target: { value: typedLocal } });
    fireEvent.click(screen.getByRole("button", { name: submitLabel }));
    await waitFor(() => expect(api.createBargainingWorkspace).toHaveBeenCalledWith("ch-1", "2027 Bargaining", expectedIso));
  });
});
