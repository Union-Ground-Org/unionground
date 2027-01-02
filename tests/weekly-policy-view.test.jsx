// #16617: a same-chapter write must refresh the view the person is on now.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { t } from "../src/lib/i18n.js";

afterEach(cleanup);

const ok = (data) => ({ data, error: null });
const cursor = {
  active: { id: "current", createdAt: "2099-01-08T15:15:00Z" },
  archive: { id: "past", createdAt: "2098-12-01T18:30:00Z" },
};
const question = (view, label) => ({
  id: view + label, body: view + " " + label, options: ["Day", "Night"],
  editorialState: view === "active" ? "submitted" : "archived", weekStart: "2099-01-05", score: 2,
});

describe.each(["en", "es"])("weekly view after a pending write (%s)", (lang) => {
  const w = (key) => t(lang, "engagement." + key);
  const button = (key) => screen.getByRole("button", { name: w(key) });
  const click = (key) => fireEvent.click(button(key));
  const toggle = (view) => view === "active" ? "showArchive" : "showActive";

  it.each([
    ["active", "archive", "savePolicy", "success"],
    ["archive", "active", "savePolicy", "success"],
    ["active", "active", "savePolicy", "success"],
    ["archive", "archive", "savePolicy", "success"],
    ["active", "archive", "savePolicy", "retry"],
    ["archive", "active", "savePolicy", "retry"],
    ["active", "archive", "reserve", "success"],
  ])("from %s to %s during %s (%s)", async (start, selected, action, outcome) => {
    const retry = outcome === "retry";
    const write = Promise.withResolvers();
    const older = Promise.withResolvers();
    const retryRead = Promise.withResolvers();
    let saved = false;
    let failNext = false;
    const page = (view) => ({
      items: [question(view, saved ? "refreshed" : "initial")],
      nextCursor: saved ? cursor[view] : { ...cursor[view], id: "initial-" + view },
    });
    const rpc = vi.fn(async (name, args) => {
      if (name === "get_staff_engagement_snapshot") return ok({ surveys: [], livePolls: [], channels: [], pulsePrompts: [] });
      if (name === "get_weekly_question_selection_workspace") {
        if (failNext) {
          failNext = false;
          return { data: null, error: { code: "22023", message: "read failed" } };
        }
        if (saved && retry) await retryRead.promise;
        return ok({ organizationId: "org", chapterId: "west", ...page("active"),
          policy: { enabled: true, cadence_days: saved ? 14 : 7, next_run_at: "2099-01-10T02:00:42Z" } });
      }
      if (name === "list_weekly_question_selection_page") return args.p_before_id ? older.promise : ok(page(args.p_view));
      if (["save_weekly_question_selection_policy", "review_weekly_poll_question"].includes(name)) return write.promise;
      return ok({});
    });
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ ready: true, zones: { released: false } }}>
      <StaffEngagement client={{ rpc }} session={{}} />
    </GroupTimeZonesProvider></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: w("weeklyPool") }));
    await screen.findByText("active initial");
    if (start === "archive") click("showArchive");
    await screen.findByText(start + " initial");
    if (action === "savePolicy") fireEvent.change(screen.getByLabelText(w("cadenceDays")), { target: { value: "14" } });
    click(action);
    if (action === "savePolicy") {
      expect(rpc).toHaveBeenCalledWith("save_weekly_question_selection_policy", {
        p_enabled: true, p_cadence_days: 14, p_minimum_pool_size: 3, p_selection_count: 1,
        p_priority_rule: "weighted_random", p_next_run_at: "2099-01-10T02:00:42Z",
      });
    } else {
      expect(rpc).toHaveBeenCalledWith("review_weekly_poll_question", expect.objectContaining({ p_question_id: "activeinitial", p_editorial_state: "reserved" }));
    }
    if (start !== selected) click(toggle(start));
    expect(await screen.findByText(selected + " initial")).toBeVisible();
    saved = true;
    failNext = Boolean(retry);
    await act(async () => { write.resolve(ok({})); });
    if (action === "savePolicy") expect(screen.getByText(w("policySaved"))).toBeVisible();
    if (retry) {
      expect(screen.queryByText(/^(active|archive) (refreshed|initial)$/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: t(lang, "app.tryAgain") }));
      expect(screen.queryByLabelText(w("cadenceDays"))).toBeNull();
      expect(screen.queryByRole("button", { name: w("loadOlder") })).toBeNull();
      await act(async () => { retryRead.resolve(); });
    }

    expect(button(toggle(selected))).toHaveAttribute("aria-pressed", String(selected === "archive"));
    click("loadOlder");
    expect(rpc).toHaveBeenLastCalledWith("list_weekly_question_selection_page", {
      p_view: selected, p_before_id: cursor[selected].id, p_before_created_at: cursor[selected].createdAt, p_limit: 26,
    });
    expect(button("loadOlder")).toHaveAttribute("aria-busy", "true");
    await act(async () => { older.resolve(ok({ items: [question(selected, "older")], nextCursor: null })); });
    expect(screen.getByText(selected + " refreshed")).toBeVisible();
    expect(screen.getByText(selected + " older")).toBeVisible();
    expect(screen.queryByText(selected === "archive" ? /^active (initial|refreshed)$/ : /^archive (initial|refreshed)$/)).toBeNull();
    expect(screen.queryByRole("button", { name: w("loadOlder") })).toBeNull();
  });
});
