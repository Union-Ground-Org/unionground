// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, web reads of
// localized records, slice 5 (Tasks): a task template's labels take the
// reader's language from the shared list through the one rule in
// bilingualContent.js. English and Spanish read as before; a blank or
// whitespace-only Spanish label shows the English, and a language outside
// the list reads the English, never another language's text.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { DEMO_TASK_TEMPLATES } from "../src/lib/taskTemplates.js";
import { fireEvent } from "@testing-library/react";
import { TaskTemplateDialog, TaskTemplatePanel, TaskTypeConversionPanel } from "../src/views/TaskTemplateDialog.jsx";

afterEach(cleanup);

const base = DEMO_TASK_TEMPLATES.find((item) => item.key === "document_request");
const withLabel = (label) => ({ ...base, label });

function choiceText(lang, template) {
  const shown = lang === "fr" ? "en" : lang;
  render(<LanguageProvider lang={shown}>
    <TaskTemplateDialog templates={[template]} workstreams={["Representation"]} lang={lang} t={(key, vars) => translate(shown, key, vars)} />
  </LanguageProvider>);
  return screen.getAllByRole("button").map((node) => node.textContent).join(" | ");
}

describe("task template labels", () => {
  it("reads English and Spanish as before", () => {
    expect(choiceText("en", withLabel({ en: "Document Request", es: "Solicitud de documento" }))).toContain("Document Request");
    cleanup();
    expect(choiceText("es", withLabel({ en: "Document Request", es: "Solicitud de documento" }))).toContain("Solicitud de documento");
  });

  it("shows the English to a Spanish reader when the Spanish label is blank or spaces", () => {
    for (const blank of ["", "   ", null, undefined]) {
      const text = choiceText("es", withLabel({ en: "Document Request", es: blank }));
      expect(text).toContain("Document Request");
      cleanup();
    }
  });

  it("reads the English for a language outside the list, even when the template carries that language", () => {
    const text = choiceText("fr", withLabel({ en: "Document Request", es: "Solicitud de documento", fr: "Demande de document" }));
    expect(text).toContain("Document Request");
    expect(text).not.toContain("Demande de document");
    expect(text).not.toContain("Solicitud de documento");
  });
});

describe("task template panel, steps, checklist and conversion text", () => {
  const blankSpanish = (template) => ({
    ...template,
    label: { ...template.label, es: "  " },
    flow: template.flow.map((step) => ({ ...step, label: { ...step.label, es: " " } })),
    checklist: template.checklist.map((item) => ({ ...item, label: { ...item.label, es: "" } })),
  });
  const followUp = DEMO_TASK_TEMPLATES.find((item) => item.key === "member_follow_up");
  const es = (key, vars) => translate("es", key, vars);

  it("names the current step in the panel in English when its Spanish is blank", () => {
    render(<LanguageProvider lang="es"><TaskTemplatePanel task={{ id: "task-1", status: "to_do" }} template={blankSpanish(followUp)}
      details={{ flowStep: followUp.flow[0].key }} lang="es" t={es} /></LanguageProvider>);
    expect(screen.getByText(es("taskTemplates.currentStep", { step: followUp.flow[0].label.en }))).toBeInTheDocument();
  });

  it("names the starting step and the checklist in English in the dialog preview when their Spanish is blank", () => {
    const template = blankSpanish(followUp);
    render(<LanguageProvider lang="es"><TaskTemplateDialog templates={[template]} workstreams={["Representation"]} lang="es" t={es} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(followUp.label.en) }));
    expect(screen.getByText(es("taskTemplates.startsAt", { step: followUp.flow[0].label.en }))).toBeInTheDocument();
    for (const item of followUp.checklist) expect(screen.getByText(item.label.en)).toBeInTheDocument();
  });

  it("names the conversion target in Spanish, and in English when its Spanish is blank", () => {
    const view = render(<LanguageProvider lang="es"><TaskTypeConversionPanel template={followUp} templates={[followUp]} lang="es" t={es} onConvert={() => {}} onCancel={() => {}} /></LanguageProvider>);
    expect(view.container.textContent).toContain(followUp.label.es);
    cleanup();
    const blank = render(<LanguageProvider lang="es"><TaskTypeConversionPanel template={blankSpanish(followUp)} templates={[blankSpanish(followUp)]} lang="es" t={es} onConvert={() => {}} onCancel={() => {}} /></LanguageProvider>);
    expect(blank.container.textContent).toContain(followUp.label.en);
  });
});
