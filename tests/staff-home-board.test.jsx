// REQ-UG-HOME-CARDS-REARRANGE-FOR-EVERYONE-RETIRE-HOMEPAGE-CUSTOMIZE-20261208
// (#13183): a staff Home card's content is rendered once, into a host that
// moves from the plain board to the rearranging one. This file's first case
// runs while the rearranging board's chunk is still loading, so the step from
// one board to the other happens under it.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { StaffHomeBoard } from "../src/features/memberHome/StaffHomeBoard.jsx";

const cards = [
  { key: "steward-home-summary", size: "wide", node: <button type="button">Open requests</button> },
  { key: "steward-home-hint", size: "wide", node: null },
  { key: "steward-home-pages", size: "wide", node: <p>Choose a section to see its pages.</p> },
];

describe("a staff Home card's host", () => {
  it("gives focus back to the control a person was on when the board steps up", async () => {
    const view = render(<LanguageProvider lang="en"><StaffHomeBoard home="steward" cards={cards} /></LanguageProvider>);
    // The plain board is up: the content is there, the handles are not yet.
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
    const control = screen.getByRole("button", { name: "Open requests" });
    act(() => control.focus());
    expect(control).toHaveFocus();
    await screen.findByRole("button", { name: "Move Desk summary, card 1 of 2. Drag it, or press the arrow keys." });
    // The same control, not a new one, and it still holds focus.
    expect(screen.getByRole("button", { name: "Open requests" })).toBe(control);
    await waitFor(() => expect(control).toHaveFocus());
    // A card with nothing to show takes no card.
    expect(view.container.querySelector('[data-home-card="steward-home-hint"]')).toBeNull();
  });

  // #13892: a card that draws nothing takes no place in the
  // order or the counts, and joins when it draws.
  it("leaves a card that draws nothing out of the order and the counts, and adds it when it draws", async () => {
    let show;
    function Hint() {
      const [text, setText] = useState(null);
      show = setText;
      return text ? <p>{text}</p> : null;
    }
    const view = render(<LanguageProvider lang="en"><StaffHomeBoard home="steward" cards={[
      { key: "steward-home-summary", size: "wide", node: <p>Open requests</p> },
      { key: "steward-home-hint", size: "wide", node: <Hint /> },
      { key: "steward-home-pages", size: "wide", node: <p>Desk pages</p> },
    ]} /></LanguageProvider>);
    await screen.findByRole("button", { name: "Move Desk summary, card 1 of 2. Drag it, or press the arrow keys." });
    expect(view.container.querySelector('[data-home-card="steward-home-hint"]')).toBeNull();
    act(() => show("Keep a simple work log."));
    await screen.findByRole("button", { name: "Move Learning hint, card 2 of 3. Drag it, or press the arrow keys." });
    expect(view.container.querySelector('[data-home-card="steward-home-hint"]')).toHaveTextContent("Keep a simple work log.");
  });

  // #13892: one voice per move. dnd-kit's own English sentences
  // and instructions stay out of it.
  it("lets dnd-kit say nothing while a card is dragged, and gives the handle no English instructions", async () => {
    render(<LanguageProvider lang="es"><StaffHomeBoard home="steward" cards={cards} /></LanguageProvider>);
    const handle = await screen.findByRole("button", { name: /^Mover Resumen del escritorio/ });
    expect(handle).not.toHaveAttribute("aria-describedby");
    fireEvent.mouseDown(handle, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(document, { clientX: 10, clientY: 40 });
    fireEvent.mouseMove(document, { clientX: 10, clientY: 80 });
    fireEvent.mouseUp(document, { clientX: 10, clientY: 80 });
    const dndRegions = [...document.body.querySelectorAll('[id^="DndLiveRegion"]')];
    expect(dndRegions.length).toBeGreaterThan(0);
    for (const region of dndRegions) expect(region.textContent.trim()).toBe("");
    expect(document.body.textContent).not.toMatch(/draggable item|droppable area/i);
  });

  it("draws the cards in place on a server render", () => {
    const html = renderToStaticMarkup(<LanguageProvider lang="en"><StaffHomeBoard home="steward" cards={cards} /></LanguageProvider>);
    expect(html).toContain('data-home-card="steward-home-summary"');
    expect(html).toContain("Choose a section to see its pages.");
    expect(html).not.toContain("home-board__host");
  });
});
