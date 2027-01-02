// REQ-UG-SHUT-OFF-AND-LEGAL-THREAT-RESPONSE-20261214 (#14374):
// web intake, calm response steps, retaliation report opening + retry honesty,
// Spanish completeness, release-hold invisibility, and steward unassigned queue
// ULP deadline display.
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CasesView } from "../src/views/CasesView.jsx";
import { StewardCaseIntake } from "../src/features/caseIntake/StewardCaseIntake.jsx";
import { EMPTY_MEMBER_CASE_WIZARD, MemberCaseWizard } from "../src/features/caseIntake/MemberCaseWizard.jsx";
import { CaseDetailsFields } from "../src/features/caseIntake/CaseDetailsFields.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import {
  SHUT_OFF_AND_LEGAL_THREAT_CASE_TYPES,
  caseTypeChoices,
  caseTypeLabel,
  normalizeCaseTypeCatalog,
} from "../src/lib/caseTypes.js";
import { validateShutOffRetaliationFields } from "../src/lib/shutOffLegalThreat.js";
import { caseIntakeCatalogue } from "../src/lib/i18n/caseIntake.js";

afterEach(cleanup);

function next(dialog) {
  fireEvent.click(dialog.getByRole("button", { name: "Next" }));
}

function review(dialog) {
  next(dialog);
  next(dialog);
  return dialog.getByRole("button", { name: "Create issue" });
}

const FULL_CATALOG = normalizeCaseTypeCatalog([
  { type_key: "Discipline", label_en: "Discipline", label_es: "Disciplina", active: true },
  { type_key: "Scheduling", label_en: "Scheduling", label_es: "Horarios", active: true },
  { type_key: "Telework", label_en: "Telework", label_es: "Teletrabajo", active: true },
  { type_key: "Safety", label_en: "Safety", label_es: "Seguridad", active: true },
  { type_key: "Pay", label_en: "Pay", label_es: "Salario", active: true },
  { type_key: "Other", label_en: "Other", label_es: "Otro", active: true },
  { type_key: "Account shut off", label_en: "Account shut off", label_es: "Cuenta desactivada", active: true },
  { type_key: "Legal threat", label_en: "Legal threat", label_es: "Amenaza legal", active: true },
]);

const BASE_DATA = {
  member: { id: "m-1", organizationId: "org-1", chapterId: "ch-1", membershipStatus: "active" },
  cases: [],
};

describe("Account shut off and Legal threat starter types (web)", () => {
  it("hides both types completely while the release switch is off", () => {
    expect(caseTypeChoices(FULL_CATALOG, { shutOffAndLegalThreatEnabled: false })).not.toEqual(
      expect.arrayContaining([...SHUT_OFF_AND_LEGAL_THREAT_CASE_TYPES]),
    );
    render(
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled={false}>
        <form><CaseDetailsFields own /></form>
      </LanguageProvider>,
    );
    const picker = screen.getByRole("combobox", { name: "Issue type" });
    const values = within(picker).getAllByRole("option").map((option) => option.value);
    expect(values).not.toContain("Account shut off");
    expect(values).not.toContain("Legal threat");
    expect(screen.queryByText(/What to do right now/i)).toBeNull();
  });

  it.each([
    ["en", "Issue type", "Account shut off", "Legal threat", "What to do right now", "Save the notice", "Write down what happened", "Tell your committee member before replying"],
    ["es", "Tipo de asunto", "Cuenta desactivada", "Amenaza legal", "Qué hacer ahora mismo", "Guarda el aviso", "Anota qué pasó", "Habla con tu miembro del comité antes de responder"],
  ])("offers both types and shows the calm three steps when released (%s)", (lang, typeLabel, shutOffLabel, legalLabel, heading, step1, step2, step3) => {
    render(
      <LanguageProvider lang={lang} caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled>
        <form><CaseDetailsFields own /></form>
      </LanguageProvider>,
    );
    const picker = screen.getByRole("combobox", { name: typeLabel });
    const labels = within(picker).getAllByRole("option").map((option) => option.textContent);
    expect(labels).toContain(shutOffLabel);
    expect(labels).toContain(legalLabel);

    fireEvent.change(picker, { target: { value: "Account shut off" } });
    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByText(new RegExp(step1))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(step2))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(step3))).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: "Legal threat" } });
    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
  });

  it("keeps ordinary intake title validation and submits the completed form once while held", async () => {
    const onCreateCase = vi.fn().mockResolvedValue({ caseId: "ordinary" });
    render(
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG}>
        <CasesView data={BASE_DATA} onCreateCase={onCreateCase} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Start an issue" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("What happened"), { target: { value: "Missed overtime" } });
    next(dialog);
    expect(onCreateCase).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Pay dispute" } });
    next(dialog);
    expect(dialog.queryByRole("option", { name: "Legal threat" })).toBeNull();
    const submit = review(dialog);
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(await screen.findByRole("heading", { name: "Issue created" })).toBeInTheDocument();
    expect(onCreateCase).toHaveBeenCalledTimes(1);
    expect(onCreateCase).toHaveBeenCalledWith(expect.objectContaining({ title: "Pay dispute", description: "Missed overtime" }));
  });

  it("refuses incomplete retaliation fields by naming each field and why, keeping what was typed", async () => {
    const onCreateCase = vi.fn();
    const submitRetaliationReport = vi.fn();
    render(
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled>
        <CasesView
          data={BASE_DATA}
          onCreateCase={onCreateCase}
          caseworkApi={{ submitRetaliationReport }}
          onMessages={vi.fn()}
          onUpdateCase={vi.fn()}
          onAddCaseUpdate={vi.fn()}
          onAddCaseFile={vi.fn()}
          onRemoveCaseFile={vi.fn()}
          onOpenCaseFile={vi.fn()}
        />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Start an issue" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "App locked me out" } });
    next(within(dialog));
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Issue type" }), { target: { value: "Account shut off" } });
    fireEvent.change(within(dialog).getByLabelText("Who shut off the account or sent the threat"), { target: { value: "A" } });
    next(within(dialog));

    // #15633: the day comes first; it is asked for and never taken to be today.
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Add the day it happened. Reminders in the app count from it.");
    expect(within(dialog).getByLabelText("Date it happened")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByLabelText("Date it happened")).toHaveAccessibleDescription("Required for this type of issue. Reminders in the app count from this day. Choose today or an earlier day, by the date on this device, no more than 3,650 days back (about 10 years).");
    fireEvent.change(within(dialog).getByLabelText("Date it happened"), { target: { value: "2026-12-01" } });
    next(within(dialog));
    expect(onCreateCase).not.toHaveBeenCalled();
    expect(submitRetaliationReport).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/Who shut off the account or sent the threat needs at least 2 characters/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/What happened before this is required/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/What the notice or threat says is required/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Who shut off the account or sent the threat")).toHaveValue("A");
    fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByLabelText("Title")).toHaveValue("App locked me out");
  });

  // #15633: tomorrow at noon is more than 24 hours away in the morning, and the report was then sent as today.
  it.each([["the chapter's clock", "America/New_York"], ["this device's clock", null]])("refuses tomorrow for these types by %s, and sends today as today", async (_name, zone) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-29T13:00:00Z") });
    try {
      const onCreateCase = vi.fn().mockResolvedValue({ caseId: "case-98", reference: "GR-2026-00098" });
      const submitRetaliationReport = vi.fn().mockResolvedValue({ id: "rep-98" });
      render(
        <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled>
          <MemberCaseWizard chapterTimeZone={zone} onCreate={onCreateCase} caseworkApi={{ submitRetaliationReport }} />
        </LanguageProvider>,
      );
      const form = within(document.body);
      fireEvent.change(form.getByLabelText("Title"), { target: { value: "Account locked" } });
      fireEvent.change(form.getByLabelText("Date it happened"), { target: { value: "2026-12-30" } });
      next(form);
      fireEvent.change(form.getByRole("combobox", { name: "Issue type" }), { target: { value: "Account shut off" } });
      fireEvent.change(form.getByLabelText("Who shut off the account or sent the threat"), { target: { value: "Fleet Ops" } });
      fireEvent.change(form.getByLabelText("What happened before this"), { target: { value: "Spoke with coworkers about unpaid waiting time." } });
      fireEvent.change(form.getByLabelText("What the notice or threat says"), { target: { value: "Account disabled immediately." } });
      next(form);
      expect(form.getByRole("alert")).toHaveTextContent("Choose the day it happened: today or earlier.");
      expect(form.getByLabelText("Date it happened")).toHaveAttribute("max", "2026-12-29");
      fireEvent.change(form.getByLabelText("Date it happened"), { target: { value: "2026-12-29" } });
      fireEvent.click(review(form));
      await waitFor(() => expect(submitRetaliationReport).toHaveBeenCalledTimes(1));
      expect(onCreateCase.mock.calls[0][0]).toMatchObject({ incidentDate: "2026-12-29" });
      expect(submitRetaliationReport.mock.calls[0][0].incidentAt).toMatch(/^2026-12-29T/);
    } finally { vi.useRealTimers(); }
  });

  // #15633, from the review of #16957: the first step keeps the second step's rules once one of these types is chosen.
  describe.each(["en", "es"])("the day on both steps (%s)", (lang) => {
    const say = (key) => caseIntakeCatalogue[lang][`caseIntake.${key}`];
    // 3,650 days before the chapter's December 29, 2026: the day itself, not "10 years".
    const RANGE = {
      en: "Choose a day from Dec 31, 2016 through today, by your campaign’s clock.",
      es: "Elige un día desde el 31 dic 2016 hasta hoy, según la hora de tu campaña.",
    }[lang];
    const NO_CLOCK = {
      en: "Choose today or an earlier day, by the date on this device, no more than 3,650 days back (about 10 years).",
      es: "Elige hoy o un día anterior, según la fecha de este dispositivo, hasta 3.650 días atrás (unos 10 años).",
    }[lang];
    const NOT_YET = {
      en: "Today’s date can’t be sent yet because your campaign’s time zone isn’t available. If it happened today, leave this form open and try again in 2 hours.",
      es: "La fecha de hoy todavía no se puede enviar porque la zona horaria de tu campaña no está disponible. Si pasó hoy, deja abierto este formulario y vuelve a intentarlo dentro de 2 horas.",
    }[lang];
    const REQUIRED = {
      en: "Required for this type of issue. Reminders in the app count from this day.",
      es: "Obligatoria para este tipo de asunto. Los recordatorios de la aplicación cuentan desde este día.",
    }[lang];
    const HELP = `${REQUIRED} ${RANGE}`;
    const day = () => screen.getByLabelText(say("incidentDate"));
    const type = (field, value) => fireEvent.change(field, { target: { value } });
    const press = (key) => fireEvent.click(screen.getByRole("button", { name: say(`wizard.${key}`) }));
    const refusedWith = (words) => {
      expect(screen.getByRole("alert")).toHaveTextContent(words);
      expect(day()).toHaveAttribute("aria-invalid", "true");
    };
    const pick = (value) => type(screen.getByRole("combobox", { name: lang === "en" ? "Issue type" : "Tipo de asunto" }), value);
    const report = () => {
      type(screen.getByLabelText(say("shutOffPerson")), "Fleet Ops");
      type(screen.getByLabelText(say("shutOffActivity")), "Spoke with coworkers about unpaid waiting time.");
      type(screen.getByLabelText(say("shutOffAction")), "Account disabled immediately.");
    };
    const open = (enabled = true, zone = "America/New_York") => {
      const onCreate = vi.fn().mockResolvedValue({ caseId: "case-97", reference: "GR-2026-00097" });
      const submitRetaliationReport = vi.fn().mockResolvedValue({ id: "rep-97" });
      render(
        <LanguageProvider lang={lang} caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled={enabled}>
          <MemberCaseWizard chapterTimeZone={zone} onCreate={onCreate} caseworkApi={{ submitRetaliationReport }} />
        </LanguageProvider>,
      );
      type(screen.getByLabelText(say("title")), "Account locked");
      return { onCreate, submitRetaliationReport };
    };
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-29T13:00:00Z") }); });
    afterEach(() => { vi.useRealTimers(); });

    describe.each(["Account shut off", "Legal threat"])("%s", (chosen) => {
      it("asks for the day after Back, through today, and marks tomorrow", () => {
        const { onCreate, submitRetaliationReport } = open();
        press("next");
        pick(chosen);
        press("back");
        expect(day()).toBeRequired();
        expect(day()).toHaveAttribute("max", "2026-12-29");
        expect(day()).toHaveAccessibleDescription(HELP);
        expect(screen.queryByText(say("wizard.incidentHelp"))).toBeNull();
        type(day(), "2026-12-30");
        press("next");
        refusedWith(say("shutOffDayPast"));
        type(day(), "2026-12-29");
        expect(day()).not.toHaveAttribute("aria-invalid");
        press("next");
        expect(screen.getByRole("heading", { name: say("wizard.contract") })).toBeInTheDocument();
        expect(onCreate).not.toHaveBeenCalled();
        expect(submitRetaliationReport).not.toHaveBeenCalled();
      });

      it("states the days it takes on both steps before any refusal", () => {
        open();
        press("next");
        pick(chosen);
        expect(day()).toHaveAccessibleDescription(HELP);
        press("back");
        expect(day()).toHaveAccessibleDescription(HELP);
        expect(screen.queryByRole("alert")).toBeNull();
      });

      it("names the earliest day it takes: that day passes, the day before is refused with the same day named", () => {
        vi.setSystemTime(new Date("2026-12-31T17:00:00Z"));
        const range = lang === "en" ? "Choose a day from Jan 2, 2017 through today, by your campaign’s clock."
          : "Elige un día desde el 2 ene 2017 hasta hoy, según la hora de tu campaña.";
        const { onCreate } = open();
        press("next");
        pick(chosen);
        report();
        const named = () => {
          expect(day()).toHaveAccessibleDescription(`${REQUIRED} ${range}`);
          expect(day()).toHaveAttribute("min", "2017-01-02");
        };
        named();
        type(day(), "2017-01-01");
        press("next");
        refusedWith(range);
        press("back");
        named();
        expect(screen.queryByRole("alert")).toBeNull();
        press("next");
        refusedWith(range);
        type(day(), "2017-01-02");
        press("next");
        expect(screen.getByRole("heading", { name: say("wizard.contract") })).toBeInTheDocument();
        press("next");
        expect(screen.getByRole("heading", { name: say("wizard.remedy") })).toBeInTheDocument();
        expect(onCreate).not.toHaveBeenCalled();
      });

      it("promises no chapter clock and no date without the chapter's time zone, also when the server refuses the day", async () => {
        const { onCreate } = open(true, null);
        onCreate.mockReset().mockRejectedValue(Object.assign(new Error("Create issue failed: incident date out of range"), { code: "22023", status: 400 }));
        press("next");
        pick(chosen);
        report();
        expect(day()).toHaveAccessibleDescription(`${REQUIRED} ${NO_CLOCK}`);
        press("back");
        expect(day()).toHaveAccessibleDescription(`${REQUIRED} ${NO_CLOCK}`);
        expect(day()).not.toHaveAttribute("min");
        type(day(), "2010-01-01");
        press("next");
        press("next");
        press("next");
        fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Create issue" : "Crear asunto" }));
        expect(await screen.findByRole("alert")).toHaveTextContent(NO_CLOCK);
        refusedWith(NO_CLOCK);
        expect(screen.getByRole("heading", { name: say("wizard.facts") })).toBeInTheDocument();
      });

      it("says why today cannot be sent yet on a device far ahead of UTC, and takes it two hours later", () => {
        const options = Intl.DateTimeFormat.prototype.resolvedOptions;
        const device = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function () { return { ...options.call(this), timeZone: "Pacific/Kiritimati" }; });
        try {
          vi.setSystemTime(new Date("2026-12-29T10:30:00Z")); // 12:30 AM on December 30 there
          const { onCreate } = open(true, null);
          press("next");
          pick(chosen);
          report();
          expect(day()).toHaveAccessibleDescription(`${REQUIRED} ${NO_CLOCK} ${NOT_YET}`);
          type(day(), "2026-12-30");
          press("next");
          refusedWith(NOT_YET);
          press("back");
          expect(day()).toHaveAccessibleDescription(`${REQUIRED} ${NO_CLOCK} ${NOT_YET}`);
          press("next");
          refusedWith(NOT_YET);
          type(day(), "2026-12-31");
          press("next");
          refusedWith(say("shutOffDayPast"));
          type(day(), "2026-12-30");
          vi.setSystemTime(new Date("2026-12-29T12:30:00Z"));
          press("next");
          expect(screen.getByRole("heading", { name: say("wizard.contract") })).toBeInTheDocument();
          expect(day()).toHaveAccessibleDescription(`${REQUIRED} ${NO_CLOCK}`);
          press("next");
          expect(screen.getByRole("heading", { name: say("wizard.remedy") })).toBeInTheDocument();
          expect(onCreate).not.toHaveBeenCalled();
        } finally { device.mockRestore(); }
      });

      // The type can only be changed on the second step: nobody has to make a day up to get back there.
      it("lets a type chosen by mistake be changed to Pay after Back, with no day", async () => {
        const { onCreate, submitRetaliationReport } = open();
        press("next");
        pick(chosen);
        press("back");
        type(day(), "2026-12-30");
        press("next");
        refusedWith(say("shutOffDayPast"));
        type(day(), "");
        press("next");
        expect(screen.getByRole("heading", { name: say("wizard.contract") })).toBeInTheDocument();
        expect(screen.queryByRole("alert")).toBeNull();
        report();
        press("next");
        refusedWith(say("shutOffDayRequired"));
        expect(onCreate).not.toHaveBeenCalled();
        pick("Pay");
        press("next");
        press("next");
        fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Create issue" : "Crear asunto" }));
        await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
        expect(onCreate.mock.calls[0][0]).toMatchObject({ caseType: "Pay", incidentDate: "" });
        expect(submitRetaliationReport).not.toHaveBeenCalled();
      });

      it("refuses a blank day at Create and returns to the second step", () => {
        const onCreate = vi.fn();
        const kept = {
          ...EMPTY_MEMBER_CASE_WIZARD, step: 3,
          draft: { ...EMPTY_MEMBER_CASE_WIZARD.draft, title: "Account locked", caseType: chosen },
          report: { managementPerson: "Fleet Ops", protectedActivity: "Spoke with coworkers about pay.", adverseAction: "Account disabled immediately." },
        };
        function Kept() {
          const [state, setState] = useState(kept);
          return <MemberCaseWizard chapterTimeZone="America/New_York" draftState={state} setDraftState={setState} onCreate={onCreate} caseworkApi={{ submitRetaliationReport: vi.fn() }} />;
        }
        render(<LanguageProvider lang={lang} caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled><Kept /></LanguageProvider>);
        fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Create issue" : "Crear asunto" }));
        expect(screen.getByRole("heading", { name: say("wizard.contract") })).toBeInTheDocument();
        refusedWith(say("shutOffDayRequired"));
        expect(onCreate).not.toHaveBeenCalled();
      });

      it("says what days it takes on each step when the day is more than 10 years ago", () => {
        const { onCreate } = open();
        press("next");
        pick(chosen);
        report();
        type(day(), "2010-01-01");
        press("next");
        refusedWith(RANGE);
        press("back");
        press("next");
        refusedWith(RANGE);
        expect(onCreate).not.toHaveBeenCalled();
      });

      it("says the same on the first step when the server refuses the day", async () => {
        const { onCreate, submitRetaliationReport } = open();
        onCreate.mockReset().mockRejectedValue(Object.assign(new Error("Create issue failed: incident date out of range"), { code: "22023", status: 400 }));
        press("next");
        pick(chosen);
        report();
        type(day(), "2026-12-01");
        press("next");
        press("next");
        fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Create issue" : "Crear asunto" }));
        expect(await screen.findByRole("alert")).toHaveTextContent(RANGE);
        expect(screen.getByRole("heading", { name: say("wizard.facts") })).toBeInTheDocument();
        refusedWith(RANGE);
        expect(day()).toHaveValue("2026-12-01");
        expect(onCreate).toHaveBeenCalledTimes(1);
        expect(submitRetaliationReport).not.toHaveBeenCalled();
      });
    });

    it.each([["another case type", true], ["the switch off", false]])("keeps the day optional through tomorrow, with the old message, for %s", (_name, enabled) => {
      open(enabled);
      press("next");
      pick("Pay");
      expect(screen.queryByLabelText(say("incidentDate"))).toBeNull();
      press("back");
      expect(day()).not.toBeRequired();
      expect(day()).toHaveAttribute("max", "2026-12-30");
      expect(day()).toHaveAccessibleDescription(say("wizard.incidentHelp"));
      type(day(), "2010-01-01");
      press("next");
      refusedWith(say("wizard.incidentError"));
      for (const passes of ["2026-12-30", ""]) {
        type(day(), passes);
        press("next");
        expect(screen.getByRole("heading", { name: say("wizard.contract") })).toBeInTheDocument();
        press("back");
      }
    });
  });

  it("sends nothing when the report could only name another day than the one typed", () => {
    // No chapter clock, and a device whose day is already the 30th while noon UTC of it is more than 24 hours away.
    // The device's zone is answered by Intl: process.env.TZ does nothing in a worker thread.
    const options = Intl.DateTimeFormat.prototype.resolvedOptions;
    const device = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function () { return { ...options.call(this), timeZone: "Pacific/Kiritimati" }; });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-29T10:30:00Z") });
    try {
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("Pacific/Kiritimati");
      const onCreateCase = vi.fn();
      render(
        <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled>
          <MemberCaseWizard chapterTimeZone={null} onCreate={onCreateCase} caseworkApi={{ submitRetaliationReport: vi.fn() }} />
        </LanguageProvider>,
      );
      const form = within(document.body);
      fireEvent.change(form.getByLabelText("Title"), { target: { value: "Account locked" } });
      next(form);
      fireEvent.change(form.getByRole("combobox", { name: "Issue type" }), { target: { value: "Account shut off" } });
      fireEvent.change(form.getByLabelText("Date it happened"), { target: { value: "2026-12-30" } });
      next(form);
      expect(form.getByRole("alert")).toHaveTextContent("Today’s date can’t be sent yet because your campaign’s time zone isn’t available.");
      expect(onCreateCase).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      device.mockRestore();
    }
  });

  it("opens the case and retaliation report, and retries only the report if report save fails", async () => {
    const onCreateCase = vi.fn().mockResolvedValue({ caseId: "case-99", reference: "GR-2026-00099" });
    const submitRetaliationReport = vi.fn()
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ id: "rep-1" });

    render(
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled>
        <CasesView
          data={BASE_DATA}
          verifyCreatedCase={vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)}
          onCreateCase={onCreateCase}
          caseworkApi={{ submitRetaliationReport }}
          onMessages={vi.fn()}
          onUpdateCase={vi.fn()}
          onAddCaseUpdate={vi.fn()}
          onAddCaseFile={vi.fn()}
          onRemoveCaseFile={vi.fn()}
          onOpenCaseFile={vi.fn()}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start an issue" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Cease and desist letter" } });
    next(within(dialog));
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Issue type" }), { target: { value: "Legal threat" } });
    fireEvent.change(within(dialog).getByLabelText("Date it happened"), { target: { value: "2026-12-01" } });
    fireEvent.change(within(dialog).getByLabelText("Who shut off the account or sent the threat"), { target: { value: "Staffing platform legal" } });
    fireEvent.change(within(dialog).getByLabelText("What happened before this"), { target: { value: "Compared shift pay rates with three coworkers." } });
    fireEvent.change(within(dialog).getByLabelText("What the notice or threat says"), { target: { value: "Email threatened legal action for discussing shift pay." } });
    fireEvent.click(review(within(dialog)));

    const recheck = await within(dialog).findByRole("button", { name: "Check issue again" });
    expect(submitRetaliationReport).not.toHaveBeenCalled();
    expect(onCreateCase.mock.calls[0][0]).not.toHaveProperty("managementPerson");
    fireEvent.click(recheck);
    await waitFor(() => expect(submitRetaliationReport).toHaveBeenCalledTimes(1));
    expect(onCreateCase).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/GR-2026-00099/);
    expect(within(dialog).getByLabelText("Who shut off the account or sent the threat")).toHaveValue("Staffing platform legal");

    // Case and report carry the day the member gave.
    expect(onCreateCase.mock.calls[0][0]).toMatchObject({ incidentDate: "2026-12-01" });
    expect(submitRetaliationReport.mock.calls[0][0].incidentAt).toMatch(/^2026-12-01T/);
    const firstKey = submitRetaliationReport.mock.calls[0][0].idempotencyKey;
    // Case type and title stay locked while retrying the pending retaliation report.
    expect(within(dialog).getByRole("combobox", { name: "Issue type" })).toBeDisabled();
    expect(within(dialog).getByLabelText("Title")).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry saving retaliation report" }));

    await waitFor(() => expect(submitRetaliationReport).toHaveBeenCalledTimes(2));
    // Must not open a duplicate case on retry and must reuse the same idempotency key.
    expect(onCreateCase).toHaveBeenCalledTimes(1);
    expect(submitRetaliationReport.mock.calls[1][0]).toMatchObject({
      caseId: "case-99",
      idempotencyKey: firstKey,
      managementPerson: "Staffing platform legal",
    });
    expect(await screen.findByRole("heading", { name: "Issue created" })).toBeInTheDocument();
  });

  it("allocates a fresh idempotency key if the member edits a retaliation field before retrying", async () => {
    const onCreateCase = vi.fn().mockResolvedValue({ caseId: "case-100", reference: "GR-2026-00100" });
    const submitRetaliationReport = vi.fn()
      .mockRejectedValueOnce(new Error("rejected"))
      .mockResolvedValueOnce({ id: "rep-2" });

    render(
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled>
        <CasesView
          data={BASE_DATA}
          onCreateCase={onCreateCase}
          caseworkApi={{ submitRetaliationReport }}
          onMessages={vi.fn()}
          onUpdateCase={vi.fn()}
          onAddCaseUpdate={vi.fn()}
          onAddCaseFile={vi.fn()}
          onRemoveCaseFile={vi.fn()}
          onOpenCaseFile={vi.fn()}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start an issue" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Account locked" } });
    next(within(dialog));
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Issue type" }), { target: { value: "Account shut off" } });
    fireEvent.change(within(dialog).getByLabelText("Date it happened"), { target: { value: "2026-12-01" } });
    fireEvent.change(within(dialog).getByLabelText("Who shut off the account or sent the threat"), { target: { value: "Fleet Ops" } });
    fireEvent.change(within(dialog).getByLabelText("What happened before this"), { target: { value: "Spoke with coworkers about unpaid waiting time." } });
    fireEvent.change(within(dialog).getByLabelText("What the notice or threat says"), { target: { value: "Account disabled immediately." } });
    fireEvent.click(review(within(dialog)));

    await waitFor(() => expect(submitRetaliationReport).toHaveBeenCalledTimes(1));
    const firstKey = submitRetaliationReport.mock.calls[0][0].idempotencyKey;

    fireEvent.change(within(dialog).getByLabelText("Who shut off the account or sent the threat"), { target: { value: "Fleet Ops Regional Manager" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry saving retaliation report" }));

    await waitFor(() => expect(submitRetaliationReport).toHaveBeenCalledTimes(2));
    expect(onCreateCase).toHaveBeenCalledTimes(1);
    expect(submitRetaliationReport.mock.calls[1][0].idempotencyKey).not.toBe(firstKey);
    expect(submitRetaliationReport.mock.calls[1][0].managementPerson).toBe("Fleet Ops Regional Manager");
  });

  // This case type starts no legal deadline: only the app's reminders count from the day.
  it.each([["en", /Reminders in the app count from/, /deadline/i], ["es", /Los recordatorios de la aplicación cuentan desde/, /plazo|fecha límite/i]])("says in %s that reminders count from the day, and calls it no deadline", (lang, says, never) => {
    for (const key of ["shutOffDayRequired", "shutOffDayHelp", "shutOffDayStaffHelp"]) {
      expect(caseIntakeCatalogue[lang][`caseIntake.${key}`]).toMatch(says);
      expect(caseIntakeCatalogue[lang][`caseIntake.${key}`]).not.toMatch(never);
    }
  });

  it("does not show member-directed calm steps in steward-for-member intake", () => {
    render(
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled>
        <form><CaseDetailsFields grouped /></form>
      </LanguageProvider>,
    );
    const why = "Reminders in the app count from this day. Without it, the issue gets no filing reminders.";
    expect(screen.queryByText(why)).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Issue type" }), { target: { value: "Account shut off" } });
    // #15633: staff are told what the missing day costs, and may still open the case without it.
    expect(screen.getByLabelText("Date it happened")).toHaveAccessibleDescription(why);
    expect(screen.getByLabelText("Date it happened")).not.toBeRequired();
    expect(screen.queryByRole("heading", { name: "What to do right now" })).toBeNull();
    expect(screen.queryByText(/Tell your committee member before replying/i)).toBeNull();
  });

  it.each(["Account shut off", "Legal threat"])("shows the calm steps on an existing %s case only while enabled", (type) => {
    const onMessages = vi.fn();
    const data = {
      ...BASE_DATA,
      cases: [{
        id: "case-shutoff-1",
        reference: "GR-2026-00101",
        title: "Account deactivated after pay chat",
        type,
        step: "Intake",
        status: "active",
        deadline: "Not set",
        deadlineValue: null,
        ulpDeadline: "2027-06-12",
        retaliationFlagged: true,
        updates: [],
        files: [],
      }],
    };
    const view = (enabled) => (
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled={enabled}>
        <CasesView
          data={data}
          onCreateCase={vi.fn()}
          onMessages={onMessages}
          onUpdateCase={vi.fn()}
          onAddCaseUpdate={vi.fn()}
          onAddCaseFile={vi.fn()}
          onRemoveCaseFile={vi.fn()}
          onOpenCaseFile={vi.fn()}
        />
      </LanguageProvider>
    );
    const { rerender } = render(view());
    fireEvent.click(screen.getByRole("button", { name: /Account deactivated after pay chat/i }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByText("What to do right now")).toBeNull();
    rerender(view(true));
    expect(within(dialog).getByRole("heading", { name: "What to do right now" })).toBeInTheDocument();
    expect(within(dialog).getByText(/Save the notice/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Tell your committee member before replying/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Message your committee member" }));
    expect(onMessages).toHaveBeenCalledTimes(1);
    rerender(view(false));
    expect(within(screen.getByRole("dialog")).queryByText("What to do right now")).toBeNull();
  });

  it("shows the ULP filing deadline on unassigned cases in the steward queue", async () => {
    const api = {
      openCaseForMember: vi.fn(),
      searchCaseMembers: vi.fn(),
      claimCase: vi.fn(),
      listUnassignedCases: vi.fn().mockResolvedValue({
        state: "ready",
        rows: [{
          id: "c-unassigned",
          reference: "GR-2026-00202",
          title: "Account shut off · Intake",
          caseType: "Account shut off",
          step: "Intake",
          deadline: null,
          ulpDeadline: "2027-06-12",
          retaliationFlagged: true,
          memberName: "Maya Lin",
        }],
      }),
    };
    render(
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled>
        <StewardCaseIntake api={api} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.getByText(/GR-2026-00202/)).toBeInTheDocument());
    expect(screen.getByText(/Estimated ULP filing date: Jun 12, 2027/)).toBeInTheDocument();
  });

  it("hides the unassigned queue ULP deadline chip while the release switch is held", async () => {
    const api = {
      openCaseForMember: vi.fn(),
      searchCaseMembers: vi.fn(),
      claimCase: vi.fn(),
      listUnassignedCases: vi.fn().mockResolvedValue({
        state: "ready",
        rows: [{
          id: "c-held",
          reference: "GR-2026-00203",
          title: "Pay · Intake",
          caseType: "Pay",
          step: "Intake",
          deadline: null,
          ulpDeadline: "2027-06-12",
          retaliationFlagged: true,
          memberName: "Maya Lin",
        }],
      }),
    };
    render(
      <LanguageProvider lang="en" caseTypes={FULL_CATALOG} shutOffAndLegalThreatEnabled={false}>
        <StewardCaseIntake api={api} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.getByText(/GR-2026-00203/)).toBeInTheDocument());
    expect(screen.queryByText(/Filing deadline/i)).toBeNull();
  });

  it("validates control characters and translates both starter labels cleanly without a catalog", () => {
    const invalid = validateShutOffRetaliationFields({
      managementPerson: "Bad\u0007Name",
      protectedActivity: "Discussed wages with coworkers",
      adverseAction: "Received legal threat email",
      requestedSupport: "ok",
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toEqual({ managementPerson: "invalidChars", requestedSupport: "tooShort" });
    expect(caseTypeLabel("Account shut off", (key) => key)).toBe("cases.typeAccountShutOff");
    expect(caseTypeLabel("Legal threat", (key) => key)).toBe("cases.typeLegalThreat");
  });
});
