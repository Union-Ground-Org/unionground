import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { collectVars, scopedVars, stripComments } from "../scripts/lib/css-vars.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const theme = read("src/coordinator-theme.css");
const main = read("src/main.jsx");
const styleSheet = read("src/styles.css");
const identitySelector = '.sg-app[data-workspace-theme="union-ground"]';

const directBorderConsumers = (sheet, token) => {
  const consumers = [];
  const rules = stripComments(sheet).matchAll(/([^{}]+)\{([^{}]*)\}/g);
  const tokenPattern = new RegExp(
    `(?:^|;)\\s*border(?:-[a-z-]+)?\\s*:[^;]*var\\(${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[,)]).*?(?=;|$)`,
  );

  for (const [, selectors, declarations] of rules) {
    if (!tokenPattern.test(declarations)) continue;
    for (const selector of selectors.split(",")) consumers.push(selector.trim().replace(/\s+/g, " "));
  }

  return consumers.sort();
};

// Design Step 2 retired the desktop Evergreen theme and its semantic mapping
// ("the desktop Union Ground Evergreen forcing", October 2 design direction,
// decision 2). The identity block reads its colours only from the identity
// roles in src/sg-tokens.css; these are the roles that define it.
// --border here is the identity block's own value, the strong line. Signed-in
// Proxy (src/fern-theme.css) gives cards the light card line
// and puts line-strong back on each control.
const identityAnchors = {
  "--primary": "var(--sg-light-brand)",
  "--primary-foreground": "var(--sg-light-on-primary)",
  "--accent": "var(--sg-light-accent)",
  "--accent-foreground": "var(--sg-light-on-accent)",
  "--canvas": "var(--sg-light-canvas)",
  "--background": "var(--sg-light-canvas)",
  "--card": "var(--sg-light-card)",
  "--ink": "var(--sg-light-ink)",
  "--ring": "var(--sg-light-focus)",
  "--border": "var(--sg-light-line-strong)",
};
const identityLiterals = new Set(["#0b3329", "#c9dbd2", "#704700", "#e6efe9", "#17513f", "#1d5a4a", "#8a5a00"]);

describe("Casefile Control design system", () => {
  it("loads after shared styles and before motion", () => {
    expect(main.indexOf('import "./styles.css"')).toBeLessThan(main.indexOf('import "./coordinator-theme.css"'));
    expect(main.indexOf('import "./coordinator-theme.css"')).toBeLessThan(main.indexOf('import "./motion.css"'));
  });

  it("defines the complete semantic surface, action, state, type, and shape contract", () => {
    for (const token of [
      "--casework-canvas",
      "--casework-canvas-foreground",
      "--casework-surface",
      "--casework-surface-foreground",
      "--casework-muted-surface",
      "--casework-muted-foreground",
      "--casework-primary",
      "--casework-primary-foreground",
      "--casework-secondary",
      "--casework-secondary-foreground",
      "--casework-control-border",
      "--casework-focus",
      "--casework-display",
      "--casework-body",
      "--casework-data",
      "--casework-radius-panel",
    ]) expect(theme).toContain(`${token}: var(`);
  });

  it("retires the copper accent: no accent or critical role, and the plain look's button, rule and chips", () => {
    for (const retired of ["--casework-accent", "--casework-critical:", "--casework-critical-foreground", "--casework-copper", "casework-tag--accent"]) {
      expect(theme).not.toContain(retired);
      expect(styleSheet).not.toContain(retired);
    }
    expect(stripComments(theme)).not.toMatch(/copper/i);
    expect(read("src/views/CoordinatorView.jsx")).not.toContain('tone="accent"');
    expect(theme).toContain(".gq-screen :is(.gq-action, .gq-hbtn) {\n  border-color: var(--casework-header-stroke);\n  border-radius: var(--casework-radius-control);\n  background: var(--casework-surface);\n  color: var(--casework-primary);\n}");
    expect(theme.match(/border-bottom: 4px solid var\(--casework-rule\);/g)).toHaveLength(2);
    expect(theme).toContain(".gq-screen .gq-card--due { border-top: 1px solid var(--casework-control-border); }");
    // The identity block restates the colour roles from its own tokens, so it
    // paints no old ledger plum or aubergine.
    for (const sheet of [styleSheet]) {
      for (const role of ["--casework-canvas-foreground", "--casework-primary", "--casework-secondary", "--casework-rule", "--casework-header"]) {
        expect(sheet).toMatch(new RegExp(`${role}: var\\(--(?:sg-light-[a-z0-9-]+|sg-color-pine)\\);`));
      }
    }
  });

  it("keeps raw colors out of the scoped theme", () => {
    expect(theme).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(theme).not.toMatch(/\brgba?\(/i);
    expect(theme).not.toMatch(/\bhsla?\(/i);
  });

  it("gives the identity roles the colours this edition has always had", () => {
    const tokens = read("src/sg-tokens.css");
    const value = (name) => tokens.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1].toLowerCase();
    for (const [role, older] of [["--sg-light-brand", "--sg-color-green"], ["--sg-light-canvas", "--sg-color-canvas"], ["--sg-light-accent", "--sg-color-gold"]]) {
      expect(value(role), role).toMatch(/^#/);
      expect(value(role), role).toBe(value(older));
    }
  });

  it("builds the identity block only from the identity roles", () => {
    const declared = Object.fromEntries(scopedVars(styleSheet, identitySelector));
    for (const [name, value] of Object.entries(identityAnchors)) expect(declared[name], name).toBe(value);
    const foreign = Object.entries(declared)
      .filter(([, value]) => !/^var\(--(sg-color-[\w-]+|sg-light-[\w-]+|sg-depth-1|identity-canvas-veil)\)$/.test(value) && !identityLiterals.has(value.toLowerCase()))
      .map(([name, value]) => `${name}: ${value}`);
    expect(foreign).toEqual([]);
  });

  it("keeps the root control boundary on the hairline (the identity restates its own)", () => {
    const expectRootCompatibility = (sheet) => {
      expect(collectVars([sheet]).get("--control-border")).toBe("var(--sg-color-border)");
    };
    const globallyPromoted = styleSheet.replace(
      "  --control-border: var(--sg-color-border);",
      "  --control-border: var(--border);",
    );

    expectRootCompatibility(styleSheet);
    expect(globallyPromoted).not.toBe(styleSheet);
    expect(() => expectRootCompatibility(globallyPromoted)).toThrow();
  });

  it("keeps the root hairline decorative and routes every direct control or state boundary through its strong semantic", () => {
    expect(directBorderConsumers(styleSheet, "--sg-color-border")).toEqual([
      // #12868 (U02-4, U02-14): the Admin "Needs your attention" card's frame and
      // row dividers are decoration; its rows are links marked by their chevron.
      ".admin-attention",
      ".admin-attention li + li",
      ".bevoice-asks",
      ".bevoice-card",
      ".bevoice-empty",
      ".bevoice-weekly",
      ".demo-welcome__header",
      ".home-card",
      // No ".home-chapter-cards__grid article": Union Ground removed the
      // home chapter cards with the points economy, so that rule is gone.
      ".home-receipt",
      // The landing footer and company card that drew hairlines here left
      // styles.css with: the site's
      // shared footer (src/components/siteChrome.css) draws its rules from its
      // own --chrome-line value, and the company card is retired.
      ".learn-ph",
      ".learn-stat",
      ".mcases-desk",
      ".mcases-panel",
      ".mevents-card",
      ".mevents-list-card",
      ".phead",
      ".pinned-editor__row",
      // REQ-UG-ORG-PARENT-UNION-LOGO-20261030: the frame around a
      // union's logo is decoration on a non-interactive mark, not a control.
      ".union-logo-tile",
      ".voting-stat",
    ].sort());
    expect(directBorderConsumers(styleSheet, "--control-border")).toEqual([
      // #7967 registers the shared member action boundary. This helper
      // records comma-separated fragments, including those inside :is().
      // Record #13528 area 3 moved the guide card's and the dialogs' buttons
      // to button system B, so they left this list.
      ...`.sg-app[data-workspace-theme="union-ground"]:where(:not(.sg-app--public)) :is(
        .onboarding-hud__cta, .onboarding-hud__dismiss,
        .home-takeover__open, .home-takeover__read, .what-matters__action,
        .home-nudge__primary, .home-nudge__later, .welcome-back__primary, .welcome-back__secondary,
        .home-steward__contact, .home-steward__channel, .home-steward__org,
        .home-vote-hero__cta, .home-vote-hero__later, .home-vote__cta, .home-vote__alt,
        .home-action-row__cta, .home-allevents,
        .voting-btn, .voting-hero__approve, .voting-hero__docs, .voting-extra__submit,
        .voting-suggest__send, a.voting-voted__verify,
        .mcases-ph__new, .mcases-new, .mcases-primary, .mcases-ghost,
        .inbox-head__action, .inbox-send, .inbox-quick__chip,
        .home .outline-pill, .voting-screen .outline-pill, .mcases .outline-pill, .inbox-screen .outline-pill
      )`.split(",").map((selector) => selector.trim().replace(/\s+/g, " ")),
      // REQ-UG-CASEWORK-CONSOLE-52: the shared case list routes every
      // facet select, saved-view input, and list button through one control
      // class, so the list adds a single reviewable boundary consumer.
      ".case-list__control",
      ".home-mytasks__toggle",
      ".home-quorum",
      ".home-row",
      ".home-search",
      // The Home steward card's secondary actions use the shared boundary.
      ".home-steward__channel",
      ".home-steward__org",
      ".institutional-attendance",
      ".institutional-card",
      ".institutional-export",
      ".institutional-runs",
      ".learn-search--desktop",
      ".learn-step",
      ".learn-step__dot",
      ".mcases-desk__icon--todo",
      ".mcases-desk__titletext",
      ".mevents-feed-link",
      ".mevents-history__toggle",
      ".phead__btn",
      ".pinned-shortcuts__customize",
      ".pinned-shortcuts__tile",
      // REQ-UG-PROFILE-WORKPLACE-JOB-PHONE-AND-PRONOUNS-20261006: the
      // profile page's work and contact fields and their visibility selects.
      ".profile-details__grid input",
      ".profile-details__grid select",
      ".steward-contact__row input[type=\"email\"]",
      ".steward-contact__row input[type=\"tel\"]",
      ".voting-done-strip--muted",
      ".voting-openvote__title",
      ".voting-option",
      ".voting-option__dot",
      ".voting-verify-link",
    ].sort());
  });
});
