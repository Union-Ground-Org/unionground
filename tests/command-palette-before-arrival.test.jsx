// #13140 (#13500): the command palette's code arrives in
// its own chunk after the shell's first render. A Ctrl/Cmd-K press or an open
// request made before then fetches it, and the palette opens as it arrives.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../src/components/CommandPalette.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { listenBeforeCommandPaletteArrives, openCommandPalette } from "../src/lib/commandPalette.js";
import { keyboardShortcutsEnabled } from "../src/lib/keyboardShortcuts.js";
import { keepKeyboardShortcutsOn } from "./helpers/keyboardShortcuts.js";

keepKeyboardShortcutsOn();

let stopListening = () => {};
afterEach(() => {
  stopListening();
  cleanup();
});

function arrive() {
  render(<LanguageProvider lang="en"><CommandPalette commands={[{ id: "home", label: "Home", run: () => {} }]} /></LanguageProvider>);
}

describe("the palette's shortcut before its code arrives", () => {
  it("fetches the palette on the first Ctrl/Cmd-K and opens it as it arrives", async () => {
    const load = vi.fn(() => Promise.resolve(true));
    stopListening = listenBeforeCommandPaletteArrives(load, keyboardShortcutsEnabled);
    const press = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true });
    window.dispatchEvent(press);
    expect(load).toHaveBeenCalledTimes(1);
    expect(press.defaultPrevented).toBe(true);
    await act(async () => { arrive(); });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("does the same for a Search entry's open request", async () => {
    const load = vi.fn(() => Promise.resolve(true));
    stopListening = listenBeforeCommandPaletteArrives(load, keyboardShortcutsEnabled);
    openCommandPalette();
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => { arrive(); });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("leaves the shortcut to the palette once it is mounted, so one press toggles it once", async () => {
    const load = vi.fn(() => Promise.resolve(true));
    stopListening = listenBeforeCommandPaletteArrives(load, keyboardShortcutsEnabled);
    arrive();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(load).not.toHaveBeenCalled();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("forgets a request whose fetch failed, and ignores the shortcut while Keyboard shortcuts are off", async () => {
    const load = vi.fn(() => Promise.resolve(false));
    stopListening = listenBeforeCommandPaletteArrives(load, () => false);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }));
    expect(load).not.toHaveBeenCalled();
    openCommandPalette();
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => { await Promise.resolve(); });
    stopListening();
    stopListening = () => {};
    await act(async () => { arrive(); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Ledger 1393: once the palette's code has failed to download, the shell's
  // banner says so and a failed chunk never mounts again in that page, so the
  // shortcut goes back to the browser instead of doing nothing.
  it("leaves Ctrl/Cmd-K to the browser once the palette has failed to download", () => {
    const load = vi.fn(() => Promise.resolve(true));
    let failed = false;
    stopListening = listenBeforeCommandPaletteArrives(load, keyboardShortcutsEnabled, () => failed);
    failed = true;
    const press = new KeyboardEvent("keydown", { key: "k", metaKey: true, cancelable: true });
    window.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(false);
    expect(load).not.toHaveBeenCalled();
    failed = false;
    const later = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true });
    window.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
