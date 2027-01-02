import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RightsView } from "../src/views/RightsView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const one = {
  id: "weingarten", label: "Weingarten", title: "Meeting guide", description: "Read before the meeting.",
  steps: ["Ask who will attend", "Check the written notice"], completedSteps: [0], script: "I need representation.",
};
const two = {
  id: "safety", label: "Safety", title: "Safety guide", description: "Review the hazard log.",
  steps: ["Write down what happened"], completedSteps: [], script: "I want to report a hazard.",
};
const rights = { selected: one.label, lessonRecords: [one, two] };

function show(props = {}, lang = "en") {
  return render(<WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
    <LanguageProvider lang={lang}>
      <RightsView data={{ rights }} onSaveProgress={vi.fn().mockResolvedValue(undefined)}
        onRequestSteward={vi.fn().mockResolvedValue(undefined)} {...props} />
    </LanguageProvider>
  </WorkspaceThemeContext.Provider>);
}

function luminance(color) {
  return color.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(value => Number(value) / 255)
    .reduce((sum, c, i) => sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0);
}

it("keeps Spanish progress, request status, and copy feedback readable on their actual surfaces", async () => {
  const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn().mockRejectedValueOnce(new Error("no clipboard")).mockResolvedValueOnce(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    const translated = { ...one, title: "Guía de reuniones", description: "Antes de la reunión.", script: "Necesito representación.", steps: ["Pregunta quién asistirá", "Lee el aviso escrito"] };
    const { container } = show({
      alt: true,
      data: { rights: { selected: one.label, lessonRecords: [translated] } },
      stewardRequests: [{ id: "request1", lesson_id: one.id, status: "requested" }],
    }, "es");
    const copy = screen.getByRole("button", { name: "Copiar el guion" });
    expect(screen.getByText(SPOKEN)).toHaveTextContent("Solicitud guardada.");
    fireEvent.click(copy);
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo copiar");
    expect(writeText).toHaveBeenCalledWith(translated.script);
    const css = (await Promise.all(["sg-tokens.css", "styles.css", "fern-theme.css", "views/fern-rights.css"]
      .map(file => readFile(resolve("src", file), "utf8")))).join("\n");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" });
      const load = async () => {
        await page.setContent(`<html lang="es"><main class="sg-app" data-workspace-theme="union-ground">${container.innerHTML}</main></html>`);
        await page.addStyleTag({ content: css });
      };
      const selector = ".fern-rights__tag, .fern-rights__hero .learn-step__label, .fern-rights__progress p, .learn-say__kicker, .learn-say__script:is([role=alert], [aria-live]), .learn-steward__status > div";
      async function audit() {
        const pairs = await page.locator(selector).evaluateAll(nodes => nodes.map(node => {
          let surface = node;
          while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
          return { text: node.textContent, fg: getComputedStyle(node).color,
            bg: getComputedStyle(surface).backgroundColor, casing: getComputedStyle(node).textTransform };
        }));
        expect(pairs).toHaveLength(7);
        for (const { text, fg, bg, casing } of pairs) {
          expect(bg).toMatch(/^rgb\(/);
          const [dark, light] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
          expect((light + 0.05) / (dark + 0.05), text).toBeGreaterThanOrEqual(4.5);
          expect(casing, text).toBe("none");
        }
      }
      async function auditGuideFocus() {
        const opener = page.getByRole("button", { name: "Abrir la guía", exact: true });
        await page.keyboard.press("Tab");
        await opener.focus();
        const ring = await opener.evaluate(node => {
          const style = getComputedStyle(node);
          return {
            focused: node.matches(":focus-visible"),
            width: style.outlineWidth,
            offset: style.outlineOffset,
            style: style.outlineStyle,
            fg: style.outlineColor,
            bg: getComputedStyle(node.parentElement).backgroundColor,
          };
        });
        expect(ring).toMatchObject({ focused: true, width: "3px", offset: "2px", style: "solid" });
        expect(ring.bg).toMatch(/^rgb\(/);
        const [dark, light] = [luminance(ring.fg), luminance(ring.bg)].sort((a, b) => a - b);
        expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(3);
      }
      await load();
      await audit();
      await auditGuideFocus();
      fireEvent.click(copy);
      expect(await screen.findByText("Guion copiado")).toBeVisible();
      await load();
      await page.setViewportSize({ width: 320, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await audit();
      await auditGuideFocus();
    } finally { await browser.close(); }
  } finally {
    if (before) Object.defineProperty(navigator, "clipboard", before);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
}, BROWSER_HOOK_TIMEOUT);
