import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { loadStewardDesk, loadVpOverview } from "../src/lib/memberApi.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { StewardView } from "../src/views/StewardView.jsx";
import { VpView } from "../src/views/VpView.jsx";

const ok = data => ({ data, error: null });
const failed = { data: null, error: { message: "fixture read failed" } };
const valid = { open_requests: 0, awaiting_reply: 4, broadcasts_30d: "7" };
const overview = { memberCount: 9, newThisYear: 0, activeGrievances: 3, turnout: null };

function home(role, lang, theme, read, profiles = 11) {
  const member = { id: "staff", organizationId: "org", chapterId: "north", initials: "NF" };
  const route = "/m/" + role;
  window.history.replaceState({}, "", route);
  const client = {
    rpc: vi.fn(async name => {
      if (name === "get_steward_desk_kpis" || name === "get_vp_overview") return read();
      if (name === "get_steward_chapter_member_count") return profiles === null ? failed : ok(profiles);
      return ok([]);
    }),
    from: () => ({ select: () => ({ count: 18, error: null, data: null }) }),
  };
  const View = role === "vp" ? VpView : StewardView;
  const api = { loadDesk: options => role === "vp" ? loadVpOverview(client) : loadStewardDesk(client, options) };
  render(<WorkspaceThemeContext.Provider value={theme}><LanguageProvider lang={lang}>
    <WorkspacePages view={role} hat={role} location={route} navigate={vi.fn()} menu={false}>
      <View data={{ member, roles: [role], events: [] }} api={api} onNotice={vi.fn()} />
    </WorkspacePages>
  </LanguageProvider></WorkspaceThemeContext.Provider>);
  return client;
}

describe.each(["union-ground"])("staff Home totals in %s", theme => {
  describe.each(["en", "es"])("%s", lang => {
    const label = key => t(lang, key);
    const summary = role => screen.findByRole("group", { name: label(role === "vp" ? "vp.title" : "steward.summaryLabel") });
    const tile = (group, key) => within(group).getByText(label(key)).nextElementSibling;

    it("keeps authorized Steward totals, including zero and an estimated profile count", async () => {
      home("steward", lang, theme, () => ok([valid]), null);
      const group = await summary("steward");
      expect(tile(group, "steward.kpiOpen")).toHaveTextContent(/^0/);
      expect(tile(group, "steward.kpiAwaiting")).toHaveTextContent(/^4/);
      expect(tile(group, "steward.kpiBroadcasts")).toHaveTextContent(/^7/);
      expect(tile(group, "steward.kpiCoveredEstimate")).toHaveTextContent("18");
      expect(group).not.toHaveTextContent(/Hidden|Oculto|25/);
    });

    it.each([
      ["empty row set", ok([])],
      ["failed counts", failed],
      ["partial counts", ok([{ open_requests: null, awaiting_reply: 4 }])],
    ])("does not invent a Steward total for %s and retries the overview", async (kind, first) => {
      let result = first;
      const client = home("steward", lang, theme, () => result);
      const group = await summary("steward");
      expect(tile(group, "steward.kpiOpen")).toHaveTextContent("—");
      expect(tile(group, "steward.kpiCovered")).toHaveTextContent("11");
      expect(tile(group, "steward.kpiAwaiting")).toHaveTextContent(kind === "partial counts" ? "4" : "—");
      expect(tile(group, "steward.kpiBroadcasts")).toHaveTextContent("—");
      expect(screen.getByText(label("steward.kpiUnavailable"))).toBeVisible();
      expect(group).not.toHaveTextContent(/Hidden|Oculto|25/);
      result = ok([valid]);
      fireEvent.click(screen.getByRole("button", { name: label("steward.tryAgain") }));
      expect(tile(await summary("steward"), "steward.kpiOpen")).toHaveTextContent(/^0/);
      expect(screen.queryByText(label("steward.kpiUnavailable"))).toBeNull();
      expect(client.rpc.mock.calls.map(([name]) => name)).toEqual([
        "get_steward_desk_kpis", "get_steward_chapter_member_count",
        "get_steward_desk_kpis", "get_steward_chapter_member_count",
      ]);
    });

    it("keeps authorized VP counts and measured zero votes even below 25", async () => {
      home("vp", lang, theme, () => ok({ ...overview, turnout: { title: "Closed", totalVotes: 0, quorumTarget: 30 } }));
      const group = await summary("vp");
      expect(tile(group, "vp.kpiMembers")).toHaveTextContent(/^9$/);
      expect(tile(group, "vp.kpiNewYear")).toHaveTextContent(/^0$/);
      expect(tile(group, "vp.kpiChapterOpenCases")).toHaveTextContent(/^3$/);
      expect(tile(group, "vp.kpiTurnout")).toHaveTextContent(/^0/);
      expect(group).not.toHaveTextContent(/Hidden|Oculto|25/);
    });

    it("does not calculate quorum participation from an unread vote count", async () => {
      home("vp", lang, theme, () => ok({ memberCount: 3, turnout: { title: "Closed", totalVotes: null, quorumTarget: 30 } }));
      const group = await summary("vp");
      expect(within(group).queryByText(label("vp.kpiTurnout"))).toBeNull();
      expect(within(group).queryByText(label("vp.kpiNewYear"))).toBeNull();
      expect(group).not.toHaveTextContent(/Hidden|Oculto|25/);
      expect(screen.getByText("Closed")).toBeVisible();
    });

    it("distinguishes an unread VP overview from no closed vote and retries", async () => {
      let result = ok(null);
      home("vp", lang, theme, () => result);
      expect(await screen.findByRole("alert")).toHaveTextContent(label("app.loadFailed"));
      expect(screen.queryByText(label("vp.noVote"))).toBeNull();
      result = ok(overview);
      fireEvent.click(screen.getByRole("button", { name: label("app.tryAgain") }));
      expect(await screen.findByText(label("vp.noVote"))).toBeVisible();
    });
  });
});

it.each(["en", "es"])("does not fill absent VP totals with zero in the legacy tile branch (%s)", async lang => {
  home("vp", lang, "legacy", () => ok({ memberCount: 12 }));
  const group = await screen.findByRole("group", { name: t(lang, "vp.title") });
  expect(within(group).getByText("12")).toBeVisible();
  expect(within(group).queryAllByText("0")).toHaveLength(0);
  expect(screen.queryByText(t(lang, "vp.noVote"))).toBeNull();
});

describe.each(["union-ground"])("mounted %s Home with a stable loader", theme => {
  it.each([["en", "steward"], ["es", "steward"], ["en", "vp"], ["es", "vp"]])("retires previous scopes and rejects late replies (%s, %s)", async (lang, role) => {
    const View = role === "vp" ? VpView : StewardView;
    const north = { id: "staff", chapterId: "north", organizationId: "org" };
    const pending = [];
    const api = { loadDesk: vi.fn(() => {
      const read = Promise.withResolvers();
      pending.push(read);
      return read.promise;
    }) };
    const page = member => <WorkspaceThemeContext.Provider value={theme}><LanguageProvider lang={lang}>
      <WorkspacePages view={role} hat={role} location={"/m/" + role} navigate={vi.fn()} menu={false}>
        <View api={api} data={{ member, events: [] }} />
      </WorkspacePages>
    </LanguageProvider></WorkspaceThemeContext.Provider>;
    const finish = (index, openRequests) => act(async () => {
      pending[index].resolve(role === "vp" ? { overview: { ...overview, memberCount: openRequests } }
        : { queue: [], threads: [], broadcasts: [], formsInbox: [], caseload: [],
          kpis: { openRequests, awaitingReply: 0, membersCovered: 7, broadcasts30d: 3 } });
    });
    const ui = render(page(north));
    await finish(0, 91);
    expect(screen.getByText("91")).toBeVisible();
    ui.rerender(page({ ...north, chapterId: "south" }));
    expect(ui.container.textContent).not.toContain("91");
    ui.rerender(page(north));
    expect(ui.container.textContent).not.toContain("91");
    await finish(2, 92);
    await finish(1, 93);
    expect(screen.getByText("92")).toBeVisible();
    expect(ui.container.textContent).not.toContain("93");

    const other = { ...north, organizationId: "other" };
    ui.rerender(page(other));
    expect(ui.container.textContent).not.toContain("92");
    ui.rerender(page({ ...other, id: "next" }));
    await finish(3, 94);
    expect(ui.container.textContent).not.toContain("94");
    await finish(4, 95);
    expect(screen.getByText("95")).toBeVisible();

    // The first north request can still be in flight on the return visit.
    ui.rerender(page(north));
    ui.rerender(page({ ...north, chapterId: "south" }));
    ui.rerender(page(north));
    await finish(7, 96);
    await finish(5, 97);
    await finish(6, 98);
    expect(screen.getByText("96")).toBeVisible();
    expect(ui.container.textContent).not.toMatch(/97|98/);
  });
});
