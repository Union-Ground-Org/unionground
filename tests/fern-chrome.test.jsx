import { readFileSync } from "node:fs";
import { createRef } from "react";
import { chromium } from "@playwright/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FernHeadingText, FernPhoneTabs, FernTopBar } from "../src/components/FernChrome.jsx";
import { IdentityThemeScope } from "../src/components/IdentityThemeScope.jsx";
import { OPEN_COMMAND_PALETTE_EVENT } from "../src/lib/commandPalette.js";
import { resetKeyboardShortcutsForTests, setKeyboardShortcutsEnabled, setKeyboardShortcutsScope } from "../src/lib/keyboardShortcuts.js";
import { FernLayoutContext } from "../src/lib/workspaceTheme.js";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";

afterEach(() => {
  cleanup();
  resetKeyboardShortcutsForTests();
  sessionStorage.clear();
});

it("opens member Search and keeps notifications and Profile independently accessible", () => {
  setKeyboardShortcutsScope(null, true);
  setKeyboardShortcutsEnabled(true);
  const onSearch = vi.fn();
  const onNotifications = vi.fn();
  const onProfile = vi.fn();
  const profileRef = createRef();
  const user = { name: "Dylan Kowalski", initials: "DK", onProfile };
  render(<FernTopBar {...{ onSearch, onNotifications, profileRef, user }} notificationCount={3} />);

  const search = screen.getByRole("button", { name: "Search" });
  expect(search).toHaveAttribute("aria-keyshortcuts", "/");
  expect(search).not.toHaveAttribute("aria-haspopup");
  fireEvent.click(search);
  fireEvent.click(screen.getByRole("button", { name: "Notifications, 3 unread" }));
  const profile = screen.getByRole("button", { name: "Dylan Kowalski, Profile" });
  expect(profile).toHaveTextContent("Dylan Kowalski");
  expect(profile).not.toHaveTextContent("DK");
  expect(profileRef.current).toBe(profile);
  fireEvent.click(profile);

  expect(onSearch).toHaveBeenCalledTimes(1);
  expect(onNotifications).toHaveBeenCalledTimes(1);
  expect(onProfile).toHaveBeenCalledTimes(1);
});

// #12945 (U01-R2-20, U08-40): one name, "Search", for every hat.
it("opens the command palette when there is no member Search action, under the same Search name", () => {
  const opened = vi.fn();
  window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, opened, { once: true });
  try {
    render(<FernTopBar />);
    expect(screen.queryByRole("button", { name: "Command palette" })).not.toBeInTheDocument();
    // No shell passes a staff-only label any more.
    for (const file of ["src/App.jsx", "src/alt/AltShell.jsx", "src/components/FernChrome.jsx"]) {
      expect(readFileSync(`${process.cwd()}/${file}`, "utf8"), file).not.toContain("commandLabel");
    }
    const command = screen.getByRole("button", { name: "Search" });
    expect(command).toHaveAttribute("aria-haspopup", "dialog");
    expect(command).not.toHaveAttribute("aria-keyshortcuts");
    fireEvent.click(command);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /profile|notifications/i })).not.toBeInTheDocument();
  } finally {
    window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, opened);
  }
});

// #12945 (U10-205): on the Search page the top bar focuses the page's own
// field instead of opening a second search, and drops its shortcut hint.
it("focuses the page's own search field instead of opening a second search", () => {
  setKeyboardShortcutsScope(null, true);
  setKeyboardShortcutsEnabled(true);
  const opened = vi.fn();
  window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, opened);
  try {
    render(<><FernTopBar focusTargetId="page-field" /><input id="page-field" aria-label="Page search" /></>);
    const search = screen.getByRole("button", { name: "Search" });
    expect(search).not.toHaveAttribute("aria-haspopup");
    expect(search).not.toHaveAttribute("aria-keyshortcuts");
    expect(search).toHaveAttribute("aria-controls", "page-field");
    expect(search.querySelector("kbd")).toBeNull();
    fireEvent.click(search);
    expect(screen.getByLabelText("Page search")).toHaveFocus();
    expect(opened).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, opened);
  }
});

it("keeps authorized phone tabs addressable and leaves modified clicks to the browser", () => {
  const onNavigate = vi.fn();
  const onMore = vi.fn();
  const props = { canOpen: (view) => view !== "tasks", onNavigate, onMore, messagesLabel: "nav.inbox" };
  const { rerender } = render(<FernPhoneTabs {...props} active="messages" unread={3} />);

  expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
  const inbox = screen.getByRole("link", { name: /^Messages\s*3 waiting$/ });
  expect(inbox).toHaveAttribute("href", "/m/messages");
  expect(inbox).toHaveAttribute("aria-current", "page");
  expect(screen.queryByRole("link", { name: /work/i })).not.toBeInTheDocument();

  const voting = screen.getByRole("link", { name: "Voting" });
  for (const modifier of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) {
    const discardNativeNavigation = vi.fn((event) => {
      const cancelled = event.defaultPrevented;
      event.preventDefault();
      return cancelled;
    });
    document.addEventListener("click", discardNativeNavigation, { once: true });
    fireEvent.click(voting, { [modifier]: true });
    expect(discardNativeNavigation).toHaveReturnedWith(false);
  }
  expect(onNavigate).not.toHaveBeenCalled();
  fireEvent.click(voting);
  expect(onNavigate).toHaveBeenCalledExactlyOnceWith("voting", "/m/voting");
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(onMore).toHaveBeenCalledTimes(1);

  rerender(<FernPhoneTabs {...props} active="today" unread={0} />);
  expect(screen.getByRole("link", { name: "Messages" })).not.toHaveAttribute("aria-current");
  expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
});

it("leaves signed-out headings in Union Ground and preserves structured titles in Fern", () => {
  const { rerender } = render(<IdentityThemeScope><h1><FernHeadingText>Privacy</FernHeadingText></h1></IdentityThemeScope>);
  const privacy = screen.getByRole("heading", { name: "Privacy" });
  expect(privacy.closest("[data-workspace-theme]")).toHaveAttribute("data-workspace-theme", "union-ground");
  expect(privacy.querySelector(".fern-heading-text")).not.toBeInTheDocument();

  rerender(<FernLayoutContext.Provider value>
    <h1><FernHeadingText>Work <em>today</em></FernHeadingText></h1>
  </FernLayoutContext.Provider>);
  expect(screen.getByRole("heading", { name: "Work today" }).querySelector("em")).toHaveTextContent("today");
});

it("renders one selectable Fern heading that fades in, and disables it under reduced motion", async () => {
  const title = "Your working conditions";
  const { container } = render(<FernLayoutContext.Provider value>
    <h1 aria-label={title}><FernHeadingText>{title}</FernHeadingText></h1>
  </FernLayoutContext.Provider>);
  const heading = screen.getByRole("heading", { name: title });
  expect(heading.textContent).toBe(title);

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.setContent(container.innerHTML);
    for (const path of ["src/sg-tokens.css", "src/fern-theme.css"]) {
      await page.addStyleTag({ content: readFileSync(path, "utf8") });
    }
    const text = page.locator(".fern-heading-text");
    expect(await text.evaluate((node) => getComputedStyle(node).animationName)).toBe("none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // #12831: a fade and rise, never the letter-by-letter clip that caught titles mid-word.
    expect(await text.evaluate((node) => getComputedStyle(node).animationName)).toBe("fern-heading-rise");
    expect(readFileSync("src/fern-theme.css", "utf8")).not.toMatch(/clip-path:\s*inset\(0 100%/);
    expect(await text.textContent()).toBe(title);
  } finally {
    await browser.close();
  }
}, runnerTimeout(30_000));

it("reveals a phone form action clear of the floating tabs in both Fern shells", async () => {
  const css = ["src/sg-tokens.css", "src/styles.css", "src/alt/styles/design.css", "src/fern-theme.css"]
    .map(path => readFileSync(path, "utf8")).join("\n");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 500 } });
    for (const shell of ["classic", "alternate"]) {
      for (const lang of ["en", "es"]) {
        const alternate = shell === "alternate";
        const action = lang === "es" ? "Guardar datos" : "Save details";
        const field = lang === "es" ? "Número de teléfono" : "Phone number";
        const tabs = lang === "es" ? "Inicio" : "Home";
        await page.setContent(`<main class="sg-app ${alternate ? "ugalt ug-has-tabbar" : ""}" data-workspace-theme="union-ground" data-fern-layout ${alternate ? "" : "data-fern-phone-tabs"}>
          <div class="app-column">
            <div style="height: 620px" aria-hidden="true"></div>
            <form><label>${field}<input type="tel"></label><button type="submit">${action}</button></form>
            <div style="height: 520px" aria-hidden="true"></div>
          </div>
          <nav class="${alternate ? "ug-tabbar" : "fern-phone-tabs"}" aria-label="Primary">
            <a class="ug-tab-item" href="/m">${tabs}</a>
          </nav>
        </main>`);
        await page.addStyleTag({ content: css });
        await page.getByRole("textbox", { name: field }).focus();
        const result = await page.getByRole("button", { name: action }).evaluate((button) => {
          button.scrollIntoView({ block: "end", behavior: "instant" });
          const rect = button.getBoundingClientRect();
          const tabs = document.querySelector("nav").getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return { aboveTabs: rect.bottom <= tabs.top, hit: button.contains(hit), focused: document.activeElement.type };
        });
        expect(result, `${shell} / ${lang}`).toEqual({ aboveTabs: true, hit: true, focused: "tel" });

        // Routes without floating tabs keep the usual end alignment.
        await page.getByRole("navigation").evaluate((nav) => nav.remove());
        const unblockedBottom = await page.getByRole("button", { name: action }).evaluate((button) => {
          button.scrollIntoView({ block: "end", behavior: "instant" });
          return Math.round(button.getBoundingClientRect().bottom);
        });
        expect(unblockedBottom).toBe(500);
      }
    }
  } finally {
    await browser.close();
  }
}, runnerTimeout(30_000));
