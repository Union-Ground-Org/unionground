// UX-UG-AUDIT-WEB-MOTION-TRANSITIONS-HOVER-20261207 (#12831), tasks
// area (Fern, steward hat). U07-R2-20: a hovered task card read as flat.
// U05-59: a month change and the Month and Week switch were hard cuts, and the
// two segment pills cross-faded into unreadable blobs. U07-R2-22: folding a
// list group snapped, and the focus ring hugged the small label.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { TrackerStageGroup } from "../src/components/TrackerStageGroup.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { KanbanCalendar } from "../src/views/KanbanCalendar.jsx";

const taskMotion = readFileSync("src/views/taskMotion.css", "utf8");
const stageCss = readFileSync("src/components/trackerStageGroup.css", "utf8");

function Harness(props) {
  const { lang, t } = useLang();
  return <KanbanCalendar {...props} t={t} lang={lang} />;
}

function renderCalendar() {
  const data = structuredClone(fallbackData);
  const { container } = render(<LanguageProvider lang="en">
    <WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
      <Harness tasks={data.tasks} chapterId={data.member.chapterId} onOpenTask={vi.fn()} onUpdate={vi.fn(async () => ({}))} onCreateDate={vi.fn(async () => ({ id: "task-date" }))} liveAnnounce={vi.fn()} />
    </WorkspaceThemeContext.Provider>
  </LanguageProvider>);
  return () => container.querySelector(".kan-cal__weeks");
}

describe("tasks: hover, calendar and fold motion", () => {
  it("fades the whole calendar grid on each new period, and not on its first draw", () => {
    const weeks = renderCalendar();
    expect(weeks()).not.toHaveAttribute("data-period-swap");
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(weeks()).toHaveAttribute("data-period-swap", "a");
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(weeks()).toHaveAttribute("data-period-swap", "b");
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(weeks()).toHaveAttribute("data-period-swap", "a");
    const motion = taskMotion.slice(taskMotion.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(motion).toContain('.kan-cal__weeks[data-period-swap="a"] > .kan-cal__week { animation-name: kan-cal-period-a; }');
    expect(motion).toContain('.kan-cal__weeks[data-period-swap="b"] > .kan-cal__week { animation-name: kan-cal-period-b; }');
  });

  it("switches the Month and Week pills at once instead of cross-fading their colours", () => {
    expect(taskMotion).toMatch(/\.kan-cal__bar button\[aria-pressed\] \{\n {2}transition-property: box-shadow, transform;\n\}/);
  });

  it("gives a hovered or focused Fern task card a brand edge and the pop shadow", () => {
    expect(taskMotion).toContain(".tasks-screen[data-fern-work] .kan-board .kan-col .kan-card:is(:hover, :focus-within):not(.kan-card--ghost) {\n    box-shadow: inset 0 0 0 1px var(--sg-light-brand), var(--sg-shadow-pop);");
    expect(readFileSync("src/views/KanbanCalendar.jsx", "utf8")).toContain('import "./taskMotion.css";');
    expect(readFileSync("src/views/TasksView.jsx", "utf8")).toContain('import { KanbanCalendar } from "./KanbanCalendar.jsx";');
  });

  it("folds a group with motion only after the person has folded it, and rings the whole header", () => {
    const onToggle = vi.fn();
    const { container } = render(<TrackerStageGroup id="stage" name="Backlog" count={2} rows={[1, 2]} collapsed={false} onToggle={onToggle} renderRow={(n) => <li key={n}>Item {n}</li>} />);
    const group = container.querySelector(".sg-tracker-stage");
    expect(group).not.toHaveAttribute("data-fold-motion");
    fireEvent.click(screen.getByRole("button", { name: "Backlog, 2" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(group).toHaveAttribute("data-fold-motion", "true");
    const fold = stageCss.slice(stageCss.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(fold).toMatch(/@supports \(interpolate-size: allow-keywords\) and \(transition-behavior: allow-discrete\)/);
    expect(fold).toMatch(/\.sg-tracker-stage\[data-fold-motion\] > \[id\]\[hidden\] \{ height: 0; opacity: 0; \}/);
    expect(fold).toMatch(/@starting-style \{\n\s*\.sg-tracker-stage\[data-fold-motion\] > \[id\]:not\(\[hidden\]\) \{ height: 0; opacity: 0; \}/);
    expect(stageCss).toContain(".sg-tracker-stage > header:has(> .sg-tracker-stage__toggle:focus-visible) { outline: 3px solid var(--ring);");
  });
});
