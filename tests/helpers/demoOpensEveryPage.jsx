import { writeFileSync } from "node:fs";
import { render, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "../../src/App.jsx";
import { primeDemoData } from "../../src/data/demoData.js";
import { fallbackData } from "../../src/demo/data/fallback.js";
import { buildDemoDataset, moveLifecycleDatesToToday } from "../../src/demo/dataset.js";
import { DEMO_DESTINATIONS } from "./demoDestinations.js";
import { catalogue, t } from "../../src/lib/i18n.js";
import { WORKSPACE_PAGES } from "../../src/lib/workspacePages.js";
import { primeDemoHat } from "./demoHat.js";

// Every page each demo role can open shows the fictional campaign. Each one is
// opened over the data the public demo ships (src/demo/) and fails on an empty
// state, an error, an unavailable surface, a refusal back to another page, a
// not-found page or a "Could not check" line. The list comes from the
// navigation itself (./demoDestinations.js). One test file per role
// (tests/demo-opens-every-page-<role>.test.jsx) keeps each run short.
const EMPTY = [
  ".empty-state", "[data-state-block=\"empty\"]", ".cwk-empty", ".oi-empty", ".tasks-empty", ".gq-empty",
];
const ERROR = [
  ".data-error", ".view-error", ".xus-note--error", ".lc-error", ".tasks-error", "[data-state-block=\"error\"]",
];
// Surfaces that answer, but only to say they are not available.
const UNAVAILABLE = [
  "div.oi-state", ".coord-state", ".coord-state-copy:not(.coord-desk .coord-state-copy)", ".member-support-state",
];
const PHRASES = [
  t("en", "unions.launch.unknown"),
  t("en", "workwidgets.empty"),
  t("en", "notFound.title"),
];

// Plain-language dead ends the views write without a shared class.
const DEAD_END_TEXT = [
  /\bnot available (?:here )?yet\b/i,
  /\bisn't available\b/i,
  /\bstill empty\b/i,
  /\bNo organization yet\b/,
  /\bcould not be loaded\b/i,
  /\bCouldn't load\b/i,
];

// Genuine product limits the static demo cannot seed honestly. Keep this list
// as short as possible; every entry names the page, the exact finding it
// excuses and why. Anything else a page shows is still a failure.
const ALLOWED = [
  {
    // Opens on a date each organization sets; the page says an Admin will tell.
    path: "/m/coordinator/people",
    finding: /^text: .*People is not available yet/,
  },
  {
    // A feature an organization turns on for itself; the page says it is off.
    path: "/m/steward/workplace-issues",
    finding: /^empty .*not turned on for your organization yet/,
  },
  {
    // Setup review prefills a new organization from the public-records
    // catalog (a live read service) and creates it through the server import.
    // The demo has neither, so the page says so; the seeded chapters and the
    // blank-list editor on the same page still show.
    path: "/m/admin/setup-review",
    finding: /^text: .*Setting up from public records isn't available in the demo\./,
  },
];

function allowed(path, finding) {
  return ALLOWED.some((entry) => entry.path === path && entry.finding.test(finding));
}

// A first load still in progress. The views write it several ways ("Loading
// campaign health…", "Loading pay tools.", "Loading meetings", "Checking your
// invitation"), so the phrases come from the catalogue's own loading strings
// as well as the generic pattern. A pager's "Loading more …" or "Loading older
// …" line sits under a list that has already loaded, and an upload or a
// button's busy label is not a page waiting on its data.
const LOADING = /(?:\bLoading|Opening|\bCargando)\b(?! more\b| older\b| más\b)[^.!?]{0,80}…/;
const LOADING_KEY = /(?:^|\.)(?:[a-z]+Loading[A-Za-z]*|loading(?:Body)?)$/;
const NOT_A_PAGE_LOAD = /more|older|upload|download|social|action|feed/i;
const LOADING_PHRASES = [...new Set(Object.entries(catalogue.en)
  .filter(([key, value]) => LOADING_KEY.test(key) && !NOT_A_PAGE_LOAD.test(key) && typeof value === "string")
  .map(([, value]) => value.replace(/[.…]+$/, "").trim())
  .filter((value) => value.length >= 8 && !value.includes("{")))];
const LOADING_STATE = "[aria-busy=\"true\"], .route-loading, .chunk-loading";
const LOADING_LINE = /^(?:Loading|Cargando|Checking|Comprobando)\b(?! more\b| older\b| más\b)/;

function loadingState(container) {
  const busy = [...container.querySelectorAll(LOADING_STATE)].find(visible);
  if (busy) return `busy: ${busy.textContent.trim().replace(/\s+/g, " ").slice(0, 80)}`;
  const line = [...container.querySelectorAll(".empty-state, [role=status], [data-state-block], .coord-state, .member-support-state")]
    .find((element) => visible(element) && LOADING_LINE.test(element.textContent.trim()));
  if (line) return line.textContent.trim().replace(/\s+/g, " ").slice(0, 80);
  const text = container.textContent;
  const phrase = LOADING_PHRASES.find((value) => text.includes(value));
  if (phrase) return phrase;
  return text.match(LOADING)?.[0] || null;
}

// A focused page (one a page menu or tab strip offers, WORKSPACE_PAGES) must
// show something for its purpose. With the menus, tab strips, the page title
// and header and the shared footnote taken away, what is left must hold real
// content: a card, list, form, table or control, and some words. A page that
// renders only its heading and a generic note fails.
const FOCUSED_PAGES = new Set(WORKSPACE_PAGES.map((page) => page.path));
const CHROME = "nav, [role=tablist], h1, .phead, .morehub-footnote, [hidden], [aria-hidden=\"true\"]";
const CONTENT = "section, article, form, ul, ol, table, [role=list], [role=table], [role=group], button, input, select, textarea, a[href], .setin-card, .coord-card";

function thinPage(container, path) {
  if (!FOCUSED_PAGES.has(path)) return null;
  const scope = container.querySelector(".workspace-pages") || container.querySelector("main, [role=main]");
  if (!scope) return "thin: no page region";
  const body = scope.cloneNode(true);
  body.querySelectorAll(CHROME).forEach((element) => element.remove());
  const words = body.textContent.replace(/\s+/g, " ").trim();
  if (words.length < 40 || !body.querySelector(CONTENT)) return `thin: only a heading and a note (${words.slice(0, 80) || "nothing else"})`;
  return null;
}

// DEMO_SEED_REPORT=<path>.json writes <path>-<hat>.json per file instead of
// failing, to list every gap at once.
const REPORT_PATH = process.env.DEMO_SEED_REPORT;

// How long a page must show no loading state before it is read. A view starts
// its own load a beat after it is mounted, so a shorter wait misses gaps.
const QUIET_MS = 400;

function visible(element) {
  return !element.closest("[hidden], [aria-hidden=\"true\"]");
}

function findings(container, path) {
  const out = [];
  const pick = (kind, selectors) => {
    for (const selector of selectors) {
      for (const element of container.querySelectorAll(selector)) {
        if (visible(element)) out.push(`${kind} ${selector}: ${element.textContent.trim().replace(/\s+/g, " ").slice(0, 120)}`);
      }
    }
  };
  pick("empty", EMPTY);
  pick("error", ERROR);
  pick("unavailable", UNAVAILABLE);
  const text = container.textContent;
  const loading = loadingState(container);
  if (loading) out.push(`still loading: ${loading}`);
  const thin = thinPage(container, path);
  if (thin) out.push(thin);
  for (const phrase of PHRASES) if (phrase && text.includes(phrase)) out.push(`phrase: ${phrase}`);
  for (const pattern of DEAD_END_TEXT) {
    const match = text.match(pattern);
    if (match) out.push(`text: ${text.slice(Math.max(0, match.index - 60), match.index + 80).replace(/\s+/g, " ")}`);
  }
  const landed = window.location.pathname;
  if (landed !== path.split("?", 1)[0]) out.push(`refused: landed on ${landed}`);
  return out;
}

// The desktop shell is gated on matchMedia("(min-width: 1024px)"); jsdom
// answers false, which is the phone shell. Both shells are opened, because
// some desks (the Admin launch checklist among them) render only on desktop.
function useShell(shell, realMatchMedia) {
  if (shell === "phone") { window.matchMedia = realMatchMedia; return; }
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: /min-width/.test(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}
export function describeDemoRolePages(hat) {
  const report = [];
  const realMatchMedia = window.matchMedia;

  // tests/setup.js primes the hand-written core alone; a visitor opens that
  // core filled out by the seed, on today's dates. Open what ships.
  beforeAll(() => {
    moveLifecycleDatesToToday();
    primeDemoData(buildDemoDataset());
  }, 30_000);
  afterEach(() => { window.matchMedia = realMatchMedia; });
  afterAll(() => {
    primeDemoData(fallbackData);
    if (REPORT_PATH) writeFileSync(REPORT_PATH.replace(/(\.json)?$/, `-${hat}.json`), JSON.stringify(report, null, 1));
  });

  it("has destinations to open", () => {
    expect(DEMO_DESTINATIONS[hat]?.length).toBeGreaterThan(0);
  });

  describe.each(["phone", "desktop"])("%s shell", (shell) => {
    it.each(DEMO_DESTINATIONS[hat] || [])(`opens %s with seeded data`, async (path) => {
      useShell(shell, realMatchMedia);
      primeDemoHat(hat);
      window.history.replaceState({}, "", `${path}${path.includes("?") ? "&" : "?"}demo=1`);
      const view = render(<App />);
      await waitFor(() => {
        expect(view.container.querySelector("main, [role=main]")).not.toBeNull();
      }, { timeout: 8_000 });
      // Let the route chunk and the lazy view's own first load settle: wait
      // until no loading state (busy region, a "Loading…"/"Checking…" status
      // or empty state, or any of the catalogue's loading lines) has shown for
      // QUIET_MS in a row. A view that starts its load a beat after mounting,
      // as on a loaded CI runner, resets the quiet window instead of being
      // read mid-load. A page still loading after 8 s is reported below.
      let quietSince = null;
      await waitFor(() => {
        if (loadingState(view.container)) { quietSince = null; throw new Error("still loading"); }
        quietSince ??= Date.now();
        if (Date.now() - quietSince < QUIET_MS) throw new Error("settling");
      }, { timeout: 8_000, interval: 30 }).catch(() => {});
      const found = findings(view.container, path).filter((finding) => !allowed(path, finding));
      report.push({ shell, hat, path, findings: found });
      view.unmount();
      if (!REPORT_PATH) expect(found).toEqual([]);
    }, 20_000);
  });
}
