// A staff hat's Home on the website's rail is its desk overview, and
// its cards are the person's to rearrange, as member Home's are. One read of
// the saved order when the overview opens; the cards move through HomeBoard,
// and the order keeps every other Home's cards as they are (homeLayout.js).
//
// HomeBoard draws a plain board first and the rearranging one once its chunk
// arrives, and that step draws the board afresh. Desk cards read on mount
// (what to do next, issue intelligence, the desk's started reads), so
// a fresh draw would read them twice and drop what a person had open. Here
// each card's content is rendered once, into its own host element, and only
// the host moves from the plain board's slot to the rearranging board's, so
// the content stays mounted across the step and across every move.
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { STAFF_HOME_ORDER } from "../../lib/homeLayout.js";
import { HomeBoard } from "./HomeBoard.jsx";
import { useHomeLayout } from "./useHomeLayout.js";

// The control that held focus when its host left a slot, given back when the
// host is placed in the next one (moving a node out of the page drops focus).
const droppedFocus = new WeakMap();

function HostSlot({ host }) {
  const slot = useRef(null);
  useLayoutEffect(() => {
    const node = slot.current;
    node.appendChild(host);
    const focused = droppedFocus.get(host);
    droppedFocus.delete(host);
    const active = document.activeElement;
    if (focused && host.contains(focused) && (!active || active === document.body)) focused.focus({ preventScroll: true });
    return () => {
      if (host.contains(document.activeElement)) droppedFocus.set(host, document.activeElement);
      if (host.parentNode === node) node.removeChild(host);
    };
  }, [host]);
  return <div ref={slot} className="home-board__slot" />;
}

// A card whose content shows nothing (a hint with nothing to say, an offer
// that does not apply, a list still being read) is left out of the board, so
// it takes no place in the order, the handles' "card 2 of 5" or a move.
// Its content stays mounted in its host, and the card
// comes back when it shows something.
// Content shows something when the host holds visible text or an element that
// is not visually hidden. A card made only of a screen reader's status line,
// still empty while its read waits or when there is nothing to list (the
// President's invitations), shows nothing either.
function showsSomething(host) {
  for (const node of host.childNodes) {
    if (node.nodeType === 3 && node.textContent.trim()) return true;
    if (node.nodeType === 1 && !node.classList.contains("sr-only")) return true;
  }
  return false;
}

function sameKeys(a, b) {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

function BrowserHomeBoard({ cards, inlineCards, defaultOrder, layout, hosts, fern }) {
  const [blank, setBlank] = useState([]);
  const present = cards.filter((card) => card && card.node);
  const hostFor = (key) => {
    let host = hosts.current.get(key);
    if (!host) {
      host = document.createElement("div");
      host.className = "home-board__host";
      hosts.current.set(key, host);
    }
    return host;
  };
  const keys = present.map((card) => card.key).join(" ");
  useLayoutEffect(() => {
    const watched = keys ? keys.split(" ") : [];
    const check = () => {
      const next = watched.filter((key) => !showsSomething(hostFor(key)));
      setBlank((current) => (sameKeys(current, next) ? current : next));
    };
    check();
    const observer = new MutationObserver(check);
    for (const key of watched) observer.observe(hostFor(key), { childList: true });
    return () => observer.disconnect();
    // hostFor reads a ref; the keys are what change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  const shown = present.filter((card) => !blank.includes(card.key));
  return <>
    <HomeBoard cards={[...inlineCards, ...shown.map((card) => ({ ...card, node: <HostSlot host={hostFor(card.key)} /> }))]} defaultOrder={defaultOrder} layout={layout} fern={fern} />
    {present.map((card) => createPortal(card.node, hostFor(card.key), card.key))}
  </>;
}

const subscribeNever = () => () => {};
const onBrowser = () => true;
const onServer = () => false;

export function StaffHomeBoard({ home, api = null, cards }) {
  const layout = useHomeLayout(api);
  return <PersistentHomeBoard cards={cards} defaultOrder={STAFF_HOME_ORDER[home]} layout={layout} />;
}

// Today keeps its existing cards inline. The release-time cards need the
// same stable hosts as desk cards: loading drag controls must not discard
// an edit, retry a read, or expose an empty card when the switch is held.
export function PersistentHomeBoard({ cards, inlineCards = [], defaultOrder, layout, fern = false }) {
  const hosts = useRef(new Map());
  // A server render draws the cards in place: React has no portals there.
  // The server snapshot is read only by a server render (and a hydration,
  // which the signed-in app does not do), so a page in the browser never
  // switches from one way of drawing to the other.
  const inBrowser = useSyncExternalStore(subscribeNever, onBrowser, onServer);
  if (!inBrowser) return <HomeBoard cards={[...inlineCards, ...cards]} defaultOrder={defaultOrder} layout={layout} fern={fern} />;
  return <BrowserHomeBoard cards={cards} inlineCards={inlineCards} defaultOrder={defaultOrder} layout={layout} hosts={hosts} fern={fern} />;
}
