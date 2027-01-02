import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

it("shows one plain line for an official reply in the reader's language", () => {
  const en = "Your question has an official reply";
  const es = "Tu pregunta tiene una respuesta oficial";
  const dialog = (lang, title, copy_key = "member_qa.official_reply") => (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={[{
        id: "qa-notice", kind: "general", copy_key, title, body: "", created_at: "2026-12-11T20:00:00Z", read_at: null,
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
