import { createElement, useState } from "react";
import { SHELL_LOAD_DEADLINE_MS } from "./loadDeadline.js";
import { lazyView } from "./lazyView.js";
import { APP_READY_MARK } from "./appReadyMark.js";

// Helpers only the member shell (src/App.jsx) uses, kept out of the
// entry modules (lazyView.js and appReadyMark.js are imported by AppRouter.jsx
// and main.jsx), so the entry chunk every page fetches does not grow.

// Runs `task` once the app-ready mark exists and the page is idle, so work it
// starts (a chunk preload) is never counted as first-paint weight. Returns a
// cancel function.
export function whenAppReadyAndIdle(task, { performance = globalThis.performance, PerformanceObserver = globalThis.PerformanceObserver, win = globalThis.window } = {}) {
  let cancelled = false;
  let observer = null;
  let idle = null;
  let timer = null;
  const run = () => {
    if (cancelled) return;
    observer?.disconnect();
    if (typeof win?.requestIdleCallback === "function") idle = win.requestIdleCallback(() => { if (!cancelled) task(); }, { timeout: 2000 });
    else timer = win?.setTimeout?.(() => { if (!cancelled) task(); }, 1) ?? null;
  };
  if (performance?.getEntriesByName?.(APP_READY_MARK)?.length) run();
  else if (typeof PerformanceObserver === "function") {
    observer = new PerformanceObserver((list) => { if (list.getEntriesByName(APP_READY_MARK).length) run(); });
    try { observer.observe({ type: "mark", buffered: true }); } catch { observer = null; }
  }
  return () => {
    cancelled = true;
    observer?.disconnect();
    if (idle != null) win?.cancelIdleCallback?.(idle);
    if (timer != null) win?.clearTimeout?.(timer);
  };
}

// A lazyView that can be fetched ahead of its first render. React 19
// holds back a suspended boundary's reveal for about 300 ms, so the
// notifications dialog opened 0.3 s after the bell was pressed even with its
// chunk already cached (the weekly budget's staff desktop INP, 336 ms).
// preload fetches the chunk once; a view first rendered after that renders
// the loaded component directly and never suspends. A view first rendered
// before it keeps the lazy component for its whole life, so it never remounts.
export function preloadableLazyView(load, deadlineMs = SHELL_LOAD_DEADLINE_MS) {
  let loaded = null;
  let pending = null;
  const fetchOnce = () => (pending ??= load().then((module) => {
    loaded = module.default;
    return module;
  }, (error) => {
    pending = null; // the next render or preload fetches again
    throw error;
  }));
  const Lazy = lazyView(fetchOnce, deadlineMs);
  function PreloadableView(props) {
    const [Direct] = useState(() => loaded);
    return createElement(Direct ?? Lazy, props);
  }
  PreloadableView.preload = () => fetchOnce().then(() => true, () => false);
  return PreloadableView;
}
