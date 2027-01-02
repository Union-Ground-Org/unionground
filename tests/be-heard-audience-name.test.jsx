import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t } from "../src/lib/i18n.js";
import { primeDemoHat } from "./helpers/demoHat.js";

describe("Be heard names an audience the same way in Compass and the picker (#9527)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture")));
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    clearDeviceParityState();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ["en", "Whole organization", "For the whole organization", "Could we share the meeting agenda in advance?"],
    ["es", "Toda la organización", "Para toda la organización", "¿Podemos compartir el orden del día con antelación?"],
  ])("keeps the organization name in the unsent draft (%s)", async (lang, audience, prefix, question) => {
    window.localStorage.setItem("sg-lang", lang);
    primeDemoHat("member");
    window.history.replaceState({}, "", "/m/voice?demo=1");
    render(<App />);

    const group = await screen.findByRole("group", { name: t(lang, "bevoice.scopeLabel") });
    expect(within(group).getByRole("button", { name: t(lang, "bevoice.scopeChapter") })).toHaveAttribute("aria-pressed", "true");
    const organization = within(group).getByRole("button", { name: audience });
    fireEvent.click(organization);
    expect(organization).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByRole("textbox", { name: t(lang, "bevoice.composerTitle") }), { target: { value: question } });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "bevoice.send") }));

    const draft = await screen.findByRole("textbox", { name: t(lang, "compass.askAria") });
    expect(draft).toHaveValue(`${prefix}: ${question}`);
  });
});
