// UX-UG-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122 (#9529):
// the staff Campaigns → Engagement survey card names its review tasks in plain
// words, and an unfamiliar task type, attention level or attention reason gets
// a readable label instead of a stored code or a raw translation key.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { engagementStrings as englishEngagement } from "../src/lib/i18n/locales/en/engagement.js";
import { engagementStrings as spanishEngagement } from "../src/lib/i18n/locales/es/engagement.js";

afterEach(() => { cleanup(); });

const tasks = [
  { id: "task-1", reason: "readiness", status: "open", assignedTo: null, dueAt: null },
  { id: "task-2", reason: "closeout", status: "done", assignedTo: null, dueAt: null },
  { id: "task-4", reason: "distribution", status: "open", assignedTo: null, dueAt: null },
  { id: "task-5", reason: "response_review", status: "in_progress", assignedTo: null, dueAt: null },
  { id: "task-6", reason: "low_response", status: "open", assignedTo: null, dueAt: null },
  { id: "task-7", reason: "coverage_escalation", status: "open", assignedTo: null, dueAt: null },
  { id: "task-3", reason: "legacy_sync_check", status: "mystery_state", assignedTo: null, dueAt: null },
];
const survey = { id: "survey-1", title: "Workplace check-in", cadence: "one_off", status: "open", coverage: { total: 5 }, tasks, reviews: [] };

function staffClient(escalation) {
  return {
    rpc: vi.fn(async (name) => {
      if (name === "get_staff_engagement_snapshot") return { data: { surveys: [survey], livePolls: [], pulsePrompts: [], channels: [], members: [], presence: { online: 0 }, delivery: {} }, error: null };
      if (name === "get_survey_operations_attention") return { data: { exports: true, surveys: [{ surveyId: "survey-1", escalation }] }, error: null };
      return { data: {}, error: null };
    }),
  };
}

const COPY = {
  en: {
    known: ["Get the survey ready", "Close out the survey", "Share the survey", "Review responses", "Follow up on low response", "Follow up on survey ownership"],
    unknownTask: "Task type unavailable",
    unknownStatus: "Status unavailable",
    level: "Attention:",
    reason: "The reason for this alert is unavailable.",
  },
  es: {
    known: ["Prepara la encuesta", "Cierra la encuesta", "Comparte la encuesta", "Revisa las respuestas", "Haz seguimiento por pocas respuestas", "Da seguimiento a quién lleva la encuesta"],
    unknownTask: "Tipo de tarea no disponible",
    unknownStatus: "Estado no disponible",
    level: "Atención:",
    reason: "El motivo de esta alerta no está disponible.",
  },
};

describe.each(["en", "es"])("staff Engagement survey labels (%s)", (lang) => {
  it("names known review tasks plainly and labels unfamiliar values as unavailable", async () => {
    const copy = COPY[lang];
    const { container } = render(<LanguageProvider lang={lang}><StaffEngagement client={staffClient({ level: "severe_new", reason: "future_reason", thresholdDays: 4 })} /></LanguageProvider>);
    expect(await screen.findByText(copy.reason)).toBeInTheDocument();
    expect(screen.getByText(copy.level)).toBeInTheDocument();
    for (const label of copy.known) expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText(copy.unknownTask)).toBeInTheDocument();
    expect(screen.getByText(copy.unknownStatus)).toBeInTheDocument();
    const text = container.textContent;
    expect(text).not.toMatch(/legacy[ _]sync[ _]check|mystery_state|severe_new|future_reason|engagement\.(level|escalation|reason|state)\./);
  });

  it("keeps the known attention wording for a known level and reason", async () => {
    render(<LanguageProvider lang={lang}><StaffEngagement client={staffClient({ level: "elevated", reason: "coverage_unassigned", thresholdDays: 2 })} /></LanguageProvider>);
    const expected = lang === "en" ? /No staff member owns this survey after 2 days/ : /Ningún miembro del personal es responsable de esta encuesta después de 2 días/;
    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(screen.getByText(lang === "en" ? "Needs attention:" : "Requiere atención:")).toBeInTheDocument();
  });
});

// #9529: a status is a sentence-case word, as "Picked up for sending" and
// "Status unavailable" beside it already are, never a raw lowercase stored word.
describe.each([
  ["en", englishEngagement, ["Open", "Done", "In progress"], ["open", "done", "in progress"]],
  ["es", spanishEngagement, ["Abierta", "Completada", "En curso"], ["abierta", "completada", "en curso"]],
])("staff Engagement status words (%s)", (lang, catalogue, shown, raw) => {
  it("shows survey and task statuses in sentence case", async () => {
    render(<LanguageProvider lang={lang}><StaffEngagement client={staffClient({ level: "elevated", reason: "coverage_unassigned", thresholdDays: 2 })} /></LanguageProvider>);
    await screen.findByText(lang === "en" ? "Needs attention:" : "Requiere atención:");
    for (const label of shown) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    for (const label of raw) expect(screen.queryAllByText(label)).toEqual([]);
  });

  it("writes every status word in sentence case", () => {
    const states = Object.entries(catalogue).filter(([key]) => key.startsWith("engagement.state."));
    expect(states.length).toBeGreaterThan(25);
    expect(states.filter(([, text]) => text[0] !== text[0].toLocaleUpperCase(lang))).toEqual([]);
  });
});
