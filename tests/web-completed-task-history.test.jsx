import { createClient } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { TasksView } from "../src/views/TasksView.jsx";

const chapterId = "chapter-history";
const doneAt = "2026-03-01T16:00:00.123456+00:00";
const rowId = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const row = (number, title = `Completed task ${number}`) => ({ id: rowId(number), title, done_at: doneAt });
const first = Array.from({ length: 26 }, (_, index) => row(26 - index));
const oldTask = row(1, "Older completed task");
const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" },
});

function taskClient(fetch) {
  return createClient("https://completed-task-history.invalid", "test-public-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch },
  });
}

function work(client, lang = "en", chapter = chapterId) {
  const data = { ...fallbackData, tasks: [], member: { ...fallbackData.member, chapterId: chapter } };
  return <LanguageProvider lang={lang}><TasksView data={data} staffAccess checkoffClient={client} /></LanguageProvider>;
}

describe("completed work on web", () => {
  it("reaches an older task beyond a full page of tied dates and retries the same page", async () => {
    let secondPageCalls = 0;
    const fetch = vi.fn(async (url) => {
      const request = new URL(url);
      expect(request.pathname).toBe("/rest/v1/chapter_tasks");
      expect(request.searchParams.get("chapter_id")).toBe(`eq.${chapterId}`);
      expect(request.searchParams.get("status")).toBe("eq.done");
      expect(request.searchParams.get("deleted_at")).toBe("is.null");
      expect(request.searchParams.get("limit")).toBe("26");
      expect(request.searchParams.get("order")).toBe("done_at.desc,id.desc");
      const filter = request.searchParams.get("or");
      if (!filter) return response(first);
      expect(filter).toContain(`done_at.lt."${doneAt}"`);
      expect(filter).toContain(`and(done_at.eq."${doneAt}",id.lt."${rowId(2)}")`);
      if (++secondPageCalls === 1) return response({ code: "PGRST000", message: "Unavailable" }, 500);
      return response([oldTask]);
    });
    render(work(taskClient(fetch)));
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Completed task history" }));
    expect(await screen.findByRole("link", { name: "Completed task 2" })).toBeVisible();
    expect(screen.queryByRole("link", { name: oldTask.title })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Couldn’t load completed tasks. Try again.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: oldTask.title }))
      .toHaveAttribute("href", `/m/tasks?task=${oldTask.id}`);
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Completed task 2" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByRole("link", { name: "Completed task 2" })).toBeVisible();
  });

  it("shows an honest Spanish empty result for the selected chapter", async () => {
    const fetch = vi.fn(async () => response([]));
    render(work(taskClient(fetch), "es"));
    fireEvent.click(screen.getByRole("button", { name: "Informe" }));
    fireEvent.click(screen.getByRole("button", { name: "Historial de tareas completadas" }));
    expect(await screen.findByText("Aún no hay tareas completadas en esta campaña.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Siguiente" })).toBeNull();
  });

  it("does not render a late page from the chapter that was just left", async () => {
    const firstChapter = Promise.withResolvers();
    const fetch = vi.fn(async (url) => {
      if (new URL(url).searchParams.get("chapter_id") === `eq.${chapterId}`) return firstChapter.promise;
      return response([row(31, "Current campaign task")]);
    });
    const client = taskClient(fetch);
    const view = render(work(client));
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    fireEvent.click(screen.getByRole("button", { name: "Completed task history" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    view.rerender(work(client, "en", "different-chapter"));
    fireEvent.click(screen.getByRole("button", { name: "Completed task history" }));
    expect(await screen.findByRole("link", { name: "Current campaign task" })).toBeVisible();
    await act(async () => firstChapter.resolve(response([row(32, "Previous chapter task")])));
    expect(screen.queryByRole("link", { name: "Previous chapter task" })).toBeNull();
  });
});
