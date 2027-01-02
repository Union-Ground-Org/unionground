import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { createMemberBackendHarness } from "./helpers/memberBackendHarness.js";

// #17208: Be heard said "could not load" although the server answered: when its
// reads left the queue late, when a read replaced an invalidated one, and for a
// moment when the person came from Home.
const table = "table:member_intake_reports";
const links = "rpc:list_intake_report_cases";
const ahead = "table:chapter_tasks"; // queued before the reports
const report = { id: "r1", category: "workplace", title: "Shift", details: "My hours", status: "new" };

let state;
let loader;
const start = (options) => {
  const harness = createMemberBackendHarness();
  state = harness.state;
  state.session = { user: harness.user("model-a") };
  state.rows[table] = [report];
  state.rows[links] = [{ report_id: report.id, case_id: "c1" }];
  loader = createMemberSessionLoader(harness.client, state.session.user, options);
  // The app asks for another pass whenever the registry moves.
  loader.subscribe(() => loader.noteProjectionRequest());
};
const wait = (ms) => vi.advanceTimersByTimeAsync(ms);
const held = (resource) => state.pending.filter((operation) => operation.resource === resource);
const answer = async (resource) => {
  const operation = held(resource).at(-1);
  expect(operation, `${resource} was not asked`).toBeTruthy();
  operation.resolve({ data: operation.data, error: null });
  await wait(0);
};
// A pass that outlives the route's time ends; the next one joins its reads.
const visit = (view) => { loader.loadRoute(view).catch(() => {}); };
const status = (resource) => loader.inspect().get(resource)?.status;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  loader?.dispose();
  vi.useRealTimers();
});

// One place in the queue, and a read ahead that answers after 9.5 seconds, when
// the time the intake reads share is already over.
async function leaveTheQueueLate() {
  start({ concurrency: 1 });
  state.holdResource = ahead;
  visit("hub");
  await wait(9_500);
  expect(held(table)).toHaveLength(0);
  state.holdResource = table;
  await answer(ahead);
  // Other reads stand between the two; they answer at once, one by one.
  for (let turn = 0; turn < 200 && !held(table).length; turn += 1) await wait(0);
  expect(held(table)).toHaveLength(1);
}

describe("a report list that is asked late", () => {
  it("waits for its answer and for the case list after it", async () => {
    await leaveTheQueueLate();
    await wait(300);
    state.holdResource = links;
    await answer(table);
    for (let turn = 0; turn < 200 && !held(links).length; turn += 1) await wait(0);
    expect(held(links)).toHaveLength(1);
    await wait(300);
    await answer(links);
    const { product } = await loader.loadRoute("hub");
    expect(product.intakeUnavailable).toBe(false);
    expect(product.intake).toMatchObject([{ id: "r1", case_id: "c1" }]);
  });

  it("gives the read that replaces an invalidated case list its own time", async () => {
    start();
    state.holdResource = links;
    visit("hub");
    await wait(8_950);
    expect(held(links)).toHaveLength(1);
    loader.invalidateResources([links]);
    // The old read ends with its own time; its replacement is asked then.
    await wait(100);
    expect(held(links)).toHaveLength(2);
    await wait(300);
    await answer(links);
    const { product } = await loader.loadRoute("hub");
    expect(product.intakeUnavailable).toBe(false);
    expect(product.intake).toMatchObject([{ id: "r1", case_id: "c1" }]);
  });

  it("still says so when it really stalls, before the page gives up, and Try again reads it", async () => {
    await leaveTheQueueLate();
    state.holdResource = links;
    await answer(table);
    for (let turn = 0; turn < 200 && !held(links).length; turn += 1) await wait(0);
    expect(held(links)).toHaveLength(1);
    await wait(1_000);
    // The first pass ran out of time; the app has started the next one.
    visit("hub");
    expect(status(links)).toBe("loading");
    expect(loader.stateForRoute("hub").status).toBe("loading");
    await wait(3_100);
    expect(status(links)).toBe("error");
    expect(loader.stateForRoute("hub").status).toBe("loaded");
    const failed = await loader.loadRoute("hub");
    expect(failed.product).toMatchObject({ intakeUnavailable: true, intake: [] });
    state.holdResource = null;
    loader.retryFailedResources([links]);
    const fresh = await loader.loadRoute("hub");
    expect(fresh.product).toMatchObject({ intakeUnavailable: false, intake: [{ id: "r1", case_id: "c1" }] });
  });
});

describe("Be heard, coming from Home", () => {
  const page = (data) => <LanguageProvider lang="en"><ProductHubView data={data} triageAccess /></LanguageProvider>;
  const failure = () => screen.queryByText(t("en", "app.loadFailed"));

  it("shows that the list is loading, not a failure, on a database without the case list", async () => {
    start();
    state.errors = { [links]: { code: "PGRST202", message: "not there yet" } };
    // There the case links come from the table of reports itself.
    state.rows[table] = [{ ...report, report_id: report.id, case_id: "c1" }];
    expect((await loader.loadRoute("hub")).product.intake).toHaveLength(1);
    const home = await loader.loadRoute("today");
    expect(home.product.intakeUnavailable).toBe(false);
    const view = render(page(home));
    fireEvent.click(screen.getByRole("button", { name: t("en", "hub.tab.voice") }));
    expect(failure()).toBeNull();
    expect(screen.queryByText(t("en", "hub.emptyIntake"))).toBeNull();
    expect(screen.getByText(t("en", "app.loading"))).toHaveAttribute("role", "status");
    view.rerender(page(await loader.loadRoute("hub")));
    expect(screen.getByText(report.details)).toBeVisible();
    expect(screen.queryByText(t("en", "app.loading"))).toBeNull();
  });

  it("keeps a real failure for Be heard's own answer", async () => {
    start();
    state.errors = { [links]: { code: "42501", message: "private detail" } };
    expect((await loader.loadRoute("hub")).product.intakeUnavailable).toBe(true);
    const view = render(page(await loader.loadRoute("today")));
    fireEvent.click(screen.getByRole("button", { name: t("en", "hub.tab.voice") }));
    expect(failure()).toBeNull();
    view.rerender(page(await loader.loadRoute("hub")));
    expect(failure()).toBeVisible();
  });

  it("keeps the list it knows when nothing has to be asked again", async () => {
    start();
    await loader.loadRoute("hub");
    const { product } = await loader.loadRoute("today");
    expect(product).toMatchObject({ intakePending: false, intakeUnavailable: false, intake: [{ id: "r1", case_id: "c1" }] });
  });
});
