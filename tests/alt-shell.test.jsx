import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { primeDemoData } from "../src/data/demoData.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { ALT_SHELL, CLASSIC_SHELL, SHELL_STORAGE_KEY, readShellChoice, withShellParam } from "../src/alt/altShell.js";
import { primeDemoHat } from "./helpers/demoHat.js";
import AltSignedOut from "../src/alt/AltSignedOut.jsx";
import { AuthScreen } from "../src/components/AuthScreen.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { runnerTimeout } from "../scripts/lib/runner-timeout.mjs";

// REQ-UG-ALT-SHELL-FOUNDATION-20261015. The alternate shell is a
// second presentation layer inside MemberApp, selected per visit. These tests
// pin the three things the swap depends on: the choice logic, that the design
// chrome wraps the SAME member app (a production view mounts inside it and the
// side nav drives App.navigate), and that nothing changes for a visit that did
// not ask for it.

function stubMatchMedia(matches) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: typeof matches === "function" ? matches(query) : matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}

const realMatchMedia = window.matchMedia;
// Every layout query matches; of the two colour-scheme queries only dark does.
const prefersDarkDesktop = (query) => !query.includes("prefers-color-scheme: light");

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  window.sessionStorage.clear();
  global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
  primeDemoHat("member");
});

afterEach(() => {
  window.matchMedia = realMatchMedia;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("shell choice", () => {
  it("takes the query parameter first and remembers it", () => {
    const storage = new Map();
    const store = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
    expect(readShellChoice({ search: "?demo=1&shell=alt", storage: store })).toBe(ALT_SHELL);
    expect(storage.get(SHELL_STORAGE_KEY)).toBe(ALT_SHELL);
    expect(readShellChoice({ search: "", storage: store })).toBe(ALT_SHELL);
    expect(readShellChoice({ search: "?shell=classic", storage: store })).toBe(CLASSIC_SHELL);
    expect(storage.get(SHELL_STORAGE_KEY)).toBe(CLASSIC_SHELL);
  });

  it("ignores unknown values and falls back to the build default, then classic", () => {
    const store = { getItem: () => null, setItem: () => {} };
    expect(readShellChoice({ search: "?shell=purple", storage: store, defaultShell: "alt" })).toBe(ALT_SHELL);
    expect(readShellChoice({ search: "", storage: store, defaultShell: "nonsense" })).toBe(CLASSIC_SHELL);
    expect(readShellChoice({ search: "", storage: null })).toBe(CLASSIC_SHELL);
  });

  it("keeps the shell parameter on in-app paths only while the page carries it", () => {
    expect(withShellParam("/m/messages", "?shell=alt")).toBe("/m/messages?shell=alt");
    expect(withShellParam("/m/messages?x=1#top", "?demo=1&shell=classic")).toBe("/m/messages?x=1&shell=classic#top");
    expect(withShellParam("/m/messages", "?demo=1")).toBe("/m/messages");
    expect(withShellParam("/m?shell=alt", "?shell=alt")).toBe("/m?shell=alt");
  });

  it("names the alternate Q&A queue whose classic title was only in the chrome", async () => {
    stubMatchMedia(true);
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m/qa-queue?demo=1&shell=alt");
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Q&A queue" }, { timeout: 8_000 })).toBeInTheDocument();
  });
});

describe("alternate shell around the worker app (demo fixtures)", () => {
  it("updates the rendered Coming up count with the Events list at the meeting end", async () => {
    const now = new Date("2026-07-30T18:29:00Z");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now });
    const event = { ...fallbackData.events[0], title: "Meeting ending now", eventKind: "meeting", eventDate: null,
      startsAt: "2026-07-30T17:30:00Z", endsAt: "2026-07-30T18:30:00Z", isPast: false, cancelledAt: null };
    primeDemoData({ ...fallbackData, events: [event] });
    try {
      stubMatchMedia(true);
      window.history.replaceState({}, "", "/m/events?demo=1&shell=alt");
      render(<App />);
      const upcoming = within(await vi.waitFor(() => screen.getByRole("region", { name: "Upcoming meetings" }), { timeout: runnerTimeout(20_000) }));
      const kpi = (await vi.waitFor(() => screen.getByText("Coming up", { selector: "dt small" }))).closest("div");
      // The only meeting is in the Next up card, not repeated in the list (#12882).
      expect(within(screen.getByRole("region", { name: "Next meeting" })).getByText(event.title)).toBeVisible();
      expect(upcoming.queryByText(event.title)).toBeNull();
      expect(within(kpi).getByText("1")).toBeVisible();

      await act(async () => vi.advanceTimersByTimeAsync(Date.parse(event.endsAt) - Date.now()));

      expect(upcoming.queryByText(event.title)).toBeNull();
      expect(within(screen.getByRole("region", { name: "Recently ended meetings" })).getByText(event.title)).toBeVisible();
      expect(within(kpi).getByText("0")).toBeVisible();
    } finally {
      vi.useRealTimers();
      primeDemoData(fallbackData);
    }
  }, runnerTimeout(30_000));

  it("uses the inbox's unread item count on the Messages link", async () => {
    stubMatchMedia(true);
    const [direct, readDirect] = fallbackData.conversations;
    const [space] = fallbackData.product.spaces;
    const [channel] = space.threads;
    const [visibleTask, otherTask] = fallbackData.tasks;
    const [taskMessage] = fallbackData.taskMessages;
    const [peer] = fallbackData.peerContact.conversations;
    primeDemoData({
      ...fallbackData,
      conversations: [{ ...direct, unread: 8 }, readDirect],
      product: { ...fallbackData.product, spaces: [{ ...space, threads: [{ ...channel, unreadCount: 3 }] }] },
      peerContact: { ...fallbackData.peerContact, conversations: [{ ...peer, unreadCount: 2 }] },
      tasks: [{ ...visibleTask, unreadCount: 4 }, { ...otherTask, unreadCount: 7 }],
      taskMessages: [
        { ...taskMessage, taskId: visibleTask.id, recipientId: fallbackData.member.id },
        { ...taskMessage, id: "unrelated-task-message", taskId: otherTask.id, senderId: "another-member", recipientId: "someone-else" },
      ],
      broadcasts: [{ ...fallbackData.broadcasts[0], unread: true }],
      savedMessages: fallbackData.savedMessages.map((item) => ({ ...item, unread: 9 })),
      messageReminders: fallbackData.messageReminders.map((item) => ({ ...item, unread: 9 })),
    });

    try {
      window.history.replaceState({}, "", "/m?demo=1&shell=alt");
      render(<App />);
      await screen.findByRole("heading", { level: 1, name: /^Welcome back,/ }, { timeout: runnerTimeout(20_000) });
      const side = within(document.getElementById("ug-side")).getByRole("link", { name: /^Messages/ });
      const homeBadge = side.textContent;
      fireEvent.click(side);
      const unread = await screen.findByRole("button", { name: "Unread" }, { timeout: runnerTimeout(10_000) });
      expect(unread).toHaveTextContent("Unread5");
      expect(homeBadge).toMatch(/Messages\s*5$/);
      expect(within(document.getElementById("ug-side")).getByRole("link", { name: /^Messages/ })).toHaveTextContent(/Messages\s*5$/);
    } finally {
      primeDemoData(fallbackData);
    }
  }, runnerTimeout(30_000));

  it.each([
    ["en", "Find my committee contact"],
    ["es", "Encontrar mi contacto del comité"],
  ])("opens the named steward roster from a pasted alternate Home link in %s", async (lang, name) => {
    stubMatchMedia(true);
    window.localStorage.setItem("sg-lang", lang);
    window.history.replaceState({}, "", "/m?demo=1&shell=alt#find-steward");
    render(<App />);
    await screen.findByRole("heading", { level: 1 });
    const roster = document.getElementById("find-steward");
    expect(roster).toHaveAccessibleName(name);
    await waitFor(() => expect(roster).toHaveFocus());
  });

  it("renders the design chrome and the Now page, and mounts a production view inside it on navigation", async () => {
    stubMatchMedia(true);
    window.history.replaceState({}, "", "/m?demo=1&shell=alt");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: /^Welcome back,/ }, { timeout: 5_000 });
    const root = document.querySelector(".ugalt");
    expect(root).toBeTruthy();
    expect(root.getAttribute("data-shell")).toBe("alt");
    // The classic rails stay out of the tree; the design's side nav is the navigation.
    expect(document.querySelector(".sg-shell-body")).toBeNull();
    const side = document.getElementById("ug-side");
    const nowLink = within(side).getByRole("link", { name: "Now" });
    expect(nowLink.getAttribute("aria-current")).toBe("page");
    // The Messages item carries the unread badge in its name.
    expect(within(side).getByRole("link", { name: /^Messages/ })).toBeTruthy();
    expect(within(side).getByRole("link", { name: "Organizing rights" })).toBeTruthy();
    expect(within(side).getByRole("link", { name: "Worker questions" })).toBeTruthy();
    // Fern reads the announcements from the member snapshot. The card shows an
    // announcement Home's lead is not showing (#12882, U09-117); the fixture's
    // announcements share one publish time, so the test names no single title.
    const titles = new Set(fallbackData.broadcasts.map((row) => row.title));
    const announcement = screen.getByRole("region", { name: "Announcement" });
    const cardTitle = announcement.querySelector("h3")?.textContent;
    expect(titles.has(cardTitle)).toBe(true);
    const lead = document.querySelector(".home-takeover");
    if (lead) expect(within(lead).queryByRole("heading", { name: cardTitle })).toBeNull();
    expect(document.getElementById("ug-ftr")).toBeTruthy();

    fireEvent.click(within(side).getByRole("link", { name: /^Messages/ }));
    await waitFor(() => expect(window.location.pathname).toBe("/m/messages"));
    // The explicit choice rides on the URL, and the demo rider survives.
    expect(window.location.search).toContain("shell=alt");
    expect(window.location.search).toContain("demo=1");
    await screen.findByRole("heading", { level: 1, name: "Messages" }, { timeout: 5_000 });
    expect(document.querySelector(".ugalt .ug-legacy")).toBeTruthy();
    expect(within(document.getElementById("ug-side")).getByRole("link", { name: /^Messages/ }).getAttribute("aria-current")).toBe("page");
    expect(document.querySelector(".ug-now-page")).toBeNull();
  });

  it("routes the Fern top-bar Search to the same member page as rail Search", async () => {
    stubMatchMedia(true);
    window.sessionStorage.setItem("sg:demo:keyboard-shortcuts", "true");
    window.history.replaceState({}, "", "/m?demo=1&shell=alt");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: /^Welcome back,/ });
    const topBar = within(document.querySelector(".fern-topbar"));
    const rail = within(document.getElementById("ug-side"));
    const search = topBar.getByRole("button", { name: "Search", exact: true });
    expect(search).not.toHaveAttribute("aria-haspopup");
    expect(search).toHaveAttribute("aria-keyshortcuts", "/");
    fireEvent.click(search);
    await waitFor(() => expect(window.location.pathname).toBe("/m/search"));

    fireEvent.click(rail.getByRole("link", { name: "Now" }));
    await waitFor(() => expect(window.location.pathname).toBe("/m"));
    fireEvent.click(rail.getByRole("button", { name: "Search", exact: true }));
    await waitFor(() => expect(window.location.pathname).toBe("/m/search"));
  });

  it("carries the design's look onto a production page: dotted grid, light identity, adapter scope", async () => {
    // A desktop-width browser whose system asks for dark.
    stubMatchMedia(prefersDarkDesktop);
    window.history.replaceState({}, "", "/m/events?demo=1&shell=alt");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Meetings" }, { timeout: 5_000 });
    // The dotted canvas sits behind the production page, outside its content.
    const page = document.querySelector(".ugalt .ug-legacy-page");
    expect(page).toBeTruthy();
    const dots = page.querySelector(":scope > .ug-dots");
    expect(dots).toBeTruthy();
    expect(dots.getAttribute("aria-hidden")).toBe("true");
    // REQ-UNIONGROUND-ALT-PORT-MEMBER-PAGES-20261030: the prototype's page
    // hero stays outside the production content. The Fern month calendar
    // lives with that content, whose own h1 stays the page's one heading.
    expect(dots.nextElementSibling.classList.contains("ug-alt-page-hero")).toBe(true);
    expect(page.querySelector(":scope > .ug-legacy .fern-calendar .ug-cal")).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    // The design is light only: the legacy adapter maps the LIGHT identity's
    // roles, so the alternate shell never renders the dark workspace theme.
    expect(document.querySelector(".ugalt").getAttribute("data-workspace-theme")).not.toBe("union-ground-dark");
  });

  // REQ-UG-DISABLE-DARK-MODE-WEB-AND-MOBILE-20261105: the site renders
  // light only, so the classic root stays light on a device that prefers dark.
  it("keeps the classic shell's root light for a visit whose device prefers dark", async () => {
    stubMatchMedia(prefersDarkDesktop);
    window.history.replaceState({}, "", "/m/events?demo=1");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Meetings" }, { timeout: 5_000 });
    expect(document.querySelector(".ug-legacy-page")).toBeNull();
    expect(document.querySelector(".ug-dots")).toBeNull();
    expect(document.querySelector(".sg-app").getAttribute("data-workspace-theme")).toBe("union-ground");
    expect(document.querySelector('[data-workspace-theme="union-ground-dark"], [data-work-theme="union-ground-dark"], .ug-work-dark')).toBeNull();
  });

  it("opens and closes the menu sheet on a narrow screen", async () => {
    stubMatchMedia(false);
    window.history.replaceState({}, "", "/m?demo=1&shell=alt");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: /^Welcome back,/ }, { timeout: 5_000 });
    const header = document.getElementById("ug-hdr");
    const menu = within(header).getByRole("button", { name: "Menu" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    menu.focus();
    fireEvent.click(menu);
    const sheet = document.getElementById("ug-msheet");
    expect(sheet.classList.contains("ug-open")).toBe(true);
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.hasAttribute("inert")).toBe(false);
    // Every branch outside the open drawer is inert, the skip link included.
    const skip = document.querySelector(".skip-link");
    expect(skip.hasAttribute("inert")).toBe(true);
    expect(header.hasAttribute("inert")).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(sheet.classList.contains("ug-open")).toBe(false));
    expect(sheet.hasAttribute("inert")).toBe(true);
    expect(skip.hasAttribute("inert")).toBe(false);
    expect(menu).toHaveFocus();
    // A closed sheet carries no dialog semantics, so the slash shortcut and
    // non-modal Escape layers keep working.
    expect(document.querySelector('[role="dialog"], [aria-modal="true"]')).toBeNull();
    // REQ-UG-ALT-PORT-SHELL-MOTION-HOME-20261030: the prototype is carried over with its effects
    // and motion. That brings the prototype's phone tab
    // bar to the alternate shell only (superseding, for this shell, the mobile
    // web support tier's no-designed-bottom-bar rule): Now, Messages and Menu,
    // whose Menu opens the same sheet. The classic shell keeps none (see the
    // classic test below).
    const tabbar = document.getElementById("ug-tabbar");
    expect(tabbar).not.toBeNull();
    expect(within(tabbar).getByRole("link", { name: /^Now/ })).toHaveAttribute("aria-current", "page");
    expect(within(tabbar).getByRole("link", { name: /^Messages/ })).toHaveAttribute("href", "/m/messages");
    expect(document.querySelector(".sg-app").classList.contains("ug-has-tabbar")).toBe(true);
    const tabMenu = within(tabbar).getByRole("button", { name: "Menu" });
    for (const dismiss of ["button", "escape", "scrim"]) {
      tabMenu.focus();
      fireEvent.click(tabMenu);
      const close = within(sheet).getByRole("button", { name: "Close menu" });
      await waitFor(() => expect(close).toHaveFocus());
      if (dismiss === "escape") fireEvent.keyDown(window, { key: "Escape" });
      else if (dismiss === "scrim") fireEvent.click(document.querySelector(".ug-side-scrim"));
      else fireEvent.click(close);
      expect(sheet).toHaveAttribute("inert");
      expect(tabMenu).toHaveFocus();
    }
  });

  it("offers a worn staff hat its own destinations and the way back to Member only", async () => {
    stubMatchMedia(true);
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m/steward?demo=1&shell=alt");
    render(<App />);
    const side = await waitFor(() => {
      const element = document.getElementById("ug-side");
      expect(element).toBeTruthy();
      return element;
    }, { timeout: 5_000 });
    // The way back to Member is the hat switch (the row at the top and the hat list).
    expect((await within(side).findAllByRole("button", { name: "Worker" }, {}, { timeout: 5_000 })).length).toBeGreaterThan(0);
    // Member destinations the hat gate refuses are not advertised anywhere in the chrome.
    expect(within(side).queryByRole("link", { name: "Organizing rights" })).toBeNull();
    expect(within(side).queryByRole("button", { name: "Search" })).toBeNull();
    const footer = document.getElementById("ug-ftr");
    expect(within(footer).queryByRole("link", { name: "Organizing rights" })).toBeNull();
    expect(within(footer).queryByRole("link", { name: "Settings" })).toBeNull();
  });


  it("shows a worn staff hat's plane on phone Home instead of Member Now", async () => {
    stubMatchMedia(false);
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m?demo=1&shell=alt");
    render(<App />);
    await waitFor(() => expect(document.querySelector(".ug-body .ug-legacy")).toBeTruthy(), { timeout: 5_000 });
    // Member Now (and its refused destinations) never renders under the hat.
    expect(document.querySelector(".ug-now")).toBeNull();
    expect(screen.queryByRole("button", { name: "Organizing rights" })).toBeNull();
    // The side nav marks a staff destination current, not the way back to Member.
    expect(document.querySelector('#ug-side a[aria-current="page"]')).toBeTruthy();
  });

  it("changes nothing for a visit that did not choose the alternate shell", async () => {
    stubMatchMedia(true);
    window.history.replaceState({}, "", "/m?demo=1");
    render(<App />);
    await screen.findByRole("main", {}, { timeout: 5_000 });
    await waitFor(() => expect(document.querySelector(".sg-shell-body")).toBeTruthy());
    expect(document.querySelector(".ugalt")).toBeNull();
    expect(document.getElementById("ug-side")).toBeNull();
    // The classic shell keeps the mobile web support tier: no designed bottom bar.
    expect(document.getElementById("ug-tabbar")).toBeNull();
    expect(window.localStorage.getItem(SHELL_STORAGE_KEY)).toBeNull();
  });

  it("keeps both the demo and shell flags parseable after a staff workspace tab click", async () => {
    stubMatchMedia(true);
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m?demo=1&shell=alt");
    render(<App />);
    const side = await waitFor(() => {
      const element = document.getElementById("ug-side");
      expect(element).toBeTruthy();
      return element;
    }, { timeout: 5_000 });
    // No member search anywhere in the chrome under a staff hat (side nav or header).
    expect(document.querySelector(".ug-side-search")).toBeNull();
    // #12945: the top-bar control is named "Search" for every hat; under a
    // staff hat it opens the command palette, never the member search.
    for (const search of within(document.getElementById("ug-hdr") ?? document.body).queryAllByRole("button", { name: "Search" })) {
      expect(search).toHaveAttribute("aria-haspopup", "dialog");
    }
    fireEvent.click(await within(side).findByRole("link", { name: "Your issues" }, { timeout: 5_000 }));
    await waitFor(() => expect(window.location.pathname).toBe("/m/steward/caseload"));
    expect(window.location.search.split("?").length).toBe(2);
    const params = new URLSearchParams(window.location.search);
    expect(params.get("demo")).toBe("1");
    expect(params.get("shell")).toBe("alt");
  });
});

describe("browser Back in the demo workspace", () => {
  it.each([
    ["classic", ".desktop-rail"],
    ["alt", "#ug-side"],
  ])("returns to Home after a second click on Messages in the %s shell", async (shell, railSelector) => {
    stubMatchMedia(true);
    const home = `/m?demo=1&shell=${shell}`;
    window.history.replaceState({}, "", home);
    render(<App />);
    await waitFor(() => expect(document.querySelector(railSelector)).toBeInTheDocument());
    const messagesLink = () => within(document.querySelector(railSelector)).getByRole("link", { name: /^Messages/ });

    fireEvent.click(messagesLink());
    await screen.findByRole("heading", { level: 1, name: "Messages" });
    expect(messagesLink()).toHaveAttribute("aria-current", "page");
    fireEvent.click(messagesLink());

    await act(async () => {
      const traversed = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
      window.history.back();
      await traversed;
    });

    expect(window.location.pathname + window.location.search).toBe(home);
    expect(screen.queryByRole("heading", { level: 1, name: "Messages" })).not.toBeInTheDocument();
  });
});

describe("alternate sign-in chrome", () => {
  it("wraps the production sign-in form and keeps one page heading", () => {
    const onBackToLanding = vi.fn();
    render(
      <LanguageProvider lang="en">
        <AltSignedOut onBackToLanding={onBackToLanding}>
          <AuthScreen client={{ auth: {} }} lang="en" onLanguageChange={() => {}} />
        </AltSignedOut>
      </LanguageProvider>,
    );
    expect(document.querySelector(".ugalt.ug-signed-out[data-shell=\"alt\"]")).toBeTruthy();
    // The form, its labels and its heading are AuthScreen's own; this
    // edition's sign-in card shows the email and password form directly.
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Back to the site" }));
    expect(onBackToLanding).toHaveBeenCalledTimes(1);
  });
});
