import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AnalyticsCoreView } from "../src/views/AnalyticsCoreView.jsx";
import { AnalyticsCoreDesk } from "../src/features/analytics/ui/AnalyticsCoreDesk.jsx";
import { createAnalyticsCoreAdapter, createPreviewAnalyticsViewer, createPreviewAnalyticsSnapshot, createPreviewAnalyticsWorkspace } from "../src/features/analytics/index.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { showAnalyticsView } from "./helpers/analyticsView.js";

const viewer = createPreviewAnalyticsViewer({ selectedHat: "admin", roles: ["admin", "steward"] });
const { organizationId } = viewer;
const snapshot = createPreviewAnalyticsSnapshot();
const person = { organizationId, id: "fixture:north", name: "Rowan Test", chapterId: "north", chapterName: "North",
  participationScore: 60, profileReadiness: 100, followThrough: 60, overallScore: 73, attention: "steady", activeCases: 2 };
const hidden = { ...person, overallScore: null, scoreHidden: true, participationScore: null, profileReadiness: null,
  followThrough: null, attention: "urgent", overdueCases: 1 };
const workspace = members => ({ ...createPreviewAnalyticsWorkspace(), members });
const detail = () => document.querySelector(".mi1-ana-detail");
function select(view) {
  showAnalyticsView(view);
  fireEvent.click(screen.getByRole("button", { name: /Rowan Test/ }));
  expect(detail()).toHaveTextContent("73");
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

describe.each(["en", "es"])("selected analytics detail in %s", lang => {
  const english = lang === "en";
  const desk = members => <LanguageProvider lang={lang}><AnalyticsCoreDesk viewer={viewer} snapshot={snapshot} workspace={workspace(members)} /></LanguageProvider>;
  it.each(english ? ["Explorer", "Health tree"] : ["Explorador", "Árbol de salud"])("uses only the current response in %s", view => {
    const ui = render(desk([person]));
    select(view);
    ui.rerender(desk([{ ...person, overallScore: 53, participationScore: 20, followThrough: 40, attention: "watch" }]));
    expect(detail()).toHaveTextContent("53");
    expect(detail()).toHaveTextContent(english ? "Watch" : "Observar");
    ui.rerender(desk([hidden]));
    expect(detail()).toHaveTextContent(english ? "Urgent — overdue issue deadline" : "Urgente — plazo de asunto vencido");
    expect(detail()).not.toHaveTextContent(/53|73|100/);
    expect(detail().querySelectorAll(".mi1-ana-score strong")).toHaveLength(6);
    expect([...detail().querySelectorAll(".mi1-ana-score strong")].map(node => node.textContent)).toEqual(["—", "—", "—", "—", "2", "1"]);
    ui.rerender(desk([{ ...hidden, attention: null, overdueCases: 0 }]));
    expect(detail()).not.toHaveTextContent(/Urgent|Urgente/);
    ui.rerender(desk([]));
    expect(detail()).toBeNull();
    expect(screen.queryByText("Rowan Test")).toBeNull();
  });
});

describe("routed staff workspace", () => {
  it.each(["hat", "chapter", "organization", "person", "roles", "organizationRoles", "chapterRoles"])("retires the previous name on %s change, failed refresh and retry", async field => {
    const scope = deferred();
    let actor = viewer;
    let next = false;
    let fail = false;
    const membership = () => ({ data: [{ selected: true, organizationId: actor.organizationId, chapterId: actor.chapterId, organizationRoles: actor.roles, chapterRoles: [] }] });
    const client = { rpc: vi.fn(async name => {
      if (name === "get_my_chapter_memberships") return next ? scope.promise : membership();
      if (name === "get_organization_analytics_snapshot") return { data: { ...snapshot, organizationId: actor.organizationId } };
      if (name === "get_organization_analytics_workspace") return fail ? { error: { code: "fixture", message: "read failed" } }
        : { data: { ...workspace(next ? [] : [person]), organizationId: actor.organizationId } };
      return { data: null };
    }) };
    const route = () => <LanguageProvider lang="en"><AnalyticsCoreView viewer={actor} client={client} /></LanguageProvider>;
    const ui = render(route());
    await screen.findByRole("button", { name: "Export CSV" });
    select("Explorer");
    next = true;
    fail = true;
    actor = { ...viewer, ...({ hat: { selectedHat: "steward" }, chapter: { chapterId: "south" }, organization: { organizationId: "other" }, person: { userId: "other" },
      roles: { roles: ["admin"] }, organizationRoles: { organizationRoles: ["admin"] }, chapterRoles: { chapterRoles: ["steward"] } })[field] };
    ui.rerender(route());
    expect(document.body.textContent).not.toContain("Rowan Test");
    await act(async () => scope.resolve(membership()));
    const retry = await screen.findByRole("button", { name: /Try again/ });
    expect(document.body.textContent).not.toContain("Rowan Test");
    fail = false;
    fireEvent.click(retry);
    await screen.findByText("No authorized records are available yet.");
    expect(document.body.textContent).not.toContain("Rowan Test");
  });
});

// #15188: with no scope read to wait for (the demo, an injected desk api), a
// change of hat, chapter or role inside the organization must not keep the
// previous role's figures painted, or offered to Export, while the next read runs.
it.each(["hat", "chapter", "roles"])("shows nothing of the previous role on a %s change while the next read runs", async field => {
  let actor = viewer;
  let pending = null;
  const fetchWorkspace = vi.fn(async () => (pending ? pending.promise : workspace([person])));
  const api = createAnalyticsCoreAdapter({ fetchSnapshot: async () => snapshot, fetchWorkspace });
  const route = () => <LanguageProvider lang="en"><AnalyticsCoreView viewer={actor} api={api} /></LanguageProvider>;
  const ui = render(route());
  await screen.findByRole("button", { name: "Export CSV" });
  select("Explorer");
  pending = deferred();
  actor = { ...viewer, ...({ hat: { selectedHat: "steward" }, chapter: { chapterId: "south" }, roles: { roles: ["admin"] } })[field] };
  ui.rerender(route());
  await waitFor(() => expect(fetchWorkspace).toHaveBeenCalledTimes(2));
  expect(document.body.textContent).not.toContain("Rowan Test");
  expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
  await act(async () => pending.resolve(workspace([])));
  await waitFor(() => expect(document.querySelector(".mi1-ana__loading")).toBeNull());
  expect(document.body.textContent).not.toContain("Rowan Test");
});

it.each(["Explorer", "Health tree"])("uses refreshed consent in %s when a pending injected layout save finishes", async view => {
  const save = deferred();
  let members = [person];
  const api = {
    ...createAnalyticsCoreAdapter({ fetchSnapshot: async () => snapshot, fetchWorkspace: async () => workspace(members) }),
    saveLayout: vi.fn(() => save.promise),
  };
  render(<LanguageProvider lang="en"><AnalyticsCoreView viewer={viewer} api={api} /></LanguageProvider>);
  await screen.findByRole("button", { name: "Export CSV" });
  showAnalyticsView("Charts studio");
  fireEvent.change(screen.getByRole("textbox", { name: "Layout name" }), { target: { value: "Weekly figures" } });
  fireEvent.click(screen.getByRole("button", { name: "Save layout" }));
  await waitFor(() => expect(api.saveLayout).toHaveBeenCalledTimes(1));
  select(view);
  members = [hidden];
  await act(async () => save.resolve({ ok: true }));
  expect(screen.getByRole("button", { name: /Rowan Test/ })).toBeVisible();
  expect(detail()).toHaveTextContent("Urgent — overdue issue deadline");
  expect(detail()).not.toHaveTextContent("73");
});
