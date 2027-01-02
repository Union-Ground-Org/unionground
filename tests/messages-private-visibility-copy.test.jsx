// BUG-UG-PRIVATE-CONVERSATION-VISIBILITY-UNSTATED-20261006: a member
// read "Private conversation" as "only my steward reads this". Only Settings,
// Privacy said that authorized chapter-wide staff can read private messages
// too. The composer says it once, in both languages.
// REQ-UG-MEMBER-OFFICER-MESSAGING-AND-VISIBILITY-20261030: every
// surface now says it in the one set of words features/messaging/visibility.js
// hands out, and the Privacy page lists the same sentence.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { t } from "../src/lib/i18n.js";
import { PRIVACY_STATEMENT_KEYS, VISIBILITY_KEYS, privacyStatements } from "../src/features/messaging/visibility.js";

const conversation = {
  id: "conversation-1",
  sender: "Campaign committee member",
  initials: "CS",
  preview: "About the overtime list",
  dateLabel: "Now",
  unread: 0,
  messages: [],
};

const COPY = {
  en: {
    audience: "You and your campaign's Stewards can read it",
    composer: "You and your campaign's committee members (and any organization-wide one) can read these messages, not only the person you write to. Your employer cannot.",
  },
  es: {
    audience: "La pueden leer tú y cada Delegado/a de tu campaña",
    composer: "Pueden leer estos mensajes tú y cada miembro del comité de tu campaña (y quien lo sea de toda la organización), no solo la persona a quien escribes. Tu empleador no puede.",
  },
};
const messageDescription = (lang) => `${COPY[lang].composer} ${t(lang, "inbox.messageLimit", { max: new Intl.NumberFormat(lang).format(4000) })}`;

function show({ lang = "en", desktop = false } = {}) {
  render(
    <LanguageProvider lang={lang}>
      <MessagesView
        data={{ member: { id: "member-1" }, conversations: [conversation], broadcasts: [], product: { spaces: [], documents: [] } }}
        desktop={desktop}
        onSendMessage={vi.fn().mockResolvedValue({})}
        onReadConversation={vi.fn().mockResolvedValue(null)}
        onReadBroadcast={vi.fn().mockResolvedValue(null)}
        onOpenTopics={vi.fn()}
      />
    </LanguageProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", "/m/messages?conversation=conversation-1");
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe.each(["en", "es"])("a private conversation in %s", (lang) => {
  it("keeps one complete audience statement at the desktop composer", async () => {
    show({ lang, desktop: true });
    expect(await screen.findByText(COPY[lang].composer)).toBeVisible();
    expect(screen.queryByText(COPY[lang].audience)).toBeNull();
    expect(screen.getByText(t(lang, "inbox.privateConversation"), { selector: ".inbox-detail__head-sub" })).toBeInTheDocument();
    const box = screen.getByRole("textbox", { name: t(lang, "inbox.composerPlaceholder") });
    expect(box).toHaveAccessibleDescription(messageDescription(lang));
    expect(screen.getByText(COPY[lang].composer).closest("form")).toBeNull();
  });

  it("keeps the full disclosure in the phone dialog without repetition", async () => {
    show({ lang });
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toHaveTextContent(COPY[lang].composer));
    expect(dialog).not.toHaveTextContent(COPY[lang].audience);
    const box = screen.getByRole("textbox", { name: t(lang, "inbox.composerPlaceholder") });
    expect(dialog).toContainElement(box);
    expect(box).toHaveAccessibleDescription(messageDescription(lang));
  });

  it("says it on the first-message form, before anything is sent", () => {
    window.history.replaceState({}, "", "/m/messages");
    const onStartConversation = vi.fn();
    render(
      <LanguageProvider lang={lang}>
        <MessagesView
          data={{ member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] } }}
          onSendMessage={vi.fn().mockResolvedValue({})}
          onReadConversation={vi.fn().mockResolvedValue(null)}
          onReadBroadcast={vi.fn().mockResolvedValue(null)}
          onOpenTopics={vi.fn()}
          onStartConversation={onStartConversation}
        />
      </LanguageProvider>,
    );
    const box = screen.getByLabelText(t(lang, "inbox.firstMessageLabel"));
    expect(box).toHaveAccessibleDescription(messageDescription(lang));
    expect(onStartConversation).not.toHaveBeenCalled();
  });
});

describe("the catalogue", () => {
  it.each(["en", "es"])("is the Settings privacy statement it repeats, word for word, in %s", (lang) => {
    const tr = (key, vars) => t(lang, key, vars);
    const listed = privacyStatements(tr).map((row) => row.text);
    expect(listed).toContain(COPY[lang].composer);
    expect(PRIVACY_STATEMENT_KEYS).toContain(VISIBILITY_KEYS.steward);
    // The retired wordings are gone from every surface's catalogue.
    for (const key of ["inbox.privateConversationVisibility", "inbox.privateConversationAudience"]) expect(t(lang, key)).toBe(key);
    expect(t(lang, "morehub.footerPrivacy")).not.toMatch(/your union|tu sindicato/i);
  });

  it("keeps the opener unchanged so the Contacts and inbox rows still read Private conversation", () => {
    expect(t("en", "inbox.privateConversation")).toBe("Private conversation");
    expect(t("es", "inbox.privateConversation")).toBe("Conversación privada");
  });
});
