// #15757: the site's settings are one request before the app. When it is lost,
// the page asks again by itself, then says so plainly, and never shows a
// visitor the names of configuration variables.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsRetryScreen } from "../src/components/SettingsRetryScreen.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { shellStrings as en } from "../src/lib/i18n/locales/en/shell.js";
import { shellStrings as es } from "../src/lib/i18n/locales/es/shell.js";
import { mayReloadByItself, SETTINGS_RETRY_PAUSES_MS, settingsAnswer, settingsNeverArrived } from "../src/lib/settingsRetry.js";

const words = { en, es };
const allPauses = SETTINGS_RETRY_PAUSES_MS.reduce((sum, pause) => sum + pause, 0);
const show = (props, lang = "en") => render(<LanguageProvider lang={lang}><SettingsRetryScreen lost mayReload={() => true} {...props} /></LanguageProvider>);
const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("the screen when the site's settings did not arrive", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("asks again by itself behind the loading screen, and loads the page once the settings come", async () => {
    const readSettings = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true), reload = vi.fn();
    show({ readSettings, reload });
    expect(screen.getByText(words.en["app.loading"])).toBeInTheDocument();
    await pass(allPauses);
    expect(readSettings).toHaveBeenCalledTimes(3);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each(["en", "es"])("says it plainly with Try again when they never come (%s)", async (lang) => {
    const readSettings = vi.fn().mockResolvedValue(false), reload = vi.fn();
    const { container } = show({ readSettings, reload }, lang);
    await pass(allPauses);
    expect(readSettings).toHaveBeenCalledTimes(SETTINGS_RETRY_PAUSES_MS.length);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(words[lang]["app.startFailedTitle"]);
    expect(screen.getByRole("alert")).toHaveTextContent(words[lang]["app.startFailedBody"]);
    expect(container.textContent).not.toMatch(/VITE_|SUPABASE|configur|not connected|no está conectad/iu);

    fireEvent.click(screen.getByRole("button", { name: words[lang]["app.tryAgain"] }));
    expect(screen.getByRole("button")).toHaveTextContent(words[lang]["app.tryingAgain"]);
    await pass(allPauses);
    expect(screen.getByRole("button", { name: words[lang]["app.tryAgain"] })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(words[lang]["app.startStillFailed"].replace("{count}", "1"));
    expect(reload).not.toHaveBeenCalled();

    readSettings.mockResolvedValue(true);
    fireEvent.click(screen.getByRole("button"));
    await pass(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("leaves the reload to the person when this load was already a reload", async () => {
    const readSettings = vi.fn().mockResolvedValue(true), reload = vi.fn();
    show({ readSettings, reload, mayReload: () => false });
    await pass(0);
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: words.en["app.tryAgain"] }));
    await pass(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // The site passes nothing, so the defaults are what a visitor gets.
  it("asks four times however often the app draws again, and then stops", async () => {
    const fetchImpl = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const page = () => <LanguageProvider lang="en"><SettingsRetryScreen lost /></LanguageProvider>;
    const { rerender } = render(page());
    for (let waited = 0; waited < 20_000; waited += 500) { await pass(500); rerender(page()); }
    expect(screen.getByRole("button", { name: words.en["app.tryAgain"] })).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(SETTINGS_RETRY_PAUSES_MS.length);
    fireEvent.click(screen.getByRole("button"));
    for (let waited = 0; waited < 20_000; waited += 500) { await pass(500); rerender(page()); }
    expect(fetchImpl).toHaveBeenCalledTimes(2 * SETTINGS_RETRY_PAUSES_MS.length);
  });

  it.each(["en", "es"])("does not blame the connection when the settings came and name no server (%s)", async (lang) => {
    const readSettings = vi.fn().mockResolvedValue(false), reload = vi.fn();
    show({ readSettings, reload, lost: false }, lang);
    await pass(allPauses);
    expect(readSettings).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(words[lang]["app.startUnavailableBody"]);
    readSettings.mockResolvedValue(true);
    fireEvent.click(screen.getByRole("button", { name: words[lang]["app.tryAgain"] }));
    await pass(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("stops asking once the screen is gone", async () => {
    const readSettings = vi.fn().mockResolvedValue(false), reload = vi.fn();
    const { unmount } = show({ readSettings, reload });
    await pass(0);
    unmount();
    await pass(allPauses);
    expect(readSettings).toHaveBeenCalledTimes(1);
  });
});

describe("the settings request", () => {
  const answer = (body, ok = true) => vi.fn().mockResolvedValue({ ok, text: async () => body });
  it("counts only an answer that names a server, and never a stored one", async () => {
    const good = answer('globalThis.__UNIONGROUND_RUNTIME_CONFIG__=Object.freeze({"schema":1,"surface":"saas","configured":true});');
    expect(await settingsAnswer({ fetchImpl: good })).toBe(true);
    expect(good).toHaveBeenCalledWith("/api/runtime-config", expect.objectContaining({ cache: "no-store" }));
    expect(await settingsAnswer({ fetchImpl: answer('({"schema":1,"surface":"saas","configured":false})') })).toBe(false);
    expect(await settingsAnswer({ fetchImpl: answer('"configured":true', false) })).toBe(false);
    expect(await settingsAnswer({ fetchImpl: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) })).toBe(false);
  });

  it("gives up on an answer that never ends", async () => {
    const hangs = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
    expect(await settingsAnswer({ fetchImpl: hangs, timeoutMs: 5 })).toBe(false);
  });

  it("knows a script that never ran from a server without a backend", () => {
    expect(settingsNeverArrived({}, true)).toBe(true);
    expect(settingsNeverArrived({ __UNIONGROUND_RUNTIME_CONFIG__: { configured: false } }, true)).toBe(false);
    expect(settingsNeverArrived({})).toBe(false);
  });

  it("reloads by itself only on a load that was not a reload, in old and new browsers", () => {
    const entry = (type) => ({ getEntriesByType: () => [{ type }] });
    expect([entry("navigate"), entry("back_forward"), { navigation: { type: 0 } }].map((p) => mayReloadByItself(p))).toEqual([true, true, true]);
    expect([entry("reload"), { navigation: { type: 1 } }, {}].map((p) => mayReloadByItself(p))).toEqual([false, false, false]);
  });
});
