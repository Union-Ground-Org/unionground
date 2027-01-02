// Rounds of the
// same poll are grouped under the newest; "earlier rounds open underneath with
// their closing dates and published results". Record #12882 (U02-R2-61,
// U02-R2-67): an open poll and its earlier closed round used to be listed as
// two polls.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { VotingView } from "../src/views/VotingView.jsx";
import { groupPollRounds } from "../src/lib/pollRounds.js";
import { publishedRoundResults } from "../src/lib/pollRoundResults.js";
import { PublishedPulseResults } from "../src/views/PublishedPulseResults.jsx";
import { t as translate } from "../src/lib/i18n.js";

const DAY = 86_400_000;
const at = (days) => new Date(Date.UTC(2026, 11, 11, 22) + days * DAY).toISOString();
const poll = (id, title, closesIn, extra = {}) => ({
  id, kind: "pulse", title, closed: closesIn < 0, closesAt: at(closesIn),
  meta: `Pulse · closes ${closesIn}`, options: [{ id: `${id}-yes`, label: "Yes" }, { id: `${id}-no`, label: "No" }], ...extra,
});

describe("groupPollRounds", () => {
  it("leads with the open round and folds the earlier closed rounds under it, newest first", () => {
    const groups = groupPollRounds([
      poll("open", "Who gets the new cases", 5),
      poll("other", "Your usual handover time", 3),
      poll("old-1", "Who gets the new cases", -8),
      poll("old-2", "who gets the  new cases ", -1),
    ]);
    expect(groups.map((group) => [group.lead.id, group.earlier.map((round) => round.id)])).toEqual([
      ["open", ["old-2", "old-1"]],
      ["other", []],
    ]);
  });

  it("leads with the newest closed round when none is open, and keeps a second open round answerable", () => {
    expect(groupPollRounds([poll("a", "Same", -9), poll("b", "Same", -2)]).map((g) => [g.lead.id, g.earlier.map((r) => r.id)]))
      .toEqual([["b", ["a"]]]);
    expect(groupPollRounds([poll("x", "Same", 2), poll("y", "Same", 6), poll("z", "Same", -3)]).map((g) => [g.lead.id, g.earlier.map((r) => r.id)]))
      .toEqual([["y", ["z"]], ["x", []]]);
    expect(groupPollRounds([poll("n1", "", -1), poll("n2", "", -2)])).toHaveLength(2);
  });
});

// One published row as get_member_campaign_pulse_results returns it.
const published = (surveyId, day, yes, no) => ({
  surveyId, title: "Who gets the new cases", titleEs: "Quién recibe los casos nuevos", publishedAt: at(day),
  options: [{ optionId: `${surveyId}-yes`, label: "Yes", labelEs: "Sí", votes: yes }, { optionId: `${surveyId}-no`, label: "No", labelEs: "No", votes: no }],
});
const filler = (n, day) => Array.from({ length: n }, (_, i) => ({ surveyId: `other-${day}-${i}`, title: "Other", titleEs: "Otra", publishedAt: at(day), options: [] }));
// A client whose RPC serves fixed pages, one per call, in order.
const pagedClient = (pages) => {
  const rpc = vi.fn(() => Promise.resolve(pages.length ? { data: pages.shift(), error: null } : { data: [], error: null }));
  return { rpc };
};

const rounds = [
  poll("open", "Who gets the new cases", 5),
  poll("old-published", "Who gets the new cases", -8),
  poll("old-silent", "Who gets the new cases", -1),
];

function renderVoting({ lang = "en", alt = false, desktop = false, client = null, pollRows = rounds } = {}) {
  const planItems = [...(fallbackData.planItems ?? []).filter((item) => item.kind !== "pulse"), ...pollRows];
  return render(
    <LanguageProvider lang={lang}>
      <VotingView data={{ ...fallbackData, planItems }} demo alt={alt} desktop={desktop} ballotHistoryClient={client} onSuggestPoll={vi.fn()} onPlanAction={vi.fn()} onOpenSurvey={vi.fn()} />
    </LanguageProvider>,
  );
}
const openFold = (summary) => {
  const card = document.getElementById("survey-open");
  const fold = within(card).getByText(summary).closest("details");
  act(() => { fold.open = true; fold.dispatchEvent(new Event("toggle")); });
  return fold;
};

describe("Voting folds earlier rounds with their published results", () => {
  it.each([
    ["en", false, "Earlier rounds (2)", "Results not published", "Yes", "41 responses"],
    ["es", false, "Rondas anteriores (2)", "Resultados no publicados", "Sí", "41 respuestas"],
    ["en", true, "Earlier rounds (2)", "Results not published", "Yes", "41 responses"],
  ])("shows a found round's published results and says when a round was not published (%s, alternate layout %s)", async (lang, alt, summary, notPublished, yes, count) => {
    const client = pagedClient([[published("old-published", -7, 41, 12)]]);
    renderVoting({ lang, alt, client });
    expect(screen.getAllByText("Who gets the new cases", { selector: "h2, h3" })).toHaveLength(1);
    const card = document.getElementById("survey-open");
    expect(within(card).getAllByRole("button", { name: /Yes|No|Sí/u }).length).toBeGreaterThan(0);
    // Nothing is read until the member opens the fold.
    expect(client.rpc).not.toHaveBeenCalled();
    const fold = openFold(summary);
    await waitFor(() => expect(document.getElementById("survey-old-published")).toHaveTextContent(count));
    const rows = within(fold).getAllByRole("listitem").filter((row) => row.id.startsWith("survey-"));
    expect(rows.map((row) => row.id)).toEqual(["survey-old-silent", "survey-old-published"]);
    expect(rows[0]).toHaveTextContent(notPublished);
    expect(within(rows[1]).getByText(yes)).toBeVisible();
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith("get_member_campaign_pulse_results", {
      p_before_published_at: null,
      p_before_survey_id: null,
      p_survey_ids: ["old-silent", "old-published"],
    });
  });

  it("pages until every earlier round is found, then stops", async () => {
    const page1 = [...filler(20, -1), ...filler(1, -2)];
    const page2 = [published("old-silent", -2, 30, 5), ...filler(19, -3), ...filler(1, -4)];
    const page3 = [published("old-published", -7, 41, 12), ...filler(5, -9)];
    const client = pagedClient([page1, page2, page3, [published("never-read", -20, 1, 1)]]);
    renderVoting({ client });
    openFold("Earlier rounds (2)");
    await waitFor(() => expect(document.getElementById("survey-old-published")).toHaveTextContent("41 responses"));
    expect(document.getElementById("survey-old-silent")).toHaveTextContent("30 responses");
    expect(client.rpc).toHaveBeenCalledTimes(3);
    // Each next page starts after the 20th row of the page before, keeping the selection filter.
    expect(client.rpc.mock.calls[0][1]).toEqual({
      p_before_published_at: null,
      p_before_survey_id: null,
      p_survey_ids: ["old-silent", "old-published"],
    });
    expect(client.rpc.mock.calls[1][1]).toEqual({
      p_before_published_at: page1[19].publishedAt,
      p_before_survey_id: page1[19].surveyId,
      p_survey_ids: ["old-silent", "old-published"],
    });
    expect(client.rpc.mock.calls[2][1]).toEqual({
      p_before_published_at: page2[19].publishedAt,
      p_before_survey_id: page2[19].surveyId,
      p_survey_ids: ["old-silent", "old-published"],
    });
  });

  it("says loading, then the error with a retry, then the results", async () => {
    let fail = true;
    const rpc = vi.fn(() => (fail ? Promise.resolve({ data: null, error: { code: "57014", message: "timeout" } })
      : Promise.resolve({ data: [published("old-published", -7, 41, 12)], error: null })));
    renderVoting({ client: { rpc } });
    const fold = openFold("Earlier rounds (2)");
    expect(within(fold).getByRole("status")).toHaveTextContent("Loading poll results…");
    expect(await within(fold).findByRole("alert")).toHaveTextContent("We couldn’t load the poll results. Try again.");
    fail = false;
    fireEvent.click(within(fold).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(document.getElementById("survey-old-published")).toHaveTextContent("41 responses"));
    expect(document.getElementById("survey-old-silent")).toHaveTextContent("Results not published");
  });

  // #14063: the server applies the current privacy minimum on
  // every read, so reopening reads afresh and a result it now withholds is
  // never shown from an earlier read, in this view or a later one.
  it("reads afresh on every opening, so a result the server now withholds is not shown from before", async () => {
    let withheld = false;
    const rpc = vi.fn(() => Promise.resolve({ data: withheld ? [] : [published("old-published", -7, 41, 12)], error: null }));
    const client = { rpc };
    const view = renderVoting({ client });
    let fold = openFold("Earlier rounds (2)");
    await waitFor(() => expect(document.getElementById("survey-old-published")).toHaveTextContent("41 responses"));
    withheld = true;
    // Closing and opening again in the same view.
    act(() => { fold.open = false; fold.dispatchEvent(new Event("toggle")); });
    act(() => { fold.open = true; fold.dispatchEvent(new Event("toggle")); });
    await waitFor(() => expect(document.getElementById("survey-old-published")).toHaveTextContent("Results not published"));
    expect(document.getElementById("survey-old-published")).not.toHaveTextContent("41 responses");
    // And in a later view with the same client.
    view.unmount();
    renderVoting({ client });
    fold = openFold("Earlier rounds (2)");
    await waitFor(() => expect(document.getElementById("survey-old-published")).toHaveTextContent("Results not published"));
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(await publishedRoundResults(client, ["old-published"])).toEqual(new Map([["old-published", null]]));
  });

  it("opens the earlier rounds and reads their results when the page's link names one of them", async () => {
    window.history.replaceState({}, "", "/m/voting?survey=old-silent");
    try {
      const client = pagedClient([[published("old-silent", -2, 30, 5)]]);
      renderVoting({ client });
      expect(document.getElementById("survey-old-silent").closest("details").open).toBe(true);
      await waitFor(() => expect(document.getElementById("survey-old-silent")).toHaveTextContent("30 responses"));
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("falls back to the two-argument RPC on an older database without p_survey_ids (ledger 1670)", async () => {
    const page1 = [...filler(20, -1), ...filler(1, -2)];
    const page2 = [published("old-published", -7, 41, 12)];
    const pages = [page1, page2];
    const rpc = vi.fn((_name, args) => {
      if ("p_survey_ids" in args) {
        return Promise.resolve({
          data: null,
          error: { code: "PGRST202", message: "Could not find the function public.get_member_campaign_pulse_results(p_before_published_at, p_before_survey_id, p_survey_ids) in the schema cache" },
        });
      }
      return Promise.resolve({ data: pages.length ? pages.shift() : [], error: null });
    });
    renderVoting({ client: { rpc } });
    openFold("Earlier rounds (2)");
    await waitFor(() => expect(document.getElementById("survey-old-published")).toHaveTextContent("41 responses"));
    expect(document.getElementById("survey-old-silent")).toHaveTextContent("Results not published");
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc.mock.calls[0][1]).toEqual({
      p_before_published_at: null,
      p_before_survey_id: null,
      p_survey_ids: ["old-silent", "old-published"],
    });
    expect(rpc.mock.calls[1][1]).toEqual({ p_before_published_at: null, p_before_survey_id: null });
    expect(rpc.mock.calls[2][1]).toEqual({ p_before_published_at: page1[19].publishedAt, p_before_survey_id: page1[19].surveyId });
  });

  it("treats an uninstalled RPC as nothing published when both signatures return PGRST202", async () => {
    const rpc = vi.fn(() => Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }));
    renderVoting({ client: { rpc } });
    const fold = openFold("Earlier rounds (2)");
    await waitFor(() => expect(document.getElementById("survey-old-published")).toHaveTextContent("Results not published"));
    expect(document.getElementById("survey-old-silent")).toHaveTextContent("Results not published");
    expect(within(fold).queryByRole("alert")).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0][1]).toEqual({
      p_before_published_at: null,
      p_before_survey_id: null,
      p_survey_ids: ["old-silent", "old-published"],
    });
    expect(rpc.mock.calls[1][1]).toEqual({ p_before_published_at: null, p_before_survey_id: null });
  });
});

describe("publishedRoundResults survey-id filter (ledger 1670)", () => {
  it("batches more than 100 survey ids into requests of at most 100 and keeps paging within a batch", async () => {
    const allIds = Array.from({ length: 205 }, (_, i) => `round-${i}`);
    const publishedRows = new Map([
      ...Array.from({ length: 25 }, (_, i) => [`round-${i}`, published(`round-${i}`, -(i + 1), 30 + i, 5)]),
      ["round-150", published("round-150", -151, 44, 6)],
      ["round-204", published("round-204", -205, 55, 7)],
    ]);
    const rpc = vi.fn((_name, args) => {
      const filter = args.p_survey_ids;
      if (!Array.isArray(filter) || filter.length > 100 || filter.some((id) => !id || id.length > 128)) {
        return Promise.resolve({ data: null, error: { code: "22023", message: "survey filter must contain at most 100 nonempty survey ids" } });
      }
      const matching = filter
        .map((id) => publishedRows.get(id))
        .filter(Boolean)
        .filter((row) => !args.p_before_published_at || row.publishedAt < args.p_before_published_at
          || (row.publishedAt === args.p_before_published_at && row.surveyId < args.p_before_survey_id));
      return Promise.resolve({ data: matching.slice(0, 21), error: null });
    });

    const results = await publishedRoundResults({ rpc }, allIds);

    expect(rpc).toHaveBeenCalledTimes(4);
    expect(rpc.mock.calls.map(([, args]) => args.p_survey_ids.length)).toEqual([100, 100, 100, 5]);
    expect(rpc.mock.calls[0][1]).toEqual({
      p_before_published_at: null,
      p_before_survey_id: null,
      p_survey_ids: allIds.slice(0, 100),
    });
    expect(rpc.mock.calls[1][1]).toEqual({
      p_before_published_at: publishedRows.get("round-19").publishedAt,
      p_before_survey_id: "round-19",
      p_survey_ids: allIds.slice(0, 100),
    });
    expect(rpc.mock.calls[2][1]).toEqual({
      p_before_published_at: null,
      p_before_survey_id: null,
      p_survey_ids: allIds.slice(100, 200),
    });
    expect(rpc.mock.calls[3][1]).toEqual({
      p_before_published_at: null,
      p_before_survey_id: null,
      p_survey_ids: allIds.slice(200, 205),
    });
    expect(results.size).toBe(205);
    for (const id of allIds) {
      expect(results.get(id)).toEqual(publishedRows.get(id) ?? null);
    }
  });

  it("falls back once across all remaining ids when >100 ids hit an older database without p_survey_ids", async () => {
    const allIds = Array.from({ length: 105 }, (_, i) => `round-${i}`);
    const page1 = [published("round-5", -1, 31, 4), ...filler(19, -2), ...filler(1, -3)];
    const page2 = [published("round-104", -4, 42, 8)];
    const pages = [page1, page2];
    const rpc = vi.fn((_name, args) => {
      if ("p_survey_ids" in args) return Promise.resolve({ data: null, error: { code: "PGRST202", message: "missing signature" } });
      return Promise.resolve({ data: pages.length ? pages.shift() : [], error: null });
    });

    const results = await publishedRoundResults({ rpc }, allIds);

    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc.mock.calls[0][1].p_survey_ids).toHaveLength(100);
    expect(rpc.mock.calls[1][1]).toEqual({ p_before_published_at: null, p_before_survey_id: null });
    expect(rpc.mock.calls[2][1]).toEqual({ p_before_published_at: page1[19].publishedAt, p_before_survey_id: page1[19].surveyId });
    expect(results.get("round-5")).toEqual(page1[0]);
    expect(results.get("round-104")).toEqual(page2[0]);
    expect(results.get("round-0")).toBeNull();
  });

  it("deduplicates ids, skips empty or overlong ids, and rejects non-PGRST202 failures without falling back", async () => {
    const emptyRpc = vi.fn();
    expect(await publishedRoundResults({ rpc: emptyRpc }, [])).toEqual(new Map());
    const overlong = "x".repeat(129);
    expect(await publishedRoundResults({ rpc: emptyRpc }, ["", overlong])).toEqual(new Map([["", null], [overlong, null]]));
    expect(emptyRpc).not.toHaveBeenCalled();

    const foundRow = published("old-published", -7, 41, 12);
    const dedupRpc = vi.fn(() => Promise.resolve({ data: [foundRow], error: null }));
    const dedupResults = await publishedRoundResults({ rpc: dedupRpc }, ["old-published", "old-published", "", overlong, "old-silent"]);
    expect(dedupRpc).toHaveBeenCalledTimes(1);
    expect(dedupRpc).toHaveBeenCalledWith("get_member_campaign_pulse_results", {
      p_before_published_at: null,
      p_before_survey_id: null,
      p_survey_ids: ["old-published", "old-silent"],
    });
    expect(dedupResults).toEqual(new Map([
      ["old-published", foundRow],
      ["", null],
      [overlong, null],
      ["old-silent", null],
    ]));

    const timeoutRpc = vi.fn(() => Promise.resolve({ data: null, error: { code: "57014", message: "timeout" } }));
    await expect(publishedRoundResults({ rpc: timeoutRpc }, ["old-published"])).rejects.toMatchObject({ code: "57014" });
    expect(timeoutRpc).toHaveBeenCalledTimes(1);

    const invalidPayloadRpc = vi.fn(() => Promise.resolve({ data: null, error: null }));
    await expect(publishedRoundResults({ rpc: invalidPayloadRpc }, ["old-published"])).rejects.toThrow("Poll results response unavailable");
    expect(invalidPayloadRpc).toHaveBeenCalledTimes(1);
  });
});

describe("Past's published poll results group rounds of the same poll", () => {
  it.each([["en", "Earlier rounds (1)", "Pulse · Closes Dec 3 · Closed"], ["es", "Rondas anteriores (1)", "Pulso · Cierra el 3 dic · Cerrada"]])("shows the earlier round's closing label under the newest (%s, ledger 1671)", async (lang, summary, closingLabel) => {
    const page = [published("r3", -1, 50, 10), { ...published("o1", -2, 33, 7), title: "Other poll", titleEs: "Otra encuesta" }, published("r2", -8, 41, 12)];
    const client = { rpc: vi.fn(() => ({ abortSignal: () => Promise.resolve({ data: page, error: null }) })) };
    const pollById = new Map([["r2", poll("r2", "Who gets the new cases", -9, { meta: closingLabel })]]);
    const view = render(<LanguageProvider lang={lang}><PublishedPulseResults client={client} lang={lang} t={(key, vars) => translate(lang, key, vars)} pollById={pollById} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button"));
    const title = lang === "es" ? "Quién recibe los casos nuevos" : "Who gets the new cases";
    await waitFor(() => expect(screen.getAllByText(title)).toHaveLength(1));
    const entry = screen.getByText(title).closest("details");
    expect(within(entry).getByText(lang === "es" ? "50 respuestas" : "50 responses", { exact: false })).toBeInTheDocument();
    const fold = within(entry).getByText(summary).closest("details");
    expect(within(fold).getByText(closingLabel)).toBeInTheDocument();
    expect(within(fold).queryByText(/^(Published|Publicados el)/u)).toBeNull();
    expect(within(fold).getByText(lang === "es" ? "41 respuestas" : "41 responses", { exact: false })).toBeInTheDocument();
    // Another title stays its own entry; the server's single call is unchanged.
    expect(screen.getByText(lang === "es" ? "Otra encuesta" : "Other poll")).toBeInTheDocument();
    // A known round with no label must not be relabelled as a publication.
    // Only a round absent from the member's list gets that fallback.
    view.rerender(<LanguageProvider lang={lang}><PublishedPulseResults client={client} lang={lang} t={(key, vars) => translate(lang, key, vars)} pollById={new Map([["r2", { meta: "" }]])} /></LanguageProvider>);
    expect(within(fold).queryByText(/^(Published|Publicados el)/u)).toBeNull();
    view.rerender(<LanguageProvider lang={lang}><PublishedPulseResults client={client} lang={lang} t={(key, vars) => translate(lang, key, vars)} pollById={new Map()} /></LanguageProvider>);
    expect(within(fold).getByText(/^(Published|Publicados el)/u)).toBeInTheDocument();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["en", false, "Pulse · Closes Dec 3 · Closed"],
    ["es", false, "Pulso · Cierra el 3 dic · Cerrada"],
    ["en", true, "Pulse · Closes Dec 3 · Closed"],
    ["es", true, "Pulso · Cierra el 3 dic · Cerrada"],
  ])("Voting passes the member's own poll lookup to Past (%s, alternate %s, ledger 1671)", async (lang, alt, closingLabel) => {
    const page = [published("open", -1, 50, 10), published("old-published", -7, 41, 12)];
    const client = { rpc: vi.fn(() => ({ abortSignal: () => Promise.resolve({ data: page, error: null }) })) };
    renderVoting({ lang, alt, desktop: true, client, pollRows: rounds.map((row) => row.id === "old-published" ? { ...row, meta: closingLabel } : row) });
    if (!alt) fireEvent.click(screen.getByRole("button", { name: translate(lang, "voting.tabPast"), exact: true }));
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "voting.publishedPollResults"), exact: true }));
    const history = screen.getByRole("button", { name: translate(lang, "voting.publishedPollResults"), exact: true }).closest(".ballot-history");
    expect(await within(history).findByText(closingLabel)).toBeInTheDocument();
    expect(within(history.querySelector(".ballot-history__body")).queryByText(/^(Published|Publicados el)/u)).toBeNull();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });
});
