// BUG-UG-SURVEY-CHOICE-QUESTIONS-NOT-SAVED-20261030 (#6552): the
// "Options, one per line" box re-parsed its text on every keystroke, so a
// typed line break or space vanished before the next character and every
// choice question reached save_organization_survey_draft with one option
// ("YesNoNotsure"), which the database refused with HTTP 400. These cases
// type one character at a time, the way a person does, instead of setting
// the whole value at once (which is how the older UI cases missed it).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

const staffSnapshot = {
  surveys: [], livePolls: [], pulsePrompts: [], channels: [], members: [],
  presence: { online: 0 }, delivery: {},
};
const surveyTerms = { "term.chapter": "branch", "term.worksite": "site" };

function staffClient({ saveError = null, draft = null, publish = null, workplaceOptions = null, loadProfile = null } = {}) {
  return {
    rpc: vi.fn(async (name, args) => {
      if (name === "get_staff_engagement_snapshot") return { data: { ...staffSnapshot, surveys: draft ? [{ id: draft.id, title: draft.title, status: "draft" }] : [] }, error: null };
      if (name === "get_organization_survey_draft") return { data: draft, error: null };
      if (name === "get_my_profile_details") return loadProfile ? loadProfile() : { data: { classification: null, workplaceOptions }, error: null };
      if (name === "save_organization_survey_draft") return saveError ? { data: null, error: saveError } : { data: { id: "saved-survey", ...args.p_draft }, error: null };
      if (name === "publish_organization_survey_with_operations") return publish?.(args);
      if (name === "get_weekly_question_selection_workspace") return { data: { policy: {}, items: [] }, error: null };
      return { data: {}, error: null };
    }),
  };
}

describe("Quarterly worker Pulse template", () => {
  it.each([
    ["en", "Use Quarterly worker Pulse", "Quarterly worker Pulse", "Yes", "What is your site / program / region?", "Branch Effectiveness", "I know how to reach my branch contact."],
    ["es", "Usar el Pulso trimestral de trabajadores", "Pulso trimestral de trabajadores", "Sí", "¿En qué lugar de trabajo, programa o región trabaja?", "Eficacia de la campaña", "Sé cómo comunicarme con mi contacto en la campaña."],
  ])("opens a complete editable quarterly draft in the reader's vocabulary without saving on selection (%s)", async (lang, button, title, yes, workPrompt, section, chapterPrompt) => {
    const client = staffClient({ workplaceOptions: { worksite: ["Central Worksite", "East Chapter"], classification: ["Technician", "Dispatcher"] } });
    render(<LanguageProvider lang={lang} labelOverrides={surveyTerms}><StaffEngagement client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: button }));
    expect(await screen.findByDisplayValue(title)).toBeInTheDocument();
    expect(screen.getByDisplayValue(workPrompt)).toBeVisible();
    expect(screen.getAllByDisplayValue(section)[0]).toBeVisible();
    expect(screen.getByDisplayValue(chapterPrompt)).toBeVisible();
    expect(savedDraft(client)).toBeUndefined();
    const add = screen.getByRole("button", { name: t(lang, "engagement.addQuestion") });
    expect(add).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(add);
    expect(await screen.findByRole("alert")).toHaveTextContent(t(lang, "engagement.surveyQuestionLimit", { maximum: 85 }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.saveDraft") }));
    await waitFor(() => expect(savedDraft(client)?.questions).toHaveLength(85));
    const { questions } = savedDraft(client);
    expect(questions[0]).toMatchObject({ label: workPrompt, options: [{ label: "Central Worksite", value: "choice-1" }, { label: "East Chapter", value: "choice-2" }] });
    expect(questions[1].options.map(({ label }) => label)).toEqual(["Technician", "Dispatcher"]);
    expect(questions[0].translations[lang === "en" ? "es" : "en"].label).toBe(lang === "en"
      ? "¿En qué lugar de trabajo, programa o región trabaja?" : "What is your site / program / region?");
    expect(questions[83].maxSelections).toBeNull();
    expect(questions[84].maxSelections).toBe(3);
    const yesChoice = questions[4].options.find(({ label }) => label === yes);
    expect(questions[9]).toMatchObject({ branchParentKey: questions[4].clientKey, branchValue: yesChoice.value });
    expect(client.rpc.mock.calls.find(([name]) => name === "configure_organization_survey_operations")?.[1].p_operations)
      .toMatchObject({ cadence: "quarterly" });
  });

  it.each([
    ["en", "Main site", "Direct service or care", () => ({ data: null, error: { message: "Profile request failed" } })],
    ["es", "Lugar de trabajo principal", "Atención directa", () => Promise.reject(new Error("Connection lost"))],
  ])("opens the draft with built-in choices when profile loading fails (%s)", async (lang, worksite, classification, loadProfile) => {
    const client = staffClient({ loadProfile });
    render(<LanguageProvider lang={lang} labelOverrides={surveyTerms}><StaffEngagement client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "engagement.useQuarterlyPulse") }));
    for (const [index, choice] of [worksite, classification].entries()) {
      const question = await screen.findByRole("group", { name: t(lang, "engagement.questionNumber", { number: index + 1 }) });
      const options = within(question).getByRole("textbox", { name: (name) => name.startsWith(t(lang, "engagement.optionsLines")) });
      expect(options.value.split("\n")).toContain(choice);
    }
    expect(savedDraft(client)).toBeUndefined();
  });
});

function typeInto(field, text) {
  for (const character of text) fireEvent.change(field, { target: { value: field.value + character } });
}

async function openNewSurvey(client) {
  render(<StaffEngagement client={client} />);
  fireEvent.click(await screen.findByRole("button", { name: "New survey" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Shift bid survey" } });
}

function choiceQuestion(number, type, prompt) {
  if (number > 1) fireEvent.click(screen.getByRole("button", { name: "Add question" }));
  const group = screen.getByRole("group", { name: `Question ${number}` });
  fireEvent.change(within(group).getByLabelText("Prompt"), { target: { value: prompt } });
  fireEvent.change(within(group).getByLabelText("Type"), { target: { value: type } });
  return within(group).getByLabelText(/Options, one per line/);
}

function savedDraft(client) {
  return client.rpc.mock.calls.find(([name]) => name === "save_organization_survey_draft")?.[1].p_draft;
}

describe("survey editor publish feedback", () => {
  it.each(["en", "es"])("keeps a publish refusal beside the controls until a retry (%s)", async (lang) => {
    const publish = vi.fn().mockReturnValueOnce({ data: null, error: { code: "23505", message: "survey period conflict" } })
      .mockReturnValueOnce({ data: { id: "published-survey" }, error: null });
    const announce = vi.fn();
    render(<LanguageProvider lang={lang}><StaffEngagement client={staffClient({ publish })} onNotice={announce} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "engagement.newSurvey") }));
    const button = screen.getByRole("button", { name: t(lang, "engagement.publishSurvey") });
    const editor = within(button.closest("form"));
    const title = editor.getByLabelText(t(lang, "engagement.title"));
    const prompt = editor.getByLabelText(t(lang, "engagement.prompt"));
    const period = editor.getByLabelText(t(lang, "engagement.periodKey"));
    const conflict = t(lang, "engagement.surveyPeriodConflict", { period: period.value });
    fireEvent.change(title, { target: { value: "Relief pool survey" } });
    fireEvent.change(prompt, { target: { value: "Which shift works?" } });
    fireEvent.change(editor.getByLabelText(t(lang, "engagement.surveyCloses")), { target: { value: "2099-12-31T18:00" } });
    button.focus();
    fireEvent.click(button);

    const refusal = await editor.findByRole("alert");
    expect(refusal).toHaveTextContent(conflict);
    expect(screen.getAllByText(conflict)).toHaveLength(1);
    expect(announce).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
    expect(title).toHaveValue("Relief pool survey");
    expect(prompt).toHaveValue("Which shift works?");

    fireEvent.change(period, { target: { value: "2099-Q4" } });
    fireEvent.click(button);
    expect(await screen.findByText(t(lang, "engagement.surveyPublished"))).toBeInTheDocument();
    expect(screen.queryByText(conflict)).not.toBeInTheDocument();
    expect(publish).toHaveBeenCalledTimes(2);
  });
});

describe("survey choice questions keep their typed options", () => {
  it("saves an authored option and its translation under one choice value", async () => {
    const client = staffClient();
    await openNewSurvey(client);
    typeInto(choiceQuestion(1, "radio", "Which shift?"), "Day\nNight");
    const group = screen.getByRole("group", { name: "Question 1" });
    fireEvent.click(within(group).getByText("Spanish translation (optional)"));
    fireEvent.change(await within(group).findByLabelText("Prompt in Spanish"), { target: { value: "¿En qué turno?" } });
    fireEvent.change(within(group).getByLabelText("“Night” in Spanish"), { target: { value: "Nocturno" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(savedDraft(client)?.questions[0]).toMatchObject({
      label: "Which shift?", translations: { es: { label: "¿En qué turno?" } },
      options: [{ value: "choice-1", label: "Day" }, { value: "choice-2", label: "Night", translations: { es: { label: "Nocturno" } } }],
    }));
  });

  it("keeps line breaks and spaces while typing, and saves one-choice, multiple-choice and dropdown questions with three options", async () => {
    const client = staffClient();
    await openNewSurvey(client);
    const types = [["radio", "Which shift do you want?"], ["checkbox", "Which days work?"], ["dropdown", "Which garage?"]];
    for (const [at, [type, prompt]] of types.entries()) {
      const options = choiceQuestion(at + 1, type, prompt);
      typeInto(options, "Yes\n");
      expect(options.value).toBe("Yes\n");
      typeInto(options, "No\nNot ");
      expect(options.value).toBe("Yes\nNo\nNot ");
      typeInto(options, "sure");
      expect(options.value).toBe("Yes\nNo\nNot sure");
    }
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(savedDraft(client)).toBeTruthy());
    const questions = savedDraft(client).questions;
    expect(questions.map(({ type }) => type)).toEqual(["radio", "checkbox", "dropdown"]);
    for (const question of questions) expect(question.options).toEqual([
      { value: "choice-1", label: "Yes" }, { value: "choice-2", label: "No" }, { value: "choice-3", label: "Not sure" },
    ]);
    // The raw box text is editor state only; it never reaches the database.
    for (const question of questions) expect(question).not.toHaveProperty("optionsText");
    expect(await screen.findByText("Survey draft saved.")).toBeInTheDocument();
  });

  it("names the question, field and reason and sends nothing when a choice question has one option", async () => {
    const client = staffClient();
    await openNewSurvey(client);
    const first = screen.getByRole("group", { name: "Question 1" });
    fireEvent.change(within(first).getByLabelText("Prompt"), { target: { value: "How are we doing?" } });
    const options = choiceQuestion(2, "dropdown", "Which garage?");
    typeInto(options, "Central");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    const controls = screen.getByRole("button", { name: "Save draft" }).parentElement;
    expect(await within(controls.parentElement).findByRole("alert")).toHaveTextContent("Survey could not be saved. Question 2, Options, one per line: a dropdown needs 2 to 50 choices, one per line.");
    expect(savedDraft(client)).toBeUndefined();
  });

  it("reads a database refusal into the field and reason instead of a bare failure", async () => {
    const client = staffClient({ saveError: { code: "22023", message: "survey option values must be unique" } });
    await openNewSurvey(client);
    typeInto(choiceQuestion(1, "radio", "Which shift?"), "Day\nNight");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    const form = screen.getByRole("button", { name: "Save draft" }).closest("form");
    expect(await within(form).findByRole("alert")).toHaveTextContent("Survey could not be saved. Options, one per line: each option must be different.");
  });

  it("keeps the plain failure line for a refusal that is not an authoring rule", async () => {
    const client = staffClient({ saveError: { code: "42501", message: "not authorized" } });
    await openNewSurvey(client);
    typeInto(choiceQuestion(1, "radio", "Which shift?"), "Day\nNight");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    expect(await screen.findByText("Survey could not be saved.")).toBeInTheDocument();
  });

  // #12429: a choice value freed by editing a saved draft is
  // never handed to a different option, and a question shown after a removed
  // answer is named instead of saved pointing at nothing.
  const shiftDraft = (questions) => ({
    id: "draft-shift", title: "Shift bid survey", description: "", privacyMinResponses: 3, status: "draft",
    questions: [
      { id: "q1", clientKey: "question-a", type: "radio", label: "Which shift?", required: true, sectionKey: "section-1",
        options: [{ value: "choice-1", label: "Day" }, { value: "choice-2", label: "Night" }] },
      ...questions,
    ],
  });

  it("numbers a replacement option above the saved ones instead of reusing a freed value", async () => {
    const client = staffClient({ draft: shiftDraft([]) });
    render(<StaffEngagement client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const group = await screen.findByRole("group", { name: "Question 1" });
    fireEvent.change(within(group).getByLabelText(/Options, one per line/), { target: { value: "Evening\nNight" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(savedDraft(client)?.questions[0].options).toEqual([
      { value: "choice-3", label: "Evening" }, { value: "choice-2", label: "Night" },
    ]));
    expect(savedDraft(client).questions[0]).not.toHaveProperty("choiceFloor");
  });

  it("names a question that follows a removed answer and sends nothing", async () => {
    const follower = { id: "q2", clientKey: "question-b", type: "paragraph", label: "What makes days hard?", required: false,
      sectionKey: "section-1", branchParentKey: "question-a", branchValue: "choice-1", options: [] };
    const client = staffClient({ draft: shiftDraft([follower]) });
    render(<StaffEngagement client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const group = await screen.findByRole("group", { name: "Question 1" });
    fireEvent.change(within(group).getByLabelText(/Options, one per line/), { target: { value: "Evening\nNight" } });
    // Publish is a plain button, so the browser's own required check on the
    // answer list does not stop it; the editor has to.
    fireEvent.click(screen.getByRole("button", { name: t("en", "engagement.publishSurvey") }));
    const controls = screen.getByRole("button", { name: "Save draft" }).parentElement;
    expect(await within(controls.parentElement).findByRole("alert")).toHaveTextContent(/Question 2/);
    expect(savedDraft(client)).toBeUndefined();
    expect(client.rpc.mock.calls.some(([name]) => name === "publish_organization_survey_with_operations")).toBe(false);
  });

  // #12429: the bargaining template's results read
  // matches answers to plain label options, so its draft keeps them.
  it("saves a bargaining template draft with its plain label options", async () => {
    const draft = {
      id: "draft-bargaining", title: "Bargaining priorities", description: "", privacyMinResponses: 25, status: "draft",
      questions: [{ id: "b1", clientKey: "bargaining-v1:priorities", type: "checkbox", label: "What matters most?", required: true,
        sectionKey: "bargaining-v1:priorities", options: ["Wages and raises", "Health coverage", "Scheduling"], maxSelections: 2 }],
    };
    const client = staffClient({ draft });
    render(<StaffEngagement client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("group", { name: "Question 1" });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(savedDraft(client)?.questions[0].options).toEqual(["Wages and raises", "Health coverage", "Scheduling"]));
  });

  // #12429: a question staff added to a bargaining survey
  // keeps plain options too, because the bargaining results read covers the
  // whole survey.
  it("keeps plain options on a question staff added to a bargaining survey", async () => {
    const draft = {
      id: "draft-bargaining-added", title: "Bargaining priorities", description: "", privacyMinResponses: 25, status: "draft",
      questions: [
        { id: "b1", clientKey: "bargaining-v1:priorities", type: "checkbox", label: "What matters most?", required: true,
          sectionKey: "bargaining-v1:priorities", options: ["Wages and raises", "Health coverage"], maxSelections: 1 },
        { id: "b2", clientKey: "question-shift", type: "radio", label: "Which shift?", required: false,
          sectionKey: "section-12", options: ["Day", "Night"] },
      ],
    };
    const client = staffClient({ draft });
    render(<StaffEngagement client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("group", { name: "Question 2" });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(savedDraft(client)?.questions.map((question) => question.options)).toEqual([
      ["Wages and raises", "Health coverage"], ["Day", "Night"],
    ]));
  });

  // #12429: an English survey saved before authored
  // languages existed stays English when a Spanish-screen steward edits it.
  it.each([
    ["an English draft", { title: "Shift bid survey", label: "Which shift?", options: ["Day", "Night"] }, "en"],
    ["a Spanish draft", { title: "Encuesta de turnos", label: "¿En qué turno?", options: ["Diurno", "Nocturno"] }, "es"],
  ])("reads the authored language of %s from its text, not from the editor's screen", async (_name, copy, expected) => {
    const draft = {
      id: "draft-old", title: copy.title, description: "", privacyMinResponses: 3, status: "draft", authoredLanguage: null,
      questions: [{ id: "q1", clientKey: "question-a", type: "radio", label: copy.label, required: true, options: copy.options, sectionKey: "section-1" }],
    };
    for (const screenLanguage of ["en", "es"]) {
      const client = staffClient({ draft });
      const { unmount } = render(<LanguageProvider lang={screenLanguage}><StaffEngagement client={client} /></LanguageProvider>);
      fireEvent.click(await screen.findByRole("button", { name: t(screenLanguage, "engagement.edit") }));
      await screen.findByRole("group", { name: new RegExp(screenLanguage === "es" ? "Pregunta 1" : "Question 1") });
      fireEvent.click(screen.getByRole("button", { name: t(screenLanguage, "engagement.saveDraft") }));
      await waitFor(() => expect(savedDraft(client)?.authoredLanguage).toBe(expected));
      unmount();
    }
  });

  it("shows a saved draft's options one per line and clears the box when the type stops taking options", async () => {
    const draft = {
      id: "draft-1", title: "Shift bid survey", description: "", privacyMinResponses: 3, status: "draft",
      questions: [{ id: "q1", clientKey: "question-a", type: "radio", label: "Which shift?", required: true, options: ["Day", "Night"], sectionKey: "section-1" }],
    };
    const client = staffClient({ draft });
    render(<StaffEngagement client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const group = await screen.findByRole("group", { name: "Question 1" });
    const options = within(group).getByLabelText(/Options, one per line/);
    expect(options.value).toBe("Day\nNight");
    fireEvent.change(within(group).getByLabelText("Type"), { target: { value: "checkbox" } });
    expect(within(group).getByLabelText(/Options, one per line/).value).toBe("Day\nNight");
    fireEvent.change(within(group).getByLabelText("Type"), { target: { value: "text" } });
    fireEvent.change(within(group).getByLabelText("Type"), { target: { value: "dropdown" } });
    expect(within(group).getByLabelText(/Options, one per line/).value).toBe("");
  });
});
