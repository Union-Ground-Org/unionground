// area B: Home as one ordered list of cards the person can rearrange.
//
// This shell is in the boot bundle and draws the cards in their order at once.
// The drag, the card menus and the feedback load after it
// (HomeBoardInteractive.jsx, its own chunk and sheet), so the first paint and
// the full style sheet do not grow; the grid itself is in homeBoardGrid.css.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { orderHomeCards } from "../../lib/homeLayout.js";
import { homeBoardCardClass } from "./homeBoardCardClass.js";
import "./homeBoardGrid.css";

const HomeBoardInteractive = lazy(() => import("./HomeBoardInteractive.jsx"));

// Tooling ledger 1501: each step from the plain board to the interactive one
// draws the board afresh, so keyboard focus inside a card was dropped. The
// board remembers which card held focus and which of its own controls (the
// drag handle and menu not counted), and puts focus back on that control once
// the next step is in place: only when focus was lost to the switch, never when
// the person moved it, and without scrolling. A card's own state still starts
// over at that moment, by design.
const FOCUSABLE = "a[href], button, input, select, textarea, [tabindex]";
const cardControls = (card) => [...card.querySelectorAll(FOCUSABLE)]
  .filter((node) => !node.disabled && node.tabIndex >= 0 && !node.closest(".home-board__controls"));

function rememberFocus(target) {
  const card = target instanceof Element ? target.closest(".home-board [data-home-card]") : null;
  const index = card ? cardControls(card).indexOf(target) : -1;
  return index < 0 ? null : { element: target, card: card.dataset.homeCard, index };
}

function FocusReturn({ focus }) {
  useLayoutEffect(() => {
    const saved = focus.current;
    const active = document.activeElement;
    if (!saved || saved.element.isConnected || (active && active !== document.body)) return;
    const card = [...document.querySelectorAll(".home-board [data-home-card]")].find((node) => node.dataset.homeCard === saved.card);
    if (card) cardControls(card)[saved.index]?.focus({ preventScroll: true });
  }, [focus]);
  return null;
}

// cards: [{ key, node, size: "wide" | "half" | "row" | "quarter" }], nulls skipped.
export function HomeBoard({ cards, defaultOrder, layout = null, fern = false }) {
  const focus = useRef(null);
  useEffect(() => {
    const onFocusIn = (event) => { focus.current = rememberFocus(event.target); };
    // A person who blurs a card control (a click on the page) keeps it blurred;
    // a control the switch removed is disconnected by then and stays remembered.
    const onFocusOut = (event) => queueMicrotask(() => {
      if (focus.current?.element === event.target && event.target.isConnected) focus.current = null;
    });
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => { document.removeEventListener("focusin", onFocusIn); document.removeEventListener("focusout", onFocusOut); };
  }, []);
  const present = cards.filter((card) => card && card.node);
  const byKey = new Map(present.map((card) => [card.key, card]));
  const order = orderHomeCards(present.map((card) => card.key), layout?.order, defaultOrder);
  const ordered = order.map((key) => byKey.get(key));
  const className = `home-board${fern ? " fern-home" : ""}`;
  const still = <div className={className}>
    {ordered.map((card) => <div key={card.key} className={homeBoardCardClass(card)} data-home-card={card.key}>{card.node}</div>)}
  </div>;
  if (!layout) return still;
  return <Suspense fallback={<>{still}<FocusReturn focus={focus} /></>}>
    <HomeBoardInteractive className={className} cards={ordered} order={order} layout={layout} />
    <FocusReturn focus={focus} />
  </Suspense>;
}
