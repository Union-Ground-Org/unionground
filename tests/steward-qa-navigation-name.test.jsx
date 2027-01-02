import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { openCommandPalette } from "../src/lib/commandPalette.js";
import { primeDemoHat } from "./helpers/demoHat.js";

const realMatchMedia = window.matchMedia;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.scrollTo = vi.fn();
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
  window.matchMedia = vi.fn((media) => ({
    media, matches: media === "(min-width: 1024px)", addEventListener: () => {}, removeEventListener: () => {},
  }));
  primeDemoHat("steward");
});

afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

describe("Steward Q&A navigation", () => {
  it.each([
    ["en", "Q&A desk preview", "Q&A queue"],
    ["es", "Vista previa de preguntas del escritorio", "Cola de preguntas"],
  ])("offers one queue in the rail and palette in %s", async (lang, preview, queue) => {
    window.localStorage.setItem("sg-lang", lang);
    window.history.replaceState({}, "", "/m/steward?demo=1");
    render(<App />);
    const rail = within(document.querySelector(".desktop-rail"));
    expect(await rail.findByRole("link", { name: queue, exact: true })).toHaveAttribute("href", "/m/qa-queue");
    const labels = rail.getAllByRole("link").map((link) => link.textContent.trim());
    expect(new Set(labels).size).toBe(labels.length);
    expect.soft(rail.queryByRole("link", { name: preview })).not.toBeInTheDocument();

    await act(async () => { openCommandPalette(); });
    const command = await screen.findByRole("option", { name: queue, exact: true });
    expect.soft(screen.queryByRole("option", { name: preview })).not.toBeInTheDocument();
    fireEvent.click(command);
    await within(screen.getByRole("main")).findByRole("heading", { level: 1, name: queue });
    expect(window.location.pathname).toBe("/m/qa-queue");
    await waitFor(() => expect(document.title.startsWith(`${queue} · `)).toBe(true));
  });

  it("keeps the focused preview usable through the old Steward anchor", async () => {
    window.history.replaceState({}, "", "/m/steward?demo=1#steward-qa");
    render(<App />);
    await within(screen.getByRole("main")).findByRole("heading", { level: 1, name: "Q&A desk preview" });
    expect(window.location.pathname).toBe("/m/steward/qa");
  });
});
