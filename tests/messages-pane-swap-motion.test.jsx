// UX-UG-AUDIT-WEB-MOTION-TRANSITIONS-HOVER-20261207 (#12831), messages
// area. U09-156 (Fern): opening another conversation swapped the reading pane
// in one frame and the selected row's tint snapped. U09-R2-35 (Union green):
// pressing a filter chip turned its count pill into a dark blob for a frame,
// because the pill's fill changed at once while its digits inherited the
// button's colour mid-transition.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessagesView } from "../src/views/MessagesView.jsx";

function makeData() {
  return {
    member: { id: "member-1" },
    conversations: [{
      id: "conv-1",
      counterpartRole: "steward",
      sender: "Chapter steward",
      initials: "CS",
      preview: "Now the employer owes a written Step 2 answer.",
      dateLabel: "Jul 12",
      unread: 0,
      messages: [{ id: "m1", sender_kind: "steward", sender_name: "Chapter steward", body: "Now the employer owes a written Step 2 answer.", created_at: "2026-07-12T10:00:00.000Z", read_at: "2026-07-12T11:00:00.000Z" }],
    }],
    broadcasts: [{ id: "b-1", title: "July chapter meeting", sender: "Local 12", body: "Thursday 6pm at the hall.", unread: false, publishedAt: "2026-07-10T18:00:00.000Z" }],
    product: { spaces: [], documents: [] },
  };
}

function renderDesktop() {
  render(<MessagesView data={makeData()} desktop onSendMessage={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} />);
}

const pane = () => screen.getByRole("region", { name: "Message detail" });
const openConversation = () => fireEvent.click(screen.getByText("Now the employer owes a written Step 2 answer.", { selector: ".inbox-row__preview" }));
const openBroadcast = () => fireEvent.click(screen.getByText("July chapter meeting", { selector: ".inbox-row__name" }));

describe("messages: reading pane and filter chip motion", () => {
  it("restarts the pane fade each time a different item opens, without remounting the pane", () => {
    renderDesktop();
    const first = pane();
    expect(first).not.toHaveAttribute("data-pane-swap");
    openConversation();
    expect(pane()).toHaveAttribute("data-pane-swap", "a");
    openBroadcast();
    expect(pane()).toHaveAttribute("data-pane-swap", "b");
    openConversation();
    expect(pane()).toHaveAttribute("data-pane-swap", "a");
    expect(pane()).toBe(first);
  });

  it("fades the pane's contents behind no-preference, with two keyframes so the fade restarts", () => {
    const css = readFileSync("src/views/fern-inbox.css", "utf8");
    const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference) {\n  .inbox-detail[data-pane-swap]"));
    const children = ":is(.inbox-detail__head, .inbox-detail__body, .inbox-detail__broadcast)";
    expect(motion).toContain(`.inbox-detail[data-pane-swap] > ${children} { animation: var(--sg-motion-duration-base)`);
    expect(motion).toContain(`.inbox-detail[data-pane-swap="a"] > ${children} { animation-name: inbox-pane-swap-a; }`);
    expect(motion).toContain(`.inbox-detail[data-pane-swap="b"] > ${children} { animation-name: inbox-pane-swap-b; }`);
    expect(css).toMatch(/@keyframes inbox-pane-swap-a \{ from \{ opacity: 0; \} \}/);
    expect(css).toMatch(/@keyframes inbox-pane-swap-b \{ from \{ opacity: 0; \} \}/);
    expect(css).toMatch(/\.fern-inbox \.inbox-row \{\n[^}]*transition: background-color var\(--sg-motion-duration-default\)/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n {2}\.fern-inbox :is\([^)]*button\.inbox-row\) \{ transition: none; \}/);
  });

  it("paints a pressed chip's count in the pressed text colour at once instead of inheriting it", () => {
    const styles = readFileSync("src/styles.css", "utf8");
    expect(styles).toContain('.inbox-filters button[aria-pressed="true"] b { border: 1px solid currentColor; background: var(--primary); color: var(--primary-foreground); }');
  });
});
