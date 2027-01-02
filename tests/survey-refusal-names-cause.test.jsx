// BUG-UG-ONE-CATCH-ALL-LINE-FOR-EVERY-REFUSAL-20261122 (#9464, W5-8):
// a refused survey save names the cause beside the buttons, never the server's
// sentence, and names each required question still unanswered and its section.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberEngagement } from "../src/features/engagement/MemberEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApi.js";

const client = () => ({ channel: vi.fn(() => ({ on: vi.fn(() => ({ subscribe: vi.fn(() => ({})) })) })), removeChannel: vi.fn() });
const refusal = (code, message) => new MemberApiError("Submit survey", { code, message });
const MISSING = "required survey questions are missing";

function snapshot(answers) {
  return {
    surveys: [{ id: "survey-1", title: "Workplace check", cadence: "one_off", session: { answers }, questions: [
      // No section key or title: the first section is "Questions".
      { id: "name", type: "text", label: "Your worksite", required: true },
      { id: "branch", type: "yes_no", label: "Follow up?" },
      { id: "why", type: "text", label: "Why", required: true, branchParentId: "branch", branchValue: "yes" },
      { id: "topics", type: "checkbox", label: "Topics that matter", required: true, options: ["Pay", "Safety"], sectionKey: "more", sectionTitle: "Priorities" },
    ] }],
  };
}

// Opens the survey and, unless told not to, moves to its second section.
async function openSurvey({ lang = "en", next = true, answers = next ? { name: "North" } : {} } = {}) {
  vi.spyOn(engagementApi, "loadMember").mockResolvedValue(snapshot(answers));
  render(<LanguageProvider lang={lang}><MemberEngagement client={client()} organizationId="org-1" /></LanguageProvider>);
  await screen.findByTestId("member-engagement");
  const survey = screen.getByRole("heading", { name: "Workplace check" }).closest("form");
  if (next) {
    fireEvent.click(within(survey).getByRole("button", { name: lang === "es" ? "Guardar y continuar" : "Save and continue" }));
    await within(survey).findByText(/Topics that matter/);
  }
  return survey;
}

async function submitRefused(survey, code, message) {
  engagementApi.submitSurveySession.mockRejectedValueOnce(refusal(code, message));
  fireEvent.submit(survey);
  return within(survey).findByRole("alert");
}

beforeEach(() => { for (const method of ["saveSurveySession", "submitSurveySession", "heartbeat"]) vi.spyOn(engagementApi, method).mockResolvedValue({}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([
  ["en", "Save and continue", "Answer these required questions (marked *) before continuing:",
    ["Work areas, in Questions", "Your worksite, in Questions", "Why, in Questions"]],
  ["es", "Guardar y continuar", "Responde estas preguntas obligatorias (marcadas con *) antes de continuar:",
    ["Work areas, en Preguntas", "Your worksite, en Preguntas", "Why, en Preguntas"]],
])("names missing answers in the current section before advancing (%s)", async (lang, action, heading, missing) => {
  const data = snapshot({ branch: "yes" });
  data.surveys[0].questions.unshift({ id: "areas", type: "checkbox", label: "Work areas", required: true, options: ["Intake"] });
  data.surveys[0].questions.push({ id: "note", type: "text", label: "Optional note", sectionKey: "last" });
  vi.spyOn(engagementApi, "loadMember").mockResolvedValue(data);
  render(<LanguageProvider lang={lang}><MemberEngagement client={client()} organizationId="org-1" /></LanguageProvider>);
  const survey = (await screen.findByRole("heading", { name: "Workplace check" })).closest("form");
  const form = within(survey);
  fireEvent.click(form.getByRole("button", { name: action }));
  const alert = await form.findByRole("alert");
  expect(alert).toHaveTextContent(heading);
  expect(within(alert).getAllByRole("listitem").map((item) => item.textContent)).toEqual(missing);
  expect(form.getByLabelText(/Your worksite/)).toHaveValue("");
  expect(engagementApi.saveSurveySession).not.toHaveBeenCalled();

  fireEvent.click(form.getByLabelText("Intake"));
  fireEvent.change(form.getByLabelText(/Your worksite/), { target: { value: "North" } });
  expect(within(alert).getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(form.getByLabelText("No"));
  expect(form.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(form.getByRole("button", { name: action }));
  expect(await form.findByText(/Topics that matter/)).toBeInTheDocument();
  expect(engagementApi.saveSurveySession).toHaveBeenCalledTimes(1);
  expect(engagementApi.saveSurveySession).toHaveBeenCalledWith(expect.anything(), "survey-1", {
    areas: ["Intake"], name: "North", branch: "no",
  });
  fireEvent.click(form.getByRole("button", { name: action }));
  expect(form.getByRole("alert")).toHaveTextContent(/Topics that matter/);
  expect(engagementApi.saveSurveySession).toHaveBeenCalledTimes(1);
  fireEvent.click(form.getByRole("button", { name: lang === "es" ? "Atrás" : "Back" }));
  expect(form.queryByRole("alert")).not.toBeInTheDocument();
  expect(form.getByLabelText(/Your worksite/)).toHaveValue("North");
});

it.each([
  ["en", "Save and continue", "Save for later", "Submit survey", "These required questions (marked *) still need an answer",
    ["Topics that matter, in Priorities", "One change, in Priorities"]],
  ["es", "Guardar y continuar", "Guardar para después", "Enviar encuesta", "Estas preguntas obligatorias (marcadas con *) aún necesitan respuesta",
    ["Topics that matter, en Priorities", "One change, en Priorities"]],
])("names unanswered final-section questions before sending (%s)", async (lang, advance, save, submit, heading, missing) => {
  const data = snapshot({ name: "North" });
  data.surveys[0].questions.push({ id: "change", type: "paragraph", label: "One change", required: true, sectionKey: "more" });
  vi.spyOn(engagementApi, "loadMember").mockResolvedValue(data);
  render(<LanguageProvider lang={lang}><MemberEngagement client={client()} organizationId="org-1" /></LanguageProvider>);
  const form = within((await screen.findByRole("heading", { name: "Workplace check" })).closest("form"));
  fireEvent.click(form.getByRole("button", { name: advance }));
  const change = await form.findByRole("textbox", { name: /One change/ });
  fireEvent.click(form.getByRole("button", { name: save }));
  await waitFor(() => expect(engagementApi.saveSurveySession).toHaveBeenCalledTimes(2));

  fireEvent.click(form.getByRole("button", { name: submit }));
  const alert = await form.findByRole("alert");
  expect(alert).toHaveTextContent(heading);
  expect(within(alert).getAllByRole("listitem").map((item) => item.textContent)).toEqual(missing);
  expect(engagementApi.submitSurveySession).not.toHaveBeenCalled();

  fireEvent.change(change, { target: { value: "More time" } });
  await act(async () => { fireEvent.click(form.getByRole("button", { name: submit })); });
  expect(within(alert).getByRole("listitem")).toHaveTextContent(missing[0]);
  expect(engagementApi.submitSurveySession).not.toHaveBeenCalled();

  fireEvent.click(form.getByRole("checkbox", { name: "Pay" }));
  expect(form.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(form.getByRole("button", { name: submit }));
  await waitFor(() => expect(engagementApi.submitSurveySession).toHaveBeenCalledTimes(1));
  expect(engagementApi.submitSurveySession).toHaveBeenCalledWith(expect.anything(), "survey-1", {
    name: "North", topics: ["Pay"], change: "More time",
  });
});

describe("a refused survey says why", () => {
  it("lists each unanswered required question and section", async () => {
    const survey = await openSurvey();
    expect(screen.getByText("Progress saved.")).toBeInTheDocument();
    fireEvent.click(within(survey).getByRole("button", { name: "Back" }));
    fireEvent.change(within(survey).getByLabelText(/Your worksite/), { target: { value: "" } });
    fireEvent.submit(survey);
    const alert = await within(survey).findByRole("alert");
    expect(engagementApi.submitSurveySession).not.toHaveBeenCalled();
    // The earlier "Progress saved." is not left beside a later refusal.
    expect(screen.queryByText("Progress saved.")).not.toBeInTheDocument();
    expect(alert).toHaveTextContent("These required questions (marked *) still need an answer");
    expect(within(alert).getAllByRole("listitem").map((item) => item.textContent))
      .toEqual(["Your worksite, in Questions", "Topics that matter, in Priorities"]);
    expect(alert).not.toHaveTextContent(/required survey questions are missing|Survey could not be submitted/);
    expect(within(survey).getByLabelText(/Your worksite/)).toBeInTheDocument();
  });

  it("drops answered or hidden questions from the list", async () => {
    const survey = await openSurvey({ answers: { branch: "yes", topics: ["Pay"] }, next: false });
    fireEvent.submit(survey);
    const alert = await within(survey).findByRole("alert");
    expect(engagementApi.submitSurveySession).not.toHaveBeenCalled();
    const listed = () => within(alert).queryAllByRole("listitem").map((item) => item.textContent);
    expect(listed()).toEqual(["Your worksite, in Questions", "Why, in Questions"]);
    fireEvent.click(within(survey).getByLabelText("No"));
    expect(listed()).toEqual(["Your worksite, in Questions"]);
    fireEvent.change(within(survey).getByLabelText(/Your worksite/), { target: { value: "North" } });
    expect(within(survey).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lists them in Spanish", async () => {
    const survey = await openSurvey({ lang: "es", next: false });
    fireEvent.submit(survey);
    const alert = await within(survey).findByRole("alert");
    expect(alert).toHaveTextContent("Estas preguntas obligatorias (marcadas con *) aún necesitan respuesta");
    expect(within(alert).getAllByRole("listitem")[1]).toHaveTextContent("Topics that matter, en Priorities");
  });

  it.each([
    ["P0001", "survey session already submitted", /^This survey was already submitted/],
    ["P0002", "not found", /^This survey is closed/],
    ["22023", "answer is not an available option", /^One of your answers is no longer a choice/],
  ])("names %s %s", async (code, reply, copy) => {
    const survey = await openSurvey({ answers: { name: "North", topics: ["Pay"] } });
    expect((await submitRefused(survey, code, reply)).textContent).toMatch(copy);
    expect(engagementApi.submitSurveySession).toHaveBeenCalledOnce();
  });

  it("missing but unknown which; too-long text neutral", async () => {
    const survey = await openSurvey({ answers: { name: "North", topics: ["Pay"] }, next: false });
    expect((await submitRefused(survey, "22023", MISSING)).textContent)
      .toMatch(/^A required question \(marked \*\) still needs an answer/);
    engagementApi.submitSurveySession.mockRejectedValueOnce(refusal("22023", "invalid text answer"));
    fireEvent.submit(survey);
    await waitFor(() => expect(within(survey).getByRole("alert").textContent).toBe("Survey could not be submitted."));
  });

  it("lost reply is unconfirmed; unknown reply neutral", async () => {
    const survey = await openSurvey({ next: false, answers: { name: "North" } });
    engagementApi.saveSurveySession.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(within(survey).getByRole("button", { name: "Save and continue" }));
    expect((await within(survey).findByRole("alert")).textContent)
      .toMatch(/^There was no reply, so it is not known whether your answers were saved\./);
    engagementApi.saveSurveySession.mockRejectedValueOnce(refusal("22023", "invalid multiple-choice answer"));
    fireEvent.click(within(survey).getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(within(survey).getByRole("alert").textContent).toBe("Survey progress could not be saved."));
  });
});
