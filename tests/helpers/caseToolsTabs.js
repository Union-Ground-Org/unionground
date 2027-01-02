import { fireEvent, screen, within } from "@testing-library/react";

// The staff case tools mount one tab at a time and keep each write form
// closed until its button is pressed (grievance upgrade Phase 2.1). A test of
// one section opens that section's tab first; the names match in English and
// Spanish so a helper shared by both needs no language.
const TAB_NAMES = {
  overview: /^(Overview|Resumen)$/,
  steps: /^(Steps|Pasos)$/,
  evidence: /^(Evidence|Evidencia)$/,
  signals: /^(Signals|Señales)$/,
  access: /^(Access|Acceso)$/,
};

export async function openCaseToolsTab(tab, container = document.body) {
  fireEvent.click(await within(container).findByRole("tab", { name: TAB_NAMES[tab] }));
}

export function openCaseToolsForm(name, container = document.body) {
  fireEvent.click(within(container).getByRole("button", { name }));
}

export async function findCaseToolsForm(name) {
  fireEvent.click(await screen.findByRole("button", { name }));
}
