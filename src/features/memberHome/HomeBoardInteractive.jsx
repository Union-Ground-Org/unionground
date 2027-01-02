// area B: the rearranging part of Home, loaded after the cards draw.
//
// - Drag at any time by a card's handle: a mouse lifts after 6px, so a click
// never moves a card; a touch waits out a 400ms long press, so scrolling
// never moves one.
// - The same handle takes the arrow keys (Up and Left move a card up, Down and
// Right move it down), and each card's menu has Move up and Move down, so no
// move needs a drag (WCAG 2.2 2.5.7). A screen reader hears the new place.
// - Reset returns the default order. A save that fails keeps the order on
// screen and says so until it saves or the person resets.
// - "Back to the simple form" is offered after a month away, never applied
// without the person's answer.
// - Under Reduce Motion cards move without animation.
import { useEffect, useId, useRef, useState } from "react";
import { DndContext, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { Ellipsis, GripVertical } from "lucide-react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { dropHomeCard, keepAbsentHomeCards, moveHomeCard } from "../../lib/homeLayout.js";
import { homeBoardCardClass } from "./homeBoardCardClass.js";
import { prefersReducedMotion } from "../../lib/reducedMotion.js";
import "./homeBoard.css";

const LIFT_PX = 6;
const TOUCH_HOLD_MS = 400;
const TOUCH_SLOP_PX = 10;

// Card keys are kebab-case ("what-matters"); their names are camelCase keys.
function cardName(t, key) {
  return t(`homeBoard.card.${key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())}`);
}

// A move is announced once, by Home's own live region, in the page's language
// ("… is now card 2 of 5."). dnd-kit's own English sentences ("Draggable item
// … was dropped over droppable area …") would be a second voice on every
// pointer drop, so they say nothing.
const NO_INSTRUCTIONS = Object.freeze({ draggable: "" });
const SILENT = Object.freeze({
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
});

// The website's one Reduce Motion helper; a
// browser that cannot say animates as usual.
function reducedMotion() {
  return prefersReducedMotion();
}

function transformStyle(transform) {
  if (!transform) return undefined;
  return `translate3d(${Math.round(transform.x)}px, ${Math.round(transform.y)}px, 0)`;
}

function SortableHomeCard({ card, index, total, still, onMove, handleRef }) {
  const { t } = useLang();
  const name = cardName(t, card.key);
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const optionsRef = useRef(null);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.key });
  // The handle's own name says how to move the card, in the page's language;
  // dnd-kit's English instructions are not attached to it.
  const { "aria-describedby": _instructions, ...handleAttributes } = attributes;
  const keyMove = (event) => {
    const delta = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (!delta) return;
    event.preventDefault();
    onMove(card.key, delta);
  };
  const menuMove = (delta) => {
    setMenuOpen(false);
    onMove(card.key, delta);
  };
  const closeOnEscape = (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setMenuOpen(false);
    optionsRef.current?.focus();
  };
  return <div ref={setNodeRef} className={`${homeBoardCardClass(card)}${isDragging ? " home-board__card--dragging" : ""}`}
    data-home-card={card.key} style={{ transform: transformStyle(transform), transition: still ? undefined : transition }}>
    <div className="home-board__controls" onKeyDown={closeOnEscape}>
      <button type="button" className="home-board__handle"
        ref={(node) => { setActivatorNodeRef(node); handleRef(card.key, node); }}
        {...handleAttributes} {...listeners} aria-roledescription={undefined}
        aria-label={t("homeBoard.handle", { card: name, position: index + 1, total })}
        onKeyDown={keyMove}>
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <button type="button" ref={optionsRef} className="home-board__options" aria-label={t("homeBoard.options", { card: name })}
        aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined} onClick={() => setMenuOpen((open) => !open)}>
        <Ellipsis size={18} aria-hidden="true" />
      </button>
      {menuOpen ? <div id={menuId} className="home-board__menu" role="group" aria-label={t("homeBoard.options", { card: name })}>
        {index > 0 ? <button type="button" onClick={() => menuMove(-1)}>{t("homeBoard.moveUp")}</button> : null}
        {index < total - 1 ? <button type="button" onClick={() => menuMove(1)}>{t("homeBoard.moveDown")}</button> : null}
      </div> : null}
    </div>
    {card.node}
  </div>;
}

export default function HomeBoardInteractive({ className, cards, order, layout }) {
  const { t } = useLang();
  const offerId = useId();
  const [announcement, setAnnouncement] = useState("");
  const [focusKey, setFocusKey] = useState(null);
  const handles = useRef(new Map());
  const still = reducedMotion();
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: LIFT_PX } }),
    useSensor(TouchSensor, { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: TOUCH_SLOP_PX } }),
  );
  // React moves a keyed card by moving its node, which can drop focus: put it
  // back on the moved card's handle.
  useEffect(() => {
    if (!focusKey) return;
    const node = handles.current.get(focusKey);
    if (node && document.activeElement !== node) node.focus();
    setFocusKey(null);
  }, [focusKey, order]);

  const place = (next, key, keepFocus) => {
    if (next === order) return;
    layout.save(keepAbsentHomeCards(layout.order, next));
    const position = next.indexOf(key) + 1;
    setAnnouncement(t("homeBoard.moved", { card: cardName(t, key), position, total: next.length }));
    if (keepFocus) setFocusKey(key);
  };
  const onMove = (key, delta) => place(moveHomeCard(order, key, delta), key, true);
  const onDragEnd = ({ active, over }) => {
    if (!active || !over) return;
    place(dropHomeCard(order, active.id, over.id), active.id, false);
  };
  const reset = () => layout.reset().then((done) => { if (done) setAnnouncement(t("homeBoard.resetDone")); });

  return <>
    {layout.offer ? <section className="home-board__notice" aria-labelledby={offerId}>
      <h2 id={offerId}>{t("homeBoard.offerTitle")}</h2>
      <p>{t("homeBoard.offerBody")}</p>
      <div className="home-board__notice-actions">
        <button type="button" className="dialog-primary" onClick={reset}>{t("homeBoard.backToSimple")}</button>
        <button type="button" className="dialog-secondary" onClick={() => layout.save(keepAbsentHomeCards(layout.order, order))}>{t("homeBoard.keepMine")}</button>
      </div>
    </section> : null}
    {layout.failed ? <div className="home-board__notice home-board__notice--failed" role="alert">
      <p>{t(layout.failed === "reset" ? "homeBoard.resetFailed" : "homeBoard.saveFailed")}</p>
      <div className="home-board__notice-actions">
        <button type="button" className="dialog-secondary" onClick={layout.retry}>{t("app.tryAgain")}</button>
        {layout.failed === "save" ? <button type="button" className="dialog-secondary" onClick={reset}>{t("homeBoard.reset")}</button> : null}
      </div>
    </div> : null}
    {layout.customized ? <div className="home-board__reset">
      <button type="button" className="dialog-secondary" onClick={reset}>{t("homeBoard.reset")}</button>
    </div> : null}
    <p className="sr-only" aria-live="polite">{announcement}</p>
    {/* dnd-kit's own live region and instructions go to the body, so Home's
        last card (the guides) stays last in the page. */}
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}
      accessibility={{ container: typeof document === "undefined" ? undefined : document.body, announcements: SILENT, screenReaderInstructions: NO_INSTRUCTIONS }}>
      <SortableContext items={order} strategy={rectSortingStrategy}>
        <div className={className}>
          {cards.map((card, index) => <SortableHomeCard key={card.key} card={card} index={index} total={cards.length} still={still}
            onMove={onMove} handleRef={(key, node) => { if (node) handles.current.set(key, node); else handles.current.delete(key); }} />)}
        </div>
      </SortableContext>
    </DndContext>
  </>;
}
