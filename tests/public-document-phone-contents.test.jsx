import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { PublicDocumentShell } from "../src/components/PublicDocumentShell.jsx";
import { LegalView } from "../src/views/LegalView.jsx";

// REQ-UG-LOVABLE-PUBLIC-SITE-BATCH-B-PORT-20261103 (WEB-PUB-04, -15,
// -24): on a phone the public document pages open with one closed "On this
// page · N sections" control listing every section; wide screens keep the
// open side index.
function stubWidth(phone) {
  vi.stubGlobal("matchMedia", (query) => ({
    matches: phone && query === "(max-width: 760px)",
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("public document contents", () => {
  it.each([["en", "On this page", "sections"], ["es", "En esta página", "secciones"]])("folds every section into one closed control on a phone (%s)", (lang, label, unit) => {
    stubWidth(true);
    render(<LanguageProvider lang={lang}><LegalView page="privacy" /></LanguageProvider>);
    const contents = document.querySelector("details.public-document-contents");
    expect(contents).not.toBeNull();
    expect(contents.open).toBe(false);
    const links = [...contents.querySelectorAll("nav a")];
    const sections = [...document.querySelectorAll("main.legal-page section[id]")].filter((section) => links.some((link) => link.getAttribute("href") === `#${section.id}`));
    expect(links.length).toBeGreaterThan(3);
    expect(sections.length).toBe(links.length);
    expect(contents.querySelector("summary")).toHaveTextContent(`${label} · ${links.length} ${unit}`);
    expect(screen.getByRole("navigation", { name: label })).toBe(contents.querySelector("nav"));
    expect(document.querySelector("aside.public-document-index")).toBeNull();
    // #12798: the folded contents are the page card's first row, not a box above it.
    expect(document.querySelector("main.legal-page").firstElementChild).toBe(contents);

    contents.open = true;
    fireEvent.click(contents.querySelector("nav"));
    expect(contents.open).toBe(true);
    fireEvent.click(links[1]);
    expect(contents.open).toBe(false);
    expect(document.getElementById(links[1].hash.slice(1))).toHaveAttribute("tabindex", "-1");
  });

  // (standards-index.md, 3.2 rule 6): pages with
  // fewer than five sections omit "On this page" on both desktop and phone.
  it.each([true, false])("omits 'On this page' on pages with fewer than five sections (phone=%s)", (phone) => {
    stubWidth(phone);
    render(<LanguageProvider lang="en"><PublicDocumentShell eyebrow="E" title="T" intro="I" sections={[{ id: "one", heading: "One" }, { id: "two", heading: "Two" }]}><section id="one"><h2>One</h2></section><section id="two"><h2>Two</h2></section></PublicDocumentShell></LanguageProvider>);
    expect(document.querySelector("details.public-document-contents")).toBeNull();
    expect(document.querySelector("aside.public-document-index")).toBeNull();
    expect(document.querySelector(".public-document-layout--no-index")).not.toBeNull();
  });

  it("honors an existing destination Tab stop and handles a missing section", () => {
    stubWidth(true);
    const five = [
      { id: "kept", heading: "Kept" },
      { id: "missing", heading: "Missing" },
      { id: "s3", heading: "Three" },
      { id: "s4", heading: "Four" },
      { id: "s5", heading: "Five" },
    ];
    render(
      <LanguageProvider lang="en">
        <PublicDocumentShell eyebrow="E" title="T" intro="I" sections={five}>
          <section id="kept" tabIndex={0}><h2>Kept</h2></section>
        </PublicDocumentShell>
      </LanguageProvider>,
    );
    const contents = document.querySelector("details.public-document-contents");
    contents.open = true;
    fireEvent.click(screen.getByRole("link", { name: "Kept" }));
    expect(contents.open).toBe(false);
    expect(document.getElementById("kept")).toHaveAttribute("tabindex", "0");
    contents.open = true;
    fireEvent.click(screen.getByRole("link", { name: "Missing" }));
    expect(contents.open).toBe(false);
  });

  it("renders the side index when rendered on the server", () => {
    stubWidth(true);
    const html = renderToStaticMarkup(<LanguageProvider lang="en"><LegalView page="terms" /></LanguageProvider>);
    expect(html).toContain('class="public-document-index"');
    expect(html).not.toContain("public-document-contents");
  });

  // #12798: the list marks the section being read.
  it.each([false, true])("keeps the current section in sync with the contents (phone=%s)", (phone) => {
    stubWidth(phone);
    let report;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback) { report = callback; }
      observe() {}
      disconnect() {}
    });
    const five = [
      { id: "one", heading: "One" },
      { id: "two", heading: "Two" },
      { id: "three", heading: "Three" },
      { id: "four", heading: "Four" },
      { id: "five", heading: "Five" },
    ];
    render(<LanguageProvider lang="en"><PublicDocumentShell eyebrow="E" title="T" intro="I" sections={five}>
      {five.map((s) => <section id={s.id} key={s.id}><h2>{s.heading}</h2></section>)}
    </PublicDocumentShell></LanguageProvider>);
    expect(document.querySelector("[aria-current]")).toBeNull();
    act(() => report([{ target: document.getElementById("two"), isIntersecting: true }]));
    const folded = document.querySelector("details.public-document-contents");
    if (phone) {
      expect(folded.open).toBe(false);
      expect(folded.querySelector("summary")).toHaveTextContent("Two");
      folded.open = true;
    }
    expect(screen.getByRole("link", { name: "Two" })).toHaveAttribute("aria-current", "location");
    act(() => report([{ target: document.getElementById("one"), isIntersecting: true }]));
    expect(screen.getByRole("link", { name: "One" })).toHaveAttribute("aria-current", "location");
    expect(screen.getByRole("link", { name: "Two" })).not.toHaveAttribute("aria-current");
    act(() => report(["one", "two"].map(id => ({ target: document.getElementById(id), isIntersecting: false }))));
    expect(document.querySelector('[aria-current="location"]')).toBeNull();
    if (phone) expect(folded.querySelector("summary")).not.toHaveTextContent("One");
  });

  it("keeps the open side index on a wide screen", () => {
    stubWidth(false);
    render(<LanguageProvider lang="en"><LegalView page="terms" /></LanguageProvider>);
    expect(document.querySelector("details.public-document-contents")).toBeNull();
    expect(document.querySelector("aside.public-document-index nav")).toBe(screen.getByRole("navigation", { name: "On this page" }));
  });
});
