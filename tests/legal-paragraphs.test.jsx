// #12789 (rule 10 of the inner-page look rules): long legal bodies are shown
// as several paragraphs, without changing a word of the published text.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { catalogue } from "../src/lib/i18n.js";
import { LegalParagraphs, legalParagraphs } from "../src/components/LegalParagraphs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { LegalView } from "../src/views/LegalView.jsx";

const bodies = (lang) => Object.entries(catalogue[lang]).filter(([key, value]) => /^legal\./.test(key) && key.endsWith(".body") && typeof value === "string");

describe("legal paragraphs", () => {
  it.each(["en", "es"])("keeps every %s legal body word for word, only adding paragraph breaks at sentence ends", (lang) => {
    let split = 0;
    for (const [key, value] of bodies(lang)) {
      const parts = legalParagraphs(value);
      expect(parts.join(" "), key).toBe(value);
      for (const part of parts) {
        expect(part, key).toBe(part.trim());
        expect(part.length, key).toBeGreaterThan(0);
      }
      for (const part of parts.slice(0, -1)) expect(part, key).toMatch(/[.!?]["”’)]?$/);
      if (parts.length > 1) split += 1;
    }
    expect(split).toBeGreaterThan(3);
  });

  it("leaves a short body as one paragraph and never splits after an abbreviation", () => {
    expect(legalParagraphs("One sentence. Two sentences.")).toEqual(["One sentence. Two sentences."]);
    const long = `${"Union Ground keeps a record of it. ".repeat(12)}Data stays in the U.S. Data leaves the EE. UU. only by request. It follows Cal. Civ. Code section 1798. Final sentence here for the tail of the body.`;
    const parts = legalParagraphs(long);
    expect(parts.join(" ")).toBe(long);
    for (const part of parts) expect(part).not.toMatch(/^(Data leaves|UU\.|Civ\.|Code section)/);
    expect(parts.length).toBeGreaterThan(1);
  });

  it.each(["en", "es"])("renders the AI disclosure's long section as several paragraphs with the same text in %s", (lang) => {
    const html = renderToStaticMarkup(<LanguageProvider lang={lang}><LegalView page="aiDisclosure" /></LanguageProvider>);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const body = catalogue[lang]["legal.aiDisclosure.sent.body"];
    const section = [...doc.querySelectorAll("section")].find((node) => [...node.querySelectorAll(":scope > :is(p.legal-paragraph, ul, ol)")].map((part) => part.textContent).join("") === body);
    expect(section, "section holding legal.aiDisclosure.sent.body").toBeTruthy();
    expect(section.querySelectorAll("p.legal-paragraph").length).toBeGreaterThan(1);
  });
});

describe("structured legal copy", () => {
  function read(text) {
    const html = renderToStaticMarkup(<LegalParagraphs text={text} />);
    const { body } = new DOMParser().parseFromString(html, "text/html");
    expect(body.textContent).toBe(text);
    return body;
  }

  it.each([
    ["Choices", "Email", "Visit", "Next"],
    ["Opciones", "Escribe a", "Visita", "Después"],
  ])("reads %s in source order, preserving grouped lists and links", (title, email, visit, next) => {
    const doc = read(title + ":\n• " + email + " support@unionground.org.\n• " + visit + " /contact.\n\n- ?sg_analytics=off\n- ?sg_analytics=on\n\n" + next + ".");
    expect([...doc.children].map(node => node.tagName)).toEqual(["P", "UL", "UL", "P"]);
    expect([...doc.querySelectorAll("ul")].map(list => list.children.length)).toEqual([2, 2]);
    // The list already tells a screen reader that this is an item.
    expect([...doc.querySelectorAll("ul .legal-list__marker")].every(node => node.getAttribute("aria-hidden") === "true")).toBe(true);
    expect([...doc.querySelectorAll("li a")].map(a => a.getAttribute("href"))).toEqual(["mailto:support@unionground.org", "/contact"]);
    expect([...doc.querySelectorAll("code")].map(node => node.textContent)).toEqual(["?sg_analytics=off", "?sg_analytics=on"]);
  });

  it.each(["“Subject”", "«Asunto»"])("keeps the literal %s and the following instruction inside their step", (literal) => {
    const doc = read("1. /privacy\n2. Email:\n" + literal + "\nsupport@unionground.org\n3. /terms\n\n2026. No. 3.1\nNext.");
    const steps = doc.querySelectorAll("ol > li");
    expect(steps).toHaveLength(3);
    expect(steps[1].querySelector(".legal-list__marker").hasAttribute("aria-hidden")).toBe(false);
    expect(steps[1].querySelector("code").textContent).toBe(literal);
    expect(steps[1].querySelector("a").getAttribute("href")).toBe("mailto:support@unionground.org");
    expect([...doc.querySelectorAll("p")].map(p => p.textContent.trim())).toEqual(["2026. No. 3.1", "Next."]);
  });

  it("leaves a quotation that opens a sentence as text", () => {
    const doc = read("- “Example” is a word.\n- “Example”");
    expect([...doc.querySelectorAll("li")].map(item => item.querySelectorAll("code").length)).toEqual([0, 1]);
  });

  it("does not parse inline hyphens, decimals, dates or untrusted markup as structure", () => {
    const doc = read("2026-12-22: 1.2.3 • re-use - unchanged. <script>text</script>\n\n-5 and/or /admin");
    expect(doc.querySelector("script, li, a")).toBeNull();
    expect(doc.children).toHaveLength(2);
  });

  it("keeps a long item together while separating its paragraphs", () => {
    const doc = read("- " + "This is one sentence. ".repeat(30) + "See /privacy.\n- End.");
    expect(doc.querySelectorAll("li")).toHaveLength(2);
    expect(doc.querySelectorAll("li:first-child .legal-list__line").length).toBeGreaterThan(1);
    expect(doc.querySelector("li:first-child a").getAttribute("href")).toBe("/privacy");
  });
});
