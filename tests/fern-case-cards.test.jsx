import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { CasesView } from "../src/views/CasesView.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";

const review = {
  id: "review", reference: "GR-42", title: "Weekend coverage", status: "active", step: "Step 2",
  deadlineValue: "2090-07-26", nextDeadline: { kind: "step", label: "Step 2 review", dueOn: "2090-07-20", timeZone: "America/Los_Angeles" },
  stewardName: "Sam Rivera", coordinatorName: "Morgan Brooks", files: [],
  updates: [
    { id: "later", body: "Management responded.", created_at: "2026-11-14T18:00:00Z" },
    { id: "earlier", body: "Initial note about coverage.", created_at: "2026-11-12T17:00:00Z" },
  ],
};
const custom = { id: "custom", title: "Shift assignment", status: "active", step: "Contract review", files: [], updates: [] };
const expired = { id: "expired", title: "Overtime", status: "active", step: "Intake", deadlineValue: "2024-01-10", overdue: true, files: [], updates: [] };
const resolved = { id: "closed", reference: "GR-96", title: "Equipment issue", status: "resolved", step: "Closed", files: [], updates: [] };

function renderCases({ cases = [review, custom, expired, resolved], theme = "union-ground", lang = "en", ...props } = {}) {
  return render(
    <LanguageProvider lang={lang}>
      <WorkspaceThemeContext.Provider value={theme}>
        <CasesView data={{ cases }} {...props} />
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>,
  );
}

afterEach(() => {
  clearDeviceParityState();
  window.history.replaceState({}, "", "/");
});

it.each([
  ["en", "Full issue", "What happens next", "Next deadline is unavailable.", "Try again", "Assignee name unavailable"],
  ["es", "Asunto completo", "Qué pasa ahora", "No se pudo cargar el próximo plazo.", "Reintentar", "Nombre de la persona asignada no disponible"],
])("offers a deadline retry and acknowledges an unnamed assignee in %s", async (lang, open, heading, unavailable, retry, assignee) => {
  const retrySnapshot = vi.fn().mockResolvedValue(true);
  const item = { ...review, stewardName: "", coordinatorName: "", timeZone: "America/Los_Angeles" };
  const cases = [item];
  // The case is managed by an assignee even though it has no configured procedure or stamped names.
  const caseworkApi = { getMyCaseManaged: vi.fn().mockResolvedValue(true), getCaseProcedure: vi.fn().mockResolvedValue(null) };
  const page = (stepDeadlinesUnavailable) => <LanguageProvider lang={lang}>
    <CasesView data={{ cases, stepDeadlinesUnavailable }} caseworkApi={caseworkApi} retrySnapshot={retrySnapshot} />
  </LanguageProvider>;
  const { rerender } = render(page(true));
  fireEvent.click(screen.getByRole("button", { name: new RegExp(open) }));
  const region = screen.getByRole("region", { name: heading });
  const summary = within(region);
  expect(summary.getByRole("alert")).toHaveTextContent(unavailable);
  expect(region.querySelector("time")).toBeNull();
  expect(await summary.findByText(assignee)).toBeVisible();
  fireEvent.click(summary.getByRole("button", { name: retry }));
  expect(retrySnapshot).toHaveBeenCalledExactlyOnceWith("table:casework_deadlines");
  rerender(page(false));
  expect(region.querySelector("time")).toHaveAttribute("datetime", "2090-07-20");
});

it("shows the worker's own next steps before it is known who holds the case, and asks only while no name is shown", async () => {
  const item = { ...review, stewardName: "", coordinatorName: "" };
  const never = vi.fn(() => new Promise(() => {}));
  const api = { getMyCaseManaged: vi.fn().mockResolvedValue(false), getMyCaseAssigned: never };
  const { unmount } = renderCases({ cases: [item], caseworkApi: api });
  fireEvent.click(screen.getByRole("button", { name: /Full issue/ }));
  expect(await within(screen.getByRole("region", { name: "What happens next" })).findByText("Not yet assigned.")).toBeVisible();
  expect(never).toHaveBeenCalledOnce();
  unmount();
  renderCases({ cases: [{ ...item, stewardName: "Dana Ruiz" }], caseworkApi: api });
  fireEvent.click(screen.getByRole("button", { name: /Full issue/ }));
  await waitFor(() => expect(api.getMyCaseManaged).toHaveBeenCalledTimes(2));
  expect(never).toHaveBeenCalledOnce();
});

it("opens closed records and keeps the no-chapter setup action honest", () => {
  const onMessages = vi.fn();
  renderCases({ cases: [resolved], caseIntakeAvailable: false, onMessages });
  expect(screen.getByRole("heading", { name: "You are not in a campaign yet" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Start a (new )?case/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Go to Messages" }));
  expect(onMessages).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: /Equipment issue.*GR-96/ }));
  expect(screen.getByRole("dialog", { name: resolved.title })).toBeVisible();
});

// #12758: a closed row's accessible name reads the title, then
// "reference · status", as two words apart ("Equipment issue GR-96 · Resolved"),
// never run together ("issueGR-96"), in English and Spanish.
it.each([
  ["en", "Equipment issue GR-96 · Resolved"],
  ["es", "Equipment issue GR-96 · Resuelto"],
])("names a %s closed record with the title and its reference apart", (lang, name) => {
  renderCases({ cases: [resolved], lang });
  expect(screen.getByRole("button", { name })).toBeVisible();
});

// #12758 area 2: Proxy (Union green) takes the Fern case cards too.
it("gives Proxy the Fern case cards", () => {
  const { container } = renderCases({ cases: [review], theme: "union-ground", desktop: true });
  expect(screen.getByRole("region", { name: "Issue overview" })).toBeVisible();
  expect(container.querySelector(".mcases-desk__strip")).toBeNull();
});

// #9530: the Fern cards are the signed-in default. The Latest note and the
// case dialog's notes read on the member's own group clock with its zone
// named, and each closed record shows the month and year it closed, as the
// other My cases layouts do.
it.each([
  ["en", "Nov 14, 2026, 10:00 AM PST", "GR-96 · Resolved · Last note Mar 2025", "Nov 12, 2026, 9:00 AM PST"],
  ["es", "14 nov 2026, 10:00 a. m. PST", "GR-96 · Resuelto · Última nota mar 2025", "12 nov 2026, 9:00 a. m. PST"],
])("dates the %s Fern Latest note, closed records and dialog notes on the worker's own clock", (lang, latest, closedLine, dialogNote) => {
  const zones = { released: true, organization: { timeZone: "America/New_York" }, chapters: [{ chapterId: "c1", timeZone: "America/Chicago" }], units: [],
    memberClock: { chapterId: "c1", timeZone: "America/Los_Angeles" } };
  const closedWithNote = { ...resolved, updates: [{ id: "closing", body: "Settled.", created_at: "2025-03-10T18:00:00Z" }] };
  render(
    <LanguageProvider lang={lang}>
      <GroupTimeZonesProvider value={{ zones }}>
        <WorkspaceThemeContext.Provider value="union-ground">
          <CasesView desktop data={{ member: { id: "m1", chapterId: "c1" }, cases: [review, closedWithNote] }} />
        </WorkspaceThemeContext.Provider>
      </GroupTimeZonesProvider>
    </LanguageProvider>,
  );
  const card = within(screen.getByRole("article", { name: review.title }));
  expect(card.getByText(latest)).toHaveAttribute("datetime", "2026-11-14T18:00:00.000Z");
  const closed = screen.getByRole("button", { name: new RegExp(closedWithNote.title) });
  expect(closed.querySelector("small")).toHaveTextContent(closedLine);
  fireEvent.click(card.getByRole("button", { name: lang === "en" ? /Full issue/ : /Asunto completo/ }));
  fireEvent.click(screen.getByRole("tab", { name: lang === "en" ? "Timeline" : "Cronología" }));
  expect(within(screen.getByRole("dialog", { name: review.title })).getByText(dialogNote)).toBeVisible();
});
