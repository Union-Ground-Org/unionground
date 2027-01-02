import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { SearchView } from "../src/views/SearchView.jsx";

const notice = (title = "Your committee member changed") => ({
  id: "handoff-notice", kind: "general", copy_key: "member_support.steward_changed",
  title, body: "", created_at: "2026-12-10T20:00:00Z", read_at: null,
});

describe("accepted handoff notice on the website", () => {
  it("reads as one generic line in either language, even after changing language", () => {
    const dialog = (lang, row) => <LanguageProvider lang={lang}><NotificationsDialog notifications={[row]} onReadAll={vi.fn()} onClose={vi.fn()} /></LanguageProvider>;
    const { rerender } = render(dialog("en", notice()));
    expect(screen.getByText("Your committee member changed")).toBeVisible();
    rerender(dialog("es", notice()));
    expect(screen.getByText("Cambió tu miembro del comité")).toBeVisible();
    expect(screen.queryByText("Your committee member changed")).not.toBeInTheDocument();
    rerender(dialog("en", notice("Cambió tu miembro del comité")));
    expect(screen.getByText("Your committee member changed")).toBeVisible();
  });
  it("finds the generic line by either stored or displayed wording", () => {
    render(<LanguageProvider lang="es"><SearchView data={{ notifications: [notice()] }} onOpenResult={vi.fn()} /></LanguageProvider>);
    for (const title of ["Your committee member changed", "Cambió tu miembro del comité"]) {
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: title } });
      expect(screen.getByRole("button", { name: /Cambió tu miembro del comité/ })).toBeVisible();
    }
  });
  it("does not translate authored or mismatched text as a system notice", () => {
    for (const row of [
      { ...notice(), kind: "cases" }, { ...notice(), copy_key: null },
      { ...notice(), title: "Your committee member changed: authored detail" },
      { ...notice(), body: "Authored details" },
    ]) expect(notificationPresentation(row, { lang: "es" })).toEqual({ title: row.title, body: row.body });
  });
});
