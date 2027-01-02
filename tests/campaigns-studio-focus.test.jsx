// #16644: Campaigns Studio is inside the legacy adapter only on the alternate shell.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { mountStylesheets } from "./helpers/appStylesheet.js";

afterEach(cleanup);

it.each(["classic", "alternate"])("keeps one theme ring and distinguishes pending Save (%s)", shell => {
  const alt = shell === "alternate";
  const firstSheet = document.styleSheets.length;
  const unmount = mountStylesheets(
    "src/styles.css", "src/features/engagement/engagement.css",
    ...(alt ? ["src/alt/styles/design.css", "src/alt/styles/legacy-adapter.css"] : []),
  );
  try {
    const { container } = render(<div className={alt ? "sg-app ugalt" : "sg-app"}>
      <div className={alt ? "ug-legacy" : ""}>
        <section className="campaigns-screen" style={{ "--ring": "rgb(1, 2, 3)", "--green": "green" }}>
          <section className="eng-root eng-staff">
            <form className="eng-card eng-editor">
              <label className="eng-field"><select /></label>
            </form>
            <form className="eng-card eng-weekly-policy">
              <label className="eng-field"><input type="number" /></label>
              <label className="eng-field"><input type="datetime-local" /></label>
              <label className="eng-field"><select /></label>
              <div className="eng-actions"><button type="submit" className="eng-btn eng-btn--quiet">Save</button></div>
            </form>
          </section>
        </section>
      </div>
    </div>);
    function expectRing(control) {
      expect(document.activeElement).toBe(control);
      const style = getComputedStyle(control);
      expect.soft(style.outline, control.outerHTML).toBe("3px solid rgb(1, 2, 3)");
      expect.soft(style.outlineOffset).toBe("2px");
      expect.soft(style.boxShadow).toMatch(/^(?:currentcolor )?none$/);
    }
    for (const control of container.querySelectorAll("input, select, button")) {
      control.focus();
      expectRing(control);
    }
    const save = container.querySelector("button");
    expect(getComputedStyle(save).borderTopStyle).toBe("solid");
    save.setAttribute("aria-busy", "true");
    save.setAttribute("aria-disabled", "true");
    expect(getComputedStyle(save).borderTopStyle).toBe("dashed");
    expectRing(save);

    // Shift+Tab onto the native picker leaves the host active without
    // :focus-visible. jsdom has no picker, so model that missing match.
    const date = container.querySelector('input[type="datetime-local"]');
    for (const sheet of Array.from(document.styleSheets).slice(firstSheet)) {
      const style = sheet.ownerNode;
      style.textContent = style.textContent.replaceAll(":focus-visible", "[data-focus-visible]");
    }
    date.focus();
    expectRing(date);
  } finally {
    unmount();
  }
});
