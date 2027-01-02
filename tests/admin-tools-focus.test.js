import { afterAll, beforeAll, expect, it } from "vitest";
import { mountStylesheets } from "./helpers/appStylesheet.js";

let unmount;
beforeAll(() => {
  unmount = mountStylesheets(
    "src/sg-tokens.css", "src/styles.css", "src/fern-theme.css", "src/components/button.css", "src/components/stateBlock.css", "src/components/workspacePages.css",
    "src/views/fern-admin-tools.css", "src/alt/styles/design.css", "src/alt/styles/legacy-adapter.css",
  );
});
afterAll(() => unmount());

it.each([
  ["Proxy", "union-ground", "", ""],
  ["Fern", "fern", "", ""],
  ["Alternate Proxy", "union-ground", "", "ugalt"],
  ["Aubergine", "union-ground", "aubergine-gold", ""],
  ["Alternate Cobalt", "union-ground", "cobalt-signal", "ugalt"],
])("%s: Admin tools show a single active-theme focus ring on light surfaces", (_, theme, palette, shell) => {
  const app = document.createElement("div");
  app.className = `sg-app ${shell}`;
  app.dataset.workspaceTheme = theme;
  app.dataset.fernLayout = "";
  if (palette) app.dataset.rewardPalette = palette;
  app.innerHTML = `<main class="${shell ? "ug-legacy" : ""}">
    <span style="color: var(--sg-light-focus)"></span>
    <div class="screen xus-plane" data-fern-admin-tool="admin-organization">
      <label>Name<input class="xus-input"></label>
      <button class="xus-btn xus-btn--go">Save</button>
      <button class="xus-role-remove">Remove role</button>
      <a class="state-block__action" href="#retry">Retry</a>
      <details class="xus-action-menu"><summary>Actions</summary></details>
      <nav class="workspace-list-pager"><button class="sg-button">Next</button></nav>
    </div>
  </main>`;
  document.body.append(app);
  try {
    const ring = getComputedStyle(app.querySelector("span")).color;
    for (const control of app.querySelectorAll("input, button, a, summary")) {
      control.focus();
      expect(document.activeElement).toBe(control);
      const style = getComputedStyle(control);
      expect.soft([style.outline, style.outlineOffset, style.boxShadow], control.outerHTML)
        .toEqual([`3px solid ${ring}`, "2px", "none"]);
    }
  } finally {
    app.remove();
  }
});
