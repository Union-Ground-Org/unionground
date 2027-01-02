// @vitest-environment node
// #15744: the notice that a member deleted their account, in the reader's
// language on the website, and an alert and email that never say who it was.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pushTemplateFor, templateFor } from "../api/notifications-dispatch.js";
import { accountDeletedNotice } from "../src/lib/accountDeletedNoticeCopy.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";

const KEY = "chapter.member_account_deleted";
const EN = "They deleted their Union Ground account on December 24, 2026 and are no longer in the member list.";
const ES = "Eliminó su cuenta de Union Ground el 24 de diciembre de 2026 y ya no aparece en la lista de miembros.";
// What the database wrote, in this edition's words.
const EN_SHOWN = EN.replace("member list", "worker list");
const ES_SHOWN = ES.replace("lista de miembros", "lista de trabajadores");
const stored = (title, body) => ({ kind: "general", copy_key: KEY, title, body });
const show = (item, lang) => notificationPresentation(item, { lang, chapterId: "wren", canOpenDestination: true });

describe("the notice that a member deleted their account (#15744)", () => {
  it.each([
    ["with the name", "Wren deleted their account", "Wren eliminó su cuenta", "Wren deleted their account", "Wren eliminó su cuenta"],
    ["after 30 days", "A member deleted their account", "Un miembro eliminó su cuenta", "A worker deleted their account", "Un trabajador eliminó su cuenta"],
  ])("reads in either language %s, however it was stored", (_case, english, spanish, englishShown, spanishShown) => {
    for (const item of [stored(english, EN), stored(spanish, ES)]) {
      expect(show(item, "en")).toEqual({ title: englishShown, body: EN_SHOWN });
      expect(show(item, "es")).toEqual({ title: spanishShown, body: ES_SHOWN });
    }
  });

  it("leaves any other text as it was stored", () => {
    expect(accountDeletedNotice("Wren deleted their account", "Something else.", "es")).toBeNull();
    expect(accountDeletedNotice("Wren deleted their account", EN.replace("December", "Diciembre"), "es")).toBeNull();
    expect(accountDeletedNotice(" deleted their account", EN, "es")).toBeNull();
    expect(show(stored("Wren left", EN), "es")).toEqual({ title: "Wren left", body: EN });
    const other = { ...stored("Wren deleted their account", EN), copy_key: null };
    expect(show(other, "es").title).toBe("Wren deleted their account");
  });

  it("is an alert and an email without a name", () => {
    const row = { copyKey: KEY, source: null };
    expect(templateFor("general", "en", row)).toEqual({ subject: "Someone in your campaign deleted their account", body: "Open your Union Ground notifications for details." });
    expect(pushTemplateFor("general", "en", row)).toEqual(templateFor("general", "en", row));
    expect(pushTemplateFor("general", "es", row)).toEqual({ subject: "Una persona de tu campaña eliminó su cuenta", body: "Abre tus notificaciones de Union Ground para ver los detalles." });
    expect(pushTemplateFor("general", "en", { copyKey: KEY, source: "peer" })).toBeNull();
  });
});

// The shared request function tells the server that the screen named who may be
// told. So the two screens that lead to it are the only ones, and both say it.
describe("the screens that ask for a deletion (#15744)", () => {
  const root = new URL("..", import.meta.url).pathname;
  const files = ["src", "apps/mobile/src", "apps/mobile/app"].flatMap((directory) => readdirSync(join(root, directory), { recursive: true })
    .map((name) => join(directory, String(name))).filter((name) => /\.(?:jsx?|tsx?)$/u.test(name) && !/\.test\.|\.d\.ts$/u.test(name)));
  const naming = (pattern) => files.filter((name) => pattern.test(readFileSync(join(root, name), "utf8"))).sort();

  it("are the website's dialog and the phones' card", () => {
    expect(naming(/\brequestAccountDeletion\(/u)).toEqual(["apps/mobile/src/services/accountDeletion.ts", "src/App.jsx", "src/lib/accountLifecycleApi.js"]);
    expect(naming(/\bdeleteMobileAccount\(/u)).toEqual(["apps/mobile/src/services/accountDeletion.ts", "apps/mobile/src/state/AppProvider.tsx"]);
    expect(naming(/await deleteAccount\(/u)).toEqual(["apps/mobile/src/features/NativeAccountDeletion.tsx"]);
    expect(naming(/<DeleteAccountDialog\b/u)).toEqual(["src/views/ProductHubView.jsx"]);
  });

  it("say it before the field that confirms", () => {
    const dialog = readFileSync(join(root, "src/views/ProductHubView.jsx"), "utf8");
    const card = readFileSync(join(root, "apps/mobile/src/features/NativeAccountDeletion.tsx"), "utf8");
    for (const [text, sentence, confirm] of [
      [dialog, 't("hub.lifecycle.deleteLeadersTold")', 't("hub.lifecycle.deleteConfirmation")'],
      [card, "We may tell the committee and your campaign's leaders", "{!confirming ?"],
    ]) {
      expect(text.indexOf(sentence)).toBeGreaterThan(0);
      expect(text.indexOf(sentence)).toBeLessThan(text.indexOf(confirm));
    }
  });
});
