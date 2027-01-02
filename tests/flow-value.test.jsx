import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FlowValue, splitFlowValue } from "../src/components/FlowValue.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { noteRouteVisit, resetRouteVisits } from "../src/lib/routeVisit.js";

const { isSupported } = vi.hoisted(() => ({ isSupported: vi.fn(() => true) }));

// Assert the full number formatter contract without substituting our own parser.
vi.mock("@number-flow/react", () => ({
  useIsSupported: isSupported,
  default: ({ value, locales, format, prefix, suffix, animated }) => (
    <span data-testid="rolling-value" data-animated={String(animated)}>
      {prefix}{new Intl.NumberFormat(locales, format).format(value)}{suffix}
    </span>
  ),
}));

afterEach(() => {
  isSupported.mockReturnValue(true);
  vi.unstubAllGlobals();
});

describe("recovered rolling stat values", () => {
  it("localizes raw numbers without reformatting supplied text", () => {
    const renderValues = (lang) => (
      <LanguageProvider lang={lang}>
        <FlowValue value={36.5} />
        <FlowValue value={1506} />
        <FlowValue value="36.5 h" />
      </LanguageProvider>
    );
    const view = render(renderValues("es"));
    expect(screen.getAllByTestId("rolling-value").map((item) => item.textContent)).toEqual(["36,5", "1506"]);
    expect(screen.getByText("36.5 h")).toBeVisible();
    view.rerender(renderValues("en"));
    expect(screen.getAllByTestId("rolling-value").map((item) => item.textContent)).toEqual(["36.5", "1,506", "36.5 h"]);
  });

  it("localizes the static fallback when animation is unavailable", () => {
    isSupported.mockReturnValue(false);
    render(<LanguageProvider lang="es"><FlowValue value={0.123456} /></LanguageProvider>);
    expect(screen.getByText("0,123456")).toBeVisible();
    expect(screen.queryByTestId("rolling-value")).toBeNull();
  });

  it("keeps scientific notation and a number with an invalid locale legible", () => {
    render(<LanguageProvider lang="es"><FlowValue value={1e-7} /><FlowValue value={36.5} locales="invalid locale" /></LanguageProvider>);
    expect(screen.getByText("1e-7")).toBeVisible();
    expect(screen.getByText("36.5")).toBeVisible();
    expect(screen.queryByTestId("rolling-value")).toBeNull();
  });

  it.each([
    [0, "en-US"], [0.125, "en-US"], ["38%", "en-US"], ["1,204", "en-US"],
    ["$8.40k", "en-US"], ["3/4", "en-US"], ["3h", "en-US"], ["−3.50 h", "en-US"],
    ["-3.50 h", "en-US"], ["+2.5%", "en-US"], ["007", "en-US"],
    ["1.234,50 €", "de-DE"], ["12,50 %", "es-ES"], ["12\u202f345,50 €", "fr-FR"],
    ["١٢٬٣٤٥٫٥٠", "ar-EG"],
  ])("preserves the exact spelling of %s in %s", (value, locales) => {
    const parts = splitFlowValue(value, locales);
    expect(parts).not.toBeNull();
    render(<FlowValue value={value} locales={locales} />);
    expect(screen.getByTestId("rolling-value").textContent).toBe(String(value));
  });

  it.each(["1,23", "0.123456789012345678901", "9007199254740993", "1e-7", "3\nreports", "—", "", NaN, Infinity])(
    "leaves unsupported or precision-sensitive text unchanged: %s", (value) => {
      expect(splitFlowValue(value)).toBeNull();
      const { container } = render(<FlowValue value={String(value)} />);
      expect(container.textContent).toBe(String(value));
      expect(screen.queryByTestId("rolling-value")).toBeNull();
    },
  );

  it("preserves React content, missing values, and a later zero", () => {
    const { rerender, container } = render(<FlowValue value={<><b>3</b><br />reports</>} />);
    expect(container.querySelector("b")).toHaveTextContent("3");
    expect(container.querySelector("br")).not.toBeNull();
    rerender(<FlowValue value={null} />);
    expect(container.textContent).toBe("");
    rerender(<FlowValue value={0} />);
    expect(screen.getByTestId("rolling-value")).toHaveTextContent("0");
  });

  it("changes motion immediately with the system preference and removes the subscription", () => {
    const listeners = new Set();
    const media = {
      matches: false,
      addEventListener: (_type, fn) => listeners.add(fn),
      removeEventListener: (_type, fn) => listeners.delete(fn),
    };
    vi.stubGlobal("matchMedia", () => media);
    const { unmount } = render(<FlowValue value="12.50%" />);
    expect(screen.getByTestId("rolling-value")).toHaveAttribute("data-animated", "true");
    act(() => { media.matches = true; listeners.forEach((listener) => listener()); });
    expect(screen.getByTestId("rolling-value")).toHaveAttribute("data-animated", "false");
    expect(screen.getByTestId("rolling-value").textContent).toBe("12.50%");
    act(() => { media.matches = false; listeners.forEach((listener) => listener()); });
    expect(screen.getByTestId("rolling-value")).toHaveAttribute("data-animated", "true");
    unmount();
    expect(listeners.size).toBe(0);
  });
});

// #13415 (the reader's Proxy note): a figure tile counts in from
// zero after a switch only in Fern's layout, which has the motion set. Since
// record #12758 area 14 Proxy shares that layout and counts in too; without the
// layout flag a tile shows its number at once.
describe("figure tiles counting in", () => {
  afterEach(() => {
    resetRouteVisits();
    document.body.innerHTML = "";
  });
  // Record 12758, area 14: the count-in comes with Fern's layout (data-fern-layout),
  // which Fern and Proxy share; a surface without the layout shows the figure.
  it.each([["fern", true, "0"], ["union-ground", true, "0"], ["union-ground", false, "1,506"]])("in the %s look (layout %s) shows %s first after a switch", (theme, layout, first) => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    resetRouteVisits();
    noteRouteVisit("/m/home");
    noteRouteVisit("/m/workload");
    document.body.innerHTML = `<div class="sg-app" data-workspace-theme="${theme}"${layout ? " data-fern-layout" : ""}><main id="main-content"></main></div>`;
    render(<LanguageProvider lang="en"><FlowValue value={1506} countIn /></LanguageProvider>, { container: document.getElementById("main-content") });
    expect(screen.getByTestId("rolling-value").textContent).toBe(first);
  });
});
