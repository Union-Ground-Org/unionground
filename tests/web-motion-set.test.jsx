import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToString } from "react-dom/server";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REDUCED_MOTION_QUERY, prefersReducedMotion, reducedMotionMedia, subscribeReducedMotion } from "../src/lib/reducedMotion.js";
import { usePrefersReducedMotion } from "../src/lib/usePrefersReducedMotion.js";
import { currentRouteVisit, motionSetShown, noteRouteVisit, resetRouteVisits, switchedSinceLoad } from "../src/lib/routeVisit.js";
import { CARD, RISE_CARD_LIMIT, markViewCards, playViewEntrance, runTabSwitch } from "../src/lib/viewMotion.js";
import { ViewMotion, resetViewMotion, switchTabWithMotion, warmViewMotion } from "../src/lib/useViewMotion.js";
import { ArrivalCount, ChartArrival, resetChartArrivals } from "../src/components/ChartArrival.jsx";
import { TaskInlineCell } from "../src/components/TaskInlineEdit.jsx";
import { ChapterLeadershipRecoveryCard } from "../src/features/governance/ChapterLeadershipRecoveryCard.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// REQ-UG-WEB-MOTION-SET-CARDS-RISE-TABS-REPLAY-ONE-REDUCE-MOTION-HELPER-20261208
// (#13182; standards list 2.10, 2026): one Reduce
// Motion helper for the website; in the Fern look a view's cards rise in on
// every switch to it (never on the first load), the selected tab's pill slides
// through a View Transition, charts draw again, and nothing moves under Reduce
// Motion. No animation library is added.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const motionCss = read("src/lib/viewMotion.css");
const tokensCss = read("src/sg-tokens.css");

let reduce;
let listeners;

function installMedia({ reduced = false } = {}) {
  reduce = reduced;
  listeners = new Set();
  vi.stubGlobal("matchMedia", (query) => ({
    media: query,
    get matches() { return query === REDUCED_MOTION_QUERY && reduce; },
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  }));
}

function setReduce(value) {
  reduce = value;
  for (const listener of [...listeners]) listener();
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function fernApp(inner) {
  document.body.innerHTML = `<div class="sg-app" data-workspace-theme="fern" data-fern-layout><main id="main-content">${inner}</main></div>`;
  return document.getElementById("main-content");
}

beforeEach(() => {
  resetRouteVisits();
  resetChartArrivals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-sg-tab-switch");
  window.history.replaceState({}, "", "/");
});

describe("one Reduce Motion helper", () => {
  it("answers from the browser's setting, with the caller's fallback where there is none", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(prefersReducedMotion()).toBe(false);
    expect(prefersReducedMotion({ fallback: true })).toBe(true);
    installMedia({ reduced: true });
    expect(prefersReducedMotion()).toBe(true);
    installMedia({ reduced: false });
    expect(prefersReducedMotion({ fallback: true })).toBe(false);
    vi.stubGlobal("matchMedia", () => { throw new Error("blocked"); });
    expect(prefersReducedMotion()).toBe(false);
  });

  it("follows a change of the setting while the page is open", () => {
    installMedia();
    const seen = vi.fn();
    const stop = subscribeReducedMotion(seen);
    setReduce(true);
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
    setReduce(false);
    expect(seen).toHaveBeenCalledTimes(1);

    const { result } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(false);
    act(() => setReduce(true));
    expect(result.current).toBe(true);
  });

  it("is the only place website code asks the browser about Reduce Motion", () => {
    const own = join(root, "src", "lib", "reducedMotion.js");
    const separate = walk(join(root, "src"))
      .filter((file) => /\.(jsx?|tsx?)$/.test(file) && file !== own)
      .filter((file) => readFileSync(file, "utf8").includes("prefers-reduced-motion: reduce)\""))
      .map((file) => relative(root, file));
    expect(separate, "read src/lib/reducedMotion.js instead of a separate matchMedia check").toEqual([]);
  });
});

describe("visits", () => {
  it("counts a new visit for a new path, not for a filter or an anchor", () => {
    window.history.replaceState({}, "", "/m/home");
    expect(noteRouteVisit("/m/home")).toBe(1);
    expect(switchedSinceLoad()).toBe(false);
    expect(noteRouteVisit("/m/home?filter=open#top")).toBe(1);
    window.history.replaceState({}, "", "/m/home?filter=open#top");
    expect(currentRouteVisit()).toBe(1);
    expect(noteRouteVisit("/m/organize/library/")).toBe(2);
    window.history.replaceState({}, "", "/m/organize/library");
    expect(currentRouteVisit()).toBe(2);
    expect(switchedSinceLoad()).toBe(true);
    expect(noteRouteVisit("/m/home")).toBe(3);
  });

  it("draws a chart again after a switch away and back, never on a refresh", () => {
    const observers = [];
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback) { this.callback = callback; this.observe = vi.fn(); this.disconnect = vi.fn(); observers.push(this); }
    });
    installMedia();
    const main = fernApp("");
    const scope = () => main.appendChild(document.createElement("div"));
    const chart = () => <ChartArrival name="motion:chart" data-testid="chart"><span className="arrive-x" /></ChartArrival>;
    const first = render(chart(), { container: scope() });
    expect(screen.getByTestId("chart")).toHaveAttribute("data-arrival", "waiting");
    act(() => observers.at(-1).callback([{ isIntersecting: true, intersectionRatio: 1, intersectionRect: { height: 0 }, rootBounds: { height: 800 } }]));
    first.unmount();
    const refreshed = render(chart(), { container: scope() });
    expect(screen.getByTestId("chart")).not.toHaveAttribute("data-arrival");
    refreshed.unmount();
    noteRouteVisit("/m/organize/reports");
    window.history.replaceState({}, "", "/m/organize/reports");
    render(chart(), { container: scope() });
    expect(screen.getByTestId("chart")).toHaveAttribute("data-arrival", "waiting");
  });
});

describe("cards rise in", () => {
  it("marks the view's outer cards in order and alternates the keyframes so each switch replays", () => {
    installMedia();
    const scope = fernApp(`
      <section class="plane-card xus-card" id="a"><div class="card" id="inner"></div><h2 class="plane-card-title">T</h2></section>
      <div class="home-tile" id="b"></div>
      <div class="ug-kpi" data-reactive-depth="tile" id="tilted"></div>
      <article class="kan-card" data-task-id="t1" id="task"></article>
      <div role="dialog"><div class="setin-card" id="dialog-card"></div></div>`);
    playViewEntrance(scope);
    const a = document.getElementById("a");
    const b = document.getElementById("b");
    expect(a.getAttribute("data-sg-rise")).toMatch(/^[ab]$/);
    expect(a.style.getPropertyValue("--view-rise-i")).toBe("0");
    expect(b.style.getPropertyValue("--view-rise-i")).toBe("1");
    expect(document.getElementById("inner")).not.toHaveAttribute("data-sg-rise");
    expect(document.getElementById("tilted")).not.toHaveAttribute("data-sg-rise");
    expect(document.getElementById("task")).not.toHaveAttribute("data-sg-rise");
    expect(document.getElementById("dialog-card")).not.toHaveAttribute("data-sg-rise");
    expect(document.querySelector(".plane-card-title")).not.toHaveAttribute("data-sg-rise");
    expect(scope.querySelectorAll("[data-sg-rise]")).toHaveLength(2);
    const firstMark = a.getAttribute("data-sg-rise");
    playViewEntrance(scope);
    expect(a.getAttribute("data-sg-rise")).not.toBe(firstMark);
  });

  it("rises at most the limit, and cards that arrive a moment later as they come", async () => {
    installMedia();
    const scope = fernApp(Array.from({ length: RISE_CARD_LIMIT + 3 }, () => "<div class=\"sg-card\"></div>").join(""));
    playViewEntrance(scope);
    expect(scope.querySelectorAll("[data-sg-rise]")).toHaveLength(RISE_CARD_LIMIT);

    const lazy = fernApp("");
    lazy.ownerDocument.documentElement.style.setProperty("--sg-motion-duration-rise", "850ms");
    playViewEntrance(lazy);
    const late = document.createElement("div");
    late.className = "setin-card";
    lazy.append(late);
    await Promise.resolve();
    expect(late).toHaveAttribute("data-sg-rise");
    expect(late.style.getPropertyValue("--view-rise-i")).toBe("0");
    lazy.ownerDocument.documentElement.style.removeProperty("--sg-motion-duration-rise");
  });

  it("does not move under Reduce Motion, in a hidden tab, or over a failed or loading view", () => {
    installMedia({ reduced: true });
    let scope = fernApp("<div class=\"sg-card\"></div>");
    playViewEntrance(scope);
    expect(scope.querySelector("[data-sg-rise]")).toBeNull();

    installMedia();
    scope = fernApp("<div role=\"alert\">Could not load</div><div class=\"sg-card\"></div>");
    playViewEntrance(scope);
    expect(scope.querySelector("[data-sg-rise]")).toBeNull();

    scope = fernApp("<div class=\"sg-card\" aria-busy=\"true\"></div><div class=\"sg-card\" id=\"ready\"></div>");
    playViewEntrance(scope);
    expect(scope.querySelectorAll("[data-sg-rise]")).toHaveLength(1);
    expect(document.getElementById("ready")).toHaveAttribute("data-sg-rise");

    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    scope = fernApp("<div class=\"sg-card\"></div>");
    playViewEntrance(scope);
    expect(scope.querySelector("[data-sg-rise]")).toBeNull();
    hidden.mockRestore();
  });

  it("plays on a switch, never on the page's first load", async () => {
    installMedia();
    await warmViewMotion();
    fernApp("");
    const main = document.getElementById("main-content");
    main.innerHTML = "<div class=\"sg-card\" id=\"card\"></div>";
    const { rerender } = render(<ViewMotion enabled route="/m/home" />, { container: main.appendChild(document.createElement("div")) });
    expect(document.getElementById("card")).not.toHaveAttribute("data-sg-rise");
    rerender(<ViewMotion enabled route="/m/home?tab=2" />);
    expect(document.getElementById("card")).not.toHaveAttribute("data-sg-rise");
    rerender(<ViewMotion enabled route="/m/organize/library" />);
    expect(document.getElementById("card")).toHaveAttribute("data-sg-rise");
    resetViewMotion();
  });
});

describe("the tab switch", () => {
  function strip() {
    fernApp(`<nav class="workspace-subpages"><a href="/a" aria-current="page" id="old">A</a><a href="/b" id="new">B</a></nav>`);
    return document.querySelector(".workspace-subpages");
  }
  const select = () => {
    document.getElementById("old").removeAttribute("aria-current");
    document.getElementById("new").setAttribute("aria-current", "page");
  };

  it("switches at once without View Transitions or under Reduce Motion", () => {
    installMedia();
    const tabs = strip();
    const update = vi.fn(select);
    runTabSwitch(tabs, update);
    expect(update).toHaveBeenCalledTimes(1);

    installMedia({ reduced: true });
    const start = vi.fn();
    document.startViewTransition = start;
    runTabSwitch(strip(), vi.fn());
    expect(start).not.toHaveBeenCalled();
    delete document.startViewTransition;
  });

  it("slides the pill from the old tab to the new one and fades the leaving view", async () => {
    installMedia();
    const tabs = strip();
    let names;
    let finish;
    document.startViewTransition = (callback) => {
      names = { before: document.getElementById("old").style.getPropertyValue("view-transition-name") };
      expect(document.documentElement).toHaveAttribute("data-sg-tab-switch");
      callback();
      names.after = document.getElementById("new").style.getPropertyValue("view-transition-name");
      names.oldAfter = document.getElementById("old").style.getPropertyValue("view-transition-name");
      return { ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), finished: new Promise((resolve) => { finish = resolve; }) };
    };
    runTabSwitch(tabs, select);
    expect(names).toEqual({ before: "sg-tab-pill", after: "sg-tab-pill", oldAfter: "" });
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.documentElement).not.toHaveAttribute("data-sg-tab-switch");
    expect(document.getElementById("new").style.getPropertyValue("view-transition-name")).toBe("");
    delete document.startViewTransition;
  });

  it("finds the new pill when the page renders its tab list again", () => {
    installMedia();
    const tabs = strip();
    let named = null;
    document.startViewTransition = (callback) => {
      callback();
      named = document.querySelector(".workspace-subpages [aria-current=\"page\"]").style.getPropertyValue("view-transition-name");
      return { finished: Promise.resolve() };
    };
    runTabSwitch(tabs, () => {
      tabs.remove();
      document.getElementById("main-content").insertAdjacentHTML("afterbegin", "<nav class=\"workspace-subpages\"><a href=\"/a\">A</a><a href=\"/b\" aria-current=\"page\">B</a></nav>");
    });
    expect(named).toBe("sg-tab-pill");
    delete document.startViewTransition;
  });

  it("switches at once before the motion set has loaded", () => {
    resetViewMotion();
    const update = vi.fn();
    switchTabWithMotion(strip(), update);
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe("edges of the motion set", () => {
  it("renders moving on the server by default and still when the caller asks for it", () => {
    function Probe({ fallback }) {
      return usePrefersReducedMotion({ fallback }) ? "still" : "moving";
    }
    expect(renderToString(<Probe fallback={false} />)).toBe("moving");
    expect(renderToString(<Probe fallback />)).toBe("still");
  });

  it("keeps the plain helper free of packages, so the auth drill's reviewed source graph can read it", () => {
    expect(read("src/lib/reducedMotion.js")).not.toMatch(/^\s*import\s/m);
  });

  it("serves browsers with only the older media listener, and callers that must stay still", () => {
    let listener = null;
    vi.stubGlobal("matchMedia", () => ({ matches: false, addListener: (fn) => { listener = fn; }, removeListener: (fn) => { if (listener === fn) listener = null; } }));
    const seen = vi.fn();
    const stop = subscribeReducedMotion(seen);
    listener();
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
    expect(listener).toBeNull();
    expect(subscribeReducedMotion(seen, {})).toBeTypeOf("function");
    expect(reducedMotionMedia({})).toBeNull();

    vi.unstubAllGlobals();
    const { result } = renderHook(() => usePrefersReducedMotion({ fallback: true }));
    expect(result.current).toBe(window.matchMedia ? window.matchMedia(REDUCED_MOTION_QUERY).matches : true);
  });

  it("finds unnamed cards by their surface, and skips controls, headers and screen-tall boxes", () => {
    installMedia();
    const scope = fernApp(`
      <section id="tile"><p>Open requests</p></section>
      <section id="flat"><p>No surface</p></section>
      <header id="head"></header>
      <section id="tall"></section>
      <section id="small"></section>`);
    const boxes = { tile: [210, 130], flat: [210, 130], head: [800, 90], tall: [800, 5000], small: [60, 20] };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box() {
      const [width, height] = boxes[this.id] ?? [0, 0];
      return { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 };
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const style = real(element);
      const fills = { tile: "rgb(255, 255, 255)", head: "rgb(255, 255, 255)", tall: "rgb(255, 255, 255)", small: "rgb(255, 255, 255)" };
      return new Proxy(style, { get: (target, key) => (key === "backgroundColor" ? fills[element.id] ?? "rgba(0, 0, 0, 0)" : key === "boxShadow" ? "none" : key === "borderTopWidth" || key === "borderLeftWidth" ? "0px" : target[key]) });
    });
    markViewCards(scope);
    expect([...scope.querySelectorAll("[data-sg-card]")].map((card) => card.id)).toEqual(["tile"]);
    expect(scope.querySelector("[data-sg-rise]")).toBeNull();
    expect(document.getElementById("tile").matches(CARD)).toBe(false);
    vi.restoreAllMocks();
  });

  it("finds a card by its shadow or its edge as well as its fill", () => {
    installMedia();
    const scope = fernApp("<section id=\"shadow\"></section><section id=\"edge\"></section>");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 120, top: 0, left: 0, right: 300, bottom: 120, x: 0, y: 0 });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => new Proxy(real(element), {
      get: (target, key) => {
        if (key === "backgroundColor") return "transparent";
        if (key === "boxShadow") return element.id === "shadow" ? "0 8px 24px rgba(0,0,0,.1)" : "none";
        if (key === "borderTopWidth" || key === "borderLeftWidth") return element.id === "edge" ? "1px" : "0px";
        return target[key];
      },
    }));
    playViewEntrance(scope);
    expect([...scope.querySelectorAll("[data-sg-rise]")].map((card) => card.id)).toEqual(["shadow", "edge"]);
    vi.restoreAllMocks();
  });

  it("still switches when the browser refuses or abandons the transition", async () => {
    installMedia();
    fernApp("<nav class=\"workspace-subpages\" id=\"tabs\"><a aria-current=\"page\">A</a><a>B</a></nav>");
    const tabs = document.getElementById("tabs");
    document.startViewTransition = () => { throw new Error("busy"); };
    const update = vi.fn();
    runTabSwitch(tabs, update);
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.documentElement).not.toHaveAttribute("data-sg-tab-switch");

    document.startViewTransition = (callback) => {
      callback();
      return { ready: Promise.reject(new Error("AbortError")), updateCallbackDone: Promise.reject(new Error("AbortError")) };
    };
    runTabSwitch(tabs, update);
    await Promise.resolve();
    expect(update).toHaveBeenCalledTimes(2);
    expect(document.documentElement).not.toHaveAttribute("data-sg-tab-switch");
    delete document.startViewTransition;
  });

  it("marks the first page's cards when the warm-up brings the motion set, without rising them", async () => {
    installMedia();
    resetViewMotion();
    const main = fernApp("<div class=\"sg-card\" id=\"card\"></div>");
    const view = render(<ViewMotion enabled route="/m/home" />, { container: main.appendChild(document.createElement("div")) });
    expect(document.getElementById("card")).not.toHaveAttribute("data-sg-card");
    await act(async () => { await warmViewMotion(); });
    expect(document.getElementById("card")).toHaveAttribute("data-sg-card");
    expect(document.getElementById("card")).not.toHaveAttribute("data-sg-rise");
    view.rerender(<ViewMotion enabled={false} route="/m/home" />);
    view.rerender(<ViewMotion enabled route="/m/home" />);
    view.unmount();
    resetViewMotion();
  });

  it("asks for no idle time of its own", () => {
    const requestIdle = vi.fn();
    window.requestIdleCallback = requestIdle;
    resetViewMotion();
    const main = fernApp("");
    const view = render(<ViewMotion enabled route="/m/home" />, { container: main.appendChild(document.createElement("div")) });
    view.unmount();
    expect(requestIdle).not.toHaveBeenCalled();
    delete window.requestIdleCallback;
  });
});

describe("the motion set's sheet and tokens", () => {
  it("takes every timing from src/sg-tokens.css", () => {
    for (const [token, value] of [
      ["--sg-motion-duration-rise", "850ms"],
      ["--sg-motion-stagger-rise", "70ms"],
      ["--sg-motion-distance-rise", "36px"],
      ["--sg-motion-duration-leave", "220ms"],
      ["--sg-motion-duration-tab-pill", "450ms"],
      ["--sg-motion-distance-lift", "4px"],
    ]) {
      expect(tokensCss).toContain(`${token}: ${value};`);
      expect(motionCss).toContain(`var(${token})`);
    }
    expect(tokensCss).toContain("--sg-motion-ease-emphasized: cubic-bezier(.22,1,.36,1);");
    expect(motionCss.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/\d+m?s\b/);
  });

  it("moves only transform and opacity, and rises only when motion is allowed", () => {
    const rules = motionCss.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const frames of rules.matchAll(/@keyframes [\w-]+ \{([^{}]*\{[^{}]*\})+\s*\}/g)) {
      expect(frames[0]).not.toMatch(/\b(top|left|height|width|margin)\s*:/);
    }
    expect(rules).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.sg-app\[data-fern-layout\]:not\(\.ugalt\) :is\(#main-content, \[data-sg-motion-scope\]\) \[data-sg-rise\]/);
  });

  it("adds no animation library", () => {
    const pkg = JSON.parse(read("package.json"));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const name of ["motion", "framer-motion", "react-spring", "@react-spring/web", "gsap", "animejs"]) expect(deps).not.toHaveProperty(name);
  });
});

// Gate round 1 of #13415 (and the
// reader's Proxy note).
describe("round 1 repairs", () => {
  const STILL = "[data-sg-card]:not(:has([aria-modal=\"true\"], [role=\"dialog\"], [style*=\"position: fixed\"], [style*=\"position:fixed\"], [style*=\"--toast-viewport-top\"]))";

  it("keeps a card still while it holds a confirmation, so the dialog's fixed backdrop covers the screen", async () => {
    installMedia();
    const scope = fernApp("");
    const api = { load: vi.fn(async () => ({ available: true, eligible: true, reason: "eligible", chapterId: "north", chapterName: "North Chapter", inactiveLeaderCount: 2, inactivityMonths: 6, coolingOffHours: 72, mfaAssured: true, claim: null })), claim: vi.fn() };
    render(<LanguageProvider lang="en"><ChapterLeadershipRecoveryCard api={api} /></LanguageProvider>, { container: scope });
    const card = await screen.findByTestId("chapter-leadership-recovery");
    markViewCards(scope);
    expect(card).toHaveAttribute("data-sg-card");
    expect(card.matches(STILL)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Claim campaign Admin" }));
    expect(await screen.findByRole("dialog")).toHaveAttribute("aria-modal", "true");
    // The dialog opened after the card was marked: the lift, the rise and the
    // transform transition all stop matching it.
    expect(card.matches(STILL)).toBe(false);
    const rules = motionCss.replace(/\/\*[\s\S]*?\*\//g, "").split("}").filter((rule) => /\[data-sg-(card|rise)/.test(rule) && !/prefers-reduced-motion: reduce/.test(rule));
    for (const rule of rules.filter((text) => /transform|animation/.test(text) && !/transform: none/.test(text))) {
      const parts = rule.split("{");
      expect(parts[parts.length - 2].split(/,(?![^(]*\))/).every((selector) => selector.includes(":not(:has([aria-modal=\"true\"], [role=\"dialog\"], [style*=\"position: fixed\"], [style*=\"position:fixed\"], [style*=\"--toast-viewport-top\"]))")), rule).toBe(true);
    }
  });

  it("never takes a dialog's backdrop, or any fixed layer, for a card", () => {
    installMedia();
    const scope = fernApp(`<div id="backdrop" role="presentation"><section role="dialog" aria-modal="true" id="surface"><p>Confirm</p></section></div><div id="toast"></div><section id="tile"></section>`);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box() {
      const [width, height] = { backdrop: [1024, window.innerHeight], toast: [320, 80], tile: [300, 120] }[this.id] ?? [0, 0];
      return { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 };
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => new Proxy(real(element), {
      get: (target, key) => {
        if (key === "backgroundColor") return element.id ? "rgba(11, 28, 23, 0.42)" : "transparent";
        if (key === "position") return element.id === "toast" ? "fixed" : "static";
        if (key === "boxShadow") return "none";
        if (key === "borderTopWidth" || key === "borderLeftWidth") return "0px";
        return target[key];
      },
    }));
    playViewEntrance(scope);
    expect([...scope.querySelectorAll("[data-sg-card]")].map((card) => card.id)).toEqual(["tile"]);
    vi.restoreAllMocks();
  });

  it("lets only the newest of two overlapping tab switches clear the marker and the pill", async () => {
    installMedia();
    fernApp(`<nav class="workspace-subpages"><a href="/a" aria-current="page" id="a">A</a><a href="/b" id="b">B</a><a href="/c" id="c">C</a></nav>`);
    const tabs = document.querySelector(".workspace-subpages");
    const pick = (id) => () => {
      for (const link of tabs.querySelectorAll("a")) link.removeAttribute("aria-current");
      document.getElementById(id).setAttribute("aria-current", "page");
    };
    const finishes = [];
    document.startViewTransition = (callback) => {
      callback();
      let finish;
      const finished = new Promise((resolve) => { finish = resolve; });
      finishes.push(finish);
      return { ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), finished };
    };
    runTabSwitch(tabs, pick("b"));
    runTabSwitch(tabs, pick("c"));
    const pill = (id) => document.getElementById(id).style.getPropertyValue("view-transition-name");
    expect([pill("a"), pill("b"), pill("c")]).toEqual(["", "", "sg-tab-pill"]);
    // The first, superseded switch settles while the second still runs.
    finishes[0]();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.documentElement).toHaveAttribute("data-sg-tab-switch");
    expect(pill("c")).toBe("sg-tab-pill");
    finishes[1]();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.documentElement).not.toHaveAttribute("data-sg-tab-switch");
    expect(pill("c")).toBe("");
    delete document.startViewTransition;
  });

  function observeCharts() {
    const observers = [];
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback) { this.callback = callback; this.observe = vi.fn(); this.disconnect = vi.fn(); observers.push(this); }
    });
    return () => act(() => observers.at(-1).callback([{ isIntersecting: true, intersectionRatio: 1, intersectionRect: { height: 0 }, rootBounds: { height: 800 } }]));
  }

  it("draws a chart again after a switch even when the page keeps it mounted", () => {
    const see = observeCharts();
    installMedia();
    const scope = fernApp("");
    const chart = (tab) => <ChartArrival name="motion:kept" data-testid="chart" data-tab={tab}><span className="arrive-x" /></ChartArrival>;
    const view = render(chart("one"), { container: scope });
    expect(screen.getByTestId("chart")).toHaveAttribute("data-arrival", "waiting");
    see();
    view.rerender(chart("one"));
    expect(screen.getByTestId("chart")).toHaveAttribute("data-arrival", "playing");
    window.history.replaceState({}, "", "/m/organize/other-tab");
    view.rerender(chart("two"));
    expect(screen.getByTestId("chart")).toHaveAttribute("data-arrival", "waiting");
  });

  it("keeps charts arriving once per page load, and figures still, outside the Fern look", () => {
    const see = observeCharts();
    installMedia();
    document.body.innerHTML = "<div class=\"sg-app\" data-workspace-theme=\"union-ground\"><main id=\"main-content\"></main></div>";
    const main = document.getElementById("main-content");
    const scope = () => main.appendChild(document.createElement("div"));
    expect(motionSetShown()).toBe(false);
    const chart = () => <ChartArrival name="motion:proxy" data-testid="chart"><span className="arrive-x" /></ChartArrival>;
    const first = render(chart(), { container: scope() });
    see();
    first.unmount();
    window.history.replaceState({}, "", "/m/organize/reports");
    noteRouteVisit("/m/organize/reports");
    render(chart(), { container: scope() });
    expect(screen.getByTestId("chart")).not.toHaveAttribute("data-arrival");
    fernApp("");
    expect(motionSetShown()).toBe(true);
  });
});

// #13415, and a look switch.
describe("motion after a look switch", () => {
  const STILL = "[data-sg-card]:not(:has([aria-modal=\"true\"], [role=\"dialog\"], [style*=\"position: fixed\"], [style*=\"position:fixed\"], [style*=\"--toast-viewport-top\"]))";

  // The sheet's own rule that gives a marked card its transform transition.
  const liftRule = () => {
    const css = motionCss.replace(/\/\*[\s\S]*?\*\//g, "");
    const match = css.match(/([^{}]+)\{\s*transition: transform var\(--sg-motion-duration-default\)/);
    return match[1].trim();
  };

  it("keeps a card still while a task cell's menu is open in it, though the menu is not modal", () => {
    installMedia();
    const scope = fernApp("");
    const task = { id: "t1", title: "Rota", status: "to_do", priority: "medium", assignees: [] };
    render(<section className="task-list-card" data-testid="card"><TaskInlineCell task={task} field="priority" t={(key) => key} describe={(_field, value) => String(value ?? "")} people={[]} onChange={vi.fn()}>Medium</TaskInlineCell></section>, { container: scope });
    const card = screen.getByTestId("card");
    markViewCards(scope);
    expect(card).toHaveAttribute("data-sg-card");
    expect(card.matches(liftRule())).toBe(true);
    fireEvent.click(card.querySelector("button.task-inline-cell"));
    const menu = card.querySelector("[role=\"dialog\"]");
    expect(menu).not.toBeNull();
    expect(menu).not.toHaveAttribute("aria-modal");
    expect(card.matches(liftRule())).toBe(false);
    expect(card.matches(STILL)).toBe(false);
  });

  it("never takes a screen-tall page canvas for a card, and still finds the cards in it", () => {
    installMedia();
    const scope = fernApp("<section id=\"canvas\"><section id=\"inner\"></section></section>");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box() {
      const [width, height] = { canvas: [1024, window.innerHeight], inner: [300, 120] }[this.id] ?? [0, 0];
      return { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 };
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => new Proxy(real(element), {
      get: (target, key) => {
        if (key === "backgroundColor") return element.id ? "rgb(255, 255, 255)" : "transparent";
        if (key === "position") return "static";
        if (key === "boxShadow") return "none";
        if (key === "borderTopWidth" || key === "borderLeftWidth") return "0px";
        return target[key];
      },
    }));
    markViewCards(scope);
    expect([...scope.querySelectorAll("[data-sg-card]")].map((card) => card.id)).toEqual(["inner"]);
    vi.restoreAllMocks();
  });

  // Whatever is fixed inside a page (Tasks' drag clone, its popovers, a notice
  // pinned to the viewport) keeps the screen as its containing block: no
  // ancestor of it is ever a moving card.
  it("leaves Tasks' drag clone placed against the screen after the page's cards are marked", () => {
    installMedia();
    const scope = fernApp(`<section id="canvas" class="tasks-screen"><section id="column" class="kan-column-card"><article id="row"></article></section>
      <div id="clone" class="kan-dragclone" aria-hidden="true" style="position: fixed; left: 0px; top: 0px; width: 256px; transform: translate(120px, 340px)"></div></section>`);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box() {
      const [width, height] = { canvas: [1024, window.innerHeight], column: [300, 400], row: [280, 90], clone: [256, 90] }[this.id] ?? [0, 0];
      return { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 };
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => new Proxy(real(element), {
      get: (target, key) => {
        if (key === "backgroundColor") return element.id ? "rgb(255, 255, 255)" : "transparent";
        if (key === "position") return element.id === "clone" ? "fixed" : "static";
        if (key === "boxShadow") return "none";
        if (key === "borderTopWidth" || key === "borderLeftWidth") return "0px";
        return target[key];
      },
    }));
    markViewCards(scope);
    expect(document.getElementById("canvas")).not.toHaveAttribute("data-sg-card");
    const clone = document.getElementById("clone");
    const moving = [];
    for (let node = clone.parentElement; node; node = node.parentElement) if (node.matches(liftRule())) moving.push(node.id);
    expect(moving).toEqual([]);
    // A marked card with the clone (or any inline-fixed popover) inside stops lifting.
    const column = document.getElementById("column");
    expect(column).toHaveAttribute("data-sg-card");
    expect(column.matches(liftRule())).toBe(true);
    column.append(clone);
    expect(column.matches(liftRule())).toBe(false);
    clone.remove();
    const notice = document.createElement("div");
    notice.setAttribute("role", "status");
    notice.setAttribute("style", "--toast-viewport-top: 64px");
    column.append(notice);
    expect(column.matches(liftRule())).toBe(false);
    vi.restoreAllMocks();
  });

  function chartHarness() {
    const observers = [];
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback) { this.callback = callback; this.observe = vi.fn(); this.disconnect = vi.fn(); observers.push(this); }
    });
    const frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    return {
      see: () => act(() => observers.at(-1).callback([{ isIntersecting: true, intersectionRatio: 1, intersectionRect: { height: 0 }, rootBounds: { height: 800 } }])),
      finishCounting: () => act(() => { for (const frame of frames.splice(0)) frame(performance.now() + 60_000); }),
    };
  }

  it("counts a kept-mounted chart's number again on the next visit instead of jumping to the end", () => {
    const { see, finishCounting } = chartHarness();
    installMedia();
    const scope = fernApp("");
    const chart = (tab) => <ChartArrival name="motion:count" data-tab={tab} data-testid="chart"><ArrivalCount value={1204} /></ChartArrival>;
    const view = render(<LanguageProvider lang="en">{chart("one")}</LanguageProvider>, { container: scope });
    see();
    finishCounting();
    expect(screen.getByTestId("chart").querySelector(".arrive-count__run")).toBeNull();
    window.history.replaceState({}, "", "/m/organize/next-tab");
    view.rerender(<LanguageProvider lang="en">{chart("two")}</LanguageProvider>);
    expect(screen.getByTestId("chart")).toHaveAttribute("data-arrival", "waiting");
    see();
    expect(screen.getByTestId("chart")).toHaveAttribute("data-arrival", "playing");
    expect(screen.getByTestId("chart").querySelector(".arrive-count__run")?.textContent).toBe("0");
  });

  it("does not replay a chart that has arrived when the Fern look is turned on part way through the visit", () => {
    const { see } = chartHarness();
    installMedia();
    document.body.innerHTML = "<div class=\"sg-app\" data-workspace-theme=\"union-ground\"><main id=\"main-content\"></main></div>";
    const app = document.querySelector(".sg-app");
    const chart = () => <ChartArrival name="motion:look" data-testid="chart"><span className="arrive-x" /></ChartArrival>;
    const view = render(chart(), { container: document.getElementById("main-content") });
    see();
    app.setAttribute("data-workspace-theme", "fern");
    app.setAttribute("data-fern-layout", "");
    view.rerender(chart());
    expect(screen.getByTestId("chart")).not.toHaveAttribute("data-arrival", "waiting");
  });
});

// Tooling ledger 1539 (the further final of #13415): a card's entrance settles
// once, so closing a dialog opened in it never replays the rise.
describe("a settled entrance", () => {
  const riseRule = () => {
    const css = motionCss.replace(/\/\*[\s\S]*?\*\//g, "");
    const match = css.match(/([^{}]+)\{\s*animation-duration: var\(--sg-motion-duration-rise\)/);
    return match[1].trim();
  };
  const animationEvent = (type, name) => Object.assign(new Event(type), { animationName: name });

  function risenCard() {
    installMedia();
    const scope = fernApp("<section class=\"task-list-card\" id=\"list\"><p>Rows</p></section>");
    playViewEntrance(scope);
    const card = document.getElementById("list");
    expect(card).toHaveAttribute("data-sg-rise");
    return card;
  }

  it("does not rise again when a menu opened after the entrance is closed", () => {
    const card = risenCard();
    card.dispatchEvent(animationEvent("animationend", `sg-view-rise-${card.getAttribute("data-sg-rise")}`));
    expect(card).not.toHaveAttribute("data-sg-rise");
    expect(card).toHaveAttribute("data-sg-card");
    const menu = document.createElement("div");
    menu.setAttribute("role", "dialog");
    card.append(menu);
    menu.remove();
    expect(card.matches(riseRule())).toBe(false);
  });

  it("settles a rise that a dialog cancelled, and one that never ran, and leaves a newer switch's rise alone", () => {
    vi.useFakeTimers();
    const card = risenCard();
    const first = card.getAttribute("data-sg-rise");
    // A child's own animation is not the card's entrance.
    card.firstElementChild.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName: `sg-view-rise-${first}` }));
    expect(card).toHaveAttribute("data-sg-rise", first);
    card.dispatchEvent(animationEvent("animationcancel", `sg-view-rise-${first}`));
    expect(card).not.toHaveAttribute("data-sg-rise");
    playViewEntrance(document.getElementById("main-content"));
    const second = card.getAttribute("data-sg-rise");
    expect(second).not.toBe(first);
    vi.advanceTimersByTime(5000);
    expect(card).not.toHaveAttribute("data-sg-rise");
    vi.useRealTimers();
  });

  // Tooling ledger 1543 (b): the first rise gets no event at all (its card
  // held a dialog), a second switch marks the card again, and only then does
  // the first rise's timer come due: the second rise must still be there.
  it("lets the first switch's timer pass without touching a second switch's rise", () => {
    vi.useFakeTimers();
    const scope = () => document.getElementById("main-content");
    const card = risenCard();
    vi.advanceTimersByTime(500);
    playViewEntrance(scope());
    const second = card.getAttribute("data-sg-rise");
    vi.advanceTimersByTime(600); // the first switch's 1,000 ms have passed
    expect(card).toHaveAttribute("data-sg-rise", second);
    vi.advanceTimersByTime(1000);
    expect(card).not.toHaveAttribute("data-sg-rise");
    vi.useRealTimers();
  });

  // Tooling ledger 1543 (a): the mark only alternates, so the third quick
  // switch carries the first one's mark; the first switch's settle is stopped
  // when the card is marked again, so it cannot cut the third rise short.
  it("keeps a third quick switch's rise from being settled by the first switch's timer", () => {
    vi.useFakeTimers();
    const scope = () => document.getElementById("main-content");
    const card = risenCard();
    const first = card.getAttribute("data-sg-rise");
    vi.advanceTimersByTime(300);
    playViewEntrance(scope());
    vi.advanceTimersByTime(300);
    playViewEntrance(scope());
    expect(card).toHaveAttribute("data-sg-rise", first);
    vi.advanceTimersByTime(500); // past the first switch's timer, before the third's
    expect(card).toHaveAttribute("data-sg-rise", first);
    vi.advanceTimersByTime(600);
    expect(card).not.toHaveAttribute("data-sg-rise");
    vi.useRealTimers();
  });

  it("times a rise's fallback from its own start, so a late first frame does not settle it early", () => {
    vi.useFakeTimers();
    const card = risenCard();
    const mark = card.getAttribute("data-sg-rise");
    vi.advanceTimersByTime(800);
    card.dispatchEvent(animationEvent("animationstart", `sg-view-rise-${mark}`));
    vi.advanceTimersByTime(700); // 1,500 ms after marking, 700 after the start
    expect(card).toHaveAttribute("data-sg-rise", mark);
    vi.advanceTimersByTime(400);
    expect(card).not.toHaveAttribute("data-sg-rise");
    vi.useRealTimers();
  });

  it("allows a page canvas a pixel short of the screen, as 100dvh lays out on fractional screens", () => {
    installMedia();
    const scope = fernApp("<section id=\"canvas\"><section id=\"inner\"></section></section>");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box() {
      const [width, height] = { canvas: [1024, window.innerHeight - 0.5], inner: [300, 120] }[this.id] ?? [0, 0];
      return { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 };
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => new Proxy(real(element), {
      get: (target, key) => (key === "backgroundColor" ? (element.id ? "rgb(255, 255, 255)" : "transparent") : key === "position" ? "static" : key === "boxShadow" ? "none" : key === "borderTopWidth" || key === "borderLeftWidth" ? "0px" : target[key]),
    }));
    markViewCards(scope);
    expect([...scope.querySelectorAll("[data-sg-card]")].map((card) => card.id)).toEqual(["inner"]);
    vi.restoreAllMocks();
  });

  it("sees Tasks' width probe as fixed, so the card that holds it does not lift", () => {
    const source = read("src/views/TasksView.jsx");
    expect(source).toMatch(/className="kan-pill__measure" aria-hidden="true" style=\{\{ position: "fixed" \}\}/);
  });
});
