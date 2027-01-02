import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { RightsView } from "../src/views/RightsView.jsx";

// #14158 (A5): before a member asks for a Steward from a rights guide, the
// request says who will see it, then links to the guide's own words on
// retaliation. The link only moves the reader: it saves no step, sends nothing.
const meeting = {
  id: "weingarten", label: "Weingarten", title: "Meeting guide", description: "Read before the meeting.",
  steps: ["Ask who will attend"], completedSteps: [], script: "I need representation.",
};
const retaliation = {
  ...meeting, id: "retaliation", label: "Retaliation", title: "If you are punished for speaking up",
  description: "Retaliation is harmful action. This guide is not legal advice.", steps: ["Write down what happened"],
};

const LAYOUTS = {
  "default desktop": { theme: IDENTITY_WORKSPACE_THEME, desktop: true, intro: true },
  "default phone guide": { theme: IDENTITY_WORKSPACE_THEME, detail: true },
  "default alternate overview": { theme: IDENTITY_WORKSPACE_THEME, alt: true, intro: true },
  "default alternate guide": { theme: IDENTITY_WORKSPACE_THEME, alt: true, detail: true },
  "plain desktop": { desktop: true, intro: true },
  "plain phone guide": { detail: true },
  "plain alternate overview": { alt: true, intro: true },
  "plain alternate guide": { alt: true, detail: true },
};
const CASES = Object.keys(LAYOUTS).flatMap((layout) => ["en", "es"].map((lang) => [layout, lang]));

function show(layoutName, lang, { lessonRecords = [meeting, retaliation], open = meeting, ...props } = {}) {
  const layout = LAYOUTS[layoutName];
  const send = vi.fn().mockResolvedValue(undefined);
  const save = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <WorkspaceThemeContext.Provider value={layout.theme ?? null}>
      <LanguageProvider lang={lang}>
        <RightsView data={{ rights: { bundledLessonsUnavailable: false, selected: open.label, lessonRecords } }}
          desktop={Boolean(layout.desktop)} alt={Boolean(layout.alt)} focus={layout.detail ? { lessonLabel: open.label } : null}
          stewardPresence="named" onRequestSteward={send} onSaveProgress={save} {...props} />
      </LanguageProvider>
    </WorkspaceThemeContext.Provider>,
  );
  return { ...view, send, save, layout, t: (key) => translate(lang, key) };
}
const link = (t) => screen.queryByRole("link", { name: t("qaProtection.retaliationLink") });
const before = (first, second) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("the retaliation guide link beside Request a Steward (#14158, A5)", () => {
  it.each(CASES)("comes after who will see the request and before the button: %s, %s", (name, lang) => {
    const { t, send, save, layout, container } = show(name, lang);
    const guide = link(t);
    const button = screen.getByRole("button", { name: t("learn.request") });
    const who = [...container.querySelectorAll("p, span")]
      .find((node) => node.childElementCount <= 1 && node.textContent.includes(t("learn.requestWhoSees")));
    expect(before(who, guide)).toBe(true);
    expect(before(guide, button)).toBe(true);
    // One "not legal advice" line: the list's introduction, or this note.
    const lines = [t("altHelpPages.rightsLede"), t("qaProtection.notLegalAdvice")]
      .map((line) => container.textContent.split(line).length - 1);
    expect(lines).toEqual(layout.intro ? [1, 0] : [0, 1]);

    fireEvent.click(guide);
    expect(screen.queryByText(meeting.steps[0])).toBeNull();
    expect(screen.getAllByText(retaliation.steps[0]).length).toBeGreaterThan(0);
    // The guide never links to itself, and its request stays available.
    expect(link(t)).toBeNull();
    expect(screen.getByRole("button", { name: t("learn.request") })).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it.each(["default desktop", "default phone guide", "default alternate guide"])("moves focus to the opened guide: %s", (name) => {
    const { t } = show(name, "en");
    fireEvent.click(link(t));
    expect(screen.getAllByRole("heading", { name: retaliation.title })).toContain(document.activeElement);
  });

  const request = (fields) => [{ id: "req-1", lesson_id: meeting.id, created_at: "2026-12-20T10:00:00Z", ...fields }];
  it.each(Object.keys(LAYOUTS))("stays with a request that can be sent again after reaching nobody: %s", (name) => {
    const { t } = show(name, "en", { stewardRequests: request({ status: "requested", stewards_notified: 0 }) });
    expect(link(t)).toBeInTheDocument();
  });

  it.each(Object.keys(LAYOUTS))("shows nothing beside an open request, without a Steward to ask, or without the guide: %s", (name) => {
    for (const options of [
      { stewardRequests: request({ status: "requested", stewards_notified: 1 }) },
      { stewardRequests: request({ status: "acknowledged" }) },
      { stewardPresence: "none" },
      { stewardPresence: "paused" },
      { lessonRecords: [meeting] },
    ]) {
      const { t, unmount } = show(name, "en", options);
      expect(link(t), JSON.stringify(options)).toBeNull();
      unmount();
    }
  });

  it("shows nothing where the organization is outside the United States", () => {
    const { container } = render(
      <LanguageProvider lang="en">
        <RightsView data={{ rights: { bundledLessonsUnavailable: true, lessonRecords: [] } }} desktop stewardPresence="named"
          onRequestSteward={vi.fn()} onSaveProgress={vi.fn()} />
      </LanguageProvider>,
    );
    expect(container.textContent).not.toMatch(/retaliation/i);
  });
});
