import { fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { qaText } from "../src/features/qa/copy.js";
import { voiceStrings as voiceEnglish } from "../src/lib/i18n/locales/en/voice.js";
import { voiceStrings as voiceSpanish } from "../src/lib/i18n/locales/es/voice.js";
import { MemberQaForum } from "../src/features/qa/MemberQaForum.jsx";
import { RightsView } from "../src/views/RightsView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { QA_RETALIATION_GUIDE_ID, QA_RETALIATION_GUIDE_NATIVE_ROUTE, qaRetaliationGuideOpener } from "../src/features/qa/index.js";

// #14158, box "Member questions (A5, A6)": before a member posts, under the who-reads
// line, the rights guide's "not legal advice" line and a link to its own
// words on retaliation, only where those guides show (United States
// organizations). A staff member's official reply carries neither.

const member = { userId: "author", organizationId: "org", chapterId: "chapter", organizationStatus: "active", membershipStatus: "active", mfaSatisfied: true, organizationRoles: [], chapterRoles: [] };
const officer = { ...member, userId: "officer", chapterRoles: ["steward"] };
const question = { id: "question", title: "Holiday overtime question", body: "When is the overtime paid?", organizationId: "org", chapterId: "chapter", status: "open", createdAt: "2026-12-10T10:00:00Z", replies: [] };
const usRights = { bundledLessonsUnavailable: false, lessonRecords: [{ id: "weingarten", label: "Weingarten" }, { id: QA_RETALIATION_GUIDE_ID, label: "Retaliation" }] };

const LINK = "Read what the rights guide says about retaliation";
const NOTE = "The rights guide is general information, not legal advice.";
const protectionCopy = { en: voiceEnglish, es: voiceSpanish };

describe("the retaliation guide link in Member questions (#14158, A5)", () => {
  it("opens the rights guide's retaliation guide by its label, and only where the member's rights guide holds it", () => {
    const openRights = vi.fn();
    qaRetaliationGuideOpener(usRights, openRights)();
    expect(openRights).toHaveBeenCalledWith({ view: "rights", path: "/m/rights", lessonLabel: "Retaliation" });

    // Outside the United States the built-in guides, this one included, do not exist.
    expect(qaRetaliationGuideOpener({ bundledLessonsUnavailable: true, lessons: [], lessonRecords: [] }, openRights)).toBeNull();
    // A US guide list that does not (yet) hold the guide offers no dead link.
    expect(qaRetaliationGuideOpener({ bundledLessonsUnavailable: false, lessonRecords: [{ id: "weingarten", label: "Weingarten" }] }, openRights)).toBeNull();
    expect(qaRetaliationGuideOpener({ ...usRights, bundledLessonsUnavailable: true }, openRights)).toBeNull();
    expect(qaRetaliationGuideOpener(null, openRights)).toBeNull();
    expect(qaRetaliationGuideOpener(usRights, null)).toBeNull();
    expect(QA_RETALIATION_GUIDE_NATIVE_ROUTE).toBe("/feature/rights?source=rights%3Aretaliation");
  });

  it.each(["en", "es"])("puts the not-legal-advice line and the link under the who-reads line on the Ask form (%s)", (lang) => {
    const open = vi.fn();
    render(<MemberQaForum lang={lang} actor={member} onAsk={vi.fn()} onOpenRetaliationGuide={open} />);
    fireEvent.click(screen.getByRole("button", { name: qaText(lang, "askTitle") }));
    const form = screen.getByRole("heading", { name: qaText(lang, "askTitle") }).closest("form");
    const audience = form.querySelector("#qa-body-audience");
    const protection = form.querySelector("[data-qa-protection]");
    expect(audience.compareDocumentPosition(protection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const note = within(protection).getByText(protectionCopy[lang]["qaProtection.notLegalAdvice"]);
    const link = within(protection).getByRole("link", { name: protectionCopy[lang]["qaProtection.retaliationLink"] });
    expect(note.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link).toHaveAttribute("href", "/m/rights");
    fireEvent.click(link);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each(["en", "es"])("opens the linked lesson with its own progress in the rights reader (%s)", (lang) => {
    const steps = lang === "es" ? ["Anota lo que pasó", "Guarda copias"] : ["Write down what happened", "Keep copies"];
    const records = usRights.lessonRecords.map((item, index) => ({
      ...item, title: item.label, description: item.label, script: "Script", steps, completedSteps: index ? [0] : [],
    }));
    const rights = { ...usRights, selected: "Weingarten", lessonRecords: records };
    const save = vi.fn().mockResolvedValue(undefined);
    const open = qaRetaliationGuideOpener(rights, (focus) => {
      render(<LanguageProvider lang={lang}><RightsView desktop data={{ rights }} focus={focus} onSaveProgress={save} /></LanguageProvider>);
    });
    render(<MemberQaForum lang={lang} actor={member} onAsk={vi.fn()} onOpenRetaliationGuide={open} />);
    fireEvent.click(screen.getByRole("button", { name: qaText(lang, "askTitle") }));
    fireEvent.click(screen.getByRole("link", { name: protectionCopy[lang]["qaProtection.retaliationLink"] }));
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: steps[1] }));
    expect(save).toHaveBeenCalledWith("retaliation", [0, 1]);
  });

  it("shows nothing about it where the organization has no such guide", () => {
    render(<MemberQaForum actor={member} onAsk={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask a question" }));
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: LINK })).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("is on the asker's follow-up form and not on a steward's official reply (%s)", (lang) => {
    const mine = { ...question, authoredByMe: true };
    const open = vi.fn();
    const { rerender } = render(<MemberQaForum lang={lang} actor={member} selectedQuestion={mine} onFollowUp={vi.fn()} onOpenRetaliationGuide={open} />);
    expect(screen.getByText(protectionCopy[lang]["qaProtection.notLegalAdvice"])).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: protectionCopy[lang]["qaProtection.retaliationLink"] }));
    expect(open).toHaveBeenCalledTimes(1);

    rerender(<MemberQaForum actor={officer} selectedQuestion={question} onOfficialReply={vi.fn()} onOpenRetaliationGuide={open} />);
    expect(screen.getByLabelText("Post official reply")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: LINK })).not.toBeInTheDocument();
  });

  it("is wired from the website's member data and the apps' organization country", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain('onOpenRetaliationGuide={qaRetaliationGuideOpener(guideRights, (focus) => navigate("rights", "/m/rights", focus))}');
    const feature = readFileSync("apps/mobile/src/features/mi1/Mi1QaFeatureScreen.tsx", "utf8");
    expect(feature).toContain("const openRetaliationGuide = regionalFormats?.country === 'US'");
    expect(feature).toContain("router.push(QA_RETALIATION_GUIDE_NATIVE_ROUTE as never)");
  });
});
