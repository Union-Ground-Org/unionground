import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const path = "/m/steward/caseload";
const desk = { kpis: {}, caseload: [], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [] };
// This edition has no step tile; the assignee tile carries the count.
const data = (count) => ({ byStep: [], dueSoon: [], overdue: [], byAssignee: [{ userId: "steward-1", name: "Sam Ortiz", role: "steward", caseCount: count }], medianDays: [] });
const spanishTile = "Asuntos abiertos por persona asignada";
const unavailable = "Los paneles de asuntos no están disponibles.";

function page({ api, onNotice, lang = "en", chapterId = "chapter-1" }) {
  const model = { member: { id: "steward-1", organizationId: "org-1", chapterId } };
  return <LanguageProvider lang={lang}>
    <WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()} menu={false}>
      <StewardView api={api} data={model} onNotice={onNotice} />
    </WorkspacePages>
  </LanguageProvider>;
}

afterEach(() => window.history.replaceState({}, "", "/"));

it("translates a pending Steward dashboard without repeating its read and still refreshes on request", async () => {
  window.history.replaceState({}, "", path);
  const initial = Promise.withResolvers();
  const loadCaseDashboards = vi.fn().mockReturnValueOnce(initial.promise).mockResolvedValue(data(8));
  const api = { loadDesk: vi.fn().mockResolvedValue(desk), loadCaseDashboards };
  const view = render(page({ api, onNotice: vi.fn() }));
  expect(loadCaseDashboards).toHaveBeenCalledTimes(1);

  // SAMPLE's practice wrapper is rebuilt for the new language even though
  // it reuses the same dashboard reader.
  view.rerender(page({ api: { ...api }, onNotice: vi.fn(), lang: "es" }));
  expect(loadCaseDashboards).toHaveBeenCalledTimes(1);
  await act(async () => { initial.resolve(data(4)); });
  const tile = await screen.findByRole("figure", { name: spanishTile });
  expect(within(tile).getAllByText("4")[0]).toBeVisible();
  expect(screen.queryByRole("figure", { name: "Open issues per assignee" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Actualizar los paneles" }));
  expect(await within(tile).findAllByText("8").then(([first]) => first)).toBeVisible();
  expect(loadCaseDashboards).toHaveBeenCalledTimes(2);
});

it("uses the latest language and notice callback when the pending dashboard fails", async () => {
  window.history.replaceState({}, "", path);
  const initial = Promise.withResolvers();
  const loadCaseDashboards = vi.fn().mockReturnValue(initial.promise);
  const api = { loadDesk: vi.fn().mockResolvedValue(desk), loadCaseDashboards };
  const oldNotice = vi.fn(), newNotice = vi.fn();
  const view = render(page({ api, onNotice: oldNotice }));
  view.rerender(page({ api: { ...api }, onNotice: newNotice, lang: "es" }));

  await act(async () => { initial.reject(new Error("Dashboard unavailable")); });
  expect(await screen.findByRole("alert")).toHaveTextContent(unavailable);
  expect(newNotice).toHaveBeenCalledExactlyOnceWith(unavailable);
  expect(oldNotice).not.toHaveBeenCalled();
  expect(loadCaseDashboards).toHaveBeenCalledTimes(1);
});

it("retires a pending result when the Steward changes chapter even with the same reader", async () => {
  window.history.replaceState({}, "", path);
  const old = Promise.withResolvers(), current = Promise.withResolvers();
  const loadCaseDashboards = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const api = { loadDesk: vi.fn().mockResolvedValue(desk), loadCaseDashboards };
  const view = render(page({ api }));
  view.rerender(page({ api, lang: "es", chapterId: "chapter-2" }));
  await waitFor(() => expect(loadCaseDashboards).toHaveBeenCalledTimes(2));

  await act(async () => { old.resolve(data(4)); });
  expect(screen.queryByRole("figure", { name: spanishTile })).not.toBeInTheDocument();
  await act(async () => { current.resolve(data(8)); });
  expect(within(await screen.findByRole("figure", { name: spanishTile })).getAllByText("8")[0]).toBeVisible();
});
