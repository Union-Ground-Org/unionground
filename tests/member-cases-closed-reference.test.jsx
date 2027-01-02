import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CasesView } from "../src/views/CasesView.jsx";

afterEach(() => window.history.replaceState({}, "", "/"));

it.each([
  ["en", "desktop", "Resolved", "Confirm the coverage response"],
  ["es", "desktop", "Resuelto", "Confirma la respuesta de cobertura"],
  ["en", "compact", "Resolved", "Confirm the coverage response"],
  ["es", "compact", "Resuelto", "Confirma la respuesta de cobertura"],
])("identifies same-title closed cases by their visible reference in %s %s web", (lang, layout, status, title) => {
  window.history.replaceState({}, "", "/m/cases");
  const open = { id: "open-id", reference: "GR-2026-30", title: "Active case", status: "active", step: "Intake", updates: [], files: [] };
  const closed = ["GR-2026-22", "GR-2026-11"].map((reference, index) => ({
    id: `closed-id-${index}`, reference, title, status: "resolved", step: "Closed", updates: [], files: [],
  }));
  render(
    <LanguageProvider lang={lang}>
      <CasesView data={{ cases: [closed[0], open, closed[1]] }} desktop={layout === "desktop"} />
    </LanguageProvider>,
  );

  expect(screen.getByText(open.reference)).toBeVisible();
  const rows = screen.getAllByRole("button", { name: new RegExp(title) });
  expect(rows).toHaveLength(2);
  // #12758 area 2: both looks show the Fern closed list, whose row reads the
  // title, then "reference · status"; the reference still tells them apart.
  for (const [index, row] of rows.entries()) {
    const line = `${closed[index].reference} · ${status}`;
    expect.soft(within(row).queryByText(line)).toBeVisible();
    expect.soft(row).toHaveAccessibleName(`${title} ${line}`);
  }
  expect(rows[0]).not.toHaveAccessibleName(rows[1].getAttribute("aria-label") ?? rows[1].textContent);
  fireEvent.click(rows[1]);
  expect(screen.getByRole("dialog", { name: title })).toBeVisible();
  expect(new URLSearchParams(window.location.search).get("case")).toBe(closed[1].id);
});
