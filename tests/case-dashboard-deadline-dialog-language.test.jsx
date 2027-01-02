import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CaseDashboards } from "../src/components/CaseDashboards.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const path = "/m/steward/caseload";
const actor = { userId: "steward-1", organizationId: "org-1" };
const row = { case_id: "case-1", reference: "GR-1", deadline_kind: "case", due_on: "2026-11-28" };
const item = { id: row.case_id, user_id: "member-1", reference: row.reference, title: "Shift reassignment", step: "Step 1" };
const title = "GR-1 — Shift reassignment";

function deskApi() {
  return {
    loadCaseDashboards: vi.fn(),
    loadCaseDashboardDeadlineCases: vi.fn().mockResolvedValue({ rows: [row], nextCursor: null }),
    loadCaseDashboardCase: vi.fn().mockResolvedValue(item),
    recordAccess: vi.fn().mockResolvedValue({ ok: true }),
  };
}

function page(api, lang = "en") {
  return <LanguageProvider lang={lang}>
    <CaseDashboards api={api} caseListPath={path} accessActor={actor} />
  </LanguageProvider>;
}

beforeEach(() => window.history.replaceState({}, "", `${path}?caseDeadline=due`));
afterEach(() => window.history.replaceState({}, "", "/"));

it("waits for the replacement audit before showing case details again", async () => {
  const api = deskApi();
  const view = render(page(api));
  fireEvent.click(await screen.findByRole("button", { name: row.reference }));
  expect(await screen.findByRole("dialog", { name: title })).toBeVisible();

  const pending = Promise.withResolvers();
  const recordAccess = vi.fn().mockReturnValue(pending.promise);
  view.rerender(page({ ...api, recordAccess }));
  expect(screen.queryByRole("dialog", { name: title })).not.toBeInTheDocument();
  await waitFor(() => expect(recordAccess).toHaveBeenCalledTimes(1));

  await act(async () => { pending.resolve({ ok: true }); });
  expect(await screen.findByRole("dialog", { name: title })).toBeVisible();
});

// #9530: the deadline list row and the open case's "When" fact print the stored
// due day with its year, the same style as the dashboard tiles, in both
// languages. A day across the year boundary keeps its own year.
it.each([
  ["en", "2027-01-01", "Jan 1, 2027", "Issue date"],
  ["es", "2027-01-01", "1 ene 2027", "Fecha del asunto"],
  ["en", "2026-12-31", "Dec 31, 2026", "Issue date"],
  ["es", "2026-12-31", "31 dic 2026", "Fecha del asunto"],
])("names the %s deadline day %s with its year in the row and the case dialog", async (lang, dueOn, day, kind) => {
  const api = deskApi();
  api.loadCaseDashboardDeadlineCases.mockResolvedValue({ rows: [{ ...row, due_on: dueOn }], nextCursor: null });
  render(page(api, lang));
  const trigger = await screen.findByRole("button", { name: row.reference });
  expect(trigger.closest("li")).toHaveTextContent(`${row.reference} · ${kind} · ${day}`);
  fireEvent.click(trigger);
  const dialog = within(await screen.findByRole("dialog", { name: title }));
  expect(dialog.getByText(day).tagName).toBe("DD");
});
