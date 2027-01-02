// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const member = { id: "staff", initials: "TS", chapterId: "a", organizationId: "org" };
const item = {
  id: "case-a", reference: "GR-1", subjectUserId: "person", memberName: "Issue Worker",
  title: "Weekend staffing", step: "Step 1", status: "active", updates: [],
};
const desk = (row) => ({
  cases: [row], caseload: [row], queue: [], threads: [], broadcasts: [], formsInbox: [],
  formTemplateVersions: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 },
});

describe.each(["Coordinator", "Steward"])("%s bulk status", (role) => {
  const coordinator = role === "Coordinator";
  const View = coordinator ? CoordinatorView : StewardView;

  it.each(["en", "es"])("explains a shared demo status refusal in %s and keeps the selection", async (lang) => {
    const live = { loadDesk: vi.fn(async () => desk(item)), bulkUpdateCases: vi.fn() };
    const api = caseDeskPracticeWrites(live);
    const { container } = render(<LanguageProvider lang={lang}><View data={{ member }} api={api} /></LanguageProvider>);
    const label = t(lang, "caseBulk.selectCase", { reference: item.reference });
    fireEvent.click(await screen.findByLabelText(label));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "caseBulk.setStatus") }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "caseBulk.applyToCount", { count: 1 }) }));

    const alert = await within(container.querySelector(".case-bulk")).findByRole("alert");
    expect(live.bulkUpdateCases).not.toHaveBeenCalled();
    expect(live.loadDesk).toHaveBeenCalledOnce();
    expect(screen.getByLabelText(label)).toBeChecked();
    expect(alert.textContent).toBe(t(lang, "rpcError.sharedDemoPracticeOnly"));
  });

  async function submit() {
    const write = Promise.withResolvers();
    const loadDesk = vi.fn(async () => desk(item));
    const loadKpis = vi.fn(async () => ({ kpis: { openCases: 42, dueThisWeek: 27, inArbitration: 26, byStep: [] } }));
    const bulkUpdateCases = vi.fn(() => write.promise);
    const api = { loadDesk, loadKpis, bulkUpdateCases };
    const page = (methods) => <LanguageProvider lang="en">
      <View data={{ member }} api={methods} />
    </LanguageProvider>;
    const view = render(page(api));
    fireEvent.click(await screen.findByLabelText("Select issue GR-1"));
    fireEvent.click(await screen.findByText("Set status"));
    fireEvent.click(screen.getByText("Apply to 1"));
    expect(bulkUpdateCases).toHaveBeenCalledExactlyOnceWith(["case-a"], "active", { status: "resolved" });
    fireEvent.click(screen.getByText("Board"));
    expect(await screen.findByText("Weekend staffing", { selector: ".case-board-card__open strong" })).toBeVisible();
    expect(screen.queryByText("Set status")).toBeNull();
    if (coordinator) expect(screen.getByText(/42 open in your queue/)).toBeVisible();
    return {
      write, loadDesk, loadKpis, unmount: view.unmount,
      async restoreAccess() {
        await act(async () => view.rerender(page({ ...api, bulkUpdateCases: undefined })));
        await act(async () => view.rerender(page(api)));
      },
    };
  }
});
