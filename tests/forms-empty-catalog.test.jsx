import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { FormsView } from "../src/views/FormsView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { buildSearchIndex } from "../src/lib/searchIndex.js";

it("does not resurrect static start tiles or search results for an empty authoritative catalog", () => {
  const data = { member: { initials: "FT" }, forms: [], formTemplates: [], formTemplateVersions: [] };
  render(<LanguageProvider lang="en"><FormsView data={data} desktop /></LanguageProvider>);
  expect(screen.queryByRole("button", { name: /Workplace issue report/ })).not.toBeInTheDocument();
  expect(buildSearchIndex(data).filter((entry) => entry.type === "template")).toEqual([]);
});

it("retains the static preview when no authoritative catalog was supplied", () => {
  const data = { member: { initials: "FT" }, forms: [] };
  render(<LanguageProvider lang="en"><FormsView data={data} desktop /></LanguageProvider>);
  expect(screen.getByRole("button", { name: /Workplace issue report/ })).toBeInTheDocument();
  expect(buildSearchIndex(data).filter((entry) => entry.type === "template")).toHaveLength(7);
});

function renderFernForms(data, lang = "en") {
  return render(
    <LanguageProvider lang={lang}>
      <WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
        <FormsView data={data} desktop demo />
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>,
  );
}

it("uses loaded form counts and existing draft completion while keeping the editor reachable", () => {
  const draft = {
    id: "draft-1", templateKey: "grievance", status: "draft", step: 0,
    answers: { summary: "A saved note" }, cosigners: [],
  };
  const submitted = { ...draft, id: "submitted-1", status: "submitted" };
  const { container } = renderFernForms({ member: { id: "fixture-member" }, forms: [draft, submitted] });

  expect(screen.getByRole("heading", { name: "In progress" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Start a form" })).toBeVisible();
  expect([...container.querySelectorAll(".fern-forms__count strong")].map((count) => count.textContent)).toEqual(["1", "1"]);
  expect(container.querySelector(".fern-forms__draft-meter-fill").style.width).toMatch(/^\d+%$/);
  fireEvent.click(screen.getByRole("button", { name: "Resume draft" }));
  expect(screen.getByDisplayValue("A saved note")).toBeVisible();
  expect(container.querySelector(".fern-forms__counts")).toBeNull();
});

it("omits partial-list counts and the empty start section in Spanish", () => {
  const { container } = renderFernForms({
    member: { id: "fixture-member" },
    forms: [{ id: "draft-2", templateKey: "grievance", status: "draft", answers: {} }],
    formsTruncated: true,
    formTemplates: [],
  }, "es");
  expect(screen.getByRole("heading", { name: "En curso" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Iniciar un formulario" })).toBeNull();
  expect(container.querySelector(".fern-forms__counts")).toBeNull();
});

it.each([
  ["en", "Form name unavailable", "Draft — Form name unavailable", "Workplace issue report"],
  ["es", "Nombre del formulario no disponible", "Borrador — Nombre del formulario no disponible", "Reporte de asunto laboral"],
])("uses a readable name for saved forms with missing templates in %s", (lang, unavailable, draftTitle, knownTitle) => {
  const missingKey = "retired_custom_form";
  const forms = [
    { id: "missing-draft", templateKey: missingKey, status: "draft", answers: {} },
    { id: "missing-submitted", templateKey: missingKey, status: "submitted", answers: {} },
    { id: "known-submitted", templateKey: "grievance", status: "submitted", answers: {} },
  ];
  renderFernForms({ member: { id: "fixture-member" }, forms, formTemplates: [] }, lang);

  expect(screen.queryAllByText(new RegExp(missingKey))).toHaveLength(0);
  expect(screen.getByText(unavailable)).toBeVisible();
  expect(screen.getByText(draftTitle)).toBeVisible();
  expect(screen.getByText(knownTitle)).toBeVisible();
});

it("keeps the Fern form focus ring and motion off when reduced motion is requested", () => {
  const css = readFileSync("src/views/fern-forms.css", "utf8");
  expect(css).toMatch(/\.fern-forms [^{]*:focus-visible\s*\{\s*outline: 3px solid[^}]*outline-offset: 3px/);
  expect(css).toMatch(/\.fern-forms [^{]*\.ftm-kicker[^}]*text-transform: none/);
  expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.fern-forms [^{]*\{\s*animation: fern-forms-rise[^}]*backwards/);
});
