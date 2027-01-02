// Ledger 1314: the "All reminders" disclosure sat alone under the
// Messages inbox card, after an empty band, on every filter. It now sits in the inbox list's header, under the
// search and filters, in the classic layout and at the top of the alternate shell's list.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => cleanup());

describe("All reminders sits in the inbox list's header", () => {
  it("renders inside the list header, not after the inbox", async () => {
    const { MessagesView } = await import("../src/views/MessagesView.jsx");
    const { LanguageProvider } = await import("../src/lib/LanguageContext.jsx");
    const reminders = <details className="connected-actions connected-reminders-disclosure"><summary>All reminders</summary></details>;
    render(<LanguageProvider lang="en"><MessagesView desktop data={{ member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] } }}
      messagingApi={{}} onNotice={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()}
      connectedReminders={reminders} /></LanguageProvider>);
    const summary = screen.getByText("All reminders");
    expect(summary.closest(".inbox-head")).not.toBeNull();
    expect(summary.closest(".inbox-panel")).not.toBeNull();
  });

  it("is handed to Messages by the app instead of drawn after it", () => {
    const app = readFileSync(resolve(process.cwd(), "src/App.jsx"), "utf8");
    expect(app).toContain("notificationOpenIntent={notificationOpenIntent} connectedReminders={(() => {");
    expect(app).not.toContain("notificationOpenIntent={notificationOpenIntent} />{(() => {");
  });

  it("keeps reminders alongside search in the alternate list when filters move to the side", async () => {
    const { MessagesView } = await import("../src/views/MessagesView.jsx");
    render(<MessagesView alt desktop data={{ member: { id: "member" }, conversations: [], broadcasts: [] }}
      connectedReminders={<details><summary>All reminders</summary></details>} />);
    const list = screen.getByRole("searchbox").closest(".ug-msg-list");
    expect(list).toContainElement(screen.getByText("All reminders"));
    expect(list).not.toContainElement(screen.getByRole("toolbar", { name: "Filter messages" }));
  });
});
