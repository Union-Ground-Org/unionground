import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

it("shows one plain line for a newly published action in the reader's language", () => {
  const en = "An action you can join was published";
  const es = "Se publicó una acción en la que puedes participar";
  const dialog = (lang, title, copy_key = "digital_action.published") => (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[{
        id: "action-notice", kind: "general", copy_key, title, body: "", created_at: "2026-12-11T20:00:00Z", read_at: null,
      }]} onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
  const { rerender } = render(dialog("es", en));
  expect(screen.getByText(es)).toBeVisible();
  expect(screen.queryByText(en)).not.toBeInTheDocument();
  rerender(dialog("en", es));
  expect(screen.getByText(en)).toBeVisible();
  rerender(dialog("es", en, null));
  expect(screen.getByText(en)).toBeVisible();
});
