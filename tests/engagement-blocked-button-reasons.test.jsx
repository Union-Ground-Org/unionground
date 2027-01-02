// #15410, area 2: surveys, polls, campaigns and events say what each blocked
// button waits for, in English and Spanish, and a refused press changes nothing.
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { blockedWithoutReason } from "../scripts/lib/blocked-control-scan.mjs";
import { AgendaItemsBuilder } from "../src/components/AgendaItemsBuilder.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { CampaignsView } from "../src/views/CampaignsView.jsx";
import { VoiceView } from "../src/views/VoiceView.jsx";

const SCREENS = [
  "src/components/AgendaItemsBuilder.jsx",
  "src/components/WorksiteSurveyReport.jsx",
  "src/features/engagement/StaffEngagement.jsx",
  "src/views/CampaignsView.jsx",
  "src/views/VoiceView.jsx",
];

const KEYS = [
  ["agendaItems.keepOne"], ["agendaItems.maxItems", { max: 20 }], ["engagement.responseUnavailable"],
  ["engagement.pollTopicFirst"], ["engagement.runNeedsSelection"], ["engagement.publishNeedsOptions"],
  ["campaigns.minOptionsReached", { min: 2 }], ["bevoice.writeFirst"],
];

const LANGS = ["en", "es"];

function expectBlocked(button, reason) {
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveAccessibleDescription(expect.stringContaining(reason));
}

function expectOpen(button) {
  expect(button).not.toHaveAttribute("aria-disabled");
  expect(button).toBeEnabled();
}

describe("engagement blocked buttons", () => {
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

  it("keeps a refused Publish's reason visible beside it while the list line covers the resting state", () => {
    // The weekly list states the rule once above it; each row's reason is
    // visually hidden at rest but shows as soon as a press turns it into an alert.
    const selectors = [];
    postcss.parse(readFileSync("src/features/engagement/engagement.css", "utf8"))
      .walkRules((rule) => rule.selectors.forEach((selector) => { if (selector.includes("eng-reasoned--listed")) selectors.push(selector); }));
    expect(selectors).toEqual(['.eng-reasoned--listed > .busy-reason:not([role="alert"])']);
  });

  it.each(LANGS)("agenda items: Remove and Add say what they wait for (%s)", (lang) => {
    const tr = (key, vars) => t(lang, key, vars);
    render(<AgendaItemsBuilder t={tr} agenda="" onAppend={vi.fn()} />);
    fireEvent.click(screen.getByText(tr("agendaItems.title"), { selector: "summary" }));
    const remove = screen.getByRole("button", { name: tr("agendaItems.remove", { number: 1 }) });
    expectBlocked(remove, tr("agendaItems.keepOne"));
    fireEvent.click(remove);
    expect(screen.getByRole("group", { name: tr("agendaItems.item", { number: 1 }) })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(tr("agendaItems.keepOne"));

    const add = screen.getByRole("button", { name: tr("agendaItems.add") });
    expectOpen(add);
    fireEvent.click(add);
    expectOpen(screen.getByRole("button", { name: tr("agendaItems.remove", { number: 1 }) }));
    expect(screen.queryByText(tr("agendaItems.keepOne"))).toBeNull();
    for (let count = 2; count < 20; count += 1) fireEvent.click(add);
    expectBlocked(add, tr("agendaItems.maxItems", { max: 20 }));
    fireEvent.click(add);
    expect(screen.getByRole("button", { name: tr("agendaItems.remove", { number: 20 }) })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: tr("agendaItems.remove", { number: 21 }) })).toBeNull();
  });

  it.each(LANGS)("Be heard: Send says it needs words until something is typed (%s)", (lang) => {
    const suggest = vi.fn();
    render(<LanguageProvider lang={lang}><VoiceView weeklyQuestions={[]} onSuggest={suggest} /></LanguageProvider>);
    const send = screen.getByRole("button", { name: t(lang, "bevoice.send") });
    expectBlocked(send, t(lang, "bevoice.writeFirst"));
    fireEvent.click(send);
    expect(suggest).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: t(lang, "bevoice.composerTitle") }), { target: { value: "Shift swaps" } });
    expectOpen(send);
    expect(screen.queryByText(t(lang, "bevoice.writeFirst"))).toBeNull();
  });

  it.each(LANGS)("campaign options: Remove states the two-option minimum once under the list (%s)", async (lang) => {
    const api = { load: async () => ({ campaigns: [], canManageUnion: true }) };
    render(<LanguageProvider lang={lang}><CampaignsView api={api} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "campaigns.new") }));
    const reason = t(lang, "campaigns.minOptionsReached", { min: 2 });
    const removes = [1, 2].map((count) => screen.getByRole("button", { name: t(lang, "campaigns.removeOption", { count }) }));
    removes.forEach((button) => expectBlocked(button, reason));
    // One visible line for the list; each button keeps its own spoken reason.
    const fieldset = screen.getByRole("group", { name: t(lang, "campaigns.options") });
    expect(within(fieldset).getAllByText(reason).filter((node) => !node.classList.contains("busy-reason"))).toHaveLength(1);
    fireEvent.click(removes[0]);
    expect(screen.getByRole("button", { name: t(lang, "campaigns.removeOption", { count: 2 }) })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: t(lang, "campaigns.addOption") }));
    expectOpen(screen.getByRole("button", { name: t(lang, "campaigns.removeOption", { count: 3 }) }));
    expect(within(fieldset).queryAllByText(reason)).toHaveLength(0);
  });
});
