import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n/allLanguages.js";
import { WORKSPACE_PAGES, isStaffOnlyWorkspaceTabPath } from "../src/lib/workspacePages.js";
import { LegalSections } from "../src/views/LegalSections.jsx";

// Exercise the real numbered instructions before publication, too. Once the
// declaration is consumed the page test below reads them from the catalogue.
const pending = Object.values(import.meta.glob("../content/legal/pending/*.json", { eager: true, import: "default" }))
  .flatMap(file => file.instruments?.["privacy-policy"]?.edits ?? []);

function section(lang, key, body) {
  const sections = [{ id: "steps", heading: "Steps", bodyKey: "legal.deletionRequest." + key + ".body", body }];
  const html = renderToStaticMarkup(<LanguageProvider lang={lang}><LegalSections sections={sections} /></LanguageProvider>);
  return new DOMParser().parseFromString(html, "text/html").getElementById("steps");
}

describe.each(["en", "es"])("deletion instructions (%s)", (lang) => {
  const quote = value => lang === "es" ? "«" + value + "»" : "“" + value + "”";
  const next = key => pending.find(edit => edit.identity === "legal.deletionRequest." + key + ".body")?.next[lang];
  const web = next("inApp") ?? "1. Open.\n2. Choose.\n3. Type:\n" + quote("DELETE MY ACCOUNT") + "\nThen confirm.";
  const mail = next("email") ?? "1. Write.\n2. Subject:\n" + quote("Account deletion request") + "\n3. Identify.";

  it("keeps the exact confirmation in the last step and only links to member Data rights", () => {
    const node = section(lang, "inApp", web);
    expect(node.querySelector("ol").textContent).toBe(web);
    expect(node.querySelector("li:nth-child(3) code").textContent).toBe("DELETE MY ACCOUNT");
    const path = node.querySelector("a").getAttribute("href");
    expect(WORKSPACE_PAGES.find(page => page.path === path)).toMatchObject({ viewKey: "hub", tab: "governance" });
    expect(isStaffOnlyWorkspaceTabPath(path)).toBe(false);
    expect(node.querySelector("a").textContent).toBe(lang === "en" ? "Open Data rights" : "Abrir Derechos sobre los datos");
    expect(node.querySelector("form, button, input")).toBeNull();
  });

  it("keeps the e-mail step as plain text while no mailbox is published", () => {
    const node = section(lang, "email", mail);
    expect(node.querySelector("ol").textContent).toBe(mail);
    expect(node.querySelector("a, form, button, input")).toBeNull();
  });

  it("leaves ordinary, partial, mismatched and unrelated instructions without actions", () => {
    for (const [key, body] of [
      ["inApp", "Type DELETE MY ACCOUNT."], ["email", "Subject: Account deletion request."],
      ["inApp", web.replace("2.", "4.")], ["email", mail.split("\n3.")[0]],
      ["email", mail.replace("request", "request&bcc=other")], ["inApp", mail], ["timing", web],
      ["inApp", "Extra. " + catalogue[lang]["legal.deletionRequest.inApp.body"]],
      ["inApp", catalogue[lang]["legal.deletionRequest.inApp.body"].replace("DELETE MY ACCOUNT", "DELETE MY ACCOUNTS")],
      ["email", catalogue[lang]["legal.deletionRequest.email.body"].replace("request", "request&bcc=other")],
      ["email", catalogue[lang]["legal.deletionRequest.inApp.body"]],
      ["inApp", web.replace("1. ", "1. DELETE MY ACCOUNT. ")],
    ]) {
      const node = section(lang, key, body);
      expect(node.textContent).toBe("Steps" + body);
      expect(node.querySelector("a, button, form, .legal-list__value")).toBeNull();
    }
  });
});
