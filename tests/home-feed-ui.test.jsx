import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { HOME_FEED_PAGE } from "../src/lib/homeFeed.js";
import { TodayView } from "../src/views/TodayView.jsx";

function renderHome(data, props = {}) {
  return render(
    <LanguageProvider lang="en">
      <TodayView data={data} desktop onPlanAction={vi.fn()} {...props} />
    </LanguageProvider>,
  );
}

function deepFeedData() {
  return {
    ...fallbackData,
    broadcasts: Array.from({ length: HOME_FEED_PAGE + 1 }, (_, index) => ({
      id: `broadcast-${index}`,
      title: `Update ${index}`,
      body: `Chapter detail ${index}`,
      publishedAt: new Date(Date.now() - index * 3600000).toISOString(),
    })),
    events: [{
      id: "held-workshop",
      title: "Held workshop",
      startsAt: "2026-08-27T18:00:00.000Z",
      location: "Chapter hall",
      summary: "Steward practice",
      isPast: true,
      checkedIn: true,
    }],
    planItems: [{
      id: "closed-ballot",
      kind: "ballot",
      closed: true,
      closesAt: "2026-08-28T18:00:00.000Z",
      title: "Closed ballot",
      quorum: { totalVotes: 73 },
    }],
  };
}

describe("Home notice routes", () => {
  it("opens Messages from the expanded current briefing", () => {
    const onOpenMessages = vi.fn();
    const onOpenEvents = vi.fn();
    const onPlanAction = vi.fn();
    const data = deepFeedData();
    const view = renderHome(data, { onOpenMessages, onOpenEvents, onPlanAction });

    expect(view.container.querySelectorAll(".home-feed .home-row")).toHaveLength(HOME_FEED_PAGE);

    const feed = view.container.querySelector(".home-feed");
    expect(within(feed).queryByText("Closed ballot")).toBeNull();
    expect(within(feed).queryByText("Held workshop")).toBeNull();
    expect(onPlanAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Update 0/ }));
    expect(onOpenEvents).not.toHaveBeenCalled();
    expect(onOpenMessages).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Show 1 more (21 in all)" }));
    expect(view.container.querySelectorAll(".home-feed .home-row")).toHaveLength(21);
  });

  it("leaves a current notice inert without a handler and omits a history-only briefing", () => {
    const data = deepFeedData();
    const inert = renderHome({ ...data, broadcasts: data.broadcasts.slice(0, 1) });
    const feed = within(screen.getByRole("region", { name: "Campaign activity" }));
    expect(feed.getByText("Update 0")).toBeVisible();
    expect(feed.queryByRole("button")).toBeNull();
    inert.unmount();

    renderHome({ ...data, broadcasts: [
      { id: "historic", title: "Historical notice", publishedAt: "2024-01-01T00:00:00Z" },
    ] });
    expect(screen.queryByRole("region", { name: "Campaign activity" })).toBeNull();
  });
});

describe("Home chapter-activity feed UI", () => {
  it("expands on request and routes each row kind to its backed action", () => {
    const onOpenMessages = vi.fn();
    const onOpenEvents = vi.fn();
    const onPlanAction = vi.fn();
    const data = deepFeedData();
    const view = renderHome(data, { onOpenMessages, onOpenEvents, onPlanAction });

    expect(view.container.querySelectorAll(".home-feed .home-row")).toHaveLength(HOME_FEED_PAGE);

    const feed = view.container.querySelector(".home-feed");
    expect(within(feed).queryByText("Closed ballot")).toBeNull();
    expect(within(feed).queryByText("Held workshop")).toBeNull();
    expect(onPlanAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Update 0/ }));
    expect(onOpenEvents).not.toHaveBeenCalled();
    expect(onOpenMessages).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Show 1 more (21 in all)" }));
    expect(view.container.querySelectorAll(".home-feed .home-row")).toHaveLength(21);
    expect(screen.queryByText(/whole archive/)).toBeNull();
  });

  it("renders non-action rows safely and omits the section for an empty archive", () => {
    const inert = {
      ...fallbackData,
      broadcasts: [{
        id: "historic-update",
        title: "Current update",
        body: "Archived campaign detail",
        publishedAt: new Date(Date.now() - 3600000).toISOString(),
      }],
      events: [{
        id: "historic-event",
        title: "Historic event",
        startsAt: "2024-02-10T12:00:00.000Z",
        isPast: true,
      }],
      planItems: [{
        id: "historic-ballot",
        title: "Historic ballot",
        kind: "ballot",
        closed: true,
        closesAt: "2024-01-10T12:00:00.000Z",
      }],
    };
    const inertView = render(
      <LanguageProvider lang="en">
        <TodayView data={inert} desktop />
      </LanguageProvider>,
    );
    expect(inertView.container.querySelectorAll(".home-feed .home-row")).toHaveLength(1);
    expect(inertView.container.querySelectorAll(".home-feed .home-row button")).toHaveLength(0);
    expect(inertView.container.querySelector(".home-feed").textContent).not.toContain("2024");
    inertView.unmount();

    const emptyView = renderHome({
      ...fallbackData,
      broadcasts: [],
      events: [],
      planItems: [],
    });
    expect(emptyView.container.querySelector(".home-feed")).toBeNull();
  });
});
