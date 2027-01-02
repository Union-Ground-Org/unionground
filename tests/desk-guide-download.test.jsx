import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

// #8040: the guide of an announcement is fetched with its composer, not with the desk.
const line = vi.hoisted(() => ({ broken: true }));
vi.mock("../src/features/decisionGuides/DecisionGuideAttach.jsx", async (original) => {
  const guide = await original();
  return { get DecisionGuideAttach() {
    if (line.broken) throw new TypeError("Failed to fetch dynamically imported module: https://example.invalid/assets/DecisionGuideAttach.js");
    return guide.DecisionGuideAttach;
  } };
});
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

it("keeps a typed announcement when the guide does not download, and fetches it at the next try", async () => {
  const api = {
    loadDesk: vi.fn().mockResolvedValue({ queue: [], threads: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 0, awaitingReply: 0, broadcasts30d: 0 } }),
    listEmailIntakes: vi.fn().mockResolvedValue([]), publish: vi.fn(), listDrafts: vi.fn().mockResolvedValue([]), supportsGuides: true,
  };
  render(<LanguageProvider lang="en"><StewardView data={{ member: { id: "m1", initials: "SO", chapterId: "chapter-1" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
  const form = (await screen.findByRole("button", { name: "Publish broadcast" }, { timeout: 8000 })).closest("form");
  fireEvent.change(form.elements.title, { target: { value: "Shop meeting" } });
  fireEvent.change(form.elements.body, { target: { value: "Thursday 6pm" } });
  await vi.waitFor(() => expect(form.querySelector(".panel-load-failed")).not.toBeNull(), { timeout: 8000 });
  expect(form.querySelector(".panel-load-failed")).toHaveAttribute("role", "alert");
  line.broken = false;
  fireEvent.click(form.querySelector(".panel-load-failed button"));
  expect(await screen.findByRole("group", { name: "Decision guide (optional)" }, { timeout: 8000 })).toBeVisible();
  expect(form.isConnected).toBe(true);
  expect(form.elements.title).toHaveValue("Shop meeting");
  expect(form.elements.body).toHaveValue("Thursday 6pm");
  expect(api.publish).not.toHaveBeenCalled();
});
