import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StewardMeetingGuide } from "../src/components/StewardMeetingGuide.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { STEWARD_MEETING_GUIDE } from "../src/lib/stewardMeetingGuide.js";
import { StewardCaseDialog } from "../src/views/StewardView.jsx";

// #14158: the Steward's guide before a meeting.
const guide = { title: "If you are punished for speaking up", description: "This guide is not legal advice.", steps: ["Write down what happened"] };
const show = (lang, props) => render(<LanguageProvider lang={lang}><StewardMeetingGuide item={{ id: "case-1", articles: "Article 7" }} retaliationGuide={guide} {...props} /></LanguageProvider>);

describe("the Steward's meeting guide", () => {
  it.each(["en", "es"])("shows what to ask first, and the rest under Show everything (%s)", (lang) => {
    const words = STEWARD_MEETING_GUIDE[lang];
    show(lang);
    const region = within(screen.getByRole("region", { name: words.title }));
    for (const item of [words.intro, ...words.askItems]) expect(region.getByText(item)).toBeVisible();
    expect(region.getByText(words.hear)).not.toBeVisible();
    expect(region.getByText(words.member)).not.toBeVisible();
    const more = region.getByRole("button", { name: words.more });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    for (const item of [words.hear, words.hearNote, ...words.memberItems]) expect(region.getByText(item)).toBeVisible();
    for (const { said, answer } of words.hearItems) expect(region.getByText(said).closest("li")).toHaveTextContent(`${said} ${answer}`);
    expect(region.getByText(translate(lang, "qaProtection.retaliationLink"))).toBeVisible();
    fireEvent.click(region.getByRole("button", { name: words.less }));
    expect(region.getByText(words.hear)).not.toBeVisible();
    expect(region.queryByRole("textbox")).toBeNull();
  });

  it("has the same parts in both languages", () => {
    const shape = (words) => Object.entries(words).map(([key, value]) => [key, Array.isArray(value) ? value.length : typeof value]);
    expect(shape(STEWARD_MEETING_GUIDE.es)).toEqual(shape(STEWARD_MEETING_GUIDE.en));
  });

  it("is in the Steward's case window", () => {
    const item = { id: "case-1", reference: "GR-1", title: "Overtime", memberName: "Lena Ortiz", step: "Step 1", caseType: "Pay", articles: "Article 12", updates: [], updatesTotal: 0 };
    render(<LanguageProvider lang="en"><StewardCaseDialog item={item} actorId="steward-1" api={{}} onNotice={vi.fn()} onClose={vi.fn()} retaliationGuide={guide} /></LanguageProvider>);
    expect(within(screen.getByRole("region", { name: STEWARD_MEETING_GUIDE.en.title })).getByText(STEWARD_MEETING_GUIDE.en.ask)).toBeVisible();
    // An issue carries no contract article in this edition, even when the row still does.
    expect(screen.queryByText("Article 12")).toBeNull();
  });

});
