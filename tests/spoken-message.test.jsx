// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { KeptGoneWords } from "../src/components/KeptGoneWords.jsx";
import SpokenMessage from "../src/components/SpokenMessage.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);

// Orca 50.3 with Chrome, December 31, 2026 (#17086): text that arrives in a
// role="status" line is silent, also with aria-live beside it; the same text in
// a plain element with aria-live="polite" is spoken.
describe("a message a screen reader says by itself", () => {
  it("is a polite live line without the status role Orca drops", () => {
    render(<SpokenMessage className="xus-note" id="saved">Saved.</SpokenMessage>);
    const line = screen.getByText("Saved.");
    // Orca 50.3 says only the first of two live p lines that arrive together and
    // every live div. The mark is what gives the div the look of a p.
    expect(line.tagName).toBe("DIV");
    expect(line.hasAttribute("data-spoken")).toBe(true);
    expect(line.hasAttribute("role")).toBe(false);
    expect(line.getAttribute("aria-live")).toBe("polite");
    expect(line.getAttribute("aria-atomic")).toBe("true");
    expect(line.className).toBe("xus-note");
    expect(line.id).toBe("saved");
  });

  it("is the same element when its text changes, so the change is what is spoken", () => {
    const { rerender } = render(<SpokenMessage as="span" data-line="">{""}</SpokenMessage>);
    const line = document.querySelector("[data-line]");
    rerender(<SpokenMessage as="span" data-line="">3 resultados</SpokenMessage>);
    expect(document.querySelector("[data-line]")).toBe(line);
    expect(line.tagName).toBe("SPAN");
    expect(line.hasAttribute("data-spoken")).toBe(false);
    expect(line.textContent).toBe("3 resultados");
  });

  it("keeps an urgent refusal an alert, with no second live setting that could say it twice", () => {
    render(<SpokenMessage urgent>Not saved.</SpokenMessage>);
    const line = screen.getByRole("alert");
    expect(line.textContent).toBe("Not saved.");
    expect(line.hasAttribute("aria-live")).toBe(false);
  });
});

// Orca queues polite lines: of two that arrive in the same moment it may say one.
describe("several texts that lost their record at once", () => {
  const item = (name, label) => ({ name, label, text: `words of ${label}` });
  const spoken = () => [...document.querySelectorAll('[aria-live="polite"]')].map((line) => line.textContent).filter(Boolean);
  const show = (items) => render(<LanguageProvider lang="en"><KeptGoneWords items={items} message="leave.goneEvent" onDiscard={() => {}} /></LanguageProvider>);

  it("are named by one line, and never with the person's own words", () => {
    show([item("a", "Title"), item("b", "Details")]);
    expect(spoken()).toHaveLength(1);
    expect(spoken()[0]).toMatch(/Title.*Details/);
    expect(spoken()[0]).not.toContain("words of");
  });

  it("use the note itself when there is only one", () => {
    show([item("a", "Title")]);
    expect(spoken()).toEqual([screen.getByText(/Title.*was deleted/).textContent]);
  });
});
