// Ledger 1390 (#13545: the member's guide card
// inside About this page). (a) An Escape pressed inside the guide card is the
// card's own: the open tools list stays open. (b) While a page's code is
// still arriving, the card does not paint in its own slot and then jump into
// the page's panel; it waits for the page, so it mounts once, in one place.
import { readFileSync } from "node:fs";
import { Suspense, lazy, useCallback, useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageDrawn } from "../src/App.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";

// App's claim, as App provides it (ExplainerGuideContext).
function MemberPage() {
  const [owner, setOwner] = useState(null);
  const claim = useCallback((id) => {
    setOwner((current) => current ?? id);
    return () => setOwner((current) => (current === id ? null : current));
  }, []);
  const node = <div className="guide-card"><button type="button">Next step</button></div>;
  return <PageExplainer pathname="/m/voting" hat="member" guide={{ node, claim, owner }} />;
}

describe("the member's guide card inside About this page (ledger 1390)", () => {
  it("leaves an Escape pressed inside the guide card to the card, with the tools list open", () => {
    render(<LanguageProvider><MemberPage /></LanguageProvider>);
    const panel = screen.getByRole("complementary", { name: "About this page" });
    const toggle = within(panel).getByRole("button", { name: /Tools on this page/ });
    fireEvent.click(toggle);
    const step = within(panel).getByRole("button", { name: "Next step" });
    step.focus();
    fireEvent.keyDown(step, { key: "Escape" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(step);
    // An Escape in the list itself still closes it, as before (#12876).
    fireEvent.keyDown(within(panel).getAllByRole("listitem")[0], { key: "Escape" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle);
  });

  it("says a page has drawn only once its code has arrived, for each view", async () => {
    let finish;
    const Page = lazy(() => new Promise((resolve) => { finish = () => resolve({ default: () => <p>Voting page</p> }); }));
    const onDrawn = vi.fn();
    const view = (name) => <Suspense fallback={<p>Opening</p>}><PageDrawn view={name} onDrawn={onDrawn} /><Page /></Suspense>;
    const { rerender } = render(view("voting"));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("Opening")).toBeTruthy();
    expect(onDrawn).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(await screen.findByText("Voting page")).toBeTruthy();
    expect(onDrawn).toHaveBeenCalledExactlyOnceWith("voting");
    rerender(view("forms"));
    expect(onDrawn).toHaveBeenLastCalledWith("forms");
    expect(onDrawn).toHaveBeenCalledTimes(2);
  });

  it("keeps a member's card out of its own slot until the page has drawn, under that page's Suspense", () => {
    const source = readFileSync("src/App.jsx", "utf8");
    expect(source).toContain("{!(memberPageGuide && (explainerGuideOwner || guideViewDrawn !== view)) && pageGuideSlot}");
    const suspense = source.indexOf("<Suspense key={sessionGeneration} fallback={routeLoading}>");
    const drawn = source.indexOf("{memberPageGuide ? <PageDrawn view={view} onDrawn={setGuideViewDrawn} /> : null}");
    expect(suspense).toBeGreaterThan(0);
    expect(drawn).toBeGreaterThan(suspense);
    expect(source.indexOf("</Suspense>", suspense)).toBeGreaterThan(drawn);
  });
});
