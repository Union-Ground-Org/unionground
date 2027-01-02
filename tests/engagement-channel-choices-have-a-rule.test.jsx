// BUG-UNIONGROUND-CHANNEL-POSTING-RULES-ARE-SAVED-BUT-NOT-ENFORCED-20261224
// (#15863): the Channels tab offered Members, Staff only and Read only, a pause
// between posts and approval. The page said "Posting controls updated.", and
// members could still post, because nothing that posts read the choice. A
// choice may stand on that page only with the database rule that reads it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChannelOperations } from "../src/features/engagement/StaffEngagement.jsx";
import { PAGE_EXPLAINERS } from "../src/features/pageExplainers/registry.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { latestFnBody } from "./helpers/migration.js";

// Column of public.chapter_space_controls -> the function that refuses a post
// by it. Name the function here when a choice comes back to the page.
const RULES = { posting_mode: "private.channel_posting_refusal", slow_mode_seconds: null, approvals_required: null };

const unenforced = (source, rules, bodyOf) => Object.keys(rules).filter((column) =>
  source.includes(`p_${column}`) && !(rules[column] && bodyOf(rules[column]).includes(column)));

// The save writes the whole row. What is stored of the two columns no rule reads
// goes back as it was; any other line that names them is a choice.
const STORED = ["    p_slow_mode_seconds: Number(controls.slowModeSeconds) || 0,\n", "    p_approvals_required: Boolean(controls.approvalsRequired),\n"];
const choices = (source) => STORED.reduce((rest, line) => rest.replace(line, ""), source);

const website = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name);
  return entry.isDirectory() ? website(path) : /\.jsx?$/u.test(entry.name) ? [readFileSync(path, "utf8")] : [];
}).join("\n");

const saved = { postingMode: "read_only", slowModeSeconds: 60, approvalsRequired: true };
const channels = [
  { spaceId: "a", name: "General", chapterId: "cedar", chapterName: "Cedar House", ...saved },
  { spaceId: "b", name: "Safety", chapterId: "birch", chapterName: "Birch House", ...saved },
];
const show = (rows, lang) => render(<LanguageProvider lang={lang}><ChannelOperations channels={rows} /></LanguageProvider>);
const CONTROLS = "input, select, textarea, button, [role=switch], [role=checkbox], [role=radio], [contenteditable=true]";

afterEach(cleanup);

describe("the Channels tab offers no rule that nothing enforces", () => {
  it("saves no posting choice anywhere on the website without the rule that reads it", () => {
    const source = website("src");
    for (const line of STORED) expect(source).toContain(line);
    expect(unenforced(choices(source), RULES, latestFnBody)).toEqual([]);
  });

  it("would notice a choice without a rule, and one whose rule does not read it", () => {
    const source = "p_posting_mode: x, p_slow_mode_seconds: y";
    expect(unenforced(choices(source), { ...RULES, posting_mode: null }, latestFnBody)).toEqual(["posting_mode", "slow_mode_seconds"]);
    const rules = { ...RULES, posting_mode: "reads", slow_mode_seconds: "ignores" };
    expect(unenforced(source, rules, (name) => (name === "reads" ? "controls.posting_mode = 'read_only'" : ""))).toEqual(["slow_mode_seconds"]);
  });

  it.each(["en", "es"])("shows the rule of each channel, and nothing to set until the server names the channels of this person (%s)", (lang) => {
    const { container } = show(channels, lang);
    expect(screen.getByRole("heading", { name: "General" })).toBeVisible();
    expect(container.querySelectorAll(CONTROLS)).toHaveLength(0);
    expect(screen.getByText(t(lang, "engagement.channelsToday"))).toBeVisible();
    expect(screen.getAllByText(t(lang, "channelModeration.rule.now", { rule: t(lang, "channelModeration.rule.readOnly") }))).toHaveLength(2);
    // What nothing enforces is not shown as if it held.
    expect(container).not.toHaveTextContent(/60/u);
  });

  it("names the buttons a person will find: My union, Topics, Edit", () => {
    for (const lang of ["en", "es"]) {
      for (const key of ["hub.title", "hub.tab.organize", "hub.edit"]) expect(t(lang, "engagement.channelsToday")).toContain(t(lang, key));
    }
    // The database refuses a post in an archived channel now (#15863).
    expect(t("en", "engagement.channelsToday")).toContain("An archived channel takes no posts.");
  });

  it("keeps the page's own help to what the tab still does", () => {
    const page = PAGE_EXPLAINERS.find((entry) => entry.key === "campaignsEngagementChannels");
    expect(page.tools).toEqual(["channels", "posting"]);
    expect(t("en", "pageExplainer.campaignsEngagementChannels.purpose")).not.toMatch(/how often/iu);
  });
});
