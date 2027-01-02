import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Assistant } from "../src/components/FloatingControls.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { compassAssistantCatalogue } from "../src/lib/i18n/compassAssistant.js";

function panel({ lang = "en", ...props } = {}) {
  return render(<LanguageProvider lang={lang}><Assistant hat="admin" onClose={vi.fn()} onSend={vi.fn()} {...props} /></LanguageProvider>);
}

describe("Compass website polish #14107", () => {
  it.each(["en", "es"])("keeps quick chat clean and returns with the editable draft (%s)", lang => {
    const question = t(lang, "compass.suggested.member.2");
    const send = vi.fn();
    const close = vi.fn();
    panel({ lang, suggestions: [question], nudges: [{ id: "one", label: "Review", prompt: "Review it" }], onSend: send, onClose: close });
    const button = name => screen.getByRole("button", { name });
    const field = screen.getByRole("textbox", { name: t(lang, "compass.askAria") });
    const quick = () => {
      expect(screen.queryByText(question)).toBeNull();
      expect(screen.queryByText("Review")).toBeNull();
    };
    quick();
    fireEvent.click(button(t(lang, "compass.fullPage")));
    expect(screen.getByRole("dialog", { name: "Union Ground Guide" })).toHaveAttribute("aria-modal", "true");
    fireEvent.click(button(question));
    fireEvent.click(button(t(lang, "compass.quickChat")));
    quick();
    expect(field).toHaveValue(question);
    fireEvent.click(button(t(lang, "compass.fullPage")));
    fireEvent.keyDown(document, { key: "Escape" });
    quick();
    expect(field).toHaveValue(question);
    expect(send).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("offers nothing when no live catalogue was supplied (%s)", lang => {
    panel({ lang });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "compass.fullPage") }));
    expect(screen.queryByRole("group", { name: t(lang, "compass.chipsLabel") })).toBeNull();
  });

  it.each(["en", "es"])("opens with one introduction and one applicable privacy note (%s)", (lang) => {
    panel({ lang });
    expect(screen.getByText(t(lang, "compass.subtitle"))).toBeVisible();
    expect(screen.queryByText(t(lang, "guide.askPrompt"))).not.toBeInTheDocument();
    const note = screen.getByText(t(lang, "guide.aiNotice")).closest(".compass-disclosure-note");
    expect(document.querySelectorAll(".compass-disclosure-note")).toHaveLength(1);
    expect(note).toContainElement(screen.getByText(t(lang, "guide.safetyNotice")));
    expect(note).not.toHaveTextContent(/member account|cuenta de miembro/);
    expect(screen.getAllByText(t(lang, "guide.safetyNotice"))).toHaveLength(1);
    expect(screen.getByRole("link", { name: t(lang, "compass.providerDisclosure") })).toHaveAttribute("href", "/ai-disclosure");
  });

  it.each(["en", "es"])("keeps the privacy note and follow-ups with the answer in the conversation (%s)", (lang) => {
    const asked = "How's org health trending?";
    const other = "How does the union election process work?";
    panel({ lang, suggestions: [asked, other], threads: [{ id: "chat", title: "Health", messages: [
      { id: "q", role: "user", body: asked },
      { id: "a", role: "assistant", body: "An answer with a verified source.", sources: [] },
    ] }] });
    expect(screen.queryByRole("button", { name: other })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t(lang, "compass.fullPage") }));
    const conversation = screen.getByRole("region", { name: t(lang, "guide.conversation") });
    const note = screen.getByText(t(lang, "guide.safetyNotice")).closest(".compass-disclosure-note");
    expect(conversation).toContainElement(note);
    expect(conversation).toContainElement(screen.getByRole("button", { name: other }));
    expect(within(conversation).queryByRole("button", { name: asked })).not.toBeInTheDocument();
    expect(screen.getByText("An answer with a verified source.").compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("stops offering the submitted question while its answer is pending", async () => {
    let finish;
    const question = "How do I file a grievance?";
    panel({ suggestions: [question, "What does overtime mean?"], onSend: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    fireEvent.click(screen.getByRole("button", { name: t("en", "compass.fullPage") }));
    fireEvent.click(screen.getByRole("button", { name: question }));
    fireEvent.click(screen.getByRole("button", { name: t("en", "guide.send") }));
    expect(screen.queryByRole("button", { name: question })).not.toBeInTheDocument();
    expect(screen.getByText(question)).toBeVisible();
    await act(async () => finish(null));
  });

  it.each(["en", "es"])("uses question-neutral wording for a fixed unsourced staff refusal (%s)", (lang) => {
    const original = compassAssistantCatalogue[lang]["compass.noSource.staff"];
    panel({ lang, threads: [{ id: "chat", title: "Health", messages: [
      { id: "q", role: "user", body: "How's org health trending?" },
      { id: "a", role: "assistant", body: original + "\nA retained scope notice.", sources: [] },
    ] }] });
    const answer = document.querySelector(".assistant-message--assistant");
    expect(answer).not.toHaveTextContent(/before advising a member|Antes de orientar a un miembro/);
    expect(answer).toHaveTextContent(t(lang, "compass.noSource.website"));
    expect(answer).toHaveTextContent("A retained scope notice.");
  });

  // #14158: the refusal that names the Steward is not replaced.
  it.each([["en", "Ask your committee member"], ["es", "Pide a tu miembro del comité"]])("keeps the refusal that sends a member to their Steward (%s)", (lang, referral) => {
    const body = compassAssistantCatalogue[lang]["compass.noSource.steward"];
    panel({ lang, threads: [{ id: "chat", title: "Question", messages: [{ id: "a", role: "assistant", body, sources: [] }] }] });
    const answer = document.querySelector(".assistant-message--assistant");
    expect(answer).toHaveTextContent(body);
    expect(answer).toHaveTextContent(referral);
  });

  it("links the documents page under a quoted contract, and no other address", () => {
    const page = "/unions/resources?q=Harbor", body = `See https://example.org/x. Find the document: https://unionground.org${page}`;
    panel({ threads: [{ id: "chat", title: "Contract", messages: [{ id: "a", role: "assistant", body, sources: [{ id: "library:1", title: "Agreement with Harbor Services" }] }] }] });
    const answer = document.querySelector(".assistant-message--assistant");
    expect(answer).toHaveTextContent(body);
    expect(within(answer).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([page]);
  });

  it("preserves a sourced answer even when its text matches a refusal", () => {
    const body = compassAssistantCatalogue.en["compass.noSource.staff"];
    panel({ threads: [{ id: "chat", title: "Source", messages: [{ id: "a", role: "assistant", body, sources: [{ id: "kb:1", title: "Verified guidance" }] }] }] });
    expect(document.querySelector(".assistant-message--assistant")).toHaveTextContent(body);
  });
});
