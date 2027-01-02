import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SearchView } from "../src/views/SearchView.jsx";

const incoming = {
  id: "incoming", kind: "cases", copy_key: "steward.request.new",
  title: "A worker needs the committee's support",
  body: "A worker just asked for the committee's support. Open the Committee desk to respond.",
  created_at: "2026-12-02T09:00:00Z", read_at: null,
};
const acknowledged = {
  ...incoming, id: "acknowledged", copy_key: "steward.request.acknowledged",
  title: "A committee member is on it",
  body: "A committee member acknowledged your request for backup. Open Learn to see your request.",
};
const spanishIncoming = {
  ...incoming, title: "Un trabajador necesita apoyo del comité",
  body: "Un trabajador acaba de pedir apoyo del comité. Abre el Escritorio del comité para responder.",
};
const spanishAcknowledged = {
  ...acknowledged, title: "Un miembro del comité lo está atendiendo",
  body: "Un miembro del comité confirmó tu solicitud de apoyo. Abre Aprender para ver tu solicitud.",
};

function dialog(lang, notifications) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={notifications} onOpenDestination={vi.fn()}
        onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("web steward backup notice language", () => {
  it.each([
    { lang: "es", storedLang: "en", stored: [{ ...incoming, copy_key: null }, acknowledged], expected: [spanishIncoming, spanishAcknowledged] },
    { lang: "en", storedLang: "es", stored: [spanishIncoming, spanishAcknowledged], expected: [incoming, acknowledged] },
  ])("uses $lang after a language switch for incoming and acknowledged requests", ({ lang, storedLang, stored, expected }) => {
    const { rerender } = render(dialog(storedLang, stored));
    expect(screen.getByText(stored[0].title)).toBeVisible();
    expect(screen.getByText(stored[1].title)).toBeVisible();
    rerender(dialog(lang, stored));

    for (const notice of expected) {
      const row = within(screen.getByText(notice.title).closest("article"));
      expect(row.getByText(notice.body)).toBeVisible();
      expect(row.queryByRole("button")).toBeNull();
    }
  });

  it("keeps authored copy, the wrong key or kind, and the unkeyed acknowledgement", () => {
    const authored = { ...incoming, id: "authored", body: `${incoming.body} Coverage starts after lunch.` };
    render(dialog("es", [
      authored,
      { ...incoming, id: "other-key", copy_key: "case.other" },
      { ...incoming, id: "other-kind", kind: "general", copy_key: null },
      { ...incoming, id: "other-title", title: "Backup for the meeting", copy_key: null },
      { ...acknowledged, id: "unkeyed-acknowledgement", copy_key: null },
      { ...incoming, id: "mixed-pair", copy_key: null, body: spanishIncoming.body },
    ]));
    expect(screen.getByText(authored.body)).toBeVisible();
    expect(screen.getAllByText(incoming.body)).toHaveLength(3);
    expect(screen.getByText(acknowledged.body)).toBeVisible();
    const mixed = screen.getByText(spanishIncoming.body).closest("article");
    expect(within(mixed).getByText(incoming.title)).toBeVisible();
    expect(screen.queryByText(spanishIncoming.title)).not.toBeInTheDocument();
    expect(screen.queryByText(spanishAcknowledged.title)).not.toBeInTheDocument();
  });

  it("shows the Spanish acknowledgement in Search under either title", () => {
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [acknowledged] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: acknowledged.title } });
    expect(screen.getByRole("button", { name: /Un miembro del comité lo está atendiendo/ })).toHaveTextContent(spanishAcknowledged.body);
    fireEvent.change(search, { target: { value: spanishAcknowledged.title } });
    fireEvent.click(screen.getByRole("button", { name: /Un miembro del comité lo está atendiendo/ }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
