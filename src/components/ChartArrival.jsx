import { createContext, createElement, useContext, useEffect, useMemo, useRef, useState } from "react";
import { formatFlowValue, splitFlowValue } from "./FlowValue.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { localeFor } from "../lib/i18n/format.js";
import { prefersReducedMotion, reducedMotionMedia, subscribeReducedMotion } from "../lib/reducedMotion.js";
import { currentRouteVisit, motionSetShown } from "../lib/routeVisit.js";

// Charts arrive once: decision 4 of the Union Ground theme. The first time a chart or poll result is seen its bars rise, its line
// draws across and its numbers count up, as the theme guide's charts do. It
// never plays again on that visit (the set below lives as long as the page),
// never on a data refresh (a chart that has arrived renders finished), and not
// at all under reduced motion, in print, under automation or where the browser
// cannot tell when it is seen. Since the motion picks of December 8, 2026 "that visit" is one stay on one page:
// switching to another view or tab and back draws the chart again. Every mark moves by transform, clip or opacity
// only, so nothing around a chart shifts, and the finished values stay in the
// accessibility tree the whole time.
//
// Timings are the theme's own, each under its own name (promo package
// kit/brand/theme/tokens.json, motion.chart): bars 700ms with 70ms between
// them, columns 750ms with 60ms, a line 950ms after an 80ms wait and then its
// end dot 260ms, numbers 800ms with 90ms, meters 800ms with 90ms, and a run of
// bars, columns or meters spread over at most 560ms (staggerTotal), all on the
// theme's motion ease. The CSS half is in src/motion.css and the durations are
// the --sg-motion-*-arrive-* tokens in src/sg-tokens.css.
export const ARRIVAL = Object.freeze({
  barMs: 700,
  barStaggerMs: 70,
  columnMs: 750,
  columnStaggerMs: 60,
  lineDelayMs: 80,
  lineMs: 950,
  dotMs: 260,
  countMs: 800,
  countStaggerMs: 90,
  meterMs: 800,
  meterStaggerMs: 90,
  // A run of bars, columns or meters starts within this (motion.css caps
  // each mark's delay at it).
  staggerTotalMs: 560,
  // Numbers stop staggering after this many (the theme's staggerTotal names
  // bars, columns and meters only), so the longest arrival is
  // 12 * 90 + 800 = 1880ms; after settleMs a chart renders finished, and
  // marks a refresh adds appear without motion.
  staggerCap: 12,
  settleMs: 2000,
  // Seen means at least this share of the chart, or of the viewport for a
  // chart taller than the screen, is on screen (motion.chart.seen).
  seenShare: 0.35,
});

// Arrived charts, by visit and name: a chart that has arrived on this stay
// renders finished on a refresh, and arrives again when the reader switches
// away and back. Only in
// the workspace layout's layout (the workspace layout), which has the motion
// set; elsewhere one arrival per page load. A finished arrival is noted for its
// visit and for the page load, so turning the workspace layout's layout on or off part way
// through a visit never replays a chart that
// has already arrived.
const arrived = new Set();
const arrivalKey = (name) => (motionSetShown() ? `${currentRouteVisit()}:${name}` : `load:${name}`);
const noteArrived = (name) => {
  arrived.add(`${currentRouteVisit()}:${name}`);
  arrived.add(`load:${name}`);
};
const firstPhase = (key) => (key && !arrived.has(key) && motionAllowed() ? "waiting" : "done");
const ArrivalPhase = createContext("done");
// Which arrival the phase belongs to, so a chart's numbers start again with it.
const ArrivalKey = createContext(null);

function motionAllowed() {
  const win = globalThis.window;
  if (!win || typeof win.IntersectionObserver !== "function" || !reducedMotionMedia(win)) return false;
  if (win.navigator?.webdriver) return false;
  return !prefersReducedMotion({ fallback: true, win });
}

// Test-only: forget which charts have arrived.
export function resetChartArrivals() {
  arrived.clear();
}

/**
 * The arrival phase of one named chart: "waiting" (drawn empty until seen),
 * "playing" (arriving) or "done" (finished; the only phase without motion).
 * The name says which chart this is across remounts and refreshes.
 */
function useChartArrival(name) {
  const ref = useRef(null);
  // The phase belongs to one visit of one chart: a chart kept mounted while
  // the reader switches tab (one component reused across tabs) starts again
  // when its visit changes, as a remounted one does.
  const key = name ? arrivalKey(name) : null;
  const [state, setState] = useState(() => ({ key, phase: firstPhase(key) }));
  if (state.key !== key) setState({ key, phase: firstPhase(key) });
  const phase = state.key === key ? state.phase : firstPhase(key);
  const setPhase = (next) => setState((current) => (current.key === key ? { key, phase: next } : current));

  useEffect(() => {
    if (phase !== "waiting") return undefined;
    const node = ref.current;
    if (!node) return undefined;
    const finish = (next) => {
      observer.disconnect();
      noteArrived(name);
      setPhase(next);
    };
    const observer = new IntersectionObserver((entries) => {
      const seen = entries.some((entry) => entry.isIntersecting && (entry.intersectionRatio >= ARRIVAL.seenShare
        || entry.intersectionRect.height >= (entry.rootBounds?.height || globalThis.innerHeight || 0) * ARRIVAL.seenShare));
      if (seen) finish(motionAllowed() ? "playing" : "done");
    }, { threshold: [0, 0.1, 0.2, ARRIVAL.seenShare, 0.5, 0.75, 1] });
    observer.observe(node);
    // On paper every chart is whole, whether or not it was reached on screen.
    const print = () => finish("done");
    const still = () => { if (prefersReducedMotion()) finish("done"); };
    globalThis.window.addEventListener("beforeprint", print);
    const stopStill = subscribeReducedMotion(still);
    return () => {
      observer.disconnect();
      globalThis.window.removeEventListener("beforeprint", print);
      stopStill();
    };
  }, [phase, key]); // eslint-disable-line react-hooks/exhaustive-deps -- setPhase is bound to key

  useEffect(() => {
    if (phase !== "playing") return undefined;
    const timer = setTimeout(() => setPhase("done"), ARRIVAL.settleMs);
    return () => clearTimeout(timer);
  }, [phase, key]); // eslint-disable-line react-hooks/exhaustive-deps -- setPhase is bound to key

  return { ref, phase, key };
}

/**
 * The element that holds one chart. Its marks carry `arrive-x` (a bar growing
 * from the start edge), `arrive-y` (a column rising), `arrive-meter` (a
 * progress meter filling from the start edge), `arrive-line` (a line or area
 * drawn across) or `arrive-dot` (a mark that appears when its line ends),
 * with `--arrive-i` as the mark's place in the stagger; ArrivalCount numbers
 * inside it count up.
 */
export function ChartArrival({ name, as = "div", children, ...props }) {
  const { ref, phase, key } = useChartArrival(name);
  return (
    <ArrivalKey.Provider value={key}>
      <ArrivalPhase.Provider value={phase}>
        {createElement(as, { ...props, ref, "data-arrival": phase === "done" ? undefined : phase }, children)}
      </ArrivalPhase.Provider>
    </ArrivalKey.Provider>
  );
}

/** The style that places a mark in the arrival stagger. */
export function arriveAt(index, style) {
  return { ...style, "--arrive-i": Math.min(index, ARRIVAL.staggerCap) };
}

// A number counts only when it is the one number in its text: "1,204" and
// "42%" count, "12 votes · 40%" stays as it is rather than count half its
// figures.
function countParts(value, locales) {
  const parts = splitFlowValue(value, locales);
  if (!parts || /\d/.test(parts.prefix) || /\d/.test(parts.suffix)) return null;
  return parts;
}

const ease = (t) => 1 - (1 - t) ** 4;

/**
 * A chart's number. Format raw numbers in the reader's language, keeping
 * preformatted text as supplied. While its chart waits
 * and arrives, the finished value keeps its place (transparent, still read by
 * screen readers) and a hidden copy over it counts up from zero.
 */
export function ArrivalCount({ value, index = 0, locales }) {
  const { lang } = useLang();
  const numberLocale = locales ?? localeFor(lang);
  const phase = useContext(ArrivalPhase);
  const arrival = useContext(ArrivalKey);
  const displayValue = useMemo(() => formatFlowValue(value, numberLocale), [value, numberLocale]);
  const parts = useMemo(() => countParts(displayValue, numberLocale), [displayValue, numberLocale]);
  const format = useMemo(() => (parts ? new Intl.NumberFormat(parts.locales, parts.format) : null), [parts]);
  // undefined: not started; a number: counting progress; null: counted. Both
  // belong to one arrival: a chart kept mounted into a new visit counts again,
  // a data refresh within the visit does not.
  const [run, setRun] = useState({ arrival, progress: undefined });
  if (run.arrival !== arrival) setRun({ arrival, progress: undefined });
  const progress = run.arrival === arrival ? run.progress : undefined;
  const setProgress = (next) => setRun((current) => (current.arrival === arrival ? { arrival, progress: next } : current));
  const canCount = Boolean(parts);
  // The arrival this number has finished counting for.
  const counted = useRef(undefined);
  const at = (share) => `${parts.prefix}${format.format(parts.number * share)}${parts.suffix}`;

  useEffect(() => {
    if (phase !== "playing" || !canCount || counted.current === arrival) return undefined;
    const start = performance.now() + Math.min(index, ARRIVAL.staggerCap) * ARRIVAL.countStaggerMs;
    let frame = 0;
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / ARRIVAL.countMs));
      if (t >= 1) { counted.current = arrival; setProgress(null); return; }
      setProgress(ease(t));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [phase, canCount, index, arrival]); // eslint-disable-line react-hooks/exhaustive-deps -- setProgress is bound to arrival

  const shown = !canCount ? null : phase === "waiting" ? at(0) : phase === "playing" && progress !== null ? at(progress ?? 0) : null;
  if (shown == null) return displayValue;
  return (
    <span className="arrive-count">
      <span className="arrive-count__final">{displayValue}</span>
      <span className="arrive-count__run" aria-hidden="true">{shown}</span>
    </span>
  );
}
