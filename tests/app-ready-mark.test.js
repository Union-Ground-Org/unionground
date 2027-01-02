import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { APP_READY_MARK, observeAppReady } from "../src/lib/appReadyMark.js";
import { whenAppReadyAndIdle } from "../src/lib/memberShellPreload.js";

// BUG-UG-WEB-PERFORMANCE-BUDGET-DORMANT-BUNDLE-OVER-CEILING-20261109:
// the weekly budget run times the app from this mark, not from Lighthouse's
// LCP of the static crawl fallback.

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe("the app-ready mark", () => {
  it("ignores the actual crawl fallback until the real route commits", async () => {
    const html = readFileSync("index.html", "utf8");
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const root = document.importNode(parsed.getElementById("root"), true);
    document.body.append(root);
    const performance = { mark: vi.fn() };
    const stop = observeAppReady(root, { performance });
    try {
      expect(root.querySelector(".crawl-fallback")).not.toBeNull();
      expect(performance.mark).not.toHaveBeenCalled();
      root.querySelector(".crawl-fallback").append(document.createElement("p"));
      await flush();
      expect(performance.mark).not.toHaveBeenCalled();

      root.innerHTML = '<main class="loading-screen"><p role="status">Loading</p></main>';
      await flush();
      expect(performance.mark).not.toHaveBeenCalled();
      root.innerHTML = '<main><h1>Committee desk</h1></main>';
      await flush();
      expect(performance.mark).toHaveBeenCalledTimes(1);
      expect(performance.mark).toHaveBeenCalledWith(APP_READY_MARK);

      root.append(document.createElement("section"));
      await flush();
      expect(performance.mark).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      root.remove();
    }
  });

  it.each(["view-loading", "coordinator-route-loading"])("waits through boot and %s, then marks once", async (placeholder) => {
    const root = document.createElement("div");
    document.body.append(root);
    const performance = { mark: vi.fn() };
    observeAppReady(root, { performance });
    await flush();
    expect(performance.mark).not.toHaveBeenCalled();

    root.innerHTML = '<main class="loading-screen"><p role="status">Loading</p></main>';
    await flush();
    expect(performance.mark).not.toHaveBeenCalled();

    root.innerHTML = `<div class="sg-app"><nav></nav><div class="${placeholder}"></div></div>`;
    await flush();
    expect(performance.mark).not.toHaveBeenCalled();

    root.querySelector(`.${placeholder}`).replaceWith(Object.assign(document.createElement("h1"), { textContent: "My issues" }));
    await flush();
    expect(performance.mark).toHaveBeenCalledTimes(1);
    expect(performance.mark).toHaveBeenCalledWith(APP_READY_MARK);

    root.append(document.createElement("section"));
    await flush();
    expect(performance.mark).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it("marks at once when the content is already committed, and does nothing without the APIs", () => {
    const root = document.createElement("div");
    root.innerHTML = "<h1>Your union, in your pocket.</h1>";
    const performance = { mark: vi.fn() };
    // Each early return still hands back a callable stop function.
    expect(observeAppReady(root, { performance })()).toBeUndefined();
    expect(performance.mark).toHaveBeenCalledWith("ug:app-ready");
    expect(observeAppReady(null, { performance })()).toBeUndefined();
    expect(observeAppReady(root, { performance: {}, MutationObserver: undefined })()).toBeUndefined();
    expect(performance.mark).toHaveBeenCalledTimes(1);
  });

  it("stops observing when the returned function is called", async () => {
    const root = document.createElement("div");
    const performance = { mark: vi.fn() };
    const stop = observeAppReady(root, { performance });
    stop();
    root.innerHTML = "<h1>Ready</h1>";
    await flush();
    expect(performance.mark).not.toHaveBeenCalled();
  });

  it("is observed from the web entry before the first render", () => {
    const main = readFileSync("src/main.jsx", "utf8");
    expect(main).toContain('observeAppReady(document.getElementById("root"));');
    expect(main.indexOf("observeAppReady(")).toBeLessThan(main.indexOf("createRoot("));
  });
});

// #13140: a chunk preload starts only after the mark, at idle, so it never
// counts as first-paint weight in the weekly budget.
describe("whenAppReadyAndIdle", () => {
  function fakes(marked = false) {
    const marks = marked ? [{ name: APP_READY_MARK }] : [];
    let observerCallback = null;
    const idle = [];
    return {
      marks, idle,
      performance: { getEntriesByName: (name) => marks.filter((entry) => entry.name === name) },
      PerformanceObserver: class { constructor(callback) { observerCallback = callback; } observe() {} disconnect() { observerCallback = null; } },
      win: { requestIdleCallback: (callback) => { idle.push(callback); return idle.length; }, cancelIdleCallback: (id) => { idle[id - 1] = null; } },
      mark() { marks.push({ name: APP_READY_MARK }); observerCallback?.({ getEntriesByName: (name) => marks.filter((entry) => entry.name === name) }); },
    };
  }

  it("waits for the mark, then for idle", () => {
    const f = fakes();
    const task = vi.fn();
    whenAppReadyAndIdle(task, f);
    expect(f.idle).toHaveLength(0);
    f.mark();
    expect(f.idle).toHaveLength(1);
    expect(task).not.toHaveBeenCalled();
    f.idle[0]();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("runs at idle at once when the mark is already set, and a cancel stops it", () => {
    const f = fakes(true);
    const task = vi.fn();
    const cancel = whenAppReadyAndIdle(task, f);
    expect(f.idle).toHaveLength(1);
    cancel();
    expect(f.idle[0]).toBeNull();
    // Without cancelIdleCallback the idle callback still fires, and does nothing.
    const g = fakes(true);
    delete g.win.cancelIdleCallback;
    const later = vi.fn();
    const stop = whenAppReadyAndIdle(later, g);
    stop();
    g.idle[0]();
    expect(later).not.toHaveBeenCalled();
  });
});
