import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { scrollParent } from "./EarlierThreadHistory.jsx";

// A direct conversation opens at its newest message.
// Shared by the steward and two-person conversations on Messages, in both
// shells, and by the Steward messages desk:
// - on open it shows the newest message, unless a link names one that is
// loaded (useLandOnMessage.js brings that one into view);
// - after the reader's own send (`expectOwn`) the sent message comes into
// view, wherever the reader was;
// - a message that arrives is followed only when the reader was at the end;
// a reader who scrolled up to read keeps their place;
// - so is a message that gets taller by itself, as a shared chart does when
// its drawing and its figures arrive.
// The move is a jump, never an animation, so Reduce Motion needs no other path.
//
// `endRef` is the last thing to show with the newest message (the desk's reply
// box). Without one, it is the end of what scrolls. A newest message taller
// than the space shows from its top.

// How far from the end a reader still counts as being at the end.
const NEAR_END = 24;

// How much further down the newest message and the end are, in pixels.
function endDistance(scroller, last, end) {
  const view = scroller.getBoundingClientRect();
  const toEnd = end
    ? end.getBoundingClientRect().bottom - view.bottom
    : scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  return Math.min(toEnd, last.getBoundingClientRect().top - view.top - 8);
}

function atNewest(scroller, last, end) {
  return endDistance(scroller, last, end) <= NEAR_END
    && last.getBoundingClientRect().bottom > scroller.getBoundingClientRect().top;
}

// At the end, this hook keeps the newest message in view. The browser's own
// scroll anchoring would hold the text still instead when the oldest message
// leaves at the top (the reader's archive window), which reads as the reader
// scrolling up. Anywhere else the browser's anchoring keeps the reader's place.
function setAtNewest(current, scroller, at) {
  current.at = at;
  scroller.style.overflowAnchor = at ? "none" : "";
}

// Moved up since the last scroll event was delivered, and not because the
// conversation got shorter.
function movedUp(current, scroller) {
  return current.top - scroller.scrollTop > NEAR_END
    && scroller.scrollTop < scroller.scrollHeight - scroller.clientHeight - 1;
}

export function useNewestInView(listRef, rows, { focusMessageId = null, endRef = null } = {}) {
  // `at`: the reader is at the newest message. `newest`: the last row shown.
  // `pressed`: they pressed something inside a message, and have not scrolled since.
  const state = useRef({ at: false, newest: undefined, own: false, top: 0, pressed: false });
  const newest = rows[rows.length - 1]?.id ?? null;
  const landing = Boolean(focusMessageId) && rows.some((row) => row.id === focusMessageId);

  const show = useCallback((fromTop) => {
    const list = listRef.current;
    const last = list?.lastElementChild;
    const scroller = scrollParent(list);
    if (!last || !scroller) return;
    const before = scroller.scrollTop;
    // Go near first: a pane still growing into place is measured slightly
    // small, which matters over a long history and not over a few pixels.
    if (fromTop) scroller.scrollTop = scroller.scrollHeight;
    for (let pass = 0; pass < 2; pass += 1) scroller.scrollTop += endDistance(scroller, last, endRef?.current);
    // Following never moves the reader back up.
    if (!fromTop && scroller.scrollTop < before) scroller.scrollTop = before;
    setAtNewest(state.current, scroller, true);
    state.current.top = scroller.scrollTop;
  }, [endRef, listRef]);

  // Before usePrependAnchor in each thread: it reads the place the reader had.
  useLayoutEffect(() => {
    const current = state.current;
    if (newest === null) return;
    const first = current.newest === undefined;
    const arrived = !first && newest !== current.newest;
    current.newest = newest;
    if (first) {
      if (!landing) show(true);
      return;
    }
    if (arrived && current.own) {
      current.own = false;
      show(true);
      return;
    }
    if (!current.at) return;
    const list = listRef.current;
    const scroller = scrollParent(list);
    if (movedUp(current, scroller)) {
      setAtNewest(current, scroller, false);
      return;
    }
    // Something opened inside a message (a menu, a time to choose) keeps its place.
    if (!arrived && list.contains(document.activeElement)) return;
    show(false);
  });

  // The reader's own scrolling decides whether later messages are followed. A
  // pane that gets smaller (a longer reply box, a notice) keeps the end in view,
  // and so does a conversation that gets taller. What the reader opened inside a
  // message makes it taller too, and keeps its place: Safari leaves focus where it
  // was on a press, so the press itself is remembered.
  const listed = newest !== null;
  useEffect(() => {
    const list = listRef.current;
    const scroller = listed ? scrollParent(list) : null;
    if (!scroller) return undefined;
    const onScroll = () => {
      const last = listRef.current?.lastElementChild;
      if (!last) return;
      setAtNewest(state.current, scroller, atNewest(scroller, last, endRef?.current));
      state.current.top = scroller.scrollTop;
      state.current.pressed = false;
    };
    const onPress = () => { state.current.pressed = true; };
    const grown = () => {
      const current = state.current;
      if (movedUp(current, scroller)) setAtNewest(current, scroller, false);
      else if (!current.pressed && !list.contains(document.activeElement)) show(false);
    };
    const target = scroller === document.scrollingElement ? document : scroller;
    target.addEventListener("scroll", onScroll, { passive: true });
    list.addEventListener("pointerdown", onPress, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null
      : new ResizeObserver((sizes) => {
        if (!state.current.at) return;
        if (sizes.some((size) => size.target === scroller)) show(false);
        else grown();
      });
    observer?.observe(scroller);
    observer?.observe(list);
    return () => {
      target.removeEventListener("scroll", onScroll);
      list.removeEventListener("pointerdown", onPress);
      observer?.disconnect();
    };
  }, [endRef, listRef, listed, show]);

  // Called when the reader sends: the next new message is theirs. A send that
  // failed takes it back.
  return useCallback((expected = true) => { state.current.own = expected; }, []);
}
