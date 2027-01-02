import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";

describe.each([
  ["en", "Contacts", "request", "requests", "More in Messages", "contact request", "contact requests"],
  ["es", "Contactos", "solicitud", "solicitudes", "Más en Mensajes", "solicitud de contacto", "solicitudes de contacto"],
])("Contacts label in name (%s)", (lang, label, one, many, more, oneMore, manyMore) => {
  it.each([0, 1, 12].flatMap((count) => [false, true].map((desktop) => ({ count, desktop }))))(
    "says how many requests wait ($count waiting, desktop=$desktop)",
    ({ count, desktop }) => {
      render(
        <LanguageProvider lang={lang}>
          <MessagesView
            desktop={desktop}
            data={{
              member: { id: "tamarack-member" }, conversations: [], broadcasts: [],
              product: { spaces: [], documents: [] },
              peerContact: {
                available: true, code: "UG-ABCD-1234", canRequest: false,
                incoming: Array.from({ length: count }, (_, index) => ({ id: `request-${index}`, requesterName: "Tamarack member" })),
                outgoing: [], conversations: [],
              },
            }}
            onSendMessage={vi.fn()}
            onReadConversation={vi.fn()}
            onReadBroadcast={vi.fn()}
            onOpenTopics={vi.fn()}
            peerContactApi={{ request: vi.fn(), respond: vi.fn(), send: vi.fn() }}
          />
        </LanguageProvider>,
      );
      if (!desktop) {
        // Phone width: Contacts waits behind More, which still counts requests.
        expect(screen.queryByRole("button", { name: new RegExp(`^${label}`) })).toBeNull();
        const toggle = screen.getByRole("button", { name: count ? `${more}, ${count} ${count === 1 ? oneMore : manyMore}` : more });
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute("aria-expanded", "true");
      }
      const button = screen.getByRole("button", { name: new RegExp(`^${label}`) });
      const visibleLabel = button.textContent;
      expect(visibleLabel).toBe(count ? `${label}, ${count} ${count === 1 ? one : many}` : label);
      expect(button).toHaveAccessibleName(visibleLabel);
      fireEvent.click(button);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    },
  );
});
