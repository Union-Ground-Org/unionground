import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "../src/lib/i18n/allLanguages.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { FernPhoneTabs } from "../src/components/FernChrome.jsx";
import AltShell from "../src/alt/AltShell.jsx";
import * as inbox from "../src/features/messaging/memberInboxUnreadItems.js";
import { countUnreadInboxItems } from "../src/features/messaging/unread.js";

afterEach(cleanup);
let proofCss;
function retainBrowserFixture(content, kind, lang, count) {
  if (!process.env.PARTIAL_UNREAD_PROOF_DIR) return;
  proofCss ??= ["sg-tokens.css", "styles.css", "fern-theme.css", "alt/styles/design.css", "alt/styles/shell.css", "alt/styles/legacy-adapter.css"]
    .map(file => readFileSync(`src/${file}`, "utf8")).join("\n")
    .replaceAll(/url\("\/assets\/([^"/]+\.woff2)"\)/g, (_, file) => `url("data:font/woff2;base64,${readFileSync(`public/assets/${file}`).toString("base64")}")`);
  mkdirSync(process.env.PARTIAL_UNREAD_PROOF_DIR, { recursive: true });
  const heading = kind === "fern" ? `<h1 class="proof-heading">${lang === "es" ? "Mensajes" : "Messages"}</h1>` : "";
  const html = `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${proofCss}body{margin:0}.proof-heading{padding:24px}</style><div class="sg-app ${kind === "alt" ? "ugalt ug-has-tabbar" : ""}" data-workspace-theme="fern" data-fern-layout data-fern-phone-tabs>${heading}${renderToStaticMarkup(content)}</div></html>`;
  writeFileSync(join(process.env.PARTIAL_UNREAD_PROOF_DIR, `${kind}-${lang}-${count}.html`), html);
}
const partial = {
  member: { id: "viewer" },
  conversations: [{ id: "a", unread: 1 }, { id: "b", unread: 1 }, { id: "c", unread: 2 }],
  product: { channelsDegraded: true, spaces: [{ threads: [{ id: "stale-channel", unreadCount: 5 }] }] },
};

it("counts only the known unread sources while channels are unavailable, and includes them after recovery", () => {
  const knownCount = data => countUnreadInboxItems(inbox.knownMemberInboxUnreadItems?.(data));
  expect(countUnreadInboxItems(Object.values(inbox.memberInboxUnreadItems(partial)).flat())).toBe(4);
  expect(knownCount(partial)).toBe(3);
  expect(knownCount({ ...partial, product: { ...partial.product, channelsDegraded: false } })).toBe(4);
  expect(knownCount(null)).toBe(0);
  expect(knownCount({ ...partial,
    peerContact: { conversations: [{ unreadCount: 1 }] }, broadcasts: [{ unread: true }],
    tasks: [{ id: "task", unreadCount: 1 }], taskMessages: [{ taskId: "task", recipientId: "viewer", senderId: "other" }],
  })).toBe(6);
});

for (const [lang, label, reason] of [
  ["en", "Messages", "Some channels could not be checked."],
  ["es", "Mensajes", "No se pudieron comprobar algunos canales."],
]) {
  for (const kind of ["fern", "alt"]) {
    it.each([0, 3])(`keeps the known count plus its spoken reason in ${kind} (${lang}), including %i`, count => {
      const content = incomplete => kind === "fern"
        ? <FernPhoneTabs active="today" canOpen={() => true} onNavigate={vi.fn()} onMore={vi.fn()} messagesLabel="nav.messages" unread={count} unreadIncomplete={incomplete} />
        : <AltShell active="today" badges={{ messages: count }} messagesUnreadIncomplete={incomplete}><h1>{lang === "es" ? "Inicio" : "Home"}</h1></AltShell>;
      const { rerender } = render(<LanguageProvider lang={lang}>{content(true)}</LanguageProvider>);
      const badgeLinks = () => screen.getAllByRole("link", { name: new RegExp(`^${label}`) })
        .filter(link => link.closest(".fern-phone-tabs, .ug-side-nav, .ug-tabbar"));
      const links = badgeLinks();
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) {
        expect(within(link).getByText(`${count}+`, { exact: true })).toBeInTheDocument();
        expect(link).toHaveTextContent(reason);
      }
      retainBrowserFixture(<LanguageProvider lang={lang}>{content(true)}</LanguageProvider>, kind, lang, count);
      rerender(<LanguageProvider lang={lang}>{content(false)}</LanguageProvider>);
      for (const link of badgeLinks()) {
        expect(within(link).queryByText(`${count}+`, { exact: true })).not.toBeInTheDocument();
        expect(link).not.toHaveTextContent(reason);
        if (count > 0) expect(within(link).getByText(String(count), { exact: true })).toBeInTheDocument();
        else expect(link.querySelector("sup, .ug-side-badge, .ug-tab-badge")).toBeNull();
      }
    });
  }
}
