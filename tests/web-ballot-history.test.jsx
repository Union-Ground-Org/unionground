import { createClient } from "@supabase/supabase-js";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { VotingView } from "../src/views/VotingView.jsx";
import { ballotHistoryFloor } from "../src/lib/ballotHistory.js";

const DAY = 86400000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const closesAt = daysAgo(60);
const rowId = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const row = (number, title = `Older ballot ${String(number).padStart(2, "0")}`, closes = closesAt) => ({
  id: rowId(number), title, title_es: null, closes_at: closes, closed_at: null,
  active: true, campaign_state: "open", chapter_id: "chapter-history", max_selections: 1,
});
const firstPage = Array.from({ length: 26 }, (_, index) => row(26 - index));
const oldBallot = row(1, "Oldest closed ballot");
const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" },
});

function ballotClient(fetch) {
  return createClient("https://ballot-history.invalid", "test-public-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch },
  });
}

const recentClosed = {
  ...fallbackData.planItems.find((item) => item.kind === "ballot"),
  id: "recent-closed", title: "Recent closed ballot", closed: true, receiptCode: "",
  closesAt: daysAgo(2), results: [{ optionId: "yes", label: "Yes", votes: 4 }],
  quorum: { totalVotes: 4, quorumTarget: 10 },
};

function voting(client, lang = "en", member = fallbackData.member, presentation = {}) {
  const data = { ...fallbackData, member, planItems: [recentClosed] };
  return (
    <LanguageProvider lang={lang}>
      <VotingView data={data} desktop onPlanAction={vi.fn()} ballotHistoryClient={client} {...presentation} />
    </LanguageProvider>
  );
}

describe("older ballot results on web", () => {
  afterEach(() => clearDeviceParityState());

  it("pages past a full page of tied close dates, retries, and opens the older result", async () => {
    let secondPageCalls = 0;
    const fetch = vi.fn(async (url, init) => {
      const request = new URL(url);
      if (request.pathname === "/rest/v1/rpc/get_ballot_tally") {
        expect(JSON.parse(init.body)).toEqual({ p_ballot_id: oldBallot.id });
        return response({
          ballotId: oldBallot.id, totalVotes: 10, quorumTarget: 20,
          options: [
            { optionId: "yes", label: "Yes", labelEs: "Sí", votes: 7 },
            { optionId: "no", label: "No", labelEs: "No", votes: 3 },
          ],
        });
      }
      expect(request.pathname).toBe("/rest/v1/member_ballots");
      expect(request.searchParams.get("limit")).toBe("26");
      expect(request.searchParams.get("order")).toBe("closes_at.desc,id.desc");
      const ors = request.searchParams.getAll("or").join(" ");
      expect(ors).toContain("closes_at.lte.");
      expect(ors).toContain("closes_at.gte.");
      expect(ors).toContain("closed_at.gte.");
      expect(request.searchParams.get("campaign_state")).toBe("neq.draft");
      const cursor = request.searchParams.getAll("or").find((value) => value.includes("closes_at.lt."));
      if (!cursor) return response(firstPage);
      expect(cursor).toContain(`closes_at.lt."${closesAt}"`);
      expect(cursor).toContain(`and(closes_at.eq."${closesAt}",id.lt."${rowId(2)}")`);
      if (++secondPageCalls === 1) return response({ code: "PGRST000", message: "Unavailable" }, 500);
      return response([oldBallot, row(0, "Beyond the past year", daysAgo(400))]);
    });
    render(voting(ballotClient(fetch)));
    fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText("Recent closed ballot")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Older ballot results" }));
    expect(await screen.findByRole("button", { name: /Older ballot 02/ })).toBeVisible();
    expect(screen.queryByText(oldBallot.title)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Couldn’t load older ballots. Try again.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Oldest closed ballot/ })).toBeVisible();
    // The row closed more than a year ago stays out of the past-year history.
    expect(screen.queryByText("Beyond the past year")).toBeNull();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Oldest closed ballot/ }));
    expect(await screen.findByText("Yes")).toBeVisible();
    expect(screen.getByText("7 votes · 70%")).toBeVisible();
    expect(screen.getByText("3 votes · 30%")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByRole("button", { name: /Older ballot 02/ })).toBeVisible();
  });

  it("opens an early-closed ballot in the alternate shell and switches its stored text to Spanish", async () => {
    const early = { ...oldBallot, title_es: "Boleta cerrada", closed_at: daysAgo(35), closes_at: daysAgo(-7) };
    const fetch = vi.fn(async (url) => new URL(url).pathname.endsWith("/rpc/get_ballot_tally")
      ? response({ ballotId: early.id, options: [{ optionId: "yes", label: "Yes", labelEs: "Sí", votes: 2 }] })
      : response([early]));
    const client = ballotClient(fetch);
    const { rerender } = render(voting(client, "en", fallbackData.member, { alt: true }));
    fireEvent.click(screen.getByRole("button", { name: "Older ballot results" }));
    fireEvent.click(await screen.findByRole("button", { name: /Oldest closed ballot/ }));
    expect(await screen.findByText("Yes")).toBeVisible();
    rerender(voting(client, "es", fallbackData.member, { alt: true }));
    expect(screen.getByRole("button", { name: /Boleta cerrada/ })).toBeVisible();
    expect(screen.getByText("Sí")).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("shows an honest Spanish empty result", async () => {
    const fetch = vi.fn(async () => response([]));
    render(voting(ballotClient(fetch), "es"));
    fireEvent.click(screen.getByRole("button", { name: "Votos anteriores" }));
    fireEvent.click(screen.getByRole("button", { name: "Resultados de votaciones anteriores" }));
    expect(await screen.findByText("No hay votaciones cerradas más antiguas del último año.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Siguiente" })).toBeNull();
  });

  it("uses the group's midnight one calendar year earlier, including the leap-day clamp", () => {
    expect(ballotHistoryFloor(Date.UTC(2026, 11, 3, 2), "America/Los_Angeles").toISOString()).toBe("2025-12-02T08:00:00.000Z");
    expect(ballotHistoryFloor(Date.UTC(2028, 1, 29, 12), "America/New_York").toISOString()).toBe("2027-02-28T05:00:00.000Z");
  });

  it("keeps a failed result quiet until the voter retries it", async () => {
    let tallyCalls = 0;
    const fetch = vi.fn(async (url) => {
      if (!new URL(url).pathname.endsWith("/rpc/get_ballot_tally")) return response([oldBallot]);
      tallyCalls += 1;
      return tallyCalls === 1 ? response({ code: "PGRST000" }, 500) : response({ ballotId: oldBallot.id, options: [] });
    });
    render(voting(ballotClient(fetch)));
    fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
    fireEvent.click(screen.getByRole("button", { name: "Older ballot results" }));
    fireEvent.click(await screen.findByRole("button", { name: /Oldest closed ballot/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load this ballot’s result.");
    expect(tallyCalls).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No result was published for this ballot.")).toBeVisible();
    expect(tallyCalls).toBe(2);
  });

  it("clears the visible history on an organization switch even if the account and chapter stay the same", async () => {
    const fetch = vi.fn(async () => response([oldBallot]));
    const client = ballotClient(fetch);
    const { rerender } = render(voting(client, "en", { ...fallbackData.member, organizationId: "org-a" }));
    fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
    fireEvent.click(screen.getByRole("button", { name: "Older ballot results" }));
    expect(await screen.findByRole("button", { name: /Oldest closed ballot/ })).toBeVisible();
    rerender(voting(client, "en", { ...fallbackData.member, organizationId: "org-b" }));
    expect(screen.getByRole("button", { name: "Older ballot results" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(oldBallot.title)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("renders no history control without a signed-in client", () => {
    render(voting(null));
    fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
    expect(screen.queryByRole("button", { name: "Older ballot results" })).toBeNull();
  });
});

describe("published campaign poll results on web", () => {
  afterEach(() => clearDeviceParityState());

  it.each([
    [false, "en", "Past votes", "Published poll results", "Shift poll", "Morning", "15 responses"],
    [true, "es", null, "Resultados publicados de las encuestas", "Encuesta de turnos", "Mañana", "15 respuestas"],
  ])("opens published poll results in the %s alternate-shell state", async (alt, lang, past, disclosure, title, label, count) => {
    const fetch = vi.fn(async (url, init) => {
      expect(new URL(url).pathname).toBe("/rest/v1/rpc/get_member_campaign_pulse_results");
      expect(JSON.parse(init.body)).toEqual({ p_before_published_at: null, p_before_survey_id: null });
      return response([{
        surveyId: "older-poll", title: "Shift poll", titleEs: "Encuesta de turnos", publishedAt: closesAt,
        options: [
          { optionId: "am", label: "Morning", labelEs: "Mañana", votes: 15 },
          { optionId: "pm", label: "Evening", labelEs: "Tarde", votes: 18 },
        ],
      }]);
    });
    render(voting(ballotClient(fetch), lang, fallbackData.member, { alt }));
    if (past) fireEvent.click(screen.getByRole("button", { name: past }));
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: disclosure }));
    const summary = await screen.findByText(title);
    fireEvent.click(summary);
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByText(count)).toBeVisible();
  });

  // Ledger 1092: one response reads in the singular, in both languages.
  it.each([["en", "1 response", "18 responses"], ["es", "1 respuesta", "18 respuestas"]])("says one response in the singular (%s)", async (lang, one, many) => {
    const fetch = vi.fn(async () => response([{
      surveyId: "single-poll", title: "Shift poll", titleEs: "Encuesta de turnos", publishedAt: closesAt,
      options: [
        { optionId: "am", label: "Morning", labelEs: "Mañana", votes: 1 },
        { optionId: "pm", label: "Evening", labelEs: "Tarde", votes: 18 },
      ],
    }]));
    render(voting(ballotClient(fetch), lang, fallbackData.member, { alt: lang === "es" }));
    if (lang === "en") fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
    fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Published poll results" : "Resultados publicados de las encuestas" }));
    fireEvent.click(await screen.findByText(lang === "en" ? "Shift poll" : "Encuesta de turnos"));
    expect(screen.getByText(one)).toBeVisible();
    expect(screen.getByText(many)).toBeVisible();
  });

  it("distinguishes a failed read from an empty publication history and retries", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({ code: "PGRST000", message: "Unavailable" }, 500))
      .mockResolvedValueOnce(response([]));
    render(voting(ballotClient(fetch)));
    fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
    fireEvent.click(screen.getByRole("button", { name: "Published poll results" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load the poll results");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No poll results have been published for you.")).toBeVisible();
  });

  it("pages tied publication times with the original timestamp and the last displayed poll ID", async () => {
    const publishedAt = "2026-11-27T10:00:00.123456+00:00";
    const rows = Array.from({ length: 21 }, (_, index) => ({
      surveyId: `result-${21 - index}`, title: `Poll ${21 - index}`, publishedAt, options: [],
    }));
    const fetch = vi.fn(async (_url, init) => {
      const cursor = JSON.parse(init.body);
      if (!cursor.p_before_survey_id) return response(rows);
      expect(cursor).toEqual({ p_before_published_at: publishedAt, p_before_survey_id: "result-2" });
      return response([rows[20]]);
    });
    render(voting(ballotClient(fetch)));
    fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
    fireEvent.click(screen.getByRole("button", { name: "Published poll results" }));
    expect(await screen.findByText("Poll 2", { exact: true })).toBeVisible();
    expect(screen.queryByText("Poll 1", { exact: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Poll 1", { exact: true })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });
});
