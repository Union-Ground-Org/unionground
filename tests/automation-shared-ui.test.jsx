import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AutomationRecipeLibrary } from "../src/features/automation/AutomationRecipeLibrary.jsx";
import { AutomationDiscover } from "../src/features/automation/AutomationDiscover.jsx";
import { AutomationReviewPanel } from "../src/features/automation/AutomationReviewPanel.jsx";
import { normalizeAutomationProposal } from "../src/features/automation/proposals.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const capabilities = {
  schemaVersion: 2,
  triggers: ["overdue_task"],
  actions: ["create_standard_task"],
  cadences: ["daily"],
  maxThresholdDays: 90,
};

function translated(node) {
  return render(<LanguageProvider lang="en">{node}</LanguageProvider>);
}

it.each([
  ["en", "Search recipes", "0 matching recipes", "1 matching recipe", "2 matching recipes"],
  ["es", "Buscar recetas", "0 recetas coincidentes", "1 receta coincidente", "2 recetas coincidentes"],
])("uses the singular when one recipe matches (%s)", (lang, searchLabel, none, one, many) => {
  render(<LanguageProvider lang={lang}>
    <AutomationRecipeLibrary capabilities={capabilities} onChoose={vi.fn()} />
  </LanguageProvider>);
  const search = screen.getByRole("searchbox", { name: searchLabel });

  for (const [query, count] of [["no-recipe-count-fixture", none], ["overdue-task-review", one], ["overdue-task", many]]) {
    fireEvent.change(search, { target: { value: query } });
    expect(screen.getByText(SPOKEN).textContent).toBe(count);
  }
});

// #12945 (U03-93): the result count is plain muted text in Fern, not a
// tinted pill that reads as a button; the run-count panel keeps its look.
it("draws the recipe result count as plain text in Fern", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(`${process.cwd()}/src/views/fern-operations-tools.css`, "utf8");
  const rule = /\.fern-automation-match-count \{([^}]*)\}/.exec(css)?.[1] ?? "";
  expect(rule).toContain("color: var(--sg-light-ink-2)");
  expect(rule).not.toMatch(/background|padding|border-radius/);
  expect(css).toMatch(/\.fern-automation-run-counts \{[^}]*background: var\(--sg-light-brand-tint\)/);
});

describe("shared automation discovery", () => {
  it("keeps useful learning visible while connected authoring is unavailable", () => {
    translated(<AutomationDiscover
      connected={false}
      access={{ canAuthor: false, canApprove: false, canOperate: false }}
      capabilities={null}
      opportunities={[]}
      onStartDraft={vi.fn()}
      onOpenRecipes={vi.fn()}
    />);

    expect(screen.getByRole("heading", { name: "Make routine follow-up dependable" })).toBeVisible();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(expect.arrayContaining([
      expect.stringMatching(/Detect/), expect.stringMatching(/Draft/), expect.stringMatching(/Preview/),
      expect.stringMatching(/Review/), expect.stringMatching(/Run/),
    ]));
    expect(screen.getByText("Drafting automations isn't set up for this organization yet.")).toBeVisible();
    // BUG-UG-AUTOMATIONS-SHOWS-AUTHORING-ACTIONS-WHEN-NOT-INSTALLED-20261106:
    // without connected authoring nothing here can draft, so no drafting
    // action is shown at all, not even disabled.
    expect(screen.queryByRole("button", { name: "Create draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask the Guide" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Browse recipes" })).toBeEnabled();
  });

  it("keeps opportunity rows but no Draft action while connected authoring is not installed", () => {
    translated(<AutomationDiscover
      connected={false}
      access={{ canAuthor: false, canApprove: false, canOperate: false }}
      capabilities={null}
      opportunities={[{ triggerKind: "overdue_task", thresholdDays: 1, scope: "organization", candidateCount: 4, covered: false }]}
      onStartDraft={vi.fn()}
      onOpenRecipes={vi.fn()}
    />);
    expect(screen.getByText(/4 currently match/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Draft this" })).toBeNull();
  });

  it.each(["mfa_required", "role_denied", "session_inactive"])("keeps the drafting actions, disabled with their reason, for a gap this person can close (%s)", (reason) => {
    translated(<AutomationDiscover
      connected={false}
      access={{ canAuthor: false, canApprove: false, canOperate: false, reason }}
      capabilities={null}
      opportunities={[]}
      onStartDraft={vi.fn()}
      onOpenRecipes={vi.fn()}
    />);
    expect(screen.getByRole("button", { name: "Create draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ask the Guide" })).toBeDisabled();
  });

  it("turns only a validated Compass proposal into an unsaved draft", async () => {
    const proposal = normalizeAutomationProposal({
      schemaVersion: 1,
      capabilityVersion: 2,
      proposal: {
        name: "Review overdue work", triggerKind: "overdue_task", thresholdDays: 3,
        cadence: "daily", taskPriority: "medium", conditions: {},
        actionKind: "create_standard_task", actionConfig: {},
      },
      needsInput: [], explanation: "This checks overdue work and drafts a standard follow-up task.",
      assumptions: ["The current organization scope is intended."], warnings: ["No effects occur before approval and activation."],
    }, capabilities);
    const onStartDraft = vi.fn();
    const requestCompass = vi.fn().mockResolvedValue({ ok: true, proposal });
    translated(<AutomationDiscover connected access={{ canAuthor: true, canApprove: false, canOperate: false }} capabilities={capabilities} opportunities={[]} accessToken="token" requestCompass={requestCompass} onStartDraft={onStartDraft} onOpenRecipes={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Describe the routine work"), { target: { value: "Follow up on overdue work" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask the Guide" }));
    expect(await screen.findByText(/checks overdue work/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Use this draft" }));
    expect(onStartDraft).toHaveBeenCalledWith(expect.objectContaining({ name: "Review overdue work", schemaVersion: 2 }));
  });

  it("keeps the user's prompt and opens no draft when Compass fails safely", async () => {
    const onStartDraft = vi.fn();
    translated(<AutomationDiscover connected access={{ canAuthor: true, canApprove: false, canOperate: false }} capabilities={capabilities} opportunities={[]} accessToken="token" requestCompass={vi.fn().mockResolvedValue({ ok: false, reason: "invalid_ai_result" })} onStartDraft={onStartDraft} onOpenRecipes={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Describe the routine work"), { target: { value: "Keep this exact request" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask the Guide" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not produce a safe draft/i);
    expect(screen.getByLabelText("Describe the routine work")).toHaveValue("Keep this exact request");
    expect(onStartDraft).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "session_required", "Sign in again to ask the Guide for a draft."],
    ["en", "unauthorized", "An active staff role, selected organization, and MFA are required."],
    ["en", "mfa_required", "Verify two-step sign-in to manage automation."],
    ["en", "gateway_unavailable", "The Guide is not reachable right now. Check your connection and try again."],
    ["en", "role_rate_limit", "You’ve reached your Guide limit for this hour."],
    ["en", "shared_rate_limit", "The Guide is at the shared hourly limit. Try again shortly."],
    ["en", "rate_limited", "The Guide has reached a request limit. Try again later."],
    ["en", "governance_unavailable", "Guide drafting is paused by governance. Your description is unchanged."],
    ["en", "request_refused", "The Guide could not produce a safe draft. Nothing was saved or run."],
    ["es", "session_required", "Vuelve a iniciar sesión para pedirle un borrador a la Guía."],
    ["es", "unauthorized", "Se requiere un rol de personal activo, una organización seleccionada y MFA."],
    ["es", "mfa_required", "Verifica el inicio en dos pasos para administrar la automatización."],
    ["es", "gateway_unavailable", "No se puede contactar con la Guía en este momento. Revisa tu conexión y vuelve a intentarlo."],
    ["es", "role_rate_limit", "Alcanzaste tu límite de la Guía para esta hora."],
    ["es", "shared_rate_limit", "La Guía alcanzó el límite compartido de esta hora. Inténtalo de nuevo en un momento."],
    ["es", "rate_limited", "La Guía alcanzó un límite de solicitudes. Vuelve a intentarlo más tarde."],
    ["es", "governance_unavailable", "La gobernanza pausó los borradores de la Guía. Tu descripción no cambió."],
    ["es", "request_refused", "La Guía no pudo producir un borrador seguro. No se guardó ni ejecutó nada."],
  ])("explains the %s Compass refusal %s beside the request", async (lang, reason, notice) => {
    const onStartDraft = vi.fn();
    const requestCompass = vi.fn().mockResolvedValue({ ok: false, reason });
    render(<LanguageProvider lang={lang}>
      <AutomationDiscover connected access={{ canAuthor: true }} capabilities={capabilities}
        accessToken="fixture" requestCompass={requestCompass} onStartDraft={onStartDraft} onOpenRecipes={vi.fn()} />
    </LanguageProvider>);
    const prompt = screen.getByRole("textbox");
    const ask = screen.getByRole("button", { name: lang === "es" ? "Preguntar a la Guía" : "Ask the Guide" });
    fireEvent.change(prompt, { target: { value: "Follow up on overdue work" } });
    fireEvent.click(ask);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(notice);
    expect(prompt.closest("section")).toContainElement(alert);
    expect(prompt).toHaveValue("Follow up on overdue work");
    expect(ask).toBeEnabled();
    expect(onStartDraft).not.toHaveBeenCalled();
  });

  it("names Discover opportunity scope in Spanish and leaves the English sentence unchanged", () => {
    const opportunities = [
      { triggerKind: "overdue_task", candidateCount: 4, thresholdDays: 3, scope: "chapter", covered: false },
      { triggerKind: "task_due", candidateCount: 2, thresholdDays: 1, scope: "organization", covered: false },
    ];
    const discover = (lang) => (
      <LanguageProvider lang={lang}>
        <AutomationDiscover
          connected
          access={{ canAuthor: true, canApprove: false, canOperate: false }}
          capabilities={capabilities}
          opportunities={opportunities}
          onStartDraft={vi.fn()}
          onOpenRecipes={vi.fn()}
        />
      </LanguageProvider>
    );

    const { unmount } = render(discover("es"));
    const chapter = screen.getByText("4 coinciden ahora · alcance de campaña");
    expect(chapter).toBeVisible();
    expect(chapter.textContent).not.toContain("chapter");
    const organization = screen.getByText("2 coinciden ahora · alcance de organización");
    expect(organization).toBeVisible();
    expect(organization.textContent).not.toContain("organization");
    unmount();

    render(discover("en"));
    expect(screen.getByText("4 currently match · campaign scope")).toBeVisible();
    expect(screen.getByText("2 currently match · organization scope")).toBeVisible();
  });
});

describe("automation review panel", () => {
  const definition = { id: "50900000-0000-4000-8000-000000000109", version: 4, reviewStatus: "submitted", status: "paused", submittedBySelf: true, canSubmit: false, canReview: true, canActivate: false };

  it("lets an author see state without receiving approval or execution controls", () => {
    translated(<AutomationReviewPanel definition={{ ...definition, canReview: false }} access={{ canAuthor: true, canApprove: false, canOperate: false }} busy={false} onSubmit={vi.fn()} onApprove={vi.fn()} onRequestChanges={vi.fn()} />);
    expect(screen.getByText("Review: Submitted")).toBeVisible();
    expect(screen.getByText("Execution: Paused")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve version 4" })).not.toBeInTheDocument();
  });

  it("requires a note for changes and makes self-review explicit", async () => {
    const onRequestChanges = vi.fn();
    translated(<AutomationReviewPanel definition={definition} access={{ canAuthor: true, canApprove: true, canOperate: true }} busy={false} onSubmit={vi.fn()} onApprove={vi.fn()} onRequestChanges={onRequestChanges} />);
    expect(screen.getByText(/You submitted this version/)).toBeVisible();
    const request = screen.getByRole("button", { name: "Request changes" });
    expect(request).toBeEnabled();
    expect(request).toHaveAttribute("aria-disabled", "true");
    expect(request).toHaveAccessibleDescription("Write a review note before requesting changes.");
    fireEvent.click(request);
    expect(onRequestChanges).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "Clarify the chapter scope." } });
    fireEvent.click(request);
    await waitFor(() => expect(onRequestChanges).toHaveBeenCalledWith("Clarify the chapter scope."));
    expect(screen.getByRole("button", { name: "Approve version 4" })).toBeEnabled();
  });

  it("passes the trimmed review note on Approve and null when the note is blank", () => {
    const onApprove = vi.fn();
    translated(<AutomationReviewPanel definition={definition} access={{ canAuthor: true, canApprove: true, canOperate: true }} busy={false} onSubmit={vi.fn()} onApprove={onApprove} onRequestChanges={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve version 4" }));
    expect(onApprove).toHaveBeenCalledWith(null);
    fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Approve version 4" }));
    expect(onApprove).toHaveBeenLastCalledWith(null);
    fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "  Approved after the chapter scope was clarified.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Approve version 4" }));
    expect(onApprove).toHaveBeenLastCalledWith("Approved after the chapter scope was clarified.");
    expect(screen.getByRole("button", { name: "Request changes" })).toBeEnabled();
  });
});

it.each([
  ["en", "Prepare for an upcoming meeting", [
    "A linked task keeps meeting preparation on the unit's work board.",
    "The source's authorized unit task board",
    "An authorized, unit-scoped source record in this organization",
  ]],
  ["es", "Preparar una reunión próxima", [
    "Una tarea vinculada mantiene la preparación de la reunión en el tablero de trabajo de la campaña.",
    "El tablero de tareas de la campaña autorizada del registro de origen",
    "Un registro de origen autorizado y vinculado a una campaña de esta organización",
  ]],
])("uses the reader's chapter wording in recipe conditions and safety (%s)", (lang, title, details) => {
  render(<LanguageProvider lang={lang} labelOverrides={{ "term.chapter": "Unit" }}>
    <AutomationRecipeLibrary capabilities={capabilities} onChoose={vi.fn()} initialGroup="events" />
  </LanguageProvider>);
  const recipe = screen.getByRole("heading", { name: title }).closest("li");
  fireEvent.click(within(recipe).getByText(lang === "en" ? "Conditions and safety" : "Condiciones y seguridad"));
  for (const line of details) expect(within(recipe).getByText(line)).toBeVisible();
});
