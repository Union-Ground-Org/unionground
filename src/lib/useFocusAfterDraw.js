import { useCallback, useLayoutEffect, useRef, useState } from "react";

// Moves focus once the state set beside the request is on the screen. A zero
// timer after a save can run before React has drawn the result: focus then goes
// to a control that is about to leave, or to nothing, and a keyboard or screen
// reader user is put back at the top of the page.
export function useFocusAfterDraw() {
  const next = useRef(null);
  const [asked, ask] = useState(0);
  // React runs this again when a part of the page that waited for a late piece
  // comes back; a move that was made is forgotten, so focus is not taken twice.
  useLayoutEffect(() => { const move = next.current; next.current = null; move?.(); }, [asked]);
  return useCallback((move) => { next.current = move; ask((count) => count + 1); }, []);
}
