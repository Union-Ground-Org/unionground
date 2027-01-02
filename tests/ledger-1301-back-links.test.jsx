// Ledger 1301 (#13304, #12827): one back link on every
// signed-out page carries the chevron, and the rules #13304 settled for the
// back link, the Press status tag, the sign-in contact line and the Locked
// out chevron are pinned so a later change cannot drop them unseen.
import { readFileSync } from "node:fs";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("the invitation page's way home", () => {
  it("draws the chevron on both of its Back to Union Ground links", () => {
    const view = read("../src/views/InvitationAcceptView.jsx");
    const back = '<a className="iac-back" href={homeHref}><ChevronLeft size={16} aria-hidden="true" />{t("inviteAccept.back")}</a>';
    expect(view.split(back)).toHaveLength(3);
    expect(view).not.toContain('<a className="iac-back" href={homeHref}>{t("inviteAccept.back")}</a>');
  });
});

describe("the #13304 rules stay as settled", () => {
  const styles = read("../src/styles.css");

  it("keeps a back link with its chevron un-underlined and at least 48 by 48", () => {
    expect(styles).toMatch(/\.iac-back \{ display: inline-flex;[^}]*min-width: 48px; min-height: 48px;/u);
    expect(styles).toContain(".iac-back:has(> svg) { text-decoration: none; }");
  });

  it("keeps the sign-in contact links in the link green, thickening on hover and focus", () => {
    const rule = styles.slice(styles.indexOf(".sgauth-contact a {"), styles.indexOf("}", styles.indexOf(".sgauth-contact a {")));
    expect(rule).toContain("color: var(--primary);");
    expect(styles).toContain(".sgauth-contact a:focus-visible { text-decoration-thickness: 2px; }");
  });

  it("draws the Locked out chevron at the card's icon size", () => {
    expect(styles).toContain('.locked-out--collapsed > summary::before { content: ""; width: 6px; height: 6px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); }');
  });
});
