import { foldForSearch, searchFindsWord } from "./nameSearch.js";

export const normalizeCommandText = foldForSearch;

export function commandMatches(command, query) {
  return searchFindsWord(query, command.label, ...(command.keywords ?? []));
}

// The commands for a query: those found by name or keyword in their own order,
// then those found only by a plain word for the page (`searchKey`),
// the closest word first. `wordRank` is searchWordRank in featureSearchWords.js.
/** @param {any[]} commands @param {string} query @param {((key: string, query: string) => number) | null} [wordRank] */
export function matchingCommands(commands, query, wordRank = null) {
  const named = [];
  const byWord = [];
  for (const command of commands) {
    if (commandMatches(command, query)) named.push(command);
    else {
      const rank = command.searchKey && wordRank ? wordRank(command.searchKey, query) : 0;
      if (rank > 0) byWord.push({ command, rank });
    }
  }
  return [...named, ...byWord.sort((a, b) => b.rank - a.rank).map(({ command }) => command)];
}

export function isEditableShortcutTarget(target) {
  if (!target) return false;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable) return true;
  return Boolean(target.closest?.("[contenteditable='true']"));
}

export function railShortcutIndex(event) {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return -1;
  if (event.key === "0") return 9;
  const number = Number(event.key);
  return Number.isInteger(number) && number >= 1 && number <= 9 ? number - 1 : -1;
}

// The palette's click entry points (the desktop rail and the alternate
// shell) open it through this event, so it is reachable with Keyboard
// shortcuts off (REQ-UG-KEYBOARD-SHORTCUTS-OFF-BY-DEFAULT-20261103).
export const OPEN_COMMAND_PALETTE_EVENT = "sg:open-command-palette";
// The Search page's own field; the top bar focuses it there.
export const SEARCH_PAGE_FIELD_ID = "search-page-field";

export function openCommandPalette() {
  globalThis.dispatchEvent?.(new Event(OPEN_COMMAND_PALETTE_EVENT));
}

// The palette's code arrives in its own chunk after
// the shell's first render, and its own listeners exist only from then. Until
// a palette is mounted, the shell listens for the same shortcut and open
// request, fetches the palette, and the palette opens as it arrives.
let mountedPalettes = 0;
let openOnArrival = false;

// The palette calls this as it mounts: `pending` says a request came first.
export function attachCommandPalette() {
  mountedPalettes += 1;
  const pending = openOnArrival;
  openOnArrival = false;
  return { pending, detach: () => { mountedPalettes -= 1; } };
}

export function isCommandPaletteShortcut(event) {
  return typeof event.key === "string" && event.key.toLocaleLowerCase() === "k" && Boolean(event.metaKey || event.ctrlKey);
}

// Returns the cleanup. `load` fetches the palette and resolves true once it
// has arrived; `shortcutsEnabled` is the member's Keyboard shortcuts choice.
// `failed` says the palette's code failed to download this page:
// the shell's banner already says so and offers the reload, and a failed chunk
// never mounts again in the same page, so Ctrl/Cmd-K is left to the browser.
export function listenBeforeCommandPaletteArrives(load, shortcutsEnabled, failed = () => false) {
  const request = () => {
    openOnArrival = true;
    void Promise.resolve(load()).then((arrived) => { if (!arrived) openOnArrival = false; });
  };
  function onKey(event) {
    if (mountedPalettes || !isCommandPaletteShortcut(event) || !shortcutsEnabled() || failed()) return;
    event.preventDefault();
    request();
  }
  function onOpenRequest() {
    if (!mountedPalettes) request();
  }
  globalThis.addEventListener?.("keydown", onKey);
  globalThis.addEventListener?.(OPEN_COMMAND_PALETTE_EVENT, onOpenRequest);
  return () => {
    globalThis.removeEventListener?.("keydown", onKey);
    globalThis.removeEventListener?.(OPEN_COMMAND_PALETTE_EVENT, onOpenRequest);
  };
}

export function shortcutModifierLabel(platform = globalThis.navigator?.platform ?? "") {
  return /Mac|iPhone|iPad|iPod/i.test(platform) ? "⌘" : "Ctrl";
}
