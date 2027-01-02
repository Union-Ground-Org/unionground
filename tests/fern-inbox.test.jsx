import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

const memberId = "fern-member";
const steward = {
  id: "steward-thread", sender: "Sam Rivera", initials: "SR", counterpartRole: "steward",
  preview: "I found the updated handbook.", dateLabel: "Jul 20", unread: 1,
  messages: [
    { id: "m1", body: "Where is the handbook?", sender_kind: "member", sender_id: memberId, created_at: "2026-07-19T18:00:00Z" },
    { id: "m2", body: "I found the updated handbook.", sender_kind: "steward", sender_name: "Sam Rivera", read_at: null, created_at: "2026-07-20T18:00:00Z" },
  ],
};
const broadcast = {
  id: "notice-1", title: "Saturday meeting", body: "The meeting moved to 10.", sender: "Campaign office",
  unread: false, publishedAt: "2026-07-18T18:00:00Z",
};

function renderInbox({ alt = false, theme = "union-ground", staffAccess = false } = {}) {
  const onReadConversation = vi.fn().mockResolvedValue(null);
  const view = render(
    <WorkspaceThemeContext.Provider value={theme}>
      <MessagesView
        alt={alt}
        desktop
        staffAccess={staffAccess}
        visitorMessageWorkflow={["people-spaces-work", vi.fn()]}
        data={{ member: { id: memberId }, conversations: [steward], broadcasts: [broadcast] }}
        onReadConversation={onReadConversation}
        onReadBroadcast={vi.fn().mockResolvedValue(null)}
        onSendMessage={vi.fn()}
      />
    </WorkspaceThemeContext.Provider>,
  );
  return { ...view, onReadConversation };
}

afterEach(() => {
  clearDeviceParityState();
  window.history.replaceState({}, "", "/");
});

it.each([false, true])("opens the actual unread conversation from the Fern inbox (alternate: %s)", async (alt) => {
  const { onReadConversation } = renderInbox({ alt });
  const filters = screen.getByRole("toolbar", { name: "Filter messages" });
  expect(filters).toBeInTheDocument();
  expect(onReadConversation).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Expand Guide briefing/ })).not.toBeInTheDocument();
  const unread = within(filters).getByRole("button", { name: "Unread" });
  expect(unread.querySelector("b")).toHaveTextContent("1");
  fireEvent.click(unread);
  expect(unread).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("button", { name: /Saturday meeting/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Sam Rivera.*Private conversation/ }));

  const thread = await screen.findByRole("region", { name: alt ? "Sam Rivera" : "Message detail" });
  expect(within(thread).getByText("Where is the handbook?")).toBeVisible();
  expect(within(thread).getByText("I found the updated handbook.")).toBeVisible();
  expect(within(thread).getByRole("button", { name: "Send" })).toBeEnabled();
  await waitFor(() => expect(onReadConversation).toHaveBeenCalledWith(steward.id));
  if (alt) {
    const details = within(thread).getByRole("button", { name: "Details" });
    fireEvent.click(details);
    expect(details).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(details).toHaveAttribute("aria-expanded", "false");
    expect(details).toHaveFocus();
  }
});

it("keeps the staff inbox heading and authorized briefing", () => {
  renderInbox({ staffAccess: true });
  expect(screen.getByRole("heading", { name: "Messages", level: 1 })).toBeVisible();
  const briefing = screen.getByRole("button", { name: /Expand Guide briefing/ });
  fireEvent.click(briefing);
  expect(briefing).toHaveAttribute("aria-expanded", "true");
});

// #12758 area 5: Proxy (Union green) takes the Fern inbox, filters included.
it("gives Union green the Fern inbox and its filter row", () => {
  const { container } = renderInbox({ theme: "union-ground" });
  const filters = screen.getByRole("toolbar", { name: "Filter messages" });
  expect(container.querySelector(".fern-inbox")).toBeInTheDocument();
  expect(filters.closest(".fern-inbox")).toBeInTheDocument();
});

// UX-UNIONGROUND-AUDIT-WEB-CONTENT-CUT-OFF-MORE-PAGES-20261208 (#13072, area
// "member messages", finding U09-133): the Fern inbox row cut a thread title
// at about 120 px ("Training access · ...") while the full date kept its
// width. The title keeps a 12rem basis in the wrapping top line, so a long date
// moves under it. Measured in a browser (member, /m/messages, 342 px
// rows): titles were 124-133 px and "Rosa Boateng · Steward" was cut; now
// each title has 270 px and shows whole, with the date on the line below.
describe("the Fern inbox row's title", () => {
  it("keeps its width ahead of the date", async () => {
    const { readFileSync } = await import("node:fs");
    const sheet = readFileSync("src/views/fern-inbox.css", "utf8");
    expect(sheet).toMatch(/\.fern-inbox :is\(\.inbox-row__top, \.ug-mi-top\) \{ flex-wrap: wrap;/u);
    expect(sheet).toMatch(/\.fern-inbox :is\(\.inbox-row__name, \.ug-mi-top b\) \{[^}]*flex: 1 1 12rem;/u);
  });
});

it.each([false, true])("fits Details to the available space without losing a reply (alt: %s)", async (alt) => {
  let measure;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback) { this.callback = callback; }
    observe(node) {
      if (node.matches(".message-panes")) measure = (width) => {
        Object.defineProperty(node, "clientWidth", { configurable: true, value: width });
        this.callback();
      };
    }
    disconnect() {}
  });
  try {
    renderInbox({ alt });
    act(() => measure(1240));
    fireEvent.click(screen.getByRole("button", { name: /Sam Rivera.*Private conversation/ }));
    const toggle = screen.getByRole("button", { name: "Details" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const box = screen.getByPlaceholderText("Write a message…");
    fireEvent.change(box, { target: { value: "Keep this draft" } });
    const reply = () => fireEvent.click(within(screen.getByRole("complementary", { name: "About this conversation" })).getByRole("button", { name: "Reply" }));
    reply();
    expect(box).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const divider = screen.getByRole("separator", { name: "Resize conversation list" });
    fireEvent.keyDown(divider, { key: "End" });
    expect(divider.getAttribute("aria-valuenow")).toBe(divider.getAttribute("aria-valuemax"));
    fireEvent.click(screen.getByRole("button", { name: "Close details" }));
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    act(() => measure(910));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Close details" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    reply();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(box).toHaveFocus();
    act(() => measure(1240));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByPlaceholderText("Write a message…")).toBe(box);
    expect(box).toHaveValue("Keep this draft");
  } finally {
    vi.unstubAllGlobals();
  }
});
