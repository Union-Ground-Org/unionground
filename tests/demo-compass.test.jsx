import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { App } from "../src/App.jsx";
import { Assistant } from "../src/components/FloatingControls.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { primeDemoHat } from "./helpers/demoHat.js";

// #7462: the sources under an answer are a labelled list, one row per source
// (its title, then the article it cites, keeping the PREVIEW marker).
const sourceRows = (label = "Sources") => within(screen.getByRole("list", { name: label })).getAllByRole("listitem")
  .map((item) => [...item.querySelectorAll(".guide2-msg__source-name, .guide2-msg__source-ref")].map((part) => part.textContent));

// Vitest runs App in demo mode (MODE === "test"), which is exactly the surface
// these tests pin: a demo visitor's Compass question must produce a visible
// answer from the explicitly marked SAMPLE/PREVIEW fixture — the original defect was a success
// toast over an empty sheet.
beforeEach(() => {
  window.history.replaceState({}, "", "/m");
  window.scrollTo = vi.fn();
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
});

// The panel's accessible name is the product name (GUIDE_NAME) in both
// languages; the directory row is translated.
async function openCompass(rowLabel = "Union Ground Guide") {
  render(<App />);
  const directoryCompass = [...document.querySelectorAll(".morehub-row")]
    .find((row) => row.textContent.includes(rowLabel));
  fireEvent.click(directoryCompass);
  return screen.findByRole("dialog", { name: "Union Ground Guide" });
}

async function ask(question) {
  const composer = screen.getByLabelText("Ask Union Ground Guide a question");
  fireEvent.change(composer, { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(composer).toHaveValue(""));
}

const SUPERVISOR_BODY = /You do not have to say who signed a card or what was said at a meeting/;
const CAPTIVE_BODY = /They cannot force you to speak, sign, or name coworkers/;

describe("demo Compass", () => {
  it("renders the retained Spanish fixture answer when Spanish is selected", async () => {
    primeDemoHat("member");
    window.history.replaceState({}, "", "/m?demo=1&lang=es");
    window.localStorage.setItem("sg-lang", "es");
    try {
      await openCompass("Guía de Union Ground");
      const composer = screen.getByLabelText("Hazle una pregunta a la Guía de Union Ground");
      fireEvent.change(composer, { target: { value: "¿Cómo reportamos la presión del empleador?" } });
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
      expect(await screen.findByText(/No puede obligarte a hablar, firmar ni nombrar a tus compañeros/)).toBeInTheDocument();
      expect(screen.queryByText(CAPTIVE_BODY)).not.toBeInTheDocument();
      expect(sourceRows("Fuentes")).toEqual([expect.arrayContaining(["PREVIEW · Organizing rights · captive meeting"])]);
    } finally {
      window.localStorage.removeItem("sg-lang");
    }
  });

  it("answers a chip question with the fixture text and its source", async () => {
    // #14107 2A: full Compass offers a chip only where it fits the page it was
    // opened from, so this opens it from Know your rights through the rail.
    const realMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
    try {
      window.history.replaceState({}, "", "/m/rights");
      render(<App />);
      const rail = await waitFor(() => { const element = document.querySelector(".desktop-rail"); if (!element) throw new Error("no rail yet"); return element; });
      fireEvent.click(within(rail).getByRole("button", { name: /Union Ground Guide/ }));
      await screen.findByRole("dialog", { name: "Union Ground Guide" });
      fireEvent.click(screen.getByRole("button", { name: "Open the full Guide page" }));
      fireEvent.click(screen.getByRole("button", { name: "What can a supervisor ask me about organizing?" }));
      await ask(screen.getByLabelText("Ask Union Ground Guide a question").value);
      expect(await screen.findByText(SUPERVISOR_BODY)).toBeInTheDocument();
      expect(sourceRows()).toContainEqual(expect.arrayContaining(["PREVIEW · Organizing rights · supervisor questions"]));
      expect(screen.getByText(/PREVIEW content is fictional/)).toBeInTheDocument();
      // The question text appears at least twice: the suggestion chip and the
      // member's bubble (double-render of the bubble itself is pinned at
      // component level in Guide.test.jsx).
      expect(screen.getAllByText("What can a supervisor ask me about organizing?").length).toBeGreaterThanOrEqual(2);
    } finally {
      window.matchMedia = realMatchMedia;
    }
  });

  it("keeps a follow-up in the same thread and titles history with the first question", async () => {
    await openCompass();
    await ask("How do we report employer pressure?");
    await screen.findByText(CAPTIVE_BODY);
    await ask("what can my supervisor ask about the card I signed");
    await screen.findByText(SUPERVISOR_BODY);
    fireEvent.click(screen.getByRole("button", { name: "Open conversations" }));
    const history = screen.getByRole("complementary", { name: "Conversation history" });
    const entries = history.querySelectorAll("button");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toHaveTextContent("How do we report employer pressure?");
  });

  // A card majority is not certification (PRODUCT.md, design principle 4).
  it("answers the card-majority chip from the cards fixture, never as recognition", async () => {
    const dialog = await openCompass();
    await ask("When is a card majority enough?");
    expect(await screen.findByText(/A card majority is not certification/)).toBeInTheDocument();
    expect(sourceRows()).toEqual([expect.arrayContaining(["PREVIEW · Organizing rights · cards and recognition"])]);
    expect(dialog.textContent).not.toMatch(/GR-2026-312|telework|certified union|you won/i);
  });

  it("admits a no-match honestly, with no sources line", async () => {
    await openCompass();
    await ask("zxqv flurble");
    expect(await screen.findByText(/I don't have a source for that in this preview tour/)).toBeInTheDocument();
    expect(screen.queryByText(/^Sources ·/)).not.toBeInTheDocument();
  });

  it("renders the demo copy, never the live-provider claims", async () => {
    await openCompass();
    expect(screen.getByText("🧭 PREVIEW")).toBeInTheDocument();
    expect(screen.getByText(/fictional PREVIEW fixture/)).toBeInTheDocument();
    expect(screen.queryByText(/processed by the portal's AI provider/)).not.toBeInTheDocument();
    expect(screen.getByText(/never reads a real campaign's sources/)).toBeInTheDocument();
    expect(screen.queryByText(/Preview mode — nothing is retrieved and nothing is saved/)).not.toBeInTheDocument();
  });

  it("touches no network and never mutates the shared fixture object", async () => {
    await openCompass();
    await ask("How do we report employer pressure?");
    await screen.findByText(CAPTIVE_BODY);
    expect(global.fetch).not.toHaveBeenCalled();
    // The demo append must be immutable: the module-level fixture is shared
    // by every test and primes every demo boot.
    expect(fallbackData.guideThreads).toEqual([]);
  });
});

// Tooling ledger 1619 (#13633): in the live demo (the SAMPLE backend) what a
// visitor types is answered but never saved, so
// the panel must not say questions are saved to the member's account.
describe("live demo Compass notice", () => {
  it("says a live-demo question is not saved, in English and Spanish", () => {
    const { unmount } = render(<LanguageProvider lang="en"><Assistant threads={[]} onClose={vi.fn()} onSend={vi.fn()} liveDemo /></LanguageProvider>);
    expect(screen.getByText("In the demo, questions are processed by the portal's AI provider and not saved; each visitor starts clean.")).toBeInTheDocument();
    expect(screen.queryByText(/saved to your member account/)).not.toBeInTheDocument();
    unmount();
    render(<LanguageProvider lang="es"><Assistant threads={[]} onClose={vi.fn()} onSend={vi.fn()} liveDemo /></LanguageProvider>);
    expect(screen.getByText("En la demostración, las preguntas las procesa el proveedor de IA del portal y no se guardan; cada visitante empieza de cero.")).toBeInTheDocument();
  });

  it("keeps the worker sentence off the demo", () => {
    render(<LanguageProvider lang="en"><Assistant threads={[]} onClose={vi.fn()} onSend={vi.fn()} /></LanguageProvider>);
    expect(screen.getByText("Questions are processed by the portal's AI provider and saved to your account.")).toBeInTheDocument();
  });

  it("marks the panel as the live demo exactly when the app runs on the SAMPLE backend", () => {
    expect(readFileSync("src/App.jsx", "utf8")).toContain('<Assistant sessionOperation={memberOperation} demo={demoActive} liveDemo={appBackendKind === "sample"}');
  });
});
