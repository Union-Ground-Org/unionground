// #15410, area 6: the demo Voice studio and member tour say what each blocked
// button waits for, in English and Spanish, and a refused press changes nothing.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { blockedWithoutReason } from "../scripts/lib/blocked-control-scan.mjs";
import { DemoVoiceStudio } from "../src/components/DemoVoiceStudio.jsx";
import { t } from "../src/lib/i18n.js";

const SCREENS = ["src/components/DemoVoiceStudio.jsx", "src/components/DemoVoiceMember.jsx"];

const KEYS = [
  ["voiceDemo.tickReadinessFirst"], ["voiceDemo.distributeFirst"], ["voiceDemo.onlyActiveDeactivates"],
  ["voiceDemo.weeklyPoolEmpty"], ["voiceDemo.pollRunningNoDraft"], ["voiceDemo.pollScheduleLocked"],
  ["voiceDemo.pollAlreadyLive"], ["voiceDemo.activateFirst"], ["voiceDemo.closeFirst"],
  ["voiceDemo.optionLimit", { max: 5 }], ["voiceDemo.answerRequiredFirst"],
];

describe("demo Voice blocked buttons", () => {
  beforeEach(() => window.sessionStorage.clear());

  it.each(SCREENS)("%s has no button that can be blocked without a stated reason", (path) => {
    expect(blockedWithoutReason(readFileSync(path, "utf8"), path)).toEqual([]);
  });

  it.each(KEYS)("%s is a full sentence in English and Spanish", (key, vars) => {
    const english = t("en", key, vars);
    const spanish = t("es", key, vars);
    expect(english).toMatch(/\.$/);
    expect(spanish).toMatch(/\.$/);
    expect(english).not.toBe(key);
    expect(spanish).not.toBe(key);
    expect(spanish).not.toBe(english);
    expect(`${english} ${spanish}`).not.toMatch(/[{}]/);
  });

  it.each(["en", "es"])("studio: Distribute says it waits for the readiness checks (%s)", (lang) => {
    render(<DemoVoiceStudio lang={lang} />);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "voiceDemo.tab.operations") }));
    // The seeded scheduling survey is a draft that has not been sent yet.
    fireEvent.change(screen.getByLabelText(t(lang, "voiceDemo.selectSurvey")), { target: { value: "survey-scheduling" } });
    const distribute = screen.getByRole("button", { name: t(lang, "voiceDemo.distribute") });
    const reason = t(lang, "voiceDemo.tickReadinessFirst");
    const audience = screen.getByLabelText(t(lang, "voiceDemo.readiness.audience"));
    fireEvent.click(audience);
    expect(distribute).toHaveAttribute("aria-disabled", "true");
    expect(distribute).toHaveAccessibleDescription(reason);
    fireEvent.click(distribute);
    expect(screen.getByRole("alert")).toHaveTextContent(reason);
    expect(screen.getByText(t(lang, "voiceDemo.notDistributedYet"))).toBeInTheDocument();

    fireEvent.click(audience);
    expect(distribute).not.toHaveAttribute("aria-disabled");
    expect(distribute).toBeEnabled();
    expect(screen.queryByText(reason)).toBeNull();
  });
});
