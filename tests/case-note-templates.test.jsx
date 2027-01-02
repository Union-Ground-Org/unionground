// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseNoteComposer } from "../src/components/CaseMentions.jsx";
import { StewardCaseNoteForm } from "../src/features/caseNotes/StewardCaseNotes.jsx";
import {
  buildCaseHandoffDraft, caseNoteTemplates, insertTemplateIntoDraft, sharedCaseHandoffContext,
} from "../src/features/casework/noteTemplates.js";
import { caseNextDeadline } from "../src/lib/caseNextDeadline.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);

const t = (key) => key;
const uuid = "a00cabcd-7e3b-47e0-abbc-a5b123456789";

describe("staff case note templates", () => {
  it("fills a blank draft and appends after the exact text, including an existing mention", () => {
    expect(insertTemplateIntoDraft(" \n ", "New text")).toEqual({ ok: true, body: "New text" });
    const original = "Ask @Ana Ruiz about the hearing. ";
    expect(insertTemplateIntoDraft(original, "New text")).toEqual({ ok: true, body: `${original}\n\nNew text` });
    expect(insertTemplateIntoDraft(`${original}\n\n`, "New text")).toEqual({ ok: true, body: `${original}\n\nNew text` });
    expect(insertTemplateIntoDraft("AB", "CD", 6)).toEqual({ ok: true, body: "AB\n\nCD" });
    expect(insertTemplateIntoDraft("AB", "CD", 5)).toEqual({ ok: false, reason: "too_long" });
  });

  it.each([
    ["en", ["Intake summary", "Step 1 / Step 2 meeting notes", "Employer response log", "Worker check-in"]],
    ["es", ["Resumen de admisión", "Notas de reunión del paso 1 / paso 2", "Registro de la respuesta del empleador", "Seguimiento con el trabajador"]],
  ])("offers complete structured prompts in %s", (lang, labels) => {
    const templates = caseNoteTemplates(lang);
    expect(templates.map((entry) => entry.label)).toEqual(labels);
    expect(templates.map((entry) => entry.text.split("\n").slice(1).length)).toEqual([7, 5, 4, 3]);
    for (const { text } of templates) {
      expect(text.split("\n").slice(1).every((prompt) => prompt.length > 1 && prompt.endsWith(":"))).toBe(true);
      expect(text).not.toMatch(/Local \d+/iu);
    }
  });

  it("inserts as an edit, returns focus, and preserves an explicitly selected mention until submit", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    const submitted = vi.fn();
    render(<CaseNoteComposer caseId="case" enableTemplates t={t} onSubmit={onSubmit}
      candidates={[
        { userId: "same-name", fullName: "Ana Ruiz" },
        { userId: "chosen", fullName: "Ana Ruiz" },
      ]} />);
    const field = screen.getByRole("combobox");
    field.closest("form").addEventListener("submit", submitted);
    fireEvent.change(field, { target: { value: "Ask @Ana" } });
    fireEvent.click(screen.getByRole("option", { name: "@Ana Ruiz (chosen)" }));

    const trigger = screen.getByRole("button", { name: "Insert template" });
    expect(trigger).toHaveAccessibleDescription("Up to 4000 characters.");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("button", { name: "Handoff summary" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Intake summary" }));

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(field).toHaveFocus();
    expect(field.value).toMatch(/^Ask @Ana Ruiz \n\nIntake summary\nWho:/u);
    expect(submitted).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: field.value.replace("Who:", "Who: Warehouse staff") } });
    const savedBody = field.value;
    fireEvent.click(screen.getByRole("button", { name: "coordinator.addNote" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("case", savedBody, ["chosen"], expect.any(String)));
  });

  it("preserves a selected mention in the draft and makes all generated handoff mentions inert", async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    render(<CaseNoteComposer caseId="case" enableTemplates t={t} onSubmit={onSubmit}
      handoffContext={{
        caseRecord: { reference: "GR-102 (@Lee Park)" },
        currentStepLabel: "Hearing with @Ana Ruiz",
        recentUpdates: [
          { body: "Checked in with (@Ana Ruiz), (@@Ana Ruiz), and (@Lee Park)", memberVisible: true },
          { body: "Follow up with Ana Ruiz", memberVisible: true },
        ],
      }} candidates={[
        { userId: "namesake", fullName: "Ana Ruiz" },
        { userId: "chosen", fullName: "Ana Ruiz" },
        { userId: "quoted-only", fullName: "Lee Park" },
      ]} />);
    const field = screen.getByRole("combobox");
    fireEvent.change(field, { target: { value: "Ask @Ana" } });
    fireEvent.click(screen.getByRole("option", { name: "@Ana Ruiz (chosen)" }));
    fireEvent.change(field, { target: { value: field.value.trimEnd() } });
    fireEvent.click(screen.getByRole("button", { name: "Insert template" }));
    fireEvent.click(screen.getByRole("button", { name: "Handoff summary" }));

    const savedBody = [
      "Ask @Ana Ruiz", "", "Handoff summary", "Issue reference: GR-102 (Lee Park)",
      "Current step: Hearing with Ana Ruiz", "Recent updates:",
      "- Checked in with (Ana Ruiz), (Ana Ruiz), and (Lee Park)", "- Follow up with Ana Ruiz",
    ].join("\n");
    expect(field).toHaveValue(savedBody);
    fireEvent.click(screen.getByRole("button", { name: "coordinator.addNote" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("case", savedBody, ["chosen"], expect.any(String)));
  });

  it.each([
    ["en", "Insert template", "Intake summary", "Up to 40 characters.", "would exceed the 40-character limit"],
    ["es", "Insertar plantilla", "Resumen de admisión", "Hasta 40 caracteres.", "superaría el límite de 40 caracteres"],
  ])("explains the limit in %s and leaves the original draft intact", (lang, button, template, limit, message) => {
    const onSubmit = vi.fn();
    render(<CaseNoteComposer caseId="case" enableTemplates maxLength={40} t={t} lang={lang} onSubmit={onSubmit} />);
    const field = screen.getByRole("combobox");
    const draft = "Do not erase @Ana Ruiz.";
    fireEvent.change(field, { target: { value: draft } });
    const trigger = screen.getByRole("button", { name: button });
    expect(trigger).toHaveAccessibleDescription(limit);
    fireEvent.click(trigger);
    const option = screen.getByRole("button", { name: template });
    option.focus();
    fireEvent.click(option);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(field).toHaveValue(draft);
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(option, { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.change(field, { target: { value: "Shorter" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("defaults the picker to the worker-visible audience", () => {
    render(<CaseNoteComposer caseId="case" enableTemplates t={t} onSubmit={vi.fn()}
      handoffContext={{ caseRecord: { reference: "GR-102" }, openChecklistCount: 4 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Insert template" }));
    fireEvent.click(screen.getByRole("button", { name: "Handoff summary" }));
    expect(screen.getByRole("combobox")).toHaveValue("Handoff summary\nIssue reference: GR-102");
  });

  it("keeps opt-out composers unchanged", () => {
    render(<CaseNoteComposer caseId="case" t={t} onSubmit={vi.fn()} />);
    expect(screen.getByRole("combobox")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Insert template" })).not.toBeInTheDocument();
  });

  it("inserts an editable handoff into the dated steward form without writing it", async () => {
    const addNote = vi.fn().mockResolvedValue({});
    const context = sharedCaseHandoffContext({
      reference: "GR-102", deadline: "2026-12-18", timeZone: "America/Los_Angeles",
      updates: [{ body: "The worker received the meeting date." }],
    }, "Paso 2");
    render(<LanguageProvider lang="es">
      <StewardCaseNoteForm caseId="case" onAdd={addNote} handoffContext={context} />
    </LanguageProvider>);
    const form = within(screen.getByRole("region", { name: "Agregar una nota al asunto" }));
    const field = form.getByRole("textbox", { name: "Nota" });
    const date = form.getByLabelText("Fecha en que pasó");
    fireEvent.change(date, { target: { value: "2026-11-03" } });
    fireEvent.click(form.getByRole("button", { name: "Insertar plantilla" }));
    fireEvent.click(form.getByRole("button", { name: "Resumen de traspaso" }));
    expect(field).toHaveFocus();
    expect(field.value).toContain("Referencia del asunto: GR-102\nPaso actual: Paso 2");
    expect(field.value).toContain("America/Los_Angeles");
    expect(field.value).toContain("The worker received the meeting date.");
    expect(addNote).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: `${field.value}\nConfirmar la reunión.` } });
    const note = field.value;
    fireEvent.click(form.getByRole("button", { name: "Guardar nota" }));
    await waitFor(() => expect(addNote).toHaveBeenCalledWith("case", note, "2026-11-03", expect.any(String)));
  });
});

describe("case handoff drafts", () => {
  it("uses the displayed step, group clock, and latest three loaded updates without IDs", () => {
    const draft = buildCaseHandoffDraft({
      caseRecord: { id: uuid, reference: "GR-102", step: "step_2", memberName: "Unneeded name" },
      currentStepLabel: "Step 2 — Hearing",
      timeZone: "America/Los_Angeles",
      nextDeadline: { dueAt: "2026-12-18T01:15:00Z" },
      recentUpdates: [
        { body: "Oldest update" }, { body: "Schedules exchanged" }, { body: "Waiting for the room" },
        { body: `Hearing confirmed by @Ana Ruiz ${uuid}` },
      ],
      openChecklistCount: 2,
    });
    expect(draft).toContain("Issue reference: GR-102\nCurrent step: Step 2 — Hearing");
    expect(draft).toContain("Next deadline: Dec 17, 2026, 5:15 PM PST");
    expect(draft).toContain("Open checklist items: 2");
    expect(draft).toContain("Recent updates:\n- Schedules exchanged\n- Waiting for the room\n- Hearing confirmed by Ana Ruiz");
    for (const excluded of ["Oldest update", "Unneeded name", "step_2", uuid, "EST"]) expect(draft).not.toContain(excluded);
  });

  it("keeps a date-only deadline on its calendar day and only uses a supplied zone", () => {
    expect(buildCaseHandoffDraft({
      nextDeadline: { dueOn: "2026-12-18", timeZone: "America/Phoenix" },
    })).toContain("Dec 18, 2026 (America/Phoenix)");
    expect(buildCaseHandoffDraft({ nextDeadline: "2026-12-18" })).toContain("Dec 18, 2026 (group time zone unavailable)");
    expect(buildCaseHandoffDraft({
      nextDeadline: "2026-12-18T01:15:00Z", timeZone: " ",
    })).not.toContain("Next deadline");
    expect(buildCaseHandoffDraft({
      nextDeadline: "2026-12-18T01:15:00", timeZone: "America/Phoenix",
    })).not.toContain("Next deadline");
  });

  it("does not copy the desk's starting Eastern zone into a handoff without a stored zone", () => {
    const item = {
      nextDeadline: { kind: "step", label: "Hearing", dueOn: "2026-12-18", timeZone: "America/New_York" },
      timeZone: "America/Chicago",
      nextDeadlineCandidates: { steps: [{ label: "Hearing", due_at: "2026-12-18T17:00:00Z", time_zone: null, status: "active" }] },
    };
    expect(buildCaseHandoffDraft(sharedCaseHandoffContext(item, "Hearing"))).not.toContain("Next deadline");
    item.nextDeadlineCandidates.steps[0].time_zone = "America/New_York";
    expect(buildCaseHandoffDraft(sharedCaseHandoffContext(item, "Hearing"))).toContain("Dec 18, 2026, 12:00 PM EST");
  });

  it.each([
    ["America/New_York", "Dec 17, 2026, 8:15 PM EST"],
    ["America/Los_Angeles", "Dec 17, 2026, 5:15 PM PST"],
  ])("keeps the exact clock selected from the coordinator's openStepDeadlines in %s", (zone, expected) => {
    const selected = { id: "first", label: "Hearing", due_at: "2026-12-18T01:15:00Z", status: "active", time_zone: zone };
    const later = { ...selected, id: "later", due_at: "2026-12-18T02:45:00Z" };
    const item = { deadline: "", openStepDeadlines: [later, selected] };
    item.nextDeadline = caseNextDeadline(item.deadline, item.openStepDeadlines, { now: new Date("2026-12-16T17:00:00Z") });
    expect(buildCaseHandoffDraft(sharedCaseHandoffContext(item, "Hearing"))).toContain(`Next deadline: ${expected}`);
  });

  it.each(["2026-02-31T12:00:00Z", "2026-02-30"])("omits the impossible deadline %s", (nextDeadline) => {
    expect(buildCaseHandoffDraft({ nextDeadline, timeZone: "America/New_York" }))
      .toBe("Handoff summary\nNo issue details available.");
  });

  it("only includes confirmed shared updates and safe fields for member-visible drafts", () => {
    const draft = buildCaseHandoffDraft({
      lang: "es", isMemberVisible: true, openChecklistCount: 0,
      caseRecord: { reference: "GR-102", privateNotes: "Private reminder" },
      recentUpdates: [
        { body: "Internal checklist", memberVisible: false }, { body: "Unknown audience" },
        { body: "Fecha de reunión confirmada", memberVisible: true },
      ],
    });
    expect(draft).toBe("Resumen de traspaso\nReferencia del asunto: GR-102\nActualizaciones recientes:\n- Fecha de reunión confirmada");
  });

  it("leaves out a stored step key and keeps a step written in words, at any length", () => {
    const draft = (step) => buildCaseHandoffDraft({ currentStepLabel: step, lang: "en" });
    for (const key of ["step_1", "step-2", "STEP3", "first_meeting.follow_up", `${"0_".repeat(400)}0`]) expect(draft(key), key).not.toContain(key);
    for (const words of ["First meeting", "Step 2: answer", "a..b", "meeting_", `${"0_".repeat(400)}!`]) expect(draft(words), words).toContain(words);
  });

  it("handles an empty case without inventing a step, reference, deadline, or update", () => {
    expect(buildCaseHandoffDraft({
      lang: "es", caseRecord: { id: uuid, reference: uuid, step: "mediation" },
      currentStepLabel: "step_2", nextDeadline: "bad date", recentUpdates: [null, { body: uuid }],
    })).toBe("Resumen de traspaso\nNo hay datos del asunto disponibles.");
  });
});
