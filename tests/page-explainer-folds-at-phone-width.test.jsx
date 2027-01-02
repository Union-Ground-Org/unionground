import { useCallback, useEffect, useState } from "react";
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../src/lib/i18n/allLanguages.js";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// Record #15940:
// at phone width About this page is its sentence and two buttons.
let listeners;
let narrow;
function setNarrow(next) {
  narrow = next;
  act(() => { for (const listener of listeners) listener(); });
}
function phone(matches = true) {
  listeners = new Set();
  narrow = matches;
  vi.stubGlobal("matchMedia", (query) => ({
    get matches() { return query === "(max-width: 600px)" && narrow; },
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  }));
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const seen = vi.fn();
function GuideCard() {
  useEffect(() => { seen(); }, []);
  return <section aria-label="Guide card"><button type="button">Start onboarding</button></section>;
}
function Page({ label = "Getting started, 0 of 7", node = <GuideCard />, ...props }) {
  const [owner, setOwner] = useState(null);
  const claim = useCallback((id) => { setOwner((current) => current ?? id); return () => setOwner((current) => (current === id ? null : current)); }, []);
  return <PageExplainer pathname="/m/messages" hat="member" guide={{ node, claim, owner, label }} {...props} />;
}
const show = (props = {}, lang = "en") => render(<LanguageProvider lang={lang}><Page {...props} /></LanguageProvider>);
const panel = () => screen.getByRole("complementary");
const buttons = () => within(panel()).getAllByRole("button");

describe("About this page at phone width", () => {
  it("is one sentence with two buttons, and each opens only its own part", () => {
    seen.mockClear();
    phone();
    show();
    expect(panel()).toHaveTextContent(t("en", "pageExplainer.messages.purpose"));
    const [tools, guide] = buttons();
    expect(buttons()).toHaveLength(2);
    expect(tools).toHaveAccessibleName(/^Tools on this page · \d+$/);
    expect(guide).toHaveAccessibleName("Getting started, 0 of 7");
    for (const button of [tools, guide]) expect(button).toHaveAttribute("aria-expanded", "false");
    expect(panel()).not.toHaveTextContent("w.messages");
    // A guide nobody opened was not seen.
    expect(seen).not.toHaveBeenCalled();

    fireEvent.click(guide);
    expect(guide).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(guide.getAttribute("aria-controls"))).toContainElement(screen.getByRole("region", { name: "Guide card" }));
    expect(seen).toHaveBeenCalledOnce();
    expect(tools).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(tools);
    expect(within(panel()).getByRole("list")).toBeInTheDocument();
    expect(panel()).toHaveTextContent("w.messages");
    fireEvent.click(tools);
    expect(within(panel()).queryByRole("list")).toBeNull();
    expect(panel()).not.toHaveTextContent("w.messages");
    expect(screen.getByRole("region", { name: "Guide card" })).toBeInTheDocument();
  });

  it("closes the guide with Escape on its button, and leaves an Escape inside the card to the card", () => {
    phone();
    show();
    const guide = screen.getByRole("button", { name: /^Getting started/ });
    guide.focus();
    fireEvent.click(guide);
    fireEvent.keyDown(screen.getByRole("button", { name: "Start onboarding" }), { key: "Escape" });
    expect(guide).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(guide, { key: "Escape" });
    expect(guide).toHaveAttribute("aria-expanded", "false");
    expect(guide).toHaveFocus();
  });

  it.each([["a finished guide", { label: null, node: <div /> }], ["a staff page without a guide", { guide: null, pathname: "/m/steward", hat: "steward", view: "steward" }]])("shows one button for %s", (_name, props) => {
    phone();
    show(props);
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]).toHaveAccessibleName(/^Tools on this page/);
  });

  it("keeps the open panel on wider screens and follows a change of width", () => {
    phone(false);
    show();
    expect(buttons().map((button) => button.textContent)).toEqual([expect.stringMatching(/^Tools on this page/), "Start onboarding"]);
    expect(panel()).toHaveTextContent("w.messages");
    setNarrow(true);
    expect(screen.queryByRole("region", { name: "Guide card" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Getting started/ })).toBeInTheDocument();
    setNarrow(false);
    expect(screen.getByRole("region", { name: "Guide card" })).toBeInTheDocument();
  });

  it("leaves Home as it is at phone width", () => {
    phone();
    show({ pathname: "/m", view: "today", guide: null });
    expect(panel()).toHaveTextContent("w.home");
    expect(panel()).not.toHaveClass("page-explainer--folded");
  });

  it("says the count in both languages, and App names the button after the card its slot holds", () => {
    expect(t("en", "onboardingGuide.eyebrowCount", { completed: 0, total: 7 })).toBe("Getting started, 0 of 7");
    expect(t("es", "onboardingGuide.eyebrowCount", { completed: 0, total: 7 })).toBe("Primeros pasos, 0 de 7");
    const app = readFileSync("src/App.jsx", "utf8");
    const label = app.slice(app.indexOf("const pageGuideLabel = () => {"), app.indexOf("const explainerGuide = {"));
    // The slot's own order: practice, a failed load, the checklist, the page's guide.
    const order = ["practiceGuideCard ?", "onboardingGuideLoadFailed", 'guideView.card.stage !== "complete"', "featureGuideCard(resolvedView)"].map((part) => label.indexOf(part));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
