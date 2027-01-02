import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageWorkflowPicker } from "../src/components/MessageWorkflowPicker.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// REQ-UG-MESSAGES-HOME-SECTIONS-WITH-NEWEST-FIRST-SWITCH-20261209
// (#13571): the website's Messages layout setting offers the phone's two
// layouts, Sections (the default) and Newest first, in plain words.
afterEach(cleanup);

describe("Messages layout picker on screen", () => {
  it.each([
    ["en", ["Sections", "Newest first"], "Default"],
    ["es", ["Secciones", "Lo más reciente primero"], "Predeterminado"],
  ])("offers the two layouts with Sections marked as the default in %s", (lang, titles, badge) => {
    const onChange = vi.fn();
    render(<LanguageProvider lang={lang}><MessageWorkflowPicker value="sections" onChange={onChange} /></LanguageProvider>);
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    for (const title of titles) expect(document.body.textContent).toContain(title);
    expect(document.body.textContent).toContain(badge);
    expect(radios[0]).toBeChecked();
    expect(document.body.textContent).not.toMatch(/To-do inbox|Workstream|Keep in mind|Tradeoff/);
  });
});
