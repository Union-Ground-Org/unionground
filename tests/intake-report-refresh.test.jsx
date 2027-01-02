import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { createMemberBackendHarness } from "./helpers/memberBackendHarness.js";

const table = "table:member_intake_reports";
const links = "rpc:list_intake_report_cases";
const report = { id: "r1", category: "workplace", title: "Shift", details: "My hours", status: "new" };

it.each([table, links])("removes the open triage and the link when %s fails to refresh", async resource => {
  const { state, client, user } = createMemberBackendHarness();
  state.session = { user: user("model-a") };
  state.rows[table] = [{ ...report, case_id: "previously-open" }];
  state.rows[links] = [{ report_id: report.id, case_id: "previously-open" }];
  const loader = createMemberSessionLoader(client, state.session.user);
  const page = data => <LanguageProvider lang="en"><ProductHubView data={data} triageAccess /></LanguageProvider>;
  try {
    const view = render(page(await loader.loadRoute("hub")));
    fireEvent.click(screen.getByRole("button", { name: t("en", "hub.tab.voice") }));
    fireEvent.click(screen.getByRole("button", { name: t("en", "hub.intake.triage") }));
    expect(screen.getByRole("dialog")).toHaveTextContent(t("en", "hub.intake.outcome.case"));
    state.errors = { [resource]: { code: "42501", message: "private detail" } };
    loader.invalidateResources([resource]);
    const failed = await loader.loadRoute("hub");
    expect(failed.product.intake).toEqual([]);
    view.rerender(page(failed));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(report.details)).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(t("en", "app.loadFailed"));
    state.errors = {};
    state.rows[links] = [];
    loader.retryFailedResources([resource]);
    view.rerender(page(await loader.loadRoute("hub")));
    expect(screen.getByText(report.details)).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(t("en", "hub.intake.outcome.case"))).toBeNull();
  } finally {
    loader.dispose();
  }
});

it.each([table, links])("withholds stale intake when %s stalls and ignores the old answer after retry", async resource => {
  vi.useFakeTimers();
  const { state, client, user } = createMemberBackendHarness();
  state.session = { user: user("model-a") };
  state.rows[table] = [report];
  state.rows[links] = [{ report_id: report.id, case_id: "old" }];
  const loader = createMemberSessionLoader(client, state.session.user);
  try {
    expect((await loader.loadRoute("hub")).product.intake[0].case_id).toBe("old");
    state.holdResource = resource;
    loader.invalidateResources([resource]);
    let failed;
    loader.loadRoute("hub").then(value => { failed = value; });
    await vi.advanceTimersByTimeAsync(9_500);
    expect(failed?.product).toMatchObject({ intakeUnavailable: true, intake: [] });
    state.holdResource = null;
    state.rows[links] = [];
    loader.retryFailedResources([resource]);
    const fresh = await loader.loadRoute("hub");
    expect(fresh.product.intakeUnavailable).toBe(false);
    expect(fresh.product.intake[0].case_id).toBeNull();
    const old = state.pending.find(op => op.resource === resource);
    old.resolve({ data: old.data, error: null });
    expect((await loader.loadRoute("hub")).product.intake[0].case_id).toBeNull();
  } finally {
    loader.dispose();
    vi.useRealTimers();
  }
});
